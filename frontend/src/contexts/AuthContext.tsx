import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from 'react'
import axios from 'axios'
import { badgeResponseInterceptor } from '../lib/badgeEvents'

interface User {
  id: string
  email: string
}

interface AuthContextType {
  user: User | null
  isAuthenticated: boolean
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  signup: (email: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthContextType | null>(null)

const api = axios.create({ baseURL: '/api' })

// Attach JWT to every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('emojink_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Centralized newly_earned detection: any authed response that carries
// `newly_earned` (top-level or under `data`) publishes to the badgeEvents
// bus so BadgeContext can fire the unlock toast without having every call
// site sprinkle celebrate(...) invocations.
api.interceptors.response.use(badgeResponseInterceptor)

export { api }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem('emojink_token')
    const stored = localStorage.getItem('emojink_user')
    if (token && stored) {
      try {
        setUser(JSON.parse(stored) as User)
      } catch {
        localStorage.removeItem('emojink_token')
        localStorage.removeItem('emojink_user')
      }
    }
    setLoading(false)
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.post<{ access_token: string; user: User }>(
      '/auth/login',
      { email, password },
    )
    localStorage.setItem('emojink_token', res.data.access_token)
    localStorage.setItem('emojink_user', JSON.stringify(res.data.user))
    try {
      sessionStorage.removeItem('emojink_username_claim_skip')
    } catch {
      /* ignore */
    }
    setUser(res.data.user)
  }, [])

  const signup = useCallback(async (email: string, password: string) => {
    const res = await api.post<{ access_token: string; user: User }>(
      '/auth/register',
      { email, password },
    )
    localStorage.setItem('emojink_token', res.data.access_token)
    localStorage.setItem('emojink_user', JSON.stringify(res.data.user))
    try {
      sessionStorage.removeItem('emojink_username_claim_skip')
    } catch {
      /* ignore */
    }
    setUser(res.data.user)
  }, [])

  const logout = useCallback(() => {
    localStorage.removeItem('emojink_token')
    localStorage.removeItem('emojink_user')
    setUser(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{ user, isAuthenticated: !!user, loading, login, signup, logout }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
