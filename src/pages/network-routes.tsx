import AddRounded from '@mui/icons-material/AddRounded'
import AppsRounded from '@mui/icons-material/AppsRounded'
import CheckRounded from '@mui/icons-material/CheckRounded'
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import CloseRounded from '@mui/icons-material/CloseRounded'
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded'
import LanguageRounded from '@mui/icons-material/LanguageRounded'
import LinkRounded from '@mui/icons-material/LinkRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import TuneRounded from '@mui/icons-material/TuneRounded'
import UnfoldLessRounded from '@mui/icons-material/UnfoldLessRounded'
import UnfoldMoreRounded from '@mui/icons-material/UnfoldMoreRounded'
import ViewKanbanRounded from '@mui/icons-material/ViewKanbanRounded'
import ViewListRounded from '@mui/icons-material/ViewListRounded'
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded'
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  IconButton,
  InputAdornment,
  ListItemIcon,
  ListSubheader,
  Menu,
  MenuItem,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useTheme,
} from '@mui/material'
import { useLocalStorage } from 'foxact/use-local-storage'
import {
  type FormEvent,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link } from 'react-router'

import { BasePage } from '@/components/base/base-page'
import { RoutingSubNav } from '@/components/layout/sub-nav-tabs'
import { ApplicationIcon } from '@/components/network/application-icon'
import { ApplicationRouteEditor } from '@/components/network/application-route-editor'
import { InstalledApplicationPicker } from '@/components/network/installed-application-picker'
import {
  applicationCategory,
  type ApplicationCategory,
  type ApplicationLinks,
  type Connection,
  fileName,
  groupApplications,
  isRouteRunning,
  makeRouteRows,
  remapApplicationLinks,
  type RouteKind,
  type RouteRow,
  selectorKey,
  type TrafficSelector,
} from '@/components/network/network-route-rows'
import { ExitSelect } from '@/components/network/route-exit-select'
import { RouteKanbanBoard } from '@/components/network/route-kanban-board'
import { LineLatency } from '@/components/network/route-line'
import {
  applicationPolicies,
  compactSmartLabel,
  DEFAULT_ROUTING_DEFAULTS,
  isApplicationRouteGroup,
  lineLabel,
  routeMembers,
  smartRegionLabel,
  targetKey,
  targetLabel,
} from '@/components/network/route-options'
import {
  APP_REGION_OVERRIDE_OPTIONS,
  buildAnomalyFixMutations,
  buildGroupBatchMutations,
  buildMutationsForTarget,
  buildRestorePresetMutations,
  canRestoreGroupPreset,
  canRestoreRowPreset,
  defaultSmartTargetForRow,
  type GroupBatchAction,
  hasGroupPresetOverrides,
  isRowConfigurable,
  rawRegionClassLabel,
  regionClassBadgeLabel,
  type SmartResolutionContext,
} from '@/components/network/route-policy-actions'
import { RoutePolicyStrip } from '@/components/network/route-policy-strip'
import { RouteResults } from '@/components/network/route-results'
import {
  buildWebsiteViews,
  detectRouteAnomalies,
  type EnrichedRouteRow,
  enrichApplicationRows,
  flattenVirtualEntries,
  type GroupByDimension,
  groupRowsByDimension,
  type RouteAnomaly,
  type RouteAnomalyKind,
  type RouteSection,
  type RoutingViewMode,
  type VirtualEntry,
  type WebsiteTab,
} from '@/components/network/routing-view-model'
import { useAppIcons } from '@/hooks/use-app-icons'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useVerge } from '@/hooks/use-verge'
import { useVisibility } from '@/hooks/use-visibility'
import { useProxiesData } from '@/providers/app-data-context'
import type {
  AppRegionClass,
  InstalledApplication,
  NetworkRule,
  NetworkRuleMutation,
  NetworkTarget,
  RouteAdapter,
  SmartCandidate,
} from '@/services/bindings'
import {
  browseNetworkApplication,
  disconnectNetworkConnection,
  enqueueNetworkRuleBatch,
  installedApplicationsQuery,
  networkRouteError,
  networkRoutesQuery,
  runningApplicationsQuery,
  saveAppRegionOverride,
  saveNetworkRule,
  updateApplicationLinks,
  useOptimisticNetworkRules,
} from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
import { useQuery } from '@/services/query-client'
import { DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'
import { isValidUrl } from '@/utils/network'

import { navigationItems } from './_navigation-meta'

import './network-routes.scss'

type RouteDraft = {
  selector: TrafficSelector | { kind: 'applicationGroup'; value: string }
  name?: string
}

const noConnections: Connection[] = []
const noRules: NetworkRule[] = []
const noApplicationLinks: ApplicationLinks = {}
const noSmartCandidates: SmartCandidate[] = []

function programRole(member: RouteRow, main: RouteRow) {
  if (member.key === main.key) return '安装入口'
  if (fileName(member.key) === fileName(main.key)) return '主程序'
  if (/service\.exe$/.test(member.key)) return '后台服务'
  if (/server\.exe$/.test(member.key)) return '服务端'
  if (/healthd\.exe$/.test(member.key)) return '健康监控'
  if (/launcher\.exe$/.test(member.key)) return '启动器'
  return '关联程序'
}

const categories = [
  { id: 'installed', label: '已安装应用' },
  { id: 'system', label: '系统与后台' },
  { id: 'other', label: '其他程序' },
] as const

const categoryLabel = (id: ApplicationCategory) =>
  categories.find((item) => item.id === id)?.label

const groupByOptions: ReadonlyArray<{
  value: GroupByDimension
  label: string
}> = [
  { value: 'region', label: '按海内外' },
  { value: 'policy', label: '按线路' },
  { value: 'status', label: '按状态' },
]

type CategoryMenu = {
  row?: EnrichedRouteRow
  anchor?: HTMLElement
  position?: { top: number; left: number }
  mode: 'category' | 'context'
}

type GroupMenuState = {
  section: RouteSection
  anchorEl: HTMLElement
}

const builtinTargets = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'PASS-RULE',
  'COMPATIBLE',
  'GLOBAL',
])

function connectionExits(connection: Connection, adapters: RouteAdapter[]) {
  return connection.chains
    .filter((line) => !isApplicationRouteGroup(line))
    .map((line) => lineLabel(line, adapters))
    .join(' · ')
}

const connectionLine = (connection: Connection) =>
  connection.chains.find((line) => !isApplicationRouteGroup(line))

function websiteRowMatchesSearch(
  row: EnrichedRouteRow,
  search: string,
): boolean {
  if (!search) return true
  const candidates = [
    row.name,
    row.selector?.value,
    ...(row.siteDomains ?? []),
    ...(row.subdomains?.map((sub) => sub.name) ?? []),
  ]
  return candidates.some((value) => value?.toLowerCase().includes(search))
}

function anomalyMessage(anomaly: RouteAnomaly): string {
  if (anomaly.kind === 'domestic-on-proxy') {
    return `检测到 ${anomaly.rows.length} 个国内服务正经由海外节点`
  }
  return `检测到 ${anomaly.rows.length} 个 AI 服务正经由香港节点（可能导致不可用）`
}

