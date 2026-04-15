import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../contexts/AuthContext'
import CopyButton from '../components/CopyButton'
import { PUBLIC_HOST } from '../config'

const LINK_BASE = PUBLIC_HOST

interface TrendingItem {
  emoji_code: string
  click_count: number
  created_at: string
  top_reaction_emoji?: string | null
  top_reaction_count?: number
}

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(n)
}

const RANK_COLORS = [
  '#e85d75', '#f4a259', '#7c6eb0', '#4ecdc4', '#ffe66d',
  '#ff6b6b', '#e85d75', '#f4a259', '#7c6eb0', '#4ecdc4',
]

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

function LoadingSkeleton() {
  return (
    <div className="trending-grid">
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <div key={i} className="skeleton-card">
          <div className="skeleton skeleton-circle" style={{ margin: '0 auto 12px' }} />
          <div className="skeleton skeleton-text" style={{ width: '60%', margin: '0 auto 8px' }} />
          <div className="skeleton skeleton-text-sm" style={{ width: '40%', margin: '0 auto' }} />
        </div>
      ))}
    </div>
  )
}

export default function TrendingPage() {
  const [items, setItems] = useState<TrendingItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .get<{ items: TrendingItem[] }>('/trending')
      .then((res) => setItems(res.data.items))
      .catch(() => setError('Failed to load trending links'))
      .finally(() => setLoading(false))
  }, [])

  return (
    <div className="trending-page">
      <h1 className="trending-page-heading">Trending Now 🔥</h1>

      {loading && <LoadingSkeleton />}

      {error && (
        <div className="friendly-error">
          <div className="friendly-error-emoji">📡</div>
          <div className="friendly-error-title">Can't reach the trends!</div>
          <div className="friendly-error-message">The emoji gods are taking a nap. Try again in a sec.</div>
          <button className="btn-secondary" onClick={() => window.location.reload()} style={{ width: 'auto', padding: '10px 24px', display: 'inline-block' }}>
            Retry 🔄
          </button>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="friendly-error">
          <div className="friendly-error-emoji">🏜️</div>
          <div className="friendly-error-title">Nothing trending yet</div>
          <div className="friendly-error-message">Be the first to create an emoji link! 🎉</div>
        </div>
      )}

      {!loading && !error && items.length > 0 && (
        <div className="trending-grid">
          {items.map((item, i) => (
            <Link
              key={item.emoji_code}
              to={`/p/${encodeURIComponent(item.emoji_code)}`}
              data-testid={`trending-row-${item.emoji_code}`}
              className="trending-card"
              style={{
                animationDelay: `${i * 0.08}s`,
                textDecoration: 'none',
                color: 'inherit',
                display: 'block',
              }}
            >
              <div
                className="trending-rank"
                style={{ background: RANK_COLORS[i % RANK_COLORS.length] }}
              >
                {i + 1}
              </div>
              <div className="trending-card-emoji">{item.emoji_code}</div>
              <div className="trending-card-stats">
                <span className="trending-card-clicks">
                  {item.click_count} click{item.click_count !== 1 ? 's' : ''}
                  {item.top_reaction_emoji && (item.top_reaction_count ?? 0) > 0 && (
                    <span
                      data-testid={`trending-top-reaction-${item.emoji_code}`}
                      className="trending-card-top-reaction"
                    >
                      {' · '}
                      {item.top_reaction_emoji}
                      {formatCount(item.top_reaction_count ?? 0)}
                    </span>
                  )}
                </span>
                <span className="trending-card-time">
                  {timeAgo(item.created_at)}
                </span>
              </div>
              <div style={{ marginTop: 12, display: 'flex', justifyContent: 'center' }}>
                <CopyButton
                  url={`${LINK_BASE}/${item.emoji_code}`}
                  ariaLabel={`Copy trending link ${item.emoji_code}`}
                  stopPropagation
                />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
