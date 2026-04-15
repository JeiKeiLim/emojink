import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CopyButton from './CopyButton'
import { ToastProvider } from '../contexts/ToastContext'
import { PUBLIC_HOST } from '../config'

function renderCopyButton(props: Partial<React.ComponentProps<typeof CopyButton>> = {}) {
  const url = props.url ?? `${PUBLIC_HOST}/🎉🔗✨`
  return render(
    <ToastProvider>
      <CopyButton url={url} {...props} />
    </ToastProvider>,
  )
}

describe('CopyButton', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('writes the provided url to the clipboard when clicked', async () => {
    const writeSpy = vi.spyOn(navigator.clipboard, 'writeText')
    const url = `${PUBLIC_HOST}/🐙🔥🌮`
    renderCopyButton({ url })

    const btn = screen.getByRole('button', { name: /copy/i })
    await userEvent.click(btn)

    expect(writeSpy).toHaveBeenCalledTimes(1)
    expect(writeSpy).toHaveBeenCalledWith(url)
  })

  it('shows success feedback (✓ + toast) after a successful copy', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    renderCopyButton({ url: `${PUBLIC_HOST}/abc` })

    const btn = screen.getByRole('button', { name: /copy/i })
    await userEvent.click(btn)

    await waitFor(() => {
      expect(btn).toHaveAttribute('data-copied', 'true')
    })
    expect(btn).toHaveTextContent('✓')
    expect(screen.getByTestId('toast')).toHaveTextContent(/copied/i)
  })

  it('invokes the onCopied callback after a successful copy', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    const onCopied = vi.fn()
    renderCopyButton({ url: `${PUBLIC_HOST}/xyz`, onCopied })

    await userEvent.click(screen.getByRole('button', { name: /copy/i }))

    await waitFor(() => expect(onCopied).toHaveBeenCalledTimes(1))
  })

  it('falls back to document.execCommand when navigator.clipboard is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    })
    const execCommand = vi.fn().mockReturnValue(true)
    Object.defineProperty(document, 'execCommand', {
      value: execCommand,
      configurable: true,
      writable: true,
    })
    const url = `${PUBLIC_HOST}/fallback`
    renderCopyButton({ url })

    await userEvent.click(screen.getByRole('button', { name: /copy/i }))

    await waitFor(() => expect(execCommand).toHaveBeenCalledWith('copy'))
  })
})
