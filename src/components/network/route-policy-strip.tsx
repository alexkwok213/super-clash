import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded'
import { Button } from '@mui/material'
import { useState } from 'react'

import type { NetworkTarget } from '@/services/bindings'

import { CustomGroupChoices } from './custom-group-choices'
import { ProxyRouteChoices } from './proxy-route-choices'
import {
  type ApplicationPolicy,
  defaultSmartRouteFor,
  matchingCandidates,
  type RouteMeasurements,
  type RouteOptions,
  targetKey,
  targetLabel,
} from './route-options'
import { RoutePickerPopover } from './route-picker-popover'
import './route-policy-strip.scss'

export interface RoutePolicyStripProps {
  label: string
  policy: ApplicationPolicy
  target?: NetworkTarget | null
  isPreset?: boolean
  fallbackCount?: number
  resolvedFallbackNote?: string
  pending?: boolean
  hint?: string
  disabled?: boolean
  isWebsite?: boolean
  options: RouteOptions
  measurements: RouteMeasurements
  onSelectTarget: (target: NetworkTarget | null) => void
  onRestorePreset?: () => void
  onOpenAdvanced?: () => void
  onOpenWorkbench: () => void
}

export function RoutePolicyStrip({
  label,
  policy,
  target = null,
  isPreset,
  fallbackCount = 0,
  resolvedFallbackNote,
  pending,
  hint,
  disabled,
  isWebsite = false,
  options,
  measurements,
  onSelectTarget,
  onRestorePreset,
  onOpenAdvanced,
  onOpenWorkbench,
}: RoutePolicyStripProps) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const caption = target
    ? targetLabel(target, options.adapters, options.customGroups)
    : policy === 'direct'
      ? '直连'
      : '跟随订阅'
  const smart = defaultSmartRouteFor(isWebsite)
  const select = (choice: NetworkTarget) => {
    setAnchor(null)
    if (
      target &&
      targetKey(target) === targetKey(choice) &&
      (choice.kind !== 'smart' ||
        (target.kind === 'smart' &&
          choice.value.allowFallback === target.value.allowFallback))
    )
      return
    onSelectTarget(choice)
  }

  return (
    <>
      <Button
        size="small"
        variant="outlined"
        aria-busy={pending}
        className="route-policy-trigger"
        endIcon={<ExpandMoreRounded fontSize="small" />}
        aria-label={`更换 ${label} 的线路，当前 ${caption}`}
        aria-haspopup="dialog"
        aria-expanded={Boolean(anchor)}
        title={[
          caption,
          isPreset && '内置规则',
          fallbackCount > 0 && `${fallbackCount} 条备用`,
        ]
          .filter(Boolean)
          .join(' · ')}
        disabled={disabled}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
        sx={{
          maxWidth: '100%',
          justifyContent: 'space-between',
          textTransform: 'none',
        }}
      >
        <span className="route-policy-trigger-label" aria-live="polite">
          {pending ? '保存中…' : caption}
        </span>
      </Button>

      <RoutePickerPopover
        anchor={disabled ? null : anchor}
        placement="left-start"
        className="route-policy-strip-popover route-policy-strip-popover--custom"
        onClose={() => setAnchor(null)}
      >
        <div role="dialog" aria-label={`${label} 的线路`}>
          <div className="route-policy-strip-popover__heading">
            <strong>
              {label} · {isWebsite ? '网站线路' : '默认线路'}
            </strong>
            {hint && <small>{hint}</small>}
          </div>
          <div className="route-policy-strip-popover__choices">
            <div className="route-policy-strip-popover__quick">
              {(
                [
                  { kind: 'subscription', title: '跟随订阅' },
                  { kind: 'direct', title: '直连' },
                ] as const
              ).map(({ kind, title }) => (
                <button
                  key={kind}
                  type="button"
                  className="route-policy-strip-popover__item"
                  data-selected={policy === kind || undefined}
                  onClick={() => select({ kind })}
                >
                  {title}
                </button>
              ))}
              <button
                type="button"
                className="route-policy-strip-popover__item"
                data-selected={
                  (target?.kind === 'smart' &&
                    target.value.probe === smart.probe &&
                    target.value.region === smart.region) ||
                  undefined
                }
                title="在全部线路中自动测速选线"
                disabled={
                  matchingCandidates(options.smartCandidates, smart).length ===
                  0
                }
                onClick={() => select({ kind: 'smart', value: smart })}
              >
                自动测速
              </button>
            </div>
            <CustomGroupChoices
              options={options}
              selectedId={
                target?.kind === 'customGroup' ? target.value : undefined
              }
              onSelect={(id) => select({ kind: 'customGroup', value: id })}
            />
            <ProxyRouteChoices
              autoFocus={false}
              options={options}
              measurements={measurements}
              selectedProxy={
                target?.kind === 'proxy' ? target.value : undefined
              }
              onSelect={(proxy) => select({ kind: 'proxy', value: proxy })}
            />
            {resolvedFallbackNote && (
              <div className="route-policy-strip-popover__note">
                {resolvedFallbackNote}
              </div>
            )}
          </div>
          <div className="route-policy-strip-popover__footer">
            {onOpenAdvanced && (
              <Button
                size="small"
                onClick={() => {
                  setAnchor(null)
                  onOpenAdvanced()
                }}
              >
                配置备用线路
              </Button>
            )}
            {onRestorePreset && (
              <Button
                size="small"
                onClick={() => {
                  setAnchor(null)
                  onRestorePreset()
                }}
              >
                恢复默认
              </Button>
            )}
            <Button
              size="small"
              onClick={() => {
                setAnchor(null)
                onOpenWorkbench()
              }}
            >
              检测线路
            </Button>
          </div>
        </div>
      </RoutePickerPopover>
    </>
  )
}
