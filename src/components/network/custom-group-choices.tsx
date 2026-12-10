import CheckRounded from '@mui/icons-material/CheckRounded'

import { availableCustomGroupNodes, type RouteOptions } from './route-options'

export function CustomGroupChoices({
  options,
  selectedId,
  onSelect,
}: {
  options: RouteOptions
  selectedId?: string
  onSelect: (id: string) => void
}) {
  if (!options.customGroups?.length) return null
  return (
    <div className="route-policy-strip-popover__section">
      <div className="route-policy-strip-popover__label">我的组合</div>
      {options.customGroups.map((group) => {
        const count = availableCustomGroupNodes(group, options.smartCandidates)
        const selected = selectedId === group.id
        return (
          <button
            key={group.id}
            type="button"
            className="route-policy-strip-popover__item"
            data-selected={selected ? 'true' : undefined}
            disabled={count === 0}
            onClick={() => onSelect(group.id)}
          >
            <span className="route-policy-strip-popover__item-name">
              {selected && <CheckRounded />}
              <span>
                {group.strategy === 'urlTest' ? '⚡' : '↕'} {group.name}
              </span>
            </span>
            <span>{count > 0 ? `${count} 条` : '当前订阅无可用节点'}</span>
          </button>
        )
      })}
    </div>
  )
}
