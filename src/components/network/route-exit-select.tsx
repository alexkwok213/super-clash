import type { NetworkTarget } from '@/services/bindings'

import { targetKey, targetLabel, type RouteOptions } from './route-options'

export function ExitSelect({
  name,
  target,
  options: { adapters, proxies },
  disabled,
  onChange,
}: {
  name: string
  target: NetworkTarget | null | undefined
  options: RouteOptions
  disabled?: boolean
  onChange: (target: NetworkTarget | null) => void
}) {
  const value = target?.kind === 'subscription' ? '' : targetKey(target)
  const missing =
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
        if (!next) onChange(null)
        else if (next === 'direct') onChange({ kind: 'direct' })
        else if (next.startsWith('proxy:'))
          onChange({ kind: 'proxy', value: next.slice(6) })
      }}
    >
      <option value="">跟随订阅</option>
      <option value="direct">直连</option>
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
          {target.kind === 'adapter'
            ? targetLabel(target, adapters) + '（已保存的线路）'
            : targetLabel(target, adapters) + '（已不可用）'}
        </option>
      )}
    </select>
  )
}
