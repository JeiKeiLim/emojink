import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import LandingPage from './LandingPage'
import { AuthProvider, api } from '../contexts/AuthContext'
import { ProfileProvider } from '../contexts/ProfileContext'
import { ToastProvider } from '../contexts/ToastContext'
import type { Profile } from '../contexts/ProfileContext'
import { PUBLIC_HOST } from '../config'

vi.mock('../contexts/ProfileContext', async () => {
  const actual = await vi.importActual<typeof import('../contexts/ProfileContext')>('../contexts/ProfileContext')
  return { ...actual }
})

import * as ProfileModule from '../contexts/ProfileContext'

function mockProfile(profile: Profile | null) {
  vi.spyOn(ProfileModule, 'useProfile').mockReturnValue({
    profile,
    loading: false,
    error: null,
    refresh: vi.fn(),
  })
}

function renderLanding() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ProfileProvider>
          <ToastProvider>
            <LandingPage />
          </ToastProvider>
        </ProfileProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

function envelope<T>(data: T, status = 200) {
  return { data: { data, error: null }, status }
}

describe('LandingPage candidate → reroll → confirm flow', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('POSTs /links/candidate on Shorten click and renders emoji + Keep/Re-roll buttons', async () => {
    mockProfile(null)
    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce(
      envelope({
        candidate_id: 'cand-1',
        emoji_code: '🐙🎨',
        rerolls_remaining: 3,
      }) as never,
    )

    renderLanding()

    const input = screen.getByTestId('landing-url-input')
    await userEvent.type(input, 'https://arxiv.org/abs/2404.01234')
    await userEvent.click(screen.getByTestId('landing-shorten-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('candidate-preview')).toBeInTheDocument(),
    )
    expect(postSpy).toHaveBeenCalledWith('/links/candidate', {
      url: 'https://arxiv.org/abs/2404.01234',
    })
    expect(screen.getByTestId('candidate-emoji')).toHaveTextContent('🐙🎨')
    expect(screen.getByTestId('candidate-keep-btn')).toBeInTheDocument()
    const rerollBtn = screen.getByTestId(
      'candidate-reroll-btn',
    ) as HTMLButtonElement
    expect(rerollBtn.textContent).toContain('Re-roll (3 left)')
    expect(rerollBtn.disabled).toBe(false)
  })

  it('allows exactly 3 rerolls then disables the button and shows no-rerolls hint', async () => {
    mockProfile(null)
    const postSpy = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce(
        envelope({
          candidate_id: 'cand-1',
          emoji_code: '🐙🎨',
          rerolls_remaining: 3,
        }) as never,
      )
      .mockResolvedValueOnce(
        envelope({
          candidate_id: 'cand-1',
          emoji_code: '🌮🦄',
          rerolls_remaining: 2,
        }) as never,
      )
      .mockResolvedValueOnce(
        envelope({
          candidate_id: 'cand-1',
          emoji_code: '🍕🎉',
          rerolls_remaining: 1,
        }) as never,
      )
      .mockResolvedValueOnce(
        envelope({
          candidate_id: 'cand-1',
          emoji_code: '🚀✨',
          rerolls_remaining: 0,
        }) as never,
      )

    renderLanding()

    await userEvent.type(
      screen.getByTestId('landing-url-input'),
      'https://example.com',
    )
    await userEvent.click(screen.getByTestId('landing-shorten-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('candidate-emoji')).toHaveTextContent('🐙🎨'),
    )

    await userEvent.click(screen.getByTestId('candidate-reroll-btn'))
    await waitFor(() =>
      expect(screen.getByTestId('candidate-emoji')).toHaveTextContent('🌮🦄'),
    )
    expect(screen.getByTestId('candidate-reroll-btn').textContent).toContain(
      'Re-roll (2 left)',
    )

    await userEvent.click(screen.getByTestId('candidate-reroll-btn'))
    await waitFor(() =>
      expect(screen.getByTestId('candidate-emoji')).toHaveTextContent('🍕🎉'),
    )
    expect(screen.getByTestId('candidate-reroll-btn').textContent).toContain(
      'Re-roll (1 left)',
    )

    await userEvent.click(screen.getByTestId('candidate-reroll-btn'))
    await waitFor(() =>
      expect(screen.getByTestId('candidate-emoji')).toHaveTextContent('🚀✨'),
    )
    const rerollBtn = screen.getByTestId(
      'candidate-reroll-btn',
    ) as HTMLButtonElement
    expect(rerollBtn.textContent).toContain('Re-roll (0 left)')
    expect(rerollBtn.disabled).toBe(true)
    expect(screen.getByTestId('no-rerolls-hint')).toBeInTheDocument()

    const callsBefore = postSpy.mock.calls.length
    await userEvent.click(rerollBtn)
    expect(postSpy.mock.calls.length).toBe(callsBefore)
  })

  it('confirms the candidate, transitions to success state with CopyButton, and hides the re-roll button', async () => {
    mockProfile(null)
    vi.spyOn(api, 'post')
      .mockResolvedValueOnce(
        envelope({
          candidate_id: 'cand-1',
          emoji_code: '🐙🎨',
          rerolls_remaining: 3,
        }) as never,
      )
      .mockResolvedValueOnce(
        envelope(
          {
            emoji_code: '🐙🎨',
            original_url: 'https://example.com',
            created_at: new Date().toISOString(),
            expires_at: null,
          },
          201,
        ) as never,
      )

    renderLanding()

    await userEvent.type(
      screen.getByTestId('landing-url-input'),
      'https://example.com',
    )
    await userEvent.click(screen.getByTestId('landing-shorten-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('candidate-keep-btn')).toBeInTheDocument(),
    )
    await userEvent.click(screen.getByTestId('candidate-keep-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('confirmed-success')).toBeInTheDocument(),
    )

    expect(screen.queryByTestId('candidate-reroll-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('candidate-preview')).not.toBeInTheDocument()
    expect(screen.getByTestId('copy-button')).toBeInTheDocument()
    expect(screen.getByTestId('confirmed-success')).toHaveTextContent('🐙🎨')
    expect(screen.getByTestId('confirmed-success')).toHaveTextContent(
      `${PUBLIC_HOST}/🐙🎨`,
    )
  })

  it('copy click in candidate state copies URL, fires confirm POST, and transitions to confirmed', async () => {
    mockProfile(null)
    const postSpy = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce(
        envelope({
          candidate_id: 'cand-1',
          emoji_code: '🐙🎨',
          rerolls_remaining: 3,
        }) as never,
      )
      .mockResolvedValueOnce(
        envelope(
          {
            emoji_code: '🐙🎨',
            original_url: 'https://example.com',
            created_at: new Date().toISOString(),
            expires_at: null,
          },
          201,
        ) as never,
      )

    renderLanding()

    await userEvent.type(
      screen.getByTestId('landing-url-input'),
      'https://example.com',
    )
    await userEvent.click(screen.getByTestId('landing-shorten-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('candidate-preview')).toBeInTheDocument(),
    )

    const copyBtn = screen.getByTestId('copy-button')
    await userEvent.click(copyBtn)

    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        `${PUBLIC_HOST}/🐙🎨`,
      ),
    )

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/links/candidate/cand-1/confirm',
      ),
    )

    await waitFor(() =>
      expect(screen.getByTestId('confirmed-success')).toBeInTheDocument(),
    )
    expect(screen.queryByTestId('candidate-preview')).not.toBeInTheDocument()
    expect(screen.getByTestId('confirmed-success')).toHaveTextContent(
      `${PUBLIC_HOST}/🐙🎨`,
    )
  })

  it('shows a Go to Profile → link in the confirmed success card when authed with public username', async () => {
    localStorage.setItem('emojink_token', 'fake.jwt.token')
    localStorage.setItem(
      'emojink_user',
      JSON.stringify({ id: 'u1', email: 'alice@example.com' }),
    )

    mockProfile({ username: 'alice', is_public: true })

    vi.spyOn(api, 'post')
      .mockResolvedValueOnce(
        envelope({
          candidate_id: 'cand-1',
          emoji_code: '🐙🎨',
          rerolls_remaining: 3,
        }) as never,
      )
      .mockResolvedValueOnce(
        envelope(
          {
            id: 'link-1',
            emoji_code: '🐙🎨',
            original_url: 'https://example.com',
            created_at: new Date().toISOString(),
            expires_at: null,
          },
          201,
        ) as never,
      )

    renderLanding()

    await userEvent.type(
      screen.getByTestId('landing-url-input'),
      'https://example.com',
    )
    await userEvent.click(screen.getByTestId('landing-shorten-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('candidate-keep-btn')).toBeInTheDocument(),
    )
    await userEvent.click(screen.getByTestId('candidate-keep-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('confirmed-success')).toBeInTheDocument(),
    )

    const goToProfile = await screen.findByTestId('landing-go-to-profile')
    expect(goToProfile).toHaveAttribute('href', '/@alice')
    expect(goToProfile).toHaveTextContent(/Go to Profile/i)
  })

  it('does NOT show Go to Profile → link when the authed user has no public username', async () => {
    localStorage.setItem('emojink_token', 'fake.jwt.token')
    localStorage.setItem(
      'emojink_user',
      JSON.stringify({ id: 'u1', email: 'alice@example.com' }),
    )

    mockProfile({ username: null, is_public: true })

    vi.spyOn(api, 'post')
      .mockResolvedValueOnce(
        envelope({
          candidate_id: 'cand-1',
          emoji_code: '🐙🎨',
          rerolls_remaining: 3,
        }) as never,
      )
      .mockResolvedValueOnce(
        envelope(
          {
            id: 'link-1',
            emoji_code: '🐙🎨',
            original_url: 'https://example.com',
            created_at: new Date().toISOString(),
            expires_at: null,
          },
          201,
        ) as never,
      )

    renderLanding()

    await userEvent.type(
      screen.getByTestId('landing-url-input'),
      'https://example.com',
    )
    await userEvent.click(screen.getByTestId('landing-shorten-btn'))

    await userEvent.click(
      await screen.findByTestId('candidate-keep-btn'),
    )

    await waitFor(() =>
      expect(screen.getByTestId('confirmed-success')).toBeInTheDocument(),
    )

    expect(
      screen.queryByTestId('landing-go-to-profile'),
    ).not.toBeInTheDocument()
  })

  it('surfaces backend errors without transitioning past idle', async () => {
    mockProfile(null)
    vi.spyOn(api, 'post').mockRejectedValueOnce({
      response: { data: { detail: 'Rate limited' } },
    })

    renderLanding()

    await userEvent.type(
      screen.getByTestId('landing-url-input'),
      'https://example.com',
    )
    await userEvent.click(screen.getByTestId('landing-shorten-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('landing-error')).toHaveTextContent(
        'Rate limited',
      ),
    )
    expect(screen.queryByTestId('candidate-preview')).not.toBeInTheDocument()
    expect(screen.getByTestId('landing-shorten-btn')).toBeInTheDocument()
  })
})
