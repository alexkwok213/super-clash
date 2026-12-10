import CheckRounded from '@mui/icons-material/CheckRounded'
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import { Popover, Tooltip } from '@mui/material'
import { type MouseEvent, useState } from 'react'

import type {
  NetworkTarget,
  RoutingDefaults,
  SmartRoute,
} from '@/services/bindings'

import { CustomGroupChoices } from './custom-group-choices'
import { LineLatency } from './route-line'
import {
  type ApplicationPolicy,
  availableCustomGroupNodes,
  compactCustomGroupLabel,
  compactProxyLabel,
  compactSmartLabel,
  defaultSmartRouteFor,
  matchingCandidates,
  resolveProbeSwitchRegion,
  type RouteMeasurements,
  type RouteOptions,
  smartProbes,
  smartRegionLabel,
  smartRegionOptions,
  targetLabel,
} from './route-options'
import './route-policy-strip.scss'

const QUICK_SMART_REGIONS = ['us', 'noHk', 'any', 'jp', 'sg'] as const
const QUICK_SMART_REGION_SET = new Set<string>(QUICK_SMART_REGIONS)

const BASE_PROBE_CHIPS: readonly {
  value: SmartRoute['probe']
  label: string
}[] = [
  { value: 'web', label: '日常' },
  { value: 'chatgpt', label: 'ChatGPT' },
  { value: 'claude', label: 'Claude' },
  { value: 'gemini', label: 'Gemini' },
]

export interface RoutePolicyStripProps {
  label: string
  policy: ApplicationPolicy
  target?: NetworkTarget | null
  isPreset?: boolean
  fallbackCount?: number
  resolvedFallbackNote?: string
  disabled?: boolean
  compact?: boolean
  isWebsite?: boolean
  isAi?: boolean
  probeHint?: SmartRoute['probe']
  defaults: RoutingDefaults
  options: RouteOptions
  measurements: RouteMeasurements
  onSelectTarget: (target: NetworkTarget | null) => void
  onRestorePreset?: () => void
  onOpenAdvanced?: () => void
  onOpenWorkbench: () => void
}

type StripMenu = {
  kind: 'smart' | 'custom'
  anchorEl: HTMLElement
}

