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
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material'
import { Channel } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'

import { VirtualList } from '@/components/base/virtual-list'
import type {
  CustomGroupStrategy,
  CustomSmartGroup,
  NodeProbeEvent,
  ProbeTarget,
  ProbeTargetResult,
  SmartCandidate,
} from '@/services/bindings'
import { cancelNodeProbe, startNodeProbe } from '@/services/cmds'
import {
  deleteCustomSmartGroup,
  networkRouteError,
  saveCustomSmartGroup,
} from '@/services/network-routes'

import {
  availableCustomGroupNodes,
  matchingCandidates,
  smartRegionLabel,
  smartRegionOptions,
} from './route-options'

const services: Record<string, string> = {
  gemini: 'Gemini',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  youtube: 'YouTube',
  netflix: 'Netflix',
  disney: 'Disney+',
  spotify: 'Spotify',
  tiktok: 'TikTok',
}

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

type NodeResult = Extract<NodeProbeEvent, { type: 'nodeResult' }>
type ProbeSession = { id?: number; stop: boolean; detached: boolean }

function stopProbe(session: ProbeSession) {
  if (session.id !== undefined) void cancelNodeProbe(session.id).catch(() => {})
}

function targetName(target: ProbeTarget) {
  return target.kind === 'builtin' ? services[target.value] : target.value
}

function resultLabel(result: ProbeTargetResult) {
  const unsupported =
    result.detail?.startsWith('No') ||
    result.detail === 'Unsupported Country/Region'
  const verdict = result.passed
    ? '通过'
    : unsupported
      ? '不支持'
      : result.target.kind === 'builtin' && result.detail !== 'timeout'
        ? '无法确认'
        : '失败'
  const detail =
    result.region ??
    result.httpStatus ??
    (result.detail === 'timeout' ? '超时' : null)
  return `${targetName(result.target)} · ${verdict}${detail ? ` · ${detail}` : ''}`
}

