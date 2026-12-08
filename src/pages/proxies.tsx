import { LanOutlined, LanRounded, WarningRounded } from '@mui/icons-material'
import { Box, Button, Typography } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useCallback, useEffect, useReducer, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { BaseDialog, BasePage, TooltipIcon } from '@/components/base'
import { MoreControls } from '@/components/base/more-controls'
import { RoutingSubNav } from '@/components/layout/sub-nav-tabs'
import { SmartRoutePanel } from '@/components/network/smart-route-panel'
import { ProviderButton } from '@/components/proxy/provider-button'
import { ProxyGroups } from '@/components/proxy/proxy-groups'
import { useProfiles } from '@/hooks/use-profiles'
import {
  useAppRefreshers,
  useClashConfigData,
} from '@/providers/app-data-context'
import {
  getRuntimeProxyChainConfig,
  patchClashMode,
  updateProxyChainConfigInRuntime,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { debugLog } from '@/utils/debug'

import { navigationItems } from './_navigation-meta'

const MODES = ['rule', 'global', 'direct'] as const
type Mode = (typeof MODES)[number]
const MODE_SET = new Set<string>(MODES)
const isMode = (value: unknown): value is Mode =>
  typeof value === 'string' && MODE_SET.has(value)

const ProxyPage = () => {
  const { t } = useTranslation()
  const { current, profiles, error: profileError } = useProfiles()

  // 从 localStorage 恢复链式代理按钮状态
  const [isChainMode, setIsChainMode] = useState(() => {
    try {
      const saved = localStorage.getItem('proxy-chain-mode-enabled')
      return saved === 'true'
    } catch {
      return false
    }
  })
  const [chainConfirmOpen, setChainConfirmOpen] = useState(false)

  const [chainConfigData, dispatchChainConfigData] = useReducer(
    (_: string | null, action: string | null) => action,
    null as string | null,
  )

  const { clashConfig } = useClashConfigData()
  const { refreshClashConfig } = useAppRefreshers()

  const updateChainConfigData = useCallback((value: string | null) => {
    dispatchChainConfigData(value)
  }, [])

  const normalizedMode = clashConfig?.mode?.toLowerCase()
  const curMode = isMode(normalizedMode) ? normalizedMode : undefined
  const chainWarning = t('proxies.page.chain.warning')

  const onChangeMode = useLockFn(async (mode: Mode) => {
    try {
      // patchClashMode 在后端 PATCH 失败时会 reject，需提示用户而非静默失败
      await mutate(() => patchClashMode(mode), {
        id: 'patch-clash-mode',
        errorNotice: false,
      })
      await refreshClashConfig()
    } catch (error) {
      showNotice.error(error)
    }
  })

  const applyChainMode = (enabled: boolean) => {
    setIsChainMode(enabled)
    localStorage.setItem('proxy-chain-mode-enabled', enabled.toString())
  }

  const onExitChainMode = useLockFn(async () => {
    // 退出链式代理模式时，清除链式代理配置
    try {
      debugLog('Exiting chain mode, clearing chain configuration')
      const result = await mutate(() => updateProxyChainConfigInRuntime(null), {
        id: 'update-proxy-chain-runtime',
        errorNotice: false,
      })
      if (!result.ok) return
      debugLog('Chain configuration cleared successfully')
    } catch (error) {
      console.error('Failed to clear chain configuration:', error)
      showNotice.error(error)
      return
    }
    applyChainMode(false)
  })

  const onToggleChainMode = () => {
    if (isChainMode) onExitChainMode().catch(() => {})
    else setChainConfirmOpen(true)
  }

  // 当开启链式代理模式时，获取配置数据
  useEffect(() => {
    if (!isChainMode) {
      updateChainConfigData(null)
      return
    }

    let cancelled = false

    const fetchChainConfig = async () => {
      try {
        const exitNode = localStorage.getItem('proxy-chain-exit-node')

        if (!exitNode) {
          console.error('No proxy chain exit node found in localStorage')
          if (!cancelled) {
            updateChainConfigData('')
          }
          return
        }

        const configData = await getRuntimeProxyChainConfig(exitNode)
        if (!cancelled) {
          updateChainConfigData(configData || '')
        }
      } catch (error) {
        console.error('Failed to get runtime proxy chain config:', error)
        if (!cancelled) {
          updateChainConfigData('')
        }
      }
    }

    fetchChainConfig().catch(() => {})

    return () => {
      cancelled = true
    }
  }, [isChainMode, updateChainConfigData])

  useEffect(() => {
    if (normalizedMode && !isMode(normalizedMode)) {
      onChangeMode('rule').catch(() => {})
    }
  }, [normalizedMode, onChangeMode])

  return (
    <BasePage
      full
      contentStyle={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
      title={
        isChainMode ? (
          <Box
            component="span"
            data-tauri-drag-region="false"
            sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}
          >
            <RoutingSubNav />
            <Box
              component="span"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.5,
                fontSize: '0.78rem',
                fontWeight: 560,
                color: 'var(--status-warn)',
              }}
            >
              {t('proxies.page.title.chainMode')}
              <TooltipIcon
                title={chainWarning}
                icon={WarningRounded}
                color="warning"
                sx={{ p: 0.25 }}
              />
            </Box>
          </Box>
        ) : (
          <RoutingSubNav />
        )
      }
      header={
        <MoreControls>
          <ProviderButton />

          <Box
            role="tablist"
            aria-label="代理模式"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              p: '3px',
              borderRadius: '999px',
              bgcolor: 'var(--glass-capsule)',
              backdropFilter: 'var(--glass-blur)',
              WebkitBackdropFilter: 'var(--glass-blur)',
              border: '1px solid var(--hairline)',
              boxShadow: 'var(--glass-rim)',
            }}
          >
            {MODES.map((mode) => {
              const active = mode === curMode
              return (
                <Button
                  key={mode}
                  role="tab"
                  aria-selected={active}
                  size="small"
                  onClick={() => onChangeMode(mode)}
                  sx={{
                    minWidth: 0,
                    height: 26,
                    px: 1.6,
                    py: 0,
                    borderRadius: '999px',
                    textTransform: 'capitalize',
                    fontSize: '0.8rem',
                    fontWeight: active ? 620 : 500,
                    color: active
                      ? 'var(--text-primary)'
                      : 'var(--text-secondary)',
                    background: active ? 'var(--glass-lens)' : 'transparent',
                    boxShadow: active
                      ? 'var(--glass-rim), 0 2px 8px -2px rgba(0, 0, 0, 0.18)'
                      : 'none',
                    '&:hover': {
                      background: active ? 'var(--glass-lens)' : 'transparent',
                      color: 'var(--text-primary)',
                    },
                  }}
                >
                  {t(`proxies.page.modes.${mode}`)}
                </Button>
              )
            })}
          </Box>

          <Button
            size="small"
            variant={isChainMode ? 'contained' : 'outlined'}
            onClick={onToggleChainMode}
            sx={{ ml: 1 }}
            startIcon={
              isChainMode ? (
                <LanRounded fontSize="small" />
              ) : (
                <LanOutlined fontSize="small" />
              )
            }
          >
            {t('proxies.page.actions.toggleChain')}
          </Button>
        </MoreControls>
      }
    >
      {!isChainMode && !current && profiles && !profileError && (
        <Box
          sx={{
            mx: 2,
            mt: 1.25,
            mb: 0.75,
            px: 1.75,
            py: 1,
            borderRadius: '10px',
            bgcolor: 'var(--surface-panel)',
            border: '1px solid var(--hairline)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
          }}
        >
          <Typography color="text.secondary" variant="body2">
            {t('proxies.page.hint.noProfile')}
          </Typography>
          <Button
            size="small"
            variant="contained"
            component={Link}
            to={navigationItems.profiles.path}
          >
            {t('home.page.daily.profile')}
          </Button>
        </Box>
      )}
      {!isChainMode && current?.uid && curMode === 'rule' && (
        <Box sx={{ pt: 1.25 }}>
          <SmartRoutePanel key={current.uid} profile={current.uid} />
        </Box>
      )}
      <Box sx={{ flex: 1, minHeight: 0 }}>
        <ProxyGroups
          mode={curMode ?? 'rule'}
          isChainMode={isChainMode}
          chainConfigData={chainConfigData}
          onExitChainMode={onExitChainMode}
        />
      </Box>
      <BaseDialog
        open={chainConfirmOpen}
        title={t('proxies.page.actions.toggleChain')}
        okBtn={t('proxies.page.chain.confirmEnable')}
        cancelBtn={t('proxies.page.chain.keepDisabled')}
        contentSx={{ width: { xs: 320, sm: 420 } }}
        onCancel={() => setChainConfirmOpen(false)}
        onClose={() => setChainConfirmOpen(false)}
        onOk={() => {
          setChainConfirmOpen(false)
          applyChainMode(true)
        }}
      >
        <Typography variant="body2">{chainWarning}</Typography>
      </BaseDialog>
    </BasePage>
  )
}

export default ProxyPage
