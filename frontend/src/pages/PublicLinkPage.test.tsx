import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import PublicLinkPage from './PublicLinkPage'
import { ToastProvider } from '../contexts/ToastContext'
import { api } from '../contexts/AuthContext'

function renderAt(path: string) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/p/:emoji" element={<PublicLinkPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
}

describe('PublicLinkPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('renders link details from the public API', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          emoji_code: '🐙🎨',
          original_url: 'https://arxiv.org/abs/2404.01234',
          destination_title: 'Octopus Neural Networks — Deep Dive',
          destination_og_image: null,
          click_count: 2340,
          reactions: { '🔥': 42, '😍': 28, '🤯': 15, '💯': 10, '🎯': 6 },
          creator: {
            username: 'pizzafan',
            display_name: 'Pizza Fan',
            avatar_emoji: '🍕',
          },
          created_at: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(),
        },
        error: null,
      },
    } as never)

    renderAt('/p/%F0%9F%90%99%F0%9F%8E%A8')

    await waitFor(() =>
      expect(screen.getByTestId('public-link-page')).toBeInTheDocument(),
    )

    expect(screen.getByTestId('public-link-emoji')).toHaveTextContent('🐙🎨')
    expect(
      screen.getByText('Octopus Neural Networks — Deep Dive'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('creator-username')).toHaveTextContent(
      '@pizzafan',
    )
    expect(screen.getByTestId('stat-clicks')).toHaveTextContent('2.3k')
    expect(screen.getByTestId('stat-reactions')).toHaveTextContent('101')
    const visit = screen.getByTestId('visit-link-btn')
    expect(visit.tagName).toBe('BUTTON')
    expect(visit).toHaveAttribute('data-href', 'https://arxiv.org/abs/2404.01234')
    expect(visit).toHaveTextContent(/visit/i)
    // ReactionsStrip receives counts from API
    expect(screen.getByTestId('reaction-🔥')).toHaveTextContent('42')
  })

  it('renders creator-username as a Link to /@username when username exists', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          emoji_code: '🐙🎨',
          original_url: 'https://example.com',
          destination_title: 'Example',
          destination_og_image: null,
          click_count: 10,
          reactions: {},
          creator: {
            username: 'alice',
            display_name: 'Alice',
            avatar_emoji: '🐱',
          },
          created_at: new Date().toISOString(),
        },
        error: null,
      },
    } as never)

    renderAt('/p/%F0%9F%90%99%F0%9F%8E%A8')

    await waitFor(() =>
      expect(screen.getByTestId('creator-username')).toBeInTheDocument(),
    )

    const el = screen.getByTestId('creator-username')
    expect(el.tagName).toBe('A')
    expect(el).toHaveAttribute('href', '/@alice')
    expect(el).toHaveTextContent('@alice')
  })

  it('renders creator-username as a span when username is null', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          emoji_code: '🐙🎨',
          original_url: 'https://example.com',
          destination_title: 'Example',
          destination_og_image: null,
          click_count: 10,
          reactions: {},
          creator: {
            username: null,
            display_name: null,
            avatar_emoji: '🕶️',
          },
          created_at: new Date().toISOString(),
        },
        error: null,
      },
    } as never)

    renderAt('/p/%F0%9F%90%99%F0%9F%8E%A8')

    await waitFor(() =>
      expect(screen.getByTestId('creator-username')).toBeInTheDocument(),
    )

    const el = screen.getByTestId('creator-username')
    expect(el.tagName).toBe('SPAN')
    expect(el).toHaveTextContent('@anonymous')
  })

  it('shows a friendly error when the link is not found', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: { data: null, error: { code: 'not_found', message: 'Link not found' } },
    } as never)

    renderAt('/p/nope')

    await waitFor(() =>
      expect(screen.getByTestId('public-link-error')).toBeInTheDocument(),
    )
    expect(screen.getAllByText(/link not found/i).length).toBeGreaterThan(0)
  })
})
