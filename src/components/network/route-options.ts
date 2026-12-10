import type {
  CustomSmartGroup,
  NetworkRule,
  NetworkTarget,
  RouteAdapter,
  RoutingDefaults,
  SmartCandidate,
  SmartRoute,
} from '@/services/bindings'
import type { InteractableProxyMember, ProxyViewV1 } from '@/types/proxy-view'

export const DEFAULT_ROUTING_DEFAULTS: Required<RoutingDefaults> = {
  defaultSmartRegion: 'us',
  defaultSmartProbe: 'web',
  autoAiProbe: true,
  defaultAiRegion: 'us',
  smartRegionFallback: true,
  presetDomesticAppsDirect: true,
  presetDomesticWebsitesDirect: true,
  presetAiSmart: true,
  presetOverseasIndependentSmart: false,
  systemBackgroundDefault: 'direct',
  autoCloseTargetConnections: true,
}

export type RouteOptions = {
  adapters: RouteAdapter[]
  proxies: string[]
  smartCandidates: SmartCandidate[]
  customGroups?: CustomSmartGroup[]
  customGroupNames?: Record<string, string | undefined>
}

export const applicationPolicies = {
  subscription: '跟随订阅',
  direct: '直连',
  custom: '自选线路',
  smart: '智能选线',
} as const

const regionNames = new Intl.DisplayNames(['zh-CN'], { type: 'region' })

export function smartRegionLabel(region: string) {
  if (region === 'any') return '不限地区'
  if (region === 'noHk') return '排除香港'
  if (region === 'hk') return '仅香港'
  if (region === 'mo') return '仅澳门'
  if (region === 'tw') return '仅台湾'
  if (!/^[a-z]{2}$/.test(region)) return '未知地区'
  return '仅' + regionNames.of(region.toUpperCase())
}

export const smartProbes = {
  web: '日常上网',
  chatgpt: 'ChatGPT / Codex',
  claude: 'Claude',
  gemini: 'Gemini',
  website: '本站',
}

export function matchingCandidates(
  nodes: SmartCandidate[],
  { region, probe }: SmartRoute,
) {
  return nodes.filter(
    (node) =>
      (probe === 'web' || probe === 'website' || node.ai) &&
      (region === 'any' ||
        (region === 'noHk'
          ? node.region != null && node.region !== 'hk'
          : node.region === region)),
  )
}

export function smartRegionOptions(nodes: SmartCandidate[], route: SmartRoute) {
  const eligible = matchingCandidates(nodes, { ...route, region: 'any' })
  const totals = new Map<string, number>([
    ['any', eligible.length],
    ['noHk', 0],
  ])
  for (const node of eligible) {
    if (!node.region) continue
    totals.set(node.region, (totals.get(node.region) ?? 0) + 1)
    if (node.region !== 'hk') totals.set('noHk', (totals.get('noHk') ?? 0) + 1)
  }
  if (!totals.has(route.region)) totals.set(route.region, 0)
  return Array.from(totals, ([region, count]) => ({ region, count }))
}

export type ApplicationPolicy = keyof typeof applicationPolicies

export function applicationPolicy(
  rule?: NetworkRule,
  defaultDirect = false,
): ApplicationPolicy {
  if (!rule) return defaultDirect ? 'direct' : 'subscription'
  if (rule.target.kind === 'smart' || rule.target.kind === 'customGroup')
    return 'smart'
  if (rule.target.kind === 'subscription') return 'subscription'
  return rule.target.kind === 'direct' && rule.fallbacks == null
    ? 'direct'
    : 'custom'
}

export const targetKey = (target: NetworkTarget | null | undefined) => {
  if (!target) return ''
  if (target.kind === 'smart')
    return 'smart:' + target.value.probe + ':' + target.value.region
  return 'value' in target ? target.kind + ':' + target.value : target.kind
}

export function targetLabel(
  target: NetworkTarget,
  adapters: RouteAdapter[],
  customGroups?: CustomSmartGroup[],
) {
  if (target.kind === 'customGroup') {
    const group = customGroups?.find(({ id }) => id === target.value)
    return group ? `★ ${group.name}` : '我的组合'
  }
  if (target.kind === 'smart')
    return (
      smartProbes[target.value.probe] +
      '最快 · ' +
      smartRegionLabel(target.value.region)
    )
  if (target.kind === 'direct') return '直连'
  if (target.kind === 'subscription') return '跟随订阅'
  if (target.kind === 'proxy') return target.value
  return adapters.find(({ id }) => id === target.value)?.name ?? '网卡不可用'
}

