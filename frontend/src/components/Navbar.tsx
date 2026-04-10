import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useSound } from '../contexts/SoundContext'
import './Navbar.css'

export default function Navbar() {
  const { isAuthenticated, user, logout } = useAuth()
  const { enabled: soundOn, toggle: toggleSound } = useSound()

  return (
    <nav className="navbar">
      <Link to="/" className="navbar-logo">
        emojink
      </Link>

      <div className="navbar-links">
        {isAuthenticated ? (
          <>
            <Link to="/dashboard">Create</Link>
            <Link to="/my-links">My Links</Link>
            <Link to="/trending">Trending</Link>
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
