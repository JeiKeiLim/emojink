import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BadgeGrid, {
  type EarnedBadge,
  type LockedBadge,
} from './BadgeGrid'
import { api } from '../contexts/AuthContext'

const earnedSample: EarnedBadge[] = [
  {
    slug: 'first-link',
    name: 'First Link',
    icon_emoji: '🎉',
    description: 'Created your first link',
    earned_at: '2026-04-01T12:00:00',
  },
  {
    slug: 'century-club',
    name: 'Century Club',
    icon_emoji: '💯',
    description: 'Reached 100 total clicks',
    earned_at: '2026-04-02T12:00:00',
  },
]

const lockedSample: LockedBadge[] = [
  {
    slug: 'viral',
    name: 'Going Viral',
    icon_emoji: '🔥',
    description: 'Hit 1000 clicks on a single link',
    threshold: 1000,
    progress_current: 237,
    progress_percent: 23,
  },
]

describe('BadgeGrid', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders earned badges with gradient tiles and locked badges with the locked icon', () => {
    render(<BadgeGrid earned={earnedSample} locked={lockedSample} />)

    // Earned tiles are present and have the earned data-state.
    const first = screen.getByTestId('badge-first-link')
    const century = screen.getByTestId('badge-century-club')
    expect(first).toHaveAttribute('data-state', 'earned')
    expect(century).toHaveAttribute('data-state', 'earned')
    expect(first).toHaveTextContent('🎉')
    expect(century).toHaveTextContent('💯')

    // Locked tile is present, greyed out, and shows the lock icon.
    const locked = screen.getByTestId('badge-locked-viral')
    expect(locked).toHaveAttribute('data-state', 'locked')
    expect(locked).toHaveTextContent('🔒')
  })

  it('shows tooltip with name, description, and progress when hovering a locked badge', async () => {
    const user = userEvent.setup()
    render(<BadgeGrid earned={[]} locked={lockedSample} />)

    // Tooltip not visible before hover.
    expect(screen.queryByTestId('badge-tooltip')).not.toBeInTheDocument()

    await user.hover(screen.getByTestId('badge-locked-viral'))

    const tooltip = await screen.findByTestId('badge-tooltip')
    expect(tooltip).toHaveTextContent('Going Viral')
    expect(tooltip).toHaveTextContent('Hit 1000 clicks on a single link')
    expect(tooltip).toHaveTextContent('237/1000')
  })

  it('shows tooltip with name+description when hovering an earned badge', async () => {
    const user = userEvent.setup()
    render(<BadgeGrid earned={earnedSample} />)

    await user.hover(screen.getByTestId('badge-first-link'))

    const tooltip = await screen.findByTestId('badge-tooltip')
    expect(tooltip).toHaveTextContent('First Link')
    expect(tooltip).toHaveTextContent('Created your first link')
  })

  it('fills remaining slots with empty placeholders to reach minSlots', () => {
    render(<BadgeGrid earned={earnedSample} minSlots={6} />)
    // 2 earned + 4 empty = 6 slots.
    expect(screen.getByTestId('badge-empty-0')).toBeInTheDocument()
    expect(screen.getByTestId('badge-empty-3')).toBeInTheDocument()
    expect(screen.queryByTestId('badge-empty-4')).not.toBeInTheDocument()
  })

  it('fetches badges from GET /users/{userId}/badges when userId prop is provided', async () => {
    const getSpy = vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          earned: [
            {
              slug: 'fetched-badge',
              name: 'Fetched Badge',
              icon_emoji: '🧲',
              description: 'Loaded from API',
              earned_at: '2026-04-10T00:00:00',
            },
          ],
          locked: [
            {
              slug: 'fetched-locked',
              name: 'Still Locked',
              icon_emoji: '🗝️',
              threshold: 10,
              progress_current: 3,
              progress_percent: 30,
            },
          ],
        },
        error: null,
      },
    } as never)

    render(<BadgeGrid userId="user-42" />)

    await waitFor(() => {
      expect(screen.getByTestId('badge-fetched-badge')).toBeInTheDocument()
    })
    expect(screen.getByTestId('badge-locked-fetched-locked')).toBeInTheDocument()
    expect(getSpy).toHaveBeenCalledWith('/users/user-42/badges')
  })
})

describe('BadgeGrid responsive hint', () => {
  beforeEach(() => {
    // jsdom does not implement layout; we only assert the inline style.
  })

  it('uses a 6-column grid by default', () => {
    render(<BadgeGrid earned={earnedSample} />)
    const grid = screen.getByTestId('badge-grid')
    expect(grid).toHaveStyle({ display: 'grid' })
    // The CSS variable default is 6; the media-query override (3 cols) is
    // validated by inspecting the injected <style> rule below.
    const style = grid.querySelector('style')
    expect(style?.textContent).toContain('--badge-cols: 3')
  })
})
