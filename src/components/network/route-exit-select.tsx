import type { NetworkTarget } from '@/services/bindings'

import {
  availableCustomGroupNodes,
  defaultSmartRouteFor,
  matchingCandidates,
  targetKey,
  targetLabel,
  type RouteOptions,
} from './route-options'

export function ExitSelect({
  name,
  target,
  options: { adapters, proxies, smartCandidates, customGroups },
  disabled,
  onChange,
}: {
  name: string
  target: NetworkTarget | null | undefined
  options: RouteOptions
  disabled?: boolean
  onChange: (target: NetworkTarget | null) => void
}) {
  const automatic = {
    kind: 'smart',
    value: defaultSmartRouteFor(true),
  } as const
  const automaticKey = targetKey(automatic)
  const hasAutomatic =
    matchingCandidates(smartCandidates, automatic.value).length > 0
  const value = target?.kind === 'subscription' ? '' : targetKey(target)
  const missing =
    (target?.kind === 'smart' && value !== automaticKey) ||
    target?.kind === 'adapter' ||
    (target?.kind === 'proxy' && !proxies.includes(target.value))
  return (
    <select
      aria-label={name}
      className="network-route-select"
      disabled={disabled}
      value={value}
      onChange={(event) => {
        const next = event.target.value
        if (next === automaticKey) onChange(automatic)
        else if (!next) onChange(null)
        else if (next === 'direct') onChange({ kind: 'direct' })
        else if (next.startsWith('customGroup:'))
          onChange({
            kind: 'customGroup',
            value: next.slice('customGroup:'.length),
          })
        else if (next.startsWith('proxy:'))
          onChange({ kind: 'proxy', value: next.slice(6) })
      }}
    >
      <option value="">跟随订阅</option>
      <option value="direct">直连</option>
      <option value={automaticKey} disabled={!hasAutomatic}>
        自动最快（全部线路）
      </option>
      {!!customGroups?.length && (
        <optgroup label="我的组合">
          {customGroups.map((group) => (
            <option
              key={group.id}
              value={`customGroup:${group.id}`}
              disabled={!availableCustomGroupNodes(group, smartCandidates)}
            >
              ★ {group.name}
            </option>
          ))}
        </optgroup>
      )}
      {proxies.length > 0 && (
        <optgroup label="订阅代理">
          {proxies.map((proxy) => (
            <option key={proxy} value={'proxy:' + proxy}>
              {proxy}
            </option>
          ))}
        </optgroup>
      )}
      {missing && target && (
        <option value={value} disabled>
          {target.kind === 'adapter' || target.kind === 'smart'
            ? targetLabel(target, adapters) + '（已保存的线路）'
            : targetLabel(target, adapters) + '（已不可用）'}
        </option>
      )}
    </select>
  )
}
