import {
  AppsRounded,
  BarChartRounded,
  BoltRounded,
  CloudOutlined,
  DarkModeRounded,
  ForkRightOutlined,
  HelpOutlineRounded,
  HistoryEduOutlined,
  HomeOutlined,
  LanguageRounded,
  LanOutlined,
  LightModeRounded,
  RouteOutlined,
  SearchRounded,
  SettingsOutlined,
  SubjectOutlined,
} from '@mui/icons-material'
import { Box, Dialog, InputBase, Typography, useTheme } from '@mui/material'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'

import { usePageNavigation } from '@/hooks/use-page-navigation'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { navigationItems } from '@/pages/_navigation-meta'
import {
  useAppRefreshers,
  useClashConfigData,
} from '@/providers/app-data-context'
import { entry_lightweight_mode } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { requestService } from '@/services/service-request'
import { useThemeMode } from '@/services/states'
import { openExternalUrl } from '@/utils/open-external-url'

import { OPEN_COMMAND_PALETTE_EVENT } from './command-palette-events'

interface CommandItem {
  id: string
  title: string
  subtitle?: string
  keywords: string
  group: 'action' | 'navigate'
  icon: ReactNode
  badge?: string
  run: () => void | Promise<void>
}

export const CommandPalette = () => {
  const [open, setOpen] = useState(false)

  const close = useCallback(() => {
    setOpen(false)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((prev) => !prev)
      }
    }
    const onOpenEvent = () => {
      setOpen(true)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenEvent)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenEvent)
    }
  }, [])

  if (!open) return null
  return <CommandPaletteDialog onClose={close} />
}

