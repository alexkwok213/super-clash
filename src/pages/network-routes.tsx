import AddRounded from '@mui/icons-material/AddRounded'
import AppsRounded from '@mui/icons-material/AppsRounded'
import CheckRounded from '@mui/icons-material/CheckRounded'
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded'
import LanguageRounded from '@mui/icons-material/LanguageRounded'
import LinkRounded from '@mui/icons-material/LinkRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import TuneRounded from '@mui/icons-material/TuneRounded'
import ViewListRounded from '@mui/icons-material/ViewListRounded'
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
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
  useTheme,
} from '@mui/material'
import { useLocalStorage } from 'foxact/use-local-storage'
import {
  type FormEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link } from 'react-router'

import { BasePage } from '@/components/base/base-page'
import { ApplicationIcon } from '@/components/network/application-icon'
import { ApplicationRouteEditor } from '@/components/network/application-route-editor'
import { InstalledApplicationPicker } from '@/components/network/installed-application-picker'
import {
  applicationCategory,
  fileName,
  groupApplications,
  isRouteRunning,
  makeRouteRows,
  remapApplicationLinks,
  selectorKey,
  type ApplicationCategory,
  type ApplicationLinks,
  type Connection,
  type RouteKind,
  type RouteRow,
  type TrafficSelector,
} from '@/components/network/network-route-rows'
import { ExitSelect } from '@/components/network/route-exit-select'
import { LineLatency } from '@/components/network/route-line'
import {
  applicationPolicies,
  applicationPolicy,
  isApplicationRouteGroup,
  lineLabel,
  routeMembers,
  targetKey,
  targetLabel,
} from '@/components/network/route-options'
import { RouteResults } from '@/components/network/route-results'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useVerge } from '@/hooks/use-verge'
import { useProxiesData } from '@/providers/app-data-context'
import type {
  InstalledApplication,
  NetworkRule,
  NetworkTarget,
  RouteAdapter,
} from '@/services/bindings'
import { readProcessIcons } from '@/services/cmds'
import {
  browseNetworkApplication,
  disconnectNetworkConnection,
  installedApplicationsQuery,
  networkRouteError,
  networkRoutesQuery,
  runningApplicationsQuery,
  saveApplicationStrategy,
  saveNetworkRule,
  updateApplicationLinks,
} from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
import { useQuery } from '@/services/query-client'
import { DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'
import { isValidUrl } from '@/utils/network'

import { useIsTabActive } from './_layout/tab-active-context'
import { navigationItems } from './_navigation-meta'

import './network-routes.scss'

type RouteDraft = {
  selector: TrafficSelector | { kind: 'applicationGroup'; value: string }
  name?: string
}

const noConnections: Connection[] = []
const noRules: NetworkRule[] = []
const noApplicationLinks: ApplicationLinks = {}
const noProcessIcons: Record<string, string | null> = {}
const policyFilters = { all: '全部策略', ...applicationPolicies } as const
const usesDefaultDirect = (row: RouteRow) =>
  OS_PLATFORM === 'win32' &&
  row.selector?.kind === 'application' &&
  (!row.installed || row.installed.system || row.installed.backgroundService)
const rowPolicy = (row: RouteRow) =>
  applicationPolicy(row.rule ?? row.inheritedRule, usesDefaultDirect(row))
const routeKey = (row: RouteRow) => {
  const rule = row.rule ?? row.inheritedRule
  return JSON.stringify([
    rowPolicy(row),
    targetKey(rule?.target) || rowPolicy(row),
    ...(rule?.fallbacks ?? []).map(targetKey),
  ])
}
function programRole(member: RouteRow, main: RouteRow) {
  if (member.key === main.key) return '安装入口'
  if (fileName(member.key) === fileName(main.key)) return '主程序'
  if (/service\.exe$/.test(member.key)) return '后台服务'
  if (/server\.exe$/.test(member.key)) return '服务端'
  if (/healthd\.exe$/.test(member.key)) return '健康监控'
  if (/launcher\.exe$/.test(member.key)) return '启动器'
  return '关联程序'
}

function routeLabel(row: RouteRow, adapters: RouteAdapter[]) {
  const policy = rowPolicy(row)
  const rule = row.rule ?? row.inheritedRule
  if ((policy === 'custom' || policy === 'smart') && rule) {
    return (
      targetLabel(rule.target, adapters) +
      (rule.target.kind === 'direct' ? '优先' : '')
    )
  }
  return !rule && policy === 'direct' ? '默认直连' : applicationPolicies[policy]
}

type PolicyFilter = keyof typeof policyFilters
const categories = [
  { id: 'installed', label: '已安装应用' },
  { id: 'system', label: '系统与后台' },
  { id: 'other', label: '其他程序' },
] as const
const categoryLabel = (id: ApplicationCategory) =>
  categories.find((item) => item.id === id)?.label

type CategoryMenu = {
  row?: RouteRow
  anchor?: HTMLElement
  position?: { top: number; left: number }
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

function NetworkRoutes({ kind }: { kind: RouteKind }) {
  const isApp = kind === 'application'
  const tabActive = useIsTabActive()
  const Icon = isApp ? AppsRounded : LanguageRounded
  const { palette } = useTheme()
  const {
    data,
    error: loadError,
    refetch,
  } = useQuery({
    ...networkRoutesQuery,
    refetchInterval: tabActive ? networkRoutesQuery.refetchInterval : false,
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
    refetchInterval: tabActive
      ? runningApplicationsQuery.refetchInterval
      : false,
  })
  const { response } = useConnectionData({ enabled: tabActive })
  const connections = response.data?.activeConnections ?? noConnections
  const { proxyView } = useProxiesData()
  const { verge } = useVerge()
  const testUrl = verge?.default_latency_test?.trim()
  const members = useMemo(() => routeMembers(proxyView), [proxyView])
  const measurements = {
    members,
    testUrl:
      testUrl && isValidUrl(testUrl) ? testUrl : data?.application_test_url,
    timeout: verge?.default_latency_timeout || DEFAULT_DELAY_TIMEOUT,
  }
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
  const adapters = (data?.adapters ?? []).filter(
    (adapter) => !adapter.clashTunnel,
  )
  const options = {
    adapters,
    proxies,
    smartCandidates: data?.smart_candidates ?? [],
  }
  const rules = data?.rules ?? noRules
  const links = useMemo(
    () =>
      remapApplicationLinks(
        data?.application_links ?? noApplicationLinks,
        processes?.pathAliases,
      ),
    [data?.application_links, processes?.pathAliases],
  )
  const rows = useMemo(
    () =>
      makeRouteRows(kind, rules, connections, installedApps, processes, links),
    [kind, rules, connections, installedApps, processes, links],
  )
  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState<ApplicationCategory>('installed')
  const [manualCategories, setManualCategories] = useLocalStorage<
    Partial<Record<string, ApplicationCategory>>
  >('application-category-overrides', {})
  const [linkSource, setLinkSource] = useState<RouteRow | null>(null)
  const cards = useMemo(
    () => (isApp ? groupApplications(rows, links, processes) : rows),
    [isApp, rows, links, processes],
  )
  const [expandedCard, setExpandedCard] = useState<string | null>(null)
  const [categoryMenu, setCategoryMenu] = useState<CategoryMenu | null>(null)
  const [policy, setPolicy] = useState<PolicyFilter>('all')
  const [view, setView] = useLocalStorage<'list' | 'grid'>(
    'application-route-view',
    'list',
  )
  const [batch, setBatch] = useState(false)
  const [showOptions, setShowOptions] = useState(false)
  const [checkedPaths, setCheckedPaths] = useState(
    () => new Map<string, string>(),
  )
  const [batchResult, setBatchResult] = useState('')
  const resultRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<RouteRow | null>(null)
  const [appPickerOpen, setAppPickerOpen] = useState(false)
  const [newRule, setNewRule] = useState<RouteDraft | null>(null)
  const [newTarget, setNewTarget] = useState<NetworkTarget | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(
    () => () => {
      setCategoryMenu(null)
      setSelected(null)
      setAppPickerOpen(false)
      setLinkSource(null)
      setNewRule(null)
    },
    [],
  )

  const detail = selected
    ? (cards.find(({ key }) => key === selected.key) ?? {
        ...selected,
        connections: [],
      })
    : null
  const detailCategory = detail ? manualCategories[detail.key] : undefined
  const savedWebsite =
    detail?.rule?.selector.kind === 'website' ? detail.rule.selector : null
  const search = filter.trim().toLowerCase()
  const matchingRows = cards.filter(
    (row) =>
      !search ||
      (row.members ?? [row]).some(({ name, selector }) =>
        [name, selector?.value].some((value) =>
          value?.toLowerCase().includes(search),
        ),
      ),
  )
  const groups: Record<ApplicationCategory, RouteRow[]> = {
    installed: [],
    system: [],
    other: [],
  }
  const automaticCategory = (row: RouteRow) =>
    applicationCategory(row, processes?.windowsDirectory)
  if (isApp) {
    for (const row of matchingRows) {
      const group = manualCategories[row.key] ?? automaticCategory(row)
      groups[group].push(row)
    }
  }
  const policyCounts = {
    all: groups[category].length,
    smart: 0,
    custom: 0,
    subscription: 0,
    direct: 0,
  }
  for (const row of groups[category]) {
    for (const value of new Set((row.members ?? [row]).map(rowPolicy)))
      policyCounts[value]++
  }
  const visibleRows = isApp
    ? groups[category].filter(
        (row) =>
          policy === 'all' ||
          (row.members ?? [row]).some((member) => rowPolicy(member) === policy),
      )
    : matchingRows
  const batchPaths = new Map(checkedPaths)
  for (const card of cards) {
    if (!checkedPaths.has(card.key)) continue
    for (const member of card.members ?? []) {
      if (member.selector) batchPaths.set(member.key, member.selector.value)
    }
  }
  const selectableRows = visibleRows.flatMap(({ key, selector }) =>
    selector?.kind === 'application' ? [{ key, path: selector.value }] : [],
  )
  const allChecked =
    selectableRows.length > 0 &&
    selectableRows.every(({ key }) => checkedPaths.has(key))
  const inaccessibleNames = new Set(
    processes?.entries.flatMap(({ name, path }) =>
      path ? [] : [name.toLowerCase()],
    ),
  )
  const processPaths = visibleRows
    .flatMap(({ installed, selector }) =>
      selector?.kind === 'application' && !installed?.iconPng
        ? [selector.value]
        : [],
    )
    .sort()
  const { data: processIcons } = useQuery({
    queryKey: ['processIcons', processPaths],
    queryFn: () => readProcessIcons(processPaths),
    enabled: isApp && !installedAppsLoading && processPaths.length > 0,
    placeholderData: noProcessIcons,
    retry: false,
  })
  const currentApp =
    newRule && newRule.selector.kind !== 'website'
      ? (newRule.selector.kind === 'applicationGroup'
          ? cards
          : cards.flatMap((card) => card.members ?? [card])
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

  function associate(source: RouteRow, main: RouteRow | null) {
    void run(async () => {
      await updateApplicationLinks({ [source.key]: main?.key ?? null })
      setLinkSource(null)
      setSelected(null)
      showNotice.success(
        main
          ? source.name + ' 已关联到「' + main.name + '」'
          : source.name + ' 已拆分为单独的卡片',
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
    const subject = row ? row.name : keys.length + ' 个应用'
    showNotice.success(
      target
        ? subject + ' 已移到「' + categoryLabel(target) + '」'
        : subject + ' 已恢复自动分类',
    )
  }

  function applyBatchStrategy(direct: boolean) {
    const paths = [...batchPaths.values()]
    void run(async () => {
      await saveApplicationStrategy(paths, {
        kind: direct ? 'direct' : 'subscription',
      })
      setBatchResult(
        '已将 ' + paths.length + ' 个程序设为' + (direct ? '直连' : '跟随订阅'),
      )
      setCheckedPaths(new Map())
      setBatch(false)
    })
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
        setNewRule(null)
      })
    }
  }

  const header = (
    <div className="network-route-tools">
      {isApp && showOptions && (
        <ToggleButtonGroup
          exclusive
          value={view}
          size="small"
          aria-label="应用视图"
          onChange={(_, next: 'list' | 'grid' | null) => {
            if (next) {
              setView(next)
              resultRef.current?.scrollTo(0, 0)
            }
          }}
        >
          <ToggleButton value="list" aria-label="列表视图" title="列表视图">
            <ViewListRounded fontSize="small" />
          </ToggleButton>
          <ToggleButton value="grid" aria-label="网格视图" title="网格视图">
            <AppsRounded fontSize="small" />
          </ToggleButton>
        </ToggleButtonGroup>
      )}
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
          aria-expanded={showOptions}
          onClick={() => {
            setShowOptions(!showOptions)
            if (showOptions) {
              setPolicy('all')
              setBatch(false)
              setCheckedPaths(new Map())
            }
          }}
        >
          {showOptions ? '收起选项' : '更多选项'}
        </Button>
      )}
      {isApp && showOptions && (
        <Button
          size="small"
          disabled={!data || saving}
          aria-pressed={batch}
          onClick={() => {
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
      <p className="network-route-intro">
        {isApp
          ? '点击组合卡片可展开程序列表。右键应用可更改分类或手动关联。'
          : '选「本站最快」会通过候选线路测试该域名的 HTTPS 首页，优先使用响应最快的线路。网站设置优先于应用设置。'}
      </p>
      {data && !data.active && (
        <div className="network-route-paused">
          <span>切换到规则模式后，应用和网站分流规则生效。</span>
          <Button size="small" component={Link} to={navigationItems.home.path}>
            前往首页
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
                  id={'network-route-tab-' + id}
                  aria-controls="network-route-application-list"
                />
              ))}
            </Tabs>
          ) : (
            <span className="network-route-toolbar-hint">
              网站规则优先于应用规则
            </span>
          )}
        </div>
        {isApp && showOptions && (
          <div
            className="network-route-filters"
            role="group"
            aria-label="按线路策略筛选"
          >
            {(Object.keys(policyFilters) as PolicyFilter[]).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={policy === id}
                onClick={() => {
                  setPolicy(id)
                  resultRef.current?.scrollTo(0, 0)
                }}
              >
                {policyFilters[id]}
                <span className="network-route-count">{policyCounts[id]}</span>
              </button>
            ))}
          </div>
        )}
        {isApp && batch && (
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
                '，批量设线路将应用到全部 ' + batchPaths.size + ' 个程序'}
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
                setCategoryMenu({ anchor: event.currentTarget })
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
              onClick={() => applyBatchStrategy(true)}
            >
              设为直连
            </Button>
            <Button
              size="small"
              disabled={!checkedPaths.size || saving}
              onClick={() => applyBatchStrategy(false)}
            >
              设为跟随订阅
            </Button>
          </div>
        )}
        {batchResult && (
          <div className="network-route-batch" role="status">
            {batchResult}
          </div>
        )}
        <RouteResults
          rows={visibleRows}
          scrollRef={resultRef}
          grid={isApp && view === 'grid'}
          id={isApp ? 'network-route-application-list' : undefined}
          role={isApp ? 'tabpanel' : 'region'}
          aria-label={isApp ? undefined : '网站列表'}
          aria-labelledby={isApp ? 'network-route-tab-' + category : undefined}
          header={
            (!isApp || view === 'list') && (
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
                        : '还没有网站活动'}
              </strong>
              {!isApp && !search && data?.active && (
                <p>建立连接后会显示在这里。</p>
              )}
            </div>
          }
        >
          {(row) => {
            const exits = [
              ...new Set(
                row.connections
                  .map(connectionLine)
                  .filter((line) => line !== undefined),
              ),
            ]
            const { selector, rule } = row
            const expanded = expandedCard === row.key
            const membersId = row.members
              ? 'network-route-members-' + encodeURIComponent(row.key)
              : undefined
            const openRow = () => {
              if (row.members) setExpandedCard(expanded ? null : row.key)
              else setSelected(row)
            }
            const activeCount = row.connections.length
            const running = isRouteRunning(row)
            const unknown =
              !processes ||
              inaccessibleNames.has(
                fileName(selector?.value ?? row.name).toLowerCase(),
              )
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
            const strategy = rowPolicy(row)
            const group = Boolean(row.members || row.groupRule)
            const mixedRoutes = row.members?.some(
              (member) => routeKey(member) !== routeKey(row),
            )
            const primary = row.groupRule
              ? '组默认 · ' + targetLabel(row.groupRule.target, adapters)
              : mixedRoutes
                ? '成员线路不同'
                : routeLabel(row, adapters)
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
                        input: { 'aria-label': '选择 ' + row.name },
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
                    aria-expanded={row.members ? expanded : undefined}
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
                      <strong>{row.name}</strong>
                      {row.members ? (
                        <small className="network-route-members">
                          共 {row.members.length} 个程序
                        </small>
                      ) : (
                        isApp &&
                        row.selector && (
                          <small title={row.selector.value}>
                            {row.selector.value}
                          </small>
                        )
                      )}
                      {!isApp && rule && <small>已保存</small>}
                    </span>
                  </button>
                </div>
                <div className="network-route-live">
                  <div className="network-route-status">
                    <strong data-running={running}>{status}</strong>
                    {running && (
                      <span>
                        {activeCount ? activeCount + ' 条连接' : '无活动连接'}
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
                          <LineLatency
                            line={line}
                            measurements={measurements}
                          />
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {selector && isApp ? (
                  <button
                    type="button"
                    className="network-route-select network-route-priority-open"
                    data-policy={mixedRoutes ? undefined : strategy}
                    aria-label={
                      (group ? '统一设置 ' : '设置 ') + row.name + ' 的线路'
                    }
                    title={primary}
                    disabled={saving || !data}
                    onClick={() => {
                      if (group) {
                        setError('')
                        setNewRule({
                          selector: {
                            kind: 'applicationGroup',
                            value: selector.value,
                          },
                          name: row.name,
                        })
                      } else {
                        selectApplication({
                          name: row.name,
                          path: selector.value,
                        })
                      }
                    }}
                  >
                    <span>
                      {group ? '统一设置线路' : primary}
                      {group && <small>{primary}</small>}
                      {!group &&
                        rule?.fallbacks &&
                        rule.fallbacks.length > 0 && (
                          <small>{rule.fallbacks.length} 条备用</small>
                        )}
                    </span>
                    <TuneRounded fontSize="small" />
                  </button>
                ) : selector ? (
                  <ExitSelect
                    name={row.name + '的出口'}
                    target={rule?.target}
                    options={options}
                    disabled={saving || !data}
                    onChange={(target) =>
                      void run(() =>
                        saveNetworkRule(
                          selector,
                          target ?? { kind: 'subscription' },
                        ),
                      )
                    }
                  />
                ) : (
                  <span className="network-route-muted">
                    {isApp ? '无法读取程序路径' : '按现有规则'}
                  </span>
                )}
                <button
                  className="network-route-arrow"
                  type="button"
                  aria-label={
                    row.members
                      ? (expanded ? '收起 ' : '展开 ') + row.name + ' 的程序'
                      : '查看 ' +
                        row.name +
                        (isApp ? ' 的分类和连接' : ' 的连接')
                  }
                  aria-expanded={row.members ? expanded : undefined}
                  aria-controls={membersId}
                  onClick={openRow}
                >
                  {expanded && row.members ? (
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
                    <ul aria-label={row.name + ' 的程序'}>
                      {row.members.map((member) => {
                        const path = member.selector?.value ?? member.name
                        const memberRunning = isRouteRunning(member)
                        return (
                          <li key={member.key}>
                            <strong title={path}>{fileName(path)}</strong>
                            <span data-running={memberRunning}>
                              {memberRunning ? '运行中' : '未运行'}
                            </span>
                            <code>
                              {member.selector?.value ?? '无法读取程序路径'}
                            </code>
                          </li>
                        )
                      })}
                    </ul>
                    <Button size="small" onClick={() => setSelected(row)}>
                      管理关联程序
                    </Button>
                  </div>
                )}
              </div>
            )
          }}
        </RouteResults>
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
                  choices: cards.flatMap((card) =>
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
            const main = cards.find((card) => card.installed?.path === app.path)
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
              ? currentApp?.groupRule
              : (currentApp?.rule ?? currentApp?.inheritedRule)
          }
          defaultDirect={
            OS_PLATFORM === 'win32' &&
            (!currentApp?.installed ||
              currentApp.installed.system ||
              Boolean(currentApp.installed.backgroundService))
          }
          explicitSubscription={Boolean(currentApp?.inheritedRule)}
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
                : currentApp?.rule && currentApp.inheritedRule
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
              if (newRule.selector.kind === 'applicationGroup')
                showNotice.success('已保存应用组默认线路')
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

      <Drawer
        anchor="right"
        open={detail !== null}
        onClose={() => setSelected(null)}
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
            {isApp && detail.key !== '\u0000' && (
              <Box sx={{ mt: 2, mb: 2.5 }}>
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
                  {detailCategory
                    ? categoryLabel(detailCategory)
                    : '自动识别为' + categoryLabel(automaticCategory(detail))}
                </Button>
                <Box
                  component="p"
                  sx={{ mt: 1, fontSize: 13, color: 'text.secondary' }}
                >
                  更改分类只会移动列表中的位置，不会改变联网规则。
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
                {detail.members.map((member, index) => {
                  const path = member.selector?.value
                  if (!path) return null
                  return (
                    <article key={member.key}>
                      <strong>
                        {programRole(member, detail)} · {fileName(path)}
                      </strong>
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
                      <Box
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 1,
                        }}
                      >
                        <Button
                          size="small"
                          variant="outlined"
                          endIcon={<TuneRounded />}
                          disabled={!data || saving}
                          aria-label={'设置 ' + path + ' 的线路'}
                          onClick={() =>
                            selectApplication({
                              name: member.name,
                              path,
                            })
                          }
                        >
                          {routeLabel(member, adapters)}
                        </Button>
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
                    </article>
                  )
                })}
              </section>
            )}
            <p>共有 {detail.connections.length} 条活动连接</p>
            {savedWebsite && (
              <Button
                size="small"
                color="error"
                disabled={saving}
                onClick={() =>
                  void run(async () => {
                    await saveNetworkRule(savedWebsite, null)
                    setSelected(null)
                  })
                }
              >
                移除已保存的网站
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
            paper: { sx: { minWidth: 205, borderRadius: 3 } },
          }}
        >
          <ListSubheader disableSticky>
            {categoryMenu.row
              ? '更改应用分类'
              : '更改 ' + checkedPaths.size + ' 个应用的分类'}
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
              ? '自动分类（' +
                categoryLabel(automaticCategory(categoryMenu.row)) +
                '）'
              : '恢复自动分类'}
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

  const segmentedTitle = (
    <div
      className="network-route-segmented"
      role="tablist"
      aria-label="分流方式"
      data-tauri-drag-region="false"
    >
      <Link
        to={navigationItems.applications.path}
        role="tab"
        aria-selected={isApp}
        className={isApp ? 'is-active' : undefined}
      >
        应用联网
      </Link>
      <Link
        to={navigationItems.websites.path}
        role="tab"
        aria-selected={!isApp}
        className={!isApp ? 'is-active' : undefined}
      >
        网站联网
      </Link>
    </div>
  )

  return (
    <BasePage
      full
      title={segmentedTitle}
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
