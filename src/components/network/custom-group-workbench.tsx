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
  Divider,
  LinearProgress,
  MenuItem,
  Stack,
  FormControlLabel,
  TextField,
  Typography,
} from '@mui/material'
import { Channel } from '@tauri-apps/api/core'
import { useLocalStorage } from 'foxact/use-local-storage'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import { BasePage } from '@/components/base/base-page'
import { VirtualList } from '@/components/base/virtual-list'
import { useVerge } from '@/hooks/use-verge'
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
  saveCustomSmartGroup,
} from '@/services/network-routes'

import { ProbeCatalogDialog } from './probe-catalog-dialog'
import { type NodeResult, ProbeResults } from './probe-results'
import {
  choicesInCategory,
  createProbeCatalog,
  presetServices,
  type ProbeCatalog,
  probeTargetKey,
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
}: {
  nodes: SmartCandidate[]
  region: string
  onChange: (region: string) => void
  disabled?: boolean
  currentExit?: string
  groupScope?: CustomSmartGroup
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
      {currentExit && <MenuItem value="current">当前出口（1）</MenuItem>}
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
}: {
  navigation: ReactNode
  groups: CustomSmartGroup[]
  nodes: SmartCandidate[]
  tab: 'probe' | 'manage'
  onTabChange: (tab: 'probe' | 'manage') => void
  currentExit?: string
}) {
  const { verge } = useVerge()
  const [savedCatalog, setCatalog] = useLocalStorage<ProbeCatalog>(
    'insight-probe-catalog',
  )
  const catalog = useMemo(
    () => savedCatalog ?? createProbeCatalog(verge?.test_list ?? []),
    [savedCatalog, verge?.test_list],
  )
  const [targetSelection, setTargetSelection] = useState<ProbeTarget[] | null>(
    null,
  )
  const [testedTargets, setTestedTargets] = useState<ProbeTarget[]>([])
  const [testedLabels, setTestedLabels] = useState<Map<string, string>>(
    () => new Map(),
  )
  const [category, setCategory] = useState('all')
  const [manageCatalog, setManageCatalog] = useState(false)
  const [groupScopeId, setGroupScopeId] = useState<string>()
  const [onlyPassed, setOnlyPassed] = useState(false)
  const [showSave, setShowSave] = useState(false)
  const [resultRevision, setResultRevision] = useState(0)
  const [region, setRegion] = useState('any')
  const [results, setResults] = useState<NodeResult[]>([])
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [total, setTotal] = useState<number | null>(null)
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [newName, setNewName] = useState('')
  const [strategy, setStrategy] = useState<CustomGroupStrategy>('urlTest')
  const [destination, setDestination] = useState('')
  const [operation, setOperation] = useState('append')
  const [draft, setDraft] = useState<CustomSmartGroup | null>(null)
  const [deleteGroup, setDeleteGroup] = useState<CustomSmartGroup | null>(null)
  const [nodeSearch, setNodeSearch] = useState('')
  const [nodeRegion, setNodeRegion] = useState('any')
  const sessionRef = useRef<ProbeSession | null>(null)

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
    { id: 'all', label: '全部' },
    ...catalog.categories,
    ...(choicesInCategory(catalog, 'unassigned').length
      ? [{ id: 'unassigned', label: '未分类' }]
      : []),
  ]
  const activeCategory =
    category === 'selected' || categories.some(({ id }) => id === category)
      ? category
      : 'all'
  const catalogTargets = catalog.choices.map(({ target }) => target)
  const targets = targetSelection ?? catalogTargets
  const groupScope = groups.find(({ id }) => id === groupScopeId)
  const scope =
    (region === 'current' && !currentExit) ||
    (region === 'group' && !groupScope)
      ? 'any'
      : region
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
  const passed = results.filter(({ allPassed }) => allPassed)
  const rows = onlyPassed ? passed : results
  const displayRows = running
    ? rows
    : [...rows].sort(
        (first, second) =>
          Number(second.allPassed) - Number(first.allPassed) ||
          (first.baselineLatencyMs ?? Infinity) -
            (second.baselineLatencyMs ?? Infinity),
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
    setTargetSelection((current) => {
      const previous = current ?? targets
      return previous.some((item) => probeTargetKey(item) === key)
        ? previous.filter((item) => probeTargetKey(item) !== key)
        : [...previous, target]
    })
  }

  function updateCatalog(
    next: ProbeCatalog,
    previous?: ProbeTarget,
    replacement?: ProbeTarget,
  ) {
    setCatalog(next)
    if (!previous) return
    const key = probeTargetKey(previous)
    setTargetSelection(
      (current) =>
        current && [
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
        ],
    )
  }

  function runFromToolbar() {
    const session = sessionRef.current
    if (session) {
      session.stop = true
      stopProbe(session)
    } else if (scope === 'current' && currentExit) {
      void start(targets, 'any', [currentExit])
    } else if (scope === 'group' && groupScope) {
      void start(targets, 'any', groupScope.proxies)
    } else {
      void start(targets, scope)
    }
  }

  async function start(
    targetList: ProbeTarget[],
    scope: string,
    nodeNames: string[] | null = null,
  ) {
    if (sessionRef.current || !targetList.length) return
    setResults([])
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
          setError(`测速失败：${event.message}`)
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
        setError(`测速失败：${networkRouteError(reason)}`)
        setRunning(false)
      }
    }
  }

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
    setTargetSelection(saved)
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

  const actions = (
    <Stack
      className="insight-header-actions"
      direction="row"
      sx={{ flexWrap: 'wrap', gap: 1 }}
    >
      {tab === 'probe' && (
        <Button
          variant="outlined"
          size="small"
          startIcon={<TuneRounded fontSize="small" />}
          disabled={running}
          onClick={() => setManageCatalog(true)}
        >
          管理测试点
        </Button>
      )}
      <Button
        variant="outlined"
        size="small"
        onClick={() => {
          onTabChange(tab === 'probe' ? 'manage' : 'probe')
          setError('')
        }}
      >
        {tab === 'probe' ? '我的组合' : '返回检测'}
      </Button>
    </Stack>
  )

  const content = (
    <main
      className="dashboard"
      aria-label={tab === 'probe' ? '线路检测' : '我的组合'}
    >
      {tab === 'manage' && (
        <h1 className="insight-collection-title">我的组合</h1>
      )}
      <Stack spacing={1.5}>
        {error && <Alert severity="error">{error}</Alert>}
        {tab === 'probe' ? (
          <>
            <Stack className="insight-panel insight-config" spacing={1.25}>
              <div className="insight-toolbar">
                <Stack
                  direction="row"
                  sx={{ flexWrap: 'wrap', gap: 0.5 }}
                  role="group"
                  aria-label="检测目标分类"
                >
                  {categories.map(({ id, label }) => (
                    <Button
                      key={id}
                      size="small"
                      color={id === activeCategory ? 'primary' : 'inherit'}
                      variant={id === activeCategory ? 'outlined' : 'text'}
                      aria-pressed={id === activeCategory}
                      onClick={() => setCategory(id)}
                    >
                      {label}
                    </Button>
                  ))}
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
                            setTargetSelection(checked ? null : [])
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
                      onClick={() => setTargetSelection([])}
                    >
                      清空已选
                    </Button>
                  ) : (
                    <Button
                      size="small"
                      disabled={running || !visibleChoices.length}
                      onClick={() =>
                        setTargetSelection(
                          visibleChoices.map(({ target }) => target),
                        )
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
                    onClick={() => setCategory('selected')}
                  >
                    已选（{targets.length}）
                  </Button>
                </Stack>
              </div>
              <div
                className="insight-test-points"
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
              <Divider />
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
                  />
                  <Button
                    variant={running ? 'outlined' : 'contained'}
                    disabled={!running && (!targets.length || !nodes.length)}
                    onClick={runFromToolbar}
                  >
                    {running ? '停止检测' : '开始检测'}
                  </Button>
                </Stack>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  role="status"
                >
                  {[
                    status,
                    total === null ? null : `${results.length} / ${total}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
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
                <FormControlLabel
                  control={
                    <Checkbox
                      size="small"
                      checked={onlyPassed}
                      disabled={!results.length}
                      onChange={(_, checked) => setOnlyPassed(checked)}
                    />
                  }
                  label={`只看全部通过（${passed.length}）`}
                />
              </header>
              {displayRows.length ? (
                <ProbeResults
                  key={resultRevision}
                  rows={displayRows}
                  targets={testedTargets}
                  targetName={(target) =>
                    testedLabels.get(probeTargetKey(target)) ??
                    targetName(target)
                  }
                  currentExit={currentExit}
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
                    : onlyPassed && results.length
                      ? '暂无全部通过的线路'
                      : '暂无检测结果'}
                </Typography>
              )}
              {results.length > 0 && (
                <div className="insight-toolbar insight-padded">
                  <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.5 }}>
                    <Button
                      size="small"
                      disabled={!passed.length}
                      onClick={() =>
                        setSelected(
                          new Set(
                            displayRows
                              .filter(({ allPassed }) => allPassed)
                              .map(({ nodeName }) => nodeName),
                          ),
                        )
                      }
                    >
                      全选通过线路（{passed.length}）
                    </Button>
                    {selected.size > 0 && (
                      <Button
                        size="small"
                        onClick={() => {
                          setSelected(new Set())
                          setShowSave(false)
                        }}
                      >
                        清空选择
                      </Button>
                    )}
                  </Stack>
                  <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                    {selected.size > 0 && (
                      <Typography variant="body2" color="text.secondary">
                        已选 {selected.size} 条
                      </Typography>
                    )}
                    <Button
                      variant="contained"
                      size="small"
                      disabled={!selected.size || saving}
                      onClick={() => {
                        setError('')
                        setShowSave(true)
                      }}
                    >
                      保存为组合
                    </Button>
                  </Stack>
                </div>
              )}
            </section>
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
                <VirtualList
                  count={filteredNodes.length}
                  estimateSize={40}
                  style={{ height: Math.min(filteredNodes.length * 40, 200) }}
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
                                ? draft.proxies.filter((node) => node !== name)
                                : [...draft.proxies, name],
                            )
                          }
                        />
                        <Typography variant="body2">{name}</Typography>
                      </Box>
                    )
                  }}
                />
                <Divider />
                <Typography variant="body2">
                  已选 {draft.proxies.length} 条
                </Typography>
                {draft.proxies.length > 0 && (
                  <VirtualList
                    count={draft.proxies.length}
                    estimateSize={39}
                    style={{ height: Math.min(draft.proxies.length * 39, 190) }}
                    getItemKey={(index) => draft.proxies[index]}
                    renderItem={(index) => {
                      const name = draft.proxies[index]
                      return (
                        <Stack
                          direction="row"
                          sx={{ alignItems: 'center', gap: 0.5 }}
                        >
                          <Typography variant="body2" sx={{ flex: 1 }}>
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
                                disabled={index === draft.proxies.length - 1}
                                onClick={() => moveNode(index, 1)}
                                aria-label={`下移 ${name}`}
                              >
                                ↓
                              </Button>
                            </>
                          )}
                          <Button
                            size="small"
                            onClick={() =>
                              updateDraftNodes(
                                draft.proxies.filter((node) => node !== name),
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
                <Stack direction="row" sx={{ gap: 1 }}>
                  <Button disabled={saving} onClick={() => setDraft(null)}>
                    返回
                  </Button>
                  <Button
                    variant="contained"
                    disabled={
                      saving ||
                      !draft.name.trim() ||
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
                <Box>
                  <Button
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
                </Box>
                {!groups.length && (
                  <Typography color="text.secondary">暂无组合</Typography>
                )}
                {groups.map((group) => {
                  const available = availableCustomGroupNodes(group, nodes)
                  return (
                    <Stack
                      key={group.id}
                      direction="row"
                      sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}
                    >
                      <Box sx={{ flex: 1, minWidth: 160 }}>
                        <Typography>
                          {group.strategy === 'urlTest' ? '⚡' : '↕'}{' '}
                          {group.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {strategies[group.strategy]} · {group.proxies.length}{' '}
                          条 ·{' '}
                          {available
                            ? `可用 ${available} 条`
                            : '当前订阅无可用节点'}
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
                        重测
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
        <DialogTitle>保存为组合</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ pt: 0.5 }}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              select
              size="small"
              label="保存到"
              value={selectedGroup?.id ?? ''}
              onChange={(event) => setDestination(event.target.value)}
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
    <BasePage className="insight-page" title={navigation} header={actions}>
      {content}
    </BasePage>
  )
}
