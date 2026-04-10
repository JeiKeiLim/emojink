import { useEffect, useState } from 'react'

export interface BadgeToastData {
  id: string
  slug: string
  name: string
  icon_emoji: string
  description?: string | null
}

interface BadgeUnlockToastProps {
  badge: BadgeToastData
  onDismiss: (id: string) => void
  duration?: number
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export default function BadgeUnlockToast({
  badge,
  onDismiss,
  duration = 4000,
}: BadgeUnlockToastProps) {
  const [visible, setVisible] = useState(true)
  const reduced = prefersReducedMotion()

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setVisible(false)
      // small fade-out then actually dismiss
      window.setTimeout(() => onDismiss(badge.id), 180)
    }, duration)
    return () => window.clearTimeout(timer)
  }, [badge.id, duration, onDismiss])

  if (!visible) return null

  const animation = reduced ? 'none' : 'badge-unlock-bounce 700ms ease-out'

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={`badge-unlock-toast-${badge.slug}`}
      data-reduced-motion={reduced ? 'true' : 'false'}
      style={{
        background: 'linear-gradient(135deg, #ffe66d, #f4a259)',
        color: '#2d2b3d',
        padding: '14px 22px',
        borderRadius: 20,
        fontWeight: 700,
        boxShadow: '0 12px 32px rgba(244,162,89,0.45)',
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        minWidth: 260,
        maxWidth: 360,
        border: '3px solid #fff',
        animation,
        transformOrigin: 'center bottom',
      }}
    >
      <style>{`
        @keyframes badge-unlock-bounce {
          0% { transform: scale(0.3) translateY(40px); opacity: 0; }
          40% { transform: scale(1.15) translateY(-6px); opacity: 1; }
          60% { transform: scale(0.95) translateY(2px); }
          80% { transform: scale(1.04) translateY(-1px); }
          100% { transform: scale(1) translateY(0); opacity: 1; }
        }
      `}</style>
      <div
        aria-hidden="true"
        style={{
          fontSize: 38,
          lineHeight: 1,
          filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.2))',
        }}
      >
        {badge.icon_emoji}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 11,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
            color: '#7c2d12',
          }}
        >
          Badge unlocked!
        </div>
        <div
          data-testid="badge-unlock-name"
          style={{
            fontSize: 16,
            fontWeight: 900,
            color: '#2d2b3d',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {badge.name}
        </div>
        {badge.description && (
          <div
            data-testid="badge-unlock-description"
            style={{
              fontSize: 12,
              color: '#4a3a2a',
              marginTop: 2,
              lineHeight: 1.3,
            }}
          >
            {badge.description}
          </div>
        )}
      </div>
    </div>
  )
}
