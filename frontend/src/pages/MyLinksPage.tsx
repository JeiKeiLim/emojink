import { useState, useEffect } from 'react'
import { useNavigate, Link as RouterLink } from 'react-router-dom'
import { api } from '../contexts/AuthContext'
import CopyButton from '../components/CopyButton'
import { PUBLIC_HOST } from '../config'

const LINK_BASE = PUBLIC_HOST

interface LinkItem {
  id: string
  emoji_code: string
  original_url: string
  click_count: number
  expires_at: string | null
  created_at: string
}

function truncateUrl(url: string, max = 40): string {
  if (url.length <= max) return url
  return url.slice(0, max) + '...'
}

function expirationLabel(expiresAt: string | null): { text: string; expired: boolean } | null {
  if (!expiresAt) return null
  const now = new Date()
  const exp = new Date(expiresAt)
  const diffMs = exp.getTime() - now.getTime()
  if (diffMs <= 0) return { text: 'Expired', expired: true }
  const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24))
  if (days < 1) {
    const hours = Math.ceil(diffMs / (1000 * 60 * 60))
    return { text: `Expires in ${hours}h`, expired: false }
  }
  return { text: `Expires in ${days}d`, expired: false }
}

function LoadingSkeleton() {
  return (
    <div className="skeleton-list">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="skeleton-item">
          <div className="skeleton skeleton-circle" />
          <div style={{ flex: 1 }}>
            <div className="skeleton skeleton-text" style={{ width: '70%' }} />
            <div className="skeleton skeleton-text-sm" />
          </div>
        </div>
      ))}
    </div>
  )
}

export default function MyLinksPage() {
  const navigate = useNavigate()
  const [links, setLinks] = useState<LinkItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [fadingId, setFadingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  useEffect(() => {
    api.get<{ links: LinkItem[] }>('/links')
      .then((res) => setLinks(res.data.links))
      .catch(() => setError('Failed to load links'))
      .finally(() => setLoading(false))
  }, [])

  async function handleDelete(id: string) {
    setDeletingId(id)
    setConfirmDeleteId(null)
    try {
      await api.delete(`/links/${id}`)
      setFadingId(id)
      setTimeout(() => {
        setLinks((prev) => prev.filter((l) => l.id !== id))
        setFadingId(null)
      }, 400)
    } catch {
      setError('Failed to delete link')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div style={{ position: 'relative', zIndex: 1 }}>
      <div className="form-card" style={{ maxWidth: 680 }}>
        <h1>My Links 🔗</h1>
        <p className="subtitle">Manage your emoji links</p>

        {error && (
          <div className="friendly-error">
            <div className="friendly-error-emoji">😵</div>
            <div className="friendly-error-title">Oops, something broke!</div>
            <div className="friendly-error-message">{error}</div>
            <button className="btn-secondary" onClick={() => window.location.reload()} style={{ width: 'auto', padding: '10px 24px', display: 'inline-block' }}>
              Try Again 🔄
            </button>
          </div>
        )}

        {loading && <LoadingSkeleton />}

        {!loading && links.length === 0 && !error && (
          <div className="mylinks-empty">
            <div style={{ fontSize: 48, marginBottom: 12 }}>🪄</div>
            <p style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: 8 }}>
              No links yet! Go make some magic ✨
            </p>
            <RouterLink to="/dashboard" className="btn-primary" style={{ display: 'inline-block', width: 'auto', padding: '12px 28px', textDecoration: 'none' }}>
              Create a Link 🎨
            </RouterLink>
          </div>
        )}

        {!loading && links.length > 0 && (
          <div className="mylinks-list">
            {links.map((link) => {
              const exp = expirationLabel(link.expires_at)
              const isFading = fadingId === link.id
              return (
                <div
                  key={link.id}
                  className={`mylinks-item ${isFading ? 'mylinks-item-fade' : ''}`}
                  data-testid="link-item"
                  onClick={() => navigate(`/analytics/${link.id}`)}
                >
                  <div className="mylinks-item-emoji">{link.emoji_code}</div>
                  <div className="mylinks-item-info">
                    <div className="mylinks-item-url">{truncateUrl(link.original_url)}</div>
                    <div className="mylinks-item-meta">
                      <span>{link.click_count} click{link.click_count !== 1 ? 's' : ''}</span>
                      <span>{new Date(link.created_at).toLocaleDateString()}</span>
                      {exp && (
                        <span className={`mylinks-badge ${exp.expired ? 'mylinks-badge-expired' : 'mylinks-badge-active'}`}>
                          {exp.text}
                        </span>
                      )}
                    </div>
                  </div>
                  <div
                    style={{ display: 'flex', gap: 8, alignItems: 'center' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <CopyButton
                      url={`${LINK_BASE}/${link.emoji_code}`}
                      ariaLabel={`Copy link ${link.emoji_code}`}
                      stopPropagation
                    />
                    <button
                      className="mylinks-delete-btn"
                      title="Delete link"
                      disabled={deletingId === link.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        setConfirmDeleteId(link.id)
                      }}
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Delete confirmation dialog */}
      {confirmDeleteId && (
        <div className="mylinks-overlay" onClick={() => setConfirmDeleteId(null)}>
          <div className="mylinks-dialog" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: 36, marginBottom: 12 }}>🗑️</div>
            <p style={{ fontWeight: 700, fontSize: '1.1rem', marginBottom: 8 }}>
              Delete this link?
            </p>
            <p style={{ color: 'var(--color-muted)', fontSize: '0.9rem', marginBottom: 20 }}>
              This action cannot be undone.
            </p>
            <div style={{ display: 'flex', gap: 12 }}>
              <button
                className="btn-secondary"
                style={{ flex: 1 }}
                onClick={() => setConfirmDeleteId(null)}
              >
                Cancel
              </button>
              <button
                className="btn-primary"
                style={{ flex: 1, background: 'linear-gradient(135deg, var(--color-accent-red), #e85d75)' }}
                onClick={() => handleDelete(confirmDeleteId)}
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
