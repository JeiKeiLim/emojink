import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import LandingPage from './LandingPage'
import { AuthProvider, api } from '../contexts/AuthContext'
import { ToastProvider } from '../contexts/ToastContext'

function renderLanding() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <LandingPage />
        </ToastProvider>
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

    // reroll 1 → 2 left
    await userEvent.click(screen.getByTestId('candidate-reroll-btn'))
    await waitFor(() =>
      expect(screen.getByTestId('candidate-emoji')).toHaveTextContent('🌮🦄'),
    )
    expect(screen.getByTestId('candidate-reroll-btn').textContent).toContain(
      'Re-roll (2 left)',
    )

    // reroll 2 → 1 left
    await userEvent.click(screen.getByTestId('candidate-reroll-btn'))
    await waitFor(() =>
      expect(screen.getByTestId('candidate-emoji')).toHaveTextContent('🍕🎉'),
    )
    expect(screen.getByTestId('candidate-reroll-btn').textContent).toContain(
      'Re-roll (1 left)',
    )

    // reroll 3 → 0 left — button becomes disabled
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

    // A 4th click (the "one too many") must not fire another request
    const callsBefore = postSpy.mock.calls.length
    await userEvent.click(rerollBtn)
    expect(postSpy.mock.calls.length).toBe(callsBefore)
  })

  it('confirms the candidate, transitions to success state with CopyButton, and hides the re-roll button', async () => {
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

    // Re-roll UI gone, copy button present
    expect(screen.queryByTestId('candidate-reroll-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('candidate-preview')).not.toBeInTheDocument()
    expect(screen.getByTestId('copy-button')).toBeInTheDocument()
    expect(screen.getByTestId('confirmed-success')).toHaveTextContent('🐙🎨')
    expect(screen.getByTestId('confirmed-success')).toHaveTextContent(
      'localhost:8080/🐙🎨',
    )
  })

  it('copy click in candidate state copies URL, fires confirm POST, and transitions to confirmed', async () => {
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

    // Copy button inside candidate-preview → copies URL + triggers confirm
    const copyBtn = screen.getByTestId('copy-button')
    await userEvent.click(copyBtn)

    // (a) clipboard.writeText was called with the candidate URL
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        'localhost:8080/🐙🎨',
      ),
    )

    // (b) POST /links/candidate/cand-1/confirm was called
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/links/candidate/cand-1/confirm',
      ),
    )

    // (c) state transitions to confirmed
    await waitFor(() =>
      expect(screen.getByTestId('confirmed-success')).toBeInTheDocument(),
    )
    expect(screen.queryByTestId('candidate-preview')).not.toBeInTheDocument()
    expect(screen.getByTestId('confirmed-success')).toHaveTextContent(
      'localhost:8080/🐙🎨',
    )
  })

  it('shows a Go to Profile → link in the confirmed success card when authed with public username', async () => {
    localStorage.setItem('emojink_token', 'fake.jwt.token')
    localStorage.setItem(
      'emojink_user',
      JSON.stringify({ id: 'u1', email: 'alice@example.com' }),
    )

    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: { username: 'alice', is_public: true },
        error: null,
      },
    } as never)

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

    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: { username: null, is_public: true },
        error: null,
      },
    } as never)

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
    // Input still there, can retry
    expect(screen.getByTestId('landing-shorten-btn')).toBeInTheDocument()
  })
})
