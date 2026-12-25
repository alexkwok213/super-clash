import CheckRounded from '@mui/icons-material/CheckRounded'
import TuneRounded from '@mui/icons-material/TuneRounded'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Select,
  Stack,
  FormControlLabel,
  TextField,
  Typography,
} from '@mui/material'
import { Channel } from '@tauri-apps/api/core'
import { useLockFn, useMemoizedFn } from 'ahooks'
import { useLocalStorage } from 'foxact/use-local-storage'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'

import { BasePage } from '@/components/base/base-page'
import { VirtualList } from '@/components/base/virtual-list'
import { useVerge } from '@/hooks/use-verge'
import { navigationItems } from '@/pages/_navigation-meta'
import type {
  CustomGroupStrategy,
  CustomSmartGroup,
  NodeProbeEvent,
  ProbeTarget,
  SmartCandidate,
} from '@/services/bindings'
import { cancelNodeProbe, startNodeProbe } from '@/services/cmds'
import {
  deleteCustomSmartGroup,
  networkRouteError,
  nodeTestingPath,
  saveCustomSmartGroup,
} from '@/services/network-routes'
import { isValidUrl } from '@/utils/network'

import { ApplicationProbe, ProbeMode } from './application-probe'
import { ProbeCatalogDialog } from './probe-catalog-dialog'
import {
  ApplicationProbeResults,
  type NodeResult,
  ProbeResults,
} from './probe-results'
import {
  choicesInCategory,
  createProbeCatalog,
  isResidentialIp,
  normalizeProbeUrl,
  presetServices,
  type ProbeCatalog,
  probeTargetKey,
  resolveProbeScope,
  type RouteDiagnosis,
} from './probe-targets'
import {
  availableCustomGroupNodes,
  matchingCandidates,
  smartRegionLabel,
  smartRegionOptions,
} from './route-options'

const strategies: Record<CustomGroupStrategy, string> = {
  urlTest: '自动最快',
  fallback: '顺序备用',
}

const probes = {
  web: '日常',
  gemini: 'Gemini',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  website: '自定义 URL',
} as const

type ProbeSession = { id?: number; stop: boolean; detached: boolean }

function stopProbe(session: ProbeSession) {
  if (session.id !== undefined) void cancelNodeProbe(session.id).catch(() => {})
}

function RegionSelect({
  nodes,
  region,
  onChange,
  disabled,
  currentExit,
  groupScope,
  observed = false,
}: {
  nodes: SmartCandidate[]
  region: string
  onChange: (region: string) => void
  disabled?: boolean
  currentExit?: string
  groupScope?: CustomSmartGroup
  observed?: boolean
}) {
  const regions = smartRegionOptions(nodes, { probe: 'web', region }).filter(
    ({ region }) => region !== 'current' && region !== 'group',
  )
  return (
    <TextField
      select
      size="small"
      label="线路范围"
      value={region}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      sx={{ minWidth: 150 }}
    >
      {(currentExit || region === 'current') && (
        <MenuItem value="current" disabled={!currentExit}>
          {currentExit
            ? (observed ? '观测出口（' : '当前线路（') + currentExit + '）'
            : '选择要比较的线路'}
        </MenuItem>
      )}
      {groupScope && (
        <MenuItem value="group">
          {groupScope.name}（{availableCustomGroupNodes(groupScope, nodes)}）
        </MenuItem>
      )}
      {regions.map(({ region: code, count }) => (
        <MenuItem key={code} value={code}>
          {code === 'any' ? '全部线路' : smartRegionLabel(code)}（{count}）
        </MenuItem>
      ))}
    </TextField>
  )
}

function StrategySelect({
  value,
  onChange,
}: {
  value: CustomGroupStrategy
  onChange: (value: CustomGroupStrategy) => void
}) {
  return (
    <TextField
      select
      size="small"
      label="选线策略"
      value={value}
      onChange={(event) => onChange(event.target.value as CustomGroupStrategy)}
      sx={{ minWidth: 120 }}
    >
      {Object.entries(strategies).map(([key, label]) => (
        <MenuItem key={key} value={key}>
          {label}
        </MenuItem>
      ))}
    </TextField>
  )
}

