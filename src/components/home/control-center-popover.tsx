import { DesktopMacRounded, PowerSettingsNewRounded } from '@mui/icons-material'
import { Box, Popover, Switch, ThemeProvider, Typography } from '@mui/material'
import { LogicalSize } from '@tauri-apps/api/dpi'
import {
  getCurrentWebviewWindow,
  WebviewWindow,
} from '@tauri-apps/api/webviewWindow'
import { useLockFn } from 'ahooks'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { ServiceMigrationDialog } from '@/components/layout/service-migration-dialog'
import { SysproxyPrivilegeDialog } from '@/components/layout/sysproxy-privilege-dialog'
import { MainExitSwitcher } from '@/components/network/main-exit-switcher'
import { useDesktopConnection } from '@/hooks/use-desktop-connection'
import { useProfiles } from '@/hooks/use-profiles'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVisibility } from '@/hooks/use-visibility'
import { useCustomTheme } from '@/pages/_layout/hooks'
import { navigationItems } from '@/pages/_navigation-meta'
import { useAppRefreshers } from '@/providers/app-data-context'
import {
  emitOpenTrayPage,
  requestPageOnRestore,
  type TrayPage,
} from '@/services/bus'
import { exitApp, restoreMainWindow } from '@/services/cmds'
import { firstImportPending } from '@/services/first-connection'
import { mutate } from '@/services/mutate'
import {
  customGroupsWorkbenchPath,
  networkRouteError,
} from '@/services/network-routes'
import { useAppReads } from '@/store/app-store-context'
import parseTraffic from '@/utils/parse-traffic'

import brandIcon from '../../../src-tauri/icons/super-clash.svg?url'

export const ControlCenterCard = ({
  onNavigateAway,
  standalone = false,
}: {
  onNavigateAway?: () => void
  standalone?: boolean
}) => {
  const navigate = useNavigate()
  const pageVisible = useVisibility()
  const connection = useDesktopConnection()
  const { profiles, current, mutateProfiles } = useProfiles()
  const setup =
    !connection.connected &&
    (Boolean(profiles && !current) ||
      connection.pendingProfile === firstImportPending)
  const { refreshProxy } = useAppRefreshers()
  const syncTray = useEffectEvent(() => {
    void Promise.allSettled([
      mutateProfiles(),
      connection.refresh(),
      refreshProxy(),
    ])
  })
  useEffect(() => {
    if (standalone && pageVisible) syncTray()
  }, [standalone, pageVisible])
  const { readPendingFailures } = useAppReads()
  const { connected: isConnected, pending } = connection
  const [connectionError, setConnectionError] = useState('')
  const {
    response: { data: traffic },
  } = useTrafficData({ enabled: pageVisible && connection.running })

  const toggleMain = async () => {
    setConnectionError('')
    try {
      await connection.setConnection(isConnected ? null : connection.mode)
    } catch (error) {
      setConnectionError(networkRouteError(error))
      if (standalone) readPendingFailures()
    }
  }

  const openMainWindow = useLockFn(async (page?: TrayPage) => {
    setConnectionError('')
    try {
      const mainWin = await WebviewWindow.getByLabel('main')
      if (mainWin) {
        await mainWin.unminimize().catch(() => {})
        await mainWin.show()
        await mainWin.setFocus()
        if (page) await emitOpenTrayPage(page)
      } else {
        requestPageOnRestore(page)
        await mutate(restoreMainWindow, {
          id: 'restore-main-window',
          errorNotice: false,
        })
      }
      await getCurrentWebviewWindow()
        .hide()
        .catch(() => {})
    } catch {
      requestPageOnRestore()
      setConnectionError('未能打开主窗口，请重试。')
    }
  })

  const handleQuit = useLockFn(async () => {
    await exitApp().catch(() => {})
  })

  const [downVal, downUnit] = parseTraffic(traffic?.down || 0)
  const [upVal, upUnit] = parseTraffic(traffic?.up || 0)

  return (
    <Box
      sx={{
        width: standalone ? '100%' : 308,
        boxSizing: 'border-box',
        p: standalone ? 1.25 : 1.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        borderRadius: standalone ? '0px' : '20px',
        background: standalone ? 'transparent' : 'var(--glass-capsule)',
        backdropFilter: standalone ? 'none' : 'var(--glass-blur-heavy)',
        WebkitBackdropFilter: standalone ? 'none' : 'var(--glass-blur-heavy)',
        border: standalone ? 'none' : '1px solid var(--hairline)',
        boxShadow: standalone ? 'none' : 'var(--glass-rim), var(--glass-depth)',
      }}
    >
      {/* Top Primary Power Pill */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          p: 1.15,
          borderRadius: '14px',
          background: 'var(--surface-panel)',
          border: '1px solid var(--hairline)',
          boxShadow: 'var(--glass-rim)',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.1 }}>
          <img
            src={brandIcon}
            alt=""
            style={{ width: 26, height: 26, borderRadius: 7 }}
          />
          <Box>
            <Typography sx={{ fontSize: '0.86rem', fontWeight: 620 }}>
              Super Clash
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6 }}>
              <Box
                component="span"
                sx={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  bgcolor: isConnected
                    ? 'var(--status-ok)'
                    : 'var(--text-tertiary)',
                  boxShadow: isConnected ? '0 0 8px var(--status-ok)' : 'none',
                }}
              />
              <Typography
                sx={{
                  fontSize: '0.74rem',
                  color: isConnected
                    ? 'var(--text-primary)'
                    : 'var(--text-secondary)',
                  fontWeight: 520,
                }}
              >
                {setup ? '请先在总览设置订阅' : connection.status}
              </Typography>
            </Box>
          </Box>
        </Box>
        {!setup && (
          <Switch
            checked={isConnected}
            disabled={pending || (!isConnected && connection.starting)}
            slotProps={{
              input: { 'aria-label': isConnected ? '断开' : '连接' },
            }}
            onChange={() => void toggleMain()}
            color="success"
          />
        )}
      </Box>

      {connectionError && (
        <Typography role="alert" variant="body2" color="error">
          {connectionError}
        </Typography>
      )}

      {!setup && connection.running && (
        <MainExitSwitcher
          variant="tray"
          onClose={onNavigateAway}
          onManageCustomGroups={() => {
            if (standalone) void openMainWindow('groups')
            else {
              onNavigateAway?.()
              void navigate(customGroupsWorkbenchPath)
            }
          }}
          onOpenAllProxies={
            standalone
              ? () => void openMainWindow('lines')
              : () => {
                  onNavigateAway?.()
                  void navigate(navigationItems.proxies.path)
                }
          }
        />
      )}

      {!setup && connection.running && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            px: 1.35,
            py: 0.8,
            borderRadius: '14px',
            border: '1px solid var(--hairline)',
            background: 'var(--surface-panel)',
            boxShadow: 'var(--glass-rim)',
            fontSize: '0.75rem',
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--text-secondary)',
          }}
        >
          <span>
            ↓{' '}
            <strong style={{ color: 'var(--text-primary)' }}>{downVal}</strong>{' '}
            {downUnit}/s
          </span>
          <span>
            ↑ <strong style={{ color: 'var(--text-primary)' }}>{upVal}</strong>{' '}
            {upUnit}/s
          </span>
        </Box>
      )}

      {/* Standalone macOS Menu Bar Footer Actions */}
      {standalone && (
        <Box sx={{ display: 'flex', gap: 0.75 }}>
          <Box
            component="button"
            type="button"
            onClick={() => void openMainWindow(setup ? 'home' : undefined)}
            sx={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.65,
              py: 0.8,
              borderRadius: '999px',
              border: '1px solid var(--hairline)',
              background: 'var(--surface-panel)',
              boxShadow: 'var(--glass-rim)',
              color: 'var(--text-primary)',
              font: 'inherit',
              fontSize: '0.78rem',
              fontWeight: 560,
              cursor: 'pointer',
              '&:hover': {
                background: 'var(--surface-elevated)',
              },
            }}
          >
            <DesktopMacRounded sx={{ fontSize: 15 }} />
            <span>{setup ? '前往设置订阅' : '打开主窗口'}</span>
          </Box>
          <Box
            component="button"
            type="button"
            onClick={() => void handleQuit()}
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.5,
              px: 1.5,
              py: 0.8,
              borderRadius: '999px',
              border: '1px solid var(--hairline)',
              background: 'var(--surface-subtle)',
              color: 'var(--text-secondary)',
              font: 'inherit',
              fontSize: '0.78rem',
              fontWeight: 520,
              cursor: 'pointer',
              '&:hover': {
                color: 'var(--status-err)',
                borderColor: 'var(--status-err)',
              },
            }}
          >
            <PowerSettingsNewRounded sx={{ fontSize: 15 }} />
            <span>退出</span>
          </Box>
        </Box>
      )}
    </Box>
  )
}

