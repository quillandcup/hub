import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { getTestSupabaseAdminClient } from '../../helpers/supabase'
import { createRepos } from '@/lib/data/repos'
import { importOfferHolders } from '@/lib/courses/offer-holders'
import { processCourses } from '@/lib/courses/process'
import { removalHash } from '@/lib/data/removal-hash'

/**
 * The Kajabi offer-holders import against the real local database (Kajabi faked):
 * 1. a dry run reads and counts but writes nothing
 * 2. the first real run stores the holders (Kajabi ids only, no address); a second run changes nothing
 * 3. a holder missing from a full fetch is soft-deleted; a failed fetch deletes nothing
 * 4. a grant-only holder gets access when the courses are processed, a buyer who also holds the offer keeps one purchase row,
 *    a revoked holder loses it, a removed address (fingerprinted) never gets access and its holder row is never stored
 * Everything carries this run's timestamp, so nothing else in the shared database is touched.
 */

const ts = Date.now()
const COURSE = `test-koh-${ts}`
const OFFER = `${COURSE}-offer`
const CONTACT = (n: string) => `${COURSE}-c-${n}`
const EMAIL = (n: string) => `koh-${n}-${ts}@example.test`
const WHO = ['buyer', 'granted', 'stranger', 'removed', 'late'] as const

describe('Kajabi offer holders import', () => {
  const supabase = getTestSupabaseAdminClient()
  const bronze = supabase.schema('bronze')
  const repos = () => createRepos(supabase)
  let ids: Record<string, string> = {}
  let silverId = ''

  const state = { holders: [] as string[], fail: false }
  const kajabi = {
    fetchOfferHolders: async (offerId: string) => {
      if (offerId !== OFFER) return []
      if (state.fail) throw new Error('Kajabi API error (503)')
      return state.holders
    },
  }
  const stored = async () =>
    ((await bronze.from('kajabi_offer_holders').select('*').eq('offer_kajabi_id', OFFER).order('contact_kajabi_id')).data ?? []) as any[]
  const access = async () =>
    ((await supabase.from('course_access').select('member_id, origin').eq('course_id', silverId)).data ?? []) as { member_id: string; origin: string }[]
  const process = () => processCourses(repos(), { courseKajabiId: COURSE, publish: true, accessDuration: null })

  async function cleanup() {
    await supabase.from('courses').delete().eq('source_key', COURSE)
    await bronze.from('kajabi_offer_holders').delete().eq('offer_kajabi_id', OFFER)
    await bronze.from('kajabi_purchases').delete().like('kajabi_purchase_id', `${COURSE}-%`)
    await bronze.from('kajabi_customers').delete().like('kajabi_customer_id', `${COURSE}-%`)
    await bronze.from('kajabi_contacts').delete().like('kajabi_contact_id', `${COURSE}-%`)
    await bronze.from('kajabi_course_offers').delete().eq('course_kajabi_id', COURSE)
    await bronze.from('kajabi_courses').delete().eq('kajabi_id', COURSE)
    await supabase.from('members').delete().like('email', `koh-%-${ts}@example.test`)
    await supabase.from('removal_tombstones').delete().eq('key_hash', removalHash(EMAIL('removed')))
  }

  beforeAll(async () => {
    await cleanup()
    const { data: members, error } = await supabase
      .from('members')
      .insert(['buyer', 'granted'].map((n) => ({ name: `Koh ${n}`, email: EMAIL(n), joined_at: new Date().toISOString(), status: 'active' })))
      .select('id, email')
    expect(error).toBeNull()
    ids = Object.fromEntries(members!.map((m) => [m.email.split('-')[1], m.id]))
    await bronze.from('kajabi_courses').insert({ kajabi_id: COURSE, title: `Holders ${ts}`, raw_payload: { attributes: { title: `Holders ${ts}` } } })
    await bronze.from('kajabi_course_offers').insert({ course_kajabi_id: COURSE, offer_kajabi_id: OFFER })
    await bronze.from('kajabi_contacts').insert(WHO.filter((n) => n !== 'late').map((n) => ({ kajabi_contact_id: CONTACT(n), email: EMAIL(n), data: {} })))
    await bronze.from('kajabi_customers').insert({ kajabi_customer_id: `${COURSE}-cust`, email: EMAIL('buyer'), data: {} })
    await bronze.from('kajabi_purchases').insert({ kajabi_purchase_id: `${COURSE}-p`, kajabi_customer_id: `${COURSE}-cust`, kajabi_offer_id: OFFER, created_at_kajabi: '2026-03-01T00:00:00Z', data: {} })
    await supabase.from('removal_tombstones').upsert({ kind: 'email', key_hash: removalHash(EMAIL('removed')) })
    state.holders = WHO.map(CONTACT)
  })
  afterAll(cleanup)

  it('counts on a dry run and writes nothing', async () => {
    const summary = await importOfferHolders(repos(), kajabi, { dryRun: true })
    expect(await stored()).toEqual([])
    expect(summary.offers.find((o) => o.offerId === OFFER)).toMatchObject({
      holders: 5,
      matched: 2,
      grantOnlyMatched: 1,
      keptWithNoMember: 1,
      removed: 1,
      contactNotSynced: 1,
      added: 4,
    })
  })

  it('stores holders by Kajabi id with no address, and a second run changes nothing', async () => {
    await importOfferHolders(repos(), kajabi, { dryRun: false })
    const first = await stored()
    expect(first.map((r) => r.contact_kajabi_id)).toEqual(['buyer', 'granted', 'late', 'stranger'].map(CONTACT)) // the removed address is never stored
    expect(JSON.stringify(first)).not.toMatch(/example\.test/)

    const again = await importOfferHolders(repos(), kajabi, { dryRun: false })
    expect(await stored()).toEqual(first)
    expect(again.offers.find((o) => o.offerId === OFFER)).toMatchObject({ added: 0, restored: 0, revoked: 0, unchanged: 4 })
  })

  it('gives the granted member access, the buyer one purchase row, and nobody else', async () => {
    await process()
    silverId = (await supabase.from('courses').select('id').eq('source_key', COURSE).single()).data!.id
    const rows = await access()
    expect(rows.map((r) => [r.member_id, r.origin]).sort()).toEqual([[ids.buyer, 'purchase'], [ids.granted, 'offer_holder']].sort())
  })

  it('keeps access when a fetch fails, and takes it away when Kajabi revokes the holder', async () => {
    state.fail = true
    const failed = await importOfferHolders(repos(), kajabi, { dryRun: false })
    state.fail = false
    expect(failed.offers.find((o) => o.offerId === OFFER)).toMatchObject({ ok: false })
    expect((await stored()).every((r) => r.deleted_at === null)).toBe(true)
    await process()
    expect(await access()).toHaveLength(2)

    state.holders = [CONTACT('buyer'), CONTACT('stranger')]
    const revoked = await importOfferHolders(repos(), kajabi, { dryRun: false })
    expect(revoked.offers.find((o) => o.offerId === OFFER)).toMatchObject({ revoked: 2 })
    expect((await stored()).filter((r) => r.deleted_at !== null).map((r) => r.contact_kajabi_id)).toEqual([CONTACT('granted'), CONTACT('late')])
    await process()
    expect((await access()).map((r) => r.member_id)).toEqual([ids.buyer])
  })
})
