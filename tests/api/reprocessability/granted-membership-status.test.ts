import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { getTestSupabaseAdminClient, getTestAuthHeaders, getTestApiBaseUrl } from '../../helpers/supabase'
import { apiFetch } from '../../helpers/api-fetch'

/**
 * Membership staff granted in the Kajabi admin must stick after reprocessing (src/lib/granted-membership.ts), from Bronze only.
 * Kajabi's purchases list leaves out a granted offer, so the only trace is bronze.kajabi_offer_holders:
 * - a live holder of a membership offer with no purchase of it is active, with the grant day counted as membership;
 * - a holder whose grant was revoked is "cancelled" (was a member, left), not active and not a lead;
 * - a holder of an offer that is not a membership stays a lead;
 * - a holder on hiatus is on hiatus (hiatus wins);
 * - a holder who also bought the offer is a buyer: their purchase decides, and the grant is not counted a second time.
 */
describe('Membership granted in Kajabi, applied during reprocessing', () => {
  const supabase = getTestSupabaseAdminClient()
  const bronze = supabase.schema('bronze')
  const ts = Date.now()

  const emailGranted = `granted-live-${ts}@example.com`
  const emailRevoked = `granted-revoked-${ts}@example.com`
  const emailCourse = `granted-course-${ts}@example.com`
  const emailHiatus = `granted-hiatus-${ts}@example.com`
  const emailBought = `granted-bought-${ts}@example.com`
  const emails = [emailGranted, emailRevoked, emailCourse, emailHiatus, emailBought]
  const membershipOffer = `granted-offer-m-${ts}`
  const courseOffer = `granted-offer-c-${ts}`
  const contactId = (i: number) => `granted-contact-${i}-${ts}`

  async function processMembers() {
    const response = await apiFetch(`${getTestApiBaseUrl()}/api/process/members`, {
      method: 'POST',
      headers: getTestAuthHeaders(),
    })
    if (!response.ok) throw new Error(`API call failed: ${response.status} - ${await response.text()}`)
    return response.json()
  }

  const rowOf = async (email: string) =>
    (await supabase.from('members').select('status, first_joined_at, total_active_months, inactive_periods').eq('email', email).single()).data

  beforeAll(async () => {
    await bronze.from('kajabi_offers').upsert(
      [
        { kajabi_offer_id: membershipOffer, name: 'Quill & Cup Membership', trial_period_days: 0, data: { attributes: { subscription: true } } },
        { kajabi_offer_id: courseOffer, name: 'Example Course', trial_period_days: 0, data: { attributes: { subscription: false } } },
      ],
      { onConflict: 'kajabi_offer_id' }
    )
    const { error: contactError } = await bronze.from('kajabi_contacts').insert(
      emails.map((email, i) => ({ kajabi_contact_id: contactId(i), email, name: `Granted ${i}`, created_at_kajabi: '2024-01-01T00:00:00Z', data: {} }))
    )
    expect(contactError).toBeNull()

    // Ada Example's case: granted, so no purchase. Granted a month ago, as captured from the admin.
    const grantedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() - 40 * 24 * 3600 * 1000))
    const { error: holderError } = await bronze.from('kajabi_offer_holders').insert([
      { offer_kajabi_id: membershipOffer, contact_kajabi_id: contactId(0), granted_on: grantedOn },
      { offer_kajabi_id: membershipOffer, contact_kajabi_id: contactId(1), granted_on: '2024-03-01', deleted_at: '2024-06-15T16:00:00Z' },
      { offer_kajabi_id: courseOffer, contact_kajabi_id: contactId(2), granted_on: grantedOn },
      { offer_kajabi_id: membershipOffer, contact_kajabi_id: contactId(3), granted_on: grantedOn },
      { offer_kajabi_id: membershipOffer, contact_kajabi_id: contactId(4), granted_on: grantedOn },
    ])
    expect(holderError).toBeNull()

    // The buyer holds the offer by purchase, which is the stint; the hiatus member is already a Hub member.
    await bronze.from('kajabi_customers').insert({ kajabi_customer_id: `granted-cust-${ts}`, email: emailBought, data: {} })
    await bronze.from('kajabi_purchases').insert({
      kajabi_purchase_id: `granted-p-${ts}`,
      kajabi_customer_id: `granted-cust-${ts}`,
      kajabi_offer_id: membershipOffer,
      status: 'active',
      created_at_kajabi: '2025-01-10T16:00:00Z',
      effective_start_at: '2025-01-10T16:00:00Z',
      deactivated_at: null,
      data: {},
    })
    const { data: hiatusMember, error: memberError } = await supabase
      .from('members')
      .insert({ name: 'Granted Hiatus', email: emailHiatus, joined_at: '2024-01-01', status: 'lead' })
      .select('id')
      .single()
    expect(memberError).toBeNull()
    const { error: hiatusError } = await supabase.from('member_hiatus_history').insert({ member_id: hiatusMember!.id, start_date: '2024-02-01', end_date: null })
    expect(hiatusError).toBeNull()
  })

  afterAll(async () => {
    await bronze.from('kajabi_offer_holders').delete().in('offer_kajabi_id', [membershipOffer, courseOffer])
    await bronze.from('kajabi_purchases').delete().eq('kajabi_purchase_id', `granted-p-${ts}`)
    await bronze.from('kajabi_customers').delete().eq('kajabi_customer_id', `granted-cust-${ts}`)
    await bronze.from('kajabi_contacts').delete().ilike('kajabi_contact_id', `granted-contact-%-${ts}`)
    await bronze.from('kajabi_offers').delete().in('kajabi_offer_id', [membershipOffer, courseOffer])
    await supabase.from('members').delete().in('email', emails)
  })

  it('makes a purchase-less live holder of a membership offer active, and a revoked one cancelled', async () => {
    await processMembers()
    expect((await rowOf(emailGranted))?.status).toBe('active')
    expect((await rowOf(emailRevoked))?.status).toBe('cancelled')
  })

  it('leaves a holder of a non-membership offer a lead, lets hiatus win, and treats a buyer by their purchase', async () => {
    await processMembers()
    expect((await rowOf(emailCourse))?.status).toBe('lead')
    expect((await rowOf(emailHiatus))?.status).toBe('on_hiatus')
    expect((await rowOf(emailBought))?.status).toBe('active')
  })

  it('counts the grant as time active, the same on every reprocess', async () => {
    await processMembers()
    const first = await rowOf(emailGranted)
    // About forty days since the grant: at least one month, and the revoked grant counts only the months it ran (three).
    expect(first?.total_active_months).toBeGreaterThanOrEqual(1)
    expect((await rowOf(emailRevoked))?.total_active_months).toBe(3)

    await processMembers()
    expect(await rowOf(emailGranted)).toEqual(first)
  })
})
