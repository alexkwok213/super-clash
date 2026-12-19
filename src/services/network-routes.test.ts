import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  resetNetworkRoutingOverrides as resetRoutingOverridesCmd,
  saveNetworkRulesBatch as saveRulesBatchCmd,
  setNetworkManagement,
} from './cmds'
import {
  applyOptimisticRules,
  changeNetworkManagement,
  createRuleBatcher,
  enqueueNetworkRuleChange,
  resetNetworkRoutingOverrides,
} from './network-routes'

vi.mock('./cmds', () => ({
  setNetworkManagement: vi.fn(),
  getNetworkRoutes: vi.fn(),
  listInstalledApplications: vi.fn(),
  saveNetworkRulesBatch: vi.fn(),
  setAppRegionOverride: vi.fn(),
  resetNetworkRoutingOverrides: vi.fn(),
}))
vi.mock('./query-client', () => ({ revalidateQueries: vi.fn() }))

const set = vi.mocked(setNetworkManagement)
const saveRulesBatchMock = vi.mocked(saveRulesBatchCmd)
const resetRoutingOverridesMock = vi.mocked(resetRoutingOverridesCmd)
const busy = {
  code: 'CONFIG_UPDATE_BUSY',
  detail: 'configuration update is already running',
}

afterEach(() => {
  set.mockReset()
  saveRulesBatchMock.mockReset()
  resetRoutingOverridesMock.mockReset()
  vi.useRealTimers()
})

it('retries the requested switch position when a configuration write is busy', async () => {
  vi.useFakeTimers()
  set.mockRejectedValueOnce(busy).mockResolvedValueOnce(null)
  const result = changeNetworkManagement(true, false)
  await vi.runAllTimersAsync()
  await expect(result).resolves.toMatchObject({ ok: true })
  expect(set.mock.calls).toEqual([
    [true, false],
    [true, false],
  ])
})

it('returns control after bounded contention and never retries a proxy conflict', async () => {
  vi.useFakeTimers()
  set.mockRejectedValue(busy)
  const rejected = expect(changeNetworkManagement(false)).rejects.toBe(busy)
  await vi.runAllTimersAsync()
  await rejected
  expect(set.mock.calls).toEqual([
    [false, null],
    [false, null],
    [false, null],
  ])

  const conflict = { code: 'networkRouteProxyConflict' }
  set.mockReset().mockRejectedValueOnce(conflict)
  await expect(changeNetworkManagement(true)).rejects.toBe(conflict)
  expect(set).toHaveBeenCalledTimes(1)
})