export const PopoverShell = () => {
  const { theme } = useCustomTheme()
  const panelRef = useRef<HTMLDivElement>(null)
  const ready = Boolean(theme)

  useEffect(() => {
    const panel = panelRef.current
    if (!ready || !panel) return
    const window = getCurrentWebviewWindow()
    let previous = 0
    const observer = new ResizeObserver(() => {
      const height = Math.min(
        476,
        Math.ceil(panel.getBoundingClientRect().height),
      )
      if (height > 0 && previous !== height) {
        previous = height
        void window.setSize(new LogicalSize(324, height)).catch(() => {})
      }
    })
    observer.observe(panel)
    return () => observer.disconnect()
  }, [ready])

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
  }, [])

  if (!theme) return null

  return (
    <ThemeProvider theme={theme}>
      <Box
        ref={panelRef}
        sx={{
          width: '100vw',
          maxHeight: '476px',
          overflowY: 'auto',
          borderRadius: '21px',
          p: '3px',
          boxSizing: 'border-box',
          background: 'var(--surface-canvas)',
        }}
      >
        <ControlCenterCard standalone />
        <ServiceMigrationDialog />
        <SysproxyPrivilegeDialog />
      </Box>
    </ThemeProvider>
  )
}

export const ControlCenterPopover = ({
  anchorEl,
  onClose,
}: {
  anchorEl: HTMLElement | null
  onClose: () => void
}) => (
  <Popover
    open={Boolean(anchorEl)}
    anchorEl={anchorEl}
    onClose={onClose}
    anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
    transformOrigin={{ vertical: 'top', horizontal: 'right' }}
    slotProps={{
      paper: {
        sx: {
          mt: 1,
          background: 'transparent',
          boxShadow: 'none',
          overflow: 'visible',
        },
      },
    }}
  >
    <ControlCenterCard onNavigateAway={onClose} />
  </Popover>
)