export function CustomGroupWorkbench({
  navigation,
  groups,
  nodes,
  tab,
  onTabChange,
  currentExit,
  diagnosis,
  canUseLine,
  onUseLine,
}: {
  navigation: ReactNode
  groups: CustomSmartGroup[]
  nodes: SmartCandidate[]
  tab: 'probe' | 'manage' | 'apps'
  onTabChange: (tab: 'probe' | 'manage' | 'apps') => void
  currentExit?: string
  diagnosis?: RouteDiagnosis
  canUseLine: (name: string) => boolean
  onUseLine: (name: string) => Promise<string>
}) {
  const { verge } = useVerge()
  const [savedCatalog, setCatalog] = useLocalStorage<ProbeCatalog>(
    'insight-probe-catalog',
  )
  const catalog = useMemo(
    () => savedCatalog ?? createProbeCatalog(verge?.test_list ?? []),
    [savedCatalog, verge?.test_list],
  )
  const [addingWebsite, setAddingWebsite] = useState(false)
  const [website, setWebsite] = useState('')
  const probeUrl = normalizeProbeUrl(website)
  const [targets, setTargets] = useState<ProbeTarget[]>(() =>
    diagnosis?.target ? [diagnosis.target] : [],
  )
  const [testedTargets, setTestedTargets] = useState<ProbeTarget[]>([])
  const [testedLabels, setTestedLabels] = useState<Map<string, string>>(
    () => new Map(),
  )
  const [category, setCategory] = useState(() =>
    diagnosis?.target ? 'selected' : 'all',
  )
  const [manageCatalog, setManageCatalog] = useState(false)
  const appProbe = diagnosis?.application
  const [groupScopeId, setGroupScopeId] = useState(appProbe?.groupId)
  const [onlyPassed, setOnlyPassed] = useState(false)
  const [onlyResidential, setOnlyResidential] = useState(false)
  const [showSave, setShowSave] = useState(false)
  const [resultRevision, setResultRevision] = useState(0)
  const [region, setRegion] = useState('current')
  const [results, setResults] = useState<NodeResult[]>([])
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [total, setTotal] = useState<number | null>(null)
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [applyingLine, setApplyingLine] = useState(false)
  const [appliedLine, setAppliedLine] = useState<string>()
  const [newName, setNewName] = useState('')
  const [strategy, setStrategy] = useState<CustomGroupStrategy>('urlTest')
  const [destination, setDestination] = useState('')
  const [operation, setOperation] = useState('append')
  const [draft, setDraft] = useState<CustomSmartGroup | null>(null)
  const [deleteGroup, setDeleteGroup] = useState<CustomSmartGroup | null>(null)
  const [nodeSearch, setNodeSearch] = useState('')
  const [nodeRegion, setNodeRegion] = useState('any')
  const draftNameError =
    draft && draft.name.trim()
      ? draft.name.includes(',')
        ? '名称中不能使用英文逗号'
        : groups.some(
              ({ id, name }) => id !== draft.id && name === draft.name.trim(),
            )
          ? '此名称已被其他组合使用'
          : ''
      : ''
  const invalidProbeUrl = Boolean(
    draft?.customProbeUrl && !isValidUrl(draft.customProbeUrl),
  )
  const sessionRef = useRef<ProbeSession | null>(null)
  const initialDiagnosisRef = useRef<RouteDiagnosis | null>(null)

  useEffect(() => {
    return () => {
      const session = sessionRef.current
      if (session) {
        session.stop = true
        session.detached = true
        stopProbe(session)
      }
    }
  }, [])

  const catalogLabels = useMemo(
    () =>
      new Map(
        catalog.choices.map(({ target, name }) => [
          probeTargetKey(target),
          name,
        ]),
      ),
    [catalog],
  )
  const categories = [
    { id: 'all', label: '全部分类' },
    ...catalog.categories,
    ...(choicesInCategory(catalog, 'unassigned').length
      ? [{ id: 'unassigned', label: '未分类' }]
      : []),
  ]
  const activeCategory =
    (category === 'selected' && targets.length > 0) ||
    categories.some(({ id }) => id === category)
      ? category
      : 'all'
  const catalogTargets = catalog.choices.map(({ target }) => target)
  const groupScope = groups.find(({ id }) => id === groupScopeId)
  const appGroup =
    appProbe && groupScope
      ? groupScope.proxies.filter((name) =>
          nodes.some((node) => node.name === name),
        )
      : undefined
  const scope = region === 'group' && !groupScope ? 'current' : region
  const scopeRequest = resolveProbeScope(
    scope,
    currentExit,
    appGroup ?? groupScope?.proxies,
  )
  const canProbe =
    targets.length > 0 && nodes.length > 0 && Boolean(scopeRequest)
  const selectedTargetKeys = new Set(targets.map(probeTargetKey))
  const selectedCatalogCount = catalogTargets.filter((target) =>
    selectedTargetKeys.has(probeTargetKey(target)),
  ).length
  const allSelected =
    selectedCatalogCount > 0 && selectedCatalogCount === catalogTargets.length
  const partiallySelected = selectedCatalogCount > 0 && !allSelected
  const targetName = (target: ProbeTarget) =>
    catalogLabels.get(probeTargetKey(target)) ??
    (target.kind === 'url' && URL.canParse(target.value)
      ? new URL(target.value).hostname
      : (presetServices.find((choice) => choice.target.value === target.value)
          ?.name ?? target.value))
  const hasIpInfo = results.some(({ ipInfo }) => ipInfo !== null)
  const passed = results.filter(({ allPassed }) => allPassed)
  const rows = results.filter(
    (row) =>
      (!onlyPassed || row.allPassed) &&
      (!onlyResidential || isResidentialIp(row.ipInfo)),
  )
  const latency = (row: NodeResult) =>
    (appProbe ? row.results[0]?.latencyMs : row.baselineLatencyMs) ?? Infinity
  const displayRows = running
    ? rows
    : [...rows].sort(
        (first, second) =>
          Number(second.allPassed) - Number(first.allPassed) ||
          latency(first) - latency(second),
      )
  const selectedGroup = groups.find(({ id }) => id === destination)
  const filteredNodes = matchingCandidates(nodes, {
    probe: 'web',
    region: nodeRegion,
  }).filter(({ name }) =>
    name.toLowerCase().includes(nodeSearch.trim().toLowerCase()),
  )
  const visibleChoices =
    activeCategory === 'selected'
      ? targets.map((target) => ({ name: targetName(target), target }))
      : choicesInCategory(catalog, activeCategory)
  const choiceSections =
    activeCategory === 'all'
      ? categories.slice(1).flatMap(({ id, label }) => {
          const choices = choicesInCategory(catalog, id)
          return choices.length ? [{ id, label, choices }] : []
        })
      : visibleChoices.length
        ? [{ id: activeCategory, label: null, choices: visibleChoices }]
        : []
  const resultTargetsChanged =
    testedTargets.length > 0 &&
    (testedTargets.length !== targets.length ||
      testedTargets.some(
        (target) => !selectedTargetKeys.has(probeTargetKey(target)),
      ))
  function toggleTarget(target: ProbeTarget) {
    const key = probeTargetKey(target)
    if (activeCategory === 'selected' && targets.length === 1)
      setCategory('all')
    setTargets((current) =>
      current.some((item) => probeTargetKey(item) === key)
        ? current.filter((item) => probeTargetKey(item) !== key)
        : [...current, target],
    )
  }

  function addWebsite() {
    if (!probeUrl) return
    const target: ProbeTarget = { kind: 'url', value: probeUrl }
    if (!selectedTargetKeys.has(probeTargetKey(target))) {
      setTargets((current) => [...current, target])
    }
    setCategory('selected')
    setWebsite('')
    setAddingWebsite(false)
  }

  function updateCatalog(
    next: ProbeCatalog,
    previous?: ProbeTarget,
    replacement?: ProbeTarget,
  ) {
    setCatalog(next)
    if (!previous) return
    const key = probeTargetKey(previous)
    setTargets((current) => [
      ...new Map(
        current
          .flatMap((target) =>
            probeTargetKey(target) === key
              ? replacement
                ? [replacement]
                : []
              : [target],
          )
          .map((target) => [probeTargetKey(target), target]),
      ).values(),
    ])
  }

  function runFromToolbar() {
    const session = sessionRef.current
    if (session) {
      session.stop = true
      stopProbe(session)
    } else if (scopeRequest) {
      void start(targets, scopeRequest.region, scopeRequest.nodes)
    }
  }

  async function start(
    targetList: ProbeTarget[],
    scope: string,
    nodeNames: string[] | null = null,
  ) {
    if (sessionRef.current || !targetList.length) return
    setCategory('selected')
    setResults([])
    setAppliedLine(undefined)
    setTestedTargets(targetList)
    setTestedLabels(
      new Map(
        targetList.map((target) => [
          probeTargetKey(target),
          targetName(target),
        ]),
      ),
    )
    setOnlyPassed(false)
    setOnlyResidential(false)
    setSelected(new Set())
    setShowSave(false)
    setResultRevision((value) => value + 1)
    setTotal(null)
    setError('')
    setStatus('')
    setRunning(true)
    const session: ProbeSession = { stop: false, detached: false }
    sessionRef.current = session

    const channel = new Channel<NodeProbeEvent>((event) => {
      if (session.detached || sessionRef.current !== session) return
      session.id = event.runId
      if (event.type === 'started') {
        setTotal(event.totalNodes)
      } else if (event.type === 'nodeResult') {
        setResults((current) => [...current, event])
      } else {
        sessionRef.current = null
        setRunning(false)
        if (event.type === 'error') {
          setError(`未能完成检测，${event.message}`)
        } else {
          setStatus(
            event.cancelled
              ? '测试已停止'
              : event.completed
                ? '测试完成'
                : '当前范围无可用节点',
          )
        }
      }
    })
    try {
      session.id = await startNodeProbe(
        {
          targets: targetList,
          regionFilter: scope,
          nodeNames,
          concurrency: null,
          timeoutMs: null,
        },
        channel,
      )
      if (session.stop) stopProbe(session)
    } catch (reason) {
      if (sessionRef.current === session && !session.detached) {
        sessionRef.current = null
        setError(`未能完成检测，${networkRouteError(reason)}`)
        setRunning(false)
      }
    }
  }

  const runInitialDiagnosis = useMemoizedFn(() => {
    if (
      appProbe ||
      !diagnosis?.target ||
      diagnosis.active === false ||
      !currentExit ||
      initialDiagnosisRef.current === diagnosis ||
      sessionRef.current
    )
      return
    initialDiagnosisRef.current = diagnosis
    setTargets([diagnosis.target])
    setCategory('selected')
    void start([diagnosis.target], 'any', [currentExit])
  })
  useEffect(() => {
    if (tab !== 'probe' || !diagnosis || !currentExit) return
    const timer = window.setTimeout(runInitialDiagnosis, 0)
    return () => window.clearTimeout(timer)
  }, [currentExit, diagnosis, runInitialDiagnosis, tab])

  const canApplyLine = (name: string) => {
    if (!canUseLine(name)) return false
    if (!diagnosis) return true
    const originalTarget = diagnosis.target
    return (
      originalTarget !== null &&
      results.some(
        ({ nodeName, results: checks }) =>
          nodeName === name &&
          checks.some(
            (check) =>
              check.passed &&
              probeTargetKey(check.target) === probeTargetKey(originalTarget),
          ),
      )
    )
  }

  const useLine = useLockFn(async (name: string) => {
    if (!canApplyLine(name)) return
    setApplyingLine(true)
    setError('')
    try {
      setStatus(await onUseLine(name))
      if (diagnosis) setAppliedLine(name)
    } catch (reason) {
      setError(networkRouteError(reason))
    } finally {
      setApplyingLine(false)
    }
  })

  function editGroup(group: CustomSmartGroup) {
    setNodeSearch('')
    setNodeRegion('any')
    setError('')
    setDraft(group)
  }

  function retest(group: CustomSmartGroup) {
    const service = ['gemini', 'chatgpt', 'claude'].includes(group.probe)
    const target: ProbeTarget = group.customProbeUrl
      ? { kind: 'url', value: group.customProbeUrl }
      : service
        ? { kind: 'builtin', value: group.probe }
        : { kind: 'url', value: 'https://www.gstatic.com/generate_204' }
    const saved = group.testTargets?.length ? group.testTargets : [target]
    onTabChange('probe')
    setTargets(saved)
    setCategory('selected')
    setRegion('group')
    setGroupScopeId(group.id)
    setDestination(group.id)
    void start(saved, 'any', group.proxies)
  }

  async function persist(group: CustomSmartGroup) {
    setSaving(true)
    setError('')
    setStatus('')
    try {
      await saveCustomSmartGroup(group)
      setDraft(null)
      setNewName('')
      setShowSave(false)
      setStatus(`已保存「${group.name.trim()}」`)
    } catch (reason) {
      setError(`保存失败：${networkRouteError(reason)}`)
    } finally {
      setSaving(false)
    }
  }

  async function remove(group: CustomSmartGroup) {
    setSaving(true)
    setError('')
    setStatus('')
    try {
      await deleteCustomSmartGroup(group.id)
      if (destination === group.id) setDestination('')
      setStatus(`已删除「${group.name}」`)
      setDeleteGroup(null)
    } catch (reason) {
      setError(`删除失败：${networkRouteError(reason)}`)
      setDeleteGroup(null)
    } finally {
      setSaving(false)
    }
  }

  function updateDraftNodes(proxies: string[]) {
    setDraft((current) => current && { ...current, proxies })
  }

  function moveNode(index: number, step: number) {
    if (!draft) return
    const proxies = [...draft.proxies]
    const other = index + step
    proxies[index] = draft.proxies[other]
    proxies[other] = draft.proxies[index]
    updateDraftNodes(proxies)
  }

  function saveSelected() {
    const proxies = Array.from(selected)
    if (selectedGroup) {
      const combined =
        operation === 'append'
          ? [...new Set([...selectedGroup.proxies, ...proxies])]
          : proxies
      void persist({ ...selectedGroup, proxies: combined })
    } else {
      const probe = testedTargets.find(
        ({ kind, value }) =>
          kind === 'builtin' && ['gemini', 'chatgpt', 'claude'].includes(value),
      )?.value as 'gemini' | 'chatgpt' | 'claude' | undefined
      const customProbeUrl = probe
        ? undefined
        : testedTargets.find(({ kind }) => kind === 'url')?.value
      void persist({
        id: crypto.randomUUID(),
        name: newName,
        strategy,
        probe: probe ?? (customProbeUrl ? 'website' : 'web'),
        customProbeUrl,
        testTargets: testedTargets,
        proxies,
      })
    }
  }

  const mode = (
    <ProbeMode
      apps={tab === 'apps'}
      disabled={running}
      onChange={onTabChange}
    />
  )
  const content = (
    <main
      className="dashboard"
      aria-label={tab === 'manage' ? '我的组合' : '线路检测'}
    >
      <Stack spacing={1.5}>
        {error && tab !== 'apps' && <Alert severity="error">{error}</Alert>}
        {tab === 'apps' ? (
          <ApplicationProbe mode={mode} />
        ) : tab === 'probe' ? (
          <>
            {diagnosis && !appProbe && (
              <Alert severity={diagnosis.active === false ? 'warning' : 'info'}>
                {diagnosis.label} ·{' '}
                {diagnosis.active === false
                  ? '当前模式未启用应用与网站分流。'
                  : diagnosis.exit === 'DIRECT'
                    ? '观测到的连接走直连，可选择代理线路比较。'
                    : diagnosis.exit === 'REJECT' ||
                        diagnosis.exit === 'REJECT-DROP'
                      ? '观测到的连接被规则拒绝。'
                      : currentExit
                        ? '进入诊断时观测到的出口为 ' + currentExit + '。'
                        : diagnosis.exit
                          ? '已观测到出口 ' +
                            diagnosis.exit +
                            '，该线路暂不支持单独检测。'
                          : '尚未观测到代理出口，可选择线路比较。'}
                {diagnosis.active &&
                  diagnosis.row?.selector?.kind === 'website' && (
                    <div>
                      选用线路后，所有应用访问 {diagnosis.row.selector.value}{' '}
                      及其子域名时都会使用该线路。
                    </div>
                  )}
                {diagnosis.overridingWebsite && (
                  <div>
                    此连接由 {diagnosis.overridingWebsite} 的网站规则决定。
                    <Button
                      component={Link}
                      size="small"
                      to={{
                        pathname: navigationItems.websites.path,
                        search: new URLSearchParams({
                          site: diagnosis.overridingWebsite,
                        }).toString(),
                      }}
                    >
                      查看网站规则
                    </Button>
                  </div>
                )}
              </Alert>
            )}
            <Stack className="insight-panel insight-config" spacing={1.25}>
              {appProbe && (
                <>
                  <header className="insight-toolbar app-probe-title">
                    <h2>{diagnosis.label}</h2>
                    <Button
                      size="small"
                      component={Link}
                      to={nodeTestingPath + '?tab=apps'}
                      state={{
                        application: appProbe.key,
                        closed: appProbe.closed,
                      }}
                      disabled={running}
                    >
                      返回应用连接
                    </Button>
                  </header>
                  <p className="app-probe-note">
                    {appProbe.closed && '已结束 · '}
                    {diagnosis.exit === 'DIRECT'
                      ? '该连接直连。'
                      : diagnosis.exit
                        ? '观测出口为 ' + diagnosis.exit + '。'
                        : '未识别出口。'}
                    从 HTTPS 根路径开始检测，可能跟随跳转，另测基础延迟。
                    不带应用登录信息，不改分流。
                  </p>
                </>
              )}
              <div className="insight-toolbar" hidden={!!appProbe}>
                <Stack direction="row" sx={{ alignItems: 'center', gap: 1.25 }}>
                  {diagnosis ? <h2>检测目标</h2> : mode}
                  <Select
                    size="small"
                    inputProps={{ 'aria-label': '检测目标分类' }}
                    value={activeCategory}
                    onChange={(event) => setCategory(event.target.value)}
                    sx={{
                      fontSize: 13,
                      height: 31,
                      minWidth: 104,
                      borderRadius: '9px',
                    }}
                  >
                    {categories.map(({ id, label }) => (
                      <MenuItem key={id} value={id}>
                        {label}
                      </MenuItem>
                    ))}
                    {targets.length > 0 && (
                      <MenuItem value="selected">已选目标</MenuItem>
                    )}
                  </Select>
                </Stack>
                <Stack
                  direction="row"
                  sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}
                >
                  {activeCategory === 'all' ? (
                    <FormControlLabel
                      label="全选"
                      sx={{
                        m: 0,
                        '& .MuiFormControlLabel-label': {
                          fontSize: '0.8125rem',
                        },
                      }}
                      control={
                        <Checkbox
                          size="small"
                          checked={allSelected}
                          indeterminate={partiallySelected}
                          disabled={running || catalogTargets.length === 0}
                          onChange={(_, checked) =>
                            setTargets(
                              checked
                                ? [
                                    ...catalogTargets,
                                    ...targets.filter(
                                      (target) =>
                                        !catalogLabels.has(
                                          probeTargetKey(target),
                                        ),
                                    ),
                                  ]
                                : [],
                            )
                          }
                          slotProps={{
                            input: {
                              'aria-checked': partiallySelected
                                ? 'mixed'
                                : undefined,
                            },
                          }}
                        />
                      }
                    />
                  ) : activeCategory === 'selected' ? (
                    <Button
                      size="small"
                      disabled={running || !targets.length}
                      onClick={() => {
                        setTargets([])
                        setCategory('all')
                      }}
                    >
                      清空已选
                    </Button>
                  ) : (
                    <Button
                      size="small"
                      disabled={running || !visibleChoices.length}
                      onClick={() =>
                        setTargets(visibleChoices.map(({ target }) => target))
                      }
                    >
                      只选本类
                    </Button>
                  )}
                  <Button
                    size="small"
                    variant={
                      activeCategory === 'selected' ? 'outlined' : 'text'
                    }
                    aria-pressed={activeCategory === 'selected'}
                    disabled={!targets.length}
                    onClick={() =>
                      setCategory(
                        activeCategory === 'selected' ? 'all' : 'selected',
                      )
                    }
                  >
                    {activeCategory === 'selected'
                      ? '展开全部'
                      : `已选 ${targets.length}`}
                  </Button>
                  <Button
                    size="small"
                    aria-expanded={addingWebsite}
                    disabled={running}
                    onClick={() => setAddingWebsite(!addingWebsite)}
                  >
                    添加网址
                  </Button>
                  <Button
                    size="small"
                    startIcon={<TuneRounded fontSize="small" />}
                    disabled={running}
                    onClick={() => setManageCatalog(true)}
                  >
                    管理
                  </Button>
                </Stack>
              </div>
              {addingWebsite && (
                <Stack
                  component="form"
                  direction="row"
                  onSubmit={(event) => {
                    event.preventDefault()
                    addWebsite()
                  }}
                  sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 1 }}
                >
                  <TextField
                    autoFocus
                    size="small"
                    label="域名或 HTTPS 网址"
                    slotProps={{ inputLabel: { shrink: true } }}
                    value={website}
                    disabled={running}
                    onChange={(event) => setWebsite(event.target.value)}
                    sx={{
                      flex: '1 1 180px',
                      maxWidth: 280,
                      minWidth: 0,
                      '& .MuiOutlinedInput-input:focus-visible': {
                        // The notched fieldset already indicates focus.
                        outline: 'none !important',
                      },
                    }}
                  />
                  <Button type="submit" disabled={!probeUrl || running}>
                    添加
                  </Button>
                </Stack>
              )}
              <div
                className="insight-test-points"
                hidden={!!appProbe}
                role="group"
                aria-label={
                  activeCategory === 'selected' ? '已选测试点' : '分类测试点'
                }
              >
                {choiceSections.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    {activeCategory === 'selected'
                      ? '还没有选择测试点。'
                      : '该分类暂无测试点。'}
                  </Typography>
                )}
                {choiceSections.map(({ id, label, choices }) => (
                  <div
                    key={id}
                    className={label ? 'insight-target-category' : undefined}
                    role={label ? 'group' : undefined}
                    aria-label={label ?? undefined}
                  >
                    {label && (
                      <span className="insight-target-category__label">
                        {label}
                      </span>
                    )}
                    <div className="insight-target-chips">
                      {choices.map(({ name, target }) => {
                        const key = probeTargetKey(target)
                        const checked = selectedTargetKeys.has(key)
                        return (
                          <Chip
                            key={key}
                            className="insight-target-chip"
                            size="small"
                            label={name}
                            title={name}
                            icon={
                              checked ? (
                                <CheckRounded fontSize="small" />
                              ) : undefined
                            }
                            disabled={running}
                            variant="outlined"
                            aria-pressed={checked}
                            onClick={() => toggleTarget(target)}
                          />
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="insight-toolbar">
                <Stack
                  direction="row"
                  sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 1 }}
                >
                  <RegionSelect
                    nodes={nodes}
                    region={scope}
                    onChange={setRegion}
                    disabled={running}
                    currentExit={currentExit}
                    groupScope={groupScope}
                    observed={Boolean(diagnosis)}
                  />
                  <Button
                    variant={running ? 'outlined' : 'contained'}
                    disabled={!running && !canProbe}
                    onClick={runFromToolbar}
                  >
                    {running
                      ? '停止检测'
                      : targets.length && !appProbe
                        ? `检测 ${targets.length} 项`
                        : '开始检测'}
                  </Button>
                  {!running &&
                    targets.length > 0 &&
                    nodes.length > 0 &&
                    scope === 'current' &&
                    (!currentExit ||
                      appProbe ||
                      (!resultTargetsChanged &&
                        results.some(({ allPassed }) => !allPassed))) && (
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={appGroup?.length === 0}
                        sx={{ overflowWrap: 'anywhere' }}
                        onClick={() => {
                          setRegion(appGroup ? 'group' : 'any')
                          void start(targets, 'any', appGroup ?? null)
                        }}
                      >
                        {appGroup && groupScope
                          ? `比较 ${groupScope.name}（${appGroup.length}）`
                          : appProbe
                            ? '检测全部线路'
                            : '查看可用线路'}
                      </Button>
                    )}
                </Stack>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  role="status"
                >
                  {!nodes.length ? (
                    <Button
                      component={Link}
                      to={navigationItems.profiles.path}
                      size="small"
                    >
                      暂无可检测线路，查看订阅
                    </Button>
                  ) : !targets.length ? (
                    '先选择上方的网站，可多选'
                  ) : !running && !scopeRequest ? (
                    '请选择要比较的线路范围'
                  ) : (
                    [
                      status,
                      total === null ? null : `${results.length} / ${total} 条`,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  )}
                </Typography>
              </div>
              {running && (
                <LinearProgress
                  aria-label="检测进度"
                  variant={total ? 'determinate' : 'indeterminate'}
                  value={total ? (results.length / total) * 100 : undefined}
                />
              )}
            </Stack>
            {(running || testedTargets.length > 0) && (
              <section
                className="insight-panel"
                aria-labelledby="insight-results"
              >
                <header className="insight-toolbar insight-padded">
                  <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                    <h2 id="insight-results">检测结果</h2>
                    {resultTargetsChanged && (
                      <Typography variant="caption" color="text.secondary">
                        上次检测
                      </Typography>
                    )}
                  </Stack>
                  {!appProbe && results.length > 0 && (
                    <Stack
                      direction="row"
                      sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}
                    >
                      {testedTargets.length > 1 && (
                        <FormControlLabel
                          control={
                            <Checkbox
                              size="small"
                              checked={onlyPassed}
                              onChange={(_, checked) => setOnlyPassed(checked)}
                            />
                          }
                          label="只看全部通过"
                        />
                      )}
                      {hasIpInfo && (
                        <FormControlLabel
                          control={
                            <Checkbox
                              size="small"
                              checked={onlyResidential}
                              onChange={(_, checked) =>
                                setOnlyResidential(checked)
                              }
                            />
                          }
                          label="只看住宅 / ISP"
                        />
                      )}
                      <Button
                        size="small"
                        disabled={!passed.length}
                        onClick={() =>
                          setSelected(
                            new Set(passed.map(({ nodeName }) => nodeName)),
                          )
                        }
                      >
                        全选通过线路（{passed.length}）
                      </Button>
                      {selected.size > 0 && (
                        <Button
                          size="small"
                          onClick={() => setSelected(new Set())}
                        >
                          清空选择
                        </Button>
                      )}
                      <Button
                        variant="contained"
                        size="small"
                        disabled={!selected.size || saving}
                        onClick={() => {
                          setError('')
                          setOperation('append')
                          setShowSave(true)
                        }}
                      >
                        添加到组合
                        {selected.size > 0 ? `（${selected.size}）` : ''}
                      </Button>
                    </Stack>
                  )}
                </header>
                {appProbe && displayRows.length ? (
                  <ApplicationProbeResults
                    rows={displayRows}
                    currentExit={currentExit}
                  />
                ) : displayRows.length ? (
                  <ProbeResults
                    key={resultRevision}
                    rows={displayRows}
                    targets={testedTargets}
                    targetName={(target) =>
                      testedLabels.get(probeTargetKey(target)) ??
                      targetName(target)
                    }
                    currentExit={currentExit}
                    observedExit={Boolean(diagnosis)}
                    useLabel={
                      diagnosis?.row?.selector?.kind === 'website'
                        ? '用于此网站'
                        : diagnosis
                          ? '用于此应用'
                          : '设为默认'
                    }
                    applicationEnabled={
                      !running && !applyingLine && !resultTargetsChanged
                    }
                    appliedLine={appliedLine}
                    canUseLine={canApplyLine}
                    onUseLine={useLine}
                    selected={selected}
                    onToggle={(name, checked) =>
                      setSelected((current) => {
                        const next = new Set(current)
                        if (checked) next.add(name)
                        else next.delete(name)
                        return next
                      })
                    }
                  />
                ) : (
                  <Typography
                    className="insight-padded"
                    variant="body2"
                    color="text.secondary"
                  >
                    {running
                      ? '等待线路返回结果…'
                      : (onlyPassed || onlyResidential) && results.length
                        ? '暂无符合筛选条件的线路'
                        : '暂无检测结果'}
                  </Typography>
                )}
              </section>
            )}
          </>
        ) : (
          <Stack className="insight-panel insight-padded" spacing={1.5}>
            {status && (
              <Typography variant="body2" role="status">
                {status}
              </Typography>
            )}
            {draft ? (
              <>
                <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1 }}>
                  <TextField
                    size="small"
                    label="组合名称"
                    error={Boolean(draftNameError)}
                    helperText={draftNameError}
                    value={draft.name}
                    onChange={(event) =>
                      setDraft({ ...draft, name: event.target.value })
                    }
                  />
                  <StrategySelect
                    value={draft.strategy}
                    onChange={(strategy) => setDraft({ ...draft, strategy })}
                  />
                  <TextField
                    select
                    size="small"
                    label="测速用途"
                    value={draft.customProbeUrl ? 'website' : draft.probe}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        probe: event.target.value as CustomSmartGroup['probe'],
                        customProbeUrl: null,
                      })
                    }
                    sx={{ minWidth: 130 }}
                  >
                    {Object.entries(probes).map(([value, label]) => (
                      <MenuItem key={value} value={value}>
                        {label}
                      </MenuItem>
                    ))}
                  </TextField>
                  {(draft.probe === 'website' || draft.customProbeUrl) && (
                    <TextField
                      size="small"
                      label="测速 URL"
                      placeholder="https://example.com"
                      error={invalidProbeUrl}
                      helperText={
                        invalidProbeUrl && '需要完整的 HTTP 或 HTTPS 网址'
                      }
                      value={draft.customProbeUrl ?? ''}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          customProbeUrl: event.target.value,
                        })
                      }
                    />
                  )}
                </Stack>
                <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1 }}>
                  <TextField
                    size="small"
                    label="搜索节点"
                    type="search"
                    value={nodeSearch}
                    onChange={(event) => setNodeSearch(event.target.value)}
                  />
                  <RegionSelect
                    nodes={nodes}
                    region={nodeRegion}
                    onChange={setNodeRegion}
                  />
                </Stack>
                <div className="insight-editor-columns">
                  <div>
                    <p>候选线路 · {filteredNodes.length}</p>
                    {!filteredNodes.length && (
                      <Typography variant="body2" color="text.secondary">
                        {nodes.length
                          ? '没有匹配的线路，请更改筛选条件。'
                          : '当前订阅没有可选线路。'}
                      </Typography>
                    )}
                    <VirtualList
                      count={filteredNodes.length}
                      estimateSize={40}
                      style={{
                        height: Math.min(filteredNodes.length * 40, 192),
                      }}
                      getItemKey={(index) => filteredNodes[index].name}
                      renderItem={(index) => {
                        const { name } = filteredNodes[index]
                        const checked = draft.proxies.includes(name)
                        return (
                          <Box
                            component="label"
                            sx={{ display: 'flex', alignItems: 'center' }}
                          >
                            <Checkbox
                              checked={checked}
                              size="small"
                              onChange={() =>
                                updateDraftNodes(
                                  checked
                                    ? draft.proxies.filter(
                                        (node) => node !== name,
                                      )
                                    : [...draft.proxies, name],
                                )
                              }
                            />
                            <Typography noWrap title={name} variant="body2">
                              {name}
                            </Typography>
                          </Box>
                        )
                      }}
                    />
                  </div>
                  <div>
                    <p>
                      已选 {draft.proxies.length} 条 ·{' '}
                      {draft.strategy === 'fallback'
                        ? '按顺序依次尝试'
                        : '自动选择延迟最低的线路'}
                    </p>
                    {!draft.proxies.length && (
                      <Typography variant="body2" color="text.secondary">
                        勾选候选线路即可加入组合。
                      </Typography>
                    )}
                    {draft.proxies.length > 0 && (
                      <VirtualList
                        count={draft.proxies.length}
                        estimateSize={39}
                        style={{
                          height: Math.min(draft.proxies.length * 39, 190),
                        }}
                        getItemKey={(index) => draft.proxies[index]}
                        renderItem={(index) => {
                          const name = draft.proxies[index]
                          return (
                            <Stack
                              direction="row"
                              sx={{ alignItems: 'center', gap: 0.5 }}
                            >
                              <Typography
                                noWrap
                                title={name}
                                variant="body2"
                                sx={{ flex: 1 }}
                              >
                                {index + 1}. {name}
                              </Typography>
                              {draft.strategy === 'fallback' && (
                                <>
                                  <Button
                                    size="small"
                                    disabled={index === 0}
                                    onClick={() => moveNode(index, -1)}
                                    aria-label={`上移 ${name}`}
                                  >
                                    ↑
                                  </Button>
                                  <Button
                                    size="small"
                                    disabled={
                                      index === draft.proxies.length - 1
                                    }
                                    onClick={() => moveNode(index, 1)}
                                    aria-label={`下移 ${name}`}
                                  >
                                    ↓
                                  </Button>
                                </>
                              )}
                              <Button
                                size="small"
                                aria-label={`移除 ${name}`}
                                onClick={() =>
                                  updateDraftNodes(
                                    draft.proxies.filter(
                                      (node) => node !== name,
                                    ),
                                  )
                                }
                              >
                                移除
                              </Button>
                            </Stack>
                          )
                        }}
                      />
                    )}
                  </div>
                </div>
                <Stack
                  direction="row"
                  sx={{ gap: 1, justifyContent: 'flex-end' }}
                >
                  <Button disabled={saving} onClick={() => setDraft(null)}>
                    取消
                  </Button>
                  <Button
                    variant="contained"
                    disabled={
                      saving ||
                      !draft.name.trim() ||
                      Boolean(draftNameError) ||
                      invalidProbeUrl ||
                      !draft.proxies.length ||
                      (draft.probe === 'website' &&
                        !draft.customProbeUrl?.trim())
                    }
                    onClick={() => void persist(draft)}
                  >
                    保存组合
                  </Button>
                </Stack>
              </>
            ) : (
              <>
                <div className="insight-toolbar">
                  <h2>我的组合 · {groups.length}</h2>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() =>
                      editGroup({
                        id: crypto.randomUUID(),
                        name: '',
                        strategy: 'urlTest',
                        probe: 'web',
                        proxies: [],
                      })
                    }
                  >
                    新建组合
                  </Button>
                </div>
                {!groups.length && (
                  <Typography variant="body2" color="text.secondary">
                    把常用线路放进一个组合，自动选最快的线路，或按顺序备用。保存后可在分流中为应用和网站选择这个组合。
                  </Typography>
                )}
                {groups.map((group) => {
                  const available = availableCustomGroupNodes(group, nodes)
                  return (
                    <Stack
                      key={group.id}
                      direction="row"
                      className="insight-group"
                    >
                      <Box sx={{ flex: 1, minWidth: 160 }}>
                        <div className="insight-group-title">
                          <strong>{group.name}</strong>
                          <span>{strategies[group.strategy]}</span>
                          <span>
                            {available === group.proxies.length
                              ? `${available} 条线路`
                              : `订阅中有 ${available} / ${group.proxies.length} 条`}
                          </span>
                        </div>
                        <Typography
                          noWrap
                          variant="body2"
                          color="text.secondary"
                          title={group.proxies.join(' · ')}
                          sx={{ mt: 0.5, fontSize: 12 }}
                        >
                          {group.proxies.join(
                            group.strategy === 'fallback' ? ' → ' : ' · ',
                          )}
                        </Typography>
                      </Box>
                      <Button
                        size="small"
                        disabled={saving}
                        onClick={() => editGroup(group)}
                      >
                        编辑
                      </Button>
                      <Button
                        size="small"
                        disabled={saving}
                        onClick={() =>
                          editGroup({
                            ...group,
                            id: crypto.randomUUID(),
                            name: `${group.name} 副本`,
                          })
                        }
                      >
                        复制
                      </Button>
                      <Button
                        size="small"
                        disabled={running || !available}
                        onClick={() => retest(group)}
                      >
                        检测
                      </Button>
                      <Button
                        size="small"
                        color="error"
                        disabled={saving}
                        onClick={() => setDeleteGroup(group)}
                      >
                        删除
                      </Button>
                    </Stack>
                  )
                })}
              </>
            )}
          </Stack>
        )}
      </Stack>
      <Dialog
        open={showSave && selected.size > 0 && tab === 'probe'}
        fullWidth
        maxWidth="xs"
        onClose={saving ? undefined : () => setShowSave(false)}
      >
        <DialogTitle>添加到组合</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ pt: 0.5 }}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              select
              size="small"
              label="保存到"
              value={selectedGroup?.id ?? ''}
              onChange={(event) => {
                setDestination(event.target.value)
                setOperation('append')
              }}
              sx={{ minWidth: 125 }}
            >
              <MenuItem value="">新建组合</MenuItem>
              {groups.map(({ id, name }) => (
                <MenuItem key={id} value={id}>
                  {name}
                </MenuItem>
              ))}
            </TextField>
            {selectedGroup ? (
              <TextField
                select
                size="small"
                label="更新方式"
                value={operation}
                onChange={(event) => setOperation(event.target.value)}
                sx={{ minWidth: 95 }}
              >
                <MenuItem value="append">追加</MenuItem>
                <MenuItem value="overwrite">覆盖</MenuItem>
              </TextField>
            ) : (
              <>
                <TextField
                  size="small"
                  label="组合名称"
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  sx={{ width: 140 }}
                />
                <StrategySelect value={strategy} onChange={setStrategy} />
              </>
            )}
            <Button
              variant="contained"
              disabled={
                saving || !selected.size || (!selectedGroup && !newName.trim())
              }
              onClick={saveSelected}
            >
              保存
            </Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={saving} onClick={() => setShowSave(false)}>
            取消
          </Button>
        </DialogActions>
      </Dialog>
      {manageCatalog && (
        <ProbeCatalogDialog
          catalog={catalog}
          initialCategory={activeCategory}
          onChange={updateCatalog}
          onClose={() => setManageCatalog(false)}
        />
      )}
      <Dialog
        open={Boolean(deleteGroup)}
        onClose={saving ? undefined : () => setDeleteGroup(null)}
      >
        <DialogTitle>删除「{deleteGroup?.name}」？</DialogTitle>
        <DialogContent>使用这个组合的规则也会被清除。</DialogContent>
        <DialogActions>
          <Button disabled={saving} onClick={() => setDeleteGroup(null)}>
            取消
          </Button>
          <Button
            color="error"
            disabled={saving}
            onClick={() => deleteGroup && void remove(deleteGroup)}
          >
            删除
          </Button>
        </DialogActions>
      </Dialog>
    </main>
  )

  return (
    <BasePage className="insight-page" title={navigation}>
      {content}
    </BasePage>
  )
}
