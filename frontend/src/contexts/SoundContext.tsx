import { createContext, useContext, useState, useCallback, useRef, type ReactNode } from 'react'

interface SoundContextType {
  enabled: boolean
  toggle: () => void
  playPop: () => void
  playWhoosh: () => void
}

const SoundContext = createContext<SoundContextType | null>(null)

function getAudioContext(): AudioContext | null {
  try {
    return new (window.AudioContext || (window as any).webkitAudioContext)()
  } catch {
    return null
  }
}

function synthPop(ctx: AudioContext) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.connect(gain)
  gain.connect(ctx.destination)

  osc.type = 'sine'
  osc.frequency.setValueAtTime(600, ctx.currentTime)
  osc.frequency.exponentialRampToValueAtTime(1200, ctx.currentTime + 0.05)
  osc.frequency.exponentialRampToValueAtTime(200, ctx.currentTime + 0.15)

  gain.gain.setValueAtTime(0.3, ctx.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2)

  osc.start(ctx.currentTime)
  osc.stop(ctx.currentTime + 0.2)
}

function synthWhoosh(ctx: AudioContext) {
  const bufferSize = ctx.sampleRate * 0.3
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize)
  }

  const source = ctx.createBufferSource()
  source.buffer = buffer

  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(1000, ctx.currentTime)
  filter.frequency.exponentialRampToValueAtTime(4000, ctx.currentTime + 0.1)
  filter.frequency.exponentialRampToValueAtTime(500, ctx.currentTime + 0.3)
  filter.Q.value = 2

  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.2, ctx.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3)

  source.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)

  source.start(ctx.currentTime)
  source.stop(ctx.currentTime + 0.3)
}

export function SoundProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false)
  const ctxRef = useRef<AudioContext | null>(null)

  const getCtx = useCallback(() => {
    if (!ctxRef.current) {
      ctxRef.current = getAudioContext()
    }
    if (ctxRef.current?.state === 'suspended') {
      ctxRef.current.resume()
    }
    return ctxRef.current
  }, [])

  const toggle = useCallback(() => setEnabled((prev) => !prev), [])

  const playPop = useCallback(() => {
    if (!enabled) return
    const ctx = getCtx()
    if (ctx) synthPop(ctx)
  }, [enabled, getCtx])

  const playWhoosh = useCallback(() => {
    if (!enabled) return
    const ctx = getCtx()
    if (ctx) synthWhoosh(ctx)
  }, [enabled, getCtx])

  return (
    <SoundContext.Provider value={{ enabled, toggle, playPop, playWhoosh }}>
      {children}
    </SoundContext.Provider>
  )
}

export function useSound(): SoundContextType {
  const ctx = useContext(SoundContext)
  if (!ctx) throw new Error('useSound must be used within SoundProvider')
  return ctx
}
