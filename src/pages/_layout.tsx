import { Paper, ThemeProvider } from '@mui/material'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { useCallback, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Outlet, useNavigate } from 'react-router'

import { BaseErrorBoundary } from '@/components/base'
import { CommandPalette } from '@/components/layout/command-palette'
import { NoticeManager } from '@/components/layout/notice-manager'
import { ServiceMigrationDialog } from '@/components/layout/service-migration-dialog'
import { SysproxyPrivilegeDialog } from '@/components/layout/sysproxy-privilege-dialog'
import { TopNavBar } from '@/components/layout/top-nav-bar'
import { WindowResizeHandles } from '@/components/layout/window-controller'
import { UpdateViewer } from '@/components/setting/mods/update-viewer'
import { useI18n } from '@/hooks/use-i18n'
import { supportsAppUpdates } from '@/hooks/use-update'
import { useVerge } from '@/hooks/use-verge'
import { useWindowDecorations } from '@/hooks/use-window'
import {
  consumePageOnRestore,
  type TrayPage,
  useEventBus,
} from '@/services/bus'
import {
  customGroupsWorkbenchPath,
  runningApplicationsQuery,
} from '@/services/network-routes'
import { handleNoticeMessage } from '@/services/notice-handlers'
import { useQuery } from '@/services/query-client'
import { useThemeMode } from '@/services/states'
import getSystem from '@/utils/get-system'

import {
  useCustomTheme,
  useLoadingOverlay,
  usePendingFailures,
} from './_layout/hooks'
import { navigationItems } from './_navigation-meta'

import 'dayjs/locale/ru'
import 'dayjs/locale/zh-cn'

dayjs.extend(relativeTime)

const OS = getSystem()

function ApplicationRunHistory() {
  useQuery({
    ...runningApplicationsQuery,
    enabled: OS === 'windows',
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
  })
  return null
}

const Layout = () => {
  const mode = useThemeMode()
  const { t } = useTranslation()
  const { theme } = useCustomTheme()
  const { verge } = useVerge()
  const { language } = verge ?? {}
  const { switchLanguage } = useI18n()
  const navigate = useNavigate()
  const themeReady = useMemo(() => Boolean(theme), [theme])
  const { decorated } = useWindowDecorations()

  useLoadingOverlay(themeReady)

  const handleNotice = useCallback(
    (payload: [string, string]) => {
      const [status, msg] = payload
      try {
        handleNoticeMessage(status, msg, t, navigate)
      } catch (error) {
        console.error('[通知处理] 失败:', error)
      }
    },
    [t, navigate],
  )

  const openTrayPage = useCallback(
    (page: TrayPage) => {
      void navigate(
        page === 'groups'
          ? customGroupsWorkbenchPath
          : page === 'lines'
            ? navigationItems.proxies.path
            : navigationItems.home.path,
      )
    },
    [navigate],
  )
  useEffect(() => {
    const requested = consumePageOnRestore()
    if (requested) openTrayPage(requested)
  }, [openTrayPage])
  useEventBus(handleNotice, openTrayPage)
  usePendingFailures()

  useEffect(() => {
    if (language) {
      dayjs.locale(language === 'zh' ? 'zh-cn' : language)
      switchLanguage(language)
    }
  }, [language, switchLanguage])

  if (!themeReady) {
    return (
      <div
        style={{
          width: '100vw',
          height: '100vh',
          background:
            OS === 'macos'
              ? 'transparent'
              : mode === 'light'
                ? '#F5F5F7'
                : '#0D0E11',
          transition: 'background 0.2s',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: mode === 'light' ? '#1D1D1F' : '#F5F5F7',
        }}
      ></div>
    )
  }

  return (
    <ThemeProvider theme={theme}>
      <ApplicationRunHistory />
      <CommandPalette />
      <NoticeManager position={verge?.notice_position} />
      <ServiceMigrationDialog />
      <SysproxyPrivilegeDialog />
      {supportsAppUpdates && <UpdateViewer />}
      <Paper
        square
        elevation={0}
        className={`${OS} layout`}
        onContextMenu={(e) => {
          if (
            OS === 'windows' &&
            !['input', 'textarea'].includes(
              e.currentTarget.tagName.toLowerCase(),
            ) &&
            !e.currentTarget.isContentEditable
          ) {
            e.preventDefault()
          }
        }}
        sx={[
          () => ({
            bgcolor: OS === 'macos' ? 'transparent' : 'var(--surface-canvas)',
          }),
          OS === 'linux'
            ? {
                borderRadius: '8px',
                width: '100vw',
                height: '100vh',
              }
            : {},
        ]}
      >
        {decorated === false && <WindowResizeHandles />}
        <TopNavBar />
        <div className="layout-content">
          <div className="the-content">
            <BaseErrorBoundary>
              <Outlet />
            </BaseErrorBoundary>
          </div>
        </div>
      </Paper>
    </ThemeProvider>
  )
}

export default Layout
