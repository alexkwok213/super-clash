import { beforeEach, expect, it, vi } from 'vitest'

import { enhanceProfiles, getProfiles, importProfile } from './cmds'
import {
  connectFirstSubscription,
  subscriptionImportError,
} from './first-connection'

vi.mock('./cmds', () => ({
  enhanceProfiles: vi.fn(),
  getProfiles: vi.fn(),
  importProfile: vi.fn(),
}))
vi.mock('./query-client', () => ({ revalidateQueries: vi.fn() }))
vi.mock('./notice-service', () => ({ showNotice: {} }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getProfiles).mockResolvedValue({ current: null, items: [] })
})

it('leaves the proxy off when the first profile fails validation and retries without reimporting', async () => {
  const connect = vi.fn(async () => {})
  const imported = vi.fn()
  const starting = vi.fn()
  vi.mocked(importProfile).mockImplementationOnce(async () => {
    vi.mocked(getProfiles).mockResolvedValue({ current: 'first', items: [] })
    return null
  })
  vi.mocked(enhanceProfiles)
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true)

  await expect(
    connectFirstSubscription(
      { url: 'https://example.com/sub' },
      imported,
      connect,
      starting,
    ),
  ).rejects.toThrow()
  expect(starting).toHaveBeenCalledBefore(vi.mocked(importProfile))
  expect(imported).toHaveBeenCalledExactlyOnceWith('first')
  expect(connect).not.toHaveBeenCalled()

  await connectFirstSubscription(
    { profile: 'first' },
    imported,
    connect,
    starting,
  )
  expect(connect).toHaveBeenCalledOnce()
  expect(importProfile).toHaveBeenCalledExactlyOnceWith(
    'https://example.com/sub',
  )
  expect(enhanceProfiles).toHaveBeenCalledBefore(connect)
})

it('does not activate a different subscription added before the first import begins', async () => {
  vi.mocked(getProfiles).mockResolvedValue({ current: 'existing', items: [] })
  const connect = vi.fn(async () => {})

  await expect(
    connectFirstSubscription(
      { url: 'https://example.com/sub' },
      vi.fn(),
      connect,
      vi.fn(),
    ),
  ).rejects.toThrow()
  expect(importProfile).not.toHaveBeenCalled()
  expect(connect).not.toHaveBeenCalled()
})

it('does not enable the proxy if the selected profile changes during validation', async () => {
  vi.mocked(getProfiles).mockResolvedValue({ current: 'first', items: [] })
  vi.mocked(enhanceProfiles).mockImplementationOnce(async () => {
    vi.mocked(getProfiles).mockResolvedValue({
      current: 'different',
      items: [],
    })
    return true
  })
  const connect = vi.fn(async () => {})

  await expect(
    connectFirstSubscription({ profile: 'first' }, vi.fn(), connect, vi.fn()),
  ).rejects.toThrow()
  expect(connect).not.toHaveBeenCalled()
})

it('never echoes a subscription URL from an import or validation failure', () => {
  const url = 'https://example.test/profile?token=private'
  for (const reason of [
    '403',
    'tls',
    'timeout',
    '订阅配置暂未生效',
    'unknown',
  ]) {
    expect(subscriptionImportError(`${reason} ${url}`)).not.toContain('private')
  }
  expect(subscriptionImportError('HTTP 403')).toContain('拒绝')
  expect(subscriptionImportError('订阅配置暂未生效')).toContain('重试')
})
