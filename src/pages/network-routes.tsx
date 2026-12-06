import AddRounded from '@mui/icons-material/AddRounded'
import AppsRounded from '@mui/icons-material/AppsRounded'
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import LanguageRounded from '@mui/icons-material/LanguageRounded'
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
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  useTheme,
} from '@mui/material'
import { useLocalStorage } from 'foxact/use-local-storage'
import { type FormEvent, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'

import { BasePage } from '@/components/base/base-page'
import { ApplicationIcon } from '@/components/network/application-icon'
import { ApplicationRouteEditor } from '@/components/network/application-route-editor'
import { InstalledApplicationPicker } from '@/components/network/installed-application-picker'
import {
  applicationCategory,
  fileName,
  isRouteRunning,
  makeRouteRows,
  selectorKey,
  type ApplicationCategory,
  type Connection,
  type RouteKind,
  type RouteRow,
} from '@/components/network/network-route-rows'
import { ExitSelect } from '@/components/network/route-exit-select'
import { LineLatency } from '@/components/network/route-line'
import {
  applicationPolicies,
  applicationPolicy,
  isApplicationRouteGroup,
  lineLabel,
  routeMembers,
  targetLabel,
} from '@/components/network/route-options'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useVerge } from '@/hooks/use-verge'
import { useProxiesData } from '@/providers/app-data-context'
import type {
  InstalledApplication,
  NetworkRule,
  NetworkSelector,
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
} from '@/services/network-routes'
import { useQuery } from '@/services/query-client'
import { DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'
import { isValidUrl } from '@/utils/network'

import { navigationItems } from './_navigation-meta'

import './network-routes.scss'

type RouteDraft = {
  selector: NetworkSelector
  name?: string
}

const noConnections: Connection[] = []
const noRules: NetworkRule[] = []
const noProcessIcons: Record<string, string | null> = {}
const policyFilters = { all: '全部策略', ...applicationPolicies } as const
const usesDefaultDirect = (row: RouteRow) =>
  OS_PLATFORM === 'win32' &&
  row.selector?.kind === 'application' &&
  (!row.installed || row.installed.system)
const rowPolicy = (row: RouteRow) =>
  applicationPolicy(row.rule, usesDefaultDirect(row))
type PolicyFilter = keyof typeof policyFilters
const categories = [
  { id: 'installed', label: '已安装应用' },
  { id: 'system', label: '系统与后台' },
  { id: 'other', label: '其他程序' },
] as const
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
  const Icon = isApp ? AppsRounded : LanguageRounded
  const { palette } = useTheme()
  const { data, error: loadError, refetch } = useQuery(networkRoutesQuery)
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
  } = useQuery({ ...runningApplicationsQuery, enabled: isApp })
  const { response } = useConnectionData()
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
      ...(proxyView?.groups.map(({ name }) => name) ?? []),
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
  const options = { adapters, proxies }
  const rules = data?.rules ?? noRules
  const rows = useMemo(
    () => makeRouteRows(kind, rules, connections, installedApps, processes),
    [kind, rules, connections, installedApps, processes],
  )
  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState<ApplicationCategory>('installed')
  const [policy, setPolicy] = useState<PolicyFilter>('all')
  const [view, setView] = useLocalStorage<'list' | 'grid'>(
    'application-route-view',
    'list',
  )
  const [batch, setBatch] = useState(false)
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
  const detail = selected
    ? (rows.find(({ key }) => key === selected.key) ?? {
        ...selected,
        connections: [],
      })
    : null
  const savedWebsite =
    detail?.rule?.selector.kind === 'website' ? detail.rule.selector : null
  const search = filter.trim().toLowerCase()
  const matchingRows = rows.filter(({ name, selector }) =>
    [name, selector?.value].some((value) =>
      value?.toLowerCase().includes(search),
    ),
  )
  const groups: Record<ApplicationCategory, RouteRow[]> = {
    installed: [],
    system: [],
    other: [],
  }
  if (isApp) {
    for (const row of matchingRows)
      groups[applicationCategory(row, processes?.windowsDirectory)].push(row)
  }
  const policyCounts = {
    all: groups[category].length,
    custom: 0,
    subscription: 0,
    direct: 0,
  }
  for (const row of groups[category]) policyCounts[rowPolicy(row)]++
  const visibleRows = isApp
    ? groups[category].filter(
        (row) => policy === 'all' || rowPolicy(row) === policy,
      )
    : matchingRows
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
    newRule?.selector.kind === 'application'
      ? rows.find(({ key }) => key === selectorKey(newRule.selector))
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

  function applyBatchStrategy(direct: boolean) {
    const paths = [...checkedPaths.values()]
    void run(async () => {
      await saveApplicationStrategy(paths, direct)
      setBatchResult(
        '已将 ' + paths.length + ' 个应用设为' + (direct ? '直连' : '跟随订阅'),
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
    if (newRule?.selector.value.trim()) {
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
      {isApp && (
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
      {data && !data.active && (
        <div className="network-route-paused">
          <span>切换到规则模式后，应用和网站分流规则生效。</span>
          <Button size="small" component={Link} to={navigationItems.home.path}>
            前往运行概况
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
        {isApp && (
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
            <span>已选 {checkedPaths.size} 个</span>
            <Button
              size="small"
              disabled={!checkedPaths.size || saving}
              onClick={() => setCheckedPaths(new Map())}
            >
              清空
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
        <div
          ref={resultRef}
          className="network-route-results"
          data-view={isApp ? view : 'list'}
          id={isApp ? 'network-route-application-list' : undefined}
          role={isApp ? 'tabpanel' : 'region'}
          tabIndex={0}
          aria-label={isApp ? undefined : '网站列表'}
          aria-labelledby={isApp ? 'network-route-tab-' + category : undefined}
        >
          {(!isApp || view === 'list') && (
            <div
              className="network-route-grid network-route-columns"
              aria-hidden="true"
            >
              <span>{isApp ? '应用' : '域名'}</span>
              <span>状态与当前线路</span>
              <span>{isApp ? '线路优先级' : '设定的出口'}</span>
            </div>
          )}
          {visibleRows.map((row) => {
            const exits = [
              ...new Set(
                row.connections
                  .map(connectionLine)
                  .filter((line) => line !== undefined),
              ),
            ]
            const { selector, rule } = row
            const activeCount = row.connections.length
            const running = isRouteRunning(row)
            const unknown =
              !processes ||
              inaccessibleNames.has(
                fileName(selector?.value ?? row.name).toLowerCase(),
              )
            const status = isApp
              ? running
                ? '已运行'
                : unknown
                  ? '状态未知'
                  : '未启动'
              : running
                ? '有活动连接'
                : '无活动连接'
            const strategy = rowPolicy(row)
            const primary =
              strategy === 'custom' && rule
                ? targetLabel(rule.target, adapters) +
                  (rule.target.kind === 'direct' ? '优先' : '')
                : !rule && strategy === 'direct'
                  ? '默认直连'
                  : applicationPolicies[strategy]
            return (
              <div
                className="network-route-grid network-route-row"
                data-running={running}
                key={row.key}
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
                    onClick={() => setSelected(row)}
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
                      {isApp && row.selector && (
                        <small title={row.selector.value}>
                          {row.selector.value}
                        </small>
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
                    data-policy={strategy}
                    aria-label={'设置 ' + row.name + ' 的线路'}
                    title={primary}
                    disabled={saving || !data}
                    onClick={() =>
                      selectApplication({
                        name: row.name,
                        path: selector.value,
                      })
                    }
                  >
                    <span>
                      {primary}
                      {rule?.fallbacks && rule.fallbacks.length > 0 && (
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
                  aria-label={'查看 ' + row.name + ' 的连接'}
                  onClick={() => setSelected(row)}
                >
                  <ChevronRightRounded />
                </button>
              </div>
            )
          })}
          {visibleRows.length === 0 && (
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
          )}
        </div>
      </section>

      {appPickerOpen && (
        <InstalledApplicationPicker
          windowsDirectory={processes?.windowsDirectory}
          busy={saving}
          browseError={error}
          onClose={() => setAppPickerOpen(false)}
          onSelect={selectApplication}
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
      {newRule?.selector.kind === 'application' && data && (
        <ApplicationRouteEditor
          name={newRule.name ?? fileName(newRule.selector.value)}
          path={newRule.selector.value}
          rule={currentApp?.rule}
          defaultDirect={
            OS_PLATFORM === 'win32' &&
            (!currentApp?.installed || currentApp.installed.system)
          }
          options={options}
          measurements={measurements}
          timeout={data.application_timeout_ms}
          saving={saving}
          error={error}
          onClose={() => setNewRule(null)}
          onSave={(primary, fallbacks) =>
            void run(async () => {
              await saveNetworkRule(newRule.selector, primary, fallbacks)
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
              label="域名"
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
    </Box>
  )

  return (
    <BasePage
      full
      title={isApp ? '应用' : '网站'}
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
