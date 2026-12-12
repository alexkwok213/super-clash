import ArrowDownwardRounded from '@mui/icons-material/ArrowDownwardRounded'
import ArrowUpwardRounded from '@mui/icons-material/ArrowUpwardRounded'
import CloseRounded from '@mui/icons-material/CloseRounded'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Radio,
  RadioGroup,
} from '@mui/material'
import { useRef, useState } from 'react'

import type {
  NetworkRule,
  NetworkTarget,
  SmartRoute,
} from '@/services/bindings'

import { ApplicationExitSelect } from './application-exit-select'
import { CustomGroupChoices } from './custom-group-choices'
import { LineLatency } from './route-line'
import {
  applicationPolicies,
  applicationPolicy,
  availableCustomGroupNodes,
  matchingCandidates,
  targetKey,
  targetLineName,
  type ApplicationPolicy,
  type RouteMeasurements,
  type RouteOptions,
} from './route-options'
import { SmartRouteFields } from './smart-route-fields'

type Slot = { id: number; target: NetworkTarget | null }

export function ApplicationRouteEditor({
  name,
  path,
  rule,
  defaultDirect,
  group,
  explicitSubscription,
  onClear,
  options,
  measurements,
  timeout,
  saving,
  error,
  onClose,
  onSave,
}: {
  name: string
  path: string
  rule?: NetworkRule
  defaultDirect: boolean
  group?: boolean
  explicitSubscription?: boolean
  onClear?: () => void
  options: RouteOptions
  measurements: RouteMeasurements
  timeout: number
  saving: boolean
  error: string
  onClose: () => void
  onSave: (
    target: NetworkTarget | null,
    fallbacks: NetworkTarget[] | null,
  ) => void
}) {
  const [policy, setPolicy] = useState<ApplicationPolicy | ''>(() =>
    group && !rule ? '' : applicationPolicy(rule, defaultDirect),
  )
  const [smart, setSmart] = useState<SmartRoute>(() => {
    if (rule?.target.kind === 'smart') return rule.target.value
    const app = name + ' ' + path.split(/[\\/]/).pop()
    const probe = /chatgpt|codex|openai/i.test(app)
      ? 'chatgpt'
      : /claude/i.test(app)
        ? 'claude'
        : /gemini/i.test(app)
          ? 'gemini'
          : 'web'
    return { probe, region: 'any' }
  })
  const [customId, setCustomId] = useState(
    rule?.target.kind === 'customGroup' ? rule.target.value : undefined,
  )
  const customGroup = options.customGroups?.find(({ id }) => id === customId)
  const [slots, setSlots] = useState<Slot[]>(() =>
    (rule && rule.target.kind !== 'smart' && rule.target.kind !== 'subscription'
      ? [rule.target, ...(rule.fallbacks ?? [])]
      : [null]
    ).map((target, id) => ({ id, target })),
  )
  const nextSlotRef = useRef(slots.length)
  const targets = slots.flatMap(({ target }) => (target ? [target] : []))
  const chosen = new Set(targets.map(targetKey))
  const canSave =
    policy &&
    (policy === 'smart'
      ? customId
        ? Boolean(
            customGroup &&
              availableCustomGroupNodes(customGroup, options.smartCandidates),
          )
        : matchingCandidates(options.smartCandidates, smart).length > 0
      : policy !== 'custom' ||
        (slots.length === targets.length && targets.length > 0))
  const canAdd =
    slots.length === targets.length &&
    (!chosen.has('direct') ||
      options.proxies.some((name) => !chosen.has('proxy:' + name)) ||
      options.customGroups?.some(({ id }) => !chosen.has('customGroup:' + id)))

  function moveSlot(from: number, to: number) {
    setSlots((current) => {
      const next = [...current]
      const [slot] = next.splice(from, 1)
      next.splice(to, 0, slot)
      return next
    })
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!canSave || saving) return
          if (policy === 'direct') onSave({ kind: 'direct' }, null)
          else if (policy === 'smart')
            onSave(
              customId
                ? { kind: 'customGroup', value: customId }
                : { kind: 'smart', value: smart },
              rule?.target.kind === 'customGroup' &&
                customId === rule.target.value
                ? (rule.fallbacks ?? null)
                : null,
            )
          else if (policy === 'subscription')
            onSave(
              defaultDirect || group || explicitSubscription
                ? { kind: 'subscription' }
                : null,
              null,
            )
          else {
            const [primary, ...fallbacks] = targets
            onSave(primary, fallbacks.length > 0 ? fallbacks : null)
          }
        }}
      >
        <DialogTitle>
          {group ? '统一设置线路' : '设置线路'} · {name}
        </DialogTitle>
        <DialogContent className="network-route-form">
          {group && (
            <p>
              当前及以后关联的程序会继承此线路。单独设置过线路的程序优先使用自己的设置。
            </p>
          )}
          <RadioGroup
            row
            aria-label="线路策略"
            value={policy}
            onChange={(_, value) => setPolicy(value as ApplicationPolicy)}
          >
            {Object.entries(applicationPolicies).map(([value, label]) => (
              <FormControlLabel
                key={value}
                value={value}
                control={<Radio size="small" />}
                label={label}
                disabled={saving}
              />
            ))}
          </RadioGroup>
          {!group && (
            <p>
              {policy === 'subscription'
                ? '由订阅决定哪些连接需要代理。'
                : policy === 'direct'
                  ? '这个应用直接上网，不经过代理服务器。'
                  : policy === 'smart'
                    ? '只为这个应用自动选线，其他应用保持原样。'
                    : '为这个应用指定线路，也可以添加备用线路。'}
            </p>
          )}
          {!group && (
            <details className="network-route-editor-path">
              <summary>应用文件位置</summary>
              {path}
            </details>
          )}
          {policy === 'smart' && (
            <>
              <CustomGroupChoices
                options={options}
                selectedId={customId}
                onSelect={setCustomId}
              />
              {customId ? (
                <Button
                  onClick={() => setCustomId(undefined)}
                  disabled={saving}
                >
                  使用系统智能选线
                </Button>
              ) : (
                <SmartRouteFields
                  route={smart}
                  onChange={setSmart}
                  candidates={options.smartCandidates}
                  disabled={saving}
                />
              )}
            </>
          )}
          {policy === 'custom' && (
            <>
              <ol className="network-route-priority">
                {slots.map(({ id, target }, index) => (
                  <li key={id}>
                    <div className="network-route-priority-label">
                      <strong>第 {index + 1} 条线路</strong>
                      {target && (
                        <LineLatency
                          line={
                            target.kind === 'customGroup'
                              ? options.customGroupNames?.[target.value]
                              : targetLineName(target, measurements.members)
                          }
                          measurements={measurements}
                        />
                      )}
                    </div>
                    <div className="network-route-priority-control">
                      <ApplicationExitSelect
                        name={'第 ' + (index + 1) + ' 条线路'}
                        target={target}
                        options={options}
                        measurements={measurements}
                        unavailableTargets={
                          new Set(
                            slots
                              .filter((slot) => slot.id !== id)
                              .map((slot) => targetKey(slot.target)),
                          )
                        }
                        disabled={saving}
                        onChange={(next) =>
                          setSlots((current) =>
                            current.map((slot) =>
                              slot.id === id ? { id, target: next } : slot,
                            ),
                          )
                        }
                      />
                      <div className="network-route-priority-actions">
                        <IconButton
                          aria-label={'上移第 ' + (index + 1) + ' 条线路'}
                          disabled={saving || index === 0}
                          onClick={() => moveSlot(index, index - 1)}
                          size="small"
                        >
                          <ArrowUpwardRounded fontSize="small" />
                        </IconButton>
                        <IconButton
                          aria-label={'下移第 ' + (index + 1) + ' 条线路'}
                          disabled={saving || index === slots.length - 1}
                          onClick={() => moveSlot(index, index + 1)}
                          size="small"
                        >
                          <ArrowDownwardRounded fontSize="small" />
                        </IconButton>
                        <IconButton
                          aria-label={'移除第 ' + (index + 1) + ' 条线路'}
                          disabled={saving}
                          onClick={() =>
                            setSlots((current) =>
                              current.filter((slot) => slot.id !== id),
                            )
                          }
                          size="small"
                        >
                          <CloseRounded fontSize="small" />
                        </IconButton>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
              <Button
                className="network-route-add-line"
                disabled={!canAdd || saving}
                onClick={() => {
                  const id = nextSlotRef.current++
                  setSlots((current) => [...current, { id, target: null }])
                }}
                size="small"
              >
                {slots.length ? '添加备用线路' : '添加线路'}
              </Button>
              <div className="network-route-subscription">
                <strong>按顺序尝试备用线路</strong>
                <p>
                  线路无法连通或测速超过 {timeout / 1000}{' '}
                  秒时，新连接尝试下一条。已设置备用线路时，TCP 最后会跟随订阅。
                  未选择直连且没有可用线路时，UDP 会被拦截。
                </p>
              </div>
            </>
          )}
          {error && (
            <p className="network-route-error" role="alert">
              {error}
            </p>
          )}
        </DialogContent>
        <DialogActions>
          {onClear && (
            <Button onClick={onClear} disabled={saving}>
              {group ? '清除整组默认线路' : '恢复继承'}
            </Button>
          )}
          <Button onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={saving || !canSave}
          >
            保存
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
