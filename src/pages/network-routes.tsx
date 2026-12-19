import AddRounded from '@mui/icons-material/AddRounded'
import AppsRounded from '@mui/icons-material/AppsRounded'
import CheckRounded from '@mui/icons-material/CheckRounded'
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import CloseRounded from '@mui/icons-material/CloseRounded'
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded'
import LanguageRounded from '@mui/icons-material/LanguageRounded'
import LinkRounded from '@mui/icons-material/LinkRounded'
import MoreHorizRounded from '@mui/icons-material/MoreHorizRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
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
  TextField,
  useTheme,
} from '@mui/material'
import { useLocalStorage } from 'foxact/use-local-storage'
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'

import { BasePage } from '@/components/base/base-page'
import { RoutingSubNav } from '@/components/layout/sub-nav-tabs'
import { ApplicationIcon } from '@/components/network/application-icon'
import { ApplicationRouteEditor } from '@/components/network/application-route-editor'
import { GroupPolicyMenu } from '@/components/network/group-policy-menu'
import { InstalledApplicationPicker } from '@/components/network/installed-application-picker'
import {
  applicationCategory,
  type ApplicationCategory,
  type ApplicationLinks,
  type Connection,
  fileName,
  groupApplications,
  groupConnections,
  connectionRuleLabel,
  routeSearchText,
  websiteHost,
  isRouteRunning,
  makeRouteRows,
  remapApplicationLinks,
  type RouteKind,
  type RouteRow,
  selectorKey,
  type TrafficSelector,
} from '@/components/network/network-route-rows'
import {
  normalizeProbeUrl,
  type RouteDiagnosis,
} from '@/components/network/probe-targets'
import { ProxyRouteChoices } from '@/components/network/proxy-route-choices'
import { ExitSelect } from '@/components/network/route-exit-select'
import { RouteKanbanBoard } from '@/components/network/route-kanban-board'
import { LineLatency } from '@/components/network/route-line'
import {
  connectionLine,
  countExits,
  DEFAULT_ROUTING_DEFAULTS,
  isApplicationRouteGroup,
  isSmartGroupName,
  lineLabel,
  routeMembers,
  targetKey,
  targetLabel,
} from '@/components/network/route-options'
import {
  buildAnomalyFixMutations,
  buildBatchSelectedAppMutations,
  buildGroupBatchMutations,
  buildMutationsForTarget,
  buildRestorePresetMutations,
  canRestoreGroupPreset,
  canRestoreRowPreset,
  diagnosisRouteScope,
  type GroupBatchAction,
  hasGroupPresetOverrides,
  isRowConfigurable,
  regionClassBadgeLabel,
} from '@/components/network/route-policy-actions'
import { RoutePolicyStrip } from '@/components/network/route-policy-strip'
import { RouteResults } from '@/components/network/route-results'
import {
  type AppCategories,
  appCategoryOptions,
  buildWebsiteViews,
  defaultAppCategory,
  detectRouteAnomalies,
  directHistoryByApp,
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
} from '@/components/network/routing-view-model'
import { useAppIcons } from '@/hooks/use-app-icons'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useVerge } from '@/hooks/use-verge'
import { useVisibility } from '@/hooks/use-visibility'
import { useProxiesData } from '@/providers/app-data-context'
import type {
  InstalledApplication,
  NetworkRule,
  NetworkRuleMutation,
  NetworkTarget,
  RouteAdapter,
  SmartCandidate,
} from '@/services/bindings'
import { patchClashMode } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import {
  browseNetworkApplication,
  canonicalSelectorKey,
  disconnectNetworkConnection,
  enqueueNetworkRuleBatch,
  installedApplicationsQuery,
  networkRouteError,
  networkRoutesKey,
  networkRoutesQuery,
  nodeTestingPath,
  runningApplicationsQuery,
  saveNetworkRule,
  updateApplicationLinks,
  useOptimisticNetworkRules,
} from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
import { useQuery } from '@/services/query-client'
import { DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'
import { isValidUrl } from '@/utils/network'

import './network-routes.scss'

type RouteDraft = {
  selector: TrafficSelector | { kind: 'applicationGroup'; value: string }
  name?: string
}

const noConnections: Connection[] = []
const noRules: NetworkRule[] = []
const noApplicationLinks: ApplicationLinks = {}
const emptyAppCategories: AppCategories = { custom: [], assignments: {} }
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
}

type GroupMenuState = {
  kind: 'menu' | 'custom'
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

function matchedDomainRule({ rule, rulePayload }: Connection) {
  return /^(domain|domainsuffix)$/i.test(rule.replaceAll('-', '')) &&
    rulePayload
    ? rulePayload.toLowerCase()
    : null
}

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

const connectionPageSize = 20

function ConnectionRows<T>({
  items,
  collapsible = false,
  children,
}: {
  items: T[]
  collapsible?: boolean
  children: (item: T) => ReactNode
}) {
  const [open, setOpen] = useState(!collapsible)
  const [limit, setLimit] = useState(connectionPageSize)
  const showMore = useCallback(
    () => setLimit((n) => n + connectionPageSize),
    [],
  )
  const observe = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return
      const observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) showMore()
      })
      observer.observe(button)
      return () => observer.disconnect()
    },
    [showMore],
  )
  const rows = open && (
    <>
      {items.slice(0, limit).map(children)}
      {items.length > limit && (
        <Button ref={observe} onClick={showMore} fullWidth size="small">
          显示更多（剩余 {items.length - limit} {collapsible ? '条' : '组'}）
        </Button>
      )}
    </>
  )
  return collapsible ? (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{items.length} 条连接</summary>
      {rows}
    </details>
  ) : (
    rows
  )
}

