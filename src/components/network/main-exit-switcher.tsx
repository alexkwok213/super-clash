import CheckRounded from '@mui/icons-material/CheckRounded'
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded'
import {
  Box,
  Button,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { useMemo, useState } from 'react'

import { useProxySelection } from '@/hooks/use-proxy-selection'
import {
  useAppRefreshers,
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import type { SmartRoute } from '@/services/bindings'
import { networkRouteError } from '@/services/network-routes'
import type {
  InteractableProxyMember,
  ProxyGroupView,
  ProxyMemberRef,
  ProxyViewV1,
} from '@/types/proxy-view'

import {
  isCustomSmartGroupName,
  isSmartGroupName,
  localizeSmartGroupName,
} from './route-options'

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
  let activeExit: MainExitViewState['activeExit'] = null
  let exitGroup: ProxyGroupView | undefined = activeGroup
  const visited = new Set<string>()
  while (exitGroup?.now && !visited.has(exitGroup.name)) {
    visited.add(exitGroup.name)
    const currentExit: string = exitGroup.now
    const ref: ProxyMemberRef | undefined = exitGroup.members.find(
      (member) => member.name === currentExit,
    )
    const member: InteractableProxyMember | null = ref
      ? safeResolveMember(proxyView, ref)
      : null
    if (!member) break
    if (member.kind === 'node') {
      activeExit = { groupName: exitGroup.name, member }
      break
    }
    exitGroup = member.group
  }

  const resolvedExitNode =
    activeExit?.member.ref.name ?? smartChildGroup?.now ?? displayNowName
  const headlineLabel =
    isSmartActive && activeSmartName
      ? [
          activeSmartName,
          resolvedExitNode === activeSmartName ? null : resolvedExitNode,
        ]
          .filter(Boolean)
          .join(' · ')
      : displayNowName
        ? resolvedExitNode !== displayNowName
          ? [displayNowName, resolvedExitNode].filter(Boolean).join(' · ')
          : activeGroup.name + ' · ' + displayNowName
        : null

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

export function MainExitSwitcher({
  variant,
  onClose,
  onOpenAllProxies,
  onManageCustomGroups,
}: MainExitSwitcherProps) {
  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const { refreshProxy } = useAppRefreshers()
  const [open, setOpen] = useState(variant === 'popover')
  const [search, setSearch] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const { handleProxyGroupChange } = useProxySelection({
    onError: (reason) => setError(networkRouteError(reason)),
  })
  const state = useMemo(
    () => resolveMainExitView(proxyView, clashConfig?.mode),
    [proxyView, clashConfig?.mode],
  )
  const group = state.activeGroup
  const activeMember = group?.now
  const hasSubscriptionAuto = state.manualMembers.some(
    (member) =>
      member.kind === 'group' &&
      (member.group.type === 'URLTest' || member.group.type === 'Fallback'),
  )

  const query = search.trim().toLowerCase()
  const choices = [
    ...state.smartOptions
      .filter(
        (option) =>
          option.active ||
          !hasSubscriptionAuto ||
          isCustomSmartGroupName(option.rawName),
      )
      .map((option) => ({
        key: option.rawName,
        name: option.displayName,
        exit: option.currentNode,
      })),
    ...state.manualMembers.map((member) => ({
      key: member.ref.name,
      name: member.ref.name,
      exit: member.kind === 'group' ? member.group.now : undefined,
    })),
  ].filter(
    ({ name, exit }) =>
      !query ||
      name.toLowerCase().includes(query) ||
      exit?.toLowerCase().includes(query),
  )
  const visible = group?.now
    ? [
        ...choices.filter(({ key }) => key === activeMember),
        ...choices.filter(({ key }) => key !== activeMember),
      ]
    : choices

  function closePicker() {
    if (variant === 'tray') {
      setOpen(false)
      setSearch('')
    } else onClose?.()
  }

  const choose = useLockFn(async (name: string) => {
    if (!group) return
    if (name === activeMember) {
      closePicker()
      return
    }
    setPending(true)
    setError('')
    try {
      const accepted = await handleProxyGroupChange(group, { name })
      if (!accepted) return
      await refreshProxy()
      closePicker()
    } catch {
      setError('线路已切换，暂时无法更新当前出口。')
    } finally {
      setPending(false)
    }
  })

  return (
    <Stack
      spacing={0.75}
      role={variant === 'popover' ? 'dialog' : undefined}
      aria-label="默认线路"
      sx={{
        width: variant === 'tray' ? '100%' : 'min(410px, calc(100vw - 24px))',
        boxSizing: 'border-box',
        p: 1.25,
        borderRadius: 2,
        border: '1px solid var(--hairline)',
        bgcolor: 'var(--surface-panel)',
      }}
    >
      {variant === 'tray' ? (
        <Button
          size="small"
          endIcon={
            <ExpandMoreRounded
              sx={{ transform: open ? 'rotate(180deg)' : undefined }}
            />
          }
          sx={{ justifyContent: 'space-between' }}
          aria-expanded={open}
          onClick={() => (open ? closePicker() : setOpen(true))}
        >
          {state.headlineLabel ?? '默认线路'}
        </Button>
      ) : (
        <Typography variant="body2" sx={{ fontWeight: 600 }} aria-live="polite">
          {state.headlineLabel ?? '默认线路'}
        </Typography>
      )}
      {open && (
        <>
          {group && (
            <TextField
              label="搜索节点或线路组"
              size="small"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              fullWidth
            />
          )}
          {visible.length > 0 ? (
            <List
              dense
              disablePadding
              sx={{
                maxHeight:
                  variant === 'tray'
                    ? 156
                    : 'clamp(100px, 100vh - 310px, 326px)',
                overflowY: 'auto',
              }}
            >
              {visible.map((choice) => {
                const selected = activeMember === choice.key
                return (
                  <ListItemButton
                    key={choice.key}
                    selected={selected}
                    aria-current={selected || undefined}
                    disabled={pending}
                    onClick={() => void choose(choice.key)}
                    sx={{ borderRadius: 1, gap: 1, px: 1.25 }}
                  >
                    <ListItemText
                      primary={choice.name}
                      secondary={choice.exit}
                    />
                    {selected && <CheckRounded fontSize="small" />}
                  </ListItemButton>
                )
              })}
            </List>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {state.isDirectMode
                ? '直连模式下无需选择代理线路。'
                : query
                  ? '没有匹配的线路。'
                  : '暂无可选线路。'}
            </Typography>
          )}
          {error && (
            <Typography variant="body2" role="alert" color="error">
              {error}
            </Typography>
          )}
          {(onOpenAllProxies || onManageCustomGroups) && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
              {onOpenAllProxies && (
                <Button size="small" onClick={onOpenAllProxies}>
                  全部线路
                </Button>
              )}
              {onManageCustomGroups && (
                <Button size="small" onClick={onManageCustomGroups}>
                  我的组合
                </Button>
              )}
            </Box>
          )}
        </>
      )}
    </Stack>
  )
}
