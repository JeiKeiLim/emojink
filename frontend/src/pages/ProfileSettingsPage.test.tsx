import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import ProfileSettingsPage from './ProfileSettingsPage'
import { ToastProvider } from '../contexts/ToastContext'
import { AuthProvider, api } from '../contexts/AuthContext'
import { ProfileProvider } from '../contexts/ProfileContext'

vi.mock('../contexts/ProfileContext', async () => {
  const actual = await vi.importActual<typeof import('../contexts/ProfileContext')>('../contexts/ProfileContext')
  return { ...actual }
})

import * as ProfileModule from '../contexts/ProfileContext'

function renderPage() {
  const refreshFn = vi.fn()
  vi.spyOn(ProfileModule, 'useProfile').mockReturnValue({
    profile: null,
    loading: false,
    error: null,
    refresh: refreshFn,
  })
  const result = render(
    <AuthProvider>
      <ProfileProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={['/profile/settings']}>
            <ProfileSettingsPage />
          </MemoryRouter>
        </ToastProvider>
      </ProfileProvider>
    </AuthProvider>,
  )
  return { ...result, refreshFn }
}

function ok<T>(data: T) {
  return { data: { data, error: null } } as never
}

function errEnv(code: string, message: string) {
  return { data: { data: null, error: { code, message } } } as never
}

const sampleProfile = {
  user_id: 'user-1',
  username: 'pizzafan',
  display_name: 'Jamie Pepperoni',
  bio: 'Sharing the best slices of the internet.',
  avatar_emoji: '🍕',
  is_public: true,
  default_expiration: 'never',
  default_emoji_length: 2,
  created_at: '2026-04-01T12:00:00',
  updated_at: '2026-04-01T12:00:00',
}

describe('ProfileSettingsPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('submits PATCH /profiles/me with edited avatar + bio and shows toast', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    const getSpy = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce(ok(sampleProfile))

    const patchSpy = vi.spyOn(api, 'patch').mockResolvedValueOnce(
      ok({
        ...sampleProfile,
        avatar_emoji: '🚀',
        bio: 'New bio',
      }),
    )

    renderPage()

    await waitFor(() =>
      expect(screen.getByTestId('profile-settings-page')).toBeInTheDocument(),
    )

    expect(getSpy).toHaveBeenCalledWith('/profiles/me')

    // Change avatar to 🚀
    await user.click(screen.getByTestId('avatar-option-🚀'))

    // Change bio
    const bioInput = screen.getByTestId('bio-input')
    await user.clear(bioInput)
    await user.type(bioInput, 'New bio')

    // Save
    await user.click(screen.getByTestId('save-button'))

    await waitFor(() => expect(patchSpy).toHaveBeenCalled())
    const [url, body] = patchSpy.mock.calls[0] as [string, Record<string, unknown>]
    expect(url).toBe('/profiles/me')
    expect(body.avatar_emoji).toBe('🚀')
    expect(body.bio).toBe('New bio')
    expect(body.is_public).toBe(true)
    expect(body.default_expiration).toBe('never')
    expect(body.default_emoji_length).toBe(2)

    await waitFor(() =>
      expect(screen.getByTestId('toast')).toHaveTextContent(/saved/i),
    )
  })

  it('handles non-404 availability check errors gracefully (no false "Available")', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    // First GET loads the profile (no username yet so any typed name triggers the check).
    // Second GET is the debounced availability check — reject with a 500.
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce(ok({ ...sampleProfile, username: null }))
      .mockRejectedValueOnce({ response: { status: 500 } })

    renderPage()

    await waitFor(() =>
      expect(screen.getByTestId('profile-settings-page')).toBeInTheDocument(),
    )

    const usernameInput = screen.getByTestId('username-input')
    await user.type(usernameInput, 'newname')

    // Advance past the 500ms debounce so the request fires.
    vi.advanceTimersByTime(600)

    const availability = screen.getByTestId('username-availability')
    await waitFor(() =>
      expect(availability.textContent ?? '').toMatch(/couldn't check/i),
    )

    expect(availability.textContent ?? '').not.toMatch(/✓ Available/)
  })

  it('calls refreshProfile after successful PATCH /me', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    vi.spyOn(api, 'get').mockResolvedValueOnce(ok(sampleProfile))

    vi.spyOn(api, 'patch').mockResolvedValueOnce(
      ok({ ...sampleProfile, bio: 'Updated bio' }),
    )

    const { refreshFn } = renderPage()

    await waitFor(() =>
      expect(screen.getByTestId('profile-settings-page')).toBeInTheDocument(),
    )

    const bioInput = screen.getByTestId('bio-input')
    await user.clear(bioInput)
    await user.type(bioInput, 'Updated bio')

    await user.click(screen.getByTestId('save-button'))

    await waitFor(() =>
      expect(screen.getByTestId('toast')).toHaveTextContent(/saved/i),
    )

    expect(refreshFn).toHaveBeenCalledTimes(1)
  })

  it('calls refreshProfile after successful username claim', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    vi.spyOn(api, 'get')
      .mockResolvedValueOnce(ok({ ...sampleProfile, username: null }))
      .mockResolvedValue(ok({ username: 'newname', is_public: true }))

    vi.spyOn(api, 'post').mockResolvedValueOnce(
      ok({ ...sampleProfile, username: 'newname' }),
    )

    vi.spyOn(api, 'patch').mockResolvedValueOnce(
      ok({ ...sampleProfile, username: 'newname' }),
    )

    const { refreshFn } = renderPage()

    await waitFor(() =>
      expect(screen.getByTestId('profile-settings-page')).toBeInTheDocument(),
    )

    const usernameInput = screen.getByTestId('username-input')
    await user.type(usernameInput, 'newname')

    await user.click(screen.getByTestId('save-button'))

    await waitFor(() =>
      expect(screen.getByTestId('toast')).toHaveTextContent(/saved/i),
    )

    expect(refreshFn).toHaveBeenCalledTimes(1)
  })

  it('shows a friendly error when claiming a taken username', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    // Profile with NO username yet so the form will call POST /profiles/me/username
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce(
        ok({ ...sampleProfile, username: null }),
      )
      // Second GET is the debounced availability check
      .mockResolvedValue(ok({ username: 'newname', is_public: true }))

    const postSpy = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce(errEnv('conflict', "Username 'newname' is already taken"))

    renderPage()

    await waitFor(() =>
      expect(screen.getByTestId('profile-settings-page')).toBeInTheDocument(),
    )

    const usernameInput = screen.getByTestId('username-input')
    await user.type(usernameInput, 'newname')

    await user.click(screen.getByTestId('save-button'))

    await waitFor(() => expect(postSpy).toHaveBeenCalled())
    const firstPostCall = postSpy.mock.calls[0]!
    expect(firstPostCall[0]).toBe('/profiles/me/username')
    expect((firstPostCall[1] as { username: string }).username).toBe('newname')

    await waitFor(() =>
      expect(screen.getByTestId('save-error')).toHaveTextContent(/taken/i),
    )
  })
})
