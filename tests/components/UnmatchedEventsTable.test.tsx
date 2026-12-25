// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import UnmatchedEventsTable from '@/app/(admin)/admin/data/prickle-types/UnmatchedEventsTable'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))

const group = {
  summary: 'Morning Sprint',
  count: 3,
  eventIds: [],
  calendarEventIds: [],
  suggestedType: null,
  suggestedHost: null,
}

const members = [{ id: 'm1', name: 'Ada Example', displayName: null, email: 'ada@example.com' }]

async function openHostInput() {
  const view = render(<UnmatchedEventsTable eventGroups={[group]} prickleTypes={[]} />)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  return { view, input: screen.getByPlaceholderText('Search for a member or leave empty...') }
}

describe('UnmatchedEventsTable host dropdown', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ members }) })))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('closes the dropdown a moment after blur', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { input } = await openHostInput()
    fireEvent.focus(input)
    expect(screen.getByText('ada@example.com')).toBeTruthy()
    fireEvent.blur(input)
    expect(screen.getByText('ada@example.com')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(screen.queryByText('ada@example.com')).toBeNull()
  })

  it('leaves no close timer pending once it unmounts after a blur', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { view, input } = await openHostInput()
    fireEvent.focus(input)
    fireEvent.blur(input)
    expect(vi.getTimerCount()).toBe(1)

    view.unmount()

    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(500)
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })
})
