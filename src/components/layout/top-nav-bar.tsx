import {
  DarkModeRounded,
  LightModeRounded,
  SearchRounded,
  SettingsOutlined,
} from '@mui/icons-material'
import { Tooltip } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { useSlidingLens } from '@/hooks/use-sliding-lens'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { useWindowDecorations } from '@/hooks/use-window'
import { navigationItems } from '@/pages/_navigation-meta'
import {
  useAppRefreshers,
  useClashConfigData,
} from '@/providers/app-data-context'
import { showNotice } from '@/services/notice-service'
import { useThemeMode } from '@/services/states'
import getSystem from '@/utils/get-system'

import { openCommandPalette } from './command-palette-events'
import { WindowControls } from './window-controller'

import './top-nav-bar.scss'

const OS = getSystem()

const ROUTING_PATHS = new Set<string>([
  navigationItems.applications.path,
  navigationItems.websites.path,
  navigationItems.proxies.path,
])

const PULSE_PATHS = new Set<string>([
  navigationItems.dashboard.path,
  navigationItems.connections.path,
  navigationItems.rules.path,
  navigationItems.logs.path,
])

function resolveWorkspace(
  pathname: string,
): 'overview' | 'routing' | 'pulse' | 'settings' {
  if (pathname === navigationItems.settings.path) return 'settings'
  if (ROUTING_PATHS.has(pathname)) return 'routing'
  if (PULSE_PATHS.has(pathname)) return 'pulse'
  return 'overview'
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return Boolean(target.closest('.monaco-editor'))
}

