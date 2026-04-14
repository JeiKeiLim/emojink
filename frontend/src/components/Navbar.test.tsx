import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Navbar from './Navbar'
import { AuthProvider } from '../contexts/AuthContext'
import { ProfileProvider } from '../contexts/ProfileContext'
import { SoundProvider } from '../contexts/SoundContext'
import type { Profile } from '../contexts/ProfileContext'

vi.mock('../contexts/ProfileContext', async () => {
  const actual = await vi.importActual<typeof import('../contexts/ProfileContext')>('../contexts/ProfileContext')
  return { ...actual }
})

import * as ProfileModule from '../contexts/ProfileContext'

function authedStorage() {
  localStorage.setItem('emojink_token', 'fake.jwt.token')
  localStorage.setItem(
    'emojink_user',
    JSON.stringify({ id: 'u1', email: 'alice@example.com' }),
  )
}

function mockProfile(profile: Profile | null) {
  vi.spyOn(ProfileModule, 'useProfile').mockReturnValue({
    profile,
    loading: false,
    error: null,
    refresh: vi.fn(),
  })
}

function renderNavbar() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ProfileProvider>
          <SoundProvider>
            <Navbar />
          </SoundProvider>
        </ProfileProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('Navbar', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('guest navbar shows Trending / Sign Up / Login only — no Settings, no My Profile', () => {
    mockProfile(null)
    renderNavbar()

    expect(screen.getByRole('link', { name: /trending/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /sign up/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /login/i })).toBeInTheDocument()

    expect(screen.queryByTestId('navbar-settings-link')).not.toBeInTheDocument()
    expect(screen.queryByTestId('navbar-my-profile-link')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /^settings$/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /my profile/i }),
    ).not.toBeInTheDocument()
  })

  it('authed with public username shows Settings + My Profile → /@alice', async () => {
    authedStorage()
    mockProfile({ username: 'alice', is_public: true })

    renderNavbar()

    expect(await screen.findByTestId('navbar-settings-link')).toHaveAttribute(
      'href',
      '/profile/settings',
    )

    await waitFor(() =>
      expect(screen.getByTestId('navbar-my-profile-link')).toHaveAttribute(
        'href',
        '/@alice',
      ),
    )

    expect(screen.getByRole('link', { name: /dashboard/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /my links/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /trending/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /logout/i })).toBeInTheDocument()
  })

  it('authed with null username shows Settings and My Profile → /profile/settings#username', async () => {
    authedStorage()
    mockProfile({ username: null, is_public: true })

    renderNavbar()

    expect(await screen.findByTestId('navbar-settings-link')).toHaveAttribute(
      'href',
      '/profile/settings',
    )

    await waitFor(() => {
      expect(screen.getByTestId('navbar-my-profile-link')).toHaveAttribute(
        'href',
        '/profile/settings#username',
      )
    })
  })

  it('authed with private profile (is_public=false) shows Settings and My Profile → /profile/settings#username', async () => {
    authedStorage()
    mockProfile({ username: 'alice', is_public: false })

    renderNavbar()

    expect(await screen.findByTestId('navbar-settings-link')).toHaveAttribute(
      'href',
      '/profile/settings',
    )

    await waitFor(() => {
      expect(screen.getByTestId('navbar-my-profile-link')).toHaveAttribute(
        'href',
        '/profile/settings#username',
      )
    })
  })
})
