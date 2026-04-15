import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../contexts/AuthContext'
import CopyButton from '../components/CopyButton'
import ReactionsStrip, {
  type ReactionCounts,
} from '../components/ReactionsStrip'
import ShareCardModal from '../components/ShareCardModal'
import { PUBLIC_HOST } from '../config'

const LINK_BASE = PUBLIC_HOST

interface Creator {
  username: string | null
  display_name: string | null
  avatar_emoji: string
}

interface PublicLinkData {
  id?: string
  emoji_code: string
  original_url: string
  destination_title: string | null
  destination_og_image: string | null
  click_count: number
  reactions: ReactionCounts
  creator: Creator | null
  created_at: string | null
}

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

function timeAgo(iso: string | null): string {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

function daysLive(iso: string | null): string {
  if (!iso) return '—'
  const diff = Date.now() - new Date(iso).getTime()
  const days = Math.floor(diff / (1000 * 60 * 60 * 24))
  if (days < 1) return '<1d'
  return `${days}d`
}

function destinationHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function totalReactions(counts: ReactionCounts): number {
  return Object.values(counts).reduce((a, b) => a + b, 0)
}

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(n)
}

export default function PublicLinkPage() {
  const params = useParams<{ emoji: string }>()
  const emoji = params.emoji ?? ''

  const [link, setLink] = useState<PublicLinkData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>('')
  const [shareOpen, setShareOpen] = useState(false)

  useEffect(() => {
    if (!emoji) {
      setError('Missing emoji code')
      setLoading(false)
      return
    }
    let cancelled = false
    api
      .get<Envelope<PublicLinkData>>(
        `/links/${encodeURIComponent(emoji)}/public`,
      )
      .then((res) => {
        if (cancelled) return
        if (res.data.error || !res.data.data) {
          setError(res.data.error?.message ?? 'Link not found')
        } else {
          setLink(res.data.data)
        }
      })
      .catch(() => {
        if (!cancelled) setError('Could not load this link')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [emoji])

  if (loading) {
    return (
      <div className="public-page" data-testid="public-link-loading">
        <div style={{ textAlign: 'center', padding: 40, color: '#8b8698' }}>
          Loading…
        </div>
      </div>
    )
  }

  if (error || !link) {
    return (
      <div
        className="public-page"
        data-testid="public-link-error"
        style={{
          maxWidth: 640,
          margin: '32px auto',
          background: '#fff',
          borderRadius: 24,
          padding: 32,
          border: '2px solid #f0eae0',
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 64, marginBottom: 16 }}>🤷</div>
        <h2 style={{ color: '#e85d75', marginBottom: 8 }}>Link not found</h2>
        <p style={{ color: '#8b8698' }}>
          {error || 'This emoji link does not exist or has expired.'}
        </p>
      </div>
    )
  }

  const shortUrl = `${LINK_BASE}/${link.emoji_code}`
  const reactionsTotal = totalReactions(link.reactions)

  return (
    <div
      className="public-page"
      data-testid="public-link-page"
      style={{
        maxWidth: 640,
        margin: '32px auto',
        background: '#fff',
        borderRadius: 24,
        padding: 32,
        border: '2px solid #f0eae0',
      }}
    >
      <div
        className="url-display"
        data-testid="public-link-emoji"
        style={{
          textAlign: 'center',
          fontSize: 72,
          lineHeight: 1,
          animation: 'bounce 1.6s ease-in-out infinite',
        }}
      >
        {link.emoji_code}
      </div>

      <div style={{ textAlign: 'center', marginTop: 16 }}>
        <div
          className="short-url"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontFamily: 'monospace',
            fontSize: 15,
            color: '#7c6eb0',
            background: '#f4f5f8',
            padding: '10px 16px',
            borderRadius: 12,
          }}
        >
          <span data-testid="public-link-short-url">{shortUrl}</span>
          <CopyButton
            url={shortUrl}
            ariaLabel={`Copy link ${link.emoji_code}`}
          />
        </div>
      </div>

      <div
        className="dest-preview"
        data-testid="dest-preview"
        style={{
          background: '#fef7f0',
          borderRadius: 16,
          padding: 20,
          margin: '20px 0',
          borderLeft: '4px solid #e85d75',
        }}
      >
        <div
          className="label"
          style={{
            fontSize: 11,
            color: '#8b8698',
            textTransform: 'uppercase',
            letterSpacing: 1,
          }}
        >
          Destination
        </div>
        <div
          className="title"
          style={{ fontWeight: 700, fontSize: 18, margin: '6px 0' }}
        >
          {link.destination_title ?? destinationHost(link.original_url)}
        </div>
        <div className="host" style={{ fontSize: 13, color: '#8b8698' }}>
          {destinationHost(link.original_url)}
        </div>
      </div>

      <div
        className="creator-row"
        data-testid="creator-row"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: 16,
          background: '#fef7f0',
          borderRadius: 14,
          margin: '16px 0',
        }}
      >
        <div
          className="av"
          style={{
            fontSize: 36,
            width: 52,
            height: 52,
            lineHeight: '52px',
            background: '#fff',
            borderRadius: '50%',
            textAlign: 'center',
          }}
        >
          {link.creator?.avatar_emoji ?? '🕶️'}
        </div>
        <div>
          {link.creator ? (
            <>
              {link.creator.username ? (
                <Link
                  to={`/@${link.creator.username}`}
                  className="who"
                  style={{ fontWeight: 700, color: '#e85d75', textDecoration: 'none' }}
                  data-testid="creator-username"
                >
                  @{link.creator.username}
                </Link>
              ) : (
                <span
                  className="who"
                  style={{ fontWeight: 700, color: '#e85d75' }}
                  data-testid="creator-username"
                >
                  @anonymous
                </span>
              )}
              <div
                className="when"
                style={{ fontSize: 12, color: '#8b8698' }}
              >
                shared {timeAgo(link.created_at)}
              </div>
            </>
          ) : (
            <>
              <div
                className="who"
                style={{ fontWeight: 700, color: '#e85d75' }}
                data-testid="creator-anonymous"
              >
                shared by an anonymous creator
              </div>
              <div
                className="when"
                style={{ fontSize: 12, color: '#8b8698' }}
              >
                {timeAgo(link.created_at)}
              </div>
            </>
          )}
        </div>
      </div>

      <div
        className="stats-grid"
        data-testid="stats-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: 10,
          margin: '20px 0',
        }}
      >
        <div
          className="stat-box"
          style={{
            textAlign: 'center',
            background: '#fef7f0',
            borderRadius: 14,
            padding: '14px 8px',
          }}
        >
          <strong
            data-testid="stat-clicks"
            style={{ display: 'block', fontSize: 22, color: '#e85d75' }}
          >
            {formatCount(link.click_count)}
          </strong>
          <span
            style={{
              fontSize: 10,
              color: '#8b8698',
              textTransform: 'uppercase',
            }}
          >
            Clicks
          </span>
        </div>
        <div
          className="stat-box"
          style={{
            textAlign: 'center',
            background: '#fef7f0',
            borderRadius: 14,
            padding: '14px 8px',
          }}
        >
          <strong
            data-testid="stat-reactions"
            style={{ display: 'block', fontSize: 22, color: '#e85d75' }}
          >
            {formatCount(reactionsTotal)}
          </strong>
          <span
            style={{
              fontSize: 10,
              color: '#8b8698',
              textTransform: 'uppercase',
            }}
          >
            Reactions
          </span>
        </div>
        <div
          className="stat-box"
          style={{
            textAlign: 'center',
            background: '#fef7f0',
            borderRadius: 14,
            padding: '14px 8px',
          }}
        >
          <strong
            data-testid="stat-trending"
            style={{ display: 'block', fontSize: 22, color: '#e85d75' }}
          >
            —
          </strong>
          <span
            style={{
              fontSize: 10,
              color: '#8b8698',
              textTransform: 'uppercase',
            }}
          >
            Trending
          </span>
        </div>
        <div
          className="stat-box"
          style={{
            textAlign: 'center',
            background: '#fef7f0',
            borderRadius: 14,
            padding: '14px 8px',
          }}
        >
          <strong
            data-testid="stat-days-live"
            style={{ display: 'block', fontSize: 22, color: '#e85d75' }}
          >
            {daysLive(link.created_at)}
          </strong>
          <span
            style={{
              fontSize: 10,
              color: '#8b8698',
              textTransform: 'uppercase',
            }}
          >
            Live
          </span>
        </div>
      </div>

      <ReactionsStrip counts={link.reactions} />

      {link.id && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 16 }}>
          <button
            type="button"
            data-testid="public-share-btn"
            onClick={() => setShareOpen(true)}
            style={{
              padding: '12px 20px',
              borderRadius: 14,
              border: '2px solid #7c6eb0',
              background: '#fff',
              color: '#2d2b3d',
              fontWeight: 700,
              fontSize: 14,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span aria-hidden="true">🎴</span>
            Share card
          </button>
        </div>
      )}

      {link.id && (
        <ShareCardModal
          linkId={link.id}
          emojiCode={link.emoji_code}
          shortUrl={shortUrl}
          destinationTitle={link.destination_title}
          isOpen={shareOpen}
          onClose={() => setShareOpen(false)}
        />
      )}

      <button
        type="button"
        className="visit-btn"
        data-testid="visit-link-btn"
        data-href={link.original_url}
        onClick={() => {
          window.location.href = link.original_url
        }}
        style={{
          display: 'block',
          width: '100%',
          padding: 18,
          background: 'linear-gradient(135deg, #e85d75, #f4a259)',
          color: '#fff',
          textAlign: 'center',
          borderRadius: 16,
          fontWeight: 900,
          fontSize: 16,
          border: 'none',
          cursor: 'pointer',
          boxShadow: '0 8px 24px rgba(232,93,117,0.3)',
          marginTop: 20,
        }}
      >
        Visit Link →
      </button>
    </div>
  )
}
