import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../contexts/AuthContext'
import { useProfile } from '../contexts/ProfileContext'
import { useToast } from '../contexts/ToastContext'
import { PUBLIC_HOST } from '../config'

const CURATED_AVATARS = ['😎', '🍕', '🦄', '🐙', '🌈', '🚀', '🎨', '🔥']

const EXPIRATION_OPTIONS: { value: string; label: string }[] = [
  { value: 'never', label: 'Never' },
  { value: '1h', label: '1 hour' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
]

const EMOJI_LENGTH_OPTIONS: { value: number; label: string }[] = [
  { value: 2, label: '2 emoji (shorter, more collisions)' },
  { value: 3, label: '3 emoji' },
  { value: 4, label: '4 emoji' },
  { value: 5, label: '5 emoji (longest, rarest)' },
]

const USERNAME_REGEX = /^[a-z0-9_]{3,20}$/

interface ProfileData {
  user_id: string
  username: string | null
  display_name: string | null
  bio: string | null
  avatar_emoji: string
  is_public: boolean
  default_expiration: string
  default_emoji_length: number
}

interface Envelope<T> {
  data: T | null
  error: { code: string; message: string } | null
}

type AvailabilityState =
  | { status: 'idle' }
  | { status: 'invalid'; reason: string }
  | { status: 'checking' }
  | { status: 'available' }
  | { status: 'taken' }
  | { status: 'current' }
  | { status: 'unknown' }

export default function ProfileSettingsPage() {
  const { showToast } = useToast()
  const { refresh: refreshProfile } = useProfile()

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string>('')
  const [profile, setProfile] = useState<ProfileData | null>(null)

  const [avatar, setAvatar] = useState<string>('🎉')
  const [username, setUsername] = useState<string>('')
  const [displayName, setDisplayName] = useState<string>('')
  const [bio, setBio] = useState<string>('')
  const [isPublic, setIsPublic] = useState<boolean>(true)
  const [defaultExpiration, setDefaultExpiration] = useState<string>('never')
  const [defaultEmojiLength, setDefaultEmojiLength] = useState<number>(2)

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string>('')

  const [availability, setAvailability] = useState<AvailabilityState>({
    status: 'idle',
  })

  const debounceTimer = useRef<number | null>(null)
  const reqIdRef = useRef(0)

  // Load current profile
  useEffect(() => {
    let cancelled = false
    api
      .get<Envelope<ProfileData>>('/profiles/me')
      .then((res) => {
        if (cancelled) return
        if (res.data.error || !res.data.data) {
          setLoadError(res.data.error?.message ?? 'Failed to load profile')
          return
        }
        const p = res.data.data
        setProfile(p)
        setAvatar(p.avatar_emoji ?? '🎉')
        setUsername(p.username ?? '')
        setDisplayName(p.display_name ?? '')
        setBio(p.bio ?? '')
        setIsPublic(!!p.is_public)
        setDefaultExpiration(p.default_expiration ?? 'never')
        setDefaultEmojiLength(p.default_emoji_length ?? 2)
      })
      .catch(() => {
        if (!cancelled) setLoadError('Failed to load profile')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Debounced username availability check
  useEffect(() => {
    if (debounceTimer.current) {
      window.clearTimeout(debounceTimer.current)
      debounceTimer.current = null
    }

    const trimmed = username.trim().toLowerCase()

    if (!trimmed) {
      setAvailability({ status: 'idle' })
      return
    }

    if (profile?.username && trimmed === profile.username) {
      setAvailability({ status: 'current' })
      return
    }

    if (!USERNAME_REGEX.test(trimmed)) {
      setAvailability({
        status: 'invalid',
        reason: '3–20 chars, lowercase letters, digits, underscore',
      })
      return
    }

    setAvailability({ status: 'checking' })
    debounceTimer.current = window.setTimeout(() => {
      const myReqId = ++reqIdRef.current
      api
        .get<Envelope<unknown>>(`/profiles/${encodeURIComponent(trimmed)}`)
        .then((res) => {
          if (myReqId !== reqIdRef.current) return
          if (res.data.error || !res.data.data) {
            setAvailability({ status: 'available' })
          } else {
            setAvailability({ status: 'taken' })
          }
        })
        .catch((err) => {
          if (myReqId !== reqIdRef.current) return
          // 404 via axios rejects with response — treat as available
          if (err?.response?.status === 404) {
            setAvailability({ status: 'available' })
          } else {
            setAvailability({ status: 'unknown' })
          }
        })
    }, 500)

    return () => {
      if (debounceTimer.current) {
        window.clearTimeout(debounceTimer.current)
        debounceTimer.current = null
      }
    }
  }, [username, profile?.username])

  const bioCount = bio.length
  const bioOver = bioCount > 280

  const availabilityLabel = useMemo(() => {
    switch (availability.status) {
      case 'idle':
        return ''
      case 'checking':
        return 'Checking…'
      case 'invalid':
        return `✗ ${availability.reason}`
      case 'available':
        return `✓ Available — ${PUBLIC_HOST}/@${username.trim().toLowerCase()}`
      case 'taken':
        return '✗ Username already taken'
      case 'current':
        return `✓ Your current username — ${PUBLIC_HOST}/@${username.trim().toLowerCase()}`
      case 'unknown':
        return "— couldn't check availability"
    }
  }, [availability, username])

  const availabilityColor = useMemo(() => {
    switch (availability.status) {
      case 'available':
      case 'current':
        return '#4ecdc4'
      case 'invalid':
      case 'taken':
        return '#e85d75'
      default:
        return '#8b8698'
    }
  }, [availability])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return
    if (bioOver) {
      setSaveError('Bio must be 280 characters or fewer')
      return
    }

    setSaving(true)
    setSaveError('')

    try {
      // Claim / change username first if it changed
      const trimmedUser = username.trim().toLowerCase()
      const currentUser = profile?.username ?? ''
      if (trimmedUser && trimmedUser !== currentUser) {
        if (!USERNAME_REGEX.test(trimmedUser)) {
          setSaveError('Username must be 3–20 chars: a–z, 0–9, underscore')
          setSaving(false)
          return
        }
        const usernameRes = await api.post<Envelope<ProfileData>>(
          '/profiles/me/username',
          { username: trimmedUser },
        )
        if (usernameRes.data.error) {
          const code = usernameRes.data.error.code
          if (code === 'conflict') {
            setSaveError('That username is already taken')
          } else if (code === 'rate_limited') {
            setSaveError('Too many username changes — try again tomorrow')
          } else {
            setSaveError(
              usernameRes.data.error.message ?? 'Username change failed',
            )
          }
          setSaving(false)
          return
        }
      }

      const patchBody: Record<string, unknown> = {
        avatar_emoji: avatar,
        display_name: displayName.trim() || null,
        bio: bio.trim() || null,
        is_public: isPublic,
        default_expiration: defaultExpiration,
        default_emoji_length: defaultEmojiLength,
      }

      // Send null (not delete) so users can actively clear display_name/bio.
      if (patchBody.display_name === '') patchBody.display_name = null
      if (patchBody.bio === '') patchBody.bio = null

      const patchRes = await api.patch<Envelope<ProfileData>>(
        '/profiles/me',
        patchBody,
      )

      if (patchRes.data.error || !patchRes.data.data) {
        setSaveError(
          patchRes.data.error?.message ?? 'Failed to save profile',
        )
        setSaving(false)
        return
      }

      setProfile(patchRes.data.data)
      await refreshProfile()
      showToast('Profile saved 🎉')
    } catch (err: unknown) {
      const maybe = err as { response?: { data?: Envelope<ProfileData> } }
      const msg = maybe?.response?.data?.error?.message
      setSaveError(msg ?? 'Failed to save profile')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div
        data-testid="profile-settings-loading"
        style={{ textAlign: 'center', padding: 48, color: '#8b8698' }}
      >
        Loading…
      </div>
    )
  }

  if (loadError) {
    return (
      <div
        data-testid="profile-settings-error"
        style={{
          maxWidth: 520,
          margin: '32px auto',
          background: '#fff',
          borderRadius: 24,
          padding: 28,
          textAlign: 'center',
          color: '#e85d75',
          border: '2px solid #f0eae0',
        }}
      >
        {loadError}
      </div>
    )
  }

  return (
    <form
      data-testid="profile-settings-page"
      onSubmit={handleSave}
      style={{
        maxWidth: 560,
        margin: '32px auto',
        background: '#fff',
        borderRadius: 24,
        padding: 28,
        boxShadow: '0 12px 40px rgba(124,110,176,0.1)',
      }}
    >
      <h1
        style={{
          color: '#7c6eb0',
          fontSize: 18,
          marginTop: 0,
          marginBottom: 20,
        }}
      >
        Profile Settings
      </h1>

      {!profile?.username && (
        <div
          data-testid="profile-settings-username-nag"
          style={{
            background: '#fff0f3',
            borderLeft: '4px solid #e85d75',
            borderRadius: 10,
            padding: '10px 14px',
            color: '#e85d75',
            fontSize: 13,
            marginBottom: 16,
          }}
        >
          Claim a username below to unlock your public profile page.
        </div>
      )}

      {/* Avatar picker */}
      <div style={{ marginBottom: 16 }}>
        <label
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
          Avatar Emoji
        </label>
        <div
          data-testid="avatar-picker"
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
        >
          {CURATED_AVATARS.map((emoji) => {
            const selected = emoji === avatar
            return (
              <button
                type="button"
                key={emoji}
                data-testid={`avatar-option-${emoji}`}
                aria-pressed={selected}
                onClick={() => setAvatar(emoji)}
                style={{
                  fontSize: 28,
                  width: 54,
                  height: 54,
                  borderRadius: '50%',
                  border: selected
                    ? '2px solid #e85d75'
                    : '2px solid transparent',
                  background: selected ? '#fff0f3' : '#f0eae0',
                  cursor: 'pointer',
                }}
              >
                {emoji}
              </button>
            )
          })}
        </div>
      </div>

      {/* Username */}
      <div style={{ marginBottom: 16 }}>
        <label
          htmlFor="username-input"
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
          Username (unique, lowercase a–z, 0–9, underscore)
        </label>
        <input
          id="username-input"
          data-testid="username-input"
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="yourname"
          autoComplete="off"
          style={{
            width: '100%',
            border: '2px solid #f0eae0',
            borderRadius: 12,
            padding: '12px 14px',
            fontSize: 14,
          }}
        />
        <div
          data-testid="username-availability"
          style={{
            fontSize: 11,
            color: availabilityColor,
            marginTop: 4,
            minHeight: 14,
          }}
        >
          {availabilityLabel}
        </div>
      </div>

      {/* Display name */}
      <div style={{ marginBottom: 16 }}>
        <label
          htmlFor="display-name-input"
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
          Display Name
        </label>
        <input
          id="display-name-input"
          data-testid="display-name-input"
          type="text"
          maxLength={60}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Your display name"
          style={{
            width: '100%',
            border: '2px solid #f0eae0',
            borderRadius: 12,
            padding: '12px 14px',
            fontSize: 14,
          }}
        />
      </div>

      {/* Bio */}
      <div style={{ marginBottom: 16 }}>
        <label
          htmlFor="bio-input"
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
          Bio
        </label>
        <textarea
          id="bio-input"
          data-testid="bio-input"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={400}
          placeholder="Tell the internet about yourself…"
          style={{
            width: '100%',
            border: '2px solid #f0eae0',
            borderRadius: 12,
            padding: '12px 14px',
            fontSize: 14,
            minHeight: 70,
            resize: 'vertical',
            fontFamily: 'inherit',
          }}
        />
        <div
          data-testid="bio-counter"
          style={{
            fontSize: 11,
            color: bioOver ? '#e85d75' : '#8b8698',
            marginTop: 4,
            textAlign: 'right',
          }}
        >
          {bioCount}/280
        </div>
      </div>

      {/* Public toggle */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <button
          type="button"
          role="switch"
          aria-checked={isPublic}
          data-testid="public-toggle"
          onClick={() => setIsPublic((v) => !v)}
          style={{
            width: 48,
            height: 28,
            background: isPublic ? '#4ecdc4' : '#d6d1c4',
            borderRadius: 14,
            position: 'relative',
            cursor: 'pointer',
            border: 'none',
            padding: 0,
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: 3,
              left: isPublic ? 23 : 3,
              width: 22,
              height: 22,
              background: '#fff',
              borderRadius: '50%',
              boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
              transition: 'left 0.15s',
            }}
          />
        </button>
        <div>
          <div style={{ fontWeight: 700, fontSize: 13 }}>Public Profile</div>
          <div style={{ fontSize: 11, color: '#8b8698' }}>
            Others can visit /@{username || 'you'} and see your public links
          </div>
        </div>
      </div>

      {/* Default expiration */}
      <div style={{ marginBottom: 16 }}>
        <label
          htmlFor="default-expiration"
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
          Default Link Expiration
        </label>
        <select
          id="default-expiration"
          data-testid="default-expiration"
          value={defaultExpiration}
          onChange={(e) => setDefaultExpiration(e.target.value)}
          style={{
            width: '100%',
            border: '2px solid #f0eae0',
            borderRadius: 12,
            padding: '12px 14px',
            fontSize: 14,
            background: '#fff',
          }}
        >
          {EXPIRATION_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {/* Default emoji length */}
      <div style={{ marginBottom: 16 }}>
        <label
          htmlFor="default-emoji-length"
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
          Default Emoji Count
        </label>
        <select
          id="default-emoji-length"
          data-testid="default-emoji-length"
          value={defaultEmojiLength}
          onChange={(e) => setDefaultEmojiLength(Number(e.target.value))}
          style={{
            width: '100%',
            border: '2px solid #f0eae0',
            borderRadius: 12,
            padding: '12px 14px',
            fontSize: 14,
            background: '#fff',
          }}
        >
          {EMOJI_LENGTH_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {saveError && (
        <div
          data-testid="save-error"
          role="alert"
          style={{
            background: '#fff0f3',
            borderLeft: '4px solid #e85d75',
            borderRadius: 10,
            padding: '10px 14px',
            color: '#e85d75',
            fontSize: 13,
            marginBottom: 12,
          }}
        >
          {saveError}
        </div>
      )}

      <button
        type="submit"
        data-testid="save-button"
        disabled={saving || bioOver}
        style={{
          background: 'linear-gradient(135deg, #e85d75, #f4a259)',
          color: '#fff',
          border: 'none',
          padding: '14px 32px',
          borderRadius: 14,
          fontWeight: 700,
          fontSize: 14,
          cursor: saving ? 'not-allowed' : 'pointer',
          width: '100%',
          boxShadow: '0 6px 16px rgba(232,93,117,0.3)',
          opacity: saving || bioOver ? 0.7 : 1,
        }}
      >
        {saving ? 'Saving…' : 'Save Settings 🎉'}
      </button>
    </form>
  )
}
