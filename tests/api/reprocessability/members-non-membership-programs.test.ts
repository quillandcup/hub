import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { getTestSupabaseAdminClient, getTestAuthHeaders, getTestApiBaseUrl } from '../../helpers/supabase'
import { apiFetch } from '../../helpers/api-fetch'

/**
 * Only programs that include membership (programs.includes_membership) count as membership coverage in the
 * members processing. A student of a class anyone can take (a non-membership program) is not a member:
 * - the route's coverage (gaps, active months, first joined) ignores their enrollment;
 * - reprocess_members_atomic Step 4a does not force a lead active, 4c does not turn a lead whose only
 *   enrollments lapsed into cancelled, and 4d does not floor total_active_months.
 * Each case has a membership-program twin that keeps today's behavior. Reprocessing writes the same values.
 */
describe('Non-membership programs do not count as membership during reprocessing', () => {
  const supabase = getTestSupabaseAdminClient()
  const ts = Date.now()
  const now = Date.now()
  const daysAgo = (n: number) => new Date(now - n * 24 * 60 * 60 * 1000).toISOString()
  const daysAhead = (n: number) => new Date(now + n * 24 * 60 * 60 * 1000).toISOString()
  const dateOnly = (iso: string) => iso.split('T')[0]

  const membershipOfferId = `nmp-offer-${ts}`
  const email = (who: string) => `nmp-${who}-${ts}@example.com`
  // Leads with no Kajabi footprint: only the enrollment steps in the SQL function touch them.
  const leads = ['lead-current-class', 'lead-lapsed-class', 'lead-current-member', 'lead-lapsed-member']
  // Kajabi members whose one stint ended 700 days ago, then a near cohort (a gap closes, months grow) or a far one (before the stint).
  const stints = ['near-class', 'near-member', 'far-class', 'far-member']
  const programIds: string[] = []
  const cohortIds: string[] = []
  const enrollmentIds: string[] = []
  let classNear: string
  let classFar: string
  let memberNear: string
  let memberFar: string
  const baselineMonths: Record<string, number> = {}

  async function reprocess() {
    const response = await apiFetch(`${getTestApiBaseUrl()}/api/process/members`, {
      method: 'POST',
      headers: getTestAuthHeaders(),
    })
    if (!response.ok) {
      throw new Error(`API call failed: ${response.status} - ${await response.text()}`)
    }
    return response.json()
  }

  async function fetchMember(who: string) {
    const { data } = await supabase.from('members').select('*').eq('email', email(who)).single()
    return data!
  }

  async function makeProgram(slug: string, includesMembership: boolean) {
    const { data, error } = await supabase
      .from('programs')
      .insert({ name: `NMP ${slug} ${ts}`, slug: `nmp-${slug}-${ts}`, includes_membership: includesMembership })
      .select('id')
      .single()
    expect(error).toBeNull()
    programIds.push(data!.id)
    return data!.id as string
  }

  async function makeCohort(programId: string, name: string, startsAgo: number, expiresAhead: number) {
    const { data, error } = await supabase
      .from('program_cohorts')
      .insert({
        program_id: programId,
        name: `NMP ${name} ${ts}`,
        starts_at: dateOnly(daysAgo(startsAgo)),
        expires_at: dateOnly(daysAhead(expiresAhead)),
      })
      .select('id')
      .single()
    expect(error).toBeNull()
    cohortIds.push(data!.id)
    return data!.id as string
  }

  async function enroll(who: string, cohortId: string) {
    const { data, error } = await supabase
      .from('member_program_enrollments')
      .insert({ member_id: (await fetchMember(who)).id, cohort_id: cohortId })
      .select('id')
      .single()
    expect(error).toBeNull()
    enrollmentIds.push(data!.id)
  }

  beforeAll(async () => {
    await supabase.schema('bronze').from('kajabi_offers').upsert([
      { kajabi_offer_id: membershipOfferId, name: 'Quill & Cup Membership', trial_period_days: 0, data: { attributes: { subscription: true } } },
    ], { onConflict: 'kajabi_offer_id' })
    await supabase.schema('bronze').from('kajabi_contacts').insert(
      stints.map((who) => ({ kajabi_contact_id: `nmp-contact-${who}-${ts}`, email: email(who), name: `Nmp ${who}`, created_at_kajabi: daysAgo(900), data: {} }))
    )
    await supabase.schema('bronze').from('kajabi_customers').insert(
      stints.map((who) => ({ kajabi_customer_id: `nmp-cust-${who}-${ts}`, email: email(who), data: {} }))
    )
    await supabase.schema('bronze').from('kajabi_purchases').insert(
      stints.map((who) => ({
        kajabi_purchase_id: `nmp-p-${who}-${ts}`,
        kajabi_customer_id: `nmp-cust-${who}-${ts}`,
        kajabi_offer_id: membershipOfferId,
        status: 'inactive',
        created_at_kajabi: daysAgo(900),
        effective_start_at: daysAgo(900),
        deactivated_at: daysAgo(700),
        data: {},
      }))
    )
    const { error: leadError } = await supabase
      .from('members')
      .insert(leads.map((who) => ({ name: `Nmp ${who}`, email: email(who), joined_at: '2023-01-01', status: 'lead' })))
    expect(leadError).toBeNull()

    const classProgram = await makeProgram('class', false)
    const memberProgram = await makeProgram('member', true)
    classNear = await makeCohort(classProgram, 'class near', 100, 100)
    classFar = await makeCohort(classProgram, 'class far', 1200, -1100)
    memberNear = await makeCohort(memberProgram, 'member near', 100, 100)
    memberFar = await makeCohort(memberProgram, 'member far', 1200, -1100)

    // The Kajabi members exist after one run; record their months before any enrollment.
    await reprocess()
    for (const who of stints) baselineMonths[who] = (await fetchMember(who)).total_active_months
  })

  afterAll(async () => {
    await supabase.from('member_program_enrollments').delete().in('id', enrollmentIds)
    await supabase.from('program_cohorts').delete().in('id', cohortIds)
    await supabase.from('programs').delete().in('id', programIds)
    await supabase.schema('bronze').from('kajabi_purchases').delete().ilike('kajabi_purchase_id', `nmp-p-%-${ts}`)
    await supabase.schema('bronze').from('kajabi_customers').delete().ilike('kajabi_customer_id', `nmp-cust-%-${ts}`)
    await supabase.schema('bronze').from('kajabi_contacts').delete().ilike('kajabi_contact_id', `nmp-contact-%-${ts}`)
    await supabase.schema('bronze').from('kajabi_offers').delete().eq('kajabi_offer_id', membershipOfferId)
    await supabase.from('members').delete().in('email', [...leads, ...stints].map(email))
  })

  it('keeps a lead enrolled in a current class a lead, while a current membership program makes them active', async () => {
    await enroll('lead-current-class', classNear)
    await enroll('lead-current-member', memberNear)
    await reprocess()
    const inClass = await fetchMember('lead-current-class')
    const inProgram = await fetchMember('lead-current-member')
    expect(inClass.status).toBe('lead')
    expect(inClass.total_active_months).toBe(0)
    expect(inProgram.status).toBe('active')
    expect(inProgram.total_active_months).toBeGreaterThanOrEqual(3)

    await reprocess()
    expect((await fetchMember('lead-current-class')).status).toBe('lead')
    expect((await fetchMember('lead-current-member')).status).toBe('active')
  })

  it('keeps a lead whose only enrollments lapsed in a class a lead, while a lapsed membership program makes them cancelled', async () => {
    await enroll('lead-lapsed-class', classFar)
    await enroll('lead-lapsed-member', memberFar)
    await reprocess()
    const inClass = await fetchMember('lead-lapsed-class')
    const inProgram = await fetchMember('lead-lapsed-member')
    expect(inClass.status).toBe('lead')
    expect(inClass.total_active_months).toBe(0)
    expect(inProgram.status).toBe('cancelled')
    expect(inProgram.total_active_months).toBeGreaterThan(0)

    await reprocess()
    expect((await fetchMember('lead-lapsed-class')).status).toBe('lead')
    expect((await fetchMember('lead-lapsed-member')).status).toBe('cancelled')
  })

  it('does not let a class close a gap or add active months, while a membership program closes the gap', async () => {
    await enroll('near-class', classNear)
    await enroll('near-member', memberNear)
    await reprocess()
    const inClass = await fetchMember('near-class')
    const inProgram = await fetchMember('near-member')
    expect(inClass.inactive_periods).toEqual([])
    expect(inClass.total_active_months).toBe(baselineMonths['near-class'])
    expect(inProgram.inactive_periods).toEqual([{ start: dateOnly(daysAgo(700)), end: dateOnly(daysAgo(100)) }])
    expect(inProgram.total_active_months).toBeGreaterThanOrEqual(baselineMonths['near-member'])

    await reprocess()
    expect((await fetchMember('near-class')).inactive_periods).toEqual(inClass.inactive_periods)
    expect((await fetchMember('near-class')).total_active_months).toBe(inClass.total_active_months)
    expect((await fetchMember('near-member')).inactive_periods).toEqual(inProgram.inactive_periods)
  })

  it('does not move the first joined date to a class that started before the member did, while a membership program does', async () => {
    await enroll('far-class', classFar)
    await enroll('far-member', memberFar)
    await reprocess()
    const inClass = await fetchMember('far-class')
    const inProgram = await fetchMember('far-member')
    expect(inClass.first_joined_at).toBe(dateOnly(daysAgo(900)))
    expect(inProgram.first_joined_at).toBe(dateOnly(daysAgo(1200)))

    await reprocess()
    expect((await fetchMember('far-class')).first_joined_at).toBe(inClass.first_joined_at)
    expect((await fetchMember('far-member')).first_joined_at).toBe(inProgram.first_joined_at)
  })
})
