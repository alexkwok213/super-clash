import type {
  InstalledApplication,
  NetworkRule,
  NetworkSelector,
  RunningApplications,
} from '@/services/bindings'

export type TrafficSelector = Extract<
  NetworkSelector,
  { kind: 'application' | 'website' }
>
export type RouteKind = TrafficSelector['kind']
export type Connection = IConnectionsItem
export type ApplicationCategory = 'installed' | 'system' | 'other'
export type RouteRow = {
  key: string
  name: string
  selector?: TrafficSelector
  rule?: NetworkRule
  groupRule?: NetworkRule
  inheritedRule?: NetworkRule
  connections: Connection[]
  installed?: InstalledApplication
  running?: boolean
  background?: boolean
  members?: RouteRow[]
}

export const fileName = (path: string) =>
  path.split(path.startsWith('/') ? '/' : /[\\/]/).pop() || path

export const isRouteRunning = (row: RouteRow) =>
  Boolean(row.running || row.connections.length)

const isApplicationUninstaller = (path: string) =>
  /^(?:uninst(?:all(?:er)?)?|unins\d+|bcuninstaller)\.exe$/i.test(
    fileName(path),
  )

const applicationKey = (path: string) =>
  path.startsWith('/')
    ? path
    : path
        .replaceAll('/', '\\')
        .replace(/^\\\\\?\\/, '')
        .toLowerCase()

const applicationPath = (path: string) =>
  /^(.+?\.app)\/Contents\//i.exec(path.startsWith('/') ? path : '')?.[1] ?? path

