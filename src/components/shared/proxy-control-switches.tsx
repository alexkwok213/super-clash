import {
  DeleteForeverRounded,
  LanguageRounded,
  LanOutlined,
  PauseCircleOutlineRounded,
  PlayCircleOutlineRounded,
  SettingsRounded,
  WarningRounded,
} from '@mui/icons-material'
import { Alert, Box, Button, Typography, alpha, useTheme } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { type DialogRef, Switch, TooltipIcon } from '@/components/base'
import { SysproxyViewer } from '@/components/setting/mods/sysproxy-viewer'
import { TunViewer } from '@/components/setting/mods/tun-viewer'
import { useServiceUninstaller } from '@/hooks/use-service-uninstaller'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import {
  useAppRefreshers,
  useClashConfigData,
} from '@/providers/app-data-context'
import {
  isConfigUpdateBusy,
  networkRouteError,
} from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
import { requestService } from '@/services/service-request'

interface ProxySwitchProps {
  mode: 'home' | 'system' | 'tun'
  onError?: (err: Error) => void
}

interface SwitchRowProps {
  label: string
  active: boolean | undefined
  readError: boolean
  refresh: () => Promise<unknown>
  infoTitle: string
  onInfoClick: () => void
  extraIcons?: React.ReactNode
  onToggle: (value: boolean) => Promise<void>
  onError?: (err: Error) => void
  description?: string
  icon?: React.ReactNode
}

const SwitchRow = ({
  label,
  active,
  readError,
  refresh,
  infoTitle,
  onInfoClick,
  extraIcons,
  onToggle,
  onError,
  description,
  icon,
}: SwitchRowProps) => {
  const theme = useTheme()
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<{ reason: unknown; target: boolean }>()
  const failed = failure && active !== undefined && active !== failure.target
  const busy = failed && isConfigUpdateBusy(failure.reason)
  const conflict =
    failed &&
    typeof failure.reason === 'object' &&
    failure.reason !== null &&
    'code' in failure.reason &&
    failure.reason.code === 'networkRouteProxyConflict'

  const toggle = useLockFn(async (value: boolean) => {
    setPending(true)
    setFailure(undefined)
    try {
      await onToggle(value)
    } catch (reason) {
      if (onError) onError(reason as Error)
      else setFailure({ reason, target: value })
    } finally {
      setPending(false)
    }
  })

  const control = (
    <Switch
      slotProps={{ input: { role: 'switch', 'aria-label': label } }}
      disabled={pending || active === undefined}
      checked={active === true}
      onChange={(_, value) => void toggle(value)}
    />
  )
  const status = pending
    ? t('home.page.management.updating')
    : readError
      ? t('home.page.management.unavailable')
      : active === undefined
        ? t('shared.statuses.loading')
        : active
          ? t('home.page.management.enabled')
          : t('home.page.management.off')
  return (
    <>
      {description ? (
        <div className="connection-mode" data-enabled={active === true}>
          <span className="overview-icon">{icon}</span>
          <span className="overview-label">
            <strong>{label}</strong>
            <small>{description}</small>
          </span>
          <span className="mode-state" aria-live="polite">
            {status}
          </span>
          {control}
        </div>
      ) : (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            p: 1,
            borderRadius: 1.5,
            bgcolor: active
              ? alpha(theme.palette.success.main, 0.07)
              : 'transparent',
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            {active ? (
              <PlayCircleOutlineRounded sx={{ color: 'success.main', mr: 1 }} />
            ) : (
              <PauseCircleOutlineRounded
                sx={{ color: 'text.disabled', mr: 1 }}
              />
            )}
            <Typography
              variant="subtitle1"
              sx={{ fontWeight: 500, fontSize: '15px' }}
            >
              {label}
            </Typography>
            <TooltipIcon
              title={infoTitle}
              icon={SettingsRounded}
              onClick={onInfoClick}
              sx={{ ml: 1 }}
            />
            {extraIcons}
          </Box>
          {control}
        </Box>
      )}
      {(readError || failed) && (
        <Alert
          severity={busy ? 'info' : 'error'}
          action={
            <Button
              color="inherit"
              onClick={() => {
                if (readError) void refresh().catch(() => {})
                else if (failure) void toggle(failure.target)
              }}
            >
              {t('shared.actions.retry')}
            </Button>
          }
        >
          {t(
            readError
              ? 'home.page.management.loadError'
              : busy
                ? 'home.page.management.busy'
                : conflict
                  ? 'home.page.management.proxyConflict'
                  : 'home.page.management.failed',
          )}
          {failed && !busy && !conflict && (
            <details>
              <summary>{t('shared.actions.showDetails')}</summary>
              {networkRouteError(failure.reason)}
            </details>
          )}
        </Alert>
      )}
    </>
  )
}

