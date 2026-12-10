import type { NetworkTarget } from '@/services/bindings'

import {
  availableCustomGroupNodes,
  smartRegionOptions,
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
  const automatic = smartRegionOptions(smartCandidates, {
    probe: 'website',
    region: target?.kind === 'smart' ? target.value.region : 'any',
  }).map(({ region, count }) => ({
    count,
    target: { kind: 'smart', value: { probe: 'website', region } } as const,
  }))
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
        const smart = automatic.find(
          (option) => targetKey(option.target) === next,
        )?.target
        if (smart) onChange(smart)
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
      <optgroup label="智能选线 · 按本站延迟">
        {automatic.map(({ target: option, count }) => (
          <option
            key={option.value.region}
            value={targetKey(option)}
            disabled={!count}
          >
            {targetLabel(option, adapters)}（{count} 条）
          </option>
        ))}
      </optgroup>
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
          {target.kind === 'adapter'
            ? targetLabel(target, adapters) + '（已保存的线路）'
            : targetLabel(target, adapters) + '（已不可用）'}
        </option>
      )}
    </select>
  )
}