describe('createRuleBatcher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('coalesces rapid multi-app clicks into one batch call and keeps latest per selector', async () => {
    const flush = vi.fn().mockResolvedValue([])
    const batcher = createRuleBatcher(flush, 250)
    const p1 = batcher.enqueue({
      selector: { kind: 'application', value: '/Applications/A.app' },
      target: { kind: 'direct' },
      fallbacks: null,
    })
    const p2 = batcher.enqueue({
      selector: { kind: 'application', value: '/Applications/A.app' },
      target: { kind: 'subscription' },
      fallbacks: null,
    })
    const p3 = batcher.enqueue({
      selector: { kind: 'application', value: '/Applications/B.app' },
      target: { kind: 'direct' },
      fallbacks: null,
    })

    expect(batcher.getSnapshot().pendingKeys.size).toBe(2)
    expect(flush).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    await Promise.all([p1, p2, p3])

    expect(flush).toHaveBeenCalledTimes(1)
    expect(flush).toHaveBeenCalledWith([
      {
        selector: { kind: 'application', value: '/Applications/A.app' },
        target: { kind: 'subscription' },
        fallbacks: null,
      },
      {
        selector: { kind: 'application', value: '/Applications/B.app' },
        target: { kind: 'direct' },
        fallbacks: null,
      },
    ])
    expect(batcher.getSnapshot().pendingKeys.size).toBe(0)
  })

  it('rejects queued promises cleanly when batch save fails so optimistic state rolls back', async () => {
    const flush = vi.fn().mockRejectedValue(new Error('core busy'))
    const batcher = createRuleBatcher(flush, 250)
    const p = batcher.enqueue({
      selector: { kind: 'application', value: '/Applications/A.app' },
      target: { kind: 'direct' },
      fallbacks: null,
    })
    const rejected = expect(p).rejects.toThrow('core busy')
    expect(batcher.getSnapshot().pendingKeys.size).toBe(1)
    await vi.advanceTimersByTimeAsync(250)
    await rejected
    expect(batcher.getSnapshot().pendingKeys.size).toBe(0)
  })

  it('chains sequential in-flight flushes without concurrent flush collisions', async () => {
    let resolveFirst!: () => void
    const firstFlush = new Promise<void>((resolve) => {
      resolveFirst = resolve
    })
    const flush = vi
      .fn()
      .mockImplementationOnce(() => firstFlush)
      .mockResolvedValueOnce([])
    const batcher = createRuleBatcher(flush, 250)

    const p1 = batcher.enqueue({
      selector: { kind: 'application', value: '/Applications/A.app' },
      target: { kind: 'direct' },
      fallbacks: null,
    })
    await vi.advanceTimersByTimeAsync(250)
    expect(flush).toHaveBeenCalledTimes(1)

    const p2 = batcher.enqueue({
      selector: { kind: 'application', value: '/Applications/A.app' },
      target: { kind: 'subscription' },
      fallbacks: null,
    })
    const p3 = batcher.enqueue({
      selector: { kind: 'website', value: 'ChatGPT.com' },
      target: {
        kind: 'smart',
        value: { probe: 'chatgpt', region: 'us', allowFallback: true },
      },
      fallbacks: null,
    })
    await vi.advanceTimersByTimeAsync(250)
    // Must not issue a concurrent second flush while the first flush is in flight
    expect(flush).toHaveBeenCalledTimes(1)
    expect(batcher.getSnapshot().pendingKeys.size).toBe(2)

    resolveFirst()
    await Promise.all([p1, p2, p3])
    expect(flush).toHaveBeenCalledTimes(2)
    expect(flush).toHaveBeenLastCalledWith([
      {
        selector: { kind: 'application', value: '/Applications/A.app' },
        target: { kind: 'subscription' },
        fallbacks: null,
      },
      {
        selector: { kind: 'website', value: 'ChatGPT.com' },
        target: {
          kind: 'smart',
          value: { probe: 'chatgpt', region: 'us', allowFallback: true },
        },
        fallbacks: null,
      },
    ])
    expect(batcher.getSnapshot().pendingKeys.size).toBe(0)
  })

  it('overlays optimistic insert, update, and delete rules by canonical selector key', async () => {
    let resolveFlush!: () => void
    const flush = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveFlush = resolve
        }),
    )
    const batcher = createRuleBatcher(flush, 250)

    const baseRules = [
      {
        selector: {
          kind: 'application',
          value: '/Applications/A.app',
        } as const,
        target: { kind: 'direct' } as const,
      },
      {
        selector: { kind: 'website', value: 'example.com' } as const,
        target: { kind: 'subscription' } as const,
      },
    ]

    const p = batcher.enqueueBatch([
      {
        selector: {
          kind: 'application',
          value: '/Applications/A.app/Contents/MacOS/A',
        },
        target: { kind: 'subscription' },
        fallbacks: null,
      },
      {
        selector: { kind: 'website', value: 'EXAMPLE.com.' },
        target: null,
        fallbacks: null,
      },
      {
        selector: { kind: 'website', value: 'claude.ai' },
        target: { kind: 'direct' },
        fallbacks: null,
      },
    ])

    const effective = applyOptimisticRules(
      baseRules,
      batcher.getSnapshot().entries,
    )
    expect(effective).toEqual([
      {
        selector: {
          kind: 'application',
          value: '/Applications/A.app/Contents/MacOS/A',
        },
        target: { kind: 'subscription' },
      },
      {
        selector: { kind: 'website', value: 'claude.ai' },
        target: { kind: 'direct' },
      },
    ])

    await vi.advanceTimersByTimeAsync(250)
    resolveFlush()
    await p
  })

  it('cancelPending clears scheduled timers and optimistic state without invoking flush', async () => {
    const flush = vi.fn().mockResolvedValue([])
    const batcher = createRuleBatcher(flush, 250)
    const listener = vi.fn()
    const unsubscribe = batcher.subscribe(listener)

    const p1 = batcher.enqueue({
      selector: { kind: 'application', value: '/Applications/A.app' },
      target: { kind: 'direct' },
      fallbacks: null,
    })
    expect(batcher.getSnapshot().pendingKeys.size).toBe(1)

    batcher.cancelPending()
    await p1

    expect(batcher.getSnapshot().pendingKeys.size).toBe(0)
    expect(listener).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(flush).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('cancels pending ruleBatcher writes before resetNetworkRoutingOverrides runs', async () => {
    saveRulesBatchMock.mockResolvedValue([])
    resetRoutingOverridesMock.mockResolvedValue(null)

    const pendingWrite = enqueueNetworkRuleChange(
      { kind: 'application', value: '/Applications/A.app' },
      { kind: 'direct' },
    )
    const resetResult = await resetNetworkRoutingOverrides()
    await pendingWrite
    await vi.advanceTimersByTimeAsync(1000)

    expect(resetResult).toMatchObject({ ok: true })
    expect(resetRoutingOverridesMock).toHaveBeenCalledTimes(1)
    expect(saveRulesBatchMock).not.toHaveBeenCalled()
  })
})
