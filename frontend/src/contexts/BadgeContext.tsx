import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { api } from './AuthContext'
import BadgeUnlockToast, {
  type BadgeToastData,
} from '../components/BadgeUnlockToast'
import type { EarnedBadge } from '../components/BadgeGrid'

interface BadgeContextValue {
  celebrate: (slugs: string[], userId?: string) => Promise<void>
  celebrateFromResponse: (
    data: unknown,
    userId?: string,
  ) => Promise<void>
  clear: () => void
  active: BadgeToastData[]
}

const BadgeContext = createContext<BadgeContextValue | null>(null)

const TOAST_DURATION_MS = 4000

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

interface BadgeCollectionResponse {
  earned: EarnedBadge[]
  locked: unknown[]
}

function extractUserId(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined
  const envelope = data as { data?: unknown }
  const inner =
    envelope && 'data' in envelope && envelope.data && typeof envelope.data === 'object'
      ? (envelope.data as Record<string, unknown>)
      : (data as Record<string, unknown>)
  const uid = inner?.user_id
  return typeof uid === 'string' ? uid : undefined
}

function extractNewlyEarned(data: unknown): string[] {
  if (!data || typeof data !== 'object') return []
  const envelope = data as { data?: unknown }
  const inner =
    envelope && 'data' in envelope && envelope.data && typeof envelope.data === 'object'
      ? (envelope.data as Record<string, unknown>)
      : (data as Record<string, unknown>)
  const raw = inner?.newly_earned
  if (!Array.isArray(raw)) return []
  return raw.filter((s): s is string => typeof s === 'string' && s.length > 0)
}

export function BadgeProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<BadgeToastData[]>([])
  const shownRef = useRef<Set<string>>(new Set())
  const metaCacheRef = useRef<Map<string, EarnedBadge>>(new Map())

  const dismiss = useCallback((id: string) => {
    setActive((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const clear = useCallback(() => {
    setActive([])
    shownRef.current.clear()
  }, [])

  const celebrate = useCallback(
    async (slugs: string[], userId?: string) => {
      const fresh = slugs.filter((s) => !shownRef.current.has(s))
      if (fresh.length === 0) return

      let metadata: Record<string, EarnedBadge> = {}

      // Try cache first for all slugs
      const uncachedSlugs = fresh.filter(
        (s) => !metaCacheRef.current.has(s),
      )
      if (uncachedSlugs.length > 0 && userId) {
        try {
          const res = await api.get<Envelope<BadgeCollectionResponse>>(
            `/users/${encodeURIComponent(userId)}/badges`,
          )
          const earned = res.data?.data?.earned ?? []
          for (const b of earned) {
            metaCacheRef.current.set(b.slug, b)
          }
        } catch {
          /* fall back to slug-only metadata */
        }
      }

      metadata = Object.fromEntries(
        fresh
          .map((s) => [s, metaCacheRef.current.get(s)] as const)
          .filter(([, b]) => b !== undefined) as [string, EarnedBadge][],
      )

      const newToasts: BadgeToastData[] = fresh.map((slug) => {
        const meta = metadata[slug]
        shownRef.current.add(slug)
        return {
          id: `${slug}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          slug,
          name: meta?.name ?? slug,
          icon_emoji: meta?.icon_emoji ?? '🏆',
          description: meta?.description ?? null,
        }
      })

      setActive((prev) => [...prev, ...newToasts])
    },
    [],
  )

  const celebrateFromResponse = useCallback(
    async (data: unknown, userId?: string) => {
      const slugs = extractNewlyEarned(data)
      if (slugs.length === 0) return
      const uid = userId ?? extractUserId(data)
      await celebrate(slugs, uid)
    },
    [celebrate],
  )

  // Global axios response interceptor: scan any response envelope for
  // newly_earned and fire toasts automatically.
  useEffect(() => {
    const interceptorId = api.interceptors.response.use(
      (response) => {
        try {
          void celebrateFromResponse(response.data)
        } catch {
          /* never break the response pipeline */
        }
        return response
      },
    )
    return () => {
      api.interceptors.response.eject(interceptorId)
    }
  }, [celebrateFromResponse])

  const value = useMemo<BadgeContextValue>(
    () => ({ celebrate, celebrateFromResponse, clear, active }),
    [celebrate, celebrateFromResponse, clear, active],
  )

  return (
    <BadgeContext.Provider value={value}>
      {children}
      <div
        data-testid="badge-toast-stack"
        aria-live="polite"
        style={{
          position: 'fixed',
          top: 24,
          right: 24,
          zIndex: 10000,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          pointerEvents: 'none',
        }}
      >
        {active.map((badge) => (
          <div key={badge.id} style={{ pointerEvents: 'auto' }}>
            <BadgeUnlockToast
              badge={badge}
              onDismiss={dismiss}
              duration={TOAST_DURATION_MS}
            />
          </div>
        ))}
      </div>
    </BadgeContext.Provider>
  )
}

export function useBadgeCelebration(): BadgeContextValue {
  const ctx = useContext(BadgeContext)
  if (!ctx) {
    throw new Error('useBadgeCelebration must be used within a BadgeProvider')
  }
  return ctx
}
