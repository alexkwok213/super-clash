import CheckRounded from '@mui/icons-material/CheckRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import { useState } from 'react'

import { LineLatency } from './route-line'
import type { RouteMeasurements, RouteOptions } from './route-options'

export function ProxyRouteChoices({
  options,
  measurements,
  selectedProxy,
  autoFocus = true,
  onSelect,
}: {
  options: RouteOptions
  measurements: RouteMeasurements
  selectedProxy?: string
  autoFocus?: boolean
  onSelect: (proxy: string) => void
}) {
  const [search, setSearch] = useState('')

  const normalizedSearch = search.trim().toLowerCase()
  const groupProxies: string[] = []
  const nodeProxies: string[] = []
  for (const proxyName of options.proxies) {
    const member = measurements.members.get(proxyName)
    const nowName = member?.kind === 'group' ? member.group.now : undefined
    if (
      normalizedSearch &&
      !proxyName.toLowerCase().includes(normalizedSearch) &&
      !(nowName && nowName.toLowerCase().includes(normalizedSearch))
    ) {
      continue
    }
    if (member?.kind === 'group') groupProxies.push(proxyName)
    else nodeProxies.push(proxyName)
  }

  const renderProxyItem = (proxyName: string) => {
    const member = measurements.members.get(proxyName)
    const line =
      member?.kind === 'group' ? member.group.now || proxyName : proxyName
    const selected = selectedProxy === proxyName

    return (
      <button
        key={proxyName}
        type="button"
        className="route-policy-strip-popover__item"
        data-selected={selected ? 'true' : undefined}
        title={proxyName}
        onClick={() => onSelect(proxyName)}
      >
        <span className="route-policy-strip-popover__item-name">
          {selected && <CheckRounded />}
          <span>{proxyName}</span>
        </span>
        <LineLatency line={line} measurements={measurements} probe={false} />
      </button>
    )
  }

  return (
    <>
      <div className="route-policy-strip-popover__search">
        <SearchRounded />
        <input
          type="search"
          autoFocus={autoFocus}
          placeholder="搜索节点或代理组…"
          aria-label="搜索线路"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="route-policy-strip-popover__list">
        {groupProxies.length > 0 && (
          <>
            <div className="route-policy-strip-popover__group-label">
              代理组
            </div>
            {groupProxies.map(renderProxyItem)}
          </>
        )}
        {nodeProxies.length > 0 && (
          <>
            {groupProxies.length > 0 && (
              <div className="route-policy-strip-popover__group-label">
                节点
              </div>
            )}
            {nodeProxies.map(renderProxyItem)}
          </>
        )}
        {groupProxies.length === 0 && nodeProxies.length === 0 && (
          <div className="route-policy-strip-popover__empty">
            {options.proxies.length
              ? '没有匹配的线路'
              : '暂无可用线路，请先加载订阅'}
          </div>
        )}
      </div>
    </>
  )
}
