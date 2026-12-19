import {
  DarkModeRounded,
  LightModeRounded,
  SearchRounded,
  SettingsOutlined,
} from '@mui/icons-material'
import { Tooltip } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { useSlidingLens } from '@/hooks/use-sliding-lens'
import { useVerge } from '@/hooks/use-verge'
import { useWindowDecorations } from '@/hooks/use-window'
import { navigationItems } from '@/pages/_navigation-meta'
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
])

const LINE_PATHS = new Set<string>([
  navigationItems.dashboard.path,
  navigationItems.proxies.path,
])

const PULSE_PATHS = new Set<string>([
  navigationItems.connections.path,
  navigationItems.rules.path,
  navigationItems.logs.path,
])

function resolveWorkspace(
  pathname: string,
): 'overview' | 'routing' | 'lines' | 'pulse' | 'settings' {
  if (pathname === navigationItems.settings.path) return 'settings'
  if (ROUTING_PATHS.has(pathname)) return 'routing'
  if (LINE_PATHS.has(pathname)) return 'lines'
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
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const themeMode = useThemeMode()
  const { patchVerge } = useVerge()
  const { decorated } = useWindowDecorations()
  const lastRoutingRef = useRef<string>(navigationItems.applications.path)
  const lastWorkspaceRef = useRef<string>(navigationItems.home.path)

  const workspace = resolveWorkspace(pathname)
  const { containerRef: segmentRef, lensRef: segmentLensRef } = useSlidingLens(
    workspace === 'settings' ? null : workspace,
  )

  useEffect(() => {
    if (ROUTING_PATHS.has(pathname)) {
      lastRoutingRef.current = pathname
    }
    if (pathname !== navigationItems.settings.path) {
      lastWorkspaceRef.current = pathname + search
    }
  }, [pathname, search])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        document.querySelector('.MuiModal-root:not([aria-hidden="true"])')
      )
        return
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
          void navigate(navigationItems.dashboard.path)
          return
        }
        if (event.key === '4') {
          event.preventDefault()
          void navigate(navigationItems.connections.path)
          return
        }
        if (event.key === ',' && pathname !== navigationItems.settings.path) {
          event.preventDefault()
          void navigate(navigationItems.settings.path)
          return
        }
      }

      if (
        event.key === 'Escape' &&
        pathname === navigationItems.settings.path &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault()
        void navigate(lastWorkspaceRef.current)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, pathname])

  const toggleTheme = useLockFn(async () => {
    await patchVerge({
      theme_mode: themeMode === 'dark' ? 'light' : 'dark',
    }).catch(showNotice.error)
  })

  const openWorkspace = (
    target: 'overview' | 'routing' | 'lines' | 'pulse',
  ) => {
    if (target === 'overview') {
      void navigate(navigationItems.home.path)
      return
    }
    if (target === 'routing') {
      void navigate(lastRoutingRef.current)
      return
    }
    void navigate(
      target === 'lines'
        ? navigationItems.dashboard.path
        : navigationItems.connections.path,
    )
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
    <header className="top-nav-bar" data-tauri-drag-region="true">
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
          {(
            [
              ['overview', '总览'],
              ['routing', '分流'],
              ['lines', '线路'],
              ['pulse', '活动'],
            ] as const
          ).map(([id, label], index) => (
            <button
              type="button"
              key={id}
              role="tab"
              data-lens-key={id}
              aria-selected={workspace === id}
              className={workspace === id ? 'is-active' : undefined}
              title={`${label} (${shortcutMod}${index + 1})`}
              onClick={() => openWorkspace(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="top-nav-bar__right" data-tauri-drag-region="true">
        <div className="top-nav-utilities" data-tauri-drag-region="false">
          <Tooltip
            title={themeMode === 'dark' ? '切换浅色外观' : '切换深色外观'}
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

          <Tooltip title={`搜索应用、网站和操作 (${shortcutMod}K)`}>
            <button
              type="button"
              className="top-nav-icon-btn"
              aria-label="搜索应用、网站和操作"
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
