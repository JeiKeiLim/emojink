import { useCallback, useState, type MouseEvent } from 'react'

export const CANONICAL_REACTION_EMOJIS = ['🔥', '😍', '🤯', '💯', '🎯'] as const
export type ReactionEmoji = (typeof CANONICAL_REACTION_EMOJIS)[number]

export type ReactionCounts = Record<string, number>

interface ReactionsStripProps {
  counts: ReactionCounts
  onReact?: (emoji: ReactionEmoji) => Promise<void> | void
  disabled?: boolean
}

export default function ReactionsStrip({
  counts,
  onReact,
  disabled = false,
}: ReactionsStripProps) {
  const [local, setLocal] = useState<ReactionCounts>(() => ({ ...counts }))
  const [pending, setPending] = useState<ReactionEmoji | null>(null)

  const topEmoji = (Object.entries(local) as [ReactionEmoji, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])[0]?.[0]

  const handleClick = useCallback(
    async (emoji: ReactionEmoji, e: MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation()
      if (disabled || pending) return
      setLocal((prev) => ({ ...prev, [emoji]: (prev[emoji] ?? 0) + 1 }))
      if (!onReact) return
      setPending(emoji)
      try {
        await onReact(emoji)
      } catch {
        setLocal((prev) => ({
          ...prev,
          [emoji]: Math.max(0, (prev[emoji] ?? 1) - 1),
        }))
      } finally {
        setPending(null)
      }
    },
    [disabled, pending, onReact],
  )

  return (
    <div
      className="reactions-strip"
      data-testid="reactions-strip"
      style={{
        display: 'flex',
        justifyContent: 'center',
        gap: 8,
        flexWrap: 'wrap',
        margin: '16px 0',
        padding: 14,
        background: '#fef7f0',
        borderRadius: 14,
      }}
    >
      {CANONICAL_REACTION_EMOJIS.map((emoji) => {
        const isTop = emoji === topEmoji
        return (
          <button
            key={emoji}
            type="button"
            onClick={(e) => handleClick(emoji, e)}
            disabled={disabled || pending === emoji}
            data-testid={`reaction-${emoji}`}
            aria-label={`React with ${emoji}`}
            style={{
              background: isTop ? '#fff0f3' : '#fff',
              border: isTop ? '2px solid #e85d75' : '2px solid transparent',
              borderRadius: 16,
              padding: '8px 14px',
              cursor: disabled ? 'not-allowed' : 'pointer',
              fontSize: 18,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span aria-hidden="true">{emoji}</span>
            <span
              className="count"
              style={{ fontSize: 12, color: '#8b8698', fontWeight: 700 }}
            >
              {local[emoji] ?? 0}
            </span>
          </button>
        )
      })}
    </div>
  )
}
