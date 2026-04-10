import { useState, useEffect } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../contexts/AuthContext'
import { useSound } from '../contexts/SoundContext'
import Confetti from '../components/Confetti'
import EmojiRain from '../components/EmojiRain'
import ShareCard from '../components/ShareCard'

type Expiration = '1h' | '24h' | '7d' | '30d' | null
const EXPIRATION_OPTIONS: { label: string; value: Expiration }[] = [
  { label: '1h', value: '1h' },
  { label: '24h', value: '24h' },
  { label: '7d', value: '7d' },
  { label: '30d', value: '30d' },
  { label: 'Forever', value: null },
]

interface CreatedLink {
  emoji_code: string
  original_url: string
  expires_at: string | null
  created_at: string
}

interface TrendingItem {
  emoji_code: string
  click_count: number
  created_at: string
}

export default function DashboardPage() {
  const { user } = useAuth()
  const { playPop, playWhoosh } = useSound()
  const [url, setUrl] = useState('')
  const [expiration, setExpiration] = useState<Expiration>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<CreatedLink | null>(null)
  const [confettiActive, setConfettiActive] = useState(false)
  const [copied, setCopied] = useState(false)
  const [trending, setTrending] = useState<TrendingItem[]>([])
  const [showShareCard, setShowShareCard] = useState(false)

  useEffect(() => {
    api.get<{ items: TrendingItem[] }>('/trending').then((res) => {
      setTrending(res.data.items.slice(0, 5))
    }).catch(() => {})
  }, [])

  async function handleCreate() {
    if (!url.trim()) return
    setLoading(true)
    setError('')
    try {
      const body: { url: string; expiration?: string } = { url: url.trim() }
      if (expiration) body.expiration = expiration
      const res = await api.post<CreatedLink>('/links', body)
      setResult(res.data)
      setConfettiActive(true)
      playPop()
      setTimeout(() => setConfettiActive(false), 3500)
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Failed to create link')
    } finally {
      setLoading(false)
    }
  }

  async function handleCopy() {
    if (!result) return
    const fullUrl = `localhost:8080/${result.emoji_code}`
    await navigator.clipboard.writeText(fullUrl)
    playWhoosh()
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  function handleReset() {
    setResult(null)
    setUrl('')
    setExpiration(null)
    setError('')
    setShowShareCard(false)
  }

  const fullUrl = result ? `localhost:8080/${result.emoji_code}` : ''

  return (
    <>
      <EmojiRain />
      <Confetti active={confettiActive} />

      <div style={{ position: 'relative', zIndex: 1 }}>
        <div className="form-card" style={{ maxWidth: 520 }}>
          <h1>Create Link ✨</h1>
          <p className="subtitle">Welcome, {user?.email}!</p>

          {!result ? (
            <>
              {error && (
                <div className="error-msg">{error}</div>
              )}

              <div className="form-field">
                <label>URL</label>
                <input
                  type="url"
                  placeholder="Paste your boring URL here..."
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
                />
              </div>

              <div style={{ marginBottom: 16 }}>
                <label style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 8 }}>
                  Expiration
                </label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {EXPIRATION_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setExpiration(opt.value)}
                      className={`chip ${expiration === opt.value ? 'chip-active' : ''}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                className="btn-primary"
                onClick={handleCreate}
                disabled={loading || !url.trim()}
              >
                {loading ? 'Creating...' : 'Make Magic ✨'}
              </button>
            </>
          ) : (
            <div className="result-card">
              <div className="result-emoji">{result.emoji_code}</div>
              <div className="result-url">{fullUrl}</div>

              <button className="btn-primary" onClick={handleCopy} style={{ marginBottom: 12 }}>
                {copied ? 'Copied! 🎉' : 'Copy to Clipboard 📋'}
              </button>

              <div className="share-row">
                <a
                  href={`https://twitter.com/intent/tweet?text=${encodeURIComponent('Check out my emoji link! ' + fullUrl)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="share-btn"
                >
                  𝕏 Share
                </a>
                <a
                  href={`mailto:?subject=Emoji Link&body=${encodeURIComponent(fullUrl)}`}
                  className="share-btn"
                >
                  ✉️ Email
                </a>
                <button
                  className="share-btn"
                  onClick={() => setShowShareCard(true)}
                  style={{ border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  🖼️ Card
                </button>
              </div>

              <div className="result-meta">
                <span>Created: {new Date(result.created_at).toLocaleString()}</span>
                <span>
                  Expires: {result.expires_at ? new Date(result.expires_at).toLocaleString() : 'Never'}
                </span>
              </div>

              <button
                className="btn-secondary"
                onClick={handleReset}
                style={{ marginTop: 16 }}
              >
                Create Another 🎨
              </button>
            </div>
          )}
        </div>

        {trending.length > 0 && (
          <div className="form-card" style={{ maxWidth: 520 }}>
            <h2 style={{ fontSize: '1.3rem', fontWeight: 800, marginBottom: 12 }}>
              Trending 🔥
            </h2>
            <div className="trending-mini">
              {trending.map((item) => (
                <div key={item.emoji_code} className="trending-item">
                  <span className="trending-emoji">{item.emoji_code}</span>
                  <span className="trending-clicks">{item.click_count} clicks</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {showShareCard && result && (
        <ShareCard
          emojiCode={result.emoji_code}
          clickCount={0}
          onClose={() => setShowShareCard(false)}
        />
      )}
    </>
  )
}