function NetworkRoutes({ kind }: { kind: RouteKind }) {
  const isApp = kind === 'application'
  const pageVisible = useVisibility()
  const Icon = isApp ? AppsRounded : LanguageRounded
  const { palette } = useTheme()
  const isDark = palette.mode === 'dark'

  const {
    data,
    error: loadError,
    refetch,
  } = useQuery({
    ...networkRoutesQuery,
    refetchInterval: pageVisible ? networkRoutesQuery.refetchInterval : false,
  })
  const {
    data: installedApps,
    isPending: installedAppsLoading,
    error: installedAppsError,
    refetch: refetchInstalled,
  } = useQuery({
    ...installedApplicationsQuery,
    enabled: isApp,
  })
  const {
    data: processes,
    error: processesError,
    refetch: refetchProcesses,
  } = useQuery({
    ...runningApplicationsQuery,
    enabled: isApp,
    refetchInterval: pageVisible
      ? runningApplicationsQuery.refetchInterval
      : false,
  })
  const { response } = useConnectionData({ enabled: pageVisible })
  const connections = response.data?.activeConnections ?? noConnections
  const { proxyView } = useProxiesData()
  const { verge } = useVerge()

  const testUrl = verge?.default_latency_test?.trim()
  const members = useMemo(() => routeMembers(proxyView), [proxyView])
  const measurements = useMemo(
    () => ({
      members,
      testUrl:
        testUrl && isValidUrl(testUrl) ? testUrl : data?.application_test_url,
      timeout: verge?.default_latency_timeout || DEFAULT_DELAY_TIMEOUT,
    }),
    [
      data?.application_test_url,
      members,
      testUrl,
      verge?.default_latency_timeout,
    ],
  )

  const proxies = useMemo(() => {
    const names = [
      ...(proxyView?.groups
        .filter((group) => !(group.hidden && group.name.startsWith('Smart · ')))
        .map(({ name }) => name) ?? []),
      ...(proxyView?.standalone.map((id) => proxyView.records[id]?.name) ?? []),
    ]
    return [...new Set(names)].filter(
      (name) =>
        name &&
        !builtinTargets.has(name) &&
        !name.startsWith('super-clash-adapter-') &&
        !isApplicationRouteGroup(name) &&
        !name.includes(','),
    )
  }, [proxyView])

  const adapters = useMemo(
    () => (data?.adapters ?? []).filter((adapter) => !adapter.clashTunnel),
    [data?.adapters],
  )
  const smartCandidates = data?.smart_candidates ?? noSmartCandidates
  const options = useMemo(
    () => ({
      adapters,
      proxies,
      smartCandidates,
    }),
    [adapters, proxies, smartCandidates],
  )

  const defaults = useMemo(
    () => ({ ...DEFAULT_ROUTING_DEFAULTS, ...data?.routing_defaults }),
    [data?.routing_defaults],
  )
  const { effectiveRules } = useOptimisticNetworkRules(data?.rules ?? noRules)

  const links = useMemo(
    () =>
      remapApplicationLinks(
        data?.application_links ?? noApplicationLinks,
        processes?.pathAliases,
      ),
    [data?.application_links, processes?.pathAliases],
  )

  const appCards = useMemo(() => {
    if (!isApp) return []
    const rows = makeRouteRows(
      'application',
      effectiveRules,
      connections,
      installedApps,
      processes,
      links,
    )
    return groupApplications(rows, links, processes)
  }, [connections, effectiveRules, installedApps, isApp, links, processes])

  const enrichedAppCards = useMemo(
    () =>
      isApp
        ? enrichApplicationRows(
            appCards,
            data?.presets,
            defaults,
            data?.app_region_overrides,
            data?.resolved_smart_rules,
          )
        : [],
    [
      appCards,
      data?.app_region_overrides,
      data?.presets,
      data?.resolved_smart_rules,
      defaults,
      isApp,
    ],
  )

  const { serviceRows, liveCaptureRows } = useMemo(
    () =>
      isApp
        ? { serviceRows: [], liveCaptureRows: [] }
        : buildWebsiteViews(
            data?.presets,
            effectiveRules,
            connections,
            defaults,
            data?.resolved_smart_rules,
          ),
    [
      connections,
      data?.presets,
      data?.resolved_smart_rules,
      defaults,
      effectiveRules,
      isApp,
    ],
  )

  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState<ApplicationCategory>('installed')
  const [websiteTab, setWebsiteTab] = useState<WebsiteTab>('services')
  const [manualCategories, setManualCategories] = useLocalStorage<
    Partial<Record<string, ApplicationCategory>>
  >('application-category-overrides', {})
  const [storedGroupBy, setGroupBy] = useLocalStorage<GroupByDimension>(
    'network-route-group-by',
    'region',
  )
  const [storedView, setView] = useLocalStorage<RoutingViewMode>(
    'network-route-view-mode',
    'list',
  )
  const groupBy: GroupByDimension =
    storedGroupBy === 'policy' || storedGroupBy === 'status'
      ? storedGroupBy
      : 'region'
  const view: RoutingViewMode =
    storedView === 'grid' || storedView === 'board' ? storedView : 'list'

  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set(),
  )
  const [dismissedAnomalies, setDismissedAnomalies] = useState<
    Set<RouteAnomalyKind>
  >(() => new Set())
  const [anomalyFilterKind, setAnomalyFilterKind] =
    useState<RouteAnomalyKind | null>(null)
  const [defaultsDrawerOpen, setDefaultsDrawerOpen] = useState(false)
  const [groupMenu, setGroupMenu] = useState<GroupMenuState | null>(null)
  const [linkSource, setLinkSource] = useState<EnrichedRouteRow | null>(null)
  const [expandedCard, setExpandedCard] = useState<string | null>(null)
  const [categoryMenu, setCategoryMenu] = useState<CategoryMenu | null>(null)
  const [batch, setBatch] = useState(false)
  const [checkedPaths, setCheckedPaths] = useState(
    () => new Map<string, string>(),
  )
  const [batchResult, setBatchResult] = useState('')
  const resultRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<EnrichedRouteRow | null>(null)
  const [appPickerOpen, setAppPickerOpen] = useState(false)
  const [newRule, setNewRule] = useState<RouteDraft | null>(null)
  const [newTarget, setNewTarget] = useState<NetworkTarget | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(
    () => () => {
      setCategoryMenu(null)
      setGroupMenu(null)
      setSelected(null)
      setAppPickerOpen(false)
      setLinkSource(null)
      setNewRule(null)
      setDefaultsDrawerOpen(false)
    },
    [],
  )

  const allEnrichedRows = isApp ? enrichedAppCards : serviceRows
  const anomalies = useMemo(
    () => detectRouteAnomalies(allEnrichedRows, smartCandidates),
    [allEnrichedRows, smartCandidates],
  )
  const visibleAnomalies = useMemo(
    () => anomalies.filter((anomaly) => !dismissedAnomalies.has(anomaly.kind)),
    [anomalies, dismissedAnomalies],
  )
  const activeAnomaly = useMemo(
    () =>
      anomalyFilterKind
        ? (anomalies.find((anomaly) => anomaly.kind === anomalyFilterKind) ??
          null)
        : null,
    [anomalies, anomalyFilterKind],
  )

  const detail = useMemo(() => {
    if (!selected) return null
    const sourceList = isApp
      ? enrichedAppCards
      : [...serviceRows, ...liveCaptureRows]
    return (
      sourceList.find(({ key }) => key === selected.key) ?? {
        ...selected,
        connections: [],
      }
    )
  }, [enrichedAppCards, isApp, liveCaptureRows, selected, serviceRows])

  const detailCategory = detail ? manualCategories[detail.key] : undefined
  const savedWebsiteSelector =
    detail &&
    !detail.siteDomains?.length &&
    detail.rule &&
    (detail.rule.selector.kind === 'website' ||
      detail.selector?.kind === 'website')
      ? (detail.rule?.selector ?? detail.selector ?? null)
      : null

  const search = filter.trim().toLowerCase()

  const matchingAppRows = useMemo(
    () =>
      isApp
        ? enrichedAppCards.filter(
            (row) =>
              !search ||
              (row.members ?? [row]).some(({ name, selector }) =>
                [name, selector?.value].some((value) =>
                  value?.toLowerCase().includes(search),
                ),
              ),
          )
        : [],
    [enrichedAppCards, isApp, search],
  )

  const automaticCategory = useCallback(
    (row: RouteRow) => applicationCategory(row, processes?.windowsDirectory),
    [processes?.windowsDirectory],
  )

  const groups = useMemo(() => {
    const grouped: Record<ApplicationCategory, EnrichedRouteRow[]> = {
      installed: [],
      system: [],
      other: [],
    }
    if (!isApp) return grouped
    for (const row of matchingAppRows) {
      const group = manualCategories[row.key] ?? automaticCategory(row)
      grouped[group].push(row)
    }
    return grouped
  }, [automaticCategory, isApp, manualCategories, matchingAppRows])

  const matchingServiceRows = useMemo(
    () =>
      isApp
        ? []
        : serviceRows.filter((row) => websiteRowMatchesSearch(row, search)),
    [isApp, search, serviceRows],
  )

  const matchingLiveRows = useMemo(
    () =>
      isApp
        ? []
        : liveCaptureRows.filter((row) => websiteRowMatchesSearch(row, search)),
    [isApp, liveCaptureRows, search],
  )

  const baseRows = useMemo(() => {
    if (activeAnomaly) {
      return activeAnomaly.rows.filter((row) =>
        isApp
          ? !search ||
            (row.members ?? [row]).some(({ name, selector }) =>
              [name, selector?.value].some((value) =>
                value?.toLowerCase().includes(search),
              ),
            )
          : websiteRowMatchesSearch(row, search),
      )
    }
    if (isApp) return groups[category]
    return websiteTab === 'services' ? matchingServiceRows : matchingLiveRows
  }, [
    activeAnomaly,
    category,
    groups,
    isApp,
    matchingLiveRows,
    matchingServiceRows,
    search,
    websiteTab,
  ])

  const sections = useMemo(
    () => groupRowsByDimension(baseRows, groupBy),
    [baseRows, groupBy],
  )

  const virtualEntries = useMemo<VirtualEntry[]>(() => {
    if (groupBy === 'status') {
      return sections.flatMap((section) =>
        section.rows.map((row) => ({
          kind: 'row' as const,
          key: `row:${section.key}:${row.key}`,
          row,
          sectionKey: section.key,
        })),
      )
    }
    return flattenVirtualEntries(sections, collapsedSections)
  }, [collapsedSections, groupBy, sections])

  const allCollapsed =
    sections.length > 0 &&
    sections.every((section) => collapsedSections.has(section.key))

  const selectedCardRows = useMemo(
    () =>
      isApp
        ? enrichedAppCards.filter((card) => checkedPaths.has(card.key))
        : [],
    [checkedPaths, enrichedAppCards, isApp],
  )

  const batchPaths = useMemo(() => {
    const next = new Map(checkedPaths)
    for (const card of selectedCardRows) {
      for (const member of card.members ?? []) {
        if (member.selector) next.set(member.key, member.selector.value)
      }
    }
    return next
  }, [checkedPaths, selectedCardRows])

  const selectableRows = useMemo(
    () =>
      baseRows.flatMap(({ key, selector }) =>
        selector?.kind === 'application' ? [{ key, path: selector.value }] : [],
      ),
    [baseRows],
  )

  const allChecked =
    selectableRows.length > 0 &&
    selectableRows.every(({ key }) => checkedPaths.has(key))

  const inaccessibleNames = useMemo(
    () =>
      new Set(
        processes?.entries.flatMap(({ name, path }) =>
          path ? [] : [name.toLowerCase()],
        ),
      ),
    [processes?.entries],
  )

  const processPaths = useMemo(
    () =>
      baseRows.flatMap(({ installed, selector }) =>
        selector?.kind === 'application' && !installed?.iconPng
          ? [selector.value]
          : [],
      ),
    [baseRows],
  )
  const processIcons = useAppIcons(processPaths, isApp && !installedAppsLoading)

  const currentApp =
    newRule && newRule.selector.kind !== 'website'
      ? (newRule.selector.kind === 'applicationGroup'
          ? enrichedAppCards
          : enrichedAppCards.flatMap((card) =>
              card.members
                ? enrichApplicationRows(
                    card.members,
                    data?.presets,
                    defaults,
                    data?.app_region_overrides,
                    data?.resolved_smart_rules,
                  )
                : [card],
            )
        ).find(
          ({ key }) =>
            key ===
            selectorKey(
              { kind: 'application', value: newRule.selector.value },
              processes?.pathAliases,
            ),
        )
      : undefined

  const smartContext = useMemo<SmartResolutionContext>(
    () => ({
      isApp,
      defaults,
      candidates: smartCandidates,
    }),
    [defaults, isApp, smartCandidates],
  )

  async function run(action: () => Promise<unknown>) {
    setError('')
    setSaving(true)
    try {
      await action()
    } catch (reason) {
      setError(networkRouteError(reason))
    } finally {
      setSaving(false)
    }
  }

  const applyBatchMutations = useCallback(
    (mutations: NetworkRuleMutation[], successText?: string) => {
      if (mutations.length === 0) return
      setError('')
      void enqueueNetworkRuleBatch(mutations)
        .then(() => {
          if (successText) showNotice.success(successText)
        })
        .catch((reason) => {
          const message = networkRouteError(reason)
          setError(message)
          showNotice.error(message)
        })
    },
    [],
  )

  const handleSelectRowTarget = useCallback(
    (row: EnrichedRouteRow, target: NetworkTarget | null) => {
      const mutations = buildMutationsForTarget(row, target)
      applyBatchMutations(mutations)
    },
    [applyBatchMutations],
  )

  const handleRestoreRowPreset = useCallback(
    (row: EnrichedRouteRow) => {
      const mutations = buildRestorePresetMutations(row)
      applyBatchMutations(mutations, `${row.name} 已恢复默认预设`)
    },
    [applyBatchMutations],
  )

  const openAdvancedEditor = useCallback((row: EnrichedRouteRow) => {
    if (row.selector?.kind !== 'application') return
    const useGroup = Boolean(row.members?.length || row.groupRule)
    setError('')
    setNewRule({
      selector: useGroup
        ? { kind: 'applicationGroup', value: row.selector.value }
        : row.selector,
      name: row.name,
    })
  }, [])

  function associate(source: RouteRow, main: RouteRow | null) {
    void run(async () => {
      await updateApplicationLinks({ [source.key]: main?.key ?? null })
      setLinkSource(null)
      setSelected(null)
      showNotice.success(
        main
          ? `${source.name} 已关联到「${main.name}」`
          : `${source.name} 已拆分为单独的卡片`,
      )
    })
  }

  function changeCategory(target?: ApplicationCategory) {
    if (!categoryMenu) return
    const { row } = categoryMenu
    const keys = row ? [row.key] : [...checkedPaths.keys()]
    const next = { ...manualCategories }
    for (const key of keys) {
      if (target) next[key] = target
      else delete next[key]
    }
    setManualCategories(next)
    setCategoryMenu(null)
    if (row) setSelected(null)
    else {
      setCheckedPaths(new Map())
      setBatch(false)
    }
    const subject = row ? row.name : `${keys.length} 个应用`
    showNotice.success(
      target
        ? `${subject} 已移到「${categoryLabel(target)}」`
        : `${subject} 已恢复自动分类`,
    )
  }

  function changeRegionOverride(
    row: EnrichedRouteRow,
    region: AppRegionClass | null,
  ) {
    if (row.selector?.kind !== 'application') return
    const path = row.selector.value
    setCategoryMenu(null)
    void run(async () => {
      await saveAppRegionOverride(path, region)
      const label = APP_REGION_OVERRIDE_OPTIONS.find(
        (option) => option.value === region,
      )?.label
      showNotice.success(
        region
          ? `${row.name} 已归属为「${label}」`
          : `${row.name} 已恢复自动识别归属`,
      )
    })
  }

  function applyBatchAction(action: 'direct' | 'subscription' | 'smart') {
    const mutations: NetworkRuleMutation[] = []
    for (const card of selectedCardRows) {
      const target: NetworkTarget =
        action === 'direct'
          ? { kind: 'direct' }
          : action === 'subscription'
            ? { kind: 'subscription' }
            : defaultSmartTargetForRow(card, smartContext)

      if (card.members?.length && card.selector?.kind === 'application') {
        mutations.push({
          selector: { kind: 'applicationGroup', value: card.selector.value },
          target,
          fallbacks: null,
        })
        for (const member of card.members) {
          if (member.rule && member.selector) {
            mutations.push({
              selector: member.selector,
              target: null,
              fallbacks: null,
            })
          }
        }
      } else {
        mutations.push(...buildMutationsForTarget(card, target))
      }
    }

    const actionLabel =
      action === 'direct'
        ? '直连'
        : action === 'subscription'
          ? '跟随订阅'
          : '默认智能'
    const count = batchPaths.size || selectedCardRows.length
    applyBatchMutations(mutations)
    setBatchResult(`已将 ${count} 个程序设为${actionLabel}`)
    setCheckedPaths(new Map())
    setBatch(false)
  }

  function applyGroupAction(section: RouteSection, action: GroupBatchAction) {
    const mutations = buildGroupBatchMutations(
      section.rows,
      action,
      smartContext,
    )
    setGroupMenu(null)
    if (mutations.length === 0) return
    const actionName =
      action === 'direct'
        ? '全部直连'
        : action === 'subscription'
          ? '全部跟随订阅'
          : action === 'smart'
            ? '全部默认智能'
            : '恢复本组预设'
    applyBatchMutations(mutations, `已将「${section.label}」设为${actionName}`)
  }

  function applyAnomalyFix(anomaly: RouteAnomaly) {
    const mutations = buildAnomalyFixMutations(anomaly, smartContext)
    if (mutations.length === 0) return
    const label =
      anomaly.kind === 'domestic-on-proxy'
        ? `已将 ${anomaly.rows.length} 个国内服务一键直连`
        : `已将 ${anomaly.rows.length} 个 AI 服务切换为默认智能`
    applyBatchMutations(mutations, label)
    if (anomalyFilterKind === anomaly.kind) {
      setAnomalyFilterKind(null)
    }
  }

  function toggleSectionCollapse(sectionKey: string) {
    setCollapsedSections((current) => {
      const next = new Set(current)
      if (next.has(sectionKey)) next.delete(sectionKey)
      else next.add(sectionKey)
      return next
    })
  }

  function toggleAllSections() {
    if (allCollapsed) {
      setCollapsedSections(new Set())
    } else {
      setCollapsedSections(new Set(sections.map((section) => section.key)))
    }
  }

  function addRule() {
    setError('')
    setNewTarget(null)
    if (isApp) {
      setAppPickerOpen(true)
    } else {
      setNewRule({ selector: { kind, value: '' } })
    }
  }

  function selectApplication(app: Pick<InstalledApplication, 'name' | 'path'>) {
    const selector = { kind: 'application', value: app.path } as const
    setError('')
    setNewRule({ selector, name: app.name })
    setAppPickerOpen(false)
  }

  function saveNewRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (newRule?.selector.kind === 'website' && newRule.selector.value.trim()) {
      void run(async () => {
        await saveNetworkRule(
          newRule.selector,
          newTarget ?? { kind: 'subscription' },
        )
        setWebsiteTab('services')
        setNewRule(null)
      })
    }
  }

  const header = (
    <div className="network-route-tools">
      <Button
        size="small"
        variant="outlined"
        startIcon={<TuneRounded fontSize="small" />}
        onClick={() => setDefaultsDrawerOpen(true)}
        disabled={!data}
      >
        默认策略
      </Button>
      <Button
        size="small"
        variant="outlined"
        startIcon={isApp ? undefined : <AddRounded />}
        onClick={addRule}
        disabled={!data || saving}
      >
        {isApp ? '选择应用' : '添加网站'}
      </Button>
      {isApp && (
        <Button
          size="small"
          variant={batch ? 'contained' : 'outlined'}
          disabled={!data || saving}
          aria-pressed={batch}
          onClick={() => {
            if (!batch && view === 'board') {
              setView('list')
            }
            setBatch(!batch)
            setCheckedPaths(new Map())
            setBatchResult('')
          }}
        >
          {batch ? '完成' : '批量设置'}
        </Button>
      )}
    </div>
  )

  const renderGroupHeader = (
    entry: Extract<VirtualEntry, { kind: 'header' }>,
  ) => {
    const { section, collapsed } = entry
    const totalConnections = section.rows.reduce(
      (sum, row) => sum + row.connections.length,
      0,
    )

    return (
      <div className="network-route-group-header">
        <button
          type="button"
          className="network-route-group-header__toggle"
          aria-expanded={!collapsed}
          onClick={() => toggleSectionCollapse(section.key)}
        >
          {collapsed ? (
            <ChevronRightRounded fontSize="small" />
          ) : (
            <ExpandMoreRounded fontSize="small" />
          )}
          <strong>{section.label}</strong>
          <span className="network-route-count">{section.rows.length}</span>
          {(totalConnections > 0 || (isApp && section.runningCount > 0)) && (
            <span className="network-route-group-header__active">
              {totalConnections > 0
                ? `${section.activeCount} 活跃 · ${totalConnections} 条连接`
                : `${section.runningCount} 运行中`}
            </span>
          )}
        </button>

        <Button
          size="small"
          className="network-route-group-header__action"
          endIcon={<ExpandMoreRounded fontSize="small" />}
          aria-haspopup="menu"
          disabled={!data}
          onClick={(event) =>
            setGroupMenu({ section, anchorEl: event.currentTarget })
          }
        >
          整组设为
        </Button>
      </div>
    )
  }

  const renderRouteRow = (row: EnrichedRouteRow) => {
    const exits = [
      ...new Set(
        row.connections
          .map(connectionLine)
          .filter((line): line is string => line !== undefined),
      ),
    ]
    const { selector, rule } = row
    const hasSubdomains = Boolean(row.subdomains?.length)
    const expandable = Boolean(row.members || hasSubdomains)
    const expanded = expandedCard === row.key
    const membersId = expandable
      ? `network-route-members-${encodeURIComponent(row.key)}`
      : undefined
    const openRow = () => {
      if (expandable) setExpandedCard(expanded ? null : row.key)
      else setSelected(row)
    }
    const activeCount = row.connections.length
    const running = isRouteRunning(row)
    const unknown =
      !processes ||
      inaccessibleNames.has(fileName(selector?.value ?? row.name).toLowerCase())
    const status = isApp
      ? running
        ? row.members &&
          !row.members.some(
            (member) =>
              isRouteRunning(member) &&
              fileName(member.key) === fileName(row.key),
          )
          ? '后台运行'
          : '已运行'
        : unknown
          ? '状态未知'
          : '未启动'
      : running
        ? '有活动连接'
        : '无活动连接'

    const regionBadge = regionClassBadgeLabel(row.regionClass)
    const mixedRoutes = row.members?.some(
      (member) =>
        targetKey((member.rule ?? member.inheritedRule)?.target) !==
        targetKey(row.effectiveTarget),
    )

    const websiteSubtitle = (() => {
      if (row.siteDomains?.length) {
        const preview = row.siteDomains.slice(0, 2).join(', ')
        const more =
          row.siteDomains.length > 2 ? ` 等 ${row.siteDomains.length} 域名` : ''
        const subHint = hasSubdomains
          ? ` · ${row.subdomains!.length} 个子域`
          : ''
        return `${preview}${more}${subHint}`
      }
      if (hasSubdomains) {
        return `共 ${row.subdomains!.length} 个子域名${rule ? ' · 已保存' : ''}`
      }
      if (rule) return '已保存'
      return null
    })()

    return (
      <div
        className="network-route-grid network-route-row"
        data-running={running}
        key={row.key}
        onContextMenu={
          isApp && row.key !== '\u0000'
            ? (event) => {
                event.preventDefault()
                setCategoryMenu({
                  row,
                  position: { left: event.clientX, top: event.clientY },
                  mode: 'context',
                })
              }
            : undefined
        }
      >
        <div className="network-route-identity">
          {isApp && batch && selector && (
            <Checkbox
              size="small"
              checked={checkedPaths.has(row.key)}
              disabled={saving}
              slotProps={{
                input: { 'aria-label': `选择 ${row.name}` },
              }}
              onChange={(_, checked) =>
                setCheckedPaths((current) => {
                  const next = new Map(current)
                  if (checked) next.set(row.key, selector.value)
                  else next.delete(row.key)
                  return next
                })
              }
            />
          )}
          <button
            className="network-route-open"
            type="button"
            aria-expanded={expandable ? expanded : undefined}
            aria-controls={membersId}
            onClick={openRow}
          >
            {isApp ? (
              <ApplicationIcon
                iconPng={
                  row.installed?.iconPng ??
                  (selector && processIcons?.[selector.value])
                }
                fallbackName={row.name}
              />
            ) : (
              <span className="network-route-icon">
                <Icon fontSize="small" />
              </span>
            )}
            <span>
              <span className="network-route-title-line">
                <strong>{row.name}</strong>
                {regionBadge && (
                  <span
                    className="network-route-region-tag"
                    data-region={row.regionClass}
                  >
                    {regionBadge}
                  </span>
                )}
              </span>
              {row.members ? (
                <small className="network-route-members">
                  共 {row.members.length} 个程序
                  {mixedRoutes ? ' · 成员线路不同' : ''}
                </small>
              ) : isApp && row.selector ? (
                <small title={row.selector.value}>{row.selector.value}</small>
              ) : (
                websiteSubtitle && (
                  <small title={websiteSubtitle}>{websiteSubtitle}</small>
                )
              )}
            </span>
          </button>
        </div>

        <div className="network-route-live">
          <div className="network-route-status">
            <strong data-running={running}>{status}</strong>
            {running && (
              <span>
                {activeCount ? `${activeCount} 条连接` : '无活动连接'}
              </span>
            )}
          </div>
          {exits.length > 0 && (
            <div className="network-route-live-lines">
              {exits.map((line) => (
                <span key={line} className="network-route-live-line">
                  <span title={lineLabel(line, adapters)}>
                    {lineLabel(line, adapters)}
                  </span>
                  <LineLatency line={line} measurements={measurements} />
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="network-route-policy-cell">
          {isRowConfigurable(row) ? (
            <RoutePolicyStrip
              compact={view === 'grid'}
              label={row.name}
              policy={row.effectivePolicy}
              target={row.effectiveTarget}
              isPreset={row.isPreset}
              fallbackCount={row.fallbackCount}
              resolvedFallbackNote={row.resolvedFallbackNote}
              disabled={!data}
              isWebsite={!isApp}
              probeHint={row.probeHint}
              defaults={defaults}
              options={options}
              measurements={measurements}
              onSelectTarget={(nextTarget) =>
                handleSelectRowTarget(row, nextTarget)
              }
              onRestorePreset={
                canRestoreRowPreset(row)
                  ? () => handleRestoreRowPreset(row)
                  : undefined
              }
              onOpenAdvanced={
                isApp && row.selector?.kind === 'application'
                  ? () => openAdvancedEditor(row)
                  : undefined
              }
            />
          ) : (
            <span className="network-route-muted">
              {isApp ? '无法读取程序路径' : '按现有规则'}
            </span>
          )}
        </div>

        <button
          className="network-route-arrow"
          type="button"
          aria-label={
            row.members
              ? `${expanded ? '收起 ' : '展开 '}${row.name} 的程序`
              : hasSubdomains
                ? `${expanded ? '收起 ' : '展开 '}${row.name} 的子域名`
                : `查看 ${row.name}${isApp ? ' 的分类和连接' : ' 的连接'}`
          }
          aria-expanded={expandable ? expanded : undefined}
          aria-controls={membersId}
          onClick={openRow}
        >
          {expanded && expandable ? (
            <ExpandMoreRounded />
          ) : (
            <ChevronRightRounded />
          )}
        </button>

        {row.members && (
          <div
            className="network-route-programs"
            id={membersId}
            hidden={!expanded}
          >
            <ul aria-label={`${row.name} 的程序`}>
              {row.members.map((member) => {
                const path = member.selector?.value ?? member.name
                const memberRunning = isRouteRunning(member)
                return (
                  <li key={member.key}>
                    <strong title={path}>{fileName(path)}</strong>
                    <span data-running={memberRunning}>
                      {memberRunning ? '运行中' : '未运行'}
                    </span>
                    <code>{member.selector?.value ?? '无法读取程序路径'}</code>
                  </li>
                )
              })}
            </ul>
            <Button size="small" onClick={() => setSelected(row)}>
              管理关联程序
            </Button>
          </div>
        )}

        {!row.members && hasSubdomains && (
          <div
            className="network-route-programs"
            id={membersId}
            hidden={!expanded}
          >
            <ul aria-label={`${row.name} 的子域名`}>
              {row.subdomains!.map((sub) => {
                const subExits = [
                  ...new Set(
                    sub.connections
                      .map(connectionLine)
                      .filter((line): line is string => line !== undefined),
                  ),
                ]
                return (
                  <li key={sub.key}>
                    <strong title={sub.name}>{sub.name}</strong>
                    <span data-running={sub.connections.length > 0}>
                      {sub.connections.length > 0
                        ? `${sub.connections.length} 条连接`
                        : sub.rule
                          ? `已设：${targetLabel(sub.rule.target, adapters)}`
                          : '暂无连接'}
                    </span>
                    {subExits.length > 0 && (
                      <div className="network-route-live-lines network-route-subdomain-exits">
                        {subExits.map((line) => (
                          <span key={line} className="network-route-live-line">
                            <span title={lineLabel(line, adapters)}>
                              {lineLabel(line, adapters)}
                            </span>
                            <LineLatency
                              line={line}
                              measurements={measurements}
                            />
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
            <Button size="small" onClick={() => setSelected(row)}>
              查看连接详情
            </Button>
          </div>
        )}
      </div>
    )
  }

  const enrichedDetailMembers = useMemo(
    () =>
      detail?.members
        ? enrichApplicationRows(
            detail.members,
            data?.presets,
            defaults,
            data?.app_region_overrides,
            data?.resolved_smart_rules,
          )
        : [],
    [
      data?.app_region_overrides,
      data?.presets,
      data?.resolved_smart_rules,
      defaults,
      detail?.members,
    ],
  )

  const content = (
    <Box
      component="main"
      className="network-routes"
      data-theme={palette.mode}
      data-page={kind}
      sx={({ palette }) => ({
        '--route-text': palette.text.primary,
        '--route-muted': palette.text.secondary,
        '--route-accent': palette.primary.main,
        '--route-line': palette.divider,
      })}
    >
      {data && !data.active && (
        <div className="network-route-paused">
          <span>切换到规则模式后，应用和网站分流规则生效。</span>
          <Button
            size="small"
            component={Link}
            to={navigationItems.proxies.path}
          >
            前往切换模式
          </Button>
        </div>
      )}
      {error && !appPickerOpen && !newRule && !detail && (
        <p className="network-route-error" role="alert">
          {error}
        </p>
      )}
      {loadError && (
        <div className="network-route-error" role="alert">
          读取网络状态失败。<Button onClick={() => void refetch()}>重试</Button>
        </div>
      )}
      {installedAppsError && (
        <div className="network-route-error" role="alert">
          读取已安装应用失败。
          <Button onClick={() => void refetchInstalled()}>重试</Button>
        </div>
      )}
      {processesError && (
        <div className="network-route-error" role="alert">
          无法刷新应用运行状态。
          <Button onClick={() => void refetchProcesses()}>重试</Button>
        </div>
      )}

      <section
        className="network-route-panel"
        aria-label={isApp ? '应用出口' : '网站出口'}
      >
        {visibleAnomalies.length > 0 && (
          <div className="network-route-anomalies" aria-label="分流异常提醒">
            {visibleAnomalies.map((anomaly) => {
              const isViewing = anomalyFilterKind === anomaly.kind
              return (
                <div
                  key={anomaly.kind}
                  className="network-route-anomaly-banner"
                  data-kind={anomaly.kind}
                  role="status"
                >
                  <div className="network-route-anomaly-banner__text">
                    <WarningAmberRounded fontSize="small" />
                    <span>{anomalyMessage(anomaly)}</span>
                  </div>
                  <div className="network-route-anomaly-banner__actions">
                    <Button
                      size="small"
                      variant={isViewing ? 'contained' : 'text'}
                      onClick={() => {
                        if (isViewing) {
                          setAnomalyFilterKind(null)
                        } else {
                          if (!isApp) setWebsiteTab('services')
                          setAnomalyFilterKind(anomaly.kind)
                          resultRef.current?.scrollTo(0, 0)
                        }
                      }}
                    >
                      {isViewing ? '显示全部' : '查看'}
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => applyAnomalyFix(anomaly)}
                    >
                      {anomaly.kind === 'domestic-on-proxy'
                        ? '一键直连'
                        : '一键切为默认智能'}
                    </Button>
                    <IconButton
                      size="small"
                      aria-label="关闭此提醒"
                      onClick={() => {
                        setDismissedAnomalies((current) => {
                          const next = new Set(current)
                          next.add(anomaly.kind)
                          return next
                        })
                        if (anomalyFilterKind === anomaly.kind) {
                          setAnomalyFilterKind(null)
                        }
                      }}
                    >
                      <CloseRounded fontSize="small" />
                    </IconButton>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="network-route-toolbar">
          <TextField
            className="network-route-search"
            size="small"
            type="search"
            placeholder={isApp ? '筛选应用列表' : '筛选网站列表'}
            value={filter}
            slotProps={{
              htmlInput: {
                'aria-label': isApp ? '筛选应用列表' : '筛选网站列表',
              },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
            onChange={(event) => {
              setFilter(event.target.value)
              resultRef.current?.scrollTo(0, 0)
            }}
          />

          {isApp ? (
            <Tabs
              className="network-route-categories"
              value={category}
              onChange={(_, next: ApplicationCategory) => {
                setAnomalyFilterKind(null)
                setCategory(next)
                resultRef.current?.scrollTo(0, 0)
              }}
              variant="scrollable"
              scrollButtons="auto"
              aria-label="应用分类"
            >
              {categories.map(({ id, label }) => (
                <Tab
                  key={id}
                  value={id}
                  label={
                    <span>
                      {label}
                      <span className="network-route-count">
                        {groups[id].length}
                      </span>
                    </span>
                  }
                  id={`network-route-tab-${id}`}
                  aria-controls="network-route-application-list"
                />
              ))}
            </Tabs>
          ) : (
            <Tabs
              className="network-route-categories"
              value={websiteTab}
              onChange={(_, next: WebsiteTab) => {
                setAnomalyFilterKind(null)
                setWebsiteTab(next)
                resultRef.current?.scrollTo(0, 0)
              }}
              variant="scrollable"
              scrollButtons="auto"
              aria-label="网站分类"
            >
              <Tab
                value="services"
                label={
                  <span>
                    常用站点
                    <span className="network-route-count">
                      {matchingServiceRows.length}
                    </span>
                  </span>
                }
                id="network-route-tab-services"
                aria-controls="network-route-website-list"
              />
              <Tab
                value="live"
                label={
                  <span>
                    实时捕获
                    <span className="network-route-count">
                      {matchingLiveRows.length}
                    </span>
                  </span>
                }
                id="network-route-tab-live"
                aria-controls="network-route-website-list"
              />
            </Tabs>
          )}
        </div>

        <div className="network-route-subtoolbar">
          <div
            className="network-route-segment"
            role="group"
            aria-label="分组方式"
          >
            {groupByOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className="network-route-segment__btn"
                aria-pressed={groupBy === option.value}
                onClick={() => {
                  setGroupBy(option.value)
                  resultRef.current?.scrollTo(0, 0)
                }}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="network-route-subtoolbar__right">
            {groupBy !== 'status' &&
              view !== 'board' &&
              sections.length > 0 && (
                <Button
                  size="small"
                  className="network-route-collapse-all"
                  startIcon={
                    allCollapsed ? (
                      <UnfoldMoreRounded fontSize="small" />
                    ) : (
                      <UnfoldLessRounded fontSize="small" />
                    )
                  }
                  onClick={toggleAllSections}
                >
                  {allCollapsed ? '全部展开' : '全部收起'}
                </Button>
              )}

            <ToggleButtonGroup
              exclusive
              size="small"
              value={view}
              aria-label="视图模式"
              className="network-route-view-switch"
              onChange={(_, next: RoutingViewMode | null) => {
                if (!next) return
                if (next === 'board' && batch) {
                  setBatch(false)
                  setCheckedPaths(new Map())
                }
                setView(next)
                resultRef.current?.scrollTo(0, 0)
              }}
            >
              <ToggleButton value="list" aria-label="列表视图" title="列表视图">
                <ViewListRounded fontSize="small" />
                <span>列表</span>
              </ToggleButton>
              <ToggleButton value="grid" aria-label="卡片视图" title="卡片视图">
                <AppsRounded fontSize="small" />
                <span>卡片</span>
              </ToggleButton>
              <ToggleButton
                value="board"
                aria-label="线路看板"
                title="线路看板"
              >
                <ViewKanbanRounded fontSize="small" />
                <span>线路看板</span>
              </ToggleButton>
            </ToggleButtonGroup>
          </div>
        </div>

        {activeAnomaly && (
          <div className="network-route-active-filter" role="status">
            <span>
              已筛选：{anomalyMessage(activeAnomaly)}（共 {baseRows.length} 项）
            </span>
            <Button
              size="small"
              variant="outlined"
              startIcon={<CloseRounded fontSize="small" />}
              onClick={() => setAnomalyFilterKind(null)}
            >
              重置筛选
            </Button>
          </div>
        )}

        {isApp && batch && view !== 'board' && (
          <div className="network-route-batch">
            <Button
              size="small"
              disabled={saving || !selectableRows.length}
              onClick={() => {
                setCheckedPaths((current) => {
                  const next = new Map(current)
                  for (const { key, path } of selectableRows) {
                    if (allChecked) next.delete(key)
                    else next.set(key, path)
                  }
                  return next
                })
              }}
            >
              {allChecked ? '取消选择筛选结果' : '全选筛选结果'}
            </Button>
            <span>
              已选 {checkedPaths.size} 个应用
              {batchPaths.size > checkedPaths.size &&
                `，批量设线路将应用到全部 ${batchPaths.size} 个程序`}
            </span>
            <Button
              size="small"
              disabled={!checkedPaths.size || saving}
              onClick={() => setCheckedPaths(new Map())}
            >
              清空
            </Button>
            <Button
              size="small"
              disabled={!checkedPaths.size || saving}
              onClick={(event) =>
                setCategoryMenu({
                  anchor: event.currentTarget,
                  mode: 'category',
                })
              }
              endIcon={<ExpandMoreRounded />}
              aria-haspopup="menu"
            >
              更改分类
            </Button>
            <Button
              size="small"
              variant="contained"
              disabled={!checkedPaths.size || saving}
              onClick={() => applyBatchAction('direct')}
            >
              设为直连
            </Button>
            <Button
              size="small"
              disabled={!checkedPaths.size || saving}
              onClick={() => applyBatchAction('subscription')}
            >
              设为跟随订阅
            </Button>
            <Button
              size="small"
              disabled={!checkedPaths.size || saving}
              onClick={() => applyBatchAction('smart')}
            >
              设为默认智能
            </Button>
          </div>
        )}
        {batchResult && (
          <div className="network-route-batch" role="status">
            {batchResult}
          </div>
        )}

        {view === 'board' ? (
          <RouteKanbanBoard
            rows={baseRows}
            isApp={isApp}
            defaults={defaults}
            options={options}
            measurements={measurements}
            processIcons={processIcons}
            disabled={!data}
            onSelectTarget={handleSelectRowTarget}
            onRestorePreset={handleRestoreRowPreset}
            onOpenAdvanced={isApp ? openAdvancedEditor : undefined}
            onSelectRow={(row) => setSelected(row)}
          />
        ) : (
          <RouteResults
            entries={virtualEntries}
            scrollRef={resultRef}
            grid={view === 'grid'}
            id={
              isApp
                ? 'network-route-application-list'
                : 'network-route-website-list'
            }
            role="tabpanel"
            aria-labelledby={
              isApp
                ? `network-route-tab-${category}`
                : `network-route-tab-${websiteTab}`
            }
            header={
              view === 'list' && (
                <div
                  className="network-route-grid network-route-columns"
                  aria-hidden="true"
                >
                  <span>{isApp ? '应用' : '域名'}</span>
                  <span>状态与当前线路</span>
                  <span>使用哪条线路</span>
                </div>
              )
            }
            renderHeader={renderGroupHeader}
            empty={
              <div className="network-route-empty">
                <span className="network-route-icon">
                  <Icon />
                </span>
                <strong>
                  {!data && !loadError
                    ? '读取网络状态中…'
                    : isApp && category === 'installed' && installedAppsLoading
                      ? '正在读取已安装应用…'
                      : search
                        ? '找不到匹配项'
                        : isApp
                          ? '此分类暂无应用'
                          : websiteTab === 'services'
                            ? '暂无常用站点'
                            : '还没有实时网站活动'}
                </strong>
                {!isApp && websiteTab === 'live' && !search && data?.active && (
                  <p>建立连接后会显示在这里。</p>
                )}
              </div>
            }
          >
            {renderRouteRow}
          </RouteResults>
        )}
      </section>

      {(appPickerOpen || linkSource) && (
        <InstalledApplicationPicker
          windowsDirectory={processes?.windowsDirectory}
          busy={saving}
          browseError={error}
          association={
            linkSource
              ? {
                  name: linkSource.name,
                  choices: enrichedAppCards.flatMap((card) =>
                    card.installed &&
                    card.key !== linkSource.key &&
                    !links[card.key]
                      ? [card.installed]
                      : [],
                  ),
                }
              : undefined
          }
          onClose={() => {
            setAppPickerOpen(false)
            setLinkSource(null)
          }}
          onSelect={(app) => {
            if (!linkSource) return selectApplication(app)
            const main = enrichedAppCards.find(
              (card) => card.installed?.path === app.path,
            )
            if (main) associate(linkSource, main)
          }}
          onBrowse={() =>
            void run(async () => {
              const path = await browseNetworkApplication()
              if (typeof path === 'string') {
                selectApplication({ name: fileName(path), path })
              }
            })
          }
        />
      )}

      {newRule && newRule.selector.kind !== 'website' && data && (
        <ApplicationRouteEditor
          name={newRule.name ?? fileName(newRule.selector.value)}
          path={newRule.selector.value}
          group={newRule.selector.kind === 'applicationGroup'}
          rule={
            newRule.selector.kind === 'applicationGroup'
              ? (currentApp?.groupRule ??
                (currentApp?.effectiveTarget && currentApp.isPreset
                  ? {
                      selector: newRule.selector,
                      target: currentApp.effectiveTarget,
                    }
                  : undefined))
              : (currentApp?.rule ??
                currentApp?.inheritedRule ??
                (currentApp?.effectiveTarget &&
                currentApp.isPreset &&
                currentApp.selector
                  ? {
                      selector: currentApp.selector,
                      target: currentApp.effectiveTarget,
                    }
                  : undefined))
          }
          defaultDirect={
            OS_PLATFORM === 'win32' &&
            (!currentApp?.installed ||
              currentApp.installed.system ||
              Boolean(currentApp.installed.backgroundService))
          }
          explicitSubscription={Boolean(
            currentApp?.inheritedRule || currentApp?.hasPreset,
          )}
          options={options}
          measurements={measurements}
          timeout={data.application_timeout_ms}
          saving={saving}
          error={error}
          onClose={() => setNewRule(null)}
          onClear={
            (
              newRule.selector.kind === 'applicationGroup'
                ? currentApp?.groupRule
                : currentApp?.rule &&
                  (currentApp.inheritedRule || currentApp.hasPreset)
            )
              ? () =>
                  void run(async () => {
                    await saveNetworkRule(newRule.selector, null)
                    setNewRule(null)
                  })
              : undefined
          }
          onSave={(primary, fallbacks) =>
            void run(async () => {
              await saveNetworkRule(newRule.selector, primary, fallbacks)
              if (newRule.selector.kind === 'applicationGroup') {
                showNotice.success('已保存应用组默认线路')
              }
              setNewRule(null)
            })
          }
        />
      )}

      <Dialog
        open={newRule?.selector.kind === 'website'}
        onClose={() => !saving && setNewRule(null)}
        fullWidth
        maxWidth="xs"
      >
        <form onSubmit={saveNewRule}>
          <DialogTitle>添加网站规则</DialogTitle>
          <DialogContent className="network-route-form">
            <TextField
              autoFocus
              label="网站域名"
              placeholder="example.com"
              value={newRule?.selector.value ?? ''}
              onChange={(event) =>
                setNewRule({
                  selector: { kind: 'website', value: event.target.value },
                })
              }
              fullWidth
              required
            />
            <ExitSelect
              name="网站的出口"
              target={newTarget}
              options={options}
              onChange={setNewTarget}
              disabled={saving}
            />
            {newTarget?.kind === 'smart' && (
              <p className="network-route-muted">
                使用时约每 5 分钟通过候选线路测试该域名的 HTTPS
                首页。地区按线路名和旗帜判断，没有符合条件的线路时暂停连接。
              </p>
            )}
            {error && (
              <p className="network-route-error" role="alert">
                {error}
              </p>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setNewRule(null)} disabled={saving}>
              取消
            </Button>
            <Button
              type="submit"
              variant="contained"
              disabled={saving || !newRule?.selector.value.trim()}
            >
              保存
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Right-side Liquid Glass Default Routing Drawer (wired in Task 9) */}
      <Drawer
        anchor="right"
        open={defaultsDrawerOpen}
        onClose={() => setDefaultsDrawerOpen(false)}
        slotProps={{
          paper: {
            sx: {
              width: 'min(520px, 90vw)',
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
            默认策略与动态预设
          </Typography>
          <IconButton
            size="small"
            aria-label="关闭默认策略"
            onClick={() => setDefaultsDrawerOpen(false)}
          >
            <CloseRounded fontSize="small" />
          </IconButton>
        </Box>
        <Box
          sx={{ flex: 1, overflowY: 'auto', p: 2.5 }}
          data-testid="routing-defaults-drawer-body"
        >
          <div className="network-route-defaults-shell">
            <p className="network-route-muted">
              全局默认策略配置面板（将在 Task 9 中挂载{' '}
              <code>SettingRoutingDefaults</code>）。当前生效的预设摘要：
            </p>
            <dl className="network-route-defaults-summary">
              <div>
                <dt>默认智能选线</dt>
                <dd>
                  {compactSmartLabel({
                    probe: defaults.defaultSmartProbe,
                    region: defaults.defaultSmartRegion,
                  })}
                </dd>
              </div>
              <div>
                <dt>AI 专属默认地区</dt>
                <dd>{smartRegionLabel(defaults.defaultAiRegion)}</dd>
              </div>
              <div>
                <dt>国内应用与网站预设直连</dt>
                <dd>
                  {defaults.presetDomesticAppsDirect
                    ? '应用已开启'
                    : '应用关闭'}{' '}
                  ·{' '}
                  {defaults.presetDomesticWebsitesDirect
                    ? '网站已开启'
                    : '网站关闭'}
                </dd>
              </div>
              <div>
                <dt>AI 预设智能选线</dt>
                <dd>{defaults.presetAiSmart ? '已开启' : '已关闭'}</dd>
              </div>
              <div>
                <dt>系统与后台服务默认</dt>
                <dd>{applicationPolicies[defaults.systemBackgroundDefault]}</dd>
              </div>
            </dl>
          </div>
        </Box>
      </Drawer>

      <Drawer
        anchor="right"
        open={detail !== null}
        onClose={() => setSelected(null)}
        slotProps={{
          paper: {
            sx: {
              bgcolor: isDark
                ? 'rgba(20, 24, 34, 0.82)'
                : 'rgba(250, 252, 255, 0.84)',
              backdropFilter: 'var(--glass-blur-heavy)',
              WebkitBackdropFilter: 'var(--glass-blur-heavy)',
              borderLeft: '1px solid var(--hairline)',
              boxShadow: 'var(--glass-rim), var(--glass-depth)',
            },
          },
        }}
      >
        {detail && (
          <aside className="network-route-detail">
            <header>
              <h2>{detail.name}</h2>
              <Button onClick={() => setSelected(null)}>关闭</Button>
            </header>

            {isApp && !detail.members && (
              <p className="network-route-program-path">
                启动路径 ·{' '}
                <code>{detail.selector?.value ?? '无法读取程序路径'}</code>
              </p>
            )}

            {!isApp && detail.siteDomains && detail.siteDomains.length > 0 && (
              <p className="network-route-program-path">
                涵盖域名 · <code>{detail.siteDomains.join(', ')}</code>
              </p>
            )}

            {isApp && detail.key !== '\u0000' && (
              <Box sx={{ mt: 2, mb: 2 }}>
                <Button
                  variant="outlined"
                  fullWidth
                  aria-haspopup="menu"
                  sx={{ justifyContent: 'space-between' }}
                  endIcon={<ExpandMoreRounded />}
                  onClick={(event) =>
                    setCategoryMenu({
                      row: detail,
                      anchor: event.currentTarget,
                      mode: 'category',
                    })
                  }
                >
                  应用分类 ·{' '}
                  {detailCategory
                    ? categoryLabel(detailCategory)
                    : `自动识别为${categoryLabel(automaticCategory(detail))}`}
                </Button>
                <Box
                  component="p"
                  sx={{ mt: 0.75, fontSize: 12.5, color: 'text.secondary' }}
                >
                  更改分类只会移动列表中的位置，不会改变联网规则。
                </Box>
              </Box>
            )}

            {isApp && detail.selector?.kind === 'application' && (
              <Box
                className="network-route-detail-region"
                sx={{ mt: 1.5, mb: 2.5 }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    mb: 1,
                  }}
                >
                  <strong>海内外归属</strong>
                  <span className="network-route-muted">
                    {detail.manualRegionClass
                      ? `手动：${rawRegionClassLabel(detail.manualRegionClass)}`
                      : `自动：${rawRegionClassLabel(detail.rawRegionClass)}`}
                  </span>
                </Box>
                <ToggleButtonGroup
                  exclusive
                  fullWidth
                  size="small"
                  value={detail.manualRegionClass ?? 'auto'}
                  disabled={saving}
                  aria-label="海内外归属"
                  onChange={(_, next: AppRegionClass | 'auto' | null) => {
                    if (!next) return
                    changeRegionOverride(detail, next === 'auto' ? null : next)
                  }}
                >
                  {APP_REGION_OVERRIDE_OPTIONS.map((option) => (
                    <ToggleButton
                      key={option.value ?? 'auto'}
                      value={option.value ?? 'auto'}
                    >
                      {option.label}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
                <Box
                  component="p"
                  sx={{ mt: 0.75, fontSize: 12.5, color: 'text.secondary' }}
                >
                  未单独设线路的应用会自动应用所选分组的动态预设；已手动固定线路的应用保持原设置不变。
                </Box>
              </Box>
            )}

            {detail.members && (
              <section aria-label="关联程序">
                <strong>关联程序 · {detail.members.length}</strong>
                <Box
                  component="p"
                  sx={{ color: 'text.secondary', fontSize: 13, mt: 0.5 }}
                >
                  自动识别同一应用自带的后台程序。每个程序可单独选线路，拆分后保留原设置。
                </Box>
                {enrichedDetailMembers.map((member, index) => {
                  const path = member.selector?.value
                  if (!path) return null
                  return (
                    <article key={member.key}>
                      <Box
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 1,
                        }}
                      >
                        <strong>
                          {programRole(member, detail)} · {fileName(path)}
                        </strong>
                        {index > 0 && (
                          <Button
                            size="small"
                            sx={{ flexShrink: 0 }}
                            disabled={saving}
                            onClick={() => associate(member, null)}
                          >
                            拆分
                          </Button>
                        )}
                      </Box>
                      <span>
                        {index > 0 &&
                          (links[member.key] ? '手动关联 · ' : '自动关联 · ')}
                        {isRouteRunning(member) ? '运行中' : '未运行'} ·{' '}
                        {member.connections.length} 条连接
                        {member.inheritedRule &&
                          (member.rule ? ' · 单独设置' : ' · 继承组线路')}
                      </span>
                      <Box sx={{ color: 'text.secondary', fontSize: 12 }}>
                        {path}
                      </Box>
                      <RoutePolicyStrip
                        compact
                        label={member.name}
                        policy={member.effectivePolicy}
                        target={member.effectiveTarget}
                        isPreset={member.isPreset}
                        fallbackCount={member.fallbackCount}
                        resolvedFallbackNote={member.resolvedFallbackNote}
                        disabled={!data}
                        probeHint={member.probeHint}
                        defaults={defaults}
                        options={options}
                        measurements={measurements}
                        onSelectTarget={(nextTarget) => {
                          if (!member.selector) return
                          const resolvedTarget =
                            nextTarget?.kind === 'subscription' &&
                            !member.hasPreset &&
                            !member.inheritedRule
                              ? null
                              : nextTarget
                          applyBatchMutations([
                            {
                              selector: member.selector,
                              target: resolvedTarget,
                              fallbacks: null,
                            },
                          ])
                        }}
                        onRestorePreset={
                          member.rule &&
                          (member.hasPreset || member.inheritedRule)
                            ? () => {
                                if (!member.selector) return
                                applyBatchMutations([
                                  {
                                    selector: member.selector,
                                    target: null,
                                    fallbacks: null,
                                  },
                                ])
                              }
                            : undefined
                        }
                        onOpenAdvanced={() =>
                          selectApplication({
                            name: member.name,
                            path,
                          })
                        }
                      />
                    </article>
                  )
                })}
              </section>
            )}

            <p>共有 {detail.connections.length} 条活动连接</p>

            {savedWebsiteSelector && (
              <Button
                size="small"
                color="error"
                disabled={saving}
                onClick={() =>
                  void run(async () => {
                    await saveNetworkRule(savedWebsiteSelector, null)
                    setSelected(null)
                  })
                }
              >
                移除已保存的网站
              </Button>
            )}
            {!savedWebsiteSelector && !isApp && canRestoreRowPreset(detail) && (
              <Button
                size="small"
                disabled={!data}
                onClick={() => handleRestoreRowPreset(detail)}
              >
                恢复默认预设
              </Button>
            )}

            {error && (
              <p className="network-route-error" role="alert">
                {error}
              </p>
            )}
            {detail.connections.map((connection) => {
              const { metadata } = connection
              const line = connectionLine(connection)
              return (
                <article key={connection.id}>
                  <strong>
                    {metadata.host || metadata.destinationIP || '目标未识别'}
                  </strong>
                  <small>
                    {metadata.process ||
                      (metadata.processPath
                        ? fileName(metadata.processPath)
                        : '应用未识别')}{' '}
                    · {metadata.network.toUpperCase()}
                  </small>
                  <div>
                    当前出口 {connectionExits(connection, adapters) || '未识别'}
                    {line && (
                      <LineLatency line={line} measurements={measurements} />
                    )}
                  </div>
                  {connection.rule && (
                    <small>
                      命中规则 {connection.rulePayload || connection.rule}
                    </small>
                  )}
                  <Button
                    size="small"
                    disabled={saving}
                    onClick={() =>
                      void run(() => disconnectNetworkConnection(connection.id))
                    }
                  >
                    断开这条连接
                  </Button>
                </article>
              )
            })}
          </aside>
        )}
      </Drawer>

      {groupMenu && (
        <Menu
          open
          anchorEl={groupMenu.anchorEl}
          onClose={() => setGroupMenu(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          slotProps={{
            list: { 'aria-label': `批量设置「${groupMenu.section.label}」` },
            paper: { sx: { minWidth: 185, borderRadius: 3 } },
          }}
        >
          <MenuItem
            onClick={() => applyGroupAction(groupMenu.section, 'direct')}
          >
            全部直连
          </MenuItem>
          <MenuItem
            onClick={() => applyGroupAction(groupMenu.section, 'subscription')}
          >
            全部跟随订阅
          </MenuItem>
          <MenuItem
            onClick={() => applyGroupAction(groupMenu.section, 'smart')}
          >
            全部默认智能
          </MenuItem>
          {canRestoreGroupPreset(groupMenu.section.rows) && (
            <MenuItem
              sx={{ borderTop: 1, borderColor: 'divider' }}
              disabled={!hasGroupPresetOverrides(groupMenu.section.rows)}
              onClick={() =>
                applyGroupAction(groupMenu.section, 'restore-preset')
              }
            >
              恢复本组预设
            </MenuItem>
          )}
        </Menu>
      )}

      {categoryMenu && (
        <Menu
          open
          anchorEl={categoryMenu.anchor}
          anchorReference={
            categoryMenu.position ? 'anchorPosition' : 'anchorEl'
          }
          anchorPosition={categoryMenu.position}
          onClose={() => setCategoryMenu(null)}
          slotProps={{
            list: { 'aria-label': '更改应用分类' },
            paper: { sx: { minWidth: 220, borderRadius: 3 } },
          }}
        >
          <ListSubheader disableSticky>
            {categoryMenu.row
              ? '更改应用分类'
              : `更改 ${checkedPaths.size} 个应用的分类`}
          </ListSubheader>
          {categories.map(({ id, label }) => (
            <MenuItem key={id} onClick={() => changeCategory(id)}>
              <ListItemIcon>
                {categoryMenu.row &&
                  manualCategories[categoryMenu.row.key] === id && (
                    <CheckRounded color="primary" fontSize="small" />
                  )}
              </ListItemIcon>
              {label}
            </MenuItem>
          ))}
          <MenuItem
            sx={{ borderTop: 1, borderColor: 'divider' }}
            onClick={() => changeCategory()}
          >
            <ListItemIcon>
              {categoryMenu.row && !manualCategories[categoryMenu.row.key] && (
                <CheckRounded color="primary" fontSize="small" />
              )}
            </ListItemIcon>
            {categoryMenu.row
              ? `自动分类（${categoryLabel(automaticCategory(categoryMenu.row))}）`
              : '恢复自动分类'}
          </MenuItem>

          {categoryMenu.mode === 'context' &&
            categoryMenu.row?.selector?.kind === 'application' && (
              <>
                <ListSubheader
                  disableSticky
                  sx={{ borderTop: 1, borderColor: 'divider' }}
                >
                  海内外归属
                </ListSubheader>
                {APP_REGION_OVERRIDE_OPTIONS.map((option) => {
                  const row = categoryMenu.row!
                  const active =
                    option.value === null
                      ? row.manualRegionClass === null
                      : row.manualRegionClass === option.value
                  return (
                    <MenuItem
                      key={option.value ?? 'auto'}
                      onClick={() => changeRegionOverride(row, option.value)}
                    >
                      <ListItemIcon>
                        {active && (
                          <CheckRounded color="primary" fontSize="small" />
                        )}
                      </ListItemIcon>
                      {option.label}
                    </MenuItem>
                  )
                })}
              </>
            )}

          {categoryMenu.row?.selector && !batch && (
            <MenuItem
              sx={{ borderTop: 1, borderColor: 'divider' }}
              onClick={() => {
                const row = categoryMenu.row!
                setCategoryMenu(null)
                setSelected(row.members ? row : null)
                if (!row.members) setLinkSource(row)
              }}
            >
              <ListItemIcon>
                <LinkRounded fontSize="small" />
              </ListItemIcon>
              {categoryMenu.row.members ? '管理关联程序' : '关联到其他应用…'}
            </MenuItem>
          )}
          {categoryMenu.row && links[categoryMenu.row.key] !== undefined && (
            <MenuItem
              onClick={() => {
                const path = categoryMenu.row!.key
                void run(async () => {
                  await updateApplicationLinks({}, path)
                  setCategoryMenu(null)
                  setSelected(null)
                  showNotice.success('已恢复自动关联')
                })
              }}
            >
              恢复自动关联
            </MenuItem>
          )}
        </Menu>
      )}
    </Box>
  )

  return (
    <BasePage
      full
      title={<RoutingSubNav />}
      contentStyle={{ height: '100%' }}
      header={header}
    >
      {content}
    </BasePage>
  )
}

export default function ApplicationRoutes() {
  return <NetworkRoutes kind="application" />
}

export function WebsiteRoutes() {
  return <NetworkRoutes kind="website" />
}
