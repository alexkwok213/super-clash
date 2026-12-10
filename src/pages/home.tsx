import {
  AutoAwesomeRounded,
  ChevronRightRounded,
  CloseRounded,
  ExpandMoreRounded,
  SpeedRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Drawer,
  IconButton,
  Popover,
  Typography,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'

import { BaseErrorBoundary } from '@/components/base'
import {
  OpticalSignalStage,
  type OpticalSignalStageProps,
} from '@/components/home/optical-signal-stage'
import { ApplicationIcon } from '@/components/network/application-icon'
import { ApplicationRouteEditor } from '@/components/network/application-route-editor'
import { CustomGroupWorkbench } from '@/components/network/custom-group-workbench'
import {
  MainExitSwitcher,
  resolveMainExitView,
} from '@/components/network/main-exit-switcher'
import {
  groupApplications,
  makeRouteRows,
  remapApplicationLinks,
  type ApplicationLinks,
  type Connection,
  type RouteRow,
} from '@/components/network/network-route-rows'
import {
  DEFAULT_ROUTING_DEFAULTS,
  isApplicationRouteGroup,
  isSmartGroupName,
  lineLabel,
  routeMembers,
} from '@/components/network/route-options'
import {
  buildMutationsForTarget,
  buildRestorePresetMutations,
  canRestoreRowPreset,
} from '@/components/network/route-policy-actions'
import { RoutePolicyStrip } from '@/components/network/route-policy-strip'
import {
  type EnrichedRouteRow,
  enrichApplicationRows,
} from '@/components/network/routing-view-model'
import { useAppIcons } from '@/hooks/use-app-icons'
import {
  type AutopilotResult,
  useAutopilotNode,
} from '@/hooks/use-autopilot-node'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useProfiles } from '@/hooks/use-profiles'
import { useSlidingLens } from '@/hooks/use-sliding-lens'
import { useSpecularHandlers } from '@/hooks/use-specular-glass'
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
import type {
  NetworkRuleMutation,
  NetworkTarget,
  RouteAdapter,
} from '@/services/bindings'
import delayManager from '@/services/delay'
import {
  enqueueNetworkRuleBatch,
  installedApplicationsQuery,
  isConfigUpdateBusy,
  networkRouteError,
  networkRoutesQuery,
  runningApplicationsQuery,
  useOptimisticNetworkRules,
} from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
import { useQuery } from '@/services/query-client'
import { requestService } from '@/services/service-request'
import { useThemeMode } from '@/services/states'
import { DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'
import { isValidUrl } from '@/utils/network'
import parseTraffic from '@/utils/parse-traffic'

import { navigationItems } from './_navigation-meta'
import SubscriptionManager from './profiles'

import './home.scss'

const WAVE_POINTS = 32
const NO_CONNECTIONS: Connection[] = []
const NO_APPLICATION_LINKS: ApplicationLinks = {}
const BUILTIN_TARGETS = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'PASS-RULE',
  'COMPATIBLE',
  'GLOBAL',
])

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

const StageWithTraffic = memo(
  ({
    connected,
    tunMode,
    scanning,
    activeConnections,
    pulseTrigger,
    isDark,
  }: Omit<OpticalSignalStageProps, 'downBytesPerSec' | 'upBytesPerSec'>) => {
    const pageVisible = useVisibility()
    const {
      response: { data: traffic },
    } = useTrafficData({ enabled: pageVisible })

    return (
      <OpticalSignalStage
        connected={connected}
        tunMode={tunMode}
        scanning={scanning}
        downBytesPerSec={traffic?.down ?? 0}
        upBytesPerSec={traffic?.up ?? 0}
        activeConnections={activeConnections}
        pulseTrigger={pulseTrigger}
        isDark={isDark}
      />
    )
  },
)
StageWithTraffic.displayName = 'StageWithTraffic'

