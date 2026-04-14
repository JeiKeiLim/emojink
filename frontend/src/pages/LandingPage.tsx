import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { api, useAuth } from '../contexts/AuthContext'
import CopyButton from '../components/CopyButton'
import ShareCardModal from '../components/ShareCardModal'

const FUN_FACTS = [
  '🧠 The average link is clicked 2.7 times before being forgotten forever.',
  '🎯 Emoji links get 3x more clicks than boring ones. Science!',
  '🦄 Every emoji link created makes a unicorn smile somewhere.',
  '🌈 Over 3,000 emoji combinations possible. Yours is unique!',
  '🚀 The fastest emoji link was shared 100 times in 10 minutes.',
  '🎪 Links with 🎉 get the most clicks. Party energy is real.',
  '🔮 Studies show emoji URLs are 47% more memorable. Probably.',
  '🍕 The most popular emoji link of all time was just 🍕🍕🍕.',
]

const BOUNCING_EMOJI = ['🔗', '✨', '🚀']
const LINK_BASE = 'localhost:8080'

type Phase = 'idle' | 'creating' | 'candidate' | 'confirming' | 'confirmed'

interface CandidateState {
  candidate_id: string
  emoji_code: string
  rerolls_remaining: number
}

interface ConfirmedLink {
  id: string
  emoji_code: string
  original_url: string
  created_at: string
  expires_at: string | null
}

function unwrap<T>(res: { data: T | { data: T } }): T {
  const payload = res.data as T | { data: T }
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in (payload as Record<string, unknown>)
  ) {
    return (payload as { data: T }).data
  }
  return payload as T
}

interface LandingProfile {
  username: string | null
  is_public: boolean
}

