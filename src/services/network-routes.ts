import { open } from '@tauri-apps/plugin-dialog'
import { useMemo, useSyncExternalStore } from 'react'
import { closeConnection } from 'tauri-plugin-mihomo-api'

import type {
  AppRegionClass,
  CustomSmartGroup,
  NetworkRule,
  NetworkRuleMutation,
  NetworkSelector,
  NetworkTarget,
} from '@/services/bindings'
import {
  deleteCustomSmartGroup as deleteGroup,
  getNetworkRoutes,
  saveCustomSmartGroup as saveGroup,
  listInstalledApplications,
  listRunningApplications,
  resetNetworkRoutingOverrides as resetRoutingOverrides,
  saveNetworkRule as saveRule,
  saveNetworkRulesBatch as saveRulesBatch,
  setAppRegionOverride,
  setNetworkManagement,
  updateApplicationLinks as updateLinks,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'

export const networkRoutesKey = ['networkRoutes'] as const
async function readNetworkRoutes() {
  const view = await getNetworkRoutes()
  const key = 'application-links'
  try {
    const legacy = JSON.parse(localStorage.getItem(key) ?? '{}')
    const links = Object.fromEntries(
      Object.entries(legacy).filter(
        ([path, target]) =>
          (target === null || typeof target === 'string') &&
          !(path in view.application_links),
      ),
    ) as Record<string, string | null>
    if (Object.keys(links).length) {
      const { value: application_links } = await mutate(
        () => updateLinks(links, null),
        { id: 'application-links-migration', errorNotice: false },
      )
      localStorage.removeItem(key)
      return { ...view, application_links }
    }
    localStorage.removeItem(key)
  } catch {
    // Retry migration on the next refresh if the settings are busy.
  }
  return view
}

export const networkRoutesQuery = {
  queryKey: networkRoutesKey,
  queryFn: readNetworkRoutes,
  refetchInterval: 2000,
}

export const installedApplicationsQuery = {
  queryKey: ['installedApplications'],
  queryFn: listInstalledApplications,
  staleTime: 300_000,
  refetchOnWindowFocus: false,
  retry: false,
} as const

const applicationStartsKey = 'application-last-starts'
let applicationStarts: Record<string, number> | undefined

function loadApplicationStarts(): Record<string, number> {
  try {
    const saved = JSON.parse(localStorage.getItem(applicationStartsKey) ?? '{}')
    return Object.fromEntries(
      Object.entries(saved).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === 'number' && Number.isFinite(entry[1]),
      ),
    )
  } catch {
    return {}
  }
}

async function listApplicationsWithHistory() {
  const processes = await listRunningApplications()
  const lastStarts = (applicationStarts ??= loadApplicationStarts())
  let changed = false
  for (const { path, startedAt } of processes.entries) {
    if (!path || !startedAt) continue
    if (startedAt <= (lastStarts[path] ?? 0)) continue
    lastStarts[path] = startedAt
    changed = true
  }
  if (changed) {
    try {
      localStorage.setItem(applicationStartsKey, JSON.stringify(lastStarts))
    } catch {
      // The current session can still sort using the in-memory history.
    }
  }
  return { ...processes, lastStarts: { ...lastStarts } }
}

export const runningApplicationsQuery = {
  queryKey: ['runningApplications'],
  queryFn: listApplicationsWithHistory,
  refetchInterval: 2000,
  retry: false,
} as const

export const browseNetworkApplication = () =>
  open({
    multiple: false,
    filters: [
      OS_PLATFORM === 'darwin'
        ? { name: 'macOS 应用', extensions: ['app'] }
        : { name: 'Windows 应用', extensions: ['exe'] },
    ],
  })

export const nodeTestingPath = '/dashboard'
export const customGroupsWorkbenchPath = `${nodeTestingPath}?tab=groups`

export const saveCustomSmartGroup = (group: CustomSmartGroup) =>
  mutate(() => saveGroup(group), {
    id: 'network-routes',
    revalidate: [networkRoutesKey],
    errorNotice: false,
  })

export const deleteCustomSmartGroup = (id: string) =>
  mutate(() => deleteGroup(id), {
    id: 'network-routes',
    revalidate: [networkRoutesKey],
    errorNotice: false,
  })

export const saveNetworkRule = (
  selector: NetworkSelector,
  target: NetworkTarget | null,
  fallbacks: NetworkTarget[] | null = null,
) =>
  mutate(() => saveRule(selector, target, fallbacks), {
    id: 'network-routes',
    revalidate: [networkRoutesKey],
    errorNotice: false,
  })

export const updateApplicationLinks = (
  links: Record<string, string | null>,
  reset: string | null = null,
) =>
  mutate(() => updateLinks(links, reset), {
    id: 'network-routes',
    revalidate: [networkRoutesKey],
    errorNotice: false,
  })

