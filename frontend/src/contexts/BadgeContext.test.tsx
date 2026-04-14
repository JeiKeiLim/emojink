import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import { BadgeProvider, useBadgeCelebration } from './BadgeContext'
import { api } from './AuthContext'
import { badgeEvents } from '../lib/badgeEvents'

function TriggerButton({
  slugs,
  userId,
}: {
  slugs: string[]
  userId?: string
}) {
  const { celebrate } = useBadgeCelebration()
  return (
    <button
      type="button"
      onClick={() => {
        void celebrate(slugs, userId)
      }}
    >
      fire
    </button>
  )
}

function RespondButton() {
  const { celebrateFromResponse } = useBadgeCelebration()
  return (
    <button
      type="button"
      onClick={() => {
        void celebrateFromResponse(
          {
            data: {
              user_id: 'user-99',
              newly_earned: ['first-link'],
            },
            error: null,
          },
        )
      }}
    >
      respond
    </button>
  )
}

describe('BadgeContext', () => {
  beforeEach(() => {
    // jsdom lacks matchMedia; supply a default non-reduced-motion stub.
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('fires a toast for each slug passed to celebrate(), fetching metadata', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          earned: [
            {
              slug: 'first-link',
              name: 'First Link',
              icon_emoji: '🎉',
              description: 'Created your first link',
              earned_at: '2026-04-10T00:00:00',
            },
          ],
          locked: [],
        },
        error: null,
      },
    } as never)

    render(
      <BadgeProvider>
        <TriggerButton slugs={['first-link']} userId="user-42" />
      </BadgeProvider>,
    )

    await act(async () => {
      screen.getByRole('button', { name: 'fire' }).click()
    })

    const toast = await screen.findByTestId('badge-unlock-toast-first-link')
    expect(toast).toHaveTextContent('First Link')
    expect(toast).toHaveTextContent('Created your first link')
    expect(toast).toHaveTextContent('🎉')
  })

  it('fires a toast when a response envelope contains a newly_earned array', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        data: {
          earned: [
            {
              slug: 'first-link',
              name: 'First Link',
              icon_emoji: '🎉',
              description: 'Created your first link',
              earned_at: '2026-04-10T00:00:00',
            },
          ],
          locked: [],
        },
        error: null,
      },
    } as never)

    render(
      <BadgeProvider>
        <RespondButton />
      </BadgeProvider>,
    )

    await act(async () => {
      screen.getByRole('button', { name: 'respond' }).click()
    })

    await waitFor(() =>
      expect(
        screen.getByTestId('badge-unlock-toast-first-link'),
      ).toBeInTheDocument(),
    )
  })

  it('does not fire duplicate toasts for the same slug', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        data: {
          earned: [
            {
              slug: 'first-link',
              name: 'First Link',
              icon_emoji: '🎉',
              description: 'Created your first link',
              earned_at: '2026-04-10T00:00:00',
            },
          ],
          locked: [],
        },
        error: null,
      },
    } as never)

    render(
      <BadgeProvider>
        <TriggerButton slugs={['first-link']} userId="user-42" />
      </BadgeProvider>,
    )

    const btn = screen.getByRole('button', { name: 'fire' })
    await act(async () => {
      btn.click()
    })
    await screen.findByTestId('badge-unlock-toast-first-link')

    await act(async () => {
      btn.click()
    })

    // Still exactly one toast in the stack.
    const toasts = screen.getAllByTestId('badge-unlock-toast-first-link')
    expect(toasts).toHaveLength(1)
  })

  it('fires a toast when badgeEvents.emit is called (bus subscription)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        data: {
          earned: [
            {
              slug: 'first-link',
              name: 'First Link',
              icon_emoji: '🎉',
              description: 'Created your first link',
              earned_at: '2026-04-14T00:00:00',
            },
          ],
          locked: [],
        },
        error: null,
      },
    } as never)

    render(
      <BadgeProvider>
        <div>ready</div>
      </BadgeProvider>,
    )

    await act(async () => {
      badgeEvents.emit({ slugs: ['first-link'], userId: 'user-42' })
    })

    await waitFor(() =>
      expect(
        screen.getByTestId('badge-unlock-toast-first-link'),
      ).toBeInTheDocument(),
    )
    expect(
      screen.getByTestId('badge-unlock-toast-first-link'),
    ).toHaveTextContent('First Link')
  })

  it('dedupes slugs already shown when bus emits them again', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        data: {
          earned: [
            {
              slug: 'first-link',
              name: 'First Link',
              icon_emoji: '🎉',
              description: null,
              earned_at: '2026-04-14T00:00:00',
            },
          ],
          locked: [],
        },
        error: null,
      },
    } as never)

    render(
      <BadgeProvider>
        <div>ready</div>
      </BadgeProvider>,
    )

    await act(async () => {
      badgeEvents.emit({ slugs: ['first-link'], userId: 'user-42' })
    })
    await screen.findByTestId('badge-unlock-toast-first-link')

    await act(async () => {
      badgeEvents.emit({ slugs: ['first-link'], userId: 'user-42' })
    })

    // Only one toast even after a second emit of the same slug.
    expect(
      screen.getAllByTestId('badge-unlock-toast-first-link'),
    ).toHaveLength(1)
  })

  it('only renders the novel slug when bus emits a mixed batch', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        data: {
          earned: [
            {
              slug: 'first-link',
              name: 'First Link',
              icon_emoji: '🎉',
              description: null,
              earned_at: '2026-04-14T00:00:00',
            },
            {
              slug: 'collector',
              name: 'Collector',
              icon_emoji: '🏅',
              description: '5+ links',
              earned_at: '2026-04-14T00:00:00',
            },
          ],
          locked: [],
        },
        error: null,
      },
    } as never)

    render(
      <BadgeProvider>
        <div>ready</div>
      </BadgeProvider>,
    )

    // First emit: only first-link. It renders.
    await act(async () => {
      badgeEvents.emit({ slugs: ['first-link'], userId: 'user-42' })
    })
    await screen.findByTestId('badge-unlock-toast-first-link')

    // Second emit: first-link (dupe) + collector (novel).
    // Only the novel collector toast should appear.
    await act(async () => {
      badgeEvents.emit({
        slugs: ['first-link', 'collector'],
        userId: 'user-42',
      })
    })

    await waitFor(() =>
      expect(
        screen.getByTestId('badge-unlock-toast-collector'),
      ).toBeInTheDocument(),
    )
    expect(
      screen.getAllByTestId('badge-unlock-toast-first-link'),
    ).toHaveLength(1)
  })
})
