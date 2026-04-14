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
import {
  badgeEvents,
  extractNewlyEarned,
  extractUserId,
} from '../lib/badgeEvents'

interface BadgeContextValue {
  celebrate: (slugs: string[], userId?: string) => Promise<void>
  celebrateFromResponse: (data: unknown, userId?: string) => Promise<void>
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

      const metadata: Record<string, EarnedBadge> = Object.fromEntries(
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

  // Subscribe to the badgeEvents bus. The axios response interceptor
  // registered on `api` (see AuthContext) publishes any newly_earned slugs
  // here. This keeps the detection logic in the API layer and lets the
  // React context be a passive consumer.
  useEffect(() => {
    const off = badgeEvents.on(({ slugs, userId }) => {
      void celebrate(slugs, userId)
    })
    return off
  }, [celebrate])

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