export function RoutePolicyStrip(props: RoutePolicyStripProps) {
  const {
    label,
    policy,
    target = null,
    isPreset = false,
    fallbackCount = 0,
    resolvedFallbackNote,
    disabled = false,
    compact = false,
    isWebsite = false,
    isAi = false,
    probeHint,
    defaults,
    options,
    measurements,
    onSelectTarget,
    onRestorePreset,
    onOpenAdvanced,
    onOpenWorkbench,
  } = props

  const [menu, setMenu] = useState<StripMenu | null>(null)
  const [search, setSearch] = useState('')

  const defaultSmart = defaultSmartRouteFor({
    name: label,
    isWebsite,
    isAi,
    probeHint,
    defaults,
    candidates: options.smartCandidates,
  })
  const activeSmart =
    policy === 'smart' && target?.kind === 'smart' ? target.value : defaultSmart

  const activeSmartMatches = matchingCandidates(
    options.smartCandidates,
    activeSmart,
  )
  const regionOptions = smartRegionOptions(options.smartCandidates, activeSmart)
  const regionCountMap = new Map(
    regionOptions.map(({ region, count }) => [region, count]),
  )
  const extraRegions = regionOptions.filter(
    ({ region, count }) =>
      !QUICK_SMART_REGION_SET.has(region) &&
      (count > 0 || region === activeSmart.region),
  )

  const probeChips = isWebsite
    ? [
        BASE_PROBE_CHIPS[0],
        { value: 'website' as const, label: '本站' },
        ...BASE_PROBE_CHIPS.slice(1),
      ]
    : BASE_PROBE_CHIPS

  const directTooltip =
    policy === 'direct'
      ? isPreset
        ? '当前命中内置预设：直连（点击可手动固定）'
        : '已设为直连'
      : '点击切换为直连'

  const subscriptionTooltip =
    policy === 'subscription'
      ? isPreset
        ? '当前命中内置预设：跟随订阅'
        : '跟随订阅主出口'
      : '点击切换为跟随订阅'

  const activeCustomId =
    target?.kind === 'customGroup' ? target.value : undefined
  const activeCustom = options.customGroups?.find(
    ({ id }) => id === activeCustomId,
  )
  const smartTooltip = activeCustom
    ? `★ ${activeCustom.name} · ${availableCustomGroupNodes(activeCustom, options.smartCandidates) || '当前订阅无可用节点'}`
    : policy === 'smart'
      ? [
          `${smartProbes[activeSmart.probe]}最快 · ${smartRegionLabel(activeSmart.region)}（可用 ${activeSmartMatches.length} 条）${isPreset ? ' · 内置预设' : ''}`,
          resolvedFallbackNote,
          '点击调整地区或测速用途',
        ]
          .filter(Boolean)
          .join('\n')
      : '选择智能线路或我的组合'

  const customDisplay =
    policy === 'custom'
      ? target?.kind === 'proxy'
        ? compactProxyLabel(target.value, compact ? 8 : 10)
        : target?.kind === 'direct'
          ? '直连'
          : target?.kind === 'adapter'
            ? compactProxyLabel(
                targetLabel(target, options.adapters),
                compact ? 8 : 10,
              )
            : '自选'
      : '自选'

  const customTooltip =
    policy === 'custom'
      ? `${target ? targetLabel(target, options.adapters) : '自选线路'}${fallbackCount > 0 ? ` · 含 ${fallbackCount} 条备用线路` : ''}${isPreset ? ' · 内置预设' : ''}\n点击更换节点或配置备用线路`
      : '选择指定节点、代理组或备用线路'

  const handleSmartClick = (event: MouseEvent<HTMLButtonElement>) => {
    const anchorEl = event.currentTarget
    setMenu((current) =>
      current?.kind === 'smart' ? null : { kind: 'smart', anchorEl },
    )
  }

  const handleCustomClick = (event: MouseEvent<HTMLButtonElement>) => {
    const anchorEl = event.currentTarget
    setSearch('')
    setMenu((current) =>
      current?.kind === 'custom' ? null : { kind: 'custom', anchorEl },
    )
  }

  const selectSmartRoute = (next: SmartRoute) => {
    setMenu(null)
    onSelectTarget({
      kind: 'smart',
      value: { ...next, allowFallback: false },
    })
  }

  const selectSmartProbe = (nextProbe: SmartRoute['probe']) => {
    const nextRegion = resolveProbeSwitchRegion(
      options.smartCandidates,
      activeSmart.region,
      nextProbe,
      defaults,
    )
    selectSmartRoute({ probe: nextProbe, region: nextRegion })
  }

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
  const selectedProxy = target?.kind === 'proxy' ? target.value : undefined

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
        onClick={() => {
          setMenu(null)
          onSelectTarget({ kind: 'proxy', value: proxyName })
        }}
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
      <div
        className="route-policy-strip"
        role="group"
        aria-label={`${label} 线路策略`}
        data-compact={compact ? 'true' : undefined}
      >
        <Tooltip title={directTooltip} arrow enterDelay={350}>
          <span
            className="route-policy-strip__slot"
            data-policy="direct"
            data-active={policy === 'direct' ? 'true' : undefined}
          >
            <button
              type="button"
              className="route-policy-strip__btn"
              data-policy="direct"
              data-active={policy === 'direct' ? 'true' : undefined}
              data-preset={policy === 'direct' && isPreset ? 'true' : undefined}
              aria-pressed={policy === 'direct'}
              disabled={disabled}
              onClick={() => {
                setMenu(null)
                onSelectTarget({ kind: 'direct' })
              }}
            >
              <span className="route-policy-strip__text">直连</span>
            </button>
          </span>
        </Tooltip>

        <Tooltip title={subscriptionTooltip} arrow enterDelay={350}>
          <span
            className="route-policy-strip__slot"
            data-policy="subscription"
            data-active={policy === 'subscription' ? 'true' : undefined}
          >
            <button
              type="button"
              className="route-policy-strip__btn"
              data-policy="subscription"
              data-active={policy === 'subscription' ? 'true' : undefined}
              data-preset={
                policy === 'subscription' && isPreset ? 'true' : undefined
              }
              aria-pressed={policy === 'subscription'}
              disabled={disabled}
              onClick={() => {
                setMenu(null)
                onSelectTarget({ kind: 'subscription' })
              }}
            >
              <span className="route-policy-strip__text">订阅</span>
            </button>
          </span>
        </Tooltip>

        <Tooltip title={smartTooltip} arrow enterDelay={350}>
          <span
            className="route-policy-strip__slot"
            data-policy="smart"
            data-active={policy === 'smart' ? 'true' : undefined}
          >
            <button
              type="button"
              className="route-policy-strip__btn"
              data-policy="smart"
              data-active={policy === 'smart' ? 'true' : undefined}
              data-preset={policy === 'smart' && isPreset ? 'true' : undefined}
              aria-pressed={policy === 'smart'}
              aria-haspopup="dialog"
              aria-expanded={menu?.kind === 'smart' ? true : undefined}
              disabled={disabled}
              onClick={handleSmartClick}
            >
              <span className="route-policy-strip__text">
                {activeCustom
                  ? compactCustomGroupLabel(activeCustom.name)
                  : policy === 'smart'
                    ? compactSmartLabel(activeSmart)
                    : '智能'}
              </span>
              {policy === 'smart' && (
                <ExpandMoreRounded className="route-policy-strip__caret" />
              )}
            </button>
          </span>
        </Tooltip>

        <Tooltip title={customTooltip} arrow enterDelay={350}>
          <span
            className="route-policy-strip__slot"
            data-policy="custom"
            data-active={policy === 'custom' ? 'true' : undefined}
          >
            <button
              type="button"
              className="route-policy-strip__btn"
              data-policy="custom"
              data-active={policy === 'custom' ? 'true' : undefined}
              data-preset={policy === 'custom' && isPreset ? 'true' : undefined}
              aria-pressed={policy === 'custom'}
              aria-haspopup="dialog"
              aria-expanded={menu?.kind === 'custom' ? true : undefined}
              disabled={disabled}
              onClick={handleCustomClick}
            >
              <span className="route-policy-strip__text">{customDisplay}</span>
              {policy === 'custom' && fallbackCount > 0 && (
                <span className="route-policy-strip__badge">
                  +{fallbackCount}
                </span>
              )}
            </button>
          </span>
        </Tooltip>
      </div>

      <Popover
        open={Boolean(menu) && !disabled}
        anchorEl={menu?.anchorEl ?? null}
        onClose={() => setMenu(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{
          paper: {
            className:
              menu?.kind === 'smart'
                ? 'route-policy-strip-popover route-policy-strip-popover--smart'
                : 'route-policy-strip-popover route-policy-strip-popover--custom',
          },
        }}
      >
        {menu?.kind === 'smart' && (
          <>
            <CustomGroupChoices
              options={options}
              selectedId={activeCustomId}
              onSelect={(id) => {
                setMenu(null)
                onSelectTarget({ kind: 'customGroup', value: id })
              }}
            />
            {(policy !== 'smart' || activeCustomId) && (
              <button
                type="button"
                className="route-policy-strip-popover__footer-btn"
                onClick={() => {
                  setMenu(null)
                  onSelectTarget({ kind: 'smart', value: defaultSmart })
                }}
              >
                使用默认智能
              </button>
            )}
            {resolvedFallbackNote && (
              <div className="route-policy-strip-popover__note">
                {resolvedFallbackNote}
              </div>
            )}

            <div className="route-policy-strip-popover__section">
              <div className="route-policy-strip-popover__label">地区偏好</div>
              <div className="route-policy-strip-popover__chips">
                {QUICK_SMART_REGIONS.map((region) => {
                  const count = regionCountMap.get(region) ?? 0
                  const selected =
                    !activeCustomId &&
                    policy === 'smart' &&
                    activeSmart.region === region
                  return (
                    <button
                      key={region}
                      type="button"
                      className="route-policy-strip-popover__chip"
                      data-selected={selected ? 'true' : undefined}
                      disabled={count === 0 && !selected}
                      onClick={() =>
                        selectSmartRoute({ ...activeSmart, region })
                      }
                    >
                      {smartRegionLabel(region)}
                      <span>{count}</span>
                    </button>
                  )
                })}
              </div>
              {extraRegions.length > 0 && (
                <select
                  className="route-policy-strip-popover__select"
                  aria-label="更多地区"
                  value={
                    QUICK_SMART_REGION_SET.has(activeSmart.region)
                      ? ''
                      : activeSmart.region
                  }
                  onChange={(event) => {
                    const region = event.target.value
                    if (region) selectSmartRoute({ ...activeSmart, region })
                  }}
                >
                  <option value="">更多地区…</option>
                  {extraRegions.map(({ region, count }) => (
                    <option
                      key={region}
                      value={region}
                      disabled={count === 0 && region !== activeSmart.region}
                    >
                      {smartRegionLabel(region)}（{count} 条）
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="route-policy-strip-popover__section">
              <div className="route-policy-strip-popover__label">测速用途</div>
              <div className="route-policy-strip-popover__chips">
                {probeChips.map((probeItem) => {
                  const selected =
                    !activeCustomId &&
                    policy === 'smart' &&
                    activeSmart.probe === probeItem.value
                  const hasAnyForProbe =
                    matchingCandidates(options.smartCandidates, {
                      region: 'any',
                      probe: probeItem.value,
                    }).length > 0
                  return (
                    <button
                      key={probeItem.value}
                      type="button"
                      className="route-policy-strip-popover__chip"
                      data-selected={selected ? 'true' : undefined}
                      disabled={!hasAnyForProbe && !selected}
                      onClick={() => selectSmartProbe(probeItem.value)}
                    >
                      {probeItem.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div
              className="route-policy-strip-popover__hint"
              data-empty={activeSmartMatches.length === 0 ? 'true' : undefined}
            >
              {activeSmartMatches.length > 0
                ? `当前可用 ${activeSmartMatches.length} 条候选线路`
                : '当前地区与用途下暂无可用线路'}
            </div>

            <div className="route-policy-strip-popover__footer">
              <button
                type="button"
                className="route-policy-strip-popover__footer-btn"
                onClick={() => {
                  setMenu(null)
                  onOpenWorkbench()
                }}
              >
                + 创建组合 / 测速筛选
              </button>
            </div>
            {onRestorePreset && (
              <div className="route-policy-strip-popover__footer">
                <button
                  type="button"
                  className="route-policy-strip-popover__footer-btn"
                  onClick={() => {
                    setMenu(null)
                    onRestorePreset()
                  }}
                >
                  恢复默认预设
                </button>
              </div>
            )}
          </>
        )}

        {menu?.kind === 'custom' && (
          <>
            <div className="route-policy-strip-popover__search">
              <SearchRounded />
              <input
                type="search"
                autoFocus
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

            {(onOpenAdvanced || onRestorePreset) && (
              <div className="route-policy-strip-popover__footer">
                {onOpenAdvanced && (
                  <button
                    type="button"
                    className="route-policy-strip-popover__footer-btn route-policy-strip-popover__footer-btn--primary"
                    onClick={() => {
                      setMenu(null)
                      onOpenAdvanced()
                    }}
                  >
                    配置备用线路与故障转移…
                  </button>
                )}
                {onRestorePreset && (
                  <button
                    type="button"
                    className="route-policy-strip-popover__footer-btn"
                    onClick={() => {
                      setMenu(null)
                      onRestorePreset()
                    }}
                  >
                    恢复默认预设
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </Popover>
    </>
  )
}