export type RouteMeasurements = {
  members: ReadonlyMap<string, InteractableProxyMember>
  testUrl: string | undefined
  timeout: number
}

export const isApplicationRouteGroup = (name: string) =>
  name.startsWith('super-clash-app-routes-')

export function routeMembers(view: ProxyViewV1 | undefined) {
  const members = new Map<string, InteractableProxyMember>()
  if (!view) return members

  const ambiguous = new Set<string>()
  for (const node of Object.values(view.records)) {
    if (node.source.kind !== 'provider') continue
    if (members.has(node.name)) ambiguous.add(node.name)
    members.set(node.name, {
      kind: 'node',
      ref: { kind: 'node', name: node.name, recordId: node.recordId },
      node,
    })
  }
  for (const name of ambiguous) members.delete(name)
  for (const node of Object.values(view.records)) {
    if (node.source.kind !== 'core') continue
    members.set(node.name, {
      kind: 'node',
      ref: { kind: 'node', name: node.name, recordId: node.recordId },
      node,
    })
  }
  for (const group of view.groups) {
    members.set(group.name, {
      kind: 'group',
      ref: { kind: 'group', name: group.name },
      group,
    })
  }
  return members
}

const adapterPrefix = (id: string) =>
  'super-clash-adapter-' + id.replace(/[{}]/g, '')

function isAdapterLine(name: string, id: string) {
  const prefix = adapterPrefix(id)
  return name === prefix || name.startsWith(prefix + '-')
}

export function lineLabel(name: string, adapters: RouteAdapter[]) {
  if (name === 'DIRECT') return '直连'
  const smart = localizeSmartGroupName(name)
  if (smart) return smart
  return adapters.find(({ id }) => isAdapterLine(name, id))?.name ?? name
}

export function targetLineName(
  target: NetworkTarget,
  members: RouteMeasurements['members'],
) {
  if (target.kind === 'direct') return 'DIRECT'
  if (
    target.kind === 'subscription' ||
    target.kind === 'smart' ||
    target.kind === 'customGroup'
  )
    return undefined
  if (target.kind === 'proxy') return target.value
  return Array.from(members.keys()).find((name) =>
    isAdapterLine(name, target.value),
  )
}

const COMPACT_SMART_REGIONS: Record<string, string> = {
  any: '全球',
  noHk: '非港',
  hk: '香港',
  mo: '澳门',
  tw: '台湾',
  us: '美国',
  jp: '日本',
  sg: '新加坡',
  kr: '韩国',
  gb: '英国',
  de: '德国',
}

const COMPACT_SMART_PROBES: Record<SmartRoute['probe'], string> = {
  web: '智能',
  website: '智能',
  chatgpt: 'GPT',
  claude: 'Claude',
  gemini: 'Gemini',
}

export function compactSmartLabel(route: SmartRoute): string {
  const prefix = COMPACT_SMART_PROBES[route.probe] ?? '智能'
  const shortRegion =
    COMPACT_SMART_REGIONS[route.region] ??
    smartRegionLabel(route.region).replace(/^仅/, '')
  return `${prefix}·${shortRegion}`
}

const SMART_GROUP_SERVICES: Record<string, SmartRoute['probe']> = {
  Web: 'web',
  ChatGPT: 'chatgpt',
  Claude: 'claude',
  Gemini: 'gemini',
  Website: 'website',
}

const LOCALIZED_SMART_PREFIX: Record<SmartRoute['probe'], string> = {
  web: '智能',
  website: '智能',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
}

export const isCustomSmartGroupName = (name: string) =>
  name.startsWith('Custom · ') && name.length > 'Custom · '.length

export const isSmartGroupName = (name: string) =>
  name.startsWith('Smart · ') || isCustomSmartGroupName(name)

export function compactCustomGroupLabel(name: string) {
  const characters = Array.from(`★ ${name}`)
  return characters.length <= 7
    ? characters.join('')
    : `${characters.slice(0, 6).join('')}…`
}

export function availableCustomGroupNodes(
  group: CustomSmartGroup,
  nodes: SmartCandidate[],
) {
  const names = new Set(nodes.map(({ name }) => name))
  return group.proxies.filter((name) => names.has(name)).length
}

