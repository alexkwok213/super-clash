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
  LightModeRounded,
  RouteOutlined,
  SearchRounded,
  SettingsOutlined,
  SubjectOutlined,
} from '@mui/icons-material'
import { Box, Dialog, InputBase, Typography } from '@mui/material'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { ApplicationIcon } from '@/components/network/application-icon'
import { routeSearchText } from '@/components/network/network-route-rows'
import {
  buildWebsiteViews,
  type EnrichedRouteRow,
} from '@/components/network/routing-view-model'
import { useDesktopConnection } from '@/hooks/use-desktop-connection'
import { useProfiles } from '@/hooks/use-profiles'
import {
  summarizeActivity,
  useRouteDirectory,
} from '@/hooks/use-route-directory'
import { useVerge } from '@/hooks/use-verge'
import { navigationItems, settingsTabs } from '@/pages/_navigation-meta'
import { entry_lightweight_mode } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { customGroupsWorkbenchPath } from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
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
      if (event.isComposing || event.repeat || event.defaultPrevented) return
      if (
        !open &&
        document.querySelector('.MuiModal-root:not([aria-hidden="true"])')
      )
        return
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
  }, [open])

  if (!open) return null
  return <CommandPaletteDialog onClose={close} />
}

const CommandPaletteDialog = ({ onClose: close }: { onClose: () => void }) => {
  const { t } = useTranslation()
  const mode = useThemeMode()
  const navigate = useNavigate()
  const { patchVerge } = useVerge()
  const {
    connected,
    mode: accessMode,
    pending,
    starting,
    setConnection,
  } = useDesktopConnection()

  const { current } = useProfiles()
  const {
    appCards,
    adapters,
    connections,
    effectiveRules,
    routesData,
    routingDefaults,
  } = useRouteDirectory(true)
  const listRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const items = useMemo<CommandItem[]>(() => {
    const go = (path: string) => () => {
      close()
      void navigate(path)
    }

    return [
      {
        id: 'nav-home',
        title: '总览',
        subtitle: '连接控制、活跃应用与实时吞吐 · ⌘1',
        keywords: 'home overview 总览 首页 连接',
        group: 'navigate',
        icon: <HomeOutlined fontSize="small" />,
        run: go(navigationItems.home.path),
      },
      {
        id: 'nav-apps',
        title: '分流 · 应用',
        subtitle: '按应用精细控制分流策略 · ⌘2',
        keywords: 'applications apps 应用 联网 分流',
        group: 'navigate',
        icon: <AppsRounded fontSize="small" />,
        run: go(navigationItems.applications.path),
      },
      {
        id: 'nav-websites',
        title: '分流 · 网站',
        subtitle: '按网站域名指定线路',
        keywords: 'websites domains 网站 域名 分流',
        group: 'navigate',
        icon: <LanguageRounded fontSize="small" />,
        run: go(navigationItems.websites.path),
      },
      {
        id: 'nav-proxies',
        title: '线路 · 全部线路',
        subtitle: '切换节点、代理模式与延迟测速',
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
        id: 'nav-dashboard',
        title: '线路 · 线路检测',
        subtitle: '检测订阅线路、查看服务结果与管理组合 · ⌘3',
        keywords: 'dashboard insights 洞察 测速 解锁 数据 看板',
        group: 'navigate',
        icon: <BarChartRounded fontSize="small" />,
        run: go(navigationItems.dashboard.path),
      },
      {
        id: 'nav-groups',
        title: '线路 · 我的组合',
        subtitle: '管理自动选线与备用线路',
        keywords: 'groups 组合 自动 最快 备用 组',
        group: 'navigate',
        icon: <RouteOutlined fontSize="small" />,
        run: go(customGroupsWorkbenchPath),
      },
      {
        id: 'nav-connections',
        title: '活动 · 实时连接',
        subtitle: '查看实时连接与命中规则 · ⌘4',
        keywords: 'connections 实时 连接 会话',
        group: 'navigate',
        icon: <LanguageRounded fontSize="small" />,
        run: go(navigationItems.connections.path),
      },
      {
        id: 'nav-rules',
        title: '活动 · 路由规则',
        subtitle: '检查路由匹配规则',
        keywords: 'rules 规则 路由',
        group: 'navigate',
        icon: <ForkRightOutlined fontSize="small" />,
        run: go(navigationItems.rules.path),
      },
      {
        id: 'nav-logs',
        title: '活动 · 内核日志',
        subtitle: '查看内核实时日志流',
        keywords: 'logs 日志 调试',
        group: 'navigate',
        icon: <SubjectOutlined fontSize="small" />,
        run: go(navigationItems.logs.path),
      },
      ...settingsTabs.map(({ label, path, keywords }) => ({
        id: path,
        title: `设置 · ${label}`,
        subtitle: keywords,
        keywords: 'settings preferences 设置 偏好',
        group: 'navigate' as const,
        icon: <SettingsOutlined fontSize="small" />,
        run: go(path),
      })),
      ...(!pending && (connected || (current && !starting))
        ? [
            {
              id: 'toggle-connection',
              title: connected ? '断开网络接管' : '连接',
              subtitle: accessMode === 'tun' ? 'TUN' : '系统代理',
              keywords: 'proxy system tun 代理 开启 关闭 connect disconnect',
              group: 'action' as const,
              icon: <BoltRounded fontSize="small" />,
              run: async () => {
                close()
                await setConnection(connected ? null : accessMode).catch(
                  showNotice.error,
                )
              },
            },
          ]
        : []),
      {
        id: 'toggle-theme',
        title: mode === 'dark' ? '切换浅色外观' : '切换深色外观',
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
        subtitle: '在浏览器中查看 Clash Verge Rev 上游文档',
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
    ]
  }, [
    accessMode,
    current,
    connected,
    pending,
    starting,
    setConnection,
    close,
    mode,
    navigate,
    patchVerge,
    t,
  ])

  const filtered = useMemo(() => {
    const q = routeSearchText(query)
    if (!q) return items
    const commands = items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.subtitle?.toLowerCase().includes(q) ?? false) ||
        item.keywords.toLowerCase().includes(q),
    )
    const { serviceRows, liveCaptureRows } = buildWebsiteViews(
      routesData?.presets,
      effectiveRules,
      connections,
      routingDefaults,
      routesData?.resolved_smart_rules,
    )
    const results: CommandItem[] = []
    const matchRow = (row: EnrichedRouteRow) => {
      const app = row.selector?.kind === 'application'
      const matches = (value: string) => value.toLowerCase().includes(q)
      const host =
        !app && row.subdomains?.find((sub) => matches(sub.name))?.name
      if (!matches(row.name) && !row.siteDomains?.some(matches) && !host) return
      const focusedHost = host && !matches(row.name) ? host : undefined
      const active = focusedHost
        ? row.connections.filter(
            ({ metadata }) => metadata.host === focusedHost,
          )
        : row.connections
      results.push({
        id: (app ? 'app-' : 'site-') + row.key,
        title: focusedHost ?? row.name,
        subtitle: active.length
          ? summarizeActivity({ ...row, connections: active }, adapters)
          : '暂无活跃连接 · 查看分流设置',
        keywords: '',
        group: 'navigate',
        badge: app ? '应用' : '网站',
        icon: app ? (
          <ApplicationIcon
            size={22}
            iconPng={row.installed?.iconPng}
            fallbackName={row.name}
          />
        ) : (
          <LanguageRounded fontSize="small" />
        ),
        run: () => {
          close()
          void navigate(
            app
              ? navigationItems.applications.path
              : navigationItems.websites.path,
            {
              state: { inspect: row.key, host: focusedHost },
            },
          )
        },
      })
    }
    for (const row of appCards) if (row.selector) matchRow(row)
    for (const row of serviceRows) matchRow(row)
    for (const row of liveCaptureRows) matchRow(row)
    return [
      ...results.sort(
        (a, b) =>
          Number(b.title.toLowerCase() === q) -
          Number(a.title.toLowerCase() === q),
      ),
      ...commands,
    ]
  }, [
    items,
    query,
    appCards,
    routesData,
    effectiveRules,
    connections,
    routingDefaults,
    adapters,
    close,
    navigate,
  ])

  const safeIndex =
    filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1)

  useEffect(() => {
    listRef.current?.children[safeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [safeIndex, query])

  const handleInputKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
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
    } else if (event.key === 'Enter' && !event.repeat && filtered[safeIndex]) {
      event.preventDefault()
      void filtered[safeIndex].run()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  const isLight = mode === 'light'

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
              ? 'rgba(0, 0, 0, 0.16)'
              : 'rgba(0, 0, 0, 0.52)',
          },
        },
        container: { sx: { alignItems: 'flex-start' } },
        paper: {
          sx: {
            borderRadius: '20px',
            overflow: 'hidden',
            mt: 'clamp(48px, 13vh, 132px)',
            maxHeight: '78vh',
            bgcolor: isLight
              ? 'rgba(252, 253, 255, 0.78)'
              : 'rgba(20, 24, 36, 0.76)',
            backdropFilter: 'var(--glass-blur-heavy)',
            WebkitBackdropFilter: 'var(--glass-blur-heavy)',
            border: '1px solid var(--hairline)',
            boxShadow: isLight
              ? 'var(--glass-rim), 0 24px 64px -16px rgba(15, 23, 42, 0.24)'
              : 'var(--glass-rim), 0 28px 72px -16px rgba(0, 0, 0, 0.78)',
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
          py: 1.5,
          borderBottom: '1px solid var(--hairline)',
        }}
      >
        <SearchRounded sx={{ color: 'var(--text-secondary)', fontSize: 20 }} />
        <InputBase
          autoFocus
          inputProps={{ 'aria-label': '搜索应用、网站或操作' }}
          fullWidth
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={handleInputKeyDown}
          placeholder="搜索应用、网站或操作…"
          sx={{
            fontSize: '0.95rem',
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
            color: 'var(--text-secondary)',
            border: '1px solid var(--hairline)',
            fontFamily: 'inherit',
          }}
        >
          ESC
        </Box>
      </Box>

      <Box ref={listRef} sx={{ maxHeight: 380, overflowY: 'auto', p: 1 }}>
        {filtered.length === 0 ? (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ py: 4, textAlign: 'center' }}
          >
            没有匹配的应用、网站或操作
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
                onMouseMove={() => setActiveIndex(idx)}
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
                  py: 1,
                  borderRadius: '12px',
                  cursor: 'pointer',
                  transition: 'background-color 0.14s ease',
                  bgcolor: active ? 'var(--surface-hover)' : 'transparent',
                  boxShadow: active ? 'var(--glass-rim)' : 'none',
                }}
              >
                <Box
                  component="span"
                  sx={{
                    width: 30,
                    height: 30,
                    borderRadius: '8px',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    color: active
                      ? 'var(--primary-main)'
                      : 'var(--text-secondary)',
                    bgcolor: 'var(--surface-subtle)',
                  }}
                >
                  {item.icon}
                </Box>
                <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
                  <Typography
                    component="span"
                    sx={{
                      display: 'block',
                      fontSize: '0.88rem',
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
                        fontSize: '0.75rem',
                        color: 'var(--text-secondary)',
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
                      fontSize: '0.73rem',
                      fontWeight: 580,
                      px: 1,
                      py: 0.25,
                      borderRadius: '999px',
                      color:
                        item.badge === '已开启'
                          ? 'var(--status-ok)'
                          : 'var(--text-secondary)',
                      bgcolor: 'var(--surface-subtle)',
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
