import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  badgeEvents,
  badgeResponseInterceptor,
  extractNewlyEarned,
  extractUserId,
} from './badgeEvents'

describe('badgeEvents bus', () => {
  afterEach(() => {
    // belt-and-braces: clear any listeners left over by a failing test
    while (badgeEvents._listenerCount() > 0) {
      // each .on returns an unsubscribe; we didn't keep it — spin listeners
      // off by re-subscribing then immediately releasing.
      const off = badgeEvents.on(() => undefined)
      off()
    }
  })

  it('delivers emitted payloads to subscribers', () => {
    const spy = vi.fn()
    const off = badgeEvents.on(spy)

    badgeEvents.emit({ slugs: ['first-link'], userId: 'u1' })

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith({ slugs: ['first-link'], userId: 'u1' })
    off()
  })

  it('drops empty slug arrays silently', () => {
    const spy = vi.fn()
    const off = badgeEvents.on(spy)

    badgeEvents.emit({ slugs: [] })

    expect(spy).not.toHaveBeenCalled()
    off()
  })

  it('stops delivering after unsubscribe', () => {
    const spy = vi.fn()
    const off = badgeEvents.on(spy)
    off()

    badgeEvents.emit({ slugs: ['collector'] })

    expect(spy).not.toHaveBeenCalled()
  })

  it('isolates listeners: one throwing listener does not block the others', () => {
    const bad = vi.fn(() => {
      throw new Error('boom')
    })
    const good = vi.fn()
    const offBad = badgeEvents.on(bad)
    const offGood = badgeEvents.on(good)

    badgeEvents.emit({ slugs: ['first-link'] })

    expect(bad).toHaveBeenCalled()
    expect(good).toHaveBeenCalledWith({ slugs: ['first-link'] })
    offBad()
    offGood()
  })
})

describe('extractNewlyEarned', () => {
  it('reads the top-level newly_earned array', () => {
    expect(
      extractNewlyEarned({ newly_earned: ['first-link', 'collector'] }),
    ).toEqual(['first-link', 'collector'])
  })

  it('reads a nested data.newly_earned array', () => {
    expect(
      extractNewlyEarned({
        data: { user_id: 'u1', newly_earned: ['first-link'] },
        error: null,
      }),
    ).toEqual(['first-link'])
  })

  it('merges top-level and nested without duplicates', () => {
    expect(
      extractNewlyEarned({
        newly_earned: ['first-link'],
        data: { newly_earned: ['first-link', 'collector'] },
      }),
    ).toEqual(['first-link', 'collector'])
  })

  it('filters out non-string / empty values', () => {
    expect(
      extractNewlyEarned({
        newly_earned: ['', 42, null, 'valid'],
      }),
    ).toEqual(['valid'])
  })

  it('returns an empty array for malformed shapes', () => {
    expect(extractNewlyEarned(null)).toEqual([])
    expect(extractNewlyEarned('nope')).toEqual([])
    expect(extractNewlyEarned({})).toEqual([])
    expect(extractNewlyEarned({ newly_earned: 'not-an-array' })).toEqual([])
  })
})

describe('extractUserId', () => {
  it('reads user_id from nested data envelope', () => {
    expect(
      extractUserId({ data: { user_id: 'user-42' }, error: null }),
    ).toBe('user-42')
  })

  it('falls back to top-level user_id', () => {
    expect(extractUserId({ user_id: 'user-7' })).toBe('user-7')
  })

  it('returns undefined when missing', () => {
    expect(extractUserId({})).toBeUndefined()
    expect(extractUserId(null)).toBeUndefined()
  })
})

describe('badgeResponseInterceptor', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('passes the response through unchanged', () => {
    const response = { data: { data: { foo: 'bar' }, error: null } }
    const result = badgeResponseInterceptor(response)
    expect(result).toBe(response)
  })

  it('emits badgeEvents when newly_earned is present in the response body', () => {
    const emitSpy = vi.spyOn(badgeEvents, 'emit')
    const response = {
      data: {
        data: { user_id: 'user-42', profile: { id: 'p1' } },
        newly_earned: ['first-link'],
        error: null,
      },
    }

    badgeResponseInterceptor(response)

    expect(emitSpy).toHaveBeenCalledTimes(1)
    expect(emitSpy).toHaveBeenCalledWith({
      slugs: ['first-link'],
      userId: 'user-42',
    })
  })

  it('emits when newly_earned is nested under data', () => {
    const emitSpy = vi.spyOn(badgeEvents, 'emit')
    const response = {
      data: {
        data: {
          user_id: 'user-99',
          username: 'zoe',
          newly_earned: ['collector'],
        },
        error: null,
      },
    }

    badgeResponseInterceptor(response)

    expect(emitSpy).toHaveBeenCalledWith({
      slugs: ['collector'],
      userId: 'user-99',
    })
  })

  it('does not emit when response has no newly_earned', () => {
    const emitSpy = vi.spyOn(badgeEvents, 'emit')
    const response = {
      data: { data: { user_id: 'user-42' }, error: null },
    }

    badgeResponseInterceptor(response)

    expect(emitSpy).not.toHaveBeenCalled()
  })

  it('does not throw if the response body is unexpected garbage', () => {
    expect(() =>
      badgeResponseInterceptor({ data: undefined as unknown }),
    ).not.toThrow()
    expect(() =>
      badgeResponseInterceptor({ data: 'string body' }),
    ).not.toThrow()
  })
})
