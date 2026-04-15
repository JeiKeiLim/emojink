import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ShareCardModal from './ShareCardModal'
import { ToastProvider } from '../contexts/ToastContext'
import { PUBLIC_HOST } from '../config'

function renderModal(
  overrides: Partial<React.ComponentProps<typeof ShareCardModal>> = {},
) {
  const onClose = overrides.onClose ?? vi.fn()
  const props: React.ComponentProps<typeof ShareCardModal> = {
    linkId: '00000000-0000-4000-8000-000000000001',
    emojiCode: '🐙🎨',
    shortUrl: `${PUBLIC_HOST}/🐙🎨`,
    destinationTitle: 'Octopus Neural Networks',
    isOpen: true,
    onClose,
    ...overrides,
  }
  const utils = render(
    <ToastProvider>
      <ShareCardModal {...props} />
    </ToastProvider>,
  )
  return { ...utils, onClose }
}

describe('ShareCardModal', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    // restore MediaRecorder guard
    delete (globalThis as { MediaRecorder?: unknown }).MediaRecorder
  })

  it('does not render the dialog when isOpen is false', () => {
    renderModal({ isOpen: false })
    expect(screen.queryByTestId('share-card-modal')).not.toBeInTheDocument()
  })

  it('opens with a preview image pointing at the share card endpoint', () => {
    renderModal()
    expect(screen.getByTestId('share-card-modal')).toBeInTheDocument()
    const img = screen.getByTestId('share-card-preview') as HTMLImageElement
    expect(img.src).toContain(
      '/api/share/00000000-0000-4000-8000-000000000001/card.png',
    )
    expect(screen.getByTestId('share-download-png')).toBeInTheDocument()
  })

  it('downloads the PNG via fetch + anchor click when Download PNG is pressed', async () => {
    const blob = new Blob(['pngdata'], { type: 'image/png' })
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(blob),
    })
    ;(globalThis as unknown as { fetch: typeof fetch }).fetch =
      fetchMock as unknown as typeof fetch
    const createObjectURL = vi.fn().mockReturnValue('blob:fake-url')
    const revokeObjectURL = vi.fn()
    ;(globalThis.URL as unknown as {
      createObjectURL: (b: Blob) => string
      revokeObjectURL: (s: string) => void
    }).createObjectURL = createObjectURL
    ;(globalThis.URL as unknown as {
      createObjectURL: (b: Blob) => string
      revokeObjectURL: (s: string) => void
    }).revokeObjectURL = revokeObjectURL

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click')

    renderModal()
    await userEvent.click(screen.getByTestId('share-download-png'))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/share/00000000-0000-4000-8000-000000000001/card.png',
      )
    })
    await waitFor(() => expect(clickSpy).toHaveBeenCalled())
    expect(createObjectURL).toHaveBeenCalledWith(blob)

    // Verify the anchor used the expected filename.
    const anchor = clickSpy.mock.instances[0] as unknown as HTMLAnchorElement
    expect(anchor.download).toBe('🐙🎨-emojink.png')
    expect(anchor.href).toContain('blob:fake-url')
  })

  it('shows a fallback toast when MediaRecorder is undefined and the animated button is clicked', async () => {
    // MediaRecorder absent (it is by default in jsdom, but make intent explicit)
    delete (globalThis as { MediaRecorder?: unknown }).MediaRecorder

    renderModal()
    await userEvent.click(screen.getByTestId('share-open-animated'))

    await waitFor(() => {
      expect(screen.getByTestId('toast')).toHaveTextContent(
        /animated export not supported/i,
      )
    })
    // It must NOT switch into the animated view — canvas should not mount.
    expect(screen.queryByTestId('share-canvas')).not.toBeInTheDocument()
    // The static PNG download action is still reachable.
    expect(screen.getByTestId('share-download-png')).toBeInTheDocument()
  })

  it('invokes onClose when the close button is clicked', async () => {
    const onClose = vi.fn()
    renderModal({ onClose })
    await userEvent.click(screen.getByTestId('share-modal-close'))
    expect(onClose).toHaveBeenCalled()
  })

  it('renders Native share button only when navigator.share is available', () => {
    const originalShare = (navigator as Navigator & { share?: unknown }).share
    Object.defineProperty(navigator, 'share', {
      value: vi.fn().mockResolvedValue(undefined),
      configurable: true,
    })
    const { unmount } = renderModal()
    expect(screen.getByTestId('share-native')).toBeInTheDocument()
    unmount()

    // now without share available
    Object.defineProperty(navigator, 'share', {
      value: undefined,
      configurable: true,
    })
    renderModal()
    expect(screen.queryByTestId('share-native')).not.toBeInTheDocument()

    if (originalShare !== undefined) {
      Object.defineProperty(navigator, 'share', {
        value: originalShare,
        configurable: true,
      })
    }
  })
})

// silence act warning from any lingering state flushes
void act
