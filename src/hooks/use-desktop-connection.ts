import { useLockFn } from 'ahooks'
import { useLocalStorage } from 'foxact/use-local-storage'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useAppRefreshers,
  useClashConfigData,
} from '@/providers/app-data-context'
import { getProfiles, getVergeConfig } from '@/services/cmds'
import {
  firstConnectionProfileKey,
  firstImportPending,
  validateFirstProfile,
} from '@/services/first-connection'
import { mutate } from '@/services/mutate'
import { requestService } from '@/services/service-request'
import getSystem from '@/utils/get-system'

import { useSystemProxyState } from './use-system-proxy-state'
import { useSystemState } from './use-system-state'

type AccessMode = 'system' | 'tun'

const isMacOS = getSystem() === 'macos'
// The legacy key also recorded the last active mode on disconnect.
const accessModeKey = isMacOS
  ? 'desktop-access-preference'
  : 'desktop-access-mode'
const connectionIntent = {
  id: 'desktop-connection',
  errorNotice: false,
} as const

export function useDesktopConnection() {
  const { t } = useTranslation()
  const { clashConfig, isClashConfigError } = useClashConfigData()
  const { refreshClashConfig } = useAppRefreshers()
  const {
    indicator: systemProxy,
    readError: systemProxyError,
    invalidateProxyState,
    toggleSystemProxy,
  } = useSystemProxyState()
  const { runState, isLoading, mutateSystemState } = useSystemState()
  const [preferredMode, setPreferredMode] = useLocalStorage<AccessMode>(
    accessModeKey,
    isMacOS ? 'tun' : 'system',
  )
  const [pendingProfile, setPendingProfile] = useLocalStorage(
    firstConnectionProfileKey,
    '',
    {
      serializer: (value) => value,
      deserializer: (value) => value,
    },
  )
  const [pending, setPending] = useState(false)

  const running = runState.mode !== 'NotRunning'
  const tun = running && clashConfig?.tun?.enable === true
  const connected = Boolean(systemProxy || tun)
  const mode = tun ? 'tun' : systemProxy ? 'system' : preferredMode
  const starting =
    isLoading || (!connected && (runState.startingUp || runState.opInFlight))
  const readError = systemProxyError || (running && isClashConfigError)
  const status = pending
    ? t('home.page.management.updating')
    : starting
      ? '正在启动…'
      : tun && systemProxy
        ? '系统代理与 TUN 已开启'
        : tun
          ? 'TUN 已开启'
          : systemProxy
            ? running
              ? '系统代理已开启'
              : '系统代理已开启，内核未就绪'
            : readError
              ? '无法读取连接状态'
              : !running
                ? '内核未运行'
                : `未连接 · 下次用${preferredMode === 'tun' ? ' TUN' : '系统代理'}`

  const setConnection = useLockFn(
    async (target: AccessMode | null, validatedProfile?: string) => {
      setPending(true)
      try {
        await mutate(async () => {
          if (target === null) {
            const previous = isMacOS ? null : await getVergeConfig()
            await toggleSystemProxy(false, false)
            if (previous?.enable_tun_mode) setPreferredMode('tun')
            else if (previous?.enable_system_proxy) setPreferredMode('system')
            return
          }

          const profile = (await getProfiles()).current
          if (!profile) throw new Error('请先在总览导入订阅。')
          if (validatedProfile && validatedProfile !== profile) {
            throw new Error('当前订阅已变更，请确认后连接。')
          }
          const firstProfile = window.localStorage.getItem(
            firstConnectionProfileKey,
          )
          if (firstProfile === firstImportPending && !validatedProfile) {
            throw new Error('请在总览完成首个订阅的连接。')
          }
          if (firstProfile === profile && validatedProfile !== profile) {
            await validateFirstProfile(profile)
          }

          const firstConnection =
            firstProfile === profile || firstProfile === firstImportPending
          const applyMode = async () => {
            await toggleSystemProxy(target === 'system', target === 'tun')
            if (!isMacOS) setPreferredMode(target)
            if (
              firstConnection &&
              window.localStorage.getItem(firstConnectionProfileKey) ===
                firstProfile
            ) {
              setPendingProfile('')
            }
          }
          const state = await mutateSystemState()
          if (target === 'tun' && !state.tunCapable) {
            requestService({
              reason: 'tunNeedsService',
              connectAfterRestart: async () => {
                await mutate(async () => {
                  if (firstConnection) await validateFirstProfile(profile)
                  else if ((await getProfiles()).current !== profile) {
                    throw new Error('当前订阅已变更，请确认后连接。')
                  }
                  await applyMode()
                }, connectionIntent)
              },
            })
            return
          }
          if (target === 'system' && state.mode === 'NotRunning') {
            throw new Error(t('settings.feedback.errors.sysproxy.coreNotReady'))
          }
          await applyMode()
        }, connectionIntent)
      } finally {
        setPending(false)
      }
    },
  )

  return {
    running,
    connected,
    systemProxy,
    tun,
    mode,
    status,
    pending,
    starting,
    readError,
    setConnection,
    pendingProfile,
    setPendingProfile,
    selectMode: async (target: AccessMode) => {
      if (isMacOS || !connected) setPreferredMode(target)
      if (connected) await setConnection(target)
    },
    refresh: async () => {
      await Promise.all([
        invalidateProxyState(),
        refreshClashConfig(),
        mutateSystemState(),
      ])
    },
  }
}
