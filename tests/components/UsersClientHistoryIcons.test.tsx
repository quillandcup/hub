// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import UsersClient from '@/app/(admin)/admin/users/UsersClient'

const USER = {
  id: 'u1',
  email: 'moss@example.test',
  role: 'admin',
  roles: ['admin'],
  features: [],
  createdAt: '2026-01-01T00:00:00Z',
  staffId: 'stf_AAAAAAAAAAA1',
  staffName: 'Moss Example',
  memberId: 'mbr_AAAAAAAAAAA1',
  memberName: 'Moss Example',
  pending: false,
}

const ROLE_ONLY = { ...USER, id: 'u2', email: 'ada@example.test', role: 'conversion_specialist', roles: ['conversion_specialist'], staffId: null, staffName: null, memberId: null, memberName: null }
const ROSTER_ONLY = { ...USER, id: 'u3', email: 'bo@example.test', role: 'member', roles: [], memberId: null, memberName: null, staffName: 'Bo Example' }

afterEach(() => vi.unstubAllGlobals())

function stubUsers(users: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ users, allMembers: [] }) } as Response)))
}

describe('UsersClient history icons', () => {
  it('puts a history button beside the staff badge and another beside the member badge', async () => {
    stubUsers([USER])
    render(<UsersClient currentUserId="me" />)
    const staffBadge = await screen.findByText(/Moss Example · Admin/)
    const memberLink = screen.getByText(/Member: Moss Example/)
    expect(staffBadge.parentElement!.querySelector('button')).not.toBeNull()
    expect(memberLink.parentElement!.querySelector('button')).not.toBeNull()
  })
})

describe('UsersClient team badge', () => {
  it('shows a person with only a staff login role as team, with their role and no staff record', async () => {
    stubUsers([ROLE_ONLY])
    render(<UsersClient currentUserId="me" />)
    const badge = await screen.findByText('Team · Conversion Specialist')
    expect(badge.parentElement!.querySelector('button')).toBeNull()
  })

  it('shows a person with only a staff record as a team member', async () => {
    stubUsers([ROSTER_ONLY])
    render(<UsersClient currentUserId="me" />)
    expect(await screen.findByText('Bo Example · Team member')).toBeTruthy()
  })

  it('no longer says the role is set on the staff record', async () => {
    stubUsers([USER])
    render(<UsersClient currentUserId="me" />)
    await screen.findByText(/Moss Example · Admin/)
    expect(document.body.textContent).not.toMatch(/set on the staff record/)
  })
})
