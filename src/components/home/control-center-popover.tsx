import {
  AutoAwesomeRounded,
  BoltRounded,
  CheckRounded,
  DesktopMacRounded,
  OpenInNewRounded,
  PowerSettingsNewRounded,
} from '@mui/icons-material'
import {
  Box,
  IconButton,
  Popover,
  Switch,
  ThemeProvider,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  getCurrentWebviewWindow,
  WebviewWindow,
} from '@tauri-apps/api/webviewWindow'
import { useLockFn } from 'ahooks'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'

import { useAutopilotNode } from '@/hooks/use-autopilot-node'
import { useProxySelection } from '@/hooks/use-proxy-selection'
import { useSlidingLens } from '@/hooks/use-sliding-lens'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVerge } from '@/hooks/use-verge'
import { useVisibility } from '@/hooks/use-visibility'
import { useCustomTheme } from '@/pages/_layout/hooks'
import { navigationItems } from '@/pages/_navigation-meta'
import {
  useAppRefreshers,
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import { exitApp, patchClashMode } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { requestService } from '@/services/service-request'
import { isInteractableMember, resolveMember } from '@/types/proxy-view'
import parseTraffic from '@/utils/parse-traffic'

import brandIcon from '../../../src-tauri/icons/super-clash.svg?url'

const MODE_OPTIONS = [
  { key: 'rule', label: '智能' },
  { key: 'global', label: '全局' },
  { key: 'direct', label: '直连' },
] as const

export const ControlCenterCard = ({
  onNavigateAway,
  standalone = false,
}: {
  onNavigateAway?: () => void
  standalone?: boolean
}) => {
  const navigate = useNavigate()
  const pageVisible = useVisibility()
  const { patchVerge } = useVerge()
  const { clashConfig } = useClashConfigData()
  const { proxyView } = useProxiesData()
  const { refreshClashConfig, refreshProxy } = useAppRefreshers()
  const { indicator: systemProxyEnabled, toggleSystemProxy } =
    useSystemProxyState()
  const {
    runState,
    isTunModeAvailable,
    isLoading: sysLoading,
  } = useSystemState()
  const {
    response: { data: traffic },
  } = useTrafficData({ enabled: pageVisible })
  const { canAutopilot, autopiloting, runAutopilot } = useAutopilotNode()

  const [pending, setPending] = useState(false)

  const stopped = !sysLoading && runState.mode === 'NotRunning'
  const tunEnabled = stopped ? false : Boolean(clashConfig?.tun?.enable)
  const isConnected = Boolean(systemProxyEnabled || tunEnabled)

  const clashMode = clashConfig?.mode?.toLowerCase() ?? 'rule'
  const { containerRef: modeRef, lensRef: modeLensRef } = useSlidingLens(
    MODE_OPTIONS.some((item) => item.key === clashMode) ? clashMode : null,
  )
  const activeGroup = useMemo(() => {
    if (!proxyView) return undefined
    if (clashMode === 'global') return proxyView.global ?? undefined
    return proxyView.groups.find(
      (item) =>
        !item.hidden &&
        (item.type === 'Selector' || item.type === 'URLTest') &&
        item.members.length > 0,
    )
  }, [clashMode, proxyView])

  const quickNodes = useMemo(() => {
    if (!proxyView || !activeGroup) return []
    const resolved = activeGroup.members
      .map((ref) => resolveMember(proxyView, ref))
      .filter(isInteractableMember)
    const currentIndex = resolved.findIndex(
      (m) => m.ref.name === activeGroup.now,
    )
    const ordered =
      currentIndex > 0
        ? [
            resolved[currentIndex],
            ...resolved.slice(0, currentIndex),
            ...resolved.slice(currentIndex + 1),
          ]
        : resolved
    return ordered.slice(0, 4)
  }, [activeGroup, proxyView])

  const { handleProxyGroupChange } = useProxySelection({
    onSuccess: () => {
      void refreshProxy()
    },
    onError: (err) => {
      showNotice.error(err)
    },
  })

  const toggleMain = useLockFn(async () => {
    if (pending) return
    setPending(true)
    try {
      if (isConnected) {
        if (systemProxyEnabled) await toggleSystemProxy(false)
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
    } catch (err) {
      showNotice.error(err)
    } finally {
      setPending(false)
    }
  })

  const toggleTun = useLockFn(async () => {
    if (pending) return
    const target = !tunEnabled
    if (target && !isTunModeAvailable) {
      requestService({
        reason: 'tunNeedsService',
        restore: { enable_tun_mode: true },
      })
      return
    }
    setPending(true)
    try {
      await patchVerge({ enable_tun_mode: target })
      await refreshClashConfig().catch(() => {})
    } catch (err) {
      showNotice.error(err)
    } finally {
      setPending(false)
    }
  })

  const switchMode = useLockFn(async (mode: 'rule' | 'global' | 'direct') => {
    if (pending || mode === clashMode) return
    setPending(true)
    try {
      await patchClashMode(mode)
      await refreshClashConfig().catch(() => {})
    } catch (err) {
      showNotice.error(err)
    } finally {
      setPending(false)
    }
  })

  const openMainWindow = useLockFn(async () => {
    try {
      const mainWin = await WebviewWindow.getByLabel('main')
      if (mainWin) {
        await mainWin.unminimize().catch(() => {})
        await mainWin.show()
        await mainWin.setFocus()
      }
      await getCurrentWebviewWindow()
        .hide()
        .catch(() => {})
    } catch (err) {
      showNotice.error(err)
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
                {isConnected
                  ? tunEnabled
                    ? '已保护 · 增强模式'
                    : '已保护 · 智能代理'
                  : '未连接'}
              </Typography>
            </Box>
          </Box>
        </Box>
        <Switch
          checked={isConnected}
          disabled={pending}
          onChange={() => void toggleMain()}
          color="success"
        />
      </Box>

      {/* macOS 27 Sliding Lens 3-Mode Control */}
      <Box
        ref={modeRef}
        sx={{
          position: 'relative',
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          p: '3px',
          borderRadius: '999px',
          border: '1px solid var(--hairline)',
          background: 'var(--surface-subtle)',
          boxShadow: 'var(--glass-rim)',
        }}
      >
        <Box
          component="span"
          ref={modeLensRef}
          aria-hidden="true"
          sx={{
            position: 'absolute',
            top: '3px',
            left: 0,
            height: 'calc(100% - 6px)',
            borderRadius: '999px',
            background: 'var(--glass-lens)',
            boxShadow: 'var(--glass-rim), 0 2px 8px -2px rgba(0, 0, 0, 0.18)',
            pointerEvents: 'none',
            opacity: 0,
            transition:
              'transform 340ms cubic-bezier(0.32, 0.72, 0, 1), width 340ms cubic-bezier(0.32, 0.72, 0, 1), opacity 180ms ease',
          }}
        />
        {MODE_OPTIONS.map((opt) => {
          const selected = clashMode === opt.key
          return (
            <Box
              key={opt.key}
              component="button"
              type="button"
              data-lens-key={opt.key}
              disabled={pending}
              onClick={() => void switchMode(opt.key)}
              sx={{
                position: 'relative',
                zIndex: 1,
                py: 0.55,
                border: 0,
                borderRadius: '999px',
                cursor: 'pointer',
                font: 'inherit',
                fontSize: '0.78rem',
                fontWeight: selected ? 620 : 500,
                color: selected
                  ? 'var(--text-primary)'
                  : 'var(--text-secondary)',
                background: 'transparent',
                transition: 'color 160ms ease',
              }}
            >
              {opt.label}
            </Box>
          )
        })}
      </Box>

      {/* Quick Full-App Takeover Toggle */}
      <Box
        component="button"
        type="button"
        onClick={() => void toggleTun()}
        disabled={pending}
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          px: 1.35,
          py: 0.85,
          borderRadius: '14px',
          border: '1px solid var(--hairline)',
          background: 'var(--surface-panel)',
          boxShadow: 'var(--glass-rim)',
          color: 'inherit',
          font: 'inherit',
          cursor: 'pointer',
          transition: 'background-color 150ms ease',
          '&:hover': {
            background: 'var(--surface-elevated)',
          },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.9 }}>
          <BoltRounded
            sx={{
              fontSize: 17,
              color: tunEnabled ? 'var(--status-ok)' : 'var(--text-secondary)',
            }}
          />
          <Typography sx={{ fontSize: '0.8rem', fontWeight: 550 }}>
            增强模式 (TUN)
          </Typography>
        </Box>
        <Typography
          sx={{
            fontSize: '0.74rem',
            fontWeight: 560,
            color: tunEnabled ? 'var(--status-ok)' : 'var(--text-secondary)',
          }}
        >
          {tunEnabled ? '已开启' : '未开启'}
        </Typography>
      </Box>

      {/* Quick Node Switcher + 1-Click Autopilot */}
      {activeGroup && quickNodes.length > 0 && (
        <Box
          sx={{
            p: 0.85,
            borderRadius: '14px',
            border: '1px solid var(--hairline)',
            background: 'var(--surface-panel)',
            boxShadow: 'var(--glass-rim)',
            display: 'flex',
            flexDirection: 'column',
            gap: 0.25,
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              px: 0.75,
              pb: 0.4,
            }}
          >
            <Typography
              sx={{
                fontSize: '0.72rem',
                fontWeight: 580,
                color: 'var(--text-secondary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {activeGroup.name} · 快捷线路
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              {canAutopilot && (
                <Box
                  component="button"
                  type="button"
                  disabled={autopiloting}
                  onClick={() => void runAutopilot()}
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.35,
                    px: 0.8,
                    py: 0.2,
                    borderRadius: '999px',
                    border:
                      '1px solid color-mix(in srgb, var(--primary-main) 34%, var(--hairline))',
                    background:
                      'color-mix(in srgb, var(--primary-main) 14%, transparent)',
                    color: 'var(--primary-main)',
                    font: 'inherit',
                    fontSize: '0.68rem',
                    fontWeight: 600,
                    cursor: autopiloting ? 'progress' : 'pointer',
                  }}
                >
                  <AutoAwesomeRounded sx={{ fontSize: 11 }} />
                  <span>{autopiloting ? '优选中…' : '优选'}</span>
                </Box>
              )}
              {!standalone && (
                <Tooltip title="全部线路">
                  <IconButton
                    size="small"
                    onClick={() => {
                      onNavigateAway?.()
                      void navigate(navigationItems.proxies.path)
                    }}
                    sx={{ p: 0.25, color: 'var(--text-secondary)' }}
                  >
                    <OpenInNewRounded sx={{ fontSize: 14 }} />
                  </IconButton>
                </Tooltip>
              )}
            </Box>
          </Box>
          {quickNodes.map((member) => {
            const active = member.ref.name === activeGroup.now
            return (
              <Box
                key={member.ref.name}
                component="button"
                type="button"
                onClick={() =>
                  handleProxyGroupChange(activeGroup, { name: member.ref.name })
                }
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1,
                  width: '100%',
                  px: 1,
                  py: 0.65,
                  borderRadius: '9px',
                  border: 0,
                  cursor: 'pointer',
                  font: 'inherit',
                  color: 'inherit',
                  textAlign: 'left',
                  background: active ? 'var(--surface-subtle)' : 'transparent',
                  '&:hover': {
                    background: 'var(--surface-hover)',
                  },
                }}
              >
                <Typography
                  sx={{
                    fontSize: '0.8rem',
                    fontWeight: active ? 620 : 480,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {member.ref.name}
                </Typography>
                {active && (
                  <CheckRounded
                    sx={{
                      fontSize: 15,
                      color: 'var(--primary-main)',
                      flexShrink: 0,
                    }}
                  />
                )}
              </Box>
            )
          })}
        </Box>
      )}

      {/* Compact Live Speed Footer */}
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
          ↓ <strong style={{ color: 'var(--text-primary)' }}>{downVal}</strong>{' '}
          {downUnit}/s
        </span>
        <span>
          ↑ <strong style={{ color: 'var(--text-primary)' }}>{upVal}</strong>{' '}
          {upUnit}/s
        </span>
      </Box>

      {/* Standalone macOS Menu Bar Footer Actions */}
      {standalone && (
        <Box sx={{ display: 'flex', gap: 0.75 }}>
          <Box
            component="button"
            type="button"
            onClick={() => void openMainWindow()}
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
            <span>打开主窗口</span>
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

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
  }, [])

  if (!theme) return null

  return (
    <ThemeProvider theme={theme}>
      <Box
        sx={{
          width: '100vw',
          minHeight: '100vh',
          p: '8px',
          boxSizing: 'border-box',
          background: 'transparent',
        }}
      >
        <ControlCenterCard standalone />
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
