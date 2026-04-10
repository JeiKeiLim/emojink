import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { api } from '../contexts/AuthContext'
import ShareCard from '../components/ShareCard'

interface TimelineEntry {
  date: string
  clicks: number
}

interface ReferrerEntry {
  name: string
  count: number
  percentage: number
}

interface DeviceEntry {
  name: string
  count: number
  percentage: number
}

interface CountryEntry {
  code: string
  count: number
}

interface AnalyticsData {
  total_clicks: number
  clicks_today: number
  unique_countries: number
  timeline: TimelineEntry[]
  referrers: ReferrerEntry[]
  devices: DeviceEntry[]
  countries: CountryEntry[]
}

interface LinkInfo {
  id: string
  emoji_code: string
  original_url: string
  click_count?: number
}

function truncateUrl(url: string, max = 50): string {
  if (url.length <= max) return url
  return url.slice(0, max) + '...'
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function LoadingSkeleton() {
  return (
    <div className="analytics-page">
      <div style={{ textAlign: 'center', marginBottom: 28 }}>
        <div className="skeleton skeleton-circle" style={{ width: 64, height: 64, margin: '0 auto 12px' }} />
        <div className="skeleton skeleton-text" style={{ width: '40%', margin: '0 auto' }} />
      </div>
      <div className="analytics-stats">
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton-card" style={{ padding: '24px 16px', textAlign: 'center' }}>
            <div className="skeleton skeleton-text" style={{ width: '50%', margin: '0 auto 8px', height: 28 }} />
            <div className="skeleton skeleton-text-sm" style={{ width: '60%', margin: '0 auto' }} />
          </div>
        ))}
      </div>
    </div>
  )
}

export default function AnalyticsPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null)
  const [linkInfo, setLinkInfo] = useState<LinkInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showShareCard, setShowShareCard] = useState(false)

  useEffect(() => {
    if (!id) return

    Promise.all([
      api.get<AnalyticsData>(`/links/${id}/analytics`),
      api.get<{ links: LinkInfo[] }>('/links'),
    ])
      .then(([analyticsRes, linksRes]) => {
        setAnalytics(analyticsRes.data)
        const link = linksRes.data.links.find((l) => l.id === id)
        if (link) setLinkInfo(link)
      })
      .catch(() => setError('Failed to load analytics'))
      .finally(() => setLoading(false))
  }, [id])

  if (loading) {
    return <LoadingSkeleton />
  }

  if (error || !analytics) {
    return (
      <div className="form-card" style={{ maxWidth: 800 }}>
        <div className="friendly-error">
          <div className="friendly-error-emoji">📊</div>
          <div className="friendly-error-title">Analytics unavailable</div>
          <div className="friendly-error-message">{error || 'We couldn\'t find the data for this link. It might have been deleted.'}</div>
          <button className="btn-secondary" onClick={() => navigate('/my-links')} style={{ width: 'auto', padding: '10px 24px', display: 'inline-block' }}>
            Back to My Links
          </button>
        </div>
      </div>
    )
  }

  const maxTimeline = Math.max(...analytics.timeline.map((t) => t.clicks), 1)

  return (
    <div style={{ position: 'relative', zIndex: 1 }}>
      <div className="analytics-page">
        {/* Back button */}
        <button
          className="analytics-back"
          onClick={() => navigate('/my-links')}
        >
          ← My Links
        </button>

        {/* Header */}
        <div className="analytics-header">
          <div className="analytics-emoji">{linkInfo?.emoji_code || '🔗'}</div>
          <div className="analytics-url">
            {linkInfo ? truncateUrl(linkInfo.original_url) : `Link ${id}`}
          </div>
          <button
            className="share-btn"
            onClick={() => setShowShareCard(true)}
            style={{ marginTop: 12, border: 'none', cursor: 'pointer', fontFamily: 'inherit', display: 'inline-block' }}
          >
            🖼️ Share Card
          </button>
        </div>

        {/* Stat cards */}
        <div className="analytics-stats">
          <div className="analytics-stat-card">
            <div className="analytics-stat-number" data-testid="total-clicks">{analytics.total_clicks}</div>
            <div className="analytics-stat-label">Total Clicks</div>
          </div>
          <div className="analytics-stat-card">
            <div className="analytics-stat-number">{analytics.clicks_today}</div>
            <div className="analytics-stat-label">Today's Clicks</div>
          </div>
          <div className="analytics-stat-card">
            <div className="analytics-stat-number">{analytics.unique_countries}</div>
            <div className="analytics-stat-label">Countries</div>
          </div>
        </div>

        {/* Timeline chart */}
        <div className="analytics-section">
          <h2 className="analytics-section-title">Clicks (Last 7 Days) 📈</h2>
          <div className="analytics-timeline">
            {analytics.timeline.map((entry) => (
              <div key={entry.date} className="analytics-bar-col">
                <div className="analytics-bar-value">{entry.clicks}</div>
                <div className="analytics-bar-track">
                  <div
                    className="analytics-bar-fill"
                    style={{ height: `${(entry.clicks / maxTimeline) * 100}%` }}
                  />
                </div>
                <div className="analytics-bar-label">{formatDate(entry.date)}</div>
              </div>
            ))}
            {analytics.timeline.length === 0 && (
              <p style={{ color: 'var(--color-muted)', textAlign: 'center', width: '100%' }}>
                No click data yet
              </p>
            )}
          </div>
        </div>

        {/* Referrers */}
        <div className="analytics-section">
          <h2 className="analytics-section-title">Referrers 🔗</h2>
          {analytics.referrers.length === 0 ? (
            <p style={{ color: 'var(--color-muted)' }}>No referrer data yet</p>
          ) : (
            <div className="analytics-hbar-list">
              {analytics.referrers.map((r) => (
                <div key={r.name} className="analytics-hbar-row">
                  <span className="analytics-hbar-label">{r.name}</span>
                  <div className="analytics-hbar-track">
                    <div
                      className="analytics-hbar-fill analytics-hbar-fill-referrer"
                      style={{ width: `${r.percentage}%` }}
                    />
                  </div>
                  <span className="analytics-hbar-pct">{r.percentage.toFixed(0)}%</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Devices */}
        <div className="analytics-section">
          <h2 className="analytics-section-title">Devices 📱</h2>
          {analytics.devices.length === 0 ? (
            <p style={{ color: 'var(--color-muted)' }}>No device data yet</p>
          ) : (
            <div className="analytics-hbar-list">
              {analytics.devices.map((d) => (
                <div key={d.name} className="analytics-hbar-row">
                  <span className="analytics-hbar-label">{d.name}</span>
                  <div className="analytics-hbar-track">
                    <div
                      className="analytics-hbar-fill analytics-hbar-fill-device"
                      style={{ width: `${d.percentage}%` }}
                    />
                  </div>
                  <span className="analytics-hbar-pct">{d.percentage.toFixed(0)}%</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Countries */}
        <div className="analytics-section">
          <h2 className="analytics-section-title">Countries 🌍</h2>
          {analytics.countries.length === 0 ? (
            <p style={{ color: 'var(--color-muted)' }}>No geographic data yet</p>
          ) : (
            <div className="analytics-countries">
              {analytics.countries.map((c) => (
                <div key={c.code} className="analytics-country-badge">
                  <span className="analytics-country-code">{c.code}</span>
                  <span className="analytics-country-count">{c.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showShareCard && linkInfo && (
        <ShareCard
          emojiCode={linkInfo.emoji_code}
          clickCount={analytics.total_clicks}
          onClose={() => setShowShareCard(false)}
        />
      )}
    </div>
  )
}
