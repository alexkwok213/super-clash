import {
  ChevronRightRounded,
  CloseRounded,
  ExpandMoreRounded,
  PowerSettingsNewRounded,
  SearchRounded,
  VisibilityOffOutlined,
  VisibilityOutlined,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Drawer,
  IconButton,
  InputAdornment,
  TextField,
  Typography,
} from '@mui/material'
import { useInterval, useLockFn } from 'ahooks'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'

import { BaseErrorBoundary } from '@/components/base'
import { openCommandPalette } from '@/components/layout/command-palette-events'
import { ApplicationIcon } from '@/components/network/application-icon'
import {
  MainExitSwitcher,
  resolveMainExitView,
} from '@/components/network/main-exit-switcher'
import {
  countExits,
  lineLabel,
  targetLabel,
} from '@/components/network/route-options'
import { RoutePickerPopover } from '@/components/network/route-picker-popover'
import { useAppIcons } from '@/hooks/use-app-icons'
import { useDesktopConnection } from '@/hooks/use-desktop-connection'
import { useProfiles } from '@/hooks/use-profiles'
import {
  summarizeActivity,
  useRouteDirectory,
} from '@/hooks/use-route-directory'
import { useSpecularHandlers } from '@/hooks/use-specular-glass'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVisibility } from '@/hooks/use-visibility'
import {
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import {
  connectFirstSubscription,
  firstImportPending,
  subscriptionImportError,
} from '@/services/first-connection'
import {
  isConfigUpdateBusy,
  networkRouteError,
  nodeTestingPath,
  customGroupsWorkbenchPath,
} from '@/services/network-routes'
import getSystem from '@/utils/get-system'
import { isValidUrl } from '@/utils/network'
import parseTraffic from '@/utils/parse-traffic'

import brandIcon from '../../src-tauri/icons/super-clash.svg?url'

import { navigationItems } from './_navigation-meta'
import SubscriptionManager from './profiles'

import './home.scss'

const WAVE_POINTS = 32
function buildSmoothSparkPath(values: number[], width: number, height: number) {
  const max = Math.max(...values, 1024)
  const stepX = width / Math.max(values.length - 1, 1)
  const pts = values.map((v, i) => {
    const ratio = Math.min(1, Math.max(0.05, v / max))
    return {
      x: i * stepX,
      y: height - ratio * (height - 8) - 4,
    }
  })

  if (pts.length < 2) {
    return {
      line: `M 0 ${height - 4} L ${width} ${height - 4}`,
      area: '',
      last: { x: width, y: height - 4 },
    }
  }

  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i]
    const p1 = pts[i + 1]
    const cx = ((p0.x + p1.x) / 2).toFixed(1)
    line += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`
  }
  const area = `${line} L ${width} ${height} L 0 ${height} Z`
  return { line, area, last: pts[pts.length - 1] }
}

const LiveThroughput = memo(
  ({
    connected,
    onOpenConnections,
  }: {
    connected: boolean
    onOpenConnections: () => void
  }) => {
    const pageVisible = useVisibility()
    const {
      response: { data: traffic },
    } = useTrafficData({ enabled: pageVisible })
    const [history, setHistory] = useState<number[]>([])

    const down = traffic?.down ?? 0
    const up = traffic?.up ?? 0

    useEffect(() => {
      if (traffic === undefined) return
      const id = requestAnimationFrame(() => {
        setHistory((prev) => [...prev.slice(1 - WAVE_POINTS), down])
      })
      return () => cancelAnimationFrame(id)
    }, [down, traffic])

    const [downVal, downUnit] = parseTraffic(down)
    const [upVal, upUnit] = parseTraffic(up)
    const spark = buildSmoothSparkPath(
      history.length > 1 ? history : [down, down],
      280,
      40,
    )
    const strokeColor = connected ? 'var(--status-ok)' : 'var(--text-tertiary)'

    return (
      <button
        type="button"
        className="spatial-metric"
        onClick={onOpenConnections}
        title="查看实时连接"
      >
        <div className="spatial-metric__head">
          <span className="spatial-metric__label">实时下载</span>
          <span className="spatial-metric__sub">
            ↑ {upVal} {upUnit}/s
          </span>
        </div>
        <div className="spatial-metric__value">
          <span className="spatial-metric__value-main">
            <strong>{downVal}</strong>
            <span>{downUnit}/s</span>
          </span>
        </div>
        <svg
          className="spatial-metric__spark"
          viewBox="0 0 280 40"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient
              id="spatialSparkFill"
              x1="0%"
              y1="0%"
              x2="0%"
              y2="100%"
            >
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
            </linearGradient>
          </defs>
          {spark.area && <path d={spark.area} fill="url(#spatialSparkFill)" />}
          <path
            d={spark.line}
            fill="none"
            stroke={strokeColor}
            strokeWidth="1.75"
            strokeLinecap="round"
            style={{
              filter: connected
                ? 'drop-shadow(0 0 6px color-mix(in srgb, var(--status-ok) 55%, transparent))'
                : undefined,
            }}
          />
          {connected && (
            <circle
              cx={spark.last.x}
              cy={spark.last.y}
              r="2.8"
              fill={strokeColor}
            />
          )}
        </svg>
      </button>
    )
  },
)
LiveThroughput.displayName = 'LiveThroughput'

const HomePage = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const pageVisible = useVisibility()
  const specular = useSpecularHandlers()

  const { current, profiles, error, mutateProfiles } = useProfiles()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const managing = drawerOpen || pathname === navigationItems.profiles.path
  const setManaging = setDrawerOpen
  const [actionError, setActionError] = useState<unknown>(null)
  const [subscriptionUrl, setSubscriptionUrl] = useState('')
  const [importing, setImporting] = useState(false)
  const [reveal, setReveal] = useState(false)
  const [importError, setImportError] = useState<unknown>(null)
  const [routeMenuAnchor, setRouteMenuAnchor] = useState<HTMLElement | null>(
    null,
  )
  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const connection = useDesktopConnection()
  const { connected: isConnected, pending, tun: tunEnabled } = connection
  const { pendingProfile, setPendingProfile } = connection
  const setupProfile =
    current?.uid &&
    (pendingProfile === current.uid || pendingProfile === firstImportPending)
      ? current.uid
      : null
  const imported = setupProfile !== null

  const clashMode = clashConfig?.mode?.toLowerCase()
  const mainExit = useMemo(
    () => resolveMainExitView(proxyView, clashMode),
    [proxyView, clashMode],
  )
  const { appCards, adapters, connections, installedAppsLoading, routesData } =
    useRouteDirectory(pageVisible && connection.running)

  const liveApps = useMemo(() => {
    if (!connection.running) return []
    const candidates = appCards.filter(
      (row) =>
        row.selector?.kind === 'application' && row.connections.length > 0,
    )
    return [...candidates]
      .sort((a, b) => {
        const connDiff = b.connections.length - a.connections.length
        if (connDiff !== 0) return connDiff
        const ruleDiff =
          Number(Boolean(b.rule ?? b.groupRule ?? b.inheritedRule)) -
          Number(Boolean(a.rule ?? a.groupRule ?? a.inheritedRule))
        if (ruleDiff !== 0) return ruleDiff
        return a.name.localeCompare(b.name)
      })
      .slice(0, 5)
  }, [appCards, connection.running])

  const liveAppIconPaths = useMemo(
    () =>
      liveApps.flatMap((row) =>
        row.selector?.kind === 'application' && !row.installed?.iconPng
          ? [row.selector.value]
          : [],
      ),
    [liveApps],
  )
  const liveAppIcons = useAppIcons(
    liveAppIconPaths,
    pageVisible && !installedAppsLoading,
  )

  const hasProfiles = profiles?.items?.some(
    (item) => item.type === 'remote' || item.type === 'local',
  )
  const firstUse = Boolean(profiles && !error && !hasProfiles)

  const extra = current?.extra
  const expiry =
    extra?.expire && extra.expire > 0 ? new Date(extra.expire * 1000) : null
  const [now, setNow] = useState(Date.now)
  useInterval(
    () => setNow(Date.now()),
    expiry && pageVisible ? 60_000 : undefined,
  )
  const expired = expiry && expiry.getTime() <= now
  const expiryText = expiry
    ? expiry.toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
    : ''
  const exits = countExits(connections)
  const directCount = exits.find(([name]) => name === 'DIRECT')?.[1] ?? 0
  const proxyCount = exits.reduce(
    (count, [name, total]) =>
      !name ||
      /^(?:DIRECT|REJECT|REJECT-DROP|PASS|PASS-RULE|COMPATIBLE|GLOBAL)$/.test(
        name,
      ) ||
      name.startsWith('super-clash-adapter-')
        ? count
        : count + total,
    0,
  )
  const otherCount = connections.length - directCount - proxyCount
  const remainingBytes =
    extra && extra.total > 0
      ? Math.max(0, extra.total - extra.upload - extra.download)
      : undefined
  const remainingPercent =
    extra && extra.total > 0 && remainingBytes !== undefined
      ? Math.max(
          0,
          Math.min(100, Math.round((remainingBytes / extra.total) * 100)),
        )
      : undefined
  const totalLabel =
    extra && extra.total > 0
      ? `共 ${parseTraffic(extra.total).join(' ')}`
      : undefined

  const profileHeadline = error
    ? t('home.page.daily.profileError')
    : !profiles
      ? t('shared.statuses.loading')
      : remainingBytes !== undefined
        ? t('home.page.daily.remaining', {
            amount: parseTraffic(remainingBytes).join(' '),
          })
        : current
          ? t('home.page.daily.profileReady')
          : hasProfiles
            ? t('home.page.daily.profileChoose')
            : t('home.page.daily.profileEmpty')

  const openConnections = useCallback(() => {
    void navigate(navigationItems.connections.path)
  }, [navigate])

  const toggleConnection = async () => {
    setActionError(null)
    try {
      await connection.setConnection(isConnected ? null : connection.mode)
    } catch (reason) {
      setActionError(reason)
    }
  }

  const importAndConnect = useLockFn(async () => {
    const url = subscriptionUrl.trim()
    if (!imported && !isValidUrl(url)) {
      setImportError(new Error(t('profiles.page.feedback.errors.invalidUrl')))
      return
    }
    setImporting(true)
    setImportError(null)
    try {
      await connectFirstSubscription(
        setupProfile ? { profile: setupProfile } : { url },
        (uid) => {
          setPendingProfile(uid)
          setSubscriptionUrl('')
        },
        (profile) => connection.setConnection(connection.mode, profile),
        () => setPendingProfile(firstImportPending),
      )
    } catch (reason) {
      setImportError(subscriptionImportError(networkRouteError(reason)))
    } finally {
      setImporting(false)
    }
  })

  const needsSelection = Boolean(profiles && hasProfiles && !current && !error)
  const showSetup =
    (firstUse || imported || needsSelection || Boolean(error) || !profiles) &&
    !isConnected
  const bypass = clashMode === 'global' || clashMode === 'direct'
  const accessName = connection.mode === 'tun' ? 'TUN' : '系统代理'
  const busyError = isConfigUpdateBusy(actionError)

  return (
    <BaseErrorBoundary>
      <div className="spatial-page">
        <main className="spatial-inner" data-setup={Boolean(showSetup)}>
          <section
            className="spatial-stage specular-glass"
            aria-label="网络连接"
            data-connected={isConnected}
            data-tun={tunEnabled}
            {...specular}
          >
            <div className="spatial-stage__content">
              {showSetup ? (
                <div className="spatial-setup">
                  <img src={brandIcon} width="62" height="62" alt="" />
                  <h1>
                    {error
                      ? '无法读取订阅'
                      : !profiles
                        ? '正在读取订阅…'
                        : needsSelection
                          ? '选择要使用的订阅'
                          : imported
                            ? '订阅已导入'
                            : '连接 Super Clash'}
                  </h1>
                  {error ? (
                    <Button onClick={() => void mutateProfiles()}>
                      重新读取
                    </Button>
                  ) : needsSelection ? (
                    <>
                      <p>已有订阅可以使用。选择一个订阅，再返回这里连接。</p>
                      <Button
                        variant="contained"
                        onClick={() => setManaging(true)}
                      >
                        选择订阅
                      </Button>
                    </>
                  ) : (
                    profiles && (
                      <>
                        <p>
                          {imported
                            ? '可以直接重试连接，无需再次导入。'
                            : '粘贴服务商提供的订阅链接，导入后自动连接。'}
                        </p>
                        <Box
                          component="form"
                          className="spatial-stage__dock"
                          onSubmit={(event) => {
                            event.preventDefault()
                            void importAndConnect()
                          }}
                        >
                          {!imported && (
                            <TextField
                              label="订阅链接"
                              value={subscriptionUrl}
                              placeholder="https://…"
                              type={reveal ? 'text' : 'password'}
                              autoComplete="off"
                              size="small"
                              fullWidth
                              disabled={importing}
                              slotProps={{
                                htmlInput: {
                                  spellCheck: false,
                                  autoCapitalize: 'none',
                                },
                                input: {
                                  endAdornment: (
                                    <InputAdornment position="end">
                                      <IconButton
                                        size="small"
                                        edge="end"
                                        aria-label={
                                          reveal
                                            ? '隐藏订阅链接'
                                            : '显示订阅链接'
                                        }
                                        onClick={() => setReveal(!reveal)}
                                      >
                                        {reveal ? (
                                          <VisibilityOffOutlined fontSize="small" />
                                        ) : (
                                          <VisibilityOutlined fontSize="small" />
                                        )}
                                      </IconButton>
                                    </InputAdornment>
                                  ),
                                },
                              }}
                              onChange={(event) => {
                                setSubscriptionUrl(event.target.value)
                                setImportError(null)
                              }}
                            />
                          )}
                          <button
                            type="submit"
                            className="spatial-power-btn"
                            disabled={
                              importing ||
                              pending ||
                              connection.starting ||
                              (!imported && !subscriptionUrl.trim())
                            }
                          >
                            {importing
                              ? '正在准备连接…'
                              : imported
                                ? '重试连接'
                                : '导入并连接'}
                          </button>
                        </Box>
                        {Boolean(importError) && (
                          <Alert severity="error">
                            {networkRouteError(importError)}
                          </Alert>
                        )}
                        <div className="spatial-setup__instructions">
                          <span>
                            {connection.mode === 'tun'
                              ? '使用 TUN 接管网络，首次连接可能需要系统授权。'
                              : '使用系统代理连接，部分应用可能绕过代理。'}
                          </span>
                          <Link to={navigationItems.settings.path}>
                            更改接入方式
                          </Link>
                        </div>
                        <Button size="small" onClick={() => setManaging(true)}>
                          {imported ? '管理订阅' : '从文件导入或手动新建'}
                        </Button>
                      </>
                    )
                  )}
                </div>
              ) : (
                <>
                  <div className="spatial-stage__identity">
                    <span
                      className="spatial-stage__core-dot"
                      data-connected={isConnected}
                      data-pending={
                        pending || connection.starting || connection.readError
                      }
                      aria-hidden="true"
                    />
                    <h1 className="spatial-stage__title" aria-live="polite">
                      {!isConnected &&
                      connection.running &&
                      !pending &&
                      !connection.starting &&
                      !connection.readError
                        ? '未连接'
                        : connection.status}
                    </h1>
                    <Link
                      className="spatial-stage__secondary"
                      to={navigationItems.settings.path}
                    >
                      {tunEnabled &&
                      connection.systemProxy === false &&
                      !connection.readError &&
                      !pending
                        ? '未使用系统代理'
                        : !isConnected
                          ? `下次使用 ${accessName}`
                          : '接入设置'}
                    </Link>
                    <button
                      type="button"
                      className={`spatial-power-btn${isConnected ? ' is-connected' : ''}`}
                      disabled={
                        pending || (!isConnected && connection.starting)
                      }
                      onClick={() => void toggleConnection()}
                    >
                      <PowerSettingsNewRounded sx={{ fontSize: 17 }} />
                      {isConnected ? '断开' : '连接'}
                    </button>
                  </div>
                  {connection.running ? (
                    <div className="spatial-stage__route-row">
                      {clashMode !== 'direct' && (
                        <button
                          type="button"
                          className="spatial-route-pill"
                          aria-haspopup="dialog"
                          aria-expanded={Boolean(routeMenuAnchor)}
                          onClick={(event) =>
                            setRouteMenuAnchor(
                              routeMenuAnchor ? null : event.currentTarget,
                            )
                          }
                        >
                          <span className="spatial-route-pill__origin">
                            {clashMode === 'global' ? '全局线路' : '默认线路'}
                          </span>
                          <span
                            className="spatial-route-pill__arrow"
                            aria-hidden="true"
                          >
                            →
                          </span>
                          <span className="spatial-route-pill__target">
                            {mainExit.headlineLabel ??
                              t('home.page.daily.routeHint')}
                          </span>
                          <ExpandMoreRounded className="spatial-route-pill__chevron" />
                        </button>
                      )}
                      <Button
                        component={Link}
                        size="small"
                        to={nodeTestingPath}
                      >
                        检测线路
                      </Button>
                      <Link
                        className="spatial-mode"
                        data-bypass={bypass}
                        to={navigationItems.proxies.path}
                      >
                        {bypass
                          ? (clashMode === 'direct' ? '全局直连' : '全局代理') +
                            ' · 分流已暂停'
                          : clashMode === 'rule' && routesData?.active === true
                            ? '规则分流'
                            : '查看代理模式'}
                        <ChevronRightRounded sx={{ fontSize: 15 }} />
                      </Link>
                    </div>
                  ) : (
                    !connection.starting && (
                      <div className="spatial-stage__route-row">
                        <Typography variant="body2" color="text.secondary">
                          内核启动后才能检测线路和查看实时连接。
                        </Typography>
                        <Button
                          size="small"
                          onClick={() =>
                            void connection.refresh().catch(() => {})
                          }
                        >
                          重新检查
                        </Button>
                        <Button
                          size="small"
                          component={Link}
                          to="/settings?tab=core"
                        >
                          内核设置
                        </Button>
                      </div>
                    )
                  )}
                </>
              )}

              {Boolean(connection.readError || actionError) && (
                <Alert
                  severity={busyError ? 'info' : 'error'}
                  sx={{ borderRadius: '14px' }}
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => {
                        if (connection.readError) {
                          void connection.refresh().catch(() => {})
                        } else {
                          void toggleConnection()
                        }
                      }}
                    >
                      {t('shared.actions.retry')}
                    </Button>
                  }
                >
                  {connection.readError
                    ? t('home.page.management.loadError')
                    : busyError
                      ? t('home.page.management.busy')
                      : networkRouteError(actionError) ||
                        t('home.page.management.failed')}
                </Alert>
              )}

              {!showSetup && (
                <div
                  className="spatial-stage__metrics"
                  data-running={connection.running}
                >
                  {connection.running && (
                    <>
                      {' '}
                      <LiveThroughput
                        connected={isConnected}
                        onOpenConnections={openConnections}
                      />
                      <button
                        type="button"
                        className="spatial-metric spatial-metric--routes"
                        onClick={openConnections}
                        title="查看每条连接的实际出口"
                      >
                        <div className="spatial-metric__head">
                          <span className="spatial-metric__label">
                            活跃连接
                          </span>
                          <ChevronRightRounded
                            sx={{
                              fontSize: 15,
                              color: 'var(--text-secondary)',
                            }}
                          />
                        </div>
                        <div className="spatial-metric__value">
                          <span className="spatial-metric__value-main">
                            <strong>{connections.length}</strong>
                            <span>条</span>
                          </span>
                        </div>
                        <div className="spatial-exits">
                          <span>直连 {directCount}</span>
                          <span>代理 {proxyCount}</span>
                          {otherCount > 0 && <span>其他 {otherCount}</span>}
                        </div>
                        <div className="spatial-fuel-track" aria-hidden="true">
                          {connections.length > 0 && (
                            <>
                              <i
                                style={{
                                  width: `${(100 * directCount) / connections.length}%`,
                                }}
                              />
                              <i
                                style={{
                                  width: `${(100 * proxyCount) / connections.length}%`,
                                }}
                              />
                            </>
                          )}
                        </div>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="spatial-metric spatial-metric--subscription"
                    onClick={() => setManaging(true)}
                  >
                    <div className="spatial-metric__head">
                      <span className="spatial-metric__label">
                        {current?.name &&
                        !/^[a-f0-9_-]{16,}$/i.test(current.name.trim())
                          ? current.name
                          : t('home.page.daily.profile')}
                      </span>
                      <span className="spatial-metric__sub">
                        <span>{t('home.page.daily.manage')}</span>
                        <ChevronRightRounded />
                      </span>
                    </div>
                    {remainingPercent !== undefined &&
                    remainingBytes !== undefined &&
                    !error ? (
                      <>
                        <div
                          className="spatial-metric__value spatial-metric__value--text"
                          title={profileHeadline}
                        >
                          <span className="spatial-metric__value-main">
                            <span>剩余</span>
                            <strong>
                              {parseTraffic(remainingBytes).join(' ')}
                            </strong>
                          </span>
                        </div>
                        <div
                          className="spatial-usage"
                          data-expired={Boolean(expired)}
                        >
                          <span>{totalLabel}</span>
                          {expiry && (
                            <span>
                              {expired ? '已到期' : expiryText + ' 到期'}
                            </span>
                          )}
                        </div>
                        <div className="spatial-fuel-track" aria-hidden="true">
                          <div
                            className="spatial-fuel-fill"
                            data-low={remainingPercent <= 15}
                            style={{ width: `${remainingPercent}%` }}
                          />
                        </div>
                      </>
                    ) : (
                      <span className="spatial-metric__description">
                        {profileHeadline}
                        {expiry && (
                          <span>
                            {expired ? ' · 已到期' : ` · ${expiryText} 到期`}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                </div>
              )}
            </div>
          </section>

          {!showSetup && (
            <section
              className="spatial-apps specular-glass"
              aria-label="正在联网的应用"
              {...specular}
            >
              <div className="spatial-section-head">
                <h2>正在联网的应用</h2>
                <button
                  type="button"
                  className="spatial-search"
                  onClick={openCommandPalette}
                >
                  <SearchRounded sx={{ fontSize: 16 }} />
                  搜索应用或网站
                  <kbd>{getSystem() === 'macos' ? '⌘K' : 'Ctrl K'}</kbd>
                </button>
                <Link to={navigationItems.applications.path}>
                  <span>管理全部</span>
                  <ChevronRightRounded />
                </Link>
              </div>

              {liveApps.length > 0 ? (
                <div className="spatial-app-list">
                  {liveApps.map((row) => {
                    const selector = row.selector
                    const liveExits = countExits(row.connections)
                    const path =
                      selector?.kind === 'application' ? selector.value : ''
                    const iconPng =
                      row.installed?.iconPng ??
                      (path ? liveAppIcons[path] : undefined)

                    return (
                      <Link
                        key={row.key}
                        className="spatial-app-row"
                        to={navigationItems.applications.path}
                        state={{ inspect: row.key }}
                      >
                        <div className="spatial-app-row__info">
                          <div className="spatial-app-row__icon-wrap">
                            <ApplicationIcon
                              size={30}
                              iconPng={iconPng}
                              fallbackName={row.name}
                            />
                            {row.connections.length > 0 && (
                              <span
                                className="spatial-app-row__active-badge"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <div className="spatial-app-row__text">
                            <span className="spatial-app-row__name">
                              {row.name}
                            </span>
                            <span className="spatial-app-row__meta">
                              {bypass || routesData?.active !== true
                                ? `${row.connections.length} 条连接`
                                : '默认 · ' +
                                  (row.effectiveTarget
                                    ? targetLabel(
                                        row.effectiveTarget,
                                        adapters,
                                        routesData.custom_smart_groups,
                                      )
                                    : '跟随订阅')}
                            </span>
                          </div>
                        </div>

                        <span
                          className="spatial-app-row__actions"
                          title={summarizeActivity(row, adapters)}
                        >
                          {liveExits.slice(0, 2).map(([line, count]) => (
                            <span key={line} data-direct={line === 'DIRECT'}>
                              <span>
                                {line ? lineLabel(line, adapters) : '未知出口'}
                              </span>
                              <b>{count} 条</b>
                            </span>
                          ))}
                          {liveExits.length > 2 && (
                            <small>+{liveExits.length - 2}</small>
                          )}
                        </span>
                        <ChevronRightRounded
                          fontSize="small"
                          aria-hidden="true"
                        />
                      </Link>
                    )
                  })}
                </div>
              ) : (
                <div className="spatial-apps-empty">
                  <span>
                    {installedAppsLoading
                      ? '正在读取应用列表…'
                      : isConnected
                        ? '打开网站或应用后，这里会显示实际出口'
                        : '连接后，可在这里查看每个应用的实际出口'}
                  </span>
                  <Button
                    size="small"
                    component={Link}
                    to={navigationItems.applications.path}
                  >
                    配置应用分流
                  </Button>
                </div>
              )}
            </section>
          )}
        </main>

        <RoutePickerPopover
          anchor={routeMenuAnchor}
          onClose={() => setRouteMenuAnchor(null)}
          placement="bottom-start"
        >
          <MainExitSwitcher
            variant="popover"
            onManageCustomGroups={() => {
              setRouteMenuAnchor(null)
              void navigate(customGroupsWorkbenchPath)
            }}
            onClose={() => setRouteMenuAnchor(null)}
            onOpenAllProxies={() => {
              setRouteMenuAnchor(null)
              void navigate(navigationItems.proxies.path)
            }}
          />
        </RoutePickerPopover>

        {/* Right-side Liquid Glass Subscription Drawer */}
        <Drawer
          anchor="right"
          open={managing}
          onClose={() => {
            setManaging(false)
            if (pathname === navigationItems.profiles.path) {
              void navigate(navigationItems.home.path, { replace: true })
            }
          }}
          slotProps={{
            paper: {
              sx: {
                width: 'min(680px, 88vw)',
                borderLeft: '1px solid var(--hairline)',
                boxShadow: 'var(--glass-rim), var(--glass-depth)',
              },
            },
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              px: 2.5,
              py: 1.5,
              borderBottom: '1px solid var(--hairline)',
            }}
          >
            <Typography sx={{ fontSize: '0.96rem', fontWeight: 620 }}>
              {t('home.page.daily.profile')}
            </Typography>
            <IconButton
              size="small"
              aria-label="关闭订阅管理"
              onClick={() => {
                setManaging(false)
                if (pathname === navigationItems.profiles.path) {
                  void navigate(navigationItems.home.path, { replace: true })
                }
              }}
            >
              <CloseRounded fontSize="small" />
            </IconButton>
          </Box>
          <Box sx={{ flex: 1, overflowY: 'auto', p: 2 }}>
            <SubscriptionManager />
          </Box>
        </Drawer>
      </div>
    </BaseErrorBoundary>
  )
}

export default HomePage
