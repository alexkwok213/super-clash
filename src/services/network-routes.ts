import { open } from '@tauri-apps/plugin-dialog'
import { closeConnection } from 'tauri-plugin-mihomo-api'

import type { NetworkSelector, NetworkTarget } from '@/services/bindings'
import {
  getNetworkRoutes,
  listInstalledApplications,
  listRunningApplications,
  saveApplicationStrategy as saveStrategy,
  saveNetworkRule as saveRule,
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

export const saveApplicationStrategy = (
  paths: string[],
  target: NetworkTarget,
  fallbacks: NetworkTarget[] | null = null,
) =>
  mutate(() => saveStrategy(paths, target, fallbacks), {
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
