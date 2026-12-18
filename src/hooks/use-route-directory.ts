import { useMemo } from 'react'

import {
  groupApplications,
  makeRouteRows,
  remapApplicationLinks,
  type ApplicationLinks,
  type Connection,
  type RouteRow,
} from '@/components/network/network-route-rows'
import {
  DEFAULT_ROUTING_DEFAULTS,
  countExits,
  lineLabel,
} from '@/components/network/route-options'
import { enrichApplicationRows } from '@/components/network/routing-view-model'
import type { RouteAdapter } from '@/services/bindings'
import {
  installedApplicationsQuery,
  networkRoutesQuery,
  runningApplicationsQuery,
  useOptimisticNetworkRules,
} from '@/services/network-routes'
import { useQuery } from '@/services/query-client'

import { useConnectionData } from './use-connection-data'

const NO_CONNECTIONS: Connection[] = []
const NO_APPLICATION_LINKS: ApplicationLinks = {}

export function summarizeActivity(row: RouteRow, adapters: RouteAdapter[]) {
  const exits = countExits(row.connections)
  const summary = exits
    .slice(0, 2)
    .map(
      ([line, count]) =>
        `${line ? lineLabel(line, adapters) : '未知出口'} ${count} 条`,
    )
  if (exits.length > 2) summary.push(`另有 ${exits.length - 2} 个出口`)
  return summary.join('  ·  ')
}

export function useRouteDirectory(pageVisible: boolean) {
  const { data: routesData } = useQuery({
    ...networkRoutesQuery,
    refetchInterval: pageVisible ? 2500 : false,
  })
  const { data: installedApps, isPending: installedAppsLoading } = useQuery(
    installedApplicationsQuery,
  )
  const { data: processes } = useQuery({
    ...runningApplicationsQuery,
    refetchInterval: pageVisible ? 2500 : false,
  })
  const { response: connectionResponse } = useConnectionData({
    enabled: pageVisible,
  })
  const connections =
    connectionResponse.data?.activeConnections ?? NO_CONNECTIONS
  const { effectiveRules } = useOptimisticNetworkRules(routesData?.rules)
  const adapters = useMemo(
    () => (routesData?.adapters ?? []).filter((item) => !item.clashTunnel),
    [routesData?.adapters],
  )
  const links = useMemo(
    () =>
      remapApplicationLinks(
        routesData?.application_links ?? NO_APPLICATION_LINKS,
        processes?.pathAliases,
      ),
    [routesData?.application_links, processes?.pathAliases],
  )
  const routingDefaults = useMemo(
    () => ({ ...DEFAULT_ROUTING_DEFAULTS, ...routesData?.routing_defaults }),
    [routesData?.routing_defaults],
  )
  const appCards = useMemo(() => {
    const rows = makeRouteRows(
      'application',
      effectiveRules,
      connections,
      installedApps,
      processes,
      links,
    )
    return enrichApplicationRows(
      groupApplications(rows, links, processes),
      routesData?.presets,
      routingDefaults,
      routesData?.app_region_overrides,
      routesData?.resolved_smart_rules,
    )
  }, [
    effectiveRules,
    connections,
    installedApps,
    processes,
    links,
    routesData?.presets,
    routingDefaults,
    routesData?.app_region_overrides,
    routesData?.resolved_smart_rules,
  ])

  return {
    appCards,
    closedConnections: connectionResponse.data.closedConnections,
    pathAliases: processes?.pathAliases,
    adapters,
    installedAppsLoading,
    connections,
    routesData,
    effectiveRules,
    routingDefaults,
  }
}
