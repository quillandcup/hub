import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { getTestSupabaseAdminClient, getTestAuthHeaders, getTestApiBaseUrl } from '../../helpers/supabase'
import { seedReferenceData } from '../../helpers/seed-data'
import { apiFetch } from '../../helpers/api-fetch'
import { createRepos } from '../../../src/lib/data/repos'

/**
 * members.kajabi_subscribed is projected from the raw Kajabi contact (data.attributes.subscribed) on every members
 * processing run: reprocessable from Bronze, idempotent, and null (unknown) when Bronze has no flag.
 */
describe('Member Kajabi marketing consent', () => {
  const supabase = getTestSupabaseAdminClient()
  const ts = Date.now()
  const prefix = `consent-${ts}`
  const email = (n: string) => `${prefix}-${n}@example.com`

  async function processMembers() {
    const response = await apiFetch(`${getTestApiBaseUrl()}/api/process/members`, { method: 'POST', headers: getTestAuthHeaders() })
    if (!response.ok) throw new Error(`API call failed: ${response.status} - ${await response.text()}`)
    return response.json()
  }

  async function cleanUp() {
    await supabase.schema('bronze').from('kajabi_contacts').delete().ilike('kajabi_contact_id', `${prefix}-%`)
    await supabase.from('members').delete().ilike('email', `${prefix}-%@example.com`)
  }

  async function consent(n: string) {
    const { data } = await supabase.from('members').select('kajabi_subscribed, kajabi_subscribed_synced_at').eq('email', email(n)).single()
    return data!
  }

  beforeAll(async () => {
    await cleanUp()
    await seedReferenceData()
    const importedAt = '2026-12-22T03:00:00Z'
    const contact = (n: string, attributes: Record<string, unknown>) => ({
      kajabi_contact_id: `${prefix}-${n}`,
      email: email(n),
      name: `Consent ${n}`,
      created_at_kajabi: '2023-01-01T00:00:00Z',
      imported_at: importedAt,
      data: { id: `${prefix}-${n}`, attributes },
    })
    await supabase.schema('bronze').from('kajabi_contacts').insert([
      contact('yes', { subscribed: true }),
      contact('no', { subscribed: false }),
      contact('missing', {}),
    ])
    await processMembers()
  }, 60000)

  afterAll(cleanUp)

  it('stores true, false and unknown from the Bronze flag', async () => {
    expect((await consent('yes')).kajabi_subscribed).toBe(true)
    expect((await consent('no')).kajabi_subscribed).toBe(false)
    const missing = await consent('missing')
    expect(missing.kajabi_subscribed).toBeNull()
    expect(missing.kajabi_subscribed_synced_at).toBeNull()
  })

  it('reads consent through the repository, unknown as null', async () => {
    const rows = (await createRepos(supabase).members.marketingConsent()).filter((r) => r.email.startsWith(prefix))
    const by = Object.fromEntries(rows.map((r) => [r.email, r]))
    expect(by[email('yes')].subscribed).toBe(true)
    expect(by[email('no')].subscribed).toBe(false)
    expect(by[email('missing')].subscribed).toBeNull()
    expect(by[email('missing')].syncedAt).toBeNull()
    const active = await createRepos(supabase).members.marketingConsent({ status: 'no-such-status' })
    expect(active).toEqual([])
  })

  it('records when the contact was imported', async () => {
    expect(new Date((await consent('yes')).kajabi_subscribed_synced_at!).toISOString()).toBe('2026-12-22T03:00:00.000Z')
  })

  it('follows Bronze on reprocessing (an unsubscribe is picked up) and is idempotent', async () => {
    await supabase.schema('bronze').from('kajabi_contacts')
      .update({ data: { id: `${prefix}-yes`, attributes: { subscribed: false } } })
      .eq('kajabi_contact_id', `${prefix}-yes`)
    await processMembers()
    expect((await consent('yes')).kajabi_subscribed).toBe(false)
    await processMembers()
    expect((await consent('yes')).kajabi_subscribed).toBe(false)
  }, 60000)
})
