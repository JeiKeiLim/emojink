import { useEffect, useState } from 'react'
import { api } from '../contexts/AuthContext'

export interface EarnedBadge {
  slug: string
  name: string
  icon_emoji: string
  description?: string | null
  criteria_type?: string
  threshold?: number
  earned_at?: string
}

export interface LockedBadge {
  slug: string
  name: string
  icon_emoji: string
  description?: string | null
  criteria_type?: string
  threshold?: number
  progress_current?: number
  progress_percent?: number
}

interface BadgeGridProps {
  earned?: EarnedBadge[]
  locked?: LockedBadge[]
  userId?: string
  minSlots?: number
}

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

interface BadgeCollectionResponse {
  earned: EarnedBadge[]
  locked: LockedBadge[]
}

function Tooltip({
  name,
  description,
  progress,
}: {
  name: string
  description?: string | null
  progress?: string
}) {
  return (
    <div
      role="tooltip"
      data-testid="badge-tooltip"
      style={{
        position: 'absolute',
        bottom: 'calc(100% + 8px)',
        left: '50%',
        transform: 'translateX(-50%)',
        background: '#2d2b3d',
        color: '#fff',
        padding: '8px 12px',
        borderRadius: 10,
        fontSize: 11,
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
        zIndex: 20,
        pointerEvents: 'none',
        boxShadow: '0 6px 16px rgba(45,43,61,0.35)',
      }}
    >
      <div style={{ fontWeight: 800 }}>{name}</div>
      {description && (
        <div style={{ color: '#e0dcec', marginTop: 2 }}>{description}</div>
      )}
      {progress && (
        <div style={{ color: '#ffe66d', marginTop: 2, fontWeight: 700 }}>
          {progress}
        </div>
      )}
    </div>
  )
}

function EarnedTile({ badge }: { badge: EarnedBadge }) {
  const [hover, setHover] = useState(false)
  return (
    <div
      data-testid={`badge-${badge.slug}`}
      data-state="earned"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      tabIndex={0}
      aria-label={`${badge.name}: earned`}
      style={{
        background: 'linear-gradient(135deg, #ffe66d, #f4a259)',
        borderRadius: 14,
        aspectRatio: '1 / 1',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 28,
        boxShadow: '0 4px 12px rgba(244,162,89,0.3)',
        cursor: 'pointer',
        position: 'relative',
        transition: 'transform 0.15s ease',
      }}
    >
      <span aria-hidden="true">{badge.icon_emoji}</span>
      {hover && (
        <Tooltip name={badge.name} description={badge.description} />
      )}
    </div>
  )
}

function LockedTile({ badge }: { badge: LockedBadge }) {
  const [hover, setHover] = useState(false)
  const progress =
    badge.progress_current !== undefined && badge.threshold !== undefined
      ? `${badge.progress_current}/${badge.threshold}`
      : undefined
  return (
    <div
      data-testid={`badge-locked-${badge.slug}`}
      data-state="locked"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      tabIndex={0}
      aria-label={`${badge.name}: locked${progress ? `, ${progress}` : ''}`}
      style={{
        background: '#f0eae0',
        borderRadius: 14,
        aspectRatio: '1 / 1',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 24,
        opacity: 0.55,
        color: '#8b8698',
        position: 'relative',
        cursor: 'help',
      }}
    >
      <span aria-hidden="true">🔒</span>
      {hover && (
        <Tooltip
          name={badge.name}
          description={badge.description}
          progress={progress}
        />
      )}
    </div>
  )
}

export default function BadgeGrid({
  earned,
  locked,
  userId,
  minSlots = 12,
}: BadgeGridProps) {
  const [remoteEarned, setRemoteEarned] = useState<EarnedBadge[] | null>(null)
  const [remoteLocked, setRemoteLocked] = useState<LockedBadge[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    api
      .get<Envelope<BadgeCollectionResponse>>(
        `/users/${encodeURIComponent(userId)}/badges`,
      )
      .then((res) => {
        if (cancelled) return
        if (res.data.data) {
          setRemoteEarned(res.data.data.earned ?? [])
          setRemoteLocked(res.data.data.locked ?? [])
        } else if (res.data.error) {
          setError(res.data.error.message)
        }
      })
      .catch(() => {
        if (!cancelled) setError('Failed to load badges')
      })
    return () => {
      cancelled = true
    }
  }, [userId])

  const earnedList = remoteEarned ?? earned ?? []
  const lockedList = remoteLocked ?? locked ?? []
  const filler = Math.max(
    0,
    minSlots - earnedList.length - lockedList.length,
  )

  return (
    <div
      data-testid="badge-grid"
      className="badge-grid"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(var(--badge-cols, 6), 1fr)',
        gap: 8,
      }}
    >
      <style>{`
        @media (max-width: 640px) {
          .badge-grid { --badge-cols: 3; }
        }
      `}</style>
      {earnedList.map((b) => (
        <EarnedTile key={`earned-${b.slug}`} badge={b} />
      ))}
      {lockedList.map((b) => (
        <LockedTile key={`locked-${b.slug}`} badge={b} />
      ))}
      {Array.from({ length: filler }).map((_, i) => (
        <div
          key={`empty-${i}`}
          data-testid={`badge-empty-${i}`}
          aria-hidden="true"
          style={{
            background: '#f0eae0',
            borderRadius: 14,
            aspectRatio: '1 / 1',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 22,
            opacity: 0.35,
            color: '#8b8698',
          }}
        >
          ?
        </div>
      ))}
      {error && (
        <div data-testid="badge-grid-error" style={{ display: 'none' }}>
          {error}
        </div>
      )}
    </div>
  )
}
