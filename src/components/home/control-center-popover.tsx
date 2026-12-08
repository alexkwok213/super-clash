import {
  BoltRounded,
  CheckRounded,
  OpenInNewRounded,
} from '@mui/icons-material'
import {
  Box,
  IconButton,
  Popover,
  Switch,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'

import { useProxySelection } from '@/hooks/use-proxy-selection'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVerge } from '@/hooks/use-verge'
import { useVisibility } from '@/hooks/use-visibility'
import { navigationItems } from '@/pages/_navigation-meta'
import {
  useAppRefreshers,
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import { showNotice } from '@/services/notice-service'
import { requestService } from '@/services/service-request'
import { isInteractableMember, resolveMember } from '@/types/proxy-view'
import parseTraffic from '@/utils/parse-traffic'

import brandIcon from '../../../src-tauri/icons/super-clash.svg?url'

export const ControlCenterCard = ({
  onNavigateAway,
}: {
  onNavigateAway?: () => void
}) => {
  const theme = useTheme()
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

  const [pending, setPending] = useState(false)

  const stopped = !sysLoading && runState.mode === 'NotRunning'
  const tunEnabled = stopped ? false : Boolean(clashConfig?.tun?.enable)
  const isConnected = Boolean(systemProxyEnabled || tunEnabled)

  const clashMode = clashConfig?.mode?.toLowerCase()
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

  const [downVal, downUnit] = parseTraffic(traffic?.down || 0)
  const [upVal, upUnit] = parseTraffic(traffic?.up || 0)
  const isLight = theme.palette.mode === 'light'

  return (
    <Box
      sx={{
        width: 300,
        p: 1.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.25,
        borderRadius: '18px',
        background: isLight
          ? 'rgba(248, 250, 252, 0.92)'
          : 'rgba(20, 23, 29, 0.94)',
        backdropFilter: 'blur(28px) saturate(160%)',
        WebkitBackdropFilter: 'blur(28px) saturate(160%)',
        border: `1px solid ${
          isLight ? 'rgba(255, 255, 255, 0.9)' : 'rgba(255, 255, 255, 0.12)'
        }`,
        boxShadow: isLight
          ? '0 22px 54px -14px rgba(15, 23, 42, 0.22)'
          : '0 26px 64px -14px rgba(0, 0, 0, 0.72)',
      }}
    >
      {/* Top Primary Power Pill */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          p: 1.25,
          borderRadius: '14px',
          background: isConnected
            ? isLight
              ? 'rgba(16, 185, 129, 0.11)'
              : 'rgba(16, 185, 129, 0.16)'
            : isLight
              ? 'rgba(15, 23, 42, 0.04)'
              : 'rgba(255, 255, 255, 0.05)',
          border: `1px solid ${
            isConnected ? 'rgba(16, 185, 129, 0.32)' : 'var(--divider-color)'
          }`,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.1 }}>
          <img
            src={brandIcon}
            alt=""
            style={{ width: 28, height: 28, borderRadius: 7 }}
          />
          <Box>
            <Typography sx={{ fontSize: '0.88rem', fontWeight: 680 }}>
              Super Clash
            </Typography>
            <Typography
              sx={{
                fontSize: '0.74rem',
                color: isConnected
                  ? isLight
                    ? '#059669'
                    : '#34d399'
                  : 'text.secondary',
                fontWeight: 550,
              }}
            >
              {isConnected
                ? tunEnabled
                  ? '已连接 · 增强模式'
                  : '已连接 · 智能代理'
                : '未连接'}
            </Typography>
          </Box>
        </Box>
        <Switch
          checked={isConnected}
          disabled={pending}
          onChange={() => void toggleMain()}
          color="success"
        />
      </Box>

      {/* Quick TUN Toggle */}
      <Box
        component="button"
        type="button"
        onClick={() => void toggleTun()}
        disabled={pending}
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          px: 1.4,
          py: 1,
          borderRadius: '12px',
          border: '1px solid var(--divider-color)',
          background: isLight
            ? 'rgba(255, 255, 255, 0.72)'
            : 'rgba(255, 255, 255, 0.045)',
          color: 'inherit',
          font: 'inherit',
          cursor: 'pointer',
          transition: 'background 0.15s ease',
          '&:hover': {
            background: isLight
              ? 'rgba(255, 255, 255, 0.95)'
              : 'rgba(255, 255, 255, 0.08)',
          },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.9 }}>
          <BoltRounded
            sx={{
              fontSize: 18,
              color: tunEnabled ? '#10b981' : 'text.secondary',
            }}
          />
          <Typography sx={{ fontSize: '0.8rem', fontWeight: 550 }}>
            增强模式 (TUN)
          </Typography>
        </Box>
        <Typography
          sx={{
            fontSize: '0.74rem',
            fontWeight: 600,
            color: tunEnabled ? '#10b981' : 'text.secondary',
          }}
        >
          {tunEnabled ? '开启' : '关闭'}
        </Typography>
      </Box>

      {/* Quick Node Switcher */}
      {activeGroup && quickNodes.length > 0 && (
        <Box
          sx={{
            p: 0.9,
            borderRadius: '14px',
            border: '1px solid var(--divider-color)',
            background: isLight
              ? 'rgba(255, 255, 255, 0.72)'
              : 'rgba(255, 255, 255, 0.045)',
            display: 'flex',
            flexDirection: 'column',
            gap: 0.4,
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
                fontWeight: 600,
                color: 'text.secondary',
              }}
            >
              {activeGroup.name} · 快捷线路
            </Typography>
            <Tooltip title="全部线路">
              <IconButton
                size="small"
                onClick={() => {
                  onNavigateAway?.()
                  void navigate(navigationItems.proxies.path)
                }}
                sx={{ p: 0.25, color: 'text.secondary' }}
              >
                <OpenInNewRounded sx={{ fontSize: 14 }} />
              </IconButton>
            </Tooltip>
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
                  py: 0.75,
                  borderRadius: '9px',
                  border: 0,
                  cursor: 'pointer',
                  font: 'inherit',
                  color: 'inherit',
                  textAlign: 'left',
                  background: active
                    ? isLight
                      ? 'rgba(16, 185, 129, 0.12)'
                      : 'rgba(16, 185, 129, 0.18)'
                    : 'transparent',
                  '&:hover': {
                    background: active
                      ? isLight
                        ? 'rgba(16, 185, 129, 0.16)'
                        : 'rgba(16, 185, 129, 0.22)'
                      : isLight
                        ? 'rgba(0, 0, 0, 0.04)'
                        : 'rgba(255, 255, 255, 0.06)',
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
                    sx={{ fontSize: 16, color: '#10b981', flexShrink: 0 }}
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
          px: 1.4,
          py: 0.9,
          borderRadius: '12px',
          border: '1px solid var(--divider-color)',
          background: isLight
            ? 'rgba(255, 255, 255, 0.68)'
            : 'rgba(255, 255, 255, 0.04)',
          fontSize: '0.76rem',
          fontVariantNumeric: 'tabular-nums',
          color: 'text.secondary',
        }}
      >
        <span>
          ↓ <strong style={{ color: 'var(--primary-main)' }}>{downVal}</strong>{' '}
          {downUnit}/s
        </span>
        <span>
          ↑ <strong>{upVal}</strong> {upUnit}/s
        </span>
      </Box>
    </Box>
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
