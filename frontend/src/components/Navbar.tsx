import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, useAuth } from '../contexts/AuthContext'
import { useSound } from '../contexts/SoundContext'
import './Navbar.css'

interface NavbarProfile {
  username: string | null
  is_public: boolean
}

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

export default function Navbar() {
  const { isAuthenticated, user, logout } = useAuth()
  const { enabled: soundOn, toggle: toggleSound } = useSound()
  const [profile, setProfile] = useState<NavbarProfile | null>(null)

  useEffect(() => {
    if (!isAuthenticated) {
      setProfile(null)
      return
    }
    let cancelled = false
    api
      .get<Envelope<NavbarProfile>>('/profiles/me')
      .then((res) => {
        if (cancelled) return
        const data = res.data?.data
        if (data) {
          setProfile({
            username: data.username ?? null,
            is_public: !!data.is_public,
          })
        }
      })
      .catch(() => {
        /* silent — navbar stays functional even if /me fails */
      })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated])

  const profileHref =
    profile && profile.username && profile.is_public
      ? `/@${profile.username}`
      : '/profile/settings#username'

  return (
    <nav className="navbar">
      <Link to="/" className="navbar-logo">
        emojink
      </Link>

      <div className="navbar-links">
        {isAuthenticated ? (
          <>
            <Link to="/dashboard">Dashboard</Link>
            <Link to="/my-links">My Links</Link>
            <Link to="/trending">Trending</Link>
            <Link to="/profile/settings" data-testid="navbar-settings-link">
              Settings
            </Link>
            <Link to={profileHref} data-testid="navbar-my-profile-link">
              My Profile
            </Link>
            <button
              className={`sound-toggle ${soundOn ? 'sound-toggle-on' : ''}`}
              onClick={toggleSound}
              title={soundOn ? 'Sound effects on' : 'Sound effects off'}
            >
              {soundOn ? '🔊' : '🔇'}
            </button>
            <span className="user-badge">{user?.email?.charAt(0).toUpperCase()}</span>
            <button className="navbar-logout" onClick={logout}>
              Logout
            </button>
          </>
        ) : (
          <>
            <Link to="/trending">Trending</Link>
            <button
              className={`sound-toggle ${soundOn ? 'sound-toggle-on' : ''}`}
              onClick={toggleSound}
              title={soundOn ? 'Sound effects on' : 'Sound effects off'}
            >
              {soundOn ? '🔊' : '🔇'}
            </button>
            <Link to="/signup" className="navbar-cta">
              Sign Up
            </Link>
            <Link to="/login">Login</Link>
          </>
        )}
      </div>
    </nav>
  )
}