function RegionSelect({
  nodes,
  region,
  onChange,
  disabled,
}: {
  nodes: SmartCandidate[]
  region: string
  onChange: (region: string) => void
  disabled?: boolean
}) {
  const regions = smartRegionOptions(nodes, { probe: 'web', region })
  return (
    <TextField
      select
      size="small"
      label="地区范围"
      value={region}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      sx={{ minWidth: 150 }}
    >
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
  groups,
  nodes,
  initialTab = 'probe',
  onClose,
}: {
  groups: CustomSmartGroup[]
  nodes: SmartCandidate[]
  initialTab?: 'probe' | 'manage'
  onClose: () => void
}) {
  const [tab, setTab] = useState(initialTab)
  const [targets, setTargets] = useState<ProbeTarget[]>([
    { kind: 'builtin', value: 'gemini' },
  ])
  const [urlInput, setUrlInput] = useState('')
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

  const passed = results.filter(({ allPassed }) => allPassed)
  const selectedGroup = groups.find(({ id }) => id === destination)
  const filteredNodes = matchingCandidates(nodes, {
    probe: 'web',
    region: nodeRegion,
  }).filter(({ name }) =>
    name.toLowerCase().includes(nodeSearch.trim().toLowerCase()),
  )

  function addUrl() {
    const value = urlInput.trim()
    if (!value) return
    try {
      const url = new URL(value.includes('://') ? value : `https://${value}`)
      if (url.protocol !== 'https:' || url.username || url.password)
        throw new Error()
      url.hash = ''
      if (
        !targets.some(
          (target) => target.kind === 'url' && target.value === url.href,
        )
      ) {
        setTargets([...targets, { kind: 'url', value: url.href }])
      }
      setUrlInput('')
      setError('')
    } catch {
      setError('请输入有效的 HTTPS 网址')
    }
  }

  async function start(
    targetList: ProbeTarget[],
    scope: string,
    nodeNames: string[] | null = null,
  ) {
    if (sessionRef.current || !targetList.length) return
    setResults([])
    setSelected(new Set())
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
    setTab('probe')
    setTargets([target])
    setRegion('any')
    setDestination(group.id)
    void start([target], 'any', group.proxies)
  }

  async function persist(group: CustomSmartGroup) {
    setSaving(true)
    setError('')
    setStatus('')
    try {
      await saveCustomSmartGroup(group)
      setDraft(null)
      setNewName('')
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
      const testedTargets =
        results[0]?.results.map(({ target }) => target) ?? []
      const probe = testedTargets.find(
        ({ kind, value }) =>
          kind === 'builtin' && ['gemini', 'chatgpt', 'claude'].includes(value),
      )?.value as 'gemini' | 'chatgpt' | 'claude' | undefined
      const customProbeUrl = testedTargets.find(
        ({ kind }) => kind === 'url',
      )?.value
      void persist({
        id: crypto.randomUUID(),
        name: newName,
        strategy,
        probe: probe ?? (customProbeUrl ? 'website' : 'web'),
        customProbeUrl,
        proxies,
      })
    }
  }

  return (
    <Dialog
      open
      fullWidth
      maxWidth="md"
      onClose={saving ? undefined : onClose}
      aria-labelledby="custom-group-title"
    >
      <DialogTitle id="custom-group-title">组合与测速</DialogTitle>
      <Tabs
        value={tab}
        onChange={(_, next: typeof tab) => {
          setTab(next)
          setError('')
        }}
        aria-label="组合与测速"
      >
        <Tab value="probe" label="线路测速 & 筛选入组" />
        <Tab value="manage" label="管理我的组合" />
      </Tabs>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          {error && <Alert severity="error">{error}</Alert>}
          {status && (
            <Typography color="text.secondary" role="status">
              {status}
            </Typography>
          )}
          {tab === 'probe' ? (
            <>
              <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>
                {Object.entries(services).map(([value, label]) => {
                  const checked = targets.some(
                    (target) =>
                      target.kind === 'builtin' && target.value === value,
                  )
                  return (
                    <Chip
                      key={value}
                      label={label}
                      disabled={running}
                      color={checked ? 'primary' : 'default'}
                      variant={checked ? 'filled' : 'outlined'}
                      aria-pressed={checked}
                      onClick={() =>
                        setTargets(
                          checked
                            ? targets.filter(
                                (target) =>
                                  target.kind !== 'builtin' ||
                                  target.value !== value,
                              )
                            : [...targets, { kind: 'builtin', value }],
                        )
                      }
                    />
                  )
                })}
                {targets
                  .filter(({ kind }) => kind === 'url')
                  .map((target) => (
                    <Chip
                      key={target.value}
                      label={target.value}
                      disabled={running}
                      sx={{ maxWidth: '100%' }}
                      onDelete={() =>
                        setTargets(targets.filter((item) => item !== target))
                      }
                    />
                  ))}
              </Stack>
              <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1 }}>
                <TextField
                  size="small"
                  label="自定义 HTTPS 网址"
                  value={urlInput}
                  disabled={running}
                  onChange={(event) => setUrlInput(event.target.value)}
                  sx={{ flex: 1, minWidth: 180 }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      addUrl()
                    }
                  }}
                />
                <Button disabled={running || !urlInput.trim()} onClick={addUrl}>
                  添加网址
                </Button>
              </Stack>
              <Stack
                direction="row"
                sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 1 }}
              >
                <RegionSelect
                  nodes={nodes}
                  region={region}
                  onChange={setRegion}
                  disabled={running}
                />
                {running ? (
                  <Button
                    variant="outlined"
                    onClick={() => {
                      const session = sessionRef.current
                      if (session) {
                        session.stop = true
                        stopProbe(session)
                      }
                    }}
                  >
                    停止测试
                  </Button>
                ) : (
                  <Button
                    variant="contained"
                    disabled={!targets.length}
                    onClick={() => void start(targets, region)}
                  >
                    开始测试
                  </Button>
                )}
                {total !== null && (
                  <Typography role="status">
                    {results.length} / {total}
                  </Typography>
                )}
              </Stack>
              {running && (
                <LinearProgress
                  aria-label="测速进度"
                  variant={total ? 'determinate' : 'indeterminate'}
                  value={total ? (results.length / total) * 100 : undefined}
                />
              )}
              {results.length > 0 && (
                <VirtualList
                  count={results.length}
                  estimateSize={60}
                  getItemKey={(index) => results[index].nodeName}
                  style={{ height: Math.min(results.length * 68, 320) }}
                  renderItem={(index) => {
                    const result = results[index]
                    return (
                      <Box
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          borderBottom: '1px solid',
                          borderColor: 'divider',
                          py: 0.5,
                        }}
                      >
                        <Checkbox
                          checked={selected.has(result.nodeName)}
                          size="small"
                          slotProps={{
                            input: { 'aria-label': result.nodeName },
                          }}
                          onChange={(_, checked) =>
                            setSelected((current) => {
                              const next = new Set(current)
                              if (checked) next.add(result.nodeName)
                              else next.delete(result.nodeName)
                              return next
                            })
                          }
                        />
                        <Stack spacing={0.4} sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2">
                            {result.nodeName}
                            {result.region
                              ? ` · ${result.region.toUpperCase()}`
                              : ''}
                            {result.avgLatencyMs !== null
                              ? ` · ${result.avgLatencyMs} ms`
                              : ''}
                          </Typography>
                          <Stack
                            direction="row"
                            sx={{ flexWrap: 'wrap', gap: 0.5 }}
                          >
                            {result.results.map((item) => (
                              <Chip
                                key={`${item.target.kind}:${item.target.value}`}
                                size="small"
                                variant="outlined"
                                color={item.passed ? 'success' : 'error'}
                                label={resultLabel(item)}
                                sx={{ maxWidth: '100%' }}
                              />
                            ))}
                          </Stack>
                        </Stack>
                      </Box>
                    )
                  }}
                />
              )}
            </>
          ) : draft ? (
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
                      setDraft({ ...draft, customProbeUrl: event.target.value })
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
                    (draft.probe === 'website' && !draft.customProbeUrl?.trim())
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
                        {group.strategy === 'urlTest' ? '⚡' : '↕'} {group.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {strategies[group.strategy]} · {group.proxies.length} 条
                        ·{' '}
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
      </DialogContent>
      <DialogActions
        sx={{ flexWrap: 'wrap', justifyContent: 'space-between', gap: 0.75 }}
      >
        {tab === 'probe' && (
          <Stack
            direction="row"
            sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}
          >
            <Button
              size="small"
              disabled={!passed.length}
              onClick={() =>
                setSelected(new Set(passed.map(({ nodeName }) => nodeName)))
              }
            >
              全选全部通过（{passed.length}）
            </Button>
            <Button
              size="small"
              disabled={!selected.size}
              onClick={() => setSelected(new Set())}
            >
              清空选择
            </Button>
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
              保存（{selected.size}）
            </Button>
          </Stack>
        )}
        <Button disabled={saving} onClick={onClose}>
          关闭
        </Button>
      </DialogActions>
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
    </Dialog>
  )
}
