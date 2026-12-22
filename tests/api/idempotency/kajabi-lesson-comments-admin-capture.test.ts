import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { getTestSupabaseAdminClient } from '../../helpers/supabase'
import { CommentsSessionExpiredError, runCommentsCapture, type LessonRead } from '@/lib/kajabi/comments-run'
import { runAdminCommentsCapture } from '@/lib/kajabi/comments-admin-run'
import type { AdminFilter, RawAdminComment, RawAdminListPage, RawThread } from '@/lib/kajabi/comments-admin'

/**
 * `courses:content --comments --comments-from admin` (src/lib/kajabi/comments-admin-run.ts) writes the same Bronze table as
 * the member-page capture, with the same idempotency (UPSERT on the natural key, soft-delete only after a read shown complete):
 * 1. A first capture writes every lesson's comments with the author's contact id, `captured_from = admin_list`, and each reply's
 *    parent from its thread page
 * 2. Capturing the same data again writes nothing
 * 3. A comment no longer listed is soft-deleted only when both views were read to the end; a partial read removes nothing
 * 4. A comment id a member-page row already holds with the same text is the same comment (one row, claimed with its contact id);
 *    with different text the lesson is left alone
 * 5. A failed thread page keeps the parent already stored; a dry run counts but writes nothing
 * 6. The member-page capture never overwrites an admin row
 *
 * Everything is scoped to fake course and lesson ids and made-up people.
 */

const ts = Date.now()
const COURSE = `test-kla-${ts}`
const L1 = `${ts}1`
const L2 = `${ts}2`
const L3 = `${ts}3`
const TZ = 'America/New_York'

const c = (id: number, lesson: string, over: Partial<RawAdminComment> = {}): RawAdminComment => ({
  id: String(id),
  isReply: false,
  contactId: `9${id}`,
  authorName: `Author ${id}`,
  lessonId: lesson,
  courseId: COURSE,
  datetime: '2026-06-10T15:00:00Z',
  body: `Text ${id}`,
  ...over,
})

