import {
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  MenuItem,
  Select,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DialogRef, Switch, TooltipIcon } from '@/components/base'
import { DetailDisclosure } from '@/components/base/detail-disclosure'
import { useDesktopConnection } from '@/hooks/use-desktop-connection'
import { useServiceUninstaller } from '@/hooks/use-service-uninstaller'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { showNotice } from '@/services/notice-service'

import { GuardState } from './mods/guard-state'
import { SettingList, SettingItem } from './mods/setting-comp'
import { SysproxyViewer } from './mods/sysproxy-viewer'
import { TunViewer } from './mods/tun-viewer'

interface Props {
  onError?: (err: Error) => void
}

const SettingSystem = ({ onError }: Props) => {
  const { t } = useTranslation()

  const { verge, mutateVerge, patchVerge } = useVerge()

  const { enable_auto_launch, enable_silent_start } = verge ?? {}

  const sysproxyRef = useRef<DialogRef>(null)
  const tunRef = useRef<DialogRef>(null)
  const connection = useDesktopConnection()
  const { runState } = useSystemState()
  const { uninstallServiceAndStartSidecar } = useServiceUninstaller()
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const uninstallService = useLockFn(async () => {
    setConfirmUninstall(false)
    await uninstallServiceAndStartSidecar().catch(showNotice.error)
  })

  const onSwitchFormat = (
    _e: React.ChangeEvent<HTMLInputElement>,
    value: boolean,
  ) => value
  const onChangeData = (patch: Partial<IVergeConfig>) => {
    mutateVerge({ ...verge, ...patch }, false)
  }

  return (
    <SettingList title={t('settings.sections.system.title')}>
      <SysproxyViewer ref={sysproxyRef} />
      <TunViewer ref={tunRef} />

      <SettingItem
        label="接入方式"
        secondary={
          <>
            {connection.mode === 'tun'
              ? 'TUN 通过虚拟网卡接管流量，通常无需再开系统代理。'
              : '只有遵循系统代理设置的应用才会自动使用这条路径。'}
            <br />
            {connection.connected
              ? '切换会立即生效，已有连接可能中断。'
              : '下次连接时生效。'}
          </>
        }
      >
        <Select<'system' | 'tun'>
          size="small"
          value={connection.mode}
          inputProps={{ 'aria-label': '接入方式' }}
          disabled={connection.pending || connection.starting}
          onChange={(event) => {
            const mode = event.target.value
            if (mode === 'system' || mode === 'tun') {
              void connection.selectMode(mode).catch(showNotice.error)
            }
          }}
        >
          <MenuItem value="system">系统代理</MenuItem>
          <MenuItem value="tun">虚拟网卡（TUN）</MenuItem>
        </Select>
      </SettingItem>
      <li style={{ paddingInline: 16 }}>
        <DetailDisclosure title="高级接入设置">
          <ul style={{ listStyle: 'none', padding: 0 }}>
            <SettingItem
              label={t('settings.sections.proxyControl.fields.systemProxy')}
              onClick={() => sysproxyRef.current?.open()}
            />
            <SettingItem
              label={t('settings.sections.proxyControl.fields.tunMode')}
              onClick={() => tunRef.current?.open()}
            />
            {runState.serviceUsable && (
              <SettingItem
                label={t(
                  'settings.sections.proxyControl.actions.uninstallService',
                )}
                onClick={() => setConfirmUninstall(true)}
              />
            )}
          </ul>
        </DetailDisclosure>
      </li>
      <Dialog
        open={confirmUninstall}
        onClose={() => setConfirmUninstall(false)}
        maxWidth="xs"
      >
        <DialogTitle>卸载系统服务？</DialogTitle>
        <DialogContent>
          <DialogContentText>
            正在使用的 TUN
            连接可能中断。仅需暂停网络接管时，可以在总览点击「断开」。
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => setConfirmUninstall(false)}>
            取消
          </Button>
          <Button color="error" onClick={uninstallService}>
            卸载服务
          </Button>
        </DialogActions>
      </Dialog>

      <SettingItem label={t('settings.sections.system.fields.autoLaunch')}>
        <GuardState
          value={enable_auto_launch ?? false}
          valueProps="checked"
          onCatch={onError}
          onFormat={onSwitchFormat}
          onChange={(e) => {
            onChangeData({ enable_auto_launch: e })
          }}
          onGuard={async (e) => {
            try {
              // 先触发UI更新立即看到反馈
              onChangeData({ enable_auto_launch: e })
              await patchVerge({ enable_auto_launch: e })
              return Promise.resolve()
            } catch (error) {
              // 如果出错，恢复原始状态
              onChangeData({ enable_auto_launch: !e })
              return Promise.reject(error)
            }
          }}
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>

      <SettingItem
        label={t('settings.sections.system.fields.silentStart')}
        extra={
          <TooltipIcon
            title={t('settings.sections.system.tooltips.silentStart')}
            sx={{ opacity: '0.7' }}
          />
        }
      >
        <GuardState
          value={enable_silent_start ?? false}
          valueProps="checked"
          onCatch={onError}
          onFormat={onSwitchFormat}
          onChange={(e) => onChangeData({ enable_silent_start: e })}
          onGuard={(e) => patchVerge({ enable_silent_start: e })}
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>
    </SettingList>
  )
}

export default SettingSystem