const applicationRouteKey = (path: string) => {
  const normalized = applicationKey(applicationPath(path))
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

type PathAliases = RunningApplications['pathAliases']

function applicationIdentity(path: string, aliases?: PathAliases) {
  const normalized = applicationKey(path)
  let best = ''
  for (const source of Object.keys(aliases ?? {})) {
    if (source.length > best.length && normalized.startsWith(source))
      best = source
  }
  return applicationRouteKey(
    best && aliases
      ? aliases[best] + normalized.slice(best.length)
      : normalized,
  )
}

export const selectorKey = (
  { kind, value }: TrafficSelector,
  aliases?: PathAliases,
) =>
  kind === 'application'
    ? applicationIdentity(value, aliases)
    : value.toLowerCase().replace(/\.$/, '')

export function makeRouteRows(
  kind: RouteKind,
  rules: NetworkRule[],
  connections: Connection[],
  installed: InstalledApplication[] | undefined,
  processes:
    | (RunningApplications & { lastStarts?: Record<string, number> })
    | undefined,
  links: ApplicationLinks = {},
) {
  const rows = new Map<string, RouteRow>()

  function getRow(value?: string | null, processName?: string | null) {
    if (kind === 'application' && value) value = applicationPath(value)
    const selector = value ? { kind, value } : undefined
    const key = selector
      ? selectorKey(selector, processes?.pathAliases)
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
    if (kind === 'application' && rule.selector.kind === 'applicationGroup') {
      getRow(rule.selector.value).groupRule = rule
    }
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
    for (const app of [
      ...(installed ?? []),
      ...(processes?.applications ?? []),
    ]) {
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
    for (const path of Object.keys(processes?.members ?? {})) getRow(path)
    for (const [path, owner] of Object.entries(links)) {
      if (owner && (path.startsWith('/') || /^[a-z]:[\\/].+\.exe$/i.test(path)))
        getRow(path)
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
      const key = applicationIdentity(path, processes?.pathAliases)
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
  if (row.installed)
    return row.installed.system || row.installed.backgroundService
      ? 'system'
      : 'installed'
  return row.background ||
    (windowsDirectory &&
      row.key.startsWith(applicationKey(windowsDirectory) + '\\'))
    ? 'system'
    : 'other'
}

export type ApplicationLinks = Partial<Record<string, string | null>>

export function remapApplicationLinks(
  links: ApplicationLinks,
  aliases?: PathAliases,
): ApplicationLinks {
  if (!aliases) return links
  return Object.fromEntries(
    Object.entries(links).map(([source, target]) => [
      applicationIdentity(source, aliases),
      target ? applicationIdentity(target, aliases) : target,
    ]),
  )
}

export function groupApplications(
  rows: RouteRow[],
  links: ApplicationLinks,
  processes?: RunningApplications,
) {
  const mains = new Map(
    rows
      .filter((row) => row.installed && !links[row.key])
      .map((row) => [row.key, row]),
  )
  const owners = new Map(
    Object.entries(processes?.members ?? {}).map(([path, owner]) => [
      applicationIdentity(path, processes?.pathAliases),
      owner,
    ]),
  )
  const windowsRoot =
    processes?.windowsDirectory &&
    applicationKey(processes.windowsDirectory) + '\\'
  const children = new Map<string, RouteRow[]>()
  const hidden = new Set<string>()
  for (const row of rows) {
    if (!row.selector) continue
    const target = links[row.key]
    if (target === null || (target === undefined && row.installed)) continue
    const path = applicationKey(row.selector.value)
    const owner =
      target ?? owners.get(applicationIdentity(path, processes?.pathAliases))
    const main = owner ? mains.get(owner) : undefined
    if (!main) continue
    if (
      !target &&
      (main.installed?.system || (windowsRoot && path.startsWith(windowsRoot)))
    )
      continue
    const members = children.get(main.key) ?? [main]
    members.push(row)
    children.set(main.key, members)
    hidden.add(row.key)
  }

  return rows
    .filter((row) => !hidden.has(row.key))
    .map((row) => {
      const members = children.get(row.key)
      if (!members)
        return row.groupRule ? { ...row, inheritedRule: row.groupRule } : row
      return {
        ...row,
        inheritedRule: row.groupRule,
        members: members.map((member) => ({
          ...member,
          inheritedRule: row.groupRule,
        })),
        running: members.some(isRouteRunning),
        connections: members.flatMap((member) => member.connections),
      }
    })
    .sort((a, b) => Number(isRouteRunning(b)) - Number(isRouteRunning(a)))
}

export function closedApplicationConnections(
  app: Pick<RouteRow, 'key' | 'members'>,
  history: Connection[],
  aliases?: PathAliases,
) {
  const keys = new Set([app.key, ...(app.members ?? []).map(({ key }) => key)])
  return history
    .filter(
      ({ metadata: { processPath } }) =>
        processPath && keys.has(applicationIdentity(processPath, aliases)),
    )
    .reverse()
}

export function groupConnections(connections: Connection[]) {
  const groups = new Map<string, Connection[]>()
  for (const connection of connections) {
    const { metadata, chains, rule, rulePayload } = connection
    const key = JSON.stringify([
      metadata.host || metadata.destinationIP,
      metadata.processPath || metadata.process,
      metadata.network,
      chains,
      rule,
      rulePayload,
    ])
    const group = groups.get(key)
    if (group) group.push(connection)
    else groups.set(key, [connection])
  }
  return groups
}

export function websiteHost(input: string) {
  const value = input.trim()
  try {
    const url = new URL(value.includes('://') ? value : 'https://' + value)
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return null
    const host = url.hostname.replace(/\.$/, '')
    if (/^\d+(?:\.\d+){3}$/.test(host)) return null
    return host.split('.').every((label) => /^[a-z\d-]{1,63}$/i.test(label))
      ? host
      : null
  } catch {
    return null
  }
}

export function routeSearchText(input: string) {
  const text = input.trim().toLowerCase()
  return text.includes('.') || text.includes('://')
    ? (websiteHost(text) ?? text)
    : text
}

export function connectionRuleLabel({
  rule,
  rulePayload,
  chains,
}: Pick<Connection, 'rule' | 'rulePayload' | 'chains'>) {
  if (/^process/i.test(rule)) return '按应用分流'
  if (/^domain(?:-?suffix)?$/i.test(rule) && rulePayload)
    return `网站规则 · ${rulePayload}`
  if (
    /^and$/i.test(rule) &&
    chains[0] === 'DIRECT' &&
    /ProcessPathRegex,.*Google Chrome.*GeoSite,cn\)/i.test(rulePayload)
  )
    return '国内网站优先直连'
  return null
}
