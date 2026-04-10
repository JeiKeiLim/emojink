import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import BadgeUnlockToast, { type BadgeToastData } from './BadgeUnlockToast'

const sample: BadgeToastData = {
  id: 'toast-1',
  slug: 'first-link',
  name: 'First Link',
  icon_emoji: '🎉',
  description: 'You created your very first emoji link!',
}

function mockMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
}

describe('BadgeUnlockToast', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockMatchMedia(false)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('shows the badge icon, unlock label, name, and description', () => {
    const onDismiss = vi.fn()
    render(<BadgeUnlockToast badge={sample} onDismiss={onDismiss} />)

    const toast = screen.getByTestId(`badge-unlock-toast-${sample.slug}`)
    expect(toast).toHaveTextContent('🎉')
    expect(toast).toHaveTextContent(/badge unlocked/i)
    expect(screen.getByTestId('badge-unlock-name')).toHaveTextContent(
      'First Link',
    )
    expect(screen.getByTestId('badge-unlock-description')).toHaveTextContent(
      'You created your very first emoji link!',
    )
  })

  it('calls onDismiss with the badge id after the 4s duration elapses', () => {
    const onDismiss = vi.fn()
    render(
      <BadgeUnlockToast badge={sample} onDismiss={onDismiss} duration={4000} />,
    )

    expect(screen.getByTestId(`badge-unlock-toast-${sample.slug}`)).toBeInTheDocument()

    // Advance past the 4s duration, then past the 180ms fade-out.
    act(() => {
      vi.advanceTimersByTime(4000)
    })
    act(() => {
      vi.advanceTimersByTime(200)
    })

    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onDismiss).toHaveBeenCalledWith('toast-1')
    expect(
      screen.queryByTestId(`badge-unlock-toast-${sample.slug}`),
    ).not.toBeInTheDocument()
  })

  it('applies a bouncy animation when prefers-reduced-motion is off', () => {
    mockMatchMedia(false)
    const onDismiss = vi.fn()
    render(<BadgeUnlockToast badge={sample} onDismiss={onDismiss} />)

    const toast = screen.getByTestId(`badge-unlock-toast-${sample.slug}`)
    expect(toast).toHaveAttribute('data-reduced-motion', 'false')
    expect(toast.style.animation).toContain('badge-unlock-bounce')
  })

  it('skips the bounce animation when prefers-reduced-motion is on', () => {
    mockMatchMedia(true)
    const onDismiss = vi.fn()
    render(<BadgeUnlockToast badge={sample} onDismiss={onDismiss} />)

    const toast = screen.getByTestId(`badge-unlock-toast-${sample.slug}`)
    expect(toast).toHaveAttribute('data-reduced-motion', 'true')
    expect(toast.style.animation).toBe('none')
  })
})
