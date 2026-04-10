import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import PublicProfilePage from './PublicProfilePage'
import { api } from '../contexts/AuthContext'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/:usernameSlug" element={<PublicProfilePage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('PublicProfilePage', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('renders the public profile hero + stats from the API', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          user_id: 'u1',
          username: 'pizzafan',
          display_name: 'Jamie Pepperoni',
          bio: 'Sharing the best slices of the internet.',
          avatar_emoji: '🍕',
          stats: { link_count: 47, total_clicks: 12345 },
          badges: [
            {
              slug: 'first-link',
              name: 'First Link',
              icon_emoji: '🎉',
              description: 'Created your first link',
              earned_at: '2026-04-01T12:00:00',
            },
          ],
          created_at: '2026-04-01T12:00:00',
        },
        error: null,
      },
    } as never)

    renderAt('/@pizzafan')

    await waitFor(() =>
      expect(screen.getByTestId('public-profile-page')).toBeInTheDocument(),
    )

    expect(screen.getByTestId('profile-username')).toHaveTextContent(
      '@pizzafan',
    )
    expect(screen.getByTestId('profile-display-name')).toHaveTextContent(
      'Jamie Pepperoni',
    )
    expect(screen.getByTestId('stat-links')).toHaveTextContent('47')
    expect(screen.getByTestId('stat-clicks')).toHaveTextContent('12.3k')
    expect(screen.getByTestId('stat-badges')).toHaveTextContent('1')
    expect(screen.getByTestId('badge-first-link')).toBeInTheDocument()
  })

  it('shows stats.reaction_count for the Reactions stat, not badges.length', async () => {
    // Regression: early builds rendered badges.length in the reactions stat.
    // The contract is: stat-reactions = stats.reaction_count from the API.
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          user_id: 'u1',
          username: 'test',
          display_name: 'Test',
          bio: '',
          avatar_emoji: '🍕',
          stats: { link_count: 5, total_clicks: 100, reaction_count: 42 },
          badges: [
            {
              slug: 'first-link',
              name: 'First Link',
              icon_emoji: '🎉',
              earned_at: '2026-04-01T00:00:00',
            },
            {
              slug: 'century-club',
              name: 'Century',
              icon_emoji: '💯',
              earned_at: '2026-04-02T00:00:00',
            },
          ],
          public_links: [],
          created_at: '2026-04-01T00:00:00',
        },
        error: null,
      },
    } as never)

    renderAt('/@test')

    const stat = await screen.findByTestId('stat-reactions')
    expect(stat).toHaveTextContent('42')
    expect(stat).not.toHaveTextContent(/^2$/)
    // Sanity: badges stat still reflects badges.length independently.
    expect(screen.getByTestId('stat-badges')).toHaveTextContent('2')
  })

  it('shows the 404 fallback when the profile is private or missing', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: null,
        error: { code: 'not_found', message: 'Profile not found' },
      },
    } as never)

    renderAt('/@ghost')

    await waitFor(() =>
      expect(screen.getByTestId('public-profile-not-found')).toBeInTheDocument(),
    )
    expect(screen.getByText(/profile not found/i)).toBeInTheDocument()
  })
})
