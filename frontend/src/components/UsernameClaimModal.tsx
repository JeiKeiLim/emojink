import { useState } from 'react'
import { api } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { PUBLIC_HOST } from '../config'

const USERNAME_REGEX = /^[a-z0-9_]{3,20}$/

export const USERNAME_CLAIM_SKIP_KEY = 'emojink_username_claim_skip'

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

interface ProfileData {
  user_id: string
  username: string | null
  avatar_emoji: string
}

interface Props {
  onClaimed: (profile: ProfileData) => void
  onDismiss: () => void
}

export default function UsernameClaimModal({ onClaimed, onDismiss }: Props) {
  const { showToast } = useToast()
  const [username, setUsername] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  function handleDismiss() {
    try {
      sessionStorage.setItem(USERNAME_CLAIM_SKIP_KEY, '1')
    } catch {
      // sessionStorage may be unavailable (SSR, privacy mode) — ignore.
    }
    onDismiss()
  }

  async function handleClaim(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return
    const trimmed = username.trim().toLowerCase()
    if (!USERNAME_REGEX.test(trimmed)) {
      setError('3–20 characters: lowercase a–z, digits, underscore')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const res = await api.post<Envelope<ProfileData>>(
        '/profiles/me/username',
        { username: trimmed },
      )
      if (res.data.error || !res.data.data) {
        const code = res.data.error?.code
        if (code === 'conflict') {
          setError('That username is already taken')
        } else if (code === 'rate_limited') {
          setError('Too many username changes — try again tomorrow')
        } else if (code === 'reserved') {
          setError('That username is reserved')
        } else if (code === 'invalid_format') {
          setError(
            res.data.error?.message ?? 'Username format is invalid',
          )
        } else {
          setError(res.data.error?.message ?? 'Could not claim username')
        }
        setSubmitting(false)
        return
      }
      showToast(`Welcome, @${res.data.data.username} 🎉`)
      onClaimed(res.data.data)
    } catch (err: unknown) {
      const maybe = err as { response?: { data?: Envelope<ProfileData> } }
      setError(
        maybe?.response?.data?.error?.message ??
          'Could not claim username',
      )
      setSubmitting(false)
    }
  }

  return (
    <div
      data-testid="username-claim-backdrop"
      style={{
        position: 'fixed',
        bottom: 16,
        right: 16,
        zIndex: 9000,
        padding: 0,
        pointerEvents: 'none',
      }}
    >
      <form
        role="dialog"
        aria-labelledby="username-claim-title"
        data-testid="username-claim-modal"
        onSubmit={handleClaim}
        style={{
          background: '#fff',
          borderRadius: 20,
          padding: 20,
          maxWidth: 360,
          width: '100%',
          boxShadow: '0 16px 40px rgba(45, 43, 61, 0.35)',
          pointerEvents: 'auto',
          border: '2px solid #f4a259',
        }}
      >
        <div style={{ fontSize: 48, textAlign: 'center' }}>🎉</div>
        <h2
          id="username-claim-title"
          style={{
            color: '#e85d75',
            textAlign: 'center',
            fontSize: 20,
            margin: '8px 0 4px',
          }}
        >
          Claim your username
        </h2>
        <p
          style={{
            textAlign: 'center',
            color: '#8b8698',
            fontSize: 13,
            margin: '0 0 16px',
          }}
        >
          This unlocks your public profile at
          <br />
          <code style={{ color: '#7c6eb0' }}>{PUBLIC_HOST}/@yourname</code>
        </p>

        <label
          htmlFor="claim-username-input"
          style={{
            display: 'block',
            fontSize: 12,
            fontWeight: 700,
            color: '#7c6eb0',
            textTransform: 'uppercase',
            letterSpacing: 0.5,
            marginBottom: 6,
          }}
        >
          Username
        </label>
        <input
          id="claim-username-input"
          data-testid="claim-username-input"
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="yourname"
          autoFocus
          autoComplete="off"
          style={{
            width: '100%',
            border: '2px solid #f0eae0',
            borderRadius: 12,
            padding: '12px 14px',
            fontSize: 14,
            marginBottom: 8,
          }}
        />

        {error && (
          <div
            data-testid="claim-error"
            role="alert"
            style={{
              background: '#fff0f3',
              borderLeft: '4px solid #e85d75',
              borderRadius: 10,
              padding: '8px 12px',
              color: '#e85d75',
              fontSize: 12,
              marginBottom: 12,
            }}
          >
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
          <button
            type="button"
            data-testid="claim-dismiss-button"
            onClick={handleDismiss}
            style={{
              flex: 1,
              background: 'transparent',
              color: '#8b8698',
              border: '2px solid #f0eae0',
              padding: '12px 16px',
              borderRadius: 14,
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Maybe later
          </button>
          <button
            type="submit"
            data-testid="claim-submit-button"
            disabled={submitting}
            style={{
              flex: 1,
              background: 'linear-gradient(135deg, #e85d75, #f4a259)',
              color: '#fff',
              border: 'none',
              padding: '12px 16px',
              borderRadius: 14,
              fontWeight: 700,
              fontSize: 13,
              cursor: submitting ? 'not-allowed' : 'pointer',
              boxShadow: '0 6px 16px rgba(232,93,117,0.3)',
              opacity: submitting ? 0.7 : 1,
            }}
          >
            {submitting ? 'Claiming…' : 'Claim'}
          </button>
        </div>
      </form>
    </div>
  )
}
