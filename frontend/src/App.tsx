import { useEffect, useState } from 'react'
import { Routes, Route, Navigate, useParams, useLocation } from 'react-router-dom'
import { api, useAuth } from './contexts/AuthContext'
import Navbar from './components/Navbar'
import LandingPage from './pages/LandingPage'
import LoginPage from './pages/LoginPage'
import SignupPage from './pages/SignupPage'
import DashboardPage from './pages/DashboardPage'
import MyLinksPage from './pages/MyLinksPage'
import AnalyticsPage from './pages/AnalyticsPage'
import TrendingPage from './pages/TrendingPage'
import PublicLinkPage from './pages/PublicLinkPage'
import ProfileSettingsPage from './pages/ProfileSettingsPage'
import PublicProfilePage from './pages/PublicProfilePage'
import UsernameClaimModal, {
  USERNAME_CLAIM_SKIP_KEY,
} from './components/UsernameClaimModal'
import type { ReactNode } from 'react'

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, loading } = useAuth()
  if (loading) return null
  if (!isAuthenticated) return <Navigate to="/login" replace />
  return <>{children}</>
}

function Home() {
  const { isAuthenticated, loading } = useAuth()
  if (loading) return null
  return isAuthenticated ? <DashboardPage /> : <LandingPage />
}

function AtUsernameRoute() {
  const { usernameSlug } = useParams<{ usernameSlug: string }>()
  const slug = usernameSlug ?? ''
  // Only `/@foo` paths are valid public-profile URLs. Anything else
  // falling through to this route is a 404.
  if (!slug.startsWith('@')) {
    return (
      <div
        data-testid="app-not-found"
        style={{
          maxWidth: 480,
          margin: '48px auto',
          textAlign: 'center',
          color: '#8b8698',
        }}
      >
        <div style={{ fontSize: 56 }}>🤷</div>
        <h2 style={{ color: '#e85d75' }}>Not found</h2>
      </div>
    )
  }
  return <PublicProfilePage />
}

interface MeProfile {
  user_id: string
  username: string | null
  avatar_emoji: string
}

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

function UsernameClaimGate() {
  const { isAuthenticated, loading } = useAuth()
  const location = useLocation()
  const [needsClaim, setNeedsClaim] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  const suppressedPaths = ['/login', '/signup']
  const pathSuppressed = suppressedPaths.includes(location.pathname)

  useEffect(() => {
    if (loading || !isAuthenticated || pathSuppressed) {
      setNeedsClaim(false)
      return
    }
    let skip = '0'
    try {
      skip = sessionStorage.getItem(USERNAME_CLAIM_SKIP_KEY) ?? '0'
    } catch {
      /* ignore */
    }
    if (skip === '1') return

    let cancelled = false
    api
      .get<Envelope<MeProfile>>('/profiles/me')
      .then((res) => {
        if (cancelled) return
        if (res.data.data && !res.data.data.username) {
          setNeedsClaim(true)
        }
      })
      .catch(() => {
        /* silent — we don't want to block app render if /me fails */
      })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated, loading, pathSuppressed])

  if (!needsClaim || dismissed || pathSuppressed) return null

  return (
    <UsernameClaimModal
      onClaimed={() => setNeedsClaim(false)}
      onDismiss={() => setDismissed(true)}
    />
  )
}

export default function App() {
  return (
    <>
      <Navbar />
      <main style={{ padding: '0 16px' }}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-links"
            element={
              <ProtectedRoute>
                <MyLinksPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/analytics/:id"
            element={
              <ProtectedRoute>
                <AnalyticsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/profile/settings"
            element={
              <ProtectedRoute>
                <ProfileSettingsPage />
              </ProtectedRoute>
            }
          />
          <Route path="/trending" element={<TrendingPage />} />
          <Route path="/p/:emoji" element={<PublicLinkPage />} />
          {/* react-router v6 can't parse `/@:username` (literal + param
              in the same segment), so we match any single-segment slug and
              let the component reject non-@ paths. More specific routes
              above take priority because v6 ranks static > dynamic. */}
          <Route
            path="/:usernameSlug"
            element={<AtUsernameRoute />}
          />
        </Routes>
      </main>
      <UsernameClaimGate />
    </>
  )
}