export const changeNetworkManagement = (enabled: boolean) =>
  mutate(
    async () => {
      for (const delay of [350, 800]) {
        try {
          return await setNetworkManagement(enabled)
        } catch (error) {
          if (!isConfigUpdateBusy(error)) throw error
          await new Promise((resolve) => setTimeout(resolve, delay))
        }
      }
      return setNetworkManagement(enabled)
    },
    {
      id: 'network-routes',
      revalidate: [networkRoutesKey, ['getVergeConfig'], ['getClashConfig']],
      errorNotice: false,
    },
  )

export function isConfigUpdateBusy(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'CONFIG_UPDATE_BUSY'
  )
}

export function networkRouteError(error: unknown) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'detail' in error) {
    return String(error.detail)
  }
  return String(error)
}

export const disconnectNetworkConnection = (id: string) =>
  mutate(() => closeConnection(id), {
    id: 'disconnect-network-connection-' + id,
    errorNotice: false,
  })

const EMPTY_RULES: NetworkRule[] = []

function normalizeApplicationPathKey(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('/')) {
    const noSlash = trimmed.replace(/\/+$/, '') || '/'
    return /^(.+?\.app)\/Contents\//i.exec(noSlash)?.[1] ?? noSlash
  }
  const normalized = trimmed
    .replaceAll('/', '\\')
    .replace(/^\\\\\?\\/, '')
    .toLowerCase()
  return /^[a-z]:\\(?:[^\\]+\\)*windowsapps\\openai\.codex_[^\\]+_2p2nqsd0c76g0\\app\\(?:chatgpt\.exe|resources\\codex\.exe)$/.test(
    normalized,
  )
    ? 'openai.codex_2p2nqsd0c76g0'
    : normalized
}

function canonicalSelectorKey(selector: NetworkSelector): string {
  switch (selector.kind) {
    case 'application':
    case 'applicationGroup':
      return `${selector.kind}:${normalizeApplicationPathKey(selector.value)}`
    case 'website': {
      const trimmed = selector.value.trim()
      let host = trimmed
      if (trimmed.includes('://')) {
        try {
          host = new URL(trimmed).hostname
        } catch {
          host = trimmed
        }
      }
      return `website:${host.toLowerCase().replace(/\.$/, '')}`
    }
    case 'group':
      return `group:${selector.value.profile}\u0000${selector.value.name}`
  }
}

function mutationToRule(mutation: NetworkRuleMutation): NetworkRule | null {
  if (mutation.target === null) return null
  return mutation.fallbacks != null
    ? {
        selector: mutation.selector,
        target: mutation.target,
        fallbacks: mutation.fallbacks,
      }
    : {
        selector: mutation.selector,
        target: mutation.target,
      }
}

export function applyOptimisticRules(
  rules: NetworkRule[] | undefined,
  optimisticEntries: ReadonlyMap<string, NetworkRuleMutation>,
): NetworkRule[] {
  if (optimisticEntries.size === 0) return rules ?? EMPTY_RULES
  const base = rules ?? EMPTY_RULES
  const handled = new Set<string>()
  const next: NetworkRule[] = []

  for (const rule of base) {
    const key = canonicalSelectorKey(rule.selector)
    const pending = optimisticEntries.get(key)
    if (!pending) {
      next.push(rule)
      continue
    }
    if (handled.has(key)) continue
    handled.add(key)
    const replacement = mutationToRule(pending)
    if (replacement) next.push(replacement)
  }

  for (const [key, pending] of optimisticEntries) {
    if (handled.has(key)) continue
    const inserted = mutationToRule(pending)
    if (inserted) next.push(inserted)
  }

  return next
}

interface OptimisticRuleSnapshot {
  entries: ReadonlyMap<string, NetworkRuleMutation>
  pendingKeys: Set<string>
}

export interface RuleBatcher {
  enqueue: (mutation: NetworkRuleMutation) => Promise<void>
  enqueueBatch: (mutations: NetworkRuleMutation[]) => Promise<void>
  cancelPending: () => void
  getSnapshot: () => OptimisticRuleSnapshot
  subscribe: (listener: () => void) => () => void
}

type BatchWaiter = {
  resolve: () => void
  reject: (error: unknown) => void
}

type QueuedEntry = {
  key: string
  mutation: NetworkRuleMutation
  token: number
}

type OptimisticEntry = {
  mutation: NetworkRuleMutation
  token: number
}

