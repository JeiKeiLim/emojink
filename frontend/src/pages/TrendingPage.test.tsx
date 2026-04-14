import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import TrendingPage from './TrendingPage'
import { ToastProvider } from '../contexts/ToastContext'
import { api } from '../contexts/AuthContext'

function LocationProbe() {
  return <div data-testid="public-location">public page</div>
}

function renderTrending() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/trending']}>
        <Routes>
          <Route path="/trending" element={<TrendingPage />} />
          <Route path="/p/:emoji" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
}

describe('TrendingPage row click behavior', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        items: [
          {
            emoji_code: '🐙🎨',
            click_count: 2340,
            created_at: new Date().toISOString(),
            top_reaction_emoji: '❤️',
            top_reaction_count: 1500,
          },
          {
            emoji_code: '🎉🔥',
            click_count: 120,
            created_at: new Date().toISOString(),
            top_reaction_emoji: null,
            top_reaction_count: 0,
          },
          {
            emoji_code: '🌮🚀',
            click_count: 50,
            created_at: new Date().toISOString(),
            top_reaction_emoji: '😂',
            top_reaction_count: 0,
          },
        ],
      },
    } as never)
  })

  it('navigates to /p/{emoji} when the trending row is clicked', async () => {
    renderTrending()

    await waitFor(() =>
      expect(screen.getByTestId('trending-row-🐙🎨')).toBeInTheDocument(),
    )
    const row = screen.getByTestId('trending-row-🐙🎨')
    expect(row).toHaveAttribute('href', '/p/%F0%9F%90%99%F0%9F%8E%A8')

    await userEvent.click(row)
    await waitFor(() =>
      expect(screen.getByTestId('public-location')).toBeInTheDocument(),
    )
  })

  it('copy button click does NOT navigate (stopPropagation)', async () => {
    renderTrending()

    await waitFor(() =>
      expect(screen.getByTestId('trending-row-🐙🎨')).toBeInTheDocument(),
    )
    const row = screen.getByTestId('trending-row-🐙🎨')
    const copyButton = row.querySelector(
      '[data-testid="copy-button"]',
    ) as HTMLButtonElement
    expect(copyButton).not.toBeNull()

    const writeSpy = vi.spyOn(navigator.clipboard, 'writeText')
    await userEvent.click(copyButton)

    expect(writeSpy).toHaveBeenCalledTimes(1)
    expect(writeSpy).toHaveBeenCalledWith(
      expect.stringContaining('🐙🎨'),
    )
    // Navigation did NOT happen — we are still on the trending page.
    expect(screen.queryByTestId('public-location')).toBeNull()
    expect(screen.getByRole('heading', { name: /trending now/i })).toBeInTheDocument()
  })
})

describe('TrendingPage top reaction display (F13)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        items: [
          {
            emoji_code: '🐙🎨',
            click_count: 2340,
            created_at: new Date().toISOString(),
            top_reaction_emoji: '❤️',
            top_reaction_count: 1500,
          },
          {
            emoji_code: '🎉🔥',
            click_count: 120,
            created_at: new Date().toISOString(),
            top_reaction_emoji: null,
            top_reaction_count: 0,
          },
          {
            emoji_code: '🌮🚀',
            click_count: 50,
            created_at: new Date().toISOString(),
            top_reaction_emoji: '😂',
            top_reaction_count: 0,
          },
          {
            emoji_code: '🐶🦴',
            click_count: 80,
            created_at: new Date().toISOString(),
            top_reaction_emoji: '👍',
            top_reaction_count: 7,
          },
        ],
      },
    } as never)
  })

  it('renders the top reaction emoji and k-formatted count when present', async () => {
    renderTrending()

    await waitFor(() =>
      expect(screen.getByTestId('trending-row-🐙🎨')).toBeInTheDocument(),
    )
    const reaction = screen.getByTestId('trending-top-reaction-🐙🎨')
    expect(reaction).toBeInTheDocument()
    expect(reaction.textContent).toContain('❤️')
    expect(reaction.textContent).toContain('1.5k')
    expect(reaction.textContent).toContain('·')
  })

  it('renders the top reaction with raw count when below 1000', async () => {
    renderTrending()

    await waitFor(() =>
      expect(screen.getByTestId('trending-row-🐶🦴')).toBeInTheDocument(),
    )
    const reaction = screen.getByTestId('trending-top-reaction-🐶🦴')
    expect(reaction).toBeInTheDocument()
    expect(reaction.textContent).toContain('👍')
    expect(reaction.textContent).toContain('7')
    expect(reaction.textContent).not.toContain('k')
  })

  it('does NOT render the top reaction span when top_reaction_emoji is null', async () => {
    renderTrending()

    await waitFor(() =>
      expect(screen.getByTestId('trending-row-🎉🔥')).toBeInTheDocument(),
    )
    expect(screen.queryByTestId('trending-top-reaction-🎉🔥')).toBeNull()
    const row = screen.getByTestId('trending-row-🎉🔥')
    expect(row.textContent).not.toContain('·')
  })

  it('does NOT render the top reaction span when top_reaction_count is 0', async () => {
    renderTrending()

    await waitFor(() =>
      expect(screen.getByTestId('trending-row-🌮🚀')).toBeInTheDocument(),
    )
    expect(screen.queryByTestId('trending-top-reaction-🌮🚀')).toBeNull()
    const row = screen.getByTestId('trending-row-🌮🚀')
    expect(row.textContent).not.toContain('😂')
  })
})
