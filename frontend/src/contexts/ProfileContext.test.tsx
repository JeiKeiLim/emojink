import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider, api } from './AuthContext'
import { ProfileProvider, useProfile } from './ProfileContext'

function envelope<T>(data: T) {
  return { data: { data, error: null } }
}

function authedStorage() {
  localStorage.setItem('emojink_token', 'fake.jwt.token')
  localStorage.setItem(
    'emojink_user',
    JSON.stringify({ id: 'u1', email: 'alice@example.com' }),
  )
}

function ProfileDisplay({ onRefresh }: { onRefresh?: () => void }) {
  const { profile, loading, error, refresh } = useProfile()
  return (
    <div>
      <div data-testid="profile-loading">{loading ? 'loading' : 'idle'}</div>
      <div data-testid="profile-error">{error ?? ''}</div>
      <div data-testid="profile-username">{profile?.username ?? 'none'}</div>
      <div data-testid="profile-public">{profile?.is_public ? 'public' : 'private'}</div>
      <button
        data-testid="refresh-btn"
        onClick={async () => {
          await refresh()
          onRefresh?.()
        }}
      >
        Refresh
      </button>
    </div>
  )
}

function renderWithProfile() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ProfileProvider>
          <ProfileDisplay />
        </ProfileProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('ProfileContext', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('fetches /profiles/me when user is authenticated and exposes profile data', async () => {
    authedStorage()
    vi.spyOn(api, 'get').mockResolvedValueOnce(
      envelope({ username: 'alice', is_public: true }) as never,
    )

    renderWithProfile()

    await waitFor(() =>
      expect(screen.getByTestId('profile-username')).toHaveTextContent('alice'),
    )
    expect(screen.getByTestId('profile-public')).toHaveTextContent('public')
  })

  it('refresh() triggers a new fetch and updates the profile value', async () => {
    authedStorage()
    const getSpy = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce(
        envelope({ username: 'alice', is_public: true }) as never,
      )
      .mockResolvedValueOnce(
        envelope({ username: 'bob', is_public: false }) as never,
      )

    renderWithProfile()

    await waitFor(() =>
      expect(screen.getByTestId('profile-username')).toHaveTextContent('alice'),
    )

    await userEvent.click(screen.getByTestId('refresh-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('profile-username')).toHaveTextContent('bob'),
    )
    expect(screen.getByTestId('profile-public')).toHaveTextContent('private')
    expect(getSpy).toHaveBeenCalledTimes(2)
  })

  it('clears profile state when user is not authenticated', async () => {
    renderWithProfile()

    await waitFor(() =>
      expect(screen.getByTestId('profile-username')).toHaveTextContent('none'),
    )
    expect(screen.getByTestId('profile-public')).toHaveTextContent('private')
  })

  it('sets error state when /profiles/me fetch rejects', async () => {
    authedStorage()
    vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('Network error'))

    renderWithProfile()

    await waitFor(() =>
      expect(screen.getByTestId('profile-error')).toHaveTextContent(
        'Failed to load profile',
      ),
    )
    expect(screen.getByTestId('profile-username')).toHaveTextContent('none')
    expect(screen.getByTestId('profile-loading')).toHaveTextContent('idle')
  })

  it('throws when useProfile is called outside ProfileProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() =>
      render(
        <MemoryRouter>
          <AuthProvider>
            <ProfileDisplay />
          </AuthProvider>
        </MemoryRouter>,
      ),
    ).toThrow('useProfile must be used within ProfileProvider')
    spy.mockRestore()
  })
})
