import type {
  NetworkRule,
  NetworkTarget,
  RouteAdapter,
} from '@/services/bindings'
import type { InteractableProxyMember, ProxyViewV1 } from '@/types/proxy-view'

export type RouteOptions = {
  adapters: RouteAdapter[]
  proxies: string[]
}

export const applicationPolicies = {
  custom: '自定义路线',
  subscription: '跟随订阅',
  direct: '直连',
} as const

export type ApplicationPolicy = keyof typeof applicationPolicies

export function applicationPolicy(
  rule?: NetworkRule,
  defaultDirect = false,
): ApplicationPolicy {
  if (!rule) return defaultDirect ? 'direct' : 'subscription'
  if (rule.target.kind === 'subscription') return 'subscription'
  return rule.target.kind === 'direct' && rule.fallbacks == null
    ? 'direct'
    : 'custom'
}

export const targetKey = (target: NetworkTarget | null | undefined) => {
  if (!target) return ''
  return 'value' in target ? target.kind + ':' + target.value : target.kind
}

export function targetLabel(target: NetworkTarget, adapters: RouteAdapter[]) {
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
  if (target.kind === 'subscription') return undefined
  if (target.kind === 'proxy') return target.value
  return Array.from(members.keys()).find((name) =>
    isAdapterLine(name, target.value),
  )
}
