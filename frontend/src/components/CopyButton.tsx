import { useCallback, useState, type MouseEvent } from 'react'
import { useToast } from '../contexts/ToastContext'

interface CopyButtonProps {
  url: string
  onCopied?: () => void
  ariaLabel?: string
  className?: string
  label?: string
  stopPropagation?: boolean
}

async function copyToClipboard(value: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      // fall through to legacy path
    }
  }
  if (typeof document === 'undefined') return false
  try {
    const textarea = document.createElement('textarea')
    textarea.value = value
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.top = '-1000px'
    textarea.style.left = '-1000px'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    textarea.setSelectionRange(0, value.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}

export default function CopyButton({
  url,
  onCopied,
  ariaLabel,
  className,
  label = 'Copy',
  stopPropagation = false,
}: CopyButtonProps) {
  const { showToast } = useToast()
  const [copied, setCopied] = useState(false)

  const handleClick = useCallback(
    async (e: MouseEvent<HTMLButtonElement>) => {
      if (stopPropagation) {
        e.preventDefault()
        e.stopPropagation()
      }
      const ok = await copyToClipboard(url)
      if (!ok) {
        showToast("Couldn't copy — try again")
        return
      }
      setCopied(true)
      showToast('Copied to clipboard!')
      onCopied?.()
      window.setTimeout(() => setCopied(false), 1000)
    },
    [url, onCopied, showToast, stopPropagation],
  )

  const baseStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: '8px 14px',
    borderRadius: 14,
    border: copied ? '2px solid #4ecdc4' : '2px solid #7c6eb0',
    background: copied ? '#4ecdc4' : '#fff',
    color: copied ? '#fff' : '#2d2b3d',
    fontWeight: 700,
    fontSize: '0.9rem',
    cursor: 'pointer',
    transition:
      'background 180ms ease, color 180ms ease, border-color 180ms ease, transform 120ms ease',
    transform: copied ? 'scale(1.02)' : 'scale(1)',
  } as const

  return (
    <button
      type="button"
      onClick={handleClick}
      className={className}
      aria-label={ariaLabel ?? 'Copy link'}
      data-testid="copy-button"
      data-copied={copied ? 'true' : 'false'}
      style={baseStyle}
    >
      <span aria-hidden="true">{copied ? '✓' : '📋'}</span>
      <span>{copied ? 'Copied' : label}</span>
    </button>
  )
}
