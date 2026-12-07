import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

import { installUpdate, restartApp } from '@/services/cmds'

import { UpdateViewer } from './update-viewer'

const prompts = vi.hoisted(() => ({
  available: undefined as { version: string } | undefined,
  requested: undefined as { version: string } | undefined,
  dismissed: null as { version: string } | null,
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useMemo: (factory: () => unknown) => factory(),
  useRef: (initial: unknown) => ({ current: initial }),
  useState: vi.fn(),
}))
vi.mock('ahooks', () => ({ useLockFn: (callback: unknown) => callback }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@mui/material', () => ({
  alpha: vi.fn(),
  Box: 'div',
  Button: 'button',
  LinearProgress: 'progress',
}))
vi.mock('@/components/base', () => ({ BaseDialog: 'dialog' }))
vi.mock('@/hooks/use-update', () => ({
  useUpdatePrompt: () => ({
    availableUpdate: prompts.available,
    requestedUpdate: prompts.requested,
  }),
  clearUpdateRequest: () => {
    prompts.requested = undefined
  },
}))
vi.mock('@/services/cmds', () => ({
  cancelUpdateDownload: vi.fn(),
  installUpdate: vi.fn(),
  restartApp: vi.fn(),
}))
vi.mock('@/services/notice-service', () => ({ showNotice: { error: vi.fn() } }))
vi.mock('@/services/states', () => ({
  useUpdateState: () => false,
  useSetUpdateState: () => vi.fn(),
}))
vi.mock('@/utils/open-external-url', () => ({ openExternalUrl: vi.fn() }))

const renderUpdate = () => {
  vi.mocked(useState)
    .mockReturnValueOnce([
      prompts.dismissed,
      (value: unknown) => {
        prompts.dismissed = value as typeof prompts.dismissed
      },
    ])
    .mockReturnValueOnce([null, vi.fn()])
    .mockReturnValueOnce([0, vi.fn()])
    .mockReturnValueOnce([0, vi.fn()])
  return UpdateViewer()
}

beforeEach(() => {
  vi.clearAllMocks()
  prompts.available = undefined
  prompts.requested = undefined
  prompts.dismissed = null
})

it('prompts for a new release, lets the user defer, then installs only after confirmation', async () => {
  const update = { version: '1.0.1' }
  prompts.available = update
  const dialog = renderUpdate()
  expect(dialog.props.open).toBe(true)
  expect(installUpdate).not.toHaveBeenCalled()

  dialog.props.onCancel()
  expect(renderUpdate().props.open).toBe(false)
  expect(renderUpdate().props.open).toBe(false)
  expect(installUpdate).not.toHaveBeenCalled()

  prompts.available = undefined
  prompts.requested = update
  vi.mocked(installUpdate).mockResolvedValue(true)
  await renderUpdate().props.onOk()

  expect(installUpdate).toHaveBeenCalledExactlyOnceWith(
    '1.0.1',
    expect.any(Function),
  )
  expect(restartApp).toHaveBeenCalledOnce()
})