export const TopNavBar = () => {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const themeMode = useThemeMode()
  const { patchVerge } = useVerge()
  const { decorated } = useWindowDecorations()
  const { clashConfig } = useClashConfigData()
  const { refreshClashConfig } = useAppRefreshers()
  const { indicator: systemProxyEnabled, toggleSystemProxy } =
    useSystemProxyState()
  const { runState, isLoading: sysLoading } = useSystemState()

  const [pending, setPending] = useState(false)
  const lastRoutingRef = useRef<string>(navigationItems.applications.path)
  const lastPulseRef = useRef<string>(navigationItems.dashboard.path)
  const lastWorkspaceRef = useRef<string>(navigationItems.home.path)

  const workspace = resolveWorkspace(pathname)
  const { containerRef: segmentRef, lensRef: segmentLensRef } = useSlidingLens(
    workspace === 'settings' ? null : workspace,
  )
  const stopped = !sysLoading && runState.mode === 'NotRunning'
  const tunEnabled = stopped ? false : Boolean(clashConfig?.tun?.enable)
  const isConnected = Boolean(systemProxyEnabled || tunEnabled)

  useEffect(() => {
    if (ROUTING_PATHS.has(pathname)) {
      lastRoutingRef.current = pathname
    } else if (PULSE_PATHS.has(pathname)) {
      lastPulseRef.current = pathname
    }
    if (pathname !== navigationItems.settings.path) {
      lastWorkspaceRef.current = pathname
    }
  }, [pathname])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod =
        OS === 'macos'
          ? event.metaKey && !event.ctrlKey
          : event.ctrlKey && !event.metaKey
      if (
        mod &&
        !event.altKey &&
        !event.shiftKey &&
        !isEditableTarget(event.target)
      ) {
        if (event.key === '1') {
          event.preventDefault()
          void navigate(navigationItems.home.path)
          return
        }
        if (event.key === '2') {
          event.preventDefault()
          void navigate(lastRoutingRef.current)
          return
        }
        if (event.key === '3') {
          event.preventDefault()
          void navigate(lastPulseRef.current)
          return
        }
        if (event.key === ',') {
          event.preventDefault()
          void navigate(navigationItems.settings.path)
          return
        }
      }

      if (
        event.key === 'Escape' &&
        pathname === navigationItems.settings.path &&
        !isEditableTarget(event.target) &&
        !document.querySelector('.MuiDialog-root, .MuiModal-root')
      ) {
        event.preventDefault()
        void navigate(lastWorkspaceRef.current)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, pathname])

  const toggleConnection = useLockFn(async () => {
    if (pending) return
    setPending(true)
    try {
      if (isConnected) {
        if (systemProxyEnabled) {
          await toggleSystemProxy(false)
        }
        if (tunEnabled) {
          await patchVerge({ enable_tun_mode: false })
          await refreshClashConfig().catch(() => {})
        }
      } else {
        if (stopped) {
          showNotice.error('settings.feedback.errors.sysproxy.coreNotReady')
          return
        }
        await toggleSystemProxy(true)
      }
    } catch (error) {
      showNotice.error(error)
    } finally {
      setPending(false)
    }
  })

  const toggleTheme = useLockFn(async () => {
    await patchVerge({
      theme_mode: themeMode === 'dark' ? 'light' : 'dark',
    }).catch(showNotice.error)
  })

  const openWorkspace = (target: 'overview' | 'routing' | 'pulse') => {
    if (target === 'overview') {
      void navigate(navigationItems.home.path)
      return
    }
    if (target === 'routing') {
      void navigate(lastRoutingRef.current)
      return
    }
    void navigate(lastPulseRef.current)
  }

  const toggleSettings = () => {
    if (workspace === 'settings') {
      void navigate(lastWorkspaceRef.current)
    } else {
      void navigate(navigationItems.settings.path)
    }
  }

  const shortcutMod = OS === 'macos' ? '⌘' : 'Ctrl+'

  return (
    <header
      className={`top-nav-bar${OS === 'macos' ? ' is-macos' : ''}`}
      data-tauri-drag-region="true"
    >
      <div className="top-nav-bar__left" data-tauri-drag-region="true">
        <Tooltip
          title={
            pending
              ? '正在更新连接状态'
              : isConnected
                ? '点击断开代理保护'
                : '点击一键开启代理保护'
          }
        >
          <button
            type="button"
            className="top-nav-status"
            data-connected={isConnected}
            data-pending={pending}
            data-tauri-drag-region="false"
            disabled={pending}
            aria-pressed={isConnected}
            onClick={() => void toggleConnection()}
          >
            <span className="top-nav-status__dot" aria-hidden="true" />
            <span className="top-nav-status__label">
              {pending ? '切换中…' : isConnected ? '已保护' : '未连接'}
            </span>
          </button>
        </Tooltip>
      </div>

      <div className="top-nav-bar__center" data-tauri-drag-region="true">
        <div
          ref={segmentRef}
          className="top-nav-segments"
          role="tablist"
          aria-label="主工作区"
          data-tauri-drag-region="false"
        >
          <span
            ref={segmentLensRef}
            className="top-nav-segments__lens"
            aria-hidden="true"
          />
          <button
            type="button"
            role="tab"
            data-lens-key="overview"
            aria-selected={workspace === 'overview'}
            className={workspace === 'overview' ? 'is-active' : undefined}
            title={`总览 (${shortcutMod}1)`}
            onClick={() => openWorkspace('overview')}
          >
            总览
          </button>
          <button
            type="button"
            role="tab"
            data-lens-key="routing"
            aria-selected={workspace === 'routing'}
            className={workspace === 'routing' ? 'is-active' : undefined}
            title={`分流 (${shortcutMod}2)`}
            onClick={() => openWorkspace('routing')}
          >
            分流
          </button>
          <button
            type="button"
            role="tab"
            data-lens-key="pulse"
            aria-selected={workspace === 'pulse'}
            className={workspace === 'pulse' ? 'is-active' : undefined}
            title={`洞察 (${shortcutMod}3)`}
            onClick={() => openWorkspace('pulse')}
          >
            洞察
          </button>
        </div>
      </div>

      <div className="top-nav-bar__right" data-tauri-drag-region="true">
        <div className="top-nav-utilities" data-tauri-drag-region="false">
          <Tooltip
            title={themeMode === 'dark' ? '切换浅色外观' : '切换暗夜外观'}
          >
            <button
              type="button"
              className="top-nav-icon-btn"
              aria-label="切换外观"
              onClick={() => void toggleTheme()}
            >
              {themeMode === 'dark' ? (
                <LightModeRounded />
              ) : (
                <DarkModeRounded />
              )}
            </button>
          </Tooltip>

          <Tooltip title={`命令面板 (${shortcutMod}K)`}>
            <button
              type="button"
              className="top-nav-icon-btn"
              aria-label="打开命令面板"
              onClick={openCommandPalette}
            >
              <SearchRounded />
            </button>
          </Tooltip>

          <Tooltip title={`设置 (${shortcutMod},)`}>
            <button
              type="button"
              className={`top-nav-icon-btn${workspace === 'settings' ? ' is-active' : ''}`}
              aria-label="设置"
              aria-pressed={workspace === 'settings'}
              onClick={toggleSettings}
            >
              <SettingsOutlined />
            </button>
          </Tooltip>
        </div>

        {decorated === false && (
          <div data-tauri-drag-region="false" style={{ marginLeft: 4 }}>
            <WindowControls />
          </div>
        )}
      </div>
    </header>
  )
}