function NetworkRoutes({ kind }: { kind: RouteKind }) {
  const isApp = kind === 'application'
  const navigate = useNavigate()
  const openWorkbench = () => {
    void navigate(nodeTestingPath)
  }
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
        .filter((group) => !(group.hidden && isSmartGroupName(group.name)))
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
      customGroups: data?.custom_smart_groups,
      customGroupNames: data?.custom_group_names,
    }),
    [
      adapters,
      proxies,
      smartCandidates,
      data?.custom_smart_groups,
      data?.custom_group_names,
    ],
  )

  const defaults = useMemo(
    () => ({ ...DEFAULT_ROUTING_DEFAULTS, ...data?.routing_defaults }),
    [data?.routing_defaults],
  )
  const { effectiveRules, pendingKeys } = useOptimisticNetworkRules(
    data?.rules ?? noRules,
  )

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

  const directHistory = useMemo(
    () =>
      isApp && data?.active
        ? directHistoryByApp(
            response.data.closedConnections,
            processes?.pathAliases,
          )
        : undefined,
    [
      data?.active,
      isApp,
      processes?.pathAliases,
      response.data.closedConnections,
    ],
  )

  const enrichedAppCards = useMemo(
    () =>
      isApp
        ? enrichApplicationRows(
            appCards,
            data?.presets,
            defaults,
            data?.app_region_overrides,
            data?.resolved_smart_rules,
            directHistory,
          )
        : [],
    [
      appCards,
      directHistory,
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

  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const linked = location.state as { inspect?: string; host?: string } | null
  const linkedFilter = params.get(isApp ? 'app' : 'site')
  const [typedFilter, setTypedFilter] = useState('')
  const filter = linkedFilter ?? typedFilter
  const [category, setCategory] = useState<ApplicationCategory>('installed')
  const [manualCategories, setManualCategories] = useLocalStorage<
    Partial<Record<string, ApplicationCategory>>
  >('application-category-overrides', {})
  const [appCategories, setAppCategories] = useLocalStorage<AppCategories>(
    'network-route-app-categories',
    emptyAppCategories,
  )
  const appCategoryChoices = useMemo(
    () => appCategoryOptions(appCategories.custom),
    [appCategories.custom],
  )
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
    storedView === 'board' && linkedFilter === null ? 'board' : 'list'
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null)
  const [wholeGroupActions, setWholeGroupActions] = useState(false)

  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set(),
  )
  const [dismissedAnomalies, setDismissedAnomalies] = useState<
    Set<RouteAnomalyKind>
  >(() => new Set())
  const [anomalyFilterKind, setAnomalyFilterKind] =
    useState<RouteAnomalyKind | null>(null)
  const [groupMenu, setGroupMenu] = useState<GroupMenuState | null>(null)
  const [linkSource, setLinkSource] = useState<EnrichedRouteRow | null>(null)
  const [expandedCard, setExpandedCard] = useState<string | null>(null)
  const [categoryMenu, setCategoryMenu] = useState<CategoryMenu | null>(null)
  const [newCategory, setNewCategory] = useState<{
    name: string
    keys: string[]
  } | null>(null)
  const [batch, setBatch] = useState(false)
  const [checkedPaths, setCheckedPaths] = useState(
    () => new Map<string, string>(),
  )
  const [batchResult, setBatchResult] = useState('')
  const resultRef = useRef<HTMLDivElement>(null)
  const [hostFilter, setHostFilter] = useState('')
  const [websiteUpdate, setWebsiteUpdate] = useState('')
  const [selected, setSelected] = useState<EnrichedRouteRow | null>(null)
  const [appPickerOpen, setAppPickerOpen] = useState(false)
  const [newRule, setNewRule] = useState<RouteDraft | null>(null)
  const [recentSitesOpen, setRecentSitesOpen] = useState(false)
  const websiteDomainRef = useRef<HTMLInputElement>(null)
  const [pickedTarget, setPickedTarget] = useState<NetworkTarget>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(
    () => () => {
      setCategoryMenu(null)
      setNewCategory(null)
      setGroupMenu(null)
      setSelected(null)
      setAppPickerOpen(false)
      setLinkSource(null)
      setNewRule(null)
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
  if (anomalyFilterKind !== null && activeAnomaly === null) {
    setAnomalyFilterKind(null)
  }

  const [inspectionKey, setInspectionKey] = useState<string>()
  if (linked?.inspect && inspectionKey !== location.key) {
    const row =
      allEnrichedRows.find(({ key }) => key === linked.inspect) ??
      liveCaptureRows.find(({ key }) => key === linked.inspect)
    if (row) {
      setInspectionKey(location.key)
      setHostFilter(linked.host ?? '')
      setSelected(row)
    }
  }

  const detail = useMemo(() => {
    if (!selected) return null
    const sourceList = isApp ? enrichedAppCards : serviceRows
    return (
      sourceList.find(({ key }) => key === selected.key) ??
      liveCaptureRows.find(({ key }) => key === selected.key) ?? {
        ...selected,
        connections: [],
      }
    )
  }, [enrichedAppCards, isApp, selected, serviceRows, liveCaptureRows])

  const hostSearch = hostFilter.trim().toLowerCase()
  const visibleConnections =
    detail?.connections.filter(
      ({ metadata }) =>
        !hostSearch ||
        (metadata.host || metadata.destinationIP || '')
          .toLowerCase()
          .includes(hostSearch),
    ) ?? []

  const connectionGroups = groupConnections(visibleConnections)
  const savedWebsiteSelector =
    detail &&
    !detail.siteDomains?.length &&
    detail.rule &&
    (detail.rule.selector.kind === 'website' ||
      detail.selector?.kind === 'website')
      ? (detail.rule?.selector ?? detail.selector ?? null)
      : null

  const search = isApp ? filter.trim().toLowerCase() : routeSearchText(filter)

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
        : search
          ? [...serviceRows, ...liveCaptureRows].filter((row) =>
              websiteRowMatchesSearch(row, search),
            )
          : serviceRows,
    [isApp, search, serviceRows, liveCaptureRows],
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
    if (isApp) return search ? matchingAppRows : groups[category]
    return matchingServiceRows
  }, [
    activeAnomaly,
    category,
    groups,
    isApp,
    matchingAppRows,
    matchingServiceRows,
    search,
  ])

  const sections = useMemo(
    () =>
      groupRowsByDimension(
        baseRows,
        groupBy,
        isApp ? appCategories : undefined,
      ),
    [appCategories, baseRows, groupBy, isApp],
  )

  const virtualEntries = useMemo<VirtualEntry[]>(() => {
    if (groupBy === 'status' || search) {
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
  }, [collapsedSections, groupBy, search, sections])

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

  function assignAppCategory(keys: string[], target?: string, name?: string) {
    setAppCategories((stored) => {
      const previous = stored ?? emptyAppCategories
      const assignments = { ...previous.assignments }
      for (const key of keys) {
        if (target) assignments[key] = target
        else delete assignments[key]
      }
      return {
        custom: name ? [...previous.custom, name] : previous.custom,
        assignments,
      }
    })
    setCategoryMenu(null)
    setNewCategory(null)
    setGroupBy('region')
    if (target) {
      setCollapsedSections((previous) => {
        const next = new Set(previous)
        next.delete(target)
        return next
      })
    }
  }

  const categoryName = newCategory?.name.trim() ?? ''
  const categoryNameTaken = appCategoryChoices.some(
    ({ label }) => label.toLowerCase() === categoryName.toLowerCase(),
  )
  const categoryMenuKeys = categoryMenu?.row
    ? [categoryMenu.row.key]
    : [...checkedPaths.keys()]
  const categoryMenuSelection = categoryMenu?.row
    ? (appCategories.assignments[categoryMenu.row.key] ??
      defaultAppCategory(categoryMenu.row.regionClass))
    : undefined

  function applyBatchAction(action: 'direct' | 'subscription' | 'smart') {
    const mutations = buildBatchSelectedAppMutations(selectedCardRows, action)
    const actionLabel =
      action === 'direct'
        ? '直连'
        : action === 'subscription'
          ? '跟随订阅'
          : '自动最快'
    const count = batchPaths.size || selectedCardRows.length
    const finishBatch = () => {
      setBatchResult(`已将 ${count} 个程序设为${actionLabel}`)
      setCheckedPaths(new Map())
      setBatch(false)
    }
    if (mutations.length === 0) {
      finishBatch()
      return
    }
    setError('')
    void enqueueNetworkRuleBatch(mutations)
      .then(() => {
        finishBatch()
      })
      .catch((reason) => {
        const message = networkRouteError(reason)
        setError(message)
        showNotice.error(message)
      })
  }

  function applyGroupAction(section: RouteSection, action: GroupBatchAction) {
    const mutations = buildGroupBatchMutations(section.rows, action)
    setGroupMenu(null)
    if (mutations.length === 0) return
    const message =
      action === 'restore-preset'
        ? `已恢复「${section.label}」的预设`
        : `已将「${section.label}」整组设为${targetLabel(action, options.adapters, options.customGroups)}`
    applyBatchMutations(mutations, message)
  }

  function applyAnomalyFix(anomaly: RouteAnomaly) {
    if (anomaly.kind === 'ai-on-hk') {
      openWorkbench()
      return
    }
    const mutations = buildAnomalyFixMutations(anomaly)
    if (mutations.length === 0) return
    applyBatchMutations(
      mutations,
      `已将 ${anomaly.rows.length} 个国内服务设为直连`,
    )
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
    setPickedTarget(undefined)
    if (isApp) {
      setAppPickerOpen(true)
    } else {
      setRecentSitesOpen(false)
      setNewRule({ selector: { kind, value: '' } })
    }
  }

  function selectApplication(app: Pick<InstalledApplication, 'name' | 'path'>) {
    const selector = { kind: 'application', value: app.path } as const
    setError('')
    setNewRule({ selector, name: app.name })
    setAppPickerOpen(false)
  }

  const draftDomain =
    newRule?.selector.kind === 'website'
      ? websiteHost(newRule.selector.value)
      : null
  const savedSiteRule = draftDomain
    ? effectiveRules.find(
        ({ selector }) =>
          selector.kind === 'website' && selector.value === draftDomain,
      )
    : undefined
  const newTarget = pickedTarget ??
    savedSiteRule?.target ?? { kind: 'subscription' }
  const unchangedWebsite =
    targetKey(newTarget) === targetKey(savedSiteRule?.target)

  function editWebsite(host: string) {
    setPickedTarget(undefined)
    setError('')
    setRecentSitesOpen(false)
    setNewRule({ selector: { kind: 'website', value: host }, name: host })
  }

  function websiteSaved(message: string) {
    setNewRule(null)
    if (detail) setWebsiteUpdate(message)
    else showNotice.success(message)
  }

  function saveNewRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !draftDomain || unchangedWebsite) return
    void run(async () => {
      const selector = { kind: 'website', value: draftDomain } as const
      await saveNetworkRule(selector, newTarget)
      if (
        !isApp &&
        detail &&
        !detail.siteDomains?.length &&
        draftDomain !== detail.key
      ) {
        setSelected({
          ...detail,
          key: draftDomain,
          name: draftDomain,
          selector,
        })
      }
      websiteSaved(
        `${draftDomain} 已设为${targetLabel(newTarget, adapters, options.customGroups)}，新连接生效。`,
      )
    })
  }

  const websiteRuleWins = (domain: string) => {
    const explicit = data?.rules.find(
      ({ selector }) =>
        selector.kind === 'website' && selector.value.toLowerCase() === domain,
    )
    return explicit
      ? explicit.target.kind !== 'subscription'
      : Boolean(
          defaults.presetDomesticWebsitesDirect &&
            data?.presets.sites.some(
              (site) =>
                (site.regionClass === 'domestic' ||
                  site.regionClass === 'localTool') &&
                site.domains.some((value) => value.toLowerCase() === domain),
            ),
        )
  }

  const openRouteDiagnosis = (row: EnrichedRouteRow, chosen?: Connection) => {
    if (
      !chosen &&
      row.connections.length > 1 &&
      groupConnections(row.connections).size > 1
    ) {
      setSelected(row)
      setHostFilter('')
      return
    }
    const connection = chosen ?? row.connections[0]
    const host =
      connection?.metadata.host ||
      row.siteDomains?.[0] ||
      (row.selector?.kind === 'website' ? row.selector.value : '')
    const url = normalizeProbeUrl(host)
    const domain = url ? new URL(url).hostname : undefined
    const hint = row.probeHint
    const processPath = connection?.metadata.processPath
    const memberKey = processPath
      ? selectorKey(
          { kind: 'application', value: processPath },
          processes?.pathAliases,
        )
      : undefined
    const scopedRow =
      chosen && domain
        ? diagnosisRouteScope(
            {
              ...row,
              name: domain,
              selector: { kind: 'website', value: domain },
            },
            domain,
          )
        : diagnosisRouteScope(row, domain, memberKey)
    const subject = isApp ? scopedRow?.name : domain
    const domainRule =
      !chosen && isApp && connection && data?.active
        ? matchedDomainRule(connection)
        : null
    const diagnosis: RouteDiagnosis = {
      label:
        subject && subject !== row.name ? row.name + ' · ' + subject : row.name,
      row: scopedRow,
      active: data?.active ?? null,
      overridingWebsite:
        domainRule && websiteRuleWins(domainRule) ? domainRule : null,
      exit: connection ? (connectionLine(connection) ?? null) : null,
      target:
        !chosen &&
        isApp &&
        (hint === 'chatgpt' || hint === 'claude' || hint === 'gemini')
          ? { kind: 'builtin', value: hint }
          : url
            ? { kind: 'url', value: url }
            : null,
    }
    void navigate(nodeTestingPath, { state: { diagnosis } })
  }

  const toggleBatch = () => {
    if (!batch && view === 'board') setView('list')
    setBatch(!batch)
    setCheckedPaths(new Map())
    setBatchResult('')
  }

  const header = (
    <div className="network-route-tools">
      <Button
        size="small"
        variant="outlined"
        startIcon={isApp ? undefined : <AddRounded />}
        onClick={addRule}
        disabled={!data || saving}
      >
        {isApp ? '选择应用' : '添加网站'}
      </Button>
      {batch && (
        <Button size="small" onClick={toggleBatch}>
          完成批量设置
        </Button>
      )}
      <Button
        size="small"
        startIcon={<MoreHorizRounded />}
        aria-haspopup="menu"
        aria-expanded={Boolean(moreAnchor)}
        onClick={(event) => setMoreAnchor(event.currentTarget)}
      >
        更多
      </Button>
      <Menu
        anchorEl={moreAnchor}
        open={Boolean(moreAnchor)}
        onClose={() => setMoreAnchor(null)}
      >
        {isApp &&
          categories.map(({ id, label }) => (
            <MenuItem
              key={id}
              selected={category === id}
              onClick={() => {
                setMoreAnchor(null)
                setCategory(id)
                setAnomalyFilterKind(null)
                resultRef.current?.scrollTo(0, 0)
              }}
            >
              {label}
            </MenuItem>
          ))}
        {groupByOptions.map(({ value, label }) => (
          <MenuItem
            key={value}
            selected={groupBy === value}
            onClick={() => {
              setMoreAnchor(null)
              setGroupBy(value)
              resultRef.current?.scrollTo(0, 0)
            }}
          >
            {isApp && value === 'region' ? '按分类' : label}
          </MenuItem>
        ))}
        {groupBy !== 'status' && view !== 'board' && sections.length > 0 && (
          <MenuItem
            onClick={() => {
              setMoreAnchor(null)
              toggleAllSections()
            }}
          >
            {allCollapsed ? '全部展开' : '全部收起'}
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            setMoreAnchor(null)
            if (batch) toggleBatch()
            if (linkedFilter !== null) setParams({}, { replace: true })
            setView(view === 'board' ? 'list' : 'board')
          }}
        >
          {view === 'board' ? '返回列表' : '线路看板'}
        </MenuItem>
        <MenuItem
          onClick={() => {
            setMoreAnchor(null)
            setWholeGroupActions(!wholeGroupActions)
          }}
        >
          {wholeGroupActions ? '收起整组设置' : '整组设置'}
        </MenuItem>
        {isApp && !batch && (
          <MenuItem
            disabled={!data || saving}
            onClick={() => {
              setMoreAnchor(null)
              toggleBatch()
            }}
          >
            批量设置
          </MenuItem>
        )}
      </Menu>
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

        {(wholeGroupActions || batch) && (
          <Button
            size="small"
            className="network-route-group-header__action"
            endIcon={<ExpandMoreRounded fontSize="small" />}
            aria-haspopup="menu"
            disabled={!data}
            onClick={(event) =>
              setGroupMenu({
                kind: 'menu',
                section,
                anchorEl: event.currentTarget,
              })
            }
          >
            整组设为
          </Button>
        )}
      </div>
    )
  }

  const chromeDomestic = (selector: EnrichedRouteRow['selector']) =>
    data?.active &&
    defaults.presetDomesticWebsitesDirect &&
    selector?.kind === 'application' &&
    fileName(selector.value) === 'Google Chrome.app'

  const renderPolicy = (row: EnrichedRouteRow) => {
    const { selector } = row
    const pending =
      pendingKeys.size > 0 &&
      Boolean(
        (selector && pendingKeys.has(canonicalSelectorKey(selector))) ||
          (selector?.kind === 'application' &&
            pendingKeys.has(
              canonicalSelectorKey({
                kind: 'applicationGroup',
                value: selector.value,
              }),
            )) ||
          row.siteDomains?.some((value) =>
            pendingKeys.has(canonicalSelectorKey({ kind: 'website', value })),
          ),
      )
    return isRowConfigurable(row) ? (
      <RoutePolicyStrip
        label={row.name}
        pending={pending}
        hint={
          chromeDomestic(selector)
            ? '手动网站规则优先，已识别的国内网站直连'
            : undefined
        }
        policy={row.effectivePolicy}
        target={row.effectiveTarget}
        isPreset={row.isPreset}
        fallbackCount={row.fallbackCount}
        resolvedFallbackNote={row.resolvedFallbackNote}
        disabled={!data}
        isWebsite={!isApp}
        options={options}
        measurements={measurements}
        onOpenWorkbench={() => openRouteDiagnosis(row)}
        onSelectTarget={(nextTarget) => handleSelectRowTarget(row, nextTarget)}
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
    )
  }

  const renderRouteRow = (row: EnrichedRouteRow) => {
    const exits = countExits(row.connections)
    const { selector, rule } = row
    const chromeDirect =
      chromeDomestic(selector) &&
      row.effectiveTarget &&
      ['proxy', 'smart', 'customGroup'].includes(row.effectiveTarget.kind)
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
                <small title={row.selector.value}>
                  {chromeDirect ? '国内网站优先直连' : status}
                </small>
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
            {activeCount ? (
              <button
                type="button"
                className="network-route-exits"
                onClick={() => setSelected(row)}
                aria-label={`查看 ${row.name} 的 ${activeCount} 条连接`}
              >
                {exits.slice(0, 2).map(([line, count]) => (
                  <span
                    key={line}
                    className="network-route-live-line"
                    data-direct={line === 'DIRECT'}
                  >
                    <span title={lineLabel(line, adapters)}>
                      {line ? lineLabel(line, adapters) : '未知出口'}
                    </span>
                    <b>{count} 条</b>
                  </span>
                ))}
                {exits.length > 2 && (
                  <span>另有 {exits.length - 2} 个出口</span>
                )}
              </button>
            ) : (
              <span>{!running && isApp ? '—' : '暂无连接'}</span>
            )}
            {row.lastDirect && (
              <span className="network-route-history" title={row.lastDirect}>
                曾有直连
              </span>
            )}
            <Button
              size="small"
              aria-label={`检测 ${row.name}`}
              onClick={() => openRouteDiagnosis(row)}
            >
              检测
            </Button>
          </div>
        </div>

        <div className="network-route-policy-cell">{renderPolicy(row)}</div>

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
                          ? `已设：${targetLabel(sub.rule.target, adapters, options.customGroups)}`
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
            disabled={saving}
            onClick={() => {
              void run(() =>
                mutate(() => patchClashMode('rule'), {
                  id: 'patch-clash-mode',
                  revalidate: [networkRoutesKey, ['getClashConfig']],
                  errorNotice: false,
                }),
              )
            }}
          >
            切换到规则模式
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
                        : '测速筛选'}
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
              setTypedFilter(event.target.value)
              if (linkedFilter !== null) setParams({}, { replace: true })
              resultRef.current?.scrollTo(0, 0)
            }}
          />

          {isApp && category !== 'installed' && !search && (
            <Button size="small" onClick={() => setCategory('installed')}>
              {categoryLabel(category)} · 返回已安装应用
            </Button>
          )}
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
              设为自动最快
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
            options={options}
            measurements={measurements}
            processIcons={processIcons}
            disabled={!data}
            onOpenWorkbench={openWorkbench}
            onSelectTarget={handleSelectRowTarget}
            onRestorePreset={handleRestoreRowPreset}
            onOpenAdvanced={isApp ? openAdvancedEditor : undefined}
            onSelectRow={(row) => setSelected(row)}
          />
        ) : (
          <RouteResults
            entries={virtualEntries}
            scrollRef={resultRef}
            id={
              isApp
                ? 'network-route-application-list'
                : 'network-route-website-list'
            }
            role="region"
            aria-label={isApp ? '应用分流' : '网站分流'}
            header={
              <div
                className="network-route-grid network-route-columns"
                aria-hidden="true"
              >
                <span>{isApp ? '应用' : '域名'}</span>
                <span>实际出口</span>
                <span>{isApp ? '应用默认线路' : '网站线路'}</span>
              </div>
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
                          : '暂无网站'}
                </strong>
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
            defaults.systemBackgroundDefault === 'direct' &&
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
          <DialogTitle>
            {savedSiteRule ? '编辑网站线路' : '单独设置网站线路'}
          </DialogTitle>
          <DialogContent className="network-route-form">
            <TextField
              autoFocus={!newRule?.name}
              slotProps={{ htmlInput: { readOnly: Boolean(newRule?.name) } }}
              inputRef={websiteDomainRef}
              label="网站域名"
              placeholder="粘贴网址或输入域名"
              error={Boolean(newRule?.selector.value && !draftDomain)}
              helperText={
                draftDomain
                  ? `对所有应用访问 ${draftDomain} 及其子域名生效`
                  : '输入完整域名，如 example.com'
              }
              value={newRule?.selector.value ?? ''}
              onChange={(event) => {
                const value = event.target.value
                if (websiteHost(value) !== draftDomain)
                  setPickedTarget(undefined)
                setNewRule({ selector: { kind: 'website', value } })
              }}
              fullWidth
              required
            />
            {!newRule?.name && (
              <div>
                <Button
                  size="small"
                  type="button"
                  endIcon={<ExpandMoreRounded />}
                  aria-expanded={recentSitesOpen}
                  onClick={() => setRecentSitesOpen(!recentSitesOpen)}
                  disabled={saving}
                >
                  从最近访问中添加
                </Button>
                {recentSitesOpen && (
                  <Box sx={{ maxHeight: 160, overflowY: 'auto' }}>
                    {liveCaptureRows.length === 0 ? (
                      <p className="network-route-muted">暂无可添加的网站</p>
                    ) : (
                      liveCaptureRows.map(({ key, name }) => (
                        <Button
                          key={key}
                          size="small"
                          type="button"
                          fullWidth
                          sx={{
                            justifyContent: 'flex-start',
                            overflowWrap: 'anywhere',
                          }}
                          onClick={() => {
                            setPickedTarget(undefined)
                            setNewRule({
                              selector: { kind: 'website', value: name },
                            })
                            setRecentSitesOpen(false)
                            websiteDomainRef.current?.focus()
                          }}
                          disabled={saving}
                        >
                          {name}
                        </Button>
                      ))
                    )}
                  </Box>
                )}
              </div>
            )}
            {savedSiteRule && (
              <p className="network-route-muted">
                已单独设置为{' '}
                {targetLabel(
                  savedSiteRule.target,
                  adapters,
                  options.customGroups,
                )}
                。修改后，新的连接将使用所选线路。
              </p>
            )}
            <ExitSelect
              name="网站的出口"
              target={newTarget}
              options={options}
              onChange={(target) =>
                setPickedTarget(target ?? { kind: 'subscription' })
              }
              disabled={saving || !draftDomain}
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
            {savedSiteRule && (
              <Button
                color="inherit"
                sx={{ mr: 'auto' }}
                disabled={saving}
                onClick={() =>
                  void run(async () => {
                    await saveNetworkRule(savedSiteRule.selector, null)
                    websiteSaved(
                      `已移除 ${draftDomain} 的单独设置，新连接生效。`,
                    )
                  })
                }
              >
                移除单独设置
              </Button>
            )}
            <Button onClick={() => setNewRule(null)} disabled={saving}>
              取消
            </Button>
            <Button
              type="submit"
              variant="contained"
              disabled={saving || !draftDomain || unchangedWebsite}
            >
              保存
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      <Drawer
        anchor="right"
        open={detail !== null}
        onClose={() => setSelected(null)}
        slotProps={{
          transition: {
            onExited: () => {
              setHostFilter('')
              setWebsiteUpdate('')
            },
          },
          paper: {
            sx: {
              bgcolor: isDark ? '#181d29' : '#fafbfe',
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

            <div className="network-route-detail-policy">
              <strong>{isApp ? '应用默认线路' : '网站线路'}</strong>
              {renderPolicy(detail)}
            </div>
            {chromeDomestic(detail.selector) && (
              <p className="network-route-muted">
                手动指定的网站优先。已识别的国内网站优先直连。
              </p>
            )}
            {error && (
              <p className="network-route-error" role="alert">
                {error}
              </p>
            )}
            {websiteUpdate && (
              <p role="status" className="network-route-muted">
                {websiteUpdate}
              </p>
            )}
            {detail.lastDirect && (
              <article>
                <strong>最近的直连记录（已结束）</strong>
                <small>{detail.lastDirect}</small>
              </article>
            )}
            <div className="network-route-hosts">
              <strong>
                实时连接 · {hostSearch ? `${visibleConnections.length} / ` : ''}
                {detail.connections.length} 条
              </strong>
              <TextField
                type="search"
                size="small"
                fullWidth
                placeholder="查找域名或 IP"
                slotProps={{ htmlInput: { 'aria-label': '查找域名或 IP' } }}
                value={hostFilter}
                onChange={(event) => setHostFilter(event.target.value)}
              />
            </div>
            {!visibleConnections.length && (
              <p>
                {hostSearch
                  ? '当前没有匹配的连接'
                  : '暂无连接，访问网站后可在这里查看实际出口'}
              </p>
            )}
            <ConnectionRows
              key={hostSearch}
              items={Array.from(connectionGroups)}
            >
              {([key, items]) => {
                const connection = items[0]
                const { metadata } = connection
                const line = connectionLine(connection)
                const domain = matchedDomainRule(connection)
                const host = websiteHost(metadata.host || '')
                const reason =
                  domain && websiteRuleWins(domain)
                    ? `网站规则优先 · ${domain}`
                    : (connectionRuleLabel(connection) ??
                      `命中规则 ${connection.rulePayload || connection.rule}`)
                return (
                  <article key={key} className="network-route-host">
                    <div className="network-route-host-title">
                      <strong>
                        {metadata.host ||
                          metadata.destinationIP ||
                          '目标未识别'}
                      </strong>
                      <span
                        data-direct={line === 'DIRECT'}
                        title={connectionExits(connection, adapters)}
                      >
                        {line ? lineLabel(line, adapters) : '未知出口'}
                      </span>
                    </div>
                    {connection.rule && <span>{reason}</span>}
                    <div className="network-route-host-actions">
                      <small>
                        {metadata.process ||
                          (metadata.processPath
                            ? fileName(metadata.processPath)
                            : '应用未识别')}
                        {' · '}
                        {metadata.network.toUpperCase()}
                      </small>
                      {host && (
                        <>
                          <Button
                            size="small"
                            aria-label={`检测 ${host}`}
                            onClick={() =>
                              openRouteDiagnosis(detail, connection)
                            }
                          >
                            检测
                          </Button>
                          <Button
                            size="small"
                            disabled={!data || saving}
                            aria-label={`设置 ${host} 的网站线路`}
                            onClick={() => editWebsite(host)}
                          >
                            网站线路
                          </Button>
                        </>
                      )}
                    </div>
                    <ConnectionRows items={items} collapsible>
                      {(item) => (
                        <div key={item.id}>
                          <span>
                            {item.metadata.destinationIP || item.metadata.host}{' '}
                            · {item.metadata.destinationPort}
                          </span>
                          <Button
                            size="small"
                            disabled={saving}
                            onClick={() =>
                              void run(() =>
                                disconnectNetworkConnection(item.id),
                              )
                            }
                          >
                            断开这条连接
                          </Button>
                        </div>
                      )}
                    </ConnectionRows>
                  </article>
                )
              }}
            </ConnectionRows>
            <details className="network-route-about">
              <summary>{isApp ? '程序与分类' : '网站与关联域名'}</summary>
              {isApp && !detail.members && (
                <p className="network-route-program-path">
                  启动路径 ·{' '}
                  <code>{detail.selector?.value ?? '无法读取程序路径'}</code>
                </p>
              )}

              {!isApp &&
                detail.siteDomains &&
                detail.siteDomains.length > 0 && (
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
                      })
                    }
                  >
                    应用分类 ·{' '}
                    {appCategoryChoices.find(
                      ({ key }) =>
                        key ===
                        (appCategories.assignments[detail.key] ??
                          defaultAppCategory(detail.regionClass)),
                    )?.label ?? '未分类'}
                  </Button>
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
                          label={member.name}
                          policy={member.effectivePolicy}
                          target={member.effectiveTarget}
                          isPreset={member.isPreset}
                          fallbackCount={member.fallbackCount}
                          resolvedFallbackNote={member.resolvedFallbackNote}
                          disabled={!data}
                          options={options}
                          measurements={measurements}
                          onOpenWorkbench={openWorkbench}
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
              {!savedWebsiteSelector &&
                !isApp &&
                canRestoreRowPreset(detail) && (
                  <Button
                    size="small"
                    disabled={!data}
                    onClick={() => handleRestoreRowPreset(detail)}
                  >
                    恢复默认预设
                  </Button>
                )}
            </details>
          </aside>
        )}
      </Drawer>

      {groupMenu?.kind === 'menu' && (
        <GroupPolicyMenu
          anchorEl={groupMenu.anchorEl}
          label={groupMenu.section.label}
          options={options}
          restoreDisabled={
            canRestoreGroupPreset(groupMenu.section.rows)
              ? !hasGroupPresetOverrides(groupMenu.section.rows)
              : undefined
          }
          onClose={() => setGroupMenu(null)}
          onSelect={(action) => applyGroupAction(groupMenu.section, action)}
          onOpenCustom={() => setGroupMenu({ ...groupMenu, kind: 'custom' })}
        />
      )}

      {groupMenu?.kind === 'custom' && (
        <Dialog
          open
          fullWidth
          maxWidth="xs"
          aria-labelledby="group-route-title"
          onClose={() => setGroupMenu(null)}
        >
          <DialogTitle id="group-route-title">
            整组自选线路 · {groupMenu.section.label}
          </DialogTitle>
          <DialogContent dividers>
            <ProxyRouteChoices
              options={options}
              measurements={measurements}
              onSelect={(proxy) =>
                applyGroupAction(groupMenu.section, {
                  kind: 'proxy',
                  value: proxy,
                })
              }
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setGroupMenu(null)}>取消</Button>
          </DialogActions>
        </Dialog>
      )}

      <Dialog
        open={newCategory !== null}
        onClose={() => setNewCategory(null)}
        fullWidth
        maxWidth="xs"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (!newCategory || !categoryName || categoryNameTaken) return
            assignAppCategory(
              newCategory.keys,
              `custom:${categoryName}`,
              categoryName,
            )
          }}
        >
          <DialogTitle>新建分类</DialogTitle>
          <DialogContent>
            <TextField
              autoFocus
              fullWidth
              size="small"
              label="分类名称"
              margin="dense"
              value={newCategory?.name ?? ''}
              onChange={(event) =>
                setNewCategory((current) =>
                  current ? { ...current, name: event.target.value } : current,
                )
              }
              error={categoryNameTaken}
              helperText={categoryNameTaken ? '已有同名分类' : undefined}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setNewCategory(null)}>取消</Button>
            <Button
              type="submit"
              variant="contained"
              disabled={!categoryName || categoryNameTaken}
            >
              创建并移入
            </Button>
          </DialogActions>
        </form>
      </Dialog>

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
          {appCategoryChoices.map(({ key, label }) => (
            <MenuItem
              key={key}
              onClick={() => assignAppCategory(categoryMenuKeys, key)}
            >
              <ListItemIcon>
                {categoryMenuSelection === key && (
                  <CheckRounded color="primary" fontSize="small" />
                )}
              </ListItemIcon>
              {label}
            </MenuItem>
          ))}
          {categoryMenuKeys.some((key) => appCategories.assignments[key]) && (
            <MenuItem onClick={() => assignAppCategory(categoryMenuKeys)}>
              <ListItemIcon />
              恢复自动分类
            </MenuItem>
          )}
          <MenuItem
            onClick={() => {
              setNewCategory({ name: '', keys: categoryMenuKeys })
              setCategoryMenu(null)
            }}
          >
            <ListItemIcon>
              <AddRounded fontSize="small" />
            </ListItemIcon>
            新建分类
          </MenuItem>
          <ListSubheader
            disableSticky
            sx={{ borderTop: 1, borderColor: 'divider' }}
          >
            移到应用来源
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
              ? `自动识别来源（${categoryLabel(automaticCategory(categoryMenu.row))}）`
              : '恢复自动识别来源'}
          </MenuItem>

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