const ProxyControlSwitches = ({ mode, onError }: ProxySwitchProps) => {
  const { t } = useTranslation()
  const { patchVerge } = useVerge()
  const { clashConfig, isClashConfigError } = useClashConfigData()
  const { refreshClashConfig } = useAppRefreshers()
  const home = mode === 'home'
  const { uninstallServiceAndStartSidecar } = useServiceUninstaller()
  const {
    indicator: systemProxyIndicator,
    readError,
    invalidateProxyState,
    toggleSystemProxy,
  } = useSystemProxyState()
  const { runState, isTunModeAvailable, isLoading } = useSystemState()
  // Offer to uninstall only a service that is actually there and working.
  const isServiceInstallReady = runState.serviceUsable
  const waitingForCore = runState.startingUp && systemProxyIndicator !== true

  const sysproxyRef = useRef<DialogRef>(null)
  const tunRef = useRef<DialogRef>(null)

  const stopped = !isLoading && runState.mode === 'NotRunning'
  const tunError = !stopped && isClashConfigError
  const tunEnabled = stopped
    ? false
    : isLoading || tunError
      ? undefined
      : clashConfig?.tun?.enable

  // Enabling needs a running core; disabling only writes OS state and must stay available.
  const handleSystemProxyToggle = async (value: boolean) => {
    if (value && runState.startingUp) return
    if (value && stopped) {
      showNotice.error('settings.feedback.errors.sysproxy.coreNotReady')
      return
    }
    await toggleSystemProxy(value)
  }

  const handleTunToggle = async (value: boolean) => {
    if (value && !isTunModeAvailable) {
      requestService({
        reason: 'tunNeedsService',
        restore: { enable_tun_mode: value },
      })
      return
    }
    try {
      await patchVerge({ enable_tun_mode: value })
    } finally {
      await refreshClashConfig().catch(() => {})
    }
  }

  const onUninstallService = useLockFn(async () => {
    try {
      await uninstallServiceAndStartSidecar()
    } catch (err) {
      showNotice.error(err)
    }
  })

  return (
    <Box sx={{ width: '100%', pr: home ? 0 : 2 }}>
      {mode !== 'tun' && (
        <SwitchRow
          label={t('settings.sections.proxyControl.fields.systemProxy')}
          active={waitingForCore ? undefined : systemProxyIndicator}
          infoTitle={t('settings.sections.proxyControl.tooltips.systemProxy')}
          onInfoClick={() => sysproxyRef.current?.open()}
          onToggle={handleSystemProxyToggle}
          onError={onError}
          readError={readError}
          refresh={invalidateProxyState}
          icon={<LanguageRounded />}
          description={home ? t('home.page.management.description') : undefined}
        />
      )}

      {mode !== 'system' && (
        <SwitchRow
          label={t('settings.sections.proxyControl.fields.tunMode')}
          active={tunEnabled}
          readError={tunError}
          refresh={refreshClashConfig}
          icon={<LanOutlined />}
          description={
            home ? t('home.page.management.tunDescription') : undefined
          }
          infoTitle={t('settings.sections.proxyControl.tooltips.tunMode')}
          onInfoClick={() => tunRef.current?.open()}
          onToggle={handleTunToggle}
          onError={onError}
          extraIcons={
            <>
              {!isTunModeAvailable && (
                <TooltipIcon
                  title={t(
                    'settings.sections.proxyControl.tooltips.tunUnavailable',
                  )}
                  icon={WarningRounded}
                  sx={{ color: 'warning.main', ml: 1 }}
                />
              )}
              {isServiceInstallReady && (
                <TooltipIcon
                  title={t(
                    'settings.sections.proxyControl.actions.uninstallService',
                  )}
                  icon={DeleteForeverRounded}
                  color="secondary"
                  onClick={onUninstallService}
                  sx={{ ml: 1 }}
                />
              )}
            </>
          }
        />
      )}

      {mode === 'system' && <SysproxyViewer ref={sysproxyRef} />}
      {mode === 'tun' && <TunViewer ref={tunRef} />}
    </Box>
  )
}

export default ProxyControlSwitches
