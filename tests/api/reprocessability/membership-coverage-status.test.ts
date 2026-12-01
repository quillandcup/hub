import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { getTestSupabaseAdminClient, getTestAuthHeaders, getTestApiBaseUrl } from '../../helpers/supabase'
import { apiFetch } from '../../helpers/api-fetch'

/**
 * Membership no Kajabi purchase shows must stick after reprocessing (src/lib/membership-coverage.ts), from Bronze + Local only:
 * - a supported access membership period (supported_access, Local) covering today makes the member active
 *   (reprocess_members_atomic Step 4); one that is over does not;
 * - a live, unpaused membership subscription made directly in Stripe (Bronze: a membership product, no Kajabi
 *   metadata) makes its member active (the members processing derives it); a paused one, a cancelled one, a
 *   Kajabi-made one, or one under another member's Stripe customer does not.
 * Hiatus has its own coverage (member-hiatus-history.test.ts) and wins over both.
 */
describe('Supported access and memberships paid directly in Stripe, applied during reprocessing', () => {
  const supabase = getTestSupabaseAdminClient()
  const ts = Date.now()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

  const emailComped = `coverage-comped-${ts}@example.com`
  const emailOver = `coverage-over-${ts}@example.com`
  const emailDirect = `coverage-direct-${ts}@example.com`
  const emailPaused = `coverage-paused-${ts}@example.com`
  const emailKajabiMade = `coverage-kajabi-${ts}@example.com`
  const emailOther = `coverage-other-${ts}@example.com`
  const stripeEmails = [emailDirect, emailPaused, emailKajabiMade]
  const allEmails = [emailComped, emailOver, ...stripeEmails, emailOther]
  const productId = `prod_coverage_${ts}`
  const membershipItems = { items: { data: [{ price: { id: `price_coverage_${ts}`, product: productId } }] } }

  async function processMembers() {
    const response = await apiFetch(`${getTestApiBaseUrl()}/api/process/members`, {
      method: 'POST',
      headers: getTestAuthHeaders(),
    })
    if (!response.ok) {
      throw new Error(`API call failed: ${response.status} - ${await response.text()}`)
    }
    return response.json()
  }

  const statusOf = async (email: string) => (await supabase.from('members').select('status').eq('email', email).single()).data?.status

  beforeAll(async () => {
    // The supported access members have no Bronze Kajabi contact, so nothing but Step 4 touches their status. Both start
    // 'cancelled', so the step has to do something to reach 'active'.
    const { data: members, error } = await supabase.from('members').insert([
      { name: 'Coverage Comped', email: emailComped, joined_at: '2023-01-01', status: 'cancelled' },
      { name: 'Coverage Over', email: emailOver, joined_at: '2023-01-01', status: 'cancelled' },
    ]).select('id, email')
    expect(error).toBeNull()
    const id = (email: string) => members!.find((m) => m.email === email)!.id
    const period = (memberId: string, startsOn: string, endsOn: string | null) => ({ member_id: memberId, covers: 'membership', starts_on: startsOn, ends_on: endsOn, kind: 'comped' })
    const { error: supportedError } = await supabase.from('supported_access').insert([
      period(id(emailComped), today, null),
      period(id(emailOver), '2020-01-01', '2020-06-30'),
    ])
    expect(supportedError).toBeNull()

    // The Stripe members are Kajabi contacts with no purchase (Kajabi says 'lead'), each with a Stripe customer; the
    // direct one also had a Kajabi membership in 2024 that ended (Kajabi says 'cancelled').
    await supabase.schema('bronze').from('kajabi_offers').upsert({ kajabi_offer_id: `coverage-offer-${ts}`, name: 'Quill & Cup Membership', trial_period_days: 0, data: { attributes: { subscription: true } } }, { onConflict: 'kajabi_offer_id' })
    await supabase.schema('bronze').from('kajabi_customers').insert({ kajabi_customer_id: `coverage-cust-${ts}`, email: emailDirect, data: {} })
    await supabase.schema('bronze').from('kajabi_purchases').insert({
      kajabi_purchase_id: `coverage-p-${ts}`,
      kajabi_customer_id: `coverage-cust-${ts}`,
      kajabi_offer_id: `coverage-offer-${ts}`,
      status: 'inactive',
      created_at_kajabi: '2024-01-10T16:00:00Z',
      effective_start_at: '2024-01-10T16:00:00Z',
      deactivated_at: '2024-06-10T16:00:00Z',
      data: {},
    })
    await supabase.schema('bronze').from('stripe_products').upsert({ stripe_product_id: productId, name: 'Quill & Cup Membership', active: true, data: {} }, { onConflict: 'stripe_product_id' })
    const { error: contactError } = await supabase.schema('bronze').from('kajabi_contacts').insert(
      [...stripeEmails, emailOther].map((email, i) => ({ kajabi_contact_id: `coverage-contact-${i}-${ts}`, email, name: `Coverage ${i}`, created_at_kajabi: '2024-01-01T00:00:00Z', data: {} }))
    )
    expect(contactError).toBeNull()
    const { error: customerError } = await supabase.schema('bronze').from('stripe_customers').insert(
      stripeEmails.map((email, i) => ({ stripe_customer_id: `cus_coverage_${i}_${ts}`, email, created_at_stripe: '2025-01-01T00:00:00Z', data: {} }))
    )
    expect(customerError).toBeNull()
    const subscription = (i: number, extra: Record<string, unknown> = {}) => ({
      stripe_subscription_id: `sub_coverage_${i}_${ts}`,
      stripe_customer_id: `cus_coverage_${i}_${ts}`,
      status: 'active',
      created_at_stripe: '2025-02-01T16:00:00Z',
      data: membershipItems,
      ...extra,
    })
    const { error: subError } = await supabase.schema('bronze').from('stripe_subscriptions').insert([
      subscription(0),
      subscription(1, { pause_collection: { behavior: 'void' } }),
      subscription(2, { data: { ...membershipItems, metadata: { kjb_offer_id: `coverage-offer-${ts}` } } }),
    ])
    expect(subError).toBeNull()
  })

  afterAll(async () => {
    await supabase.schema('bronze').from('stripe_subscriptions').delete().ilike('stripe_subscription_id', `sub_coverage_%_${ts}`)
    await supabase.schema('bronze').from('stripe_customers').delete().ilike('stripe_customer_id', `cus_coverage_%_${ts}`)
    await supabase.schema('bronze').from('stripe_products').delete().eq('stripe_product_id', productId)
    await supabase.schema('bronze').from('kajabi_contacts').delete().ilike('kajabi_contact_id', `coverage-contact-%-${ts}`)
    await supabase.schema('bronze').from('kajabi_purchases').delete().eq('kajabi_purchase_id', `coverage-p-${ts}`)
    await supabase.schema('bronze').from('kajabi_customers').delete().eq('kajabi_customer_id', `coverage-cust-${ts}`)
    await supabase.schema('bronze').from('kajabi_offers').delete().eq('kajabi_offer_id', `coverage-offer-${ts}`)
    await supabase.from('members').delete().in('email', allEmails)
  })

  it('makes a member with a supported access period covering today active, and leaves one whose period is over', async () => {
    await processMembers()
    expect(await statusOf(emailComped)).toBe('active')
    expect(await statusOf(emailOver)).toBe('cancelled')
  })

  it('makes a member with a live membership paid directly in Stripe active, and no one else', async () => {
    await processMembers()
    expect(await statusOf(emailDirect)).toBe('active')
    expect(await statusOf(emailPaused)).toBe('lead')
    expect(await statusOf(emailKajabiMade)).toBe('lead')
    expect(await statusOf(emailOther)).toBe('lead')
  })

  it('counts the direct Stripe membership as time active: a return after the Kajabi stint, the same on every reprocess', async () => {
    const columns = 'id, status, first_joined_at, most_recent_joined_at, total_active_months, inactive_periods'
    await processMembers()
    const first = (await supabase.from('members').select(columns).eq('email', emailDirect).single()).data
    expect(first).toMatchObject({ status: 'active', first_joined_at: '2024-01-10', most_recent_joined_at: '2025-02-01', inactive_periods: [{ start: '2024-06-10', end: '2025-02-01' }] })
    // Five months of Kajabi plus every month since February 2025.
    expect(first?.total_active_months).toBeGreaterThan(5 + 9)

    await processMembers()
    expect((await supabase.from('members').select(columns).eq('email', emailDirect).single()).data).toEqual(first)
  })
})
