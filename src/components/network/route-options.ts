import type {
  NetworkRule,
  NetworkTarget,
  RouteAdapter,
  SmartCandidate,
  SmartRoute,
} from '@/services/bindings'
import type { InteractableProxyMember, ProxyViewV1 } from '@/types/proxy-view'

export type RouteOptions = {
  adapters: RouteAdapter[]
  proxies: string[]
  smartCandidates: SmartCandidate[]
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
  if (rule.target.kind === 'smart') return 'smart'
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

export function targetLabel(target: NetworkTarget, adapters: RouteAdapter[]) {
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
  return adapters.find(({ id }) => isAdapterLine(name, id))?.name ?? name
}

export function targetLineName(
  target: NetworkTarget,
  members: RouteMeasurements['members'],
) {
  if (target.kind === 'direct') return 'DIRECT'
  if (target.kind === 'subscription' || target.kind === 'smart')
    return undefined
  if (target.kind === 'proxy') return target.value
  return Array.from(members.keys()).find((name) =>
    isAdapterLine(name, target.value),
  )
}
