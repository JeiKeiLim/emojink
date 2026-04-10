import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../contexts/AuthContext'

interface BadgeSummary {
  slug: string
  name: string
  icon_emoji: string
  description?: string | null
  earned_at: string
}

interface ProfileStats {
  link_count: number
  total_clicks: number
}

interface PublicLinkMini {
  emoji_code: string
  destination_title?: string | null
  original_url: string
  click_count: number
}

interface PublicProfileData {
  user_id: string
  username: string
  display_name?: string | null
  bio?: string | null
  avatar_emoji: string
  stats: ProfileStats
  badges: BadgeSummary[]
  public_links?: PublicLinkMini[]
  created_at: string
}

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

function destinationHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(n)
}

function BadgeGrid({ badges }: { badges: BadgeSummary[] }) {
  const total = Math.max(12, badges.length)
  const slots = Array.from({ length: total }).map((_, i) => badges[i] ?? null)
  return (
    <div
      data-testid="badge-grid"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(6, 1fr)',
        gap: 8,
      }}
    >
      {slots.map((b, i) => (
        <div
          key={b?.slug ?? `locked-${i}`}
          data-testid={b ? `badge-${b.slug}` : `badge-locked-${i}`}
          title={b?.description ?? (b ? b.name : 'Locked')}
          style={{
            background: b
              ? 'linear-gradient(135deg, #ffe66d, #f4a259)'
              : '#f0eae0',
            borderRadius: 14,
            aspectRatio: '1 / 1',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 24,
            boxShadow: b ? '0 4px 12px rgba(244,162,89,0.3)' : 'none',
            opacity: b ? 1 : 0.4,
          }}
        >
          {b ? b.icon_emoji : '❓'}
        </div>
      ))}
    </div>
  )
}

