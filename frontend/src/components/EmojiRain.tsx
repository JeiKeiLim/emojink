import { useEffect, useRef } from 'react'

const EMOJIS = ['🔗', '✨', '🎉', '🦄', '🌈', '💫', '🎨', '🍭', '🎪', '🪄']
const DROP_COUNT = 20

interface Drop {
  x: number
  y: number
  speed: number
  emoji: string
  opacity: number
  size: number
}

export default function EmojiRain() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prefersReduced) return

    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let w = (canvas.width = window.innerWidth)
    let h = (canvas.height = window.innerHeight)

    const drops: Drop[] = Array.from({ length: DROP_COUNT }, () => makeDrop(w, h, true))

    function makeDrop(width: number, height: number, randomY = false): Drop {
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -30,
        speed: 0.3 + Math.random() * 0.7,
        emoji: EMOJIS[Math.floor(Math.random() * EMOJIS.length)]!,
        opacity: 0.05 + Math.random() * 0.1,
        size: 16 + Math.random() * 12,
      }
    }

    let animId: number

    function animate() {
      ctx!.clearRect(0, 0, w, h)

      for (let i = 0; i < drops.length; i++) {
        const d = drops[i]!
        d.y += d.speed

        if (d.y > h + 30) {
          drops[i] = makeDrop(w, h)
          continue
        }

        ctx!.globalAlpha = d.opacity
        ctx!.font = `${d.size}px serif`
        ctx!.fillText(d.emoji, d.x, d.y)
      }

      animId = requestAnimationFrame(animate)
    }

    animId = requestAnimationFrame(animate)

    function onResize() {
      w = canvas!.width = window.innerWidth
      h = canvas!.height = window.innerHeight
    }
    window.addEventListener('resize', onResize)

    return () => {
      cancelAnimationFrame(animId)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        pointerEvents: 'none',
        zIndex: 0,
      }}
    />
  )
}
