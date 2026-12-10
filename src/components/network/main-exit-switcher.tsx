import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded'
import CheckRounded from '@mui/icons-material/CheckRounded'
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import TuneRounded from '@mui/icons-material/TuneRounded'
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'

import { useAutopilotNode } from '@/hooks/use-autopilot-node'
import { useGroupDelays } from '@/hooks/use-group-delays'
import { useProfiles } from '@/hooks/use-profiles'
import { useProxySelection } from '@/hooks/use-proxy-selection'
import { useVerge } from '@/hooks/use-verge'
import {
  useAppRefreshers,
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import type { SmartRoute } from '@/services/bindings'
import delayManager from '@/services/delay'
import {
  networkRouteError,
  networkRoutesQuery,
  saveNetworkRule,
} from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
import { useQuery } from '@/services/query-client'
import type {
  InteractableProxyMember,
  ProxyGroupView,
  ProxyMemberRef,
  ProxyViewV1,
} from '@/types/proxy-view'
import { classifyDelay, DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'

import {
  isCustomSmartGroupName,
  isSmartGroupName,
  localizeSmartGroupName,
  matchingCandidates,
} from './route-options'
import { SmartRouteFields } from './smart-route-fields'

interface MainExitSmartOption {
  rawName: string
  displayName: string
  candidateCount: number
  currentNode: string | null
  active: boolean
}

export interface MainExitViewState {
  activeGroup: ProxyGroupView | undefined
  isGlobalMode: boolean
  isDirectMode: boolean
  isSmartActive: boolean
  activeSmartName: string | null
  resolvedExitNode: string | null
  headlineLabel: string | null
  smartOptions: MainExitSmartOption[]
  manualMembers: InteractableProxyMember[]
  activeExit: { groupName: string; member: InteractableProxyMember } | null
}

export interface MainExitSwitcherProps {
  variant: 'popover' | 'tray'
  onClose?: () => void
  onOpenAllProxies?: () => void
  onManageCustomGroups?: () => void
}

function findGroupSafe(
  view: ProxyViewV1,
  name: string,
): ProxyGroupView | undefined {
  if (view.global?.name === name) return view.global
  return view.groups.find((group) => group.name === name)
}

function safeResolveMember(
  view: ProxyViewV1,
  ref: ProxyMemberRef,
): InteractableProxyMember | null {
  if (ref.kind === 'unresolved') return null
  if (ref.kind === 'group') {
    const group = findGroupSafe(view, ref.name)
    return group ? { kind: 'group', ref, group } : null
  }
  const node = view.records[ref.recordId]
  return node ? { kind: 'node', ref, node } : null
}

function resolveActiveGroup(
  proxyView: ProxyViewV1 | undefined,
  isGlobalMode: boolean,
  isDirectMode: boolean,
): ProxyGroupView | undefined {
  if (!proxyView || isDirectMode) return undefined
  if (isGlobalMode) return proxyView.global ?? undefined
  return (
    proxyView.groups.find(
      (item) =>
        !item.hidden &&
        item.name !== 'GLOBAL' &&
        item.type === 'Selector' &&
        (item.members.length > 0 || Boolean(item.now)),
    ) ??
    proxyView.groups.find(
      (item) =>
        !item.hidden &&
        item.name !== 'GLOBAL' &&
        item.type === 'URLTest' &&
        (item.members.length > 0 || Boolean(item.now)),
    )
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function resolveMainExitView(
  proxyView: ProxyViewV1 | undefined,
  clashMode: string | undefined,
): MainExitViewState {
  const normalizedMode = clashMode?.toLowerCase() ?? 'rule'
  const isGlobalMode = normalizedMode === 'global'
  const isDirectMode = normalizedMode === 'direct'

  if (isDirectMode) {
    return {
      activeGroup: undefined,
      isGlobalMode: false,
      isDirectMode: true,
      isSmartActive: false,
      activeSmartName: null,
      resolvedExitNode: null,
      headlineLabel: '直连模式',
      smartOptions: [],
      manualMembers: [],
      activeExit: null,
    }
  }

  const activeGroup = resolveActiveGroup(proxyView, isGlobalMode, false)
  if (!proxyView || !activeGroup) {
    return {
      activeGroup: undefined,
      isGlobalMode,
      isDirectMode: false,
      isSmartActive: false,
      activeSmartName: null,
      resolvedExitNode: null,
      headlineLabel: null,
      smartOptions: [],
      manualMembers: [],
      activeExit: null,
    }
  }

  const smartOptions: MainExitSmartOption[] = []
  const manualMembers: InteractableProxyMember[] = []

  for (const ref of activeGroup.members) {
    if (ref.kind === 'group' && isSmartGroupName(ref.name)) {
      if (!isGlobalMode) {
        const childGroup = proxyView.groups.find(
          (group) => group.name === ref.name,
        )
        const route = parseSmartGroupRoute(ref.name)
        const isLegacyRegion =
          childGroup?.hidden && route && route.region !== 'any'
        if (isLegacyRegion && activeGroup.now !== ref.name) continue
        smartOptions.push({
          rawName: ref.name,
          displayName: localizeSmartGroupName(ref.name) ?? '智能选线',
          candidateCount: childGroup?.members.length ?? 0,
          currentNode: childGroup?.now || null,
          active: activeGroup.now === ref.name,
        })
      }
      continue
    }

    const resolved = safeResolveMember(proxyView, ref)
    if (resolved) manualMembers.push(resolved)
  }

  const nowName = activeGroup.now || null
  const displayNowName =
    nowName && isSmartGroupName(nowName)
      ? (localizeSmartGroupName(nowName) ?? '智能选线')
      : nowName
  const smartChildGroup =
    !isGlobalMode && nowName && isSmartGroupName(nowName)
      ? proxyView.groups.find((group) => group.name === nowName)
      : undefined
  const isSmartActive =
    !isGlobalMode && Boolean(nowName && isSmartGroupName(nowName))
  const activeSmartName =
    isSmartActive && nowName
      ? (localizeSmartGroupName(nowName) ?? '智能选线')
      : null
  const resolvedExitNode = isSmartActive
    ? smartChildGroup?.now || null
    : displayNowName

  const headlineLabel =
    isSmartActive && activeSmartName
      ? resolvedExitNode
        ? `${activeSmartName} · ${resolvedExitNode}`
        : activeSmartName
      : displayNowName
        ? `${activeGroup.name} · ${displayNowName}`
        : null

  const exitGroup = isSmartActive ? smartChildGroup : activeGroup
  let activeExit: MainExitViewState['activeExit'] = null
  if (exitGroup?.now) {
    const ref = exitGroup.members.find(
      (member) => member.name === exitGroup.now,
    )
    const resolved = ref ? safeResolveMember(proxyView, ref) : null
    if (resolved) {
      activeExit = { groupName: exitGroup.name, member: resolved }
    }
  }

  return {
    activeGroup,
    isGlobalMode,
    isDirectMode: false,
    isSmartActive,
    activeSmartName,
    resolvedExitNode,
    headlineLabel,
    smartOptions,
    manualMembers,
    activeExit,
  }
}

const SMART_PROBE_BY_SERVICE: Record<string, SmartRoute['probe']> = {
  Web: 'web',
  ChatGPT: 'chatgpt',
  Claude: 'claude',
  Gemini: 'gemini',
  Website: 'website',
}

function parseSmartGroupRoute(name: string | null): SmartRoute | null {
  if (!name?.startsWith('Smart · ')) return null
  const parts = name.slice('Smart · '.length).split(' · ')
  if (parts.length !== 2) return null
  const [service, regionText] = parts
  const probe = SMART_PROBE_BY_SERVICE[service]
  if (!probe) return null
  if (regionText === 'All')
    return { probe, region: 'any', allowFallback: false }
  if (regionText === 'Exclude HK') {
    return { probe, region: 'noHk', allowFallback: false }
  }
  const match = /^([A-Za-z]{2}) only$/.exec(regionText)
  if (!match) return null
  return { probe, region: match[1].toLowerCase(), allowFallback: false }
}

function formatCachedDelay(
  delay: number,
  timeout: number,
): { label: string; color: string } | null {
  const kind = classifyDelay(delay, timeout)
  if (kind === 'measured') {
    return {
      label: `${delay} ms`,
      color: delayManager.formatDelayColor(delay, timeout) || 'success.main',
    }
  }
  if (kind === 'timeout') return { label: '超时', color: 'error.main' }
  if (kind === 'error') return { label: '失败', color: 'error.main' }
  return null
}

function memberSecondaryLabel(member: InteractableProxyMember): string | null {
  if (member.kind !== 'group' || !member.group.now) return null
  if (isSmartGroupName(member.group.now)) {
    return localizeSmartGroupName(member.group.now) ?? '智能选线'
  }
  return member.group.now
}

function seedCustomSmartRoute(
  rules:
    | ReadonlyArray<{
        selector: { kind: string; value: unknown }
        target: { kind: string; value?: unknown }
      }>
    | undefined,
  profileUid: string | null | undefined,
  groupName: string,
  nowName: string | null,
): SmartRoute {
  if (profileUid) {
    const saved = rules?.find(
      (rule) =>
        rule.selector.kind === 'group' &&
        typeof rule.selector.value === 'object' &&
        rule.selector.value !== null &&
        'profile' in rule.selector.value &&
        'name' in rule.selector.value &&
        rule.selector.value.profile === profileUid &&
        rule.selector.value.name === groupName,
    )
    if (saved?.target.kind === 'smart' && saved.target.value) {
      return { ...(saved.target.value as SmartRoute), allowFallback: false }
    }
  }

  const parsed = parseSmartGroupRoute(nowName)
  if (parsed) return parsed

  return {
    region: 'any',
    probe: 'web',
    allowFallback: false,
  }
}

export type ScopedTabOverride = {
  scope: string
  tab: 'smart' | 'manual'
} | null

// eslint-disable-next-line react-refresh/only-export-components
export function resolveMainExitTab({
  canUseSmart,
  isSmartActive,
  resolvedExitNode,
  scope,
  tabOverride,
}: {
  canUseSmart: boolean
  isSmartActive: boolean
  resolvedExitNode: string | null
  scope: string
  tabOverride: ScopedTabOverride
}): 'smart' | 'manual' {
  if (!canUseSmart) return 'manual'
  if (tabOverride?.scope === scope) return tabOverride.tab
  return isSmartActive || !resolvedExitNode ? 'smart' : 'manual'
}

export function MainExitSwitcher({
  variant,
  onClose,
  onOpenAllProxies,
  onManageCustomGroups,
}: MainExitSwitcherProps) {
  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const { current } = useProfiles()
  const { verge } = useVerge()
  const { refreshProxy } = useAppRefreshers()
  const { canAutopilot, autopiloting, runAutopilot } = useAutopilotNode()
  const { data: routesData } = useQuery({
    ...networkRoutesQuery,
    enabled: variant === 'popover',
  })

  const { handleProxyGroupChange } = useProxySelection({
    onSuccess: () => {
      void refreshProxy()
    },
    onError: (err) => {
      showNotice.error(err)
    },
  })

  const clashMode = clashConfig?.mode?.toLowerCase()
  const state = useMemo(
    () => resolveMainExitView(proxyView, clashMode),
    [proxyView, clashMode],
  )
  const customOptions = state.smartOptions.filter(({ rawName }) =>
    isCustomSmartGroupName(rawName),
  )
  const systemOptions = state.smartOptions.filter(
    ({ rawName }) => !isCustomSmartGroupName(rawName),
  )
  const smartSections = [
    { label: '我的组合', options: customOptions },
    { label: '智能线路', options: systemOptions },
  ]
  const manageGroups = onManageCustomGroups && (
    <Button size="small" onClick={onManageCustomGroups}>
      管理组合
    </Button>
  )
  const timeout = verge?.default_latency_timeout || DEFAULT_DELAY_TIMEOUT
  const activeGroupDelays = useGroupDelays(state.activeGroup?.name ?? null)
  const activeExitDelays = useGroupDelays(state.activeExit?.groupName ?? null)

  const tabScope = `${clashMode ?? ''}:${state.activeGroup?.name ?? ''}`
  const [tabOverride, setTabOverride] = useState<ScopedTabOverride>(null)
  if (tabOverride !== null && tabOverride.scope !== tabScope) {
    setTabOverride(null)
  }
  const [search, setSearch] = useState('')
  const [customDraft, setCustomDraft] = useState<SmartRoute | null>(null)
  const [customSaving, setCustomSaving] = useState(false)
  const [customError, setCustomError] = useState('')

  const canUseSmart =
    !state.isGlobalMode && !state.isDirectMode && state.smartOptions.length > 0
  const activeTab = resolveMainExitTab({
    canUseSmart,
    isSmartActive: state.isSmartActive,
    resolvedExitNode: state.resolvedExitNode,
    scope: tabScope,
    tabOverride,
  })

  const pinnedManualMembers = useMemo(() => {
    const nowName = !state.isSmartActive ? state.activeGroup?.now : null
    const normalizedSearch =
      variant === 'popover' ? search.trim().toLowerCase() : ''

    const filtered = normalizedSearch
      ? state.manualMembers.filter((member) => {
          const nameMatch = member.ref.name
            .toLowerCase()
            .includes(normalizedSearch)
          const subLabel = memberSecondaryLabel(member)
          const subMatch = subLabel
            ? subLabel.toLowerCase().includes(normalizedSearch)
            : false
          return nameMatch || subMatch
        })
      : state.manualMembers

    if (!nowName) return filtered
    const activeIdx = filtered.findIndex(
      (member) => member.ref.name === nowName,
    )
    if (activeIdx <= 0) return filtered
    return [
      filtered[activeIdx],
      ...filtered.slice(0, activeIdx),
      ...filtered.slice(activeIdx + 1),
    ]
  }, [
    search,
    state.activeGroup?.now,
    state.isSmartActive,
    state.manualMembers,
    variant,
  ])

  const smartCandidates = routesData?.smart_candidates ?? []

  const selectGroupMember = (targetName: string) => {
    if (!state.activeGroup) return
    handleProxyGroupChange(state.activeGroup, { name: targetName })
    setTabOverride(null)
    if (variant === 'popover') onClose?.()
  }

  const openCustomSmartDialog = () => {
    if (!state.activeGroup) return
    setCustomError('')
    setCustomDraft(
      seedCustomSmartRoute(
        routesData?.rules,
        current?.uid,
        state.activeGroup.name,
        state.activeGroup.now ?? null,
      ),
    )
  }

  const applyCustomSmartRule = async () => {
    if (!customDraft || !current?.uid || !state.activeGroup || customSaving) {
      return
    }
    setCustomSaving(true)
    setCustomError('')
    try {
      await saveNetworkRule(
        {
          kind: 'group',
          value: { profile: current.uid, name: state.activeGroup.name },
        },
        { kind: 'smart', value: { ...customDraft, allowFallback: false } },
      )
      void refreshProxy()
      setCustomDraft(null)
      setTabOverride(null)
      onClose?.()
    } catch (reason) {
      setCustomError(networkRouteError(reason))
    } finally {
      setCustomSaving(false)
    }
  }

  if (variant === 'tray') {
    if (state.isDirectMode) {
      return (
        <Box
          sx={{
            px: 1.25,
            py: 0.9,
            borderRadius: '14px',
            border: '1px solid var(--hairline)',
            background: 'var(--surface-panel)',
            boxShadow: 'var(--glass-rim)',
          }}
        >
          <Typography
            sx={{
              fontSize: '0.75rem',
              color: 'var(--text-secondary)',
              fontWeight: 520,
            }}
          >
            当前为直连模式，所有流量直接连接
          </Typography>
        </Box>
      )
    }

    if (
      !state.activeGroup ||
      (state.smartOptions.length === 0 && state.manualMembers.length === 0)
    ) {
      return null
    }

    const headerTitle =
      state.isSmartActive && state.activeSmartName
        ? state.activeSmartName
        : state.isGlobalMode
          ? `全局 · ${state.activeGroup.name}`
          : state.activeGroup.name

    return (
      <Box
        sx={{
          p: 0.85,
          borderRadius: '14px',
          border: '1px solid var(--hairline)',
          background: 'var(--surface-panel)',
          boxShadow: 'var(--glass-rim)',
          display: 'flex',
          flexDirection: 'column',
          gap: 0.5,
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 0.5,
            px: 0.45,
          }}
        >
          <Typography
            sx={{
              fontSize: '0.72rem',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
          >
            {headerTitle}
          </Typography>

          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.45,
              flexShrink: 0,
            }}
          >
            {canUseSmart && (
              <Box
                role="tablist"
                aria-label="切换选线模式"
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  p: '2px',
                  borderRadius: '999px',
                  border: '1px solid var(--hairline)',
                  background: 'var(--surface-subtle)',
                }}
              >
                {(
                  [
                    { key: 'smart', label: '智能' },
                    { key: 'manual', label: '节点' },
                  ] as const
                ).map((item) => {
                  const selected = activeTab === item.key
                  return (
                    <Box
                      key={item.key}
                      component="button"
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() =>
                        setTabOverride({ scope: tabScope, tab: item.key })
                      }
                      sx={{
                        border: 0,
                        borderRadius: '999px',
                        px: 0.8,
                        py: 0.15,
                        font: 'inherit',
                        fontSize: '0.67rem',
                        fontWeight: selected ? 640 : 500,
                        color: selected
                          ? 'var(--text-primary)'
                          : 'var(--text-secondary)',
                        background: selected
                          ? 'var(--glass-lens)'
                          : 'transparent',
                        boxShadow: selected ? 'var(--glass-rim)' : 'none',
                        cursor: 'pointer',
                      }}
                    >
                      {item.label}
                    </Box>
                  )
                })}
              </Box>
            )}

            {canAutopilot && (
              <Box
                component="button"
                type="button"
                disabled={autopiloting}
                onClick={() => {
                  void runAutopilot().then((result) => {
                    if (result) setTabOverride(null)
                  })
                }}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.3,
                  px: 0.75,
                  py: 0.2,
                  borderRadius: '999px',
                  border:
                    '1px solid color-mix(in srgb, var(--primary-main) 34%, var(--hairline))',
                  background:
                    'color-mix(in srgb, var(--primary-main) 14%, transparent)',
                  color: 'var(--primary-main)',
                  font: 'inherit',
                  fontSize: '0.68rem',
                  fontWeight: 600,
                  cursor: autopiloting ? 'progress' : 'pointer',
                }}
              >
                <AutoAwesomeRounded sx={{ fontSize: 11 }} />
                <span>{autopiloting ? '优选中…' : '优选'}</span>
              </Box>
            )}

            {onOpenAllProxies && (
              <Tooltip title="全部线路">
                <IconButton
                  size="small"
                  onClick={onOpenAllProxies}
                  sx={{ p: 0.25, color: 'var(--text-secondary)' }}
                >
                  <OpenInNewRounded sx={{ fontSize: 14 }} />
                </IconButton>
              </Tooltip>
            )}
          </Box>
        </Box>

        {activeTab === 'smart' && canUseSmart ? (
          <>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 0.5,
                maxHeight: 136,
                overflowY: 'auto',
              }}
            >
              {smartSections.map(
                ({ label, options }) =>
                  options.length > 0 && (
                    <Stack key={label} spacing={0.4}>
                      {customOptions.length > 0 && (
                        <Typography variant="caption" color="text.secondary">
                          {label}
                        </Typography>
                      )}
                      {options.map((opt) => (
                        <Box
                          key={opt.rawName}
                          component="button"
                          type="button"
                          onClick={() => selectGroupMember(opt.rawName)}
                          sx={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 0.5,
                            minWidth: 0,
                            px: 0.85,
                            py: 0.55,
                            borderRadius: '9px',
                            border: '1px solid',
                            borderColor: opt.active
                              ? 'color-mix(in srgb, var(--primary-main) 44%, var(--hairline))'
                              : 'var(--hairline)',
                            background: opt.active
                              ? 'color-mix(in srgb, var(--primary-main) 13%, var(--surface-subtle))'
                              : 'var(--surface-subtle)',
                            color: opt.active
                              ? 'var(--primary-main)'
                              : 'var(--text-primary)',
                            font: 'inherit',
                            cursor: 'pointer',
                            textAlign: 'left',
                            transition:
                              'background-color 140ms ease, border-color 140ms ease',
                            '&:hover': {
                              background: opt.active
                                ? 'color-mix(in srgb, var(--primary-main) 18%, var(--surface-subtle))'
                                : 'var(--surface-hover)',
                            },
                          }}
                        >
                          <Typography
                            sx={{
                              fontSize: '0.72rem',
                              fontWeight: opt.active ? 640 : 520,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              minWidth: 0,
                            }}
                          >
                            {opt.displayName}
                          </Typography>
                          {opt.active ? (
                            <CheckRounded
                              sx={{ fontSize: 13, flexShrink: 0 }}
                            />
                          ) : (
                            <Typography
                              component="span"
                              sx={{
                                fontSize: '0.64rem',
                                color: 'var(--text-secondary)',
                                fontVariantNumeric: 'tabular-nums',
                                flexShrink: 0,
                              }}
                            >
                              {opt.candidateCount}
                            </Typography>
                          )}
                        </Box>
                      ))}
                    </Stack>
                  ),
              )}
            </Box>
            {manageGroups}
            <Typography
              sx={{
                px: 0.45,
                pt: 0.15,
                fontSize: '0.69rem',
                color: 'var(--text-secondary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              当前出口：{state.resolvedExitNode ?? '测速匹配中'}
            </Typography>
          </>
        ) : (
          <Box
            sx={{
              maxHeight: 164,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 0.25,
            }}
          >
            {pinnedManualMembers.map((member) => {
              const active =
                !state.isSmartActive &&
                state.activeGroup?.now === member.ref.name
              const delayInfo = formatCachedDelay(
                activeGroupDelays.of(member),
                timeout,
              )
              return (
                <Box
                  key={member.ref.name}
                  component="button"
                  type="button"
                  onClick={() => selectGroupMember(member.ref.name)}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 0.75,
                    width: '100%',
                    px: 0.9,
                    py: 0.5,
                    borderRadius: '9px',
                    border: 0,
                    cursor: 'pointer',
                    font: 'inherit',
                    color: 'inherit',
                    textAlign: 'left',
                    background: active
                      ? 'var(--surface-subtle)'
                      : 'transparent',
                    '&:hover': {
                      background: 'var(--surface-hover)',
                    },
                  }}
                >
                  <Typography
                    sx={{
                      fontSize: '0.78rem',
                      fontWeight: active ? 620 : 480,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    {member.ref.name}
                  </Typography>
                  <Box
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 0.45,
                      flexShrink: 0,
                    }}
                  >
                    {delayInfo && (
                      <Typography
                        component="span"
                        sx={{
                          fontSize: '0.68rem',
                          fontVariantNumeric: 'tabular-nums',
                          color: delayInfo.color,
                        }}
                      >
                        {delayInfo.label}
                      </Typography>
                    )}
                    {active && (
                      <CheckRounded
                        sx={{
                          fontSize: 14,
                          color: 'var(--primary-main)',
                        }}
                      />
                    )}
                  </Box>
                </Box>
              )
            })}
          </Box>
        )}
      </Box>
    )
  }

  // variant === 'popover'
  const headerExitDelay = state.activeExit
    ? formatCachedDelay(activeExitDelays.of(state.activeExit.member), timeout)
    : null

  return (
    <>
      <Box
        sx={{
          width: 'min(340px, calc(100vw - 24px))',
          p: 1.5,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 1.1,
        }}
      >
        {state.isDirectMode ? (
          <Box
            sx={{
              px: 1.25,
              py: 1.15,
              borderRadius: '12px',
              border: '1px solid var(--hairline)',
              background: 'var(--surface-subtle)',
            }}
          >
            <Typography sx={{ fontSize: '0.84rem', fontWeight: 620 }}>
              直连模式
            </Typography>
            <Typography
              sx={{
                mt: 0.35,
                fontSize: '0.76rem',
                color: 'var(--text-secondary)',
              }}
            >
              当前为直连模式，所有流量直接连接
            </Typography>
          </Box>
        ) : !state.activeGroup ? (
          <Box
            sx={{
              px: 1.25,
              py: 1.5,
              textAlign: 'center',
              borderRadius: '12px',
              border: '1px solid var(--hairline)',
              background: 'var(--surface-subtle)',
            }}
          >
            <Typography
              sx={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}
            >
              暂无可用线路，请先选择或更新订阅
            </Typography>
          </Box>
        ) : (
          <>
            {/* Popover Header: Current Exit + Latency Badge + Segmented Switch */}
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.9 }}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 1,
                }}
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography
                    sx={{
                      fontSize: '0.86rem',
                      fontWeight: 640,
                      color: 'var(--text-primary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {state.isSmartActive
                      ? state.activeSmartName
                      : state.activeGroup.name}
                  </Typography>
                  <Typography
                    sx={{
                      mt: 0.15,
                      fontSize: '0.75rem',
                      color: 'var(--text-secondary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {state.resolvedExitNode
                      ? `当前出口：${state.resolvedExitNode}`
                      : '等待选择出口'}
                  </Typography>
                </Box>

                {state.activeExit && (
                  <Box
                    sx={{
                      flexShrink: 0,
                      px: 0.9,
                      py: 0.3,
                      borderRadius: '999px',
                      border: '1px solid var(--hairline)',
                      background: 'var(--surface-subtle)',
                      fontSize: '0.71rem',
                      fontWeight: 620,
                      fontVariantNumeric: 'tabular-nums',
                      color: headerExitDelay
                        ? headerExitDelay.color
                        : 'var(--text-secondary)',
                    }}
                  >
                    {headerExitDelay ? headerExitDelay.label : '未测速'}
                  </Box>
                )}
              </Box>

              {state.isGlobalMode ? (
                <Box
                  sx={{
                    px: 1.1,
                    py: 0.65,
                    borderRadius: '10px',
                    border: '1px solid var(--hairline)',
                    background: 'var(--surface-subtle)',
                    fontSize: '0.75rem',
                    color: 'var(--text-secondary)',
                  }}
                >
                  当前为全局模式，直接选择全局出口节点
                </Box>
              ) : (
                state.smartOptions.length > 0 && (
                  <Box
                    role="tablist"
                    aria-label="主出口模式"
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, 1fr)',
                      p: '3px',
                      borderRadius: '999px',
                      border: '1px solid var(--hairline)',
                      background: 'var(--surface-subtle)',
                    }}
                  >
                    {(
                      [
                        { key: 'smart', label: '智能选线' },
                        { key: 'manual', label: '手动节点' },
                      ] as const
                    ).map((item) => {
                      const selected = activeTab === item.key
                      return (
                        <Box
                          key={item.key}
                          component="button"
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          onClick={() =>
                            setTabOverride({ scope: tabScope, tab: item.key })
                          }
                          sx={{
                            border: 0,
                            borderRadius: '999px',
                            py: 0.5,
                            font: 'inherit',
                            fontSize: '0.78rem',
                            fontWeight: selected ? 620 : 510,
                            color: selected
                              ? 'var(--text-primary)'
                              : 'var(--text-secondary)',
                            background: selected
                              ? 'var(--glass-lens)'
                              : 'transparent',
                            boxShadow: selected ? 'var(--glass-rim)' : 'none',
                            cursor: 'pointer',
                            transition: 'color 140ms ease',
                          }}
                        >
                          {item.label}
                        </Box>
                      )
                    })}
                  </Box>
                )
              )}
            </Box>

            {/* Body */}
            {activeTab === 'smart' && canUseSmart ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.65 }}>
                <Box
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.5,
                    maxHeight: 240,
                    overflowY: 'auto',
                  }}
                >
                  {smartSections.map(
                    ({ label, options }) =>
                      options.length > 0 && (
                        <Stack key={label} spacing={0.4}>
                          {customOptions.length > 0 && (
                            <Typography
                              variant="caption"
                              color="text.secondary"
                            >
                              {label}
                            </Typography>
                          )}
                          {options.map((opt) => (
                            <Box
                              key={opt.rawName}
                              component="button"
                              type="button"
                              onClick={() => selectGroupMember(opt.rawName)}
                              sx={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 1,
                                width: '100%',
                                px: 1.2,
                                py: 0.85,
                                borderRadius: '11px',
                                border: '1px solid',
                                borderColor: opt.active
                                  ? 'color-mix(in srgb, var(--primary-main) 44%, var(--hairline))'
                                  : 'var(--hairline)',
                                background: opt.active
                                  ? 'color-mix(in srgb, var(--primary-main) 12%, var(--surface-subtle))'
                                  : 'var(--surface-subtle)',
                                color: 'inherit',
                                font: 'inherit',
                                textAlign: 'left',
                                cursor: 'pointer',
                                transition:
                                  'background-color 140ms ease, border-color 140ms ease',
                                '&:hover': {
                                  background: opt.active
                                    ? 'color-mix(in srgb, var(--primary-main) 16%, var(--surface-subtle))'
                                    : 'var(--surface-hover)',
                                },
                              }}
                            >
                              <Box sx={{ minWidth: 0, flex: 1 }}>
                                <Box
                                  sx={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 0.75,
                                  }}
                                >
                                  <Typography
                                    sx={{
                                      fontSize: '0.81rem',
                                      fontWeight: opt.active ? 630 : 540,
                                      color: opt.active
                                        ? 'var(--primary-main)'
                                        : 'var(--text-primary)',
                                    }}
                                  >
                                    {opt.displayName}
                                  </Typography>
                                  <Typography
                                    component="span"
                                    sx={{
                                      px: 0.65,
                                      py: 0.05,
                                      borderRadius: '999px',
                                      background: 'var(--surface-panel)',
                                      border: '1px solid var(--hairline)',
                                      fontSize: '0.67rem',
                                      fontVariantNumeric: 'tabular-nums',
                                      color: 'var(--text-secondary)',
                                    }}
                                  >
                                    {opt.candidateCount} 条
                                  </Typography>
                                </Box>
                                <Typography
                                  sx={{
                                    mt: 0.18,
                                    fontSize: '0.71rem',
                                    color: 'var(--text-secondary)',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {opt.currentNode
                                    ? `当前：${opt.currentNode}`
                                    : '自动测速匹配'}
                                </Typography>
                              </Box>

                              {opt.active && (
                                <CheckRounded
                                  sx={{
                                    fontSize: 16,
                                    color: 'var(--primary-main)',
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                            </Box>
                          ))}
                        </Stack>
                      ),
                  )}
                </Box>
                {manageGroups}

                {current?.uid && state.activeGroup.type === 'Selector' && (
                  <Box
                    component="button"
                    type="button"
                    onClick={openCustomSmartDialog}
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 0.6,
                      width: '100%',
                      py: 0.72,
                      px: 1,
                      borderRadius: '10px',
                      border: '1px dashed var(--hairline-strong)',
                      background: 'transparent',
                      color: 'var(--text-secondary)',
                      font: 'inherit',
                      fontSize: '0.76rem',
                      fontWeight: 540,
                      cursor: 'pointer',
                      '&:hover': {
                        background: 'var(--surface-hover)',
                        color: 'var(--text-primary)',
                      },
                    }}
                  >
                    <TuneRounded sx={{ fontSize: 14 }} />
                    <span>调整测速用途…</span>
                  </Box>
                )}
              </Box>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.75,
                    height: 32,
                    px: 1.1,
                    borderRadius: '10px',
                    border: '1px solid var(--hairline)',
                    background: 'var(--surface-subtle)',
                    '&:focus-within': {
                      borderColor:
                        'color-mix(in srgb, var(--primary-main) 55%, var(--hairline))',
                      background: 'var(--surface-panel)',
                    },
                  }}
                >
                  <SearchRounded
                    sx={{ fontSize: 16, color: 'var(--text-secondary)' }}
                  />
                  <Box
                    component="input"
                    type="search"
                    placeholder="搜索节点或代理组…"
                    aria-label="搜索出口节点"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      border: 0,
                      outline: 'none',
                      background: 'transparent',
                      color: 'var(--text-primary)',
                      font: 'inherit',
                      fontSize: '0.78rem',
                      '&::placeholder': {
                        color: 'var(--text-secondary)',
                      },
                    }}
                  />
                </Box>

                <Box
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.3,
                    maxHeight: 240,
                    overflowY: 'auto',
                    pr: 0.25,
                  }}
                >
                  {pinnedManualMembers.length > 0 ? (
                    pinnedManualMembers.map((member) => {
                      const active =
                        !state.isSmartActive &&
                        state.activeGroup?.now === member.ref.name
                      const subLabel = memberSecondaryLabel(member)
                      const delayInfo = formatCachedDelay(
                        activeGroupDelays.of(member),
                        timeout,
                      )

                      return (
                        <Box
                          key={member.ref.name}
                          component="button"
                          type="button"
                          onClick={() => selectGroupMember(member.ref.name)}
                          sx={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 0.75,
                            width: '100%',
                            minHeight: 34,
                            px: 1,
                            py: 0.55,
                            borderRadius: '9px',
                            border: '1px solid',
                            borderColor: active
                              ? 'color-mix(in srgb, var(--primary-main) 40%, var(--hairline))'
                              : 'transparent',
                            background: active
                              ? 'color-mix(in srgb, var(--primary-main) 12%, transparent)'
                              : 'transparent',
                            color: active
                              ? 'var(--primary-main)'
                              : 'var(--text-primary)',
                            font: 'inherit',
                            textAlign: 'left',
                            cursor: 'pointer',
                            '&:hover': {
                              background: active
                                ? 'color-mix(in srgb, var(--primary-main) 16%, transparent)'
                                : 'var(--surface-hover)',
                            },
                          }}
                        >
                          <Box
                            sx={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 0.65,
                              minWidth: 0,
                              flex: 1,
                            }}
                          >
                            {active && (
                              <CheckRounded
                                sx={{ fontSize: 15, flexShrink: 0 }}
                              />
                            )}
                            <Box sx={{ minWidth: 0, flex: 1 }}>
                              <Typography
                                sx={{
                                  fontSize: '0.79rem',
                                  fontWeight: active ? 620 : 490,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {member.ref.name}
                              </Typography>
                              {subLabel && (
                                <Typography
                                  sx={{
                                    fontSize: '0.68rem',
                                    color: 'var(--text-secondary)',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {subLabel}
                                </Typography>
                              )}
                            </Box>
                          </Box>

                          {delayInfo && (
                            <Typography
                              component="span"
                              sx={{
                                fontSize: '0.71rem',
                                fontWeight: 600,
                                fontVariantNumeric: 'tabular-nums',
                                color: delayInfo.color,
                                flexShrink: 0,
                              }}
                            >
                              {delayInfo.label}
                            </Typography>
                          )}
                        </Box>
                      )
                    })
                  ) : (
                    <Typography
                      sx={{
                        py: 2,
                        textAlign: 'center',
                        fontSize: '0.76rem',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      没有匹配的节点
                    </Typography>
                  )}
                </Box>
              </Box>
            )}
          </>
        )}

        {onOpenAllProxies && (
          <>
            <Divider sx={{ borderColor: 'var(--hairline)' }} />
            <Box
              component="button"
              type="button"
              onClick={onOpenAllProxies}
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                px: 0.5,
                py: 0.25,
                border: 0,
                background: 'transparent',
                color: 'var(--primary-main)',
                font: 'inherit',
                fontSize: '0.78rem',
                fontWeight: 580,
                cursor: 'pointer',
                '&:hover': {
                  opacity: 0.85,
                },
              }}
            >
              <span>打开全部线路 →</span>
            </Box>
          </>
        )}
      </Box>

      {customDraft && state.activeGroup && (
        <Dialog
          open
          maxWidth="xs"
          fullWidth
          onClose={customSaving ? undefined : () => setCustomDraft(null)}
        >
          <DialogTitle>自定义智能选线 · {state.activeGroup.name}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 0.75 }}>
              <SmartRouteFields
                route={customDraft}
                candidates={smartCandidates}
                onChange={setCustomDraft}
                disabled={customSaving}
              />
              {customError && (
                <Typography variant="body2" color="error" role="alert">
                  {customError}
                </Typography>
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button
              disabled={customSaving}
              onClick={() => setCustomDraft(null)}
            >
              取消
            </Button>
            <Button
              variant="contained"
              disabled={
                customSaving ||
                !matchingCandidates(smartCandidates, customDraft).length
              }
              onClick={() => void applyCustomSmartRule()}
            >
              应用智能选线
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  )
}