const CommandPaletteDialog = ({ onClose: close }: { onClose: () => void }) => {
  const { t } = useTranslation()
  const theme = useTheme()
  const mode = useThemeMode()
  const navigate = usePageNavigation()
  const { patchVerge } = useVerge()
  const { clashConfig } = useClashConfigData()
  const { refreshClashConfig } = useAppRefreshers()
  const { indicator: systemProxyEnabled, toggleSystemProxy } =
    useSystemProxyState()
  const { runState, isTunModeAvailable } = useSystemState()

  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const tunEnabled = Boolean(clashConfig?.tun?.enable)
  const stopped = runState.mode === 'NotRunning'

  const items = useMemo<CommandItem[]>(() => {
    const go = (path: string) => () => {
      close()
      navigate(path)
    }

    return [
      {
        id: 'toggle-sysproxy',
        title: systemProxyEnabled ? '关闭系统代理' : '开启系统代理',
        subtitle: t('settings.sections.proxyControl.fields.systemProxy'),
        keywords: 'proxy system 代理 开启 关闭 connect disconnect',
        group: 'action',
        icon: <BoltRounded fontSize="small" />,
        badge: systemProxyEnabled ? '已开启' : '已关闭',
        run: async () => {
          close()
          if (!systemProxyEnabled && stopped) {
            showNotice.error('settings.feedback.errors.sysproxy.coreNotReady')
            return
          }
          await toggleSystemProxy(!systemProxyEnabled).catch(showNotice.error)
        },
      },
      {
        id: 'toggle-tun',
        title: tunEnabled ? '关闭增强模式 (TUN)' : '开启增强模式 (TUN)',
        subtitle: t('settings.sections.proxyControl.fields.tunMode'),
        keywords: 'tun virtual nic 虚拟网卡 增强 模式',
        group: 'action',
        icon: <LanOutlined fontSize="small" />,
        badge: tunEnabled ? '已开启' : '已关闭',
        run: async () => {
          close()
          const target = !tunEnabled
          if (target && !isTunModeAvailable) {
            requestService({
              reason: 'tunNeedsService',
              restore: { enable_tun_mode: target },
            })
            return
          }
          try {
            await patchVerge({ enable_tun_mode: target })
          } finally {
            await refreshClashConfig().catch(() => {})
          }
        },
      },
      {
        id: 'toggle-theme',
        title:
          mode === 'dark' ? '切换至浅色液态玻璃外观' : '切换至暗夜精密外观',
        subtitle: mode === 'dark' ? 'Light Mode' : 'Dark Mode',
        keywords: 'theme dark light 主题 浅色 深色 暗夜 外观',
        group: 'action',
        icon:
          mode === 'dark' ? (
            <LightModeRounded fontSize="small" />
          ) : (
            <DarkModeRounded fontSize="small" />
          ),
        run: async () => {
          close()
          await patchVerge({
            theme_mode: mode === 'dark' ? 'light' : 'dark',
          }).catch(showNotice.error)
        },
      },
      {
        id: 'lightweight',
        title: t('home.page.tooltips.lightweightMode'),
        subtitle: '关闭主窗口，仅在后台与菜单栏运行',
        keywords: 'lightweight 轻量 后台 隐身',
        group: 'action',
        icon: <HistoryEduOutlined fontSize="small" />,
        run: () => {
          close()
          void mutate(() => entry_lightweight_mode(), {
            id: 'entry-lightweight-mode',
          }).catch(() => {})
        },
      },
      {
        id: 'manual',
        title: t('home.page.tooltips.manual'),
        subtitle: '在浏览器中查看在线文档',
        keywords: 'manual docs help 手册 帮助 文档',
        group: 'action',
        icon: <HelpOutlineRounded fontSize="small" />,
        run: () => {
          close()
          void openExternalUrl(
            'https://clash-verge-rev.github.io/index.html',
          ).catch(showNotice.error)
        },
      },
      {
        id: 'nav-home',
        title: t(navigationItems.home.label),
        subtitle: '核心连接控制与实时状态',
        keywords: 'home overview 首页 连接',
        group: 'navigate',
        icon: <HomeOutlined fontSize="small" />,
        run: go(navigationItems.home.path),
      },
      {
        id: 'nav-proxies',
        title: t(navigationItems.proxies.label),
        subtitle: '切换节点与延迟测速',
        keywords: 'proxies nodes 线路 节点 测速',
        group: 'navigate',
        icon: <RouteOutlined fontSize="small" />,
        run: go(navigationItems.proxies.path),
      },
      {
        id: 'nav-profiles',
        title: t('home.page.daily.profile'),
        subtitle: '管理与更新订阅配置',
        keywords: 'profiles subscription 订阅 配置',
        group: 'navigate',
        icon: <CloudOutlined fontSize="small" />,
        run: go(navigationItems.profiles.path),
      },
      {
        id: 'nav-apps',
        title: t(navigationItems.applications.label),
        subtitle: '按应用精细控制分流策略',
        keywords: 'applications apps 应用 联网 分流',
        group: 'navigate',
        icon: <AppsRounded fontSize="small" />,
        run: go(navigationItems.applications.path),
      },
      {
        id: 'nav-websites',
        title: t(navigationItems.websites.label),
        subtitle: '按网站域名指定线路',
        keywords: 'websites domains 网站 域名 分流',
        group: 'navigate',
        icon: <LanguageRounded fontSize="small" />,
        run: go(navigationItems.websites.path),
      },
      {
        id: 'nav-dashboard',
        title: t(navigationItems.dashboard.label),
        subtitle: '流量洞察与趋势图表',
        keywords: 'dashboard insights 数据 看板 流量',
        group: 'navigate',
        icon: <BarChartRounded fontSize="small" />,
        run: go(navigationItems.dashboard.path),
      },
      {
        id: 'nav-connections',
        title: t(navigationItems.connections.label),
        subtitle: '查看实时活跃网络会话',
        keywords: 'connections 实时 连接 会话',
        group: 'navigate',
        icon: <LanguageRounded fontSize="small" />,
        run: go(navigationItems.connections.path),
      },
      {
        id: 'nav-rules',
        title: t(navigationItems.rules.label),
        subtitle: '检查路由匹配规则',
        keywords: 'rules 规则 路由',
        group: 'navigate',
        icon: <ForkRightOutlined fontSize="small" />,
        run: go(navigationItems.rules.path),
      },
      {
        id: 'nav-logs',
        title: t(navigationItems.logs.label),
        subtitle: '查看内核实时日志流',
        keywords: 'logs 日志 调试',
        group: 'navigate',
        icon: <SubjectOutlined fontSize="small" />,
        run: go(navigationItems.logs.path),
      },
      {
        id: 'nav-settings',
        title: t(navigationItems.settings.label),
        subtitle: '偏好设置、外观与内核管理',
        keywords: 'settings preferences 设置 偏好',
        group: 'navigate',
        icon: <SettingsOutlined fontSize="small" />,
        run: go(navigationItems.settings.path),
      },
    ]
  }, [
    close,
    isTunModeAvailable,
    mode,
    navigate,
    patchVerge,
    refreshClashConfig,
    stopped,
    systemProxyEnabled,
    t,
    toggleSystemProxy,
    tunEnabled,
  ])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.subtitle?.toLowerCase().includes(q) ?? false) ||
        item.keywords.toLowerCase().includes(q),
    )
  }, [items, query])

  const safeIndex =
    filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1)

  const handleInputKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) =>
        filtered.length === 0 ? 0 : (prev + 1) % filtered.length,
      )
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) =>
        filtered.length === 0
          ? 0
          : (prev - 1 + filtered.length) % filtered.length,
      )
    } else if (event.key === 'Enter' && filtered[safeIndex]) {
      event.preventDefault()
      void filtered[safeIndex].run()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  const isLight = theme.palette.mode === 'light'

  return (
    <Dialog
      open
      onClose={close}
      maxWidth="sm"
      fullWidth
      slotProps={{
        backdrop: {
          sx: {
            backdropFilter: 'blur(6px)',
            backgroundColor: isLight
              ? 'rgba(15, 23, 42, 0.18)'
              : 'rgba(0, 0, 0, 0.55)',
          },
        },
        paper: {
          sx: {
            borderRadius: '18px',
            overflow: 'hidden',
            mt: '-12vh',
            border: `1px solid ${
              isLight
                ? 'rgba(255, 255, 255, 0.85)'
                : 'rgba(255, 255, 255, 0.12)'
            }`,
            boxShadow: isLight
              ? '0 24px 64px -16px rgba(15, 23, 42, 0.22)'
              : '0 28px 72px -12px rgba(0, 0, 0, 0.72)',
          },
        },
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          px: 2.25,
          py: 1.75,
          borderBottom: '1px solid var(--divider-color)',
        }}
      >
        <SearchRounded sx={{ color: 'text.secondary', fontSize: 22 }} />
        <InputBase
          autoFocus
          fullWidth
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={handleInputKeyDown}
          placeholder="搜索页面、切换代理、外观或工具…"
          sx={{
            fontSize: '0.98rem',
            fontWeight: 450,
          }}
        />
        <Box
          component="kbd"
          sx={{
            px: 0.9,
            py: 0.25,
            borderRadius: '6px',
            fontSize: '0.72rem',
            color: 'text.secondary',
            border: '1px solid var(--divider-color)',
            fontFamily: 'inherit',
          }}
        >
          ESC
        </Box>
      </Box>

      <Box sx={{ maxHeight: 380, overflowY: 'auto', p: 1 }}>
        {filtered.length === 0 ? (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ py: 4, textAlign: 'center' }}
          >
            没有找到匹配的命令
          </Typography>
        ) : (
          filtered.map((item, idx) => {
            const active = idx === safeIndex
            return (
              <Box
                key={item.id}
                component="button"
                type="button"
                onFocus={() => setActiveIndex(idx)}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => void item.run()}
                sx={{
                  width: '100%',
                  border: 0,
                  font: 'inherit',
                  color: 'inherit',
                  textAlign: 'start',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.5,
                  px: 1.5,
                  py: 1.1,
                  borderRadius: '11px',
                  cursor: 'pointer',
                  transition: 'background 0.14s ease',
                  bgcolor: active
                    ? isLight
                      ? 'rgba(16, 185, 129, 0.11)'
                      : 'rgba(52, 211, 153, 0.14)'
                    : 'transparent',
                }}
              >
                <Box
                  component="span"
                  sx={{
                    width: 32,
                    height: 32,
                    borderRadius: '9px',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    color: active
                      ? isLight
                        ? '#059669'
                        : '#34d399'
                      : 'text.secondary',
                    bgcolor: isLight
                      ? 'rgba(15, 23, 42, 0.045)'
                      : 'rgba(255, 255, 255, 0.06)',
                  }}
                >
                  {item.icon}
                </Box>
                <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
                  <Typography
                    component="span"
                    sx={{
                      display: 'block',
                      fontSize: '0.9rem',
                      fontWeight: 550,
                      lineHeight: 1.25,
                    }}
                    noWrap
                  >
                    {item.title}
                  </Typography>
                  {item.subtitle && (
                    <Typography
                      component="span"
                      sx={{
                        display: 'block',
                        fontSize: '0.76rem',
                        color: 'text.secondary',
                        mt: 0.2,
                      }}
                      noWrap
                    >
                      {item.subtitle}
                    </Typography>
                  )}
                </Box>
                {item.badge && (
                  <Typography
                    component="span"
                    sx={{
                      fontSize: '0.74rem',
                      fontWeight: 600,
                      px: 1,
                      py: 0.25,
                      borderRadius: '999px',
                      color:
                        item.badge === '已开启'
                          ? isLight
                            ? '#059669'
                            : '#34d399'
                          : 'text.secondary',
                      bgcolor:
                        item.badge === '已开启'
                          ? isLight
                            ? 'rgba(16, 185, 129, 0.12)'
                            : 'rgba(52, 211, 153, 0.16)'
                          : isLight
                            ? 'rgba(0, 0, 0, 0.05)'
                            : 'rgba(255, 255, 255, 0.07)',
                    }}
                  >
                    {item.badge}
                  </Typography>
                )}
              </Box>
            )
          })
        )}
      </Box>
    </Dialog>
  )
}
