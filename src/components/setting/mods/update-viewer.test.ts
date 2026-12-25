import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

import { installUpdate, restartApp } from '@/services/cmds'

import { UpdateViewer } from './update-viewer'

const prompts = vi.hoisted(() => ({
  available: undefined as { version: string; notes?: string } | undefined,
  requested: undefined as { version: string; notes?: string } | undefined,
  dismissed: null as { version: string } | null,
  effects: [] as (() => void)[],
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useEffect: (effect: () => void) => {
    prompts.effects.push(effect)
  },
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
  prompts.effects = []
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

const flushEffects = async () => {
  for (const effect of prompts.effects) effect()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await Promise.resolve()
}

beforeEach(() => {
  vi.clearAllMocks()
  prompts.available = undefined
  prompts.requested = undefined
  prompts.dismissed = null
  prompts.effects = []
})

it('automatically downloads, installs, and restarts when a new release is detected', async () => {
  prompts.available = { version: '1.0.1' }
  vi.mocked(installUpdate).mockResolvedValue(true)

  const dialog = renderUpdate()
  expect(dialog.props.open).toBe(true)

  await flushEffects()

  expect(installUpdate).toHaveBeenCalledExactlyOnceWith(
    '1.0.1',
    expect.any(Function),
  )
  expect(restartApp).toHaveBeenCalledOnce()
})

it('waits for manual confirmation on breaking changes and still lets the user defer', async () => {
  const update = { version: '2.0.0', notes: 'Contains a break change' }
  prompts.available = update

  const dialog = renderUpdate()
  expect(dialog.props.open).toBe(true)
  await flushEffects()
  expect(installUpdate).not.toHaveBeenCalled()

  dialog.props.onCancel()
  expect(renderUpdate().props.open).toBe(false)
})
