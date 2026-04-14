import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './contexts/AuthContext'
import { ProfileProvider } from './contexts/ProfileContext'
import { SoundProvider } from './contexts/SoundContext'
import { ToastProvider } from './contexts/ToastContext'
import { BadgeProvider } from './contexts/BadgeContext'

vi.mock('./contexts/ProfileContext', async () => {
  const actual = await vi.importActual<typeof import('./contexts/ProfileContext')>('./contexts/ProfileContext')
  return { ...actual }
})

function renderApp(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AuthProvider>
        <ProfileProvider>
          <SoundProvider>
            <ToastProvider>
              <BadgeProvider>
                <App />
              </BadgeProvider>
            </ToastProvider>
          </SoundProvider>
        </ProfileProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('App routing', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation(() => false),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('/ as guest renders LandingPage with landing-url-input visible', () => {
    renderApp('/')
    expect(screen.getByTestId('landing-url-input')).toBeVisible()
    expect(screen.getByText(/Make links/)).toBeInTheDocument()
  })

  it('/ as authed user renders LandingPage with landing-url-input visible', () => {
    localStorage.setItem('emojink_token', 'fake-jwt-token')
    localStorage.setItem('emojink_user', JSON.stringify({ id: '1', email: 'test@test.com' }))
    renderApp('/')
    expect(screen.getByTestId('landing-url-input')).toBeVisible()
    expect(screen.getByText(/Make links/)).toBeInTheDocument()
  })

  it('/dashboard as authed user renders DashboardPage', async () => {
    localStorage.setItem('emojink_token', 'fake-jwt-token')
    localStorage.setItem('emojink_user', JSON.stringify({ id: '1', email: 'test@test.com' }))
    renderApp('/dashboard')
    await waitFor(() => {
      expect(screen.getByText(/Create Link/)).toBeInTheDocument()
    })
  })
})