describe('Kajabi lesson comments admin-list capture idempotency', () => {
  const supabase = getTestSupabaseAdminClient()
  const bronze = supabase.schema('bronze')

  let views: Record<AdminFilter, RawAdminComment[]> = { unread: [], read: [] }
  let parents = new Map<string, string | Error>()
  const readListPage = async (filter: AdminFilter, page: number): Promise<RawAdminListPage> => {
    const all = views[filter]
    const last = Math.max(1, Math.ceil(all.length / 10))
    const shown = Math.min(page, last)
    return { comments: all.slice((shown - 1) * 10, shown * 10), pageNumbers: Array.from({ length: last }, (_, i) => i + 1) }
  }
  const readThread = async (id: string): Promise<RawThread> => {
    const parent = parents.get(id)
    if (parent instanceof Error) throw parent
    return { topLevelIds: parent ? [parent] : [], highlightedId: id }
  }
  const run = (over: Partial<Parameters<typeof runAdminCommentsCapture>[0]> = {}) =>
    runAdminCommentsCapture({ db: supabase, courseKajabiId: COURSE, readListPage, readThread, apply: true, timeZone: TZ, delayMs: 0, sleep: async () => undefined, ...over })
  const rows = async (lesson: string) => ((await bronze.from('kajabi_lesson_comments').select('*').eq('lesson_kajabi_id', lesson).order('comment_key').range(0, 4999)).data ?? []) as any[]

  async function cleanup() {
    await bronze.from('kajabi_lesson_comments').delete().eq('course_kajabi_id', COURSE)
    await bronze.from('kajabi_quizzes').delete().eq('course_kajabi_id', COURSE)
    await bronze.from('kajabi_course_lessons').delete().eq('course_kajabi_id', COURSE)
    await bronze.from('kajabi_courses').delete().eq('kajabi_id', COURSE)
  }

  beforeAll(async () => {
    await cleanup()
    await bronze.from('kajabi_courses').insert({ kajabi_id: COURSE, title: `Test Course ${ts}` })
    await bronze.from('kajabi_course_lessons').insert(
      [L1, L2, L3].map((id, i) => ({ kajabi_id: id, course_kajabi_id: COURSE, position: i + 1, title: `Lesson ${i + 1}`, publishing_option: 'published' })),
    )
  })
  afterAll(cleanup)

  it('writes every lesson\'s comments with contact id and source, replies under their parent from the thread page, and merges the two views', async () => {
    views = {
      unread: [c(1, L1), c(2, L1, { isReply: true }), c(3, L2), c(99, '999999', { contactId: null })],
      read: [c(4, L1), c(3, L2)],
    }
    parents = new Map([['2', '1']])
    const summary = await run()
    expect(summary).toMatchObject({ lessonsCaptured: 2, comments: 4, replies: 1, rows: { written: 4, unchanged: 0, removed: 0 }, lessonsFailed: 0, lessonsNotInBronze: 1 })
    expect(summary.admin).toMatchObject({ unreadListed: 4, readListed: 2, inBoth: 1, readComplete: true, threadsRead: 1, commentsNotInBronze: 1, noContact: 1 })
    const l1 = await rows(L1)
    expect(l1.map((r) => [r.comment_key, r.parent_comment_key, r.author_contact_kajabi_id, r.captured_from])).toEqual([
      ['1', null, '91', 'admin_list'],
      ['2', '1', '92', 'admin_list'],
      ['4', null, '94', 'admin_list'],
    ])
    expect(new Date(l1[0].posted_at).toISOString()).toBe('2026-06-10T15:00:00.000Z')
    expect(await rows(L2)).toHaveLength(1)
  })

  it('writes nothing when the same data is captured again', async () => {
    const before = [await rows(L1), await rows(L2)]
    for (let i = 0; i < 2; i++) {
      const summary = await run()
      expect(summary.rows).toEqual({ written: 0, unchanged: 4, removed: 0 })
    }
    expect([await rows(L1), await rows(L2)]).toEqual(before)
  })

  it('a dry run counts a change but writes nothing', async () => {
    views.unread[0] = c(1, L1, { body: 'Edited text' })
    const summary = await run({ apply: false })
    expect(summary.rows).toMatchObject({ written: 1 })
    expect((await rows(L1))[0].body).toBe('Text 1')
  })

  it('updates a changed body in place', async () => {
    const summary = await run()
    expect(summary.rows).toMatchObject({ written: 1, unchanged: 3 })
    expect((await rows(L1))[0].body).toBe('Edited text')
  })

  it('keeps the stored parent when a reply\'s thread page fails', async () => {
    parents = new Map([['2', new Error('boom')]])
    const summary = await run()
    expect(summary.admin).toMatchObject({ threadsFailed: 1 })
    expect(summary.warnings.join(' ')).toContain('could not be read')
    expect((await rows(L1)).find((r) => r.comment_key === '2').parent_comment_key).toBe('1')
    parents = new Map([['2', '1']])
  })

  it('soft-deletes a comment no longer listed only after a complete read; a partial read removes nothing', async () => {
    // Fill the unread view past 10 so one page is not all of it, then read only one page of it.
    const gone = views.read.filter((x) => x.id !== '4')
    const filler = Array.from({ length: 12 }, (_, i) => c(500 + i, L3))
    const before = views.read
    views.read = gone
    views.unread = [...views.unread, ...filler]
    const partial = await run({ maxPages: 1 })
    expect(partial.admin.readComplete).toBe(false)
    expect(partial.rows.removed).toBe(0)
    expect((await rows(L1)).find((r) => r.comment_key === '4').deleted_at).toBeNull()
    expect(partial.removalsHeld).toBeGreaterThan(0)

    const full = await run()
    expect(full.admin.readComplete).toBe(true)
    expect(full.rows.removed).toBe(1)
    const l1 = await rows(L1)
    expect(l1.find((r) => r.comment_key === '4').deleted_at).not.toBeNull()
    expect(l1.find((r) => r.comment_key === '1').deleted_at).toBeNull()
    views.read = before
  })

  it('claims a member-page row that holds the same id with the same text, and leaves a lesson alone when the text differs', async () => {
    const member = (rowsIn: RawAdminComment[]): LessonRead => ({
      kind: 'ok',
      page: {
        comments: rowsIn.map((r, index) => ({ index, parentIndex: null, name: r.authorName, datetime: r.datetime, body: r.body, idCandidates: [{ source: 'reply-link' as const, name: 'parent_comment', value: r.id }] })),
        total: rowsIn.length,
        pendingControls: 0,
        iframes: 0,
      },
      capped: false,
    })
    const L = L3
    await bronze.from('kajabi_lesson_comments').delete().eq('lesson_kajabi_id', L)
    views = { unread: [c(700, L), c(701, L)], read: [] }
    parents = new Map()
    await runCommentsCapture({
      db: supabase,
      courseKajabiId: COURSE,
      lessons: [{ lessonKajabiId: L, url: 'x' }],
      readLesson: async () => member([c(700, L, { body: 'Same words' }), c(701, L, { body: 'Other words' })]),
      apply: true,
      timeZone: TZ,
      delayMs: 0,
      sleep: async () => undefined,
    })
    expect((await rows(L)).map((r) => [r.comment_key, r.captured_from, r.author_contact_kajabi_id])).toEqual([['700', 'member_page', null], ['701', 'member_page', null]])

    // Same id, different text on one of them: nothing is written for the lesson.
    views = { unread: [c(700, L, { body: 'Same words' }), c(701, L, { body: 'Totally unrelated sentence' })], read: [] }
    const conflict = await run()
    expect(conflict.admin).toMatchObject({ idConflicts: 1, lessonsConflicting: 1, sameIdConfirmed: 1 })
    expect((await rows(L)).every((r) => r.captured_from === 'member_page')).toBe(true)

    // Same text: the rows are claimed (one row each, no duplicates), now carrying the contact id.
    views = { unread: [c(700, L, { body: 'Same words' }), c(701, L, { body: 'Other words' })], read: [] }
    const claimed = await run()
    expect(claimed.admin).toMatchObject({ idConflicts: 0, sameIdConfirmed: 2 })
    expect((await rows(L)).map((r) => [r.comment_key, r.captured_from, r.author_contact_kajabi_id])).toEqual([['700', 'admin_list', '9700'], ['701', 'admin_list', '9701']])

    // The member-page capture does not overwrite them.
    await runCommentsCapture({
      db: supabase,
      courseKajabiId: COURSE,
      lessons: [{ lessonKajabiId: L, url: 'x' }],
      readLesson: async () => member([c(700, L, { body: 'Same words, edited', authorName: 'Display Name' }), c(701, L, { body: 'Other words' })]),
      apply: true,
      timeZone: TZ,
      delayMs: 0,
      sleep: async () => undefined,
    })
    expect((await rows(L)).map((r) => [r.body, r.captured_from, r.author_contact_kajabi_id])).toEqual([['Same words', 'admin_list', '9700'], ['Other words', 'admin_list', '9701']])
  })

  it('updates an admin-account row stored with no name once the capture reads the name, and then writes nothing', async () => {
    const L = L3
    await bronze.from('kajabi_lesson_comments').delete().eq('lesson_kajabi_id', L)
    const noName = [c(800, L, { contactId: null, authorName: '' }), c(801, L, { contactId: null, authorName: '', isReply: true })]
    views = { unread: noName, read: [] }
    parents = new Map([['801', '800']])
    await run()
    expect((await rows(L)).map((r) => [r.comment_key, r.author_name, r.author_contact_kajabi_id])).toEqual([['800', '', null], ['801', '', null]])

    views = { unread: noName.map((x) => ({ ...x, authorName: 'Ada Example' })), read: [] }
    const named = await run()
    expect(named.admin).toMatchObject({ noContact: 2, noContactNamed: 2 })
    expect(named.rows).toMatchObject({ written: 2, unchanged: 0 })
    expect((await rows(L)).map((r) => [r.comment_key, r.author_name, r.author_contact_kajabi_id, r.parent_comment_key])).toEqual([['800', 'Ada Example', null, null], ['801', 'Ada Example', null, '800']])

    const again = await run()
    expect(again.rows).toMatchObject({ written: 0, unchanged: 2 })
  })

  it('holds removals when the list is empty while Bronze holds comments, and stops on a login redirect', async () => {
    views = { unread: [], read: [] }
    const summary = await run()
    expect(summary.rows.removed).toBe(0)
    expect(summary.warnings.join(' ')).toContain('nothing removed')
    await expect(run({ readListPage: async () => { throw new CommentsSessionExpiredError('login') } })).rejects.toBeInstanceOf(CommentsSessionExpiredError)
  })

  it('reads more than 1000 comments of one lesson and stores them all, and a second run adds nothing', async () => {
    const big = Array.from({ length: 1005 }, (_, i) => c(10000 + i, L2))
    views = { unread: big.slice(0, 500), read: big.slice(500) }
    parents = new Map()
    const first = await run()
    expect(first.admin.readComplete).toBe(true)
    expect((await rows(L2)).filter((r) => r.deleted_at === null)).toHaveLength(1005)
    const second = await run()
    expect(second.rows).toMatchObject({ written: 0, removed: 0 })
  })
})