export function createRuleBatcher(
  flush: (mutations: NetworkRuleMutation[]) => Promise<unknown>,
  windowMs = 250,
): RuleBatcher {
  let nextToken = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let flushing = false
  const pendingByKey = new Map<string, QueuedEntry>()
  let pendingWaiters: BatchWaiter[] = []
  const optimisticByKey = new Map<string, OptimisticEntry>()
  const listeners = new Set<() => void>()

  const buildSnapshot = (): OptimisticRuleSnapshot => {
    const entries = new Map<string, NetworkRuleMutation>()
    const pendingKeys = new Set<string>()
    for (const [key, entry] of optimisticByKey) {
      entries.set(key, entry.mutation)
      pendingKeys.add(key)
    }
    return { entries, pendingKeys }
  }

  let snapshot = buildSnapshot()

  const notify = () => {
    snapshot = buildSnapshot()
    for (const listener of listeners) {
      listener()
    }
  }

  const runFlush = async () => {
    if (flushing) return
    flushing = true
    try {
      while (timer === null && pendingByKey.size > 0) {
        const entries = Array.from(pendingByKey.values())
        const waiters = pendingWaiters
        pendingByKey.clear()
        pendingWaiters = []

        let flushError: unknown
        let failed = false
        try {
          await flush(entries.map((entry) => entry.mutation))
        } catch (error) {
          failed = true
          flushError = error
        }

        let changed = false
        for (const entry of entries) {
          if (optimisticByKey.get(entry.key)?.token === entry.token) {
            optimisticByKey.delete(entry.key)
            changed = true
          }
        }
        if (changed) notify()

        if (failed) {
          for (const waiter of waiters) waiter.reject(flushError)
        } else {
          for (const waiter of waiters) waiter.resolve()
        }
      }
    } finally {
      flushing = false
      if (timer === null && pendingByKey.size > 0) {
        void runFlush()
      }
    }
  }

  const scheduleFlush = () => {
    if (timer !== null) return
    timer = setTimeout(() => {
      timer = null
      void runFlush()
    }, windowMs)
  }

  const enqueueBatch = (mutations: NetworkRuleMutation[]): Promise<void> => {
    if (mutations.length === 0) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      for (const mutation of mutations) {
        const key = canonicalSelectorKey(mutation.selector)
        const token = ++nextToken
        optimisticByKey.set(key, { mutation, token })
        pendingByKey.set(key, { key, mutation, token })
      }
      pendingWaiters.push({ resolve, reject })
      notify()
      scheduleFlush()
    })
  }

  const cancelPending = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    const hadChanges = pendingByKey.size > 0 || optimisticByKey.size > 0
    pendingByKey.clear()
    optimisticByKey.clear()
    const waiters = pendingWaiters
    pendingWaiters = []
    if (hadChanges) notify()
    for (const waiter of waiters) {
      waiter.resolve()
    }
  }

  return {
    enqueue: (mutation) => enqueueBatch([mutation]),
    enqueueBatch,
    cancelPending,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const ruleBatcher = createRuleBatcher((mutations) =>
  mutate(() => saveRulesBatch(mutations), {
    id: 'network-routes',
    revalidate: [networkRoutesKey],
    errorNotice: false,
  }),
)

export function enqueueNetworkRuleChange(
  selector: NetworkSelector,
  target: NetworkTarget | null,
  fallbacks: NetworkTarget[] | null = null,
): Promise<void> {
  return ruleBatcher.enqueue({ selector, target, fallbacks })
}

export function enqueueNetworkRuleBatch(
  mutations: NetworkRuleMutation[],
): Promise<void> {
  return ruleBatcher.enqueueBatch(mutations)
}

export function useOptimisticNetworkRules(rules: NetworkRule[] | undefined): {
  effectiveRules: NetworkRule[]
  pendingKeys: Set<string>
  applyRule: typeof enqueueNetworkRuleChange
} {
  const snapshot = useSyncExternalStore(
    ruleBatcher.subscribe,
    ruleBatcher.getSnapshot,
    ruleBatcher.getSnapshot,
  )
  const effectiveRules = useMemo(
    () => applyOptimisticRules(rules, snapshot.entries),
    [rules, snapshot.entries],
  )
  return useMemo(
    () => ({
      effectiveRules,
      pendingKeys: snapshot.pendingKeys,
      applyRule: enqueueNetworkRuleChange,
    }),
    [effectiveRules, snapshot.pendingKeys],
  )
}

export const saveAppRegionOverride = (
  path: string,
  region: AppRegionClass | null,
) =>
  mutate(() => setAppRegionOverride(path, region), {
    id: 'network-routes',
    revalidate: [networkRoutesKey],
    errorNotice: false,
  })

export const resetNetworkRoutingOverrides = () => {
  ruleBatcher.cancelPending()
  return mutate(() => resetRoutingOverrides(), {
    id: 'network-routes',
    revalidate: [networkRoutesKey],
    errorNotice: false,
  })
}
