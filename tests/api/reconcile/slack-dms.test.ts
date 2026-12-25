import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { GET } from '@/app/api/reconcile/slack-dms/route'

vi.mock('@/modules/chat/slack/dms', () => ({ pullDmsForCoveredMembers: vi.fn(), DMS_STALE_HOURS: 72, DM_SKIP_REASON_LABELS: { no_connection: 'no Slack connection with the DM scopes', claim_refused: 'pull claim refused', no_token: 'no usable token' } }))
vi.mock('@/lib/care-dm', () => ({ projectCareFromDms: vi.fn() }))
vi.mock('@/modules/chat/slack/post', () => ({ chatSlackWritesEnabled: vi.fn(() => true) }))
vi.mock('@/lib/supabase/api-auth', () => ({ requireApiPermission: vi.fn() }))
vi.mock('@/lib/cron-heartbeats', () => ({ pingCronHeartbeat: vi.fn() }))
vi.mock('@/lib/operations-alerts', () => ({ sendOperationsAlert: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceRoleClient: vi.fn(() => ({})) }))
vi.mock('@/lib/data/repos', () => ({ createRepos: vi.fn(() => repos) }))
const repos = vi.hoisted(() => ({ care: { name: 'care' }, careDms: { name: 'careDms' } }))

import { pullDmsForCoveredMembers } from '@/modules/chat/slack/dms'
import { projectCareFromDms } from '@/lib/care-dm'
import { chatSlackWritesEnabled } from '@/modules/chat/slack/post'
import { sendOperationsAlert } from '@/lib/operations-alerts'
import { requireApiPermission } from '@/lib/supabase/api-auth'
import { pingCronHeartbeat } from '@/lib/cron-heartbeats'
import { DMS_STALE_HOURS } from '@/modules/chat/slack/dms'

const request = () => new Request('http://localhost:3000/api/reconcile/slack-dms') as unknown as NextRequest
const clean = { members: 3, conversations: 9, messages: 40, deferred: 0, done: 0, incomplete: 0, stale: 0, skipped: {}, errors: [] as string[] }
const careDone = { tracked: 4, autoTracked: 1, engagements: 3, moved: 2, incomplete: false }