export default function LandingPage() {
  const { isAuthenticated } = useAuth()
  const [factIndex, setFactIndex] = useState(0)
  const [factVisible, setFactVisible] = useState(true)

  const [url, setUrl] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [candidate, setCandidate] = useState<CandidateState | null>(null)
  const [confirmed, setConfirmed] = useState<ConfirmedLink | null>(null)
  const [error, setError] = useState('')
  const [rerolling, setRerolling] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [landingProfile, setLandingProfile] = useState<LandingProfile | null>(
    null,
  )

  useEffect(() => {
    const interval = setInterval(() => {
      setFactVisible(false)
      setTimeout(() => {
        setFactIndex((i) => (i + 1) % FUN_FACTS.length)
        setFactVisible(true)
      }, 400)
    }, 4000)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    if (!isAuthenticated) {
      setLandingProfile(null)
      return
    }
    let cancelled = false
    api
      .get<{ data: LandingProfile | null; error: unknown }>('/profiles/me')
      .then((res) => {
        if (cancelled) return
        const data = res.data?.data
        if (data) {
          setLandingProfile({
            username: data.username ?? null,
            is_public: !!data.is_public,
          })
        }
      })
      .catch(() => {
        /* silent */
      })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated])

  async function handleShorten() {
    const trimmed = url.trim()
    if (!trimmed) return
    setError('')
    setPhase('creating')
    try {
      const res = await api.post<CandidateState | { data: CandidateState }>(
        '/links/candidate',
        { url: trimmed },
      )
      const data = unwrap<CandidateState>(res)
      setCandidate(data)
      setPhase('candidate')
    } catch (err: any) {
      setError(
        err?.response?.data?.detail ||
          err?.response?.data?.error?.message ||
          'Failed to create candidate. Please sign in and try again.',
      )
      setPhase('idle')
    }
  }

  async function handleReroll() {
    if (!candidate || candidate.rerolls_remaining <= 0 || rerolling) return
    setError('')
    setRerolling(true)
    try {
      const res = await api.post<CandidateState | { data: CandidateState }>(
        `/links/candidate/${candidate.candidate_id}/reroll`,
      )
      const data = unwrap<CandidateState>(res)
      setCandidate(data)
    } catch (err: any) {
      setError(
        err?.response?.data?.detail ||
          err?.response?.data?.error?.message ||
          'Re-roll failed',
      )
    } finally {
      setRerolling(false)
    }
  }

  async function handleConfirm() {
    if (!candidate) return
    setError('')
    setPhase('confirming')
    try {
      const res = await api.post<ConfirmedLink | { data: ConfirmedLink }>(
        `/links/candidate/${candidate.candidate_id}/confirm`,
      )
      const data = unwrap<ConfirmedLink>(res)
      setConfirmed(data)
      setPhase('confirmed')
    } catch (err: any) {
      setError(
        err?.response?.data?.detail ||
          err?.response?.data?.error?.message ||
          'Confirm failed',
      )
      setPhase('candidate')
    }
  }

  function handleReset() {
    setUrl('')
    setCandidate(null)
    setConfirmed(null)
    setError('')
    setPhase('idle')
  }

  const candidateFullUrl = candidate ? `${LINK_BASE}/${candidate.emoji_code}` : ''
  const confirmedFullUrl = confirmed ? `${LINK_BASE}/${confirmed.emoji_code}` : ''

  return (
    <div className="landing">
      <section className="landing-hero">
        <div className="landing-emoji-row">
          {BOUNCING_EMOJI.map((emoji, i) => (
            <span
              key={i}
              className="landing-bounce-emoji"
              style={{ animationDelay: `${i * 0.2}s` }}
            >
              {emoji}
            </span>
          ))}
        </div>

        <h1 className="landing-heading">
          Make links <span className="landing-rainbow">unforgettable</span>
        </h1>

        <p className="landing-subtitle">
          Paste a URL. Get emoji magic. Share the chaos.
        </p>

        <div
          className="form-card"
          data-testid="landing-shortener"
          style={{ maxWidth: 560, margin: '24px auto 0' }}
        >
          <h2 style={{ fontSize: '1.4rem', marginBottom: 4 }}>
            ✨ Shorten a URL
          </h2>
          <p className="subtitle">
            Paste a link and get an emoji short URL.
          </p>

          {error && (
            <div className="error-msg" role="alert" data-testid="landing-error">
              {error}
            </div>
          )}

          {phase === 'idle' || phase === 'creating' ? (
            <>
              <div className="form-field">
                <label htmlFor="landing-url">URL</label>
                <input
                  id="landing-url"
                  data-testid="landing-url-input"
                  type="url"
                  placeholder="https://arxiv.org/abs/2404.01234"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleShorten()
                  }}
                />
              </div>
              <button
                className="btn-primary"
                onClick={handleShorten}
                disabled={phase === 'creating' || !url.trim()}
                data-testid="landing-shorten-btn"
              >
                {phase === 'creating' ? 'Rolling emojis…' : 'Make it emoji 🎲'}
              </button>
              {!isAuthenticated && (
                <p
                  className="subtitle"
                  style={{ marginTop: 12, fontSize: '0.85rem' }}
                >
                  Tip: <Link to="/login">sign in</Link> first so we can save your
                  link to your account.
                </p>
              )}
            </>
          ) : null}

          {phase === 'candidate' && candidate && (
            <div className="result-card" data-testid="candidate-preview">
              <div className="result-emoji" data-testid="candidate-emoji">
                {candidate.emoji_code}
              </div>
              <div className="result-url">{candidateFullUrl}</div>
              <p
                className="subtitle"
                style={{ textAlign: 'center', marginTop: 8 }}
              >
                Not feeling it? Re-roll for a fresh combo.
              </p>

              <div
                style={{
                  display: 'flex',
                  gap: 10,
                  marginTop: 16,
                  flexWrap: 'wrap',
                  justifyContent: 'center',
                }}
              >
                <CopyButton
                  url={candidateFullUrl}
                  onCopied={handleConfirm}
                  ariaLabel="Copy emoji link and keep it"
                  label="Copy & Keep it"
                />
                <button
                  className="btn-primary"
                  style={{ flex: '1 1 140px', maxWidth: 220 }}
                  onClick={handleConfirm}
                  data-testid="candidate-keep-btn"
                >
                  ✅ Keep it
                </button>
                <button
                  className="btn-secondary"
                  style={{ flex: '1 1 160px', maxWidth: 220 }}
                  onClick={handleReroll}
                  disabled={rerolling || candidate.rerolls_remaining === 0}
                  data-testid="candidate-reroll-btn"
                  aria-label={`Re-roll, ${candidate.rerolls_remaining} left`}
                >
                  🎲 Re-roll ({candidate.rerolls_remaining} left)
                </button>
              </div>

              {candidate.rerolls_remaining === 0 && (
                <div
                  data-testid="no-rerolls-hint"
                  style={{
                    marginTop: 12,
                    textAlign: 'center',
                    color: '#8b8698',
                    fontSize: '0.9rem',
                    fontWeight: 600,
                  }}
                >
                  No re-rolls left — press <strong>Keep it</strong> to lock
                  this emoji in.
                </div>
              )}
            </div>
          )}

          {phase === 'confirming' && (
            <div
              className="result-card"
              data-testid="confirming-state"
              style={{ textAlign: 'center' }}
            >
              <div className="result-emoji">✨</div>
              <div className="result-url">Saving your link…</div>
            </div>
          )}

          {phase === 'confirmed' && confirmed && (
            <div className="result-card" data-testid="confirmed-success">
              <div className="result-emoji">{confirmed.emoji_code}</div>
              <div className="result-url">{confirmedFullUrl}</div>
              <div
                style={{
                  marginTop: 12,
                  display: 'flex',
                  justifyContent: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <CopyButton
                  url={confirmedFullUrl}
                  ariaLabel="Copy emoji link to clipboard"
                  label="Copy to Clipboard"
                />
                {confirmed.id && (
                  <button
                    type="button"
                    className="btn-secondary"
                    data-testid="landing-share-btn"
                    onClick={() => setShareOpen(true)}
                    style={{ margin: 0 }}
                  >
                    🎴 Share
                  </button>
                )}
              </div>
              <button
                className="btn-secondary"
                style={{ marginTop: 16 }}
                onClick={handleReset}
                data-testid="landing-reset-btn"
              >
                Create Another 🎨
              </button>
              {isAuthenticated &&
                landingProfile &&
                landingProfile.username &&
                landingProfile.is_public && (
                  <div style={{ marginTop: 12, textAlign: 'center' }}>
                    <Link
                      to={`/@${landingProfile.username}`}
                      data-testid="landing-go-to-profile"
                      style={{
                        fontSize: '0.9rem',
                        fontWeight: 600,
                        color: '#8b8698',
                      }}
                    >
                      Go to Profile →
                    </Link>
                  </div>
                )}
              {confirmed.id && (
                <ShareCardModal
                  linkId={confirmed.id}
                  emojiCode={confirmed.emoji_code}
                  shortUrl={confirmedFullUrl}
                  isOpen={shareOpen}
                  onClose={() => setShareOpen(false)}
                />
              )}
            </div>
          )}
        </div>

        <div className="landing-cta-row">
          <Link to="/signup" className="btn-ghost landing-cta-ghost">
            Get Started Free
          </Link>
          <Link to="/trending" className="btn-ghost landing-cta-ghost">
            See Trending
          </Link>
        </div>
      </section>

      <section className="landing-funfacts">
        <div
          className="landing-funfact"
          style={{
            opacity: factVisible ? 1 : 0,
            transform: factVisible ? 'translateY(0)' : 'translateY(8px)',
          }}
        >
          {FUN_FACTS[factIndex]}
        </div>
      </section>
    </div>
  )
}
