import type {
  InstalledApplication,
  NetworkRule,
  NetworkSelector,
  RunningApplications,
} from '@/services/bindings'

export type RouteKind = NetworkSelector['kind']
export type Connection = IConnectionsItem
export type ApplicationCategory = 'installed' | 'system' | 'other'
export type RouteRow = {
  key: string
  name: string
  selector?: NetworkSelector
  rule?: NetworkRule
  connections: Connection[]
  installed?: InstalledApplication
  running?: boolean
  background?: boolean
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() || path

export const isRouteRunning = (row: RouteRow) =>
  Boolean(row.running || row.connections.length)

const isApplicationUninstaller = (path: string) =>
  /^(?:uninst(?:all(?:er)?)?|unins\d+|bcuninstaller)\.exe$/i.test(fileName(path))

const applicationKey = (path: string) =>
  path
    .replaceAll('/', '\\')
    .replace(/^\\\\\?\\/, '')
    .toLowerCase()

const applicationRouteKey = (path: string) => {
  const normalized = applicationKey(path)
  return /^[a-z]:\\(?:[^\\]+\\)*windowsapps\\openai\.codex_[^\\]+_2p2nqsd0c76g0\\app\\(?:chatgpt\.exe|resources\\codex\.exe)$/.test(
    normalized,
  )
    ? 'openai.codex_2p2nqsd0c76g0'
    : normalized
}

const windowsUtilityPackages = new Set([
  'microsoft.gethelp',
  'microsoft.screensketch',
  'microsoft.windowsalarms',
  'microsoft.windowscalculator',
  'microsoft.windowsfeedbackhub',
  'microsoft.windowsnotepad',
  'microsoft.windowssoundrecorder',
  'microsoft.zunemusic',
])

const windowsUtilityExecutables = new Set([
  'appverif.exe',
  'calc.exe',
  'charmap.exe',
  'cleanmgr.exe',
  'control.exe',
  'dfrgui.exe',
  'livecaptions.exe',
  'magnify.exe',
  'mdsched.exe',
  'msconfig.exe',
  'msinfo32.exe',
  'narrator.exe',
  'notepad.exe',
  'odbcad32.exe',
  'osk.exe',
  'psr.exe',
  'recoverydrive.exe',
  'regedit.exe',
  'snippingtool.exe',
  'taskmgr.exe',
  'voiceaccess.exe',
])

export function isWindowsUtility(path: string, windowsDirectory?: string) {
  const normalized = applicationKey(path)
  if (
    /\\(?:wps office\\[^\\]+\\office6\\ksomisc|windows media player\\wmplayer)\.exe$/.test(
      normalized,
    )
  )
    return true
  const packageName = normalized.match(
    /\\windowsapps\\([^\\_]+)_[^\\]+_8wekyb3d8bbwe\\/,
  )?.[1]
  if (packageName && windowsUtilityPackages.has(packageName)) return true

  const root = windowsDirectory
    ? applicationKey(windowsDirectory)
    : normalized.match(/^[a-z]:\\windows(?=\\)/)?.[0]
  if (!root || !normalized.startsWith(root + '\\')) return false
  const executable = normalized
    .slice(root.length + 1)
    .replace(/^(system32|syswow64)\\/, '')
  return windowsUtilityExecutables.has(executable)
}

export const selectorKey = ({ kind, value }: NetworkSelector) =>
  kind === 'application'
    ? applicationRouteKey(value)
    : value.toLowerCase().replace(/\.$/, '')

export function makeRouteRows(
  kind: RouteKind,
  rules: NetworkRule[],
  connections: Connection[],
  installed: InstalledApplication[] | undefined,
  processes:
    | (RunningApplications & { lastStarts?: Record<string, number> })
    | undefined,
) {
  const rows = new Map<string, RouteRow>()

  function getRow(value?: string | null, processName?: string | null) {
    const selector = value ? { kind, value } : undefined
    const key = selector
      ? selectorKey(selector)
      : '\u0000' + (processName ?? '').toLowerCase()
    let row = rows.get(key)
    if (!row) {
      row = {
        key,
        name: value
          ? kind === 'application'
            ? key === 'openai.codex_2p2nqsd0c76g0'
              ? 'ChatGPT'
              : fileName(value)
            : value
          : processName ||
            (kind === 'application' ? '未识别的应用' : '未识别的域名'),
        selector,
        connections: [],
      }
      rows.set(key, row)
    }
    return row
  }

  for (const rule of rules) {
    if (
      rule.selector.kind === kind &&
      (kind !== 'application' || !isApplicationUninstaller(rule.selector.value))
    )
      getRow(rule.selector.value).rule = rule
  }
  for (const connection of connections) {
    const { processPath, process, host } = connection.metadata
    if (
      kind === 'application' &&
      isApplicationUninstaller(processPath || process || '')
    )
      continue
    const row =
      kind === 'application' ? getRow(processPath, process) : getRow(host)
    row.connections.push(connection)
  }
  if (kind === 'application') {
    for (const app of installed ?? []) {
      if (
        !rows.has(applicationRouteKey(app.path)) &&
        isWindowsUtility(app.path, processes?.windowsDirectory)
      )
        continue
      const row = getRow(app.path)
      row.installed ??= app
      row.selector = { kind, value: row.installed.path }
      row.name = row.installed.name
    }
    const entries = processes?.entries ?? []
    const knownProcessNames = new Set(
      entries.flatMap(({ name, path }) => (path ? [name.toLowerCase()] : [])),
    )
    for (const { name, path, background } of entries) {
      if (isApplicationUninstaller(path || name)) continue
      if (!path && knownProcessNames.has(name.toLowerCase())) continue
      if (
        path &&
        !rows.has(applicationRouteKey(path)) &&
        isWindowsUtility(path, processes?.windowsDirectory)
      )
        continue
      const row = getRow(path, name)
      row.running = true
      row.background ||= background
    }
  }
  const lastStarts = new Map<string, number>()
  if (kind === 'application') {
    for (const [path, startedAt] of Object.entries(
      processes?.lastStarts ?? {},
    )) {
      const key = applicationRouteKey(path)
      lastStarts.set(key, Math.max(lastStarts.get(key) ?? 0, startedAt))
    }
  }
  return [...rows.values()].sort(
    (first, second) =>
      (kind === 'website'
        ? Number(Boolean(second.rule)) - Number(Boolean(first.rule)) ||
          second.connections.length - first.connections.length
        : Number(isRouteRunning(second)) - Number(isRouteRunning(first)) ||
          (lastStarts.get(second.key) ?? 0) -
            (lastStarts.get(first.key) ?? 0)) ||
      first.name.localeCompare(second.name),
  )
}

export function applicationCategory(
  row: RouteRow,
  windowsDirectory?: string,
): ApplicationCategory {
  if (row.installed) return row.installed.system ? 'system' : 'installed'
  return row.background ||
    (windowsDirectory &&
      row.key.startsWith(applicationKey(windowsDirectory) + '\\'))
    ? 'system'
    : 'other'
}
