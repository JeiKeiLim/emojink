import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import UsernameClaimModal, {
  USERNAME_CLAIM_SKIP_KEY,
} from './UsernameClaimModal'
import { ToastProvider } from '../contexts/ToastContext'
import { api } from '../contexts/AuthContext'

function renderModal(props?: {
  onClaimed?: ReturnType<typeof vi.fn>
  onDismiss?: ReturnType<typeof vi.fn>
}) {
  const onClaimed = props?.onClaimed ?? vi.fn()
  const onDismiss = props?.onDismiss ?? vi.fn()
  const utils = render(
    <ToastProvider>
      <UsernameClaimModal onClaimed={onClaimed} onDismiss={onDismiss} />
    </ToastProvider>,
  )
  return { ...utils, onClaimed, onDismiss }
}

describe('UsernameClaimModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    sessionStorage.clear()
  })

  it('claims a username successfully and calls onClaimed', async () => {
    const user = userEvent.setup()
    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: {
        data: {
          user_id: 'u1',
          username: 'pizzafan',
          avatar_emoji: '🍕',
        },
        error: null,
      },
    } as never)

    const { onClaimed } = renderModal()

    expect(screen.getByTestId('username-claim-modal')).toBeInTheDocument()

    await user.type(screen.getByTestId('claim-username-input'), 'pizzafan')
    await user.click(screen.getByTestId('claim-submit-button'))

    await waitFor(() => expect(postSpy).toHaveBeenCalled())
    const firstCall = postSpy.mock.calls[0]!
    expect(firstCall[0]).toBe('/profiles/me/username')
    expect((firstCall[1] as { username: string }).username).toBe('pizzafan')

    await waitFor(() =>
      expect(onClaimed).toHaveBeenCalledWith(
        expect.objectContaining({ username: 'pizzafan' }),
      ),
    )

    // Toast confirmation
    expect(screen.getByTestId('toast')).toHaveTextContent(/@pizzafan/)
  })

  it('surfaces a conflict error without dismissing', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: {
        data: null,
        error: { code: 'conflict', message: "taken" },
      },
    } as never)

    const { onClaimed } = renderModal()

    await user.type(screen.getByTestId('claim-username-input'), 'pizzafan')
    await user.click(screen.getByTestId('claim-submit-button'))

    await waitFor(() =>
      expect(screen.getByTestId('claim-error')).toHaveTextContent(/taken/i),
    )
    expect(onClaimed).not.toHaveBeenCalled()
    // Modal is still visible
    expect(screen.getByTestId('username-claim-modal')).toBeInTheDocument()
  })

  it('dismisses via "maybe later" and sets the sessionStorage skip flag', async () => {
    const user = userEvent.setup()
    const { onDismiss } = renderModal()

    await user.click(screen.getByTestId('claim-dismiss-button'))

    expect(onDismiss).toHaveBeenCalled()
    expect(sessionStorage.getItem(USERNAME_CLAIM_SKIP_KEY)).toBe('1')
  })
})