describe('GET /api/reconcile/slack-dms', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(chatSlackWritesEnabled).mockReturnValue(true)
    vi.mocked(requireApiPermission).mockResolvedValue({ user: { id: 'service-role' } as any, forbidden: false, supabase: {} as any })
    vi.mocked(pullDmsForCoveredMembers).mockResolvedValue(clean)
    vi.mocked(projectCareFromDms).mockResolvedValue(careDone)
  })

  it('answers 401 when unauthenticated and 403 when not an admin, and pulls nothing', async () => {
    vi.mocked(requireApiPermission).mockResolvedValue({ user: null, forbidden: false, supabase: {} as any })
    expect((await GET(request())).status).toBe(401)
    vi.mocked(requireApiPermission).mockResolvedValue({ user: { id: 'u' } as any, forbidden: true, supabase: {} as any })
    expect((await GET(request())).status).toBe(403)
    expect(pullDmsForCoveredMembers).not.toHaveBeenCalled()
  })

  it('pulls with a deadline inside the function time, returns the result and pings the heartbeat', async () => {
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, reconciliation: 'slack-dms', ...clean, care: careDone })
    const { deadline } = vi.mocked(pullDmsForCoveredMembers).mock.calls[0][1]
    expect(deadline - Date.now()).toBeGreaterThan(100_000)
    expect(deadline - Date.now()).toBeLessThan(300_000)
    expect(pingCronHeartbeat).toHaveBeenCalledWith('reconcile-slack-dms')
    expect(sendOperationsAlert).not.toHaveBeenCalled()
  })

  it('fills in Hedgie Care from every staff member\'s tracked DMs once the DMs are pulled, with a deadline inside the function time', async () => {
    await GET(request())
    expect(projectCareFromDms).toHaveBeenCalledTimes(1)
    const [deps, scope, options] = vi.mocked(projectCareFromDms).mock.calls[0]
    expect(deps).toMatchObject({ care: repos.care, careDms: repos.careDms, service: repos })
    expect(scope).toBe('all')
    expect(options!.deadline! - Date.now()).toBeGreaterThan(200_000)
    expect(options!.deadline! - Date.now()).toBeLessThan(300_000)
    expect(vi.mocked(pullDmsForCoveredMembers).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(projectCareFromDms).mock.invocationCallOrder[0])
  })

  it('is safe to run twice: the second run reports the same tracked DMs and moves nothing more (the projection only moves times forward)', async () => {
    vi.mocked(projectCareFromDms).mockResolvedValueOnce(careDone).mockResolvedValueOnce({ ...careDone, moved: 0 })
    expect((await (await GET(request())).json()).care).toEqual(careDone)
    expect((await (await GET(request())).json()).care).toEqual({ ...careDone, moved: 0 })
    expect(pingCronHeartbeat).toHaveBeenCalledTimes(2)
  })

  it('reports a Hedgie Care failure with the run\'s other problems, and still returns what the pull did', async () => {
    vi.mocked(projectCareFromDms).mockRejectedValue(new Error('bronze unreachable'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await GET(request())
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({ success: true, ...clean })
    expect(body.care).toBeUndefined()
    expect(sendOperationsAlert).toHaveBeenCalledWith(repos, expect.objectContaining({ problems: ['Hedgie Care from tracked DMs: bronze unreachable'] }))
    expect(pingCronHeartbeat).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('reports a Hedgie Care pass that ran out of time', async () => {
    vi.mocked(projectCareFromDms).mockResolvedValue({ ...careDone, incomplete: true })
    await GET(request())
    expect(sendOperationsAlert).toHaveBeenCalledWith(repos, expect.objectContaining({ problems: ['Hedgie Care from tracked DMs: out of time (the rest next run)'] }))
  })

  it('does nothing off production, and does not ping the heartbeat (nothing ran)', async () => {
    vi.mocked(chatSlackWritesEnabled).mockReturnValue(false)
    const response = await GET(request())
    expect(await response.json()).toMatchObject({ skipped: 'not production' })
    expect(pullDmsForCoveredMembers).not.toHaveBeenCalled()
    expect(projectCareFromDms).not.toHaveBeenCalled()
    expect(pingCronHeartbeat).not.toHaveBeenCalled()
  })

  it('says nothing about members left for the next run while nobody has gone stale, and pings the heartbeat', async () => {
    vi.mocked(pullDmsForCoveredMembers).mockResolvedValue({ ...clean, deferred: 2, incomplete: 1 })
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(sendOperationsAlert).not.toHaveBeenCalled()
    expect(pingCronHeartbeat).toHaveBeenCalledWith('reconcile-slack-dms')
  })

  it('alerts instead of pinging when a DM failed or a member has not been read completely for days', async () => {
    vi.mocked(pullDmsForCoveredMembers).mockResolvedValue({ ...clean, deferred: 2, incomplete: 1, stale: 3, errors: ['member x: boom'] })
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(sendOperationsAlert).toHaveBeenCalledWith(repos, {
      type: 'cron_partial_failure',
      job: 'reconcile-slack-dms',
      problems: [`3 members' DMs not fully read for over ${DMS_STALE_HOURS} hours (2 left and 1 partly read this run)`, 'member x: boom'],
    })
    expect(pingCronHeartbeat).not.toHaveBeenCalled()
  })

  it('adds the count per skip reason to the stale line, in a fixed order, and leaves it out when nothing was skipped', async () => {
    vi.mocked(pullDmsForCoveredMembers).mockResolvedValue({ ...clean, stale: 3, skipped: { no_token: 1, no_connection: 2 } })
    await GET(request())
    expect(sendOperationsAlert).toHaveBeenCalledWith(repos, {
      type: 'cron_partial_failure',
      job: 'reconcile-slack-dms',
      problems: [`3 members' DMs not fully read for over ${DMS_STALE_HOURS} hours (0 left and 0 partly read this run, skipped: 2 no Slack connection with the DM scopes, 1 no usable token)`],
    })
  })

  it('for the backfill button, neither alerts nor pings on a partial run (it repeats until done)', async () => {
    vi.mocked(pullDmsForCoveredMembers).mockResolvedValue({ ...clean, deferred: 2, incomplete: 1, errors: ['member x: boom'] })
    const response = await GET(new Request('http://localhost:3000/api/reconcile/slack-dms?backfill=1') as unknown as NextRequest)
    expect(await response.json()).toMatchObject({ deferred: 2, incomplete: 1, errors: ['member x: boom'] })
    expect(sendOperationsAlert).not.toHaveBeenCalled()
    expect(pingCronHeartbeat).not.toHaveBeenCalled()
  })

  it('alerts and answers 500 when the run fails outright', async () => {
    vi.mocked(pullDmsForCoveredMembers).mockRejectedValue(new Error('db down'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await GET(request())
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'db down' })
    expect(sendOperationsAlert).toHaveBeenCalledWith(repos, expect.objectContaining({ job: 'reconcile-slack-dms', problems: ['failed outright: db down'] }))
    error.mockRestore()
  })
})
