import { afterEach, expect, it, vi } from 'vitest'

import { setNetworkManagement } from './cmds'
import { changeNetworkManagement } from './network-routes'

vi.mock('./cmds', () => ({
  setNetworkManagement: vi.fn(),
  getNetworkRoutes: vi.fn(),
  listInstalledApplications: vi.fn(),
}))
vi.mock('./query-client', () => ({ revalidateQueries: vi.fn() }))

const set = vi.mocked(setNetworkManagement)
const busy = {
  code: 'CONFIG_UPDATE_BUSY',
  detail: 'configuration update is already running',
}

afterEach(() => {
  set.mockReset()
  vi.useRealTimers()
})

it('retries the requested switch position when a configuration write is busy', async () => {
  vi.useFakeTimers()
  set.mockRejectedValueOnce(busy).mockResolvedValueOnce(null)
  const result = changeNetworkManagement(true)
  await vi.runAllTimersAsync()
  await expect(result).resolves.toMatchObject({ ok: true })
  expect(set.mock.calls).toEqual([[true], [true]])
})

it('returns control after bounded contention and never retries a proxy conflict', async () => {
  vi.useFakeTimers()
  set.mockRejectedValue(busy)
  const rejected = expect(changeNetworkManagement(false)).rejects.toBe(busy)
  await vi.runAllTimersAsync()
  await rejected
  expect(set.mock.calls).toEqual([[false], [false], [false]])

  const conflict = { code: 'networkRouteProxyConflict' }
  set.mockReset().mockRejectedValueOnce(conflict)
  await expect(changeNetworkManagement(true)).rejects.toBe(conflict)
  expect(set).toHaveBeenCalledTimes(1)
})
