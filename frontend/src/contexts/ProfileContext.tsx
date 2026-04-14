import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from 'react'
import { api, useAuth } from './AuthContext'

export interface Profile {
  username: string | null
  is_public: boolean
  display_name?: string | null
  bio?: string | null
  avatar_emoji?: string
}

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

interface ProfileContextType {
  profile: Profile | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
}

const ProfileContext = createContext<ProfileContextType | null>(null)

export function ProfileProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchProfile = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await api.get<Envelope<Profile>>('/profiles/me')
      const data = res.data?.data
      if (data) {
        setProfile({
          username: data.username ?? null,
          is_public: !!data.is_public,
          display_name: data.display_name ?? null,
          bio: data.bio ?? null,
          avatar_emoji: data.avatar_emoji,
        })
      } else {
        setError(res.data?.error?.message ?? 'Failed to load profile')
      }
    } catch {
      setError('Failed to load profile')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (isAuthenticated) {
      void fetchProfile()
    } else {
      setProfile(null)
      setError(null)
      setLoading(false)
    }
  }, [isAuthenticated, fetchProfile])

  return (
    <ProfileContext.Provider
      value={{ profile, loading, error, refresh: fetchProfile }}
    >
      {children}
    </ProfileContext.Provider>
  )
}

export function useProfile(): ProfileContextType {
  const ctx = useContext(ProfileContext)
  if (!ctx) throw new Error('useProfile must be used within ProfileProvider')
  return ctx
}
