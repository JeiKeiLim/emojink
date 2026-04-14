export interface BadgeEventPayload {
  slugs: string[]
  userId?: string
}

type Listener = (payload: BadgeEventPayload) => void

const listeners = new Set<Listener>()

export const badgeEvents = {
  on(fn: Listener): () => void {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
  emit(payload: BadgeEventPayload): void {
    if (!payload.slugs || payload.slugs.length === 0) return
    for (const fn of Array.from(listeners)) {
      try {
        fn(payload)
      } catch {
        /* never break the publisher */
      }
    }
  },
  _listenerCount(): number {
    return listeners.size
  },
  _resetForTests(): void {
    listeners.clear()
  },
}

function readNewlyEarnedArray(obj: Record<string, unknown>): string[] {
  const raw = obj.newly_earned
  if (!Array.isArray(raw)) return []
  return raw.filter((s): s is string => typeof s === 'string' && s.length > 0)
}

export function extractNewlyEarned(body: unknown): string[] {
  if (!body || typeof body !== 'object') return []
  const obj = body as Record<string, unknown>
  const top = readNewlyEarnedArray(obj)
  let nested: string[] = []
  const inner = obj.data
  if (inner && typeof inner === 'object') {
    nested = readNewlyEarnedArray(inner as Record<string, unknown>)
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const slug of [...top, ...nested]) {
    if (!seen.has(slug)) {
      seen.add(slug)
      out.push(slug)
    }
  }
  return out
}

export function extractUserId(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined
  const obj = body as Record<string, unknown>
  const inner =
    obj.data && typeof obj.data === 'object'
      ? (obj.data as Record<string, unknown>)
      : obj
  const uid = inner.user_id
  return typeof uid === 'string' && uid.length > 0 ? uid : undefined
}

export interface AxiosLikeResponse {
  data: unknown
}

export function badgeResponseInterceptor<T extends AxiosLikeResponse>(
  response: T,
): T {
  try {
    const slugs = extractNewlyEarned(response.data)
    if (slugs.length > 0) {
      const userId = extractUserId(response.data)
      badgeEvents.emit({ slugs, userId })
    }
  } catch {
    /* never break the response pipeline */
  }
  return response
}
