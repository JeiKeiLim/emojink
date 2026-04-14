import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Navbar from './Navbar'
import { AuthProvider, api } from '../contexts/AuthContext'
import { SoundProvider } from '../contexts/SoundContext'

function authedStorage() {
  localStorage.setItem('emojink_token', 'fake.jwt.token')
  localStorage.setItem(
    'emojink_user',
    JSON.stringify({ id: 'u1', email: 'alice@example.com' }),
  )
}

function renderNavbar() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <SoundProvider>
          <Navbar />
        </SoundProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

function ok<T>(data: T) {
  return { data: { data, error: null } } as never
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
    vi.spyOn(api, 'get').mockResolvedValueOnce(
      ok({ username: 'alice', is_public: true }),
    )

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

    // Dashboard / My Links / Trending also present
    expect(screen.getByRole('link', { name: /dashboard/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /my links/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /trending/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /logout/i })).toBeInTheDocument()
  })

  it('authed with null username shows Settings and My Profile → /profile/settings#username', async () => {
    authedStorage()
    vi.spyOn(api, 'get').mockResolvedValueOnce(
      ok({ username: null, is_public: true }),
    )

    renderNavbar()

    expect(await screen.findByTestId('navbar-settings-link')).toHaveAttribute(
      'href',
      '/profile/settings',
    )

    // /me hasn't loaded yet → default is /profile/settings#username; after
    // load with username===null it should stay on that nudge target.
    await waitFor(() => {
      expect(screen.getByTestId('navbar-my-profile-link')).toHaveAttribute(
        'href',
        '/profile/settings#username',
      )
    })
  })

  it('authed with private profile (is_public=false) shows Settings and My Profile → /profile/settings#username', async () => {
    authedStorage()
    vi.spyOn(api, 'get').mockResolvedValueOnce(
      ok({ username: 'alice', is_public: false }),
    )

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
