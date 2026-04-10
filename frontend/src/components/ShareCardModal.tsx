import { useCallback, useEffect, useRef, useState } from 'react'
import CopyButton from './CopyButton'
import { useToast } from '../contexts/ToastContext'

export interface ShareCardModalProps {
  linkId: string
  emojiCode: string
  shortUrl: string
  destinationTitle?: string | null
  isOpen: boolean
  onClose: () => void
  cardPngUrl?: string
}

const CARD_W = 1200
const CARD_H = 628
const RECORD_MS = 3000
const CONFETTI_COLORS = [
  '#e85d75',
  '#f4a259',
  '#7c6eb0',
  '#4ecdc4',
  '#ffe66d',
  '#ff6b6b',
]

interface ConfettiParticle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  rot: number
  vr: number
  color: string
}

function isMediaRecorderSupported(): boolean {
  if (typeof MediaRecorder === 'undefined') return false
  const proto = HTMLCanvasElement?.prototype as
    | (HTMLCanvasElement & { captureStream?: () => MediaStream })
    | undefined
  return typeof proto?.captureStream === 'function'
}

function triggerDownload(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  emoji: string,
  title: string,
  confetti: ConfettiParticle[],
  t: number,
): void {
  const w = CARD_W
  const h = CARD_H

  const grad = ctx.createLinearGradient(0, 0, w, h)
  grad.addColorStop(0, '#e85d75')
  grad.addColorStop(0.5, '#f4a259')
  grad.addColorStop(1, '#7c6eb0')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)

  for (const p of confetti) {
    p.x += p.vx
    p.y += p.vy
    p.rot += p.vr
    if (p.y > h + 20) {
      p.y = -20
      p.x = Math.random() * w
    }
    if (p.x < -20) p.x = w + 20
    if (p.x > w + 20) p.x = -20
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(p.rot)
    ctx.fillStyle = p.color
    ctx.globalAlpha = 0.9
    ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size)
    ctx.restore()
  }
  ctx.globalAlpha = 1

  const jiggle = Math.sin(t / 180) * 14
  ctx.save()
  ctx.font =
    '180px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", system-ui, sans-serif'
  ctx.textBaseline = 'top'
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 24
  ctx.shadowOffsetY = 10
  ctx.fillStyle = '#ffffff'
  ctx.fillText(emoji, 56, 56 + jiggle)
  ctx.restore()

  ctx.save()
  ctx.font = '700 20px "Segoe UI", system-ui, sans-serif'
  ctx.fillStyle = 'rgba(255,255,255,0.92)'
  ctx.textBaseline = 'top'
  ctx.textAlign = 'right'
  ctx.fillText('Emojink', w - 56, 60)
  ctx.restore()

  ctx.save()
  ctx.font = '800 44px "Segoe UI", system-ui, sans-serif'
  ctx.fillStyle = '#ffffff'
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 4
  ctx.textBaseline = 'alphabetic'
  const maxWidth = w - 120
  const words = title.split(/\s+/)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const next = current ? `${current} ${word}` : word
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current)
      current = word
    } else {
      current = next
    }
    if (lines.length === 2) break
  }
  if (current && lines.length < 2) lines.push(current)
  const lineHeight = 52
  const baseY = h - 80 - (lines.length - 1) * lineHeight
  lines.forEach((line, i) => {
    ctx.fillText(line, 60, baseY + i * lineHeight)
  })
  ctx.restore()
}

function buildConfetti(n: number): ConfettiParticle[] {
  const out: ConfettiParticle[] = []
  for (let i = 0; i < n; i++) {
    out.push({
      x: Math.random() * CARD_W,
      y: Math.random() * CARD_H,
      vx: (Math.random() - 0.5) * 1.4,
      vy: 1 + Math.random() * 2.2,
      size: 8 + Math.random() * 10,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.2,
      color:
        CONFETTI_COLORS[i % CONFETTI_COLORS.length] ?? CONFETTI_COLORS[0]!,
    })
  }
  return out
}

