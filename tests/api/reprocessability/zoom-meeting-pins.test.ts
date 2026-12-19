import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { getTestSupabaseAdminClient, getTestAuthHeaders, getTestApiBaseUrl } from '../../helpers/supabase'
import { seedReferenceData } from '../../helpers/seed-data'
import { apiFetch } from '../../helpers/api-fetch'
import { SupabaseZoomRepository } from '@/lib/data/zoom'
import type { Db } from '@/lib/data/db'

/**
 * A Zoom link staff pin to a prickle decides which meetings count as that prickle's attendance, in place of time overlap alone:
 * a pinned meeting attaches only to the prickles it is pinned to, a pinned prickle only to meetings pinned to it, and the time a
 * pinned meeting spends outside its prickles becomes a Pop-Up Prickle of that meeting, never attendance at another prickle.
 * Pins are Local data read by the attendance run, so the same run gives the same rows, and taking a pin back restores the old result.
 *
 * The real case: a retreat ran on a link of a Zoom account the Hub does not import. Its calendar prickle overlapped the shared
 * room's meetings that afternoon, so one member's two short joins to the shared room counted as retreat attendance.
 */
describe('Zoom meeting pins and attendance reprocessing', () => {
  const supabase = getTestSupabaseAdminClient()
  const zoom = new SupabaseZoomRepository(supabase as unknown as Db)
  const range = { from: '2099-08-25', to: '2099-08-25' }
  const RUN = `${Date.now()}`
  // Zoom meeting ids are digits; these are made up and never used by another run's data.
  const SHARED_ROOM = `88${RUN.slice(-9)}`
  const RETREAT_LINK = `89${RUN.slice(-9)}`
  const at = (time: string) => `2099-08-25T${time}:00Z`

  let typeId: string
  let retreatId: string
  let noonId: string
  let visitorId: string // two short joins to the shared room
  let guestId: string // the whole retreat, in the retreat's own room
  const visitorName = `Pin Visitor ${RUN}`
  const guestName = `Pin Guest ${RUN}`
  const sharedUuid = `test-pin-shared-${RUN}`
  const retreatUuid = `test-pin-retreat-${RUN}`

  const processAttendance = async () => {
    const response = await apiFetch(`${getTestApiBaseUrl()}/api/process/attendance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getTestAuthHeaders() },
      body: JSON.stringify({ fromDate: range.from, toDate: range.to }),
    })
    const body = await response.json()
    expect(body.success).toBe(true)
  }
  /** Who attended what, as "calendar:<prickle name>" or "pup", with their time: stable across runs. */
  const attendanceOf = async (memberId: string) => {
    const { data } = await supabase.from('prickle_attendance').select('prickle_id, join_time, leave_time').eq('member_id', memberId).order('join_time')
    const ids = [...new Set((data ?? []).map((a) => a.prickle_id))]
    const { data: prickles } = await supabase.from('prickles').select('id, source, zoom_meeting_uuid').in('id', ids)
    const byId = new Map((prickles ?? []).map((p) => [p.id, p]))
    return (data ?? []).map((a) => {
      const p = byId.get(a.prickle_id)!
      const where = p.source === 'calendar' ? (p.id === retreatId ? 'retreat' : 'noon') : 'pup'
      return `${where} ${a.join_time.slice(11, 16)}-${a.leave_time.slice(11, 16)}`
    })
  }
  const pupIds = async () =>
    ((await supabase.from('prickles').select('id').eq('source', 'zoom').in('zoom_meeting_uuid', [sharedUuid, retreatUuid])).data ?? []).map((p) => p.id).sort()

  const clean = async () => {
    await supabase.from('prickle_attendance').delete().lt('join_time', '2099-08-26T00:00:00Z').gt('leave_time', `${range.from}T00:00:00Z`)
    await supabase.from('prickles').delete().eq('source', 'zoom').lt('start_time', '2099-08-26T00:00:00Z').gt('end_time', `${range.from}T00:00:00Z`)
    await supabase.schema('bronze').from('zoom_attendees').delete().in('meeting_uuid', [sharedUuid, retreatUuid])
    await supabase.schema('bronze').from('zoom_meetings').delete().in('meeting_uuid', [sharedUuid, retreatUuid])
  }

  const member = async (name: string, email: string) =>
    (await supabase.from('members').insert({ name, email, joined_at: '2022-01-01', status: 'active' }).select('id').single()).data!.id as string

  beforeAll(async () => {
    await seedReferenceData()
    await clean()
    visitorId = await member(visitorName, `pin-visitor-${RUN}@example.com`)
    guestId = await member(guestName, `pin-guest-${RUN}@example.com`)
    typeId = (await supabase.from('prickle_types').insert({ name: `Pin Test ${RUN}`, normalized_name: `pin-test-${RUN}`, purpose: 'writing' }).select('id').single()).data!.id
    const rows = (
      await supabase
        .from('prickles')
        .insert([
          { type_id: typeId, title: `Retreat ${RUN}`, start_time: at('13:00'), end_time: at('17:00'), source: 'calendar' },
          { type_id: typeId, title: `Noon writing ${RUN}`, start_time: at('12:00'), end_time: at('14:00'), source: 'calendar' },
        ])
        .select('id, title')
    ).data!
    retreatId = rows.find((r) => r.title === `Retreat ${RUN}`)!.id
    noonId = rows.find((r) => r.title === `Noon writing ${RUN}`)!.id

    // The shared room: the visitor's two short joins, during the retreat's afternoon.
    await zoom.upsertMeeting({ meeting_uuid: sharedUuid, meeting_id: SHARED_ROOM, topic: 'Shared room', start_time: at('14:00'), end_time: at('15:00'), duration_minutes: 60, data: {} })
    await zoom.upsertAttendees(
      [
        ['14:05', '14:10'],
        ['14:30', '14:35'],
      ].map(([join, leave]) => ({ meeting_id: SHARED_ROOM, meeting_uuid: sharedUuid, name: visitorName, email: null, join_time: at(join), leave_time: at(leave), duration: 5 }))
    )
    // The retreat's own room, as it will look once its account is imported: the guest stays from before the retreat to after it.
    await zoom.upsertMeeting({ meeting_uuid: retreatUuid, meeting_id: RETREAT_LINK, topic: 'Retreat', start_time: at('12:00'), end_time: at('17:30'), duration_minutes: 330, data: {} })
    await zoom.upsertAttendees([{ meeting_id: RETREAT_LINK, meeting_uuid: retreatUuid, name: guestName, email: null, join_time: at('12:00'), leave_time: at('17:30'), duration: 330 }])
  })

  afterAll(async () => {
    await supabase.from('prickle_attendance').delete().in('member_id', [visitorId, guestId])
    await supabase.from('member_activities').delete().in('member_id', [visitorId, guestId])
    await clean()
    await supabase.from('prickles').delete().in('id', [retreatId, noonId]) // their pins go with them
    await supabase.from('prickle_types').delete().eq('id', typeId)
    await supabase.from('members').delete().in('id', [visitorId, guestId])
  })

  it('with no pin, matches by time alone: the shared room counts as retreat attendance, and the retreat room spreads over both prickles', async () => {
    await processAttendance()

    expect(await attendanceOf(visitorId)).toEqual(['retreat 14:05-14:10', 'retreat 14:30-14:35'])
    expect(await pupIds()).toHaveLength(1) // only the retreat room's 30 minutes after the last prickle, as today
    // The retreat room overlaps both calendar prickles, so the guest is counted at both.
    expect((await attendanceOf(guestId)).some((a) => a.startsWith('noon'))).toBe(true)
    expect((await attendanceOf(guestId)).some((a) => a.startsWith('retreat'))).toBe(true)
  })

  it('pinning the retreat link to the retreat keeps the shared room out of it (a Pop-Up Prickle of the shared room instead)', async () => {
    await zoom.addMeetingPin({ zoomMeetingId: RETREAT_LINK, prickleId: retreatId, createdBy: null })
    await processAttendance()

    // Not attendance at the retreat any more: the two joins are the shared room's own session.
    expect(await attendanceOf(visitorId)).toEqual(['pup 14:05-14:10', 'pup 14:30-14:35'])
    expect(await pupIds()).toHaveLength(3) // the shared room's, and the retreat room's time before and after the retreat (below)
  })

  it('attaches the pinned retreat room only to the retreat, and its time outside the retreat becomes Pop-Up Prickles of that room, not noon attendance', async () => {
    const guest = await attendanceOf(guestId)

    expect(guest.some((a) => a.startsWith('noon'))).toBe(false)
    // The 60 minutes before the retreat and the 30 after it are each longer than the 20 minute margin, so each is a Pop-Up Prickle (as for any meeting).
    expect(guest).toEqual(['pup 12:00-13:00', 'retreat 13:00-17:00', 'pup 17:00-17:30'])
  })

  it('gives the same prickles and attendance when the pinned data is processed again', async () => {
    const before = { pups: await pupIds(), visitor: await attendanceOf(visitorId), guest: await attendanceOf(guestId) }
    await processAttendance()

    expect({ pups: await pupIds(), visitor: await attendanceOf(visitorId), guest: await attendanceOf(guestId) }).toEqual(before)
  })

  it('takes the pin back: the next run matches by time again, as if it had never been pinned', async () => {
    expect(await zoom.removeMeetingPin({ zoomMeetingId: RETREAT_LINK, prickleId: retreatId })).toBe(true)
    await processAttendance()

    expect(await attendanceOf(visitorId)).toEqual(['retreat 14:05-14:10', 'retreat 14:30-14:35'])
    expect(await pupIds()).toHaveLength(1) // only the retreat room's 30 minutes after the last prickle, as today
    expect((await attendanceOf(guestId)).some((a) => a.startsWith('noon'))).toBe(true)
  })

  it('keeps a meeting pinned to a prickle it does not overlap away from the prickle it does overlap', async () => {
    // A pin to the noon prickle for the shared room's link: the shared room attaches to noon only, which it does not overlap.
    await zoom.addMeetingPin({ zoomMeetingId: SHARED_ROOM, prickleId: noonId, createdBy: null })
    await processAttendance()

    expect((await attendanceOf(visitorId)).every((a) => a.startsWith('pup'))).toBe(true)
    await zoom.removeMeetingPin({ zoomMeetingId: SHARED_ROOM, prickleId: noonId })
  })
})
