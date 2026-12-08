import {
  ChevronRightRounded,
  DarkModeRounded,
  HistoryEduOutlined,
  LightModeRounded,
  PowerSettingsNewRounded,
  SettingsOutlined,
  SpeedOutlined,
  TuneRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Grid,
  IconButton,
  Skeleton,
  Tooltip,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'

import { BaseErrorBoundary } from '@/components/base'
import { DetailDisclosure } from '@/components/base/detail-disclosure'
import { ControlCenterPopover } from '@/components/home/control-center-popover'
import { CurrentProxyCard } from '@/components/home/current-proxy-card'
import { EnhancedCard } from '@/components/home/enhanced-card'
import { EnhancedTrafficStats } from '@/components/home/enhanced-traffic-stats'
import { HomeProfileCard } from '@/components/home/home-profile-card'
import { useProfiles } from '@/hooks/use-profiles'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVerge } from '@/hooks/use-verge'
import { useVisibility } from '@/hooks/use-visibility'
import {
  useAppRefreshers,
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import { entry_lightweight_mode } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import {
  isConfigUpdateBusy,
  networkRouteError,
} from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
import { requestService } from '@/services/service-request'
import { useThemeMode } from '@/services/states'
import parseTraffic from '@/utils/parse-traffic'

import { useIsTabActive } from './_layout/tab-active-context'
import { navigationItems } from './_navigation-meta'
import SubscriptionManager from './profiles'

import './home.scss'

const preloadTestCard = () =>
  import('@/components/home/test-card').then((module) => ({
    default: module.TestCard,
  }))
const preloadIpInfoCard = () =>
  import('@/components/home/ip-info-card').then((module) => ({
    default: module.IpInfoCard,
  }))
const preloadClashInfoCard = () =>
  import('@/components/home/clash-info-card').then((module) => ({
    default: module.ClashInfoCard,
  }))
const preloadSystemInfoCard = () =>
  import('@/components/home/system-info-card').then((module) => ({
    default: module.SystemInfoCard,
  }))

const LazyTestCard = lazy(preloadTestCard)
const LazyIpInfoCard = lazy(preloadIpInfoCard)
const LazyClashInfoCard = lazy(preloadClashInfoCard)
const LazySystemInfoCard = lazy(preloadSystemInfoCard)

// eslint-disable-next-line react-refresh/only-export-components
export const preloadHomePageCards = () =>
  Promise.all([
    preloadTestCard().catch(() => {}),
    preloadIpInfoCard().catch(() => {}),
    preloadClashInfoCard().catch(() => {}),
    preloadSystemInfoCard().catch(() => {}),
  ])

interface HomeCardsSettings {
  profile: boolean
  proxy: boolean
  traffic: boolean
  info: boolean
  clashinfo: boolean
  systeminfo: boolean
  test: boolean
  ip: boolean
  [key: string]: boolean
}

const DEFAULT_HOME_CARDS: HomeCardsSettings = {
  info: false,
  profile: true,
  proxy: true,
  traffic: true,
  clashinfo: true,
  systeminfo: true,
  test: true,
  ip: true,
}

const serializeCardFlags = (cards: HomeCardsSettings) =>
  Object.keys(cards)
    .sort()
    .map((key) => `${key}:${cards[key] ? 1 : 0}`)
    .join('|')

interface HomeSettingsDialogProps {
  onClose: () => void
  homeCards: HomeCardsSettings
}

const HomeSettingsDialog = ({
  onClose,
  homeCards,
}: HomeSettingsDialogProps) => {
  const { t } = useTranslation()
  const [cards, setCards] = useState<HomeCardsSettings>(homeCards)
  const { patchVerge } = useVerge()

  const handleToggle = (key: string) => {
    setCards((prev: HomeCardsSettings) => ({
      ...prev,
      [key]: !prev[key],
    }))
  }

  const handleSave = async () => {
    await patchVerge({ home_cards: cards })
    onClose()
  }

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('home.page.settings.title')}</DialogTitle>
      <DialogContent>
        <FormGroup>
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.profile || false}
                onChange={() => handleToggle('profile')}
              />
            }
            label={t('home.page.settings.cards.profile')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.proxy || false}
                onChange={() => handleToggle('proxy')}
              />
            }
            label={t('home.page.settings.cards.currentProxy')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.traffic || false}
                onChange={() => handleToggle('traffic')}
              />
            }
            label={t('home.page.settings.cards.traffic')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.test || false}
                onChange={() => handleToggle('test')}
              />
            }
            label={t('home.page.settings.cards.tests')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.ip || false}
                onChange={() => handleToggle('ip')}
              />
            }
            label={t('home.page.settings.cards.ip')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.clashinfo || false}
                onChange={() => handleToggle('clashinfo')}
              />
            }
            label={t('home.page.settings.cards.clashInfo')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.systeminfo || false}
                onChange={() => handleToggle('systeminfo')}
              />
            }
            label={t('home.page.settings.cards.systemInfo')}
          />
        </FormGroup>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('shared.actions.cancel')}</Button>
        <Button onClick={handleSave} color="primary">
          {t('shared.actions.save')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

const WAVE_POINTS = 24

function buildSmoothWavePath(values: number[], width: number, height: number) {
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
    return { line: `M 0 ${height - 4} L ${width} ${height - 4}`, area: '' }
  }

  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i]
    const p1 = pts[i + 1]
    const cx = ((p0.x + p1.x) / 2).toFixed(1)
    line += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`
  }
  const area = `${line} L ${width} ${height} L 0 ${height} Z`
  return { line, area }
}

const LiveSpeedCard = memo(
  ({ onOpenDashboard }: { onOpenDashboard: () => void }) => {
    const pageVisible = useVisibility()
    const tabActive = useIsTabActive()
    const {
      response: { data: traffic },
    } = useTrafficData({ enabled: pageVisible && tabActive })
    const [history, setHistory] = useState<number[]>(() =>
      Array.from({ length: WAVE_POINTS }, () => 0),
    )

    const down = traffic?.down ?? 0
    const up = traffic?.up ?? 0

    useEffect(() => {
      if (traffic === undefined) return
      const id = requestAnimationFrame(() => {
        setHistory((prev) => [...prev.slice(1), down + up])
      })
      return () => cancelAnimationFrame(id)
    }, [down, up, traffic])

    const [downVal, downUnit] = parseTraffic(down)
    const [upVal, upUnit] = parseTraffic(up)
    const wave = buildSmoothWavePath(history, 260, 46)

    return (
      <button
        type="button"
        className="portal-bento-card portal-speed-card"
        onClick={onOpenDashboard}
      >
        <div className="bento-header">
          <span className="bento-label">当前速度</span>
          <span className="bento-sub-metric">
            ↑ {upVal} {upUnit}/s
          </span>
        </div>
        <div className="bento-value">
          <strong>{downVal}</strong>
          <span>{downUnit}/s</span>
        </div>
        <svg
          className="bento-wave"
          viewBox="0 0 260 46"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient
              id="portalWaveStroke"
              x1="0%"
              y1="0%"
              x2="100%"
              y2="0%"
            >
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="55%" stopColor="#10b981" />
              <stop offset="100%" stopColor="#34d399" />
            </linearGradient>
            <linearGradient
              id="portalWaveFill"
              x1="0%"
              y1="0%"
              x2="0%"
              y2="100%"
            >
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
            </linearGradient>
          </defs>
          {wave.area && <path d={wave.area} fill="url(#portalWaveFill)" />}
          <path
            d={wave.line}
            fill="none"
            stroke="url(#portalWaveStroke)"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      </button>
    )
  },
)
LiveSpeedCard.displayName = 'LiveSpeedCard'

const HomePage = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { verge, patchVerge } = useVerge()
  const themeMode = useThemeMode()
  const { current, profiles, error, mutateProfiles } = useProfiles()
  const { pathname } = useLocation()
  const [managing, setManaging] = useState(
    pathname === navigationItems.profiles.path,
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [controlCenterAnchor, setControlCenterAnchor] =
    useState<HTMLElement | null>(null)
  const [preferredMode, setPreferredMode] = useState<'system' | 'tun'>('system')
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState<unknown>(null)

  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const { refreshClashConfig } = useAppRefreshers()
  const {
    indicator: systemProxyEnabled,
    readError: sysProxyReadError,
    invalidateProxyState,
    toggleSystemProxy,
  } = useSystemProxyState()
  const {
    runState,
    isTunModeAvailable,
    isLoading: sysLoading,
  } = useSystemState()

  const stopped = !sysLoading && runState.mode === 'NotRunning'
  const tunEnabled = stopped ? false : Boolean(clashConfig?.tun?.enable)
  const isConnected = Boolean(systemProxyEnabled || tunEnabled)
  const activeMode: 'system' | 'tun' = tunEnabled
    ? 'tun'
    : systemProxyEnabled
      ? 'system'
      : preferredMode

  const clashMode = clashConfig?.mode?.toLowerCase()
  const group =
    clashMode === 'global'
      ? proxyView?.global
      : clashMode === 'rule'
        ? proxyView?.groups.find(
            (item) =>
              !item.hidden &&
              item.now &&
              (item.type === 'Selector' || item.type === 'URLTest'),
          )
        : undefined

  const activeNodeLabel = useMemo(() => {
    if (!current || !group?.now) return null
    const resolvedLine = group.now.startsWith('Smart · ')
      ? (proxyView?.groups.find((child) => child.name === group.now)?.now ??
        t('proxies.page.labels.auto'))
      : group.now
    return `${group.name} · ${resolvedLine}`
  }, [current, group, proxyView?.groups, t])

  const hasProfiles = profiles?.items?.some(
    (item) => item.type === 'remote' || item.type === 'local',
  )
  const firstUse = Boolean(profiles && !error && !hasProfiles)

  const extra = current?.extra
  const remainingBytes =
    extra && extra.total > 0
      ? Math.max(0, extra.total - extra.upload - extra.download)
      : undefined
  const remainingPercent =
    extra && extra.total > 0 && remainingBytes !== undefined
      ? Math.max(
          2,
          Math.min(100, Math.round((remainingBytes / extra.total) * 100)),
        )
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

  const openDashboard = useCallback(() => {
    void navigate(navigationItems.dashboard.path)
  }, [navigate])

  const toggleConnection = useLockFn(async () => {
    if (pending) return
    setPending(true)
    setActionError(null)
    try {
      if (isConnected) {
        if (systemProxyEnabled) {
          await toggleSystemProxy(false)
        }
        if (tunEnabled) {
          await patchVerge({ enable_tun_mode: false })
          await refreshClashConfig().catch(() => {})
        }
      } else if (preferredMode === 'tun') {
        if (!isTunModeAvailable) {
          requestService({
            reason: 'tunNeedsService',
            restore: { enable_tun_mode: true },
          })
          return
        }
        await patchVerge({ enable_tun_mode: true })
        await refreshClashConfig().catch(() => {})
      } else {
        if (stopped) {
          showNotice.error('settings.feedback.errors.sysproxy.coreNotReady')
          return
        }
        await toggleSystemProxy(true)
      }
    } catch (reason) {
      setActionError(reason)
    } finally {
      setPending(false)
    }
  })

  const switchMode = useLockFn(async (targetMode: 'system' | 'tun') => {
    setPreferredMode(targetMode)
    if (!isConnected || activeMode === targetMode || pending) return
    setPending(true)
    setActionError(null)
    try {
      if (targetMode === 'tun') {
        if (!isTunModeAvailable) {
          requestService({
            reason: 'tunNeedsService',
            restore: { enable_tun_mode: true },
          })
          return
        }
        await patchVerge({ enable_tun_mode: true })
        if (systemProxyEnabled) {
          await toggleSystemProxy(false).catch(() => {})
        }
        await refreshClashConfig().catch(() => {})
      } else {
        if (stopped) {
          showNotice.error('settings.feedback.errors.sysproxy.coreNotReady')
          return
        }
        await toggleSystemProxy(true)
        if (tunEnabled) {
          await patchVerge({ enable_tun_mode: false }).catch(() => {})
          await refreshClashConfig().catch(() => {})
        }
      }
    } catch (reason) {
      setActionError(reason)
    } finally {
      setPending(false)
    }
  })

  const toggleTheme = useLockFn(async () => {
    await patchVerge({
      theme_mode: themeMode === 'dark' ? 'light' : 'dark',
    }).catch(showNotice.error)
  })

  const homeCards =
    (verge?.home_cards as HomeCardsSettings | undefined) ?? DEFAULT_HOME_CARDS

  const openSettings = useCallback(() => {
    setSettingsOpen(true)
  }, [])

  const renderCard = useCallback(
    (cardKey: string, component: React.ReactNode, size: number = 6) => {
      if (!homeCards[cardKey]) return null
      return (
        <Grid size={size} key={cardKey}>
          {component}
        </Grid>
      )
    },
    [homeCards],
  )

  const criticalCards = useMemo(
    () => [
      renderCard(
        'profile',
        <HomeProfileCard current={current} onProfileUpdated={mutateProfiles} />,
      ),
      renderCard('proxy', <CurrentProxyCard />),
    ],
    [current, mutateProfiles, renderCard],
  )

  const nonCriticalCards = useMemo(
    () => [
      renderCard(
        'traffic',
        <EnhancedCard
          title={t('home.page.cards.trafficStats')}
          icon={<SpeedOutlined />}
          iconColor="secondary"
        >
          <EnhancedTrafficStats />
        </EnhancedCard>,
        12,
      ),
      renderCard(
        'test',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyTestCard />
        </Suspense>,
      ),
      renderCard(
        'ip',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyIpInfoCard />
        </Suspense>,
      ),
      renderCard(
        'clashinfo',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyClashInfoCard />
        </Suspense>,
      ),
      renderCard(
        'systeminfo',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazySystemInfoCard />
        </Suspense>,
      ),
    ],
    [t, renderCard],
  )

  const busyError = actionError ? isConfigUpdateBusy(actionError) : false

  return (
    <BaseErrorBoundary>
      <div
        className="portal-page"
        data-connected={isConnected}
        data-pending={pending}
      >
        {/* Minimal frameless top bar with drag region, Control Center & theme toggle */}
        <header className="portal-topbar" data-tauri-drag-region="true">
          <div className="portal-topbar-spacer" data-tauri-drag-region="true" />
          <Tooltip title="控制中心快捷面板">
            <IconButton
              size="small"
              onClick={(event) => setControlCenterAnchor(event.currentTarget)}
              aria-label="打开控制中心快捷面板"
              className="portal-icon-btn"
            >
              <TuneRounded fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip
            title={
              themeMode === 'dark' ? '切换至浅色液态玻璃' : '切换至暗夜精密外观'
            }
          >
            <IconButton
              size="small"
              onClick={() => void toggleTheme()}
              aria-label="切换外观主题"
              className="portal-icon-btn"
            >
              {themeMode === 'dark' ? (
                <LightModeRounded fontSize="small" />
              ) : (
                <DarkModeRounded fontSize="small" />
              )}
            </IconButton>
          </Tooltip>
        </header>
        <ControlCenterPopover
          anchorEl={controlCenterAnchor}
          onClose={() => setControlCenterAnchor(null)}
        />

        <main className="portal-scroll">
          <div className="portal-inner">
            {/* Hero Portal Stage */}
            <section className="portal-hero" aria-label="连接控制">
              <div className="portal-orb-stage">
                <div className="portal-orb-aura" aria-hidden="true" />
                <div className="portal-orb-ring" aria-hidden="true" />
                <button
                  type="button"
                  className="portal-orb-button"
                  onClick={() => void toggleConnection()}
                  disabled={pending}
                  aria-pressed={isConnected}
                  aria-label={isConnected ? '断开连接' : '一键连接'}
                >
                  <span className="portal-orb-sheen" aria-hidden="true" />
                  <PowerSettingsNewRounded className="portal-orb-icon" />
                </button>
              </div>

              <h1 className="portal-status-title">
                {pending
                  ? t('home.page.management.updating')
                  : isConnected
                    ? '已连接'
                    : '未连接'}
              </h1>
              <p className="portal-status-sub">
                {pending
                  ? '正在应用网络配置…'
                  : isConnected
                    ? activeMode === 'tun'
                      ? '增强模式 · 全局接管保护中'
                      : '智能代理 · 高速通道已就绪'
                    : '轻点光环，一键连接世界'}
              </p>

              {/* Floating Route Capsule */}
              <Link
                to={navigationItems.proxies.path}
                className="portal-capsule"
              >
                <span className="portal-capsule-dot" aria-hidden="true" />
                <span className="portal-capsule-text">
                  {activeNodeLabel ?? t('home.page.daily.routeHint')}
                </span>
                <ChevronRightRounded className="portal-capsule-arrow" />
              </Link>

              {/* Whisper Mode Segmented Control */}
              <div
                className="portal-mode-switch"
                role="tablist"
                aria-label="连接模式"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeMode === 'system'}
                  className={activeMode === 'system' ? 'is-active' : undefined}
                  onClick={() => void switchMode('system')}
                >
                  智能代理
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeMode === 'tun'}
                  className={activeMode === 'tun' ? 'is-active' : undefined}
                  onClick={() => void switchMode('tun')}
                >
                  增强模式 (TUN)
                </button>
              </div>

              {firstUse && (
                <div className="portal-firstuse">
                  <span>{t('home.page.management.firstUse')}</span>
                  <Button
                    variant="contained"
                    size="small"
                    onClick={() => setManaging(true)}
                  >
                    {t('home.page.daily.add')}
                  </Button>
                </div>
              )}

              {Boolean(sysProxyReadError || actionError) && (
                <Alert
                  severity={busyError ? 'info' : 'error'}
                  className="portal-alert"
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => {
                        if (sysProxyReadError) {
                          void invalidateProxyState().catch(() => {})
                        } else {
                          void toggleConnection()
                        }
                      }}
                    >
                      {t('shared.actions.retry')}
                    </Button>
                  }
                >
                  {sysProxyReadError
                    ? t('home.page.management.loadError')
                    : busyError
                      ? t('home.page.management.busy')
                      : networkRouteError(actionError) ||
                        t('home.page.management.failed')}
                </Alert>
              )}
            </section>

            {/* Bottom Dual Liquid-Glass Bento Cards */}
            <section className="portal-bento" aria-label="实时状态与订阅">
              {/* Left Bento: Isolated Live Speed + Silky Wave */}
              <LiveSpeedCard onOpenDashboard={openDashboard} />

              {/* Right Bento: Subscription & Quota */}
              <button
                type="button"
                className="portal-bento-card portal-quota-card"
                aria-expanded={managing}
                aria-controls="subscriptions"
                onClick={() => setManaging((prev) => !prev)}
              >
                <div className="bento-header">
                  <span className="bento-label">
                    {current?.name &&
                    !/^[a-f0-9_-]{16,}$/i.test(current.name.trim())
                      ? current.name
                      : t('home.page.daily.profile')}
                  </span>
                  <span className="bento-action-pill">
                    {t(
                      managing
                        ? 'home.page.daily.collapse'
                        : !profiles || error || current
                          ? 'home.page.daily.manage'
                          : hasProfiles
                            ? 'home.page.daily.choose'
                            : 'home.page.daily.add',
                    )}
                    <ChevronRightRounded
                      sx={{
                        fontSize: 16,
                        transform: managing ? 'rotate(90deg)' : undefined,
                        transition: 'transform 0.2s ease',
                      }}
                    />
                  </span>
                </div>
                <div className="bento-value bento-value--text">
                  <strong>{profileHeadline}</strong>
                </div>
                <div className="bento-progress-track" aria-hidden="true">
                  <div
                    className="bento-progress-fill"
                    style={{
                      width: `${remainingPercent ?? (current ? 100 : 0)}%`,
                    }}
                  />
                </div>
              </button>
            </section>

            {/* Expandable Inline Subscription Manager */}
            {managing && (
              <section id="subscriptions" className="portal-subscriptions">
                <SubscriptionManager />
              </section>
            )}

            {/* Power-user Details & Diagnostics Disclosure */}
            <DetailDisclosure
              title={t('home.page.daily.details')}
              description={t('home.page.daily.detailsHint')}
            >
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, my: 1 }}>
                <Button
                  size="small"
                  startIcon={<SettingsOutlined />}
                  onClick={openSettings}
                >
                  {t('home.page.tooltips.settings')}
                </Button>
                <Button
                  size="small"
                  startIcon={<HistoryEduOutlined />}
                  onClick={() =>
                    void mutate(() => entry_lightweight_mode(), {
                      id: 'entry-lightweight-mode',
                    }).catch(() => {})
                  }
                >
                  {t('home.page.tooltips.lightweightMode')}
                </Button>
              </Box>
              <Grid container spacing={1.5} columns={{ xs: 6, md: 12 }}>
                {criticalCards}
                {nonCriticalCards}
              </Grid>
            </DetailDisclosure>
          </div>
        </main>

        {settingsOpen && (
          <HomeSettingsDialog
            key={serializeCardFlags(homeCards)}
            onClose={() => setSettingsOpen(false)}
            homeCards={homeCards}
          />
        )}
      </div>
    </BaseErrorBoundary>
  )
}

export default HomePage