export default function ShareCardModal({
  linkId,
  emojiCode,
  shortUrl,
  destinationTitle,
  isOpen,
  onClose,
  cardPngUrl,
}: ShareCardModalProps) {
  const { showToast } = useToast()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [view, setView] = useState<'main' | 'animated'>('main')
  const [downloadingPng, setDownloadingPng] = useState(false)
  const [recording, setRecording] = useState(false)
  const rafRef = useRef<number | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const recordTimerRef = useRef<number | null>(null)

  const pngUrl = cardPngUrl ?? `/api/share/${linkId}/card.png`
  const supportsAnimation = isMediaRecorderSupported()
  const supportsNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const displayTitle =
    destinationTitle && destinationTitle.trim().length > 0
      ? destinationTitle
      : shortUrl

  useEffect(() => {
    if (!isOpen) {
      setView('main')
    }
  }, [isOpen])

  useEffect(() => {
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      if (recordTimerRef.current != null)
        window.clearTimeout(recordTimerRef.current)
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop()
        } catch {
          // ignore
        }
      }
    }
  }, [])

  const handleDownloadPng = useCallback(async () => {
    setDownloadingPng(true)
    try {
      const res = await fetch(pngUrl)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const blob = await res.blob()
      triggerDownload(blob, `${emojiCode}-emojink.png`)
      showToast('PNG downloaded!')
    } catch {
      showToast("Couldn't download PNG — try again")
    } finally {
      setDownloadingPng(false)
    }
  }, [pngUrl, emojiCode, showToast])

  const handleNativeShare = useCallback(async () => {
    if (!supportsNativeShare) return
    try {
      await navigator.share({
        title: `Emojink ${emojiCode}`,
        text: `${displayTitle} — ${shortUrl}`,
        url: shortUrl,
      })
    } catch {
      // user dismissed — no toast
    }
  }, [supportsNativeShare, emojiCode, displayTitle, shortUrl])

  const handleOpenAnimated = useCallback(() => {
    if (!supportsAnimation) {
      showToast('Animated export not supported — static PNG only')
      return
    }
    setView('animated')
  }, [supportsAnimation, showToast])

  useEffect(() => {
    if (!isOpen || view !== 'animated') return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const confetti = buildConfetti(80)
    let start = performance.now()
    let stopped = false

    const loop = (now: number) => {
      if (stopped) return
      drawFrame(ctx, emojiCode, displayTitle, confetti, now - start)
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)

    return () => {
      stopped = true
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [isOpen, view, emojiCode, displayTitle])

  const handleRecordAnimated = useCallback(async () => {
    if (!supportsAnimation) {
      showToast('Animated export not supported — static PNG only')
      return
    }
    const canvas = canvasRef.current
    if (!canvas) return
    const captureFn = (
      canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }
    ).captureStream
    if (typeof captureFn !== 'function') {
      showToast('Animated export not supported — static PNG only')
      return
    }
    const stream = captureFn.call(canvas, 30)
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
    } catch {
      showToast('Animated export not supported — static PNG only')
      return
    }
    recorderRef.current = recorder
    const chunks: Blob[] = []
    recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data && e.data.size > 0) chunks.push(e.data)
    }
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' })
      triggerDownload(blob, `${emojiCode}-emojink.webm`)
      setRecording(false)
      showToast('Animated card downloaded!')
    }
    setRecording(true)
    recorder.start()
    recordTimerRef.current = window.setTimeout(() => {
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          setRecording(false)
        }
      }
    }, RECORD_MS)
  }, [supportsAnimation, emojiCode, showToast])

  if (!isOpen) return null

  return (
    <div
      data-testid="share-card-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Share card"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(45, 43, 61, 0.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10000,
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff',
          borderRadius: 24,
          padding: 28,
          maxWidth: 720,
          width: '100%',
          maxHeight: '92vh',
          overflowY: 'auto',
          boxShadow: '0 24px 80px rgba(45, 43, 61, 0.35)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 16,
          }}
        >
          <h2 style={{ margin: 0, color: '#7c6eb0', fontSize: '1.4rem' }}>
            {view === 'animated' ? 'Animated share card' : 'Share this link'}
          </h2>
          <button
            type="button"
            data-testid="share-modal-close"
            aria-label="Close share card"
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              fontSize: 24,
              cursor: 'pointer',
              color: '#8b8698',
            }}
          >
            ✕
          </button>
        </div>

        {view === 'main' && (
          <>
            <div
              style={{
                borderRadius: 16,
                overflow: 'hidden',
                marginBottom: 20,
                background: '#fef7f0',
                aspectRatio: '1.91 / 1',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <img
                data-testid="share-card-preview"
                src={pngUrl}
                alt={`Share card for ${emojiCode}`}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  display: 'block',
                }}
              />
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <CopyButton
                url={shortUrl}
                label="Copy link"
                ariaLabel="Copy link from share modal"
              />
              <button
                type="button"
                data-testid="share-download-png"
                onClick={handleDownloadPng}
                disabled={downloadingPng}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  background: '#fff',
                  border: '2px solid #f0eae0',
                  borderRadius: 14,
                  padding: '14px 18px',
                  fontSize: 14,
                  fontWeight: 700,
                  color: '#2d2b3d',
                  cursor: downloadingPng ? 'wait' : 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ fontSize: 24 }} aria-hidden="true">
                  🖼️
                </span>
                <span>
                  {downloadingPng ? 'Downloading…' : 'Download PNG'}
                  <span
                    style={{
                      display: 'block',
                      fontSize: 11,
                      color: '#8b8698',
                      fontWeight: 400,
                      marginTop: 2,
                    }}
                  >
                    Static share card
                  </span>
                </span>
              </button>
              <button
                type="button"
                data-testid="share-open-animated"
                onClick={handleOpenAnimated}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  background: '#fff',
                  border: '2px solid #f0eae0',
                  borderRadius: 14,
                  padding: '14px 18px',
                  fontSize: 14,
                  fontWeight: 700,
                  color: '#2d2b3d',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ fontSize: 24 }} aria-hidden="true">
                  🎬
                </span>
                <span>
                  Download animated
                  <span
                    style={{
                      display: 'block',
                      fontSize: 11,
                      color: '#8b8698',
                      fontWeight: 400,
                      marginTop: 2,
                    }}
                  >
                    {supportsAnimation
                      ? 'webm with confetti'
                      : 'Unsupported in this browser'}
                  </span>
                </span>
              </button>
              {supportsNativeShare && (
                <button
                  type="button"
                  data-testid="share-native"
                  onClick={handleNativeShare}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    background: 'linear-gradient(135deg, #e85d75, #f4a259)',
                    border: 'none',
                    borderRadius: 14,
                    padding: '14px 18px',
                    fontSize: 14,
                    fontWeight: 700,
                    color: '#fff',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ fontSize: 24 }} aria-hidden="true">
                    🔗
                  </span>
                  <span>
                    Native share
                    <span
                      style={{
                        display: 'block',
                        fontSize: 11,
                        color: 'rgba(255,255,255,0.85)',
                        fontWeight: 400,
                        marginTop: 2,
                      }}
                    >
                      iOS/Android share sheet
                    </span>
                  </span>
                </button>
              )}
            </div>
          </>
        )}

        {view === 'animated' && (
          <>
            <p style={{ color: '#8b8698', marginTop: 0 }}>
              Preview the animation, then record a 3-second webm.
            </p>
            <div
              style={{
                borderRadius: 16,
                overflow: 'hidden',
                marginBottom: 20,
                background: '#2d2b3d',
              }}
            >
              <canvas
                ref={canvasRef}
                data-testid="share-canvas"
                width={CARD_W}
                height={CARD_H}
                style={{ width: '100%', height: 'auto', display: 'block' }}
              />
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                data-testid="share-record-webm"
                onClick={handleRecordAnimated}
                disabled={recording}
                style={{
                  flex: '1 1 200px',
                  padding: '14px 18px',
                  borderRadius: 14,
                  border: 'none',
                  background: 'linear-gradient(135deg, #e85d75, #f4a259)',
                  color: '#fff',
                  fontWeight: 800,
                  fontSize: 14,
                  cursor: recording ? 'wait' : 'pointer',
                }}
              >
                {recording ? 'Recording 3s…' : '🎬 Record & Download webm'}
              </button>
              <button
                type="button"
                data-testid="share-back-main"
                onClick={() => setView('main')}
                style={{
                  flex: '0 0 auto',
                  padding: '14px 18px',
                  borderRadius: 14,
                  border: '2px solid #f0eae0',
                  background: '#fff',
                  color: '#2d2b3d',
                  fontWeight: 700,
                  fontSize: 14,
                  cursor: 'pointer',
                }}
              >
                ← Back
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