const HeroLiveSpeedPill = memo(
  ({ onOpenConnections }: { onOpenConnections: () => void }) => {
    const pageVisible = useVisibility()
    const {
      response: { data: traffic },
    } = useTrafficData({ enabled: pageVisible })

    const [downVal, downUnit] = parseTraffic(traffic?.down ?? 0)
    const [upVal, upUnit] = parseTraffic(traffic?.up ?? 0)

    return (
      <button
        type="button"
        className="spatial-speed-pill"
        onClick={onOpenConnections}
        title="查看实时连接"
      >
        <span>
          ↓ <strong>{downVal}</strong> {downUnit}/s
        </span>
        <span className="spatial-speed-pill__sep" aria-hidden="true" />
        <span>
          ↑ <strong>{upVal}</strong> {upUnit}/s
        </span>
      </button>
    )
  },
)
HeroLiveSpeedPill.displayName = 'HeroLiveSpeedPill'

const LiveThroughputCard = memo(
  ({
    connected,
    onOpenConnections,
  }: {
    connected: boolean
    onOpenConnections: () => void
  }) => {
    const pageVisible = useVisibility()
    const specular = useSpecularHandlers()
    const {
      response: { data: traffic },
    } = useTrafficData({ enabled: pageVisible })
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
    const spark = buildSmoothSparkPath(history, 280, 40)
    const strokeColor = connected ? 'var(--status-ok)' : 'var(--text-tertiary)'

    return (
      <button
        type="button"
        className="spatial-card specular-glass"
        onClick={onOpenConnections}
        {...specular}
      >
        <div className="spatial-card__head">
          <span className="spatial-card__label">实时吞吐</span>
          <span className="spatial-card__sub">
            ↑ {upVal} {upUnit}/s
          </span>
        </div>
        <div className="spatial-card__value">
          <span className="spatial-card__value-main">
            <strong>{downVal}</strong>
            <span>{downUnit}/s</span>
          </span>
        </div>
        <svg
          className="spatial-card__spark"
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
LiveThroughputCard.displayName = 'LiveThroughputCard'

function summarizeAppActivity(row: RouteRow, adapters: RouteAdapter[]) {
  if (row.connections.length > 0) {
    const exits = [
      ...new Set(
        row.connections.flatMap((conn) =>
          conn.chains
            .filter((line) => !isApplicationRouteGroup(line))
            .map((line) => lineLabel(line, adapters)),
        ),
      ),
    ]
    const base = `${row.connections.length} 个活跃连接`
    return exits.length > 0
      ? `${base} · ${exits.slice(0, 2).join(' / ')}`
      : base
  }
  return '运行中'
}

const HomePage = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [workbench, setWorkbench] = useState<'probe' | 'manage' | null>(null)
  const { pathname } = useLocation()
  const pageVisible = useVisibility()
  const themeMode = useThemeMode()
  const isDark = themeMode === 'dark'
  const specular = useSpecularHandlers()

  const { verge, patchVerge } = useVerge()
  const { current, profiles, error } = useProfiles()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const managing = drawerOpen || pathname === navigationItems.profiles.path
  const setManaging = setDrawerOpen
  const [preferredMode, setPreferredMode] = useState<'system' | 'tun'>('system')
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState<unknown>(null)
  const [testingExit, setTestingExit] = useState(false)
  const [measuredDelay, setMeasuredDelay] = useState<{
    key: string
    delay: number
  } | null>(null)
  const [pulseTrigger, setPulseTrigger] = useState(0)
  const [autopilotBanner, setAutopilotBanner] =
    useState<AutopilotResult | null>(null)
  const autopilotTimerRef = useRef<number | null>(null)

  const [routeMenuAnchor, setRouteMenuAnchor] = useState<HTMLElement | null>(
    null,
  )
  const [editingRow, setEditingRow] = useState<EnrichedRouteRow | null>(null)
  const [editingError, setEditingError] = useState('')
  const [editingSaving, setEditingSaving] = useState(false)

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

  const { canAutopilot, autopiloting, runAutopilot } = useAutopilotNode()

  useEffect(
    () => () => {
      if (autopilotTimerRef.current !== null) {
        window.clearTimeout(autopilotTimerRef.current)
      }
    },
    [],
  )

  const stopped = !sysLoading && runState.mode === 'NotRunning'
  const tunEnabled = stopped ? false : Boolean(clashConfig?.tun?.enable)
  const isConnected = Boolean(systemProxyEnabled || tunEnabled)
  const activeMode: 'system' | 'tun' = tunEnabled
    ? 'tun'
    : systemProxyEnabled
      ? 'system'
      : preferredMode

  const { containerRef: modeSwitchRef, lensRef: modeLensRef } =
    useSlidingLens(activeMode)

  const clashMode = clashConfig?.mode?.toLowerCase()
  const mainExit = useMemo(
    () => resolveMainExitView(proxyView, clashMode),
    [proxyView, clashMode],
  )
  const activeExit = mainExit.activeExit ?? undefined

  const activeExitKey = activeExit
    ? `${activeExit.groupName}:${activeExit.member.ref.name}`
    : ''

  const currentExitDelay = useMemo(() => {
    if (!activeExit) return null
    if (measuredDelay && measuredDelay.key === activeExitKey) {
      return measuredDelay.delay
    }
    const cached = delayManager.getDelayFix(
      activeExit.member,
      activeExit.groupName,
    )
    return cached > 0 ? cached : null
  }, [activeExit, activeExitKey, measuredDelay])

  const testActiveExit = useLockFn(async () => {
    if (!activeExit || testingExit) return
    setTestingExit(true)
    try {
      const timeout = verge?.default_latency_timeout || DEFAULT_DELAY_TIMEOUT
      const customUrl = verge?.default_latency_test?.trim()
      if (customUrl && isValidUrl(customUrl)) {
        delayManager.setUrl(activeExit.groupName, customUrl)
      }
      const result = await delayManager.checkDelay(
        activeExit.member,
        activeExit.groupName,
        timeout,
      )
      setMeasuredDelay({
        key: `${activeExit.groupName}:${activeExit.member.ref.name}`,
        delay: result.delay,
      })
      setPulseTrigger((c) => c + 1)
    } finally {
      setTestingExit(false)
    }
  })

  const handleAutopilot = useLockFn(async () => {
    const result = await runAutopilot()
    if (!result) return
    setMeasuredDelay({
      key: `${result.groupName}:${result.nodeName}`,
      delay: result.delay,
    })
    setPulseTrigger((c) => c + 1)
    setAutopilotBanner(result)
    if (autopilotTimerRef.current !== null) {
      window.clearTimeout(autopilotTimerRef.current)
    }
    autopilotTimerRef.current = window.setTimeout(() => {
      setAutopilotBanner(null)
    }, 4500)
  })

  // Live applications strip data
  const { data: routesData } = useQuery({
    ...networkRoutesQuery,
    refetchInterval: pageVisible ? 2500 : false,
  })
  const { data: installedApps, isPending: installedAppsLoading } = useQuery(
    installedApplicationsQuery,
  )
  const { data: processes } = useQuery({
    ...runningApplicationsQuery,
    refetchInterval: pageVisible ? 2500 : false,
  })
  const { response: connectionResponse } = useConnectionData({
    enabled: pageVisible,
  })
  const connections =
    connectionResponse.data?.activeConnections ?? NO_CONNECTIONS
  const { effectiveRules } = useOptimisticNetworkRules(routesData?.rules)
  const adapters = useMemo(
    () => (routesData?.adapters ?? []).filter((item) => !item.clashTunnel),
    [routesData?.adapters],
  )
  const links = useMemo(
    () =>
      remapApplicationLinks(
        routesData?.application_links ?? NO_APPLICATION_LINKS,
        processes?.pathAliases,
      ),
    [routesData?.application_links, processes?.pathAliases],
  )
  const routingDefaults = useMemo(
    () => ({ ...DEFAULT_ROUTING_DEFAULTS, ...routesData?.routing_defaults }),
    [routesData?.routing_defaults],
  )
  const appCards = useMemo(() => {
    const rows = makeRouteRows(
      'application',
      effectiveRules,
      connections,
      installedApps,
      processes,
      links,
    )
    return enrichApplicationRows(
      groupApplications(rows, links, processes),
      routesData?.presets,
      routingDefaults,
      routesData?.app_region_overrides,
      routesData?.resolved_smart_rules,
    )
  }, [
    effectiveRules,
    connections,
    installedApps,
    processes,
    links,
    routesData?.presets,
    routingDefaults,
    routesData?.app_region_overrides,
    routesData?.resolved_smart_rules,
  ])

  const liveApps = useMemo(() => {
    const candidates = appCards.filter(
      (row) =>
        row.selector?.kind === 'application' &&
        (row.connections.length > 0 ||
          (row.running && !row.background && !row.installed?.system)),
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
  }, [appCards])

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

  const proxyChoices = useMemo(() => {
    const names = [
      ...(proxyView?.groups
        .filter((item) => !(item.hidden && isSmartGroupName(item.name)))
        .map(({ name }) => name) ?? []),
      ...(proxyView?.standalone.map((id) => proxyView.records[id]?.name) ?? []),
    ]
    return [...new Set(names)].filter(
      (name) =>
        name &&
        !BUILTIN_TARGETS.has(name) &&
        !name.startsWith('super-clash-adapter-') &&
        !isApplicationRouteGroup(name) &&
        !name.includes(','),
    )
  }, [proxyView])

  const routeOptions = useMemo(
    () => ({
      adapters,
      proxies: proxyChoices,
      smartCandidates: routesData?.smart_candidates ?? [],
      customGroups: routesData?.custom_smart_groups,
      customGroupNames: routesData?.custom_group_names,
    }),
    [
      adapters,
      proxyChoices,
      routesData?.smart_candidates,
      routesData?.custom_smart_groups,
      routesData?.custom_group_names,
    ],
  )

  const measurements = useMemo(() => {
    const testUrl = verge?.default_latency_test?.trim()
    return {
      members: routeMembers(proxyView),
      testUrl:
        testUrl && isValidUrl(testUrl)
          ? testUrl
          : routesData?.application_test_url,
      timeout: verge?.default_latency_timeout || DEFAULT_DELAY_TIMEOUT,
    }
  }, [
    proxyView,
    routesData?.application_test_url,
    verge?.default_latency_test,
    verge?.default_latency_timeout,
  ])

  const currentEditingRow = editingRow
    ? (appCards.find((card) => card.key === editingRow.key) ?? editingRow)
    : null
  const editingIsGroup = Boolean(
    currentEditingRow &&
      (currentEditingRow.members?.length || currentEditingRow.groupRule),
  )
  const editingDefaultDirect = Boolean(
    currentEditingRow &&
      routingDefaults.systemBackgroundDefault === 'direct' &&
      OS_PLATFORM === 'win32' &&
      currentEditingRow.selector?.kind === 'application' &&
      (!currentEditingRow.installed ||
        currentEditingRow.installed.system ||
        currentEditingRow.installed.backgroundService),
  )

  const saveEditedRule = useLockFn(
    async (target: NetworkTarget | null, fallbacks: NetworkTarget[] | null) => {
      if (
        !currentEditingRow ||
        currentEditingRow.selector?.kind !== 'application'
      ) {
        return
      }
      const primarySelector = editingIsGroup
        ? ({
            kind: 'applicationGroup',
            value: currentEditingRow.selector.value,
          } as const)
        : currentEditingRow.selector
      const mutations: NetworkRuleMutation[] = []
      if (editingIsGroup && currentEditingRow.rule) {
        mutations.push({
          selector: currentEditingRow.selector,
          target: null,
          fallbacks: null,
        })
      }
      mutations.push({
        selector: primarySelector,
        target,
        fallbacks,
      })
      setEditingSaving(true)
      setEditingError('')
      try {
        await enqueueNetworkRuleBatch(mutations)
        setEditingRow(null)
      } catch (reason) {
        setEditingError(networkRouteError(reason))
      } finally {
        setEditingSaving(false)
      }
    },
  )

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
        setPulseTrigger((c) => c + 1)
      } else {
        if (stopped) {
          showNotice.error('settings.feedback.errors.sysproxy.coreNotReady')
          return
        }
        await toggleSystemProxy(true)
        setPulseTrigger((c) => c + 1)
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
      setPulseTrigger((c) => c + 1)
    } catch (reason) {
      setActionError(reason)
    } finally {
      setPending(false)
    }
  })

  const busyError = actionError ? isConfigUpdateBusy(actionError) : false
  const delayState =
    currentExitDelay === null
      ? 'idle'
      : currentExitDelay === 0 || currentExitDelay >= 1e5
        ? 'err'
        : currentExitDelay < 250
          ? 'ok'
          : 'warn'

  return (
    <BaseErrorBoundary>
      <div className="spatial-page">
        <main className="spatial-inner">
          {/* 1. Living Spatial Optical Stage */}
          <section
            className="spatial-stage specular-glass"
            aria-label="网络光学控制台"
            data-connected={isConnected}
            {...specular}
          >
            <StageWithTraffic
              connected={isConnected}
              tunMode={tunEnabled}
              scanning={testingExit || autopiloting}
              activeConnections={connections.length}
              pulseTrigger={pulseTrigger}
              isDark={isDark}
            />

            <div className="spatial-stage__content">
              <div className="spatial-stage__top">
                <div className="spatial-stage__identity">
                  <span
                    className="spatial-stage__core-dot"
                    data-connected={isConnected}
                    data-pending={pending || autopiloting}
                    aria-hidden="true"
                  />
                  <h1 className="spatial-stage__title">
                    {autopiloting
                      ? '正在优选节点…'
                      : pending
                        ? t('home.page.management.updating')
                        : isConnected
                          ? '已保护'
                          : '未连接'}
                  </h1>
                  {isConnected && connections.length > 0 && (
                    <span className="spatial-stage__conn-chip">
                      {connections.length} 活跃连接
                    </span>
                  )}
                </div>

                <HeroLiveSpeedPill onOpenConnections={openConnections} />
              </div>

              <div className="spatial-stage__route-row">
                <button
                  type="button"
                  className="spatial-route-pill"
                  aria-haspopup="dialog"
                  aria-expanded={Boolean(routeMenuAnchor)}
                  onClick={(event) =>
                    setRouteMenuAnchor((prev) =>
                      prev ? null : event.currentTarget,
                    )
                  }
                >
                  <span className="spatial-route-pill__origin">本机</span>
                  <span
                    className="spatial-route-pill__arrow"
                    aria-hidden="true"
                  >
                    →
                  </span>
                  <span className="spatial-route-pill__target">
                    {mainExit.headlineLabel ?? t('home.page.daily.routeHint')}
                  </span>
                  <ExpandMoreRounded className="spatial-route-pill__chevron" />
                </button>

                {activeExit && (
                  <button
                    type="button"
                    className="spatial-delay-pill"
                    data-state={delayState}
                    disabled={testingExit}
                    onClick={() => void testActiveExit()}
                    title="点击测速当前出口节点"
                  >
                    <SpeedRounded sx={{ fontSize: 13 }} />
                    {testingExit
                      ? '测速中…'
                      : currentExitDelay === null
                        ? '测速'
                        : currentExitDelay === 0 || currentExitDelay >= 1e5
                          ? '超时'
                          : `${currentExitDelay} ms`}
                  </button>
                )}

                {canAutopilot && (
                  <button
                    type="button"
                    className="spatial-autopilot-btn"
                    data-busy={autopiloting}
                    disabled={autopiloting}
                    onClick={() => void handleAutopilot()}
                    title="测量全部节点延迟并自动切换最快出口"
                  >
                    <AutoAwesomeRounded sx={{ fontSize: 14 }} />
                    <span>{autopiloting ? '测速优选中…' : '智能优选'}</span>
                  </button>
                )}

                {autopilotBanner && (
                  <span className="spatial-autopilot-feedback">
                    已切换至 {autopilotBanner.nodeName} ·{' '}
                    {autopilotBanner.delay} ms
                  </span>
                )}
              </div>

              <div className="spatial-stage__dock">
                <div
                  ref={modeSwitchRef}
                  className="spatial-mode-switch"
                  role="tablist"
                  aria-label="连接模式"
                >
                  <span
                    ref={modeLensRef}
                    className="spatial-mode-switch__lens"
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    role="tab"
                    data-lens-key="system"
                    aria-selected={activeMode === 'system'}
                    className={
                      activeMode === 'system' ? 'is-active' : undefined
                    }
                    onClick={() => void switchMode('system')}
                  >
                    智能代理
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-lens-key="tun"
                    aria-selected={activeMode === 'tun'}
                    className={activeMode === 'tun' ? 'is-active' : undefined}
                    onClick={() => void switchMode('tun')}
                  >
                    增强 TUN
                  </button>
                </div>

                <button
                  type="button"
                  className={`spatial-power-btn${isConnected ? ' is-connected' : ''}`}
                  disabled={pending}
                  aria-pressed={isConnected}
                  onClick={() => void toggleConnection()}
                >
                  {isConnected ? '断开保护' : '开启保护'}
                </button>
              </div>

              {firstUse && (
                <div className="spatial-banner-note">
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
                  sx={{ borderRadius: '14px' }}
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
            </div>
          </section>

          {/* 2. Live Spatial App Dock */}
          <section
            className="spatial-apps specular-glass"
            aria-label="正在联网的应用"
            {...specular}
          >
            <div className="spatial-section-head">
              <h2>正在联网的应用</h2>
              <Link to={navigationItems.applications.path}>
                <span>管理全部</span>
                <ChevronRightRounded />
              </Link>
            </div>

            {liveApps.length > 0 ? (
              <div className="spatial-app-list">
                {liveApps.map((row) => {
                  const selector = row.selector
                  const path =
                    selector?.kind === 'application' ? selector.value : ''
                  const iconPng =
                    row.installed?.iconPng ??
                    (path ? liveAppIcons[path] : undefined)

                  return (
                    <div key={row.key} className="spatial-app-row">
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
                            {summarizeAppActivity(row, adapters)}
                          </span>
                        </div>
                      </div>

                      <div className="spatial-app-row__actions">
                        <RoutePolicyStrip
                          compact
                          label={row.name}
                          policy={row.effectivePolicy}
                          target={row.effectiveTarget}
                          isPreset={row.isPreset}
                          fallbackCount={row.fallbackCount}
                          resolvedFallbackNote={row.resolvedFallbackNote}
                          disabled={!selector}
                          isAi={row.regionClass === 'ai'}
                          probeHint={row.probeHint}
                          defaults={routingDefaults}
                          options={routeOptions}
                          measurements={measurements}
                          onOpenWorkbench={() => setWorkbench('probe')}
                          onSelectTarget={(nextTarget) => {
                            const mutations = buildMutationsForTarget(
                              row,
                              nextTarget,
                            )
                            if (mutations.length === 0) return
                            void enqueueNetworkRuleBatch(mutations).catch(
                              (reason) => {
                                showNotice.error(networkRouteError(reason))
                              },
                            )
                          }}
                          onRestorePreset={
                            canRestoreRowPreset(row)
                              ? () => {
                                  const mutations =
                                    buildRestorePresetMutations(row)
                                  if (mutations.length === 0) return
                                  void enqueueNetworkRuleBatch(mutations).catch(
                                    (reason) => {
                                      showNotice.error(
                                        networkRouteError(reason),
                                      )
                                    },
                                  )
                                }
                              : undefined
                          }
                          onOpenAdvanced={() => {
                            setEditingError('')
                            setEditingRow(row)
                          }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="spatial-apps-empty">
                <span>
                  {installedAppsLoading
                    ? '正在读取应用列表…'
                    : '暂无检测到活跃应用连接'}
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

          {/* 3. Optical Telemetry & Subscription Cell */}
          <section className="spatial-telemetry" aria-label="实时遥测与订阅">
            <LiveThroughputCard
              connected={isConnected}
              onOpenConnections={openConnections}
            />

            <button
              type="button"
              className="spatial-card specular-glass"
              onClick={() => setManaging(true)}
              {...specular}
            >
              <div className="spatial-card__head">
                <span className="spatial-card__label">
                  {current?.name &&
                  !/^[a-f0-9_-]{16,}$/i.test(current.name.trim())
                    ? current.name
                    : t('home.page.daily.profile')}
                </span>
                <span className="spatial-card__sub">
                  <span>管理</span>
                  <ChevronRightRounded />
                </span>
              </div>
              <div className="spatial-card__value spatial-card__value--text">
                <span className="spatial-card__value-main">
                  <strong>{profileHeadline}</strong>
                </span>
                {totalLabel && (
                  <span className="spatial-card__sub">{totalLabel}</span>
                )}
              </div>
              <div className="spatial-fuel-track" aria-hidden="true">
                <div
                  className="spatial-fuel-fill"
                  data-low={
                    remainingPercent !== undefined && remainingPercent <= 15
                  }
                  style={{
                    width: `${remainingPercent ?? (current ? 100 : 0)}%`,
                  }}
                />
              </div>
            </button>
          </section>
        </main>

        {workbench && routesData && (
          <CustomGroupWorkbench
            groups={routesData.custom_smart_groups}
            nodes={routesData.smart_candidates}
            initialTab={workbench}
            onClose={() => setWorkbench(null)}
          />
        )}

        {/* Main Exit Hot-Switcher Liquid Glass Popover */}
        <Popover
          open={Boolean(routeMenuAnchor)}
          anchorEl={routeMenuAnchor}
          onClose={() => setRouteMenuAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
          transformOrigin={{ vertical: 'top', horizontal: 'left' }}
          slotProps={{
            paper: {
              sx: { mt: 1 },
            },
          }}
        >
          <MainExitSwitcher
            variant="popover"
            onManageCustomGroups={() => {
              setRouteMenuAnchor(null)
              setWorkbench('manage')
            }}
            onClose={() => setRouteMenuAnchor(null)}
            onOpenAllProxies={() => {
              setRouteMenuAnchor(null)
              void navigate(navigationItems.proxies.path)
            }}
          />
        </Popover>

        {currentEditingRow &&
          currentEditingRow.selector?.kind === 'application' && (
            <ApplicationRouteEditor
              name={currentEditingRow.name}
              path={currentEditingRow.selector.value}
              group={editingIsGroup}
              rule={
                editingIsGroup
                  ? (currentEditingRow.groupRule ??
                    (currentEditingRow.effectiveTarget &&
                    currentEditingRow.isPreset
                      ? {
                          selector: {
                            kind: 'applicationGroup',
                            value: currentEditingRow.selector.value,
                          },
                          target: currentEditingRow.effectiveTarget,
                        }
                      : undefined))
                  : (currentEditingRow.rule ??
                    currentEditingRow.inheritedRule ??
                    (currentEditingRow.effectiveTarget &&
                    currentEditingRow.isPreset
                      ? {
                          selector: currentEditingRow.selector,
                          target: currentEditingRow.effectiveTarget,
                        }
                      : undefined))
              }
              defaultDirect={editingDefaultDirect}
              explicitSubscription={Boolean(
                currentEditingRow.inheritedRule || currentEditingRow.hasPreset,
              )}
              onClear={
                (
                  editingIsGroup
                    ? currentEditingRow.groupRule || currentEditingRow.rule
                    : currentEditingRow.rule &&
                      (currentEditingRow.inheritedRule ||
                        currentEditingRow.hasPreset)
                )
                  ? () => void saveEditedRule(null, null)
                  : undefined
              }
              options={routeOptions}
              measurements={measurements}
              timeout={measurements.timeout}
              saving={editingSaving}
              error={editingError}
              onClose={() => setEditingRow(null)}
              onSave={(target, fallbacks) =>
                void saveEditedRule(target, fallbacks)
              }
            />
          )}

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
                bgcolor: isDark
                  ? 'rgba(20, 24, 34, 0.78)'
                  : 'rgba(250, 252, 255, 0.80)',
                backdropFilter: 'var(--glass-blur-heavy)',
                WebkitBackdropFilter: 'var(--glass-blur-heavy)',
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