export default function PublicProfilePage() {
  // react-router v6 does not support mixing a literal prefix (`@`) with a
  // path param in the same segment, so the App route uses a single-segment
  // slug param and we strip the leading `@` here. Supports both shapes:
  //   /@pizzafan      → slug = "@pizzafan"
  //   /profiles/foo   → username = "foo"
  const params = useParams<{ username?: string; usernameSlug?: string }>()
  const raw =
    params.usernameSlug !== undefined
      ? params.usernameSlug.replace(/^@/, '')
      : (params.username ?? '')
  const username = decodeURIComponent(raw).trim().toLowerCase()

  const [profile, setProfile] = useState<PublicProfileData | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  useEffect(() => {
    if (!username) {
      setNotFound(true)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setNotFound(false)
    api
      .get<Envelope<PublicProfileData>>(
        `/profiles/${encodeURIComponent(username)}`,
      )
      .then((res) => {
        if (cancelled) return
        if (res.data.error || !res.data.data) {
          setNotFound(true)
        } else {
          setProfile(res.data.data)
        }
      })
      .catch((err) => {
        if (cancelled) return
        // 404 from backend is the private/missing case
        if (err?.response?.status === 404) {
          setNotFound(true)
        } else {
          setNotFound(true)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [username])

  if (loading) {
    return (
      <div
        data-testid="public-profile-loading"
        style={{ textAlign: 'center', padding: 48, color: '#8b8698' }}
      >
        Loading…
      </div>
    )
  }

  if (notFound || !profile) {
    return (
      <div
        data-testid="public-profile-not-found"
        style={{
          maxWidth: 560,
          margin: '32px auto',
          background: '#fff',
          borderRadius: 24,
          padding: 32,
          border: '2px solid #f0eae0',
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 64, marginBottom: 12 }}>🤷</div>
        <h2 style={{ color: '#e85d75', marginBottom: 8 }}>Profile not found</h2>
        <p style={{ color: '#8b8698' }}>
          This profile is private or doesn't exist.
        </p>
      </div>
    )
  }

  const reactionCount = profile.badges.length // placeholder until dedicated stat exists
  const badgeCount = profile.badges.length
  const links = profile.public_links ?? []

  return (
    <div
      data-testid="public-profile-page"
      style={{
        maxWidth: 640,
        margin: '32px auto',
        background: '#fff',
        borderRadius: 24,
        padding: 28,
        boxShadow: '0 12px 40px rgba(124,110,176,0.1)',
      }}
    >
      <div
        className="profile-hero"
        data-testid="profile-hero"
        style={{
          textAlign: 'center',
          padding: 24,
          background: 'linear-gradient(135deg, #fff5ee, #fef7f0)',
          borderRadius: 20,
        }}
      >
        <div
          data-testid="profile-avatar"
          style={{
            fontSize: 64,
            display: 'inline-block',
            background: '#fff',
            width: 110,
            height: 110,
            lineHeight: '110px',
            borderRadius: '50%',
            boxShadow: '0 8px 24px rgba(232,93,117,0.2)',
          }}
        >
          {profile.avatar_emoji}
        </div>
        <div
          data-testid="profile-username"
          style={{
            color: '#e85d75',
            fontSize: 22,
            fontWeight: 900,
            marginTop: 12,
          }}
        >
          @{profile.username}
        </div>
        {profile.display_name && (
          <div
            data-testid="profile-display-name"
            style={{ fontSize: 14, color: '#8b8698', marginTop: 2 }}
          >
            {profile.display_name}
          </div>
        )}
        {profile.bio && (
          <div
            data-testid="profile-bio"
            style={{
              marginTop: 12,
              fontSize: 14,
              lineHeight: 1.5,
              maxWidth: 320,
              marginLeft: 'auto',
              marginRight: 'auto',
            }}
          >
            {profile.bio}
          </div>
        )}
      </div>

      <div
        data-testid="profile-stats"
        style={{
          display: 'flex',
          justifyContent: 'space-around',
          marginTop: 20,
          padding: 16,
          background: '#fef7f0',
          borderRadius: 16,
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <strong
            data-testid="stat-links"
            style={{ display: 'block', fontSize: 20, color: '#e85d75' }}
          >
            {formatCount(profile.stats.link_count)}
          </strong>
          <span
            style={{ fontSize: 11, color: '#8b8698', textTransform: 'uppercase' }}
          >
            Links
          </span>
        </div>
        <div style={{ textAlign: 'center' }}>
          <strong
            data-testid="stat-clicks"
            style={{ display: 'block', fontSize: 20, color: '#e85d75' }}
          >
            {formatCount(profile.stats.total_clicks)}
          </strong>
          <span
            style={{ fontSize: 11, color: '#8b8698', textTransform: 'uppercase' }}
          >
            Clicks
          </span>
        </div>
        <div style={{ textAlign: 'center' }}>
          <strong
            data-testid="stat-reactions"
            style={{ display: 'block', fontSize: 20, color: '#e85d75' }}
          >
            {formatCount(reactionCount)}
          </strong>
          <span
            style={{ fontSize: 11, color: '#8b8698', textTransform: 'uppercase' }}
          >
            Reactions
          </span>
        </div>
        <div style={{ textAlign: 'center' }}>
          <strong
            data-testid="stat-badges"
            style={{ display: 'block', fontSize: 20, color: '#e85d75' }}
          >
            {badgeCount}
          </strong>
          <span
            style={{ fontSize: 11, color: '#8b8698', textTransform: 'uppercase' }}
          >
            Badges
          </span>
        </div>
      </div>

      <div style={{ marginTop: 20 }}>
        <div
          style={{
            fontWeight: 700,
            fontSize: 13,
            marginBottom: 10,
            color: '#7c6eb0',
          }}
        >
          🏆 Badges earned
        </div>
        <BadgeGrid badges={profile.badges} />
      </div>

      <div style={{ marginTop: 24 }}>
        <h3
          style={{
            fontSize: 13,
            color: '#7c6eb0',
            marginBottom: 10,
            marginTop: 0,
          }}
        >
          🔗 Public Links
        </h3>
        {links.length === 0 ? (
          <div
            data-testid="public-links-empty"
            style={{
              color: '#8b8698',
              fontSize: 13,
              background: '#fef7f0',
              borderRadius: 14,
              padding: 16,
              textAlign: 'center',
            }}
          >
            No public links yet.
          </div>
        ) : (
          <div data-testid="public-links-list">
            {links.map((link) => (
              <Link
                key={link.emoji_code}
                to={`/p/${encodeURIComponent(link.emoji_code)}`}
                data-testid={`public-link-row-${link.emoji_code}`}
                style={{
                  background: '#fff',
                  border: '2px solid #f0eae0',
                  borderRadius: 14,
                  padding: 14,
                  marginBottom: 10,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  textDecoration: 'none',
                  color: 'inherit',
                }}
              >
                <div style={{ fontSize: 28 }}>{link.emoji_code}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: 14,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {link.destination_title ?? destinationHost(link.original_url)}
                  </div>
                  <div style={{ fontSize: 12, color: '#8b8698' }}>
                    {destinationHost(link.original_url)}
                  </div>
                </div>
                <div
                  style={{ fontSize: 12, color: '#e85d75', fontWeight: 700 }}
                >
                  {formatCount(link.click_count)}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
