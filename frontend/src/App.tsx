import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './contexts/AuthContext'
import Navbar from './components/Navbar'
import LandingPage from './pages/LandingPage'
import LoginPage from './pages/LoginPage'
import SignupPage from './pages/SignupPage'
import DashboardPage from './pages/DashboardPage'
import MyLinksPage from './pages/MyLinksPage'
import AnalyticsPage from './pages/AnalyticsPage'
import TrendingPage from './pages/TrendingPage'
import PublicLinkPage from './pages/PublicLinkPage'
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
          <Route path="/trending" element={<TrendingPage />} />
          <Route path="/p/:emoji" element={<PublicLinkPage />} />
        </Routes>
      </main>
    </>
  )
}