export function localizeSmartGroupName(name: string): string | null {
  if (isCustomSmartGroupName(name)) return `★ ${name.slice('Custom · '.length)}`
  if (!name.startsWith('Smart · ')) return null
  const parts = name.slice('Smart · '.length).split(' · ')
  if (parts.length !== 2) return null
  const [service, regionLabel] = parts
  const probe = SMART_GROUP_SERVICES[service]
  if (!probe) return null

  let region: string
  if (regionLabel === 'All') {
    region = 'any'
  } else if (regionLabel === 'Exclude HK') {
    region = 'noHk'
  } else {
    const match = /^([A-Za-z]{2}) only$/.exec(regionLabel)
    if (!match) return null
    region = match[1].toLowerCase()
  }

  return `${LOCALIZED_SMART_PREFIX[probe]} · ${smartRegionLabel(region)}`
}

export function smartTargetKey(route: SmartRoute): string {
  return `smart:${route.probe}:${route.region}:${Boolean(route.allowFallback)}`
}

function isAiProbe(probe: SmartRoute['probe']): boolean {
  return probe === 'chatgpt' || probe === 'claude' || probe === 'gemini'
}

export function resolveProbeSwitchRegion(
  candidates: SmartCandidate[],
  currentRegion: string,
  nextProbe: SmartRoute['probe'],
  defaults: RoutingDefaults,
): string {
  const directMatches = matchingCandidates(candidates, {
    probe: nextProbe,
    region: currentRegion,
  })
  if (directMatches.length > 0) return currentRegion

  const preferredFallbackRegion = isAiProbe(nextProbe)
    ? defaults.defaultAiRegion || DEFAULT_ROUTING_DEFAULTS.defaultAiRegion
    : defaults.defaultSmartRegion || DEFAULT_ROUTING_DEFAULTS.defaultSmartRegion

  return (
    [preferredFallbackRegion, 'noHk', 'any'].find(
      (region) =>
        matchingCandidates(candidates, {
          probe: nextProbe,
          region,
        }).length > 0,
    ) ?? currentRegion
  )
}

function detectAiProbe(
  name: string,
  path?: string,
  probeHint?: SmartRoute['probe'],
): 'chatgpt' | 'claude' | 'gemini' | undefined {
  if (probeHint) {
    return isAiProbe(probeHint)
      ? (probeHint as 'chatgpt' | 'claude' | 'gemini')
      : undefined
  }
  const leaf = path ? (path.split(/[\\/]/).pop() ?? '') : ''
  const subject = `${name} ${leaf}`
  if (/chatgpt|codex|openai/i.test(subject)) return 'chatgpt'
  if (/claude/i.test(subject)) return 'claude'
  if (/gemini|antigravity/i.test(subject)) return 'gemini'
  return undefined
}

export function defaultSmartRouteFor({
  name,
  path,
  isWebsite = false,
  isAi = false,
  probeHint,
  defaults,
}: {
  name: string
  path?: string
  isWebsite?: boolean
  isAi?: boolean
  probeHint?: SmartRoute['probe']
  defaults: RoutingDefaults
  candidates?: SmartCandidate[]
}): SmartRoute {
  const autoAiProbe =
    defaults.autoAiProbe ?? DEFAULT_ROUTING_DEFAULTS.autoAiProbe
  const defaultAiRegion =
    defaults.defaultAiRegion || DEFAULT_ROUTING_DEFAULTS.defaultAiRegion
  const defaultSmartRegion =
    defaults.defaultSmartRegion || DEFAULT_ROUTING_DEFAULTS.defaultSmartRegion
  const defaultSmartProbe =
    defaults.defaultSmartProbe ?? DEFAULT_ROUTING_DEFAULTS.defaultSmartProbe
  const smartRegionFallback =
    defaults.smartRegionFallback ?? DEFAULT_ROUTING_DEFAULTS.smartRegionFallback

  const aiProbe = autoAiProbe ? detectAiProbe(name, path, probeHint) : undefined
  if (aiProbe) {
    return {
      probe: aiProbe,
      region: defaultAiRegion,
      allowFallback: smartRegionFallback,
    }
  }

  const probe = isWebsite
    ? 'website'
    : defaultSmartProbe === 'website'
      ? 'web'
      : defaultSmartProbe
  const region = isAi || isAiProbe(probe) ? defaultAiRegion : defaultSmartRegion
  return {
    probe,
    region,
    allowFallback: smartRegionFallback,
  }
}

export function compactProxyLabel(name: string, maxChars = 10): string {
  const display =
    name === 'DIRECT' ? '直连' : (localizeSmartGroupName(name) ?? name.trim())
  const units = display.match(/[\u{1F1E6}-\u{1F1FF}]{2}|./gu) ?? []
  if (units.length <= maxChars) return display
  return `${units.slice(0, maxChars).join('').trimEnd()}…`
}
