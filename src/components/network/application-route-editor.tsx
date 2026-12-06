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

import type { NetworkRule, NetworkTarget } from '@/services/bindings'

import { ApplicationExitSelect } from './application-exit-select'
import { LineLatency } from './route-line'
import {
  applicationPolicies,
  applicationPolicy,
  targetKey,
  targetLineName,
  type ApplicationPolicy,
  type RouteMeasurements,
  type RouteOptions,
} from './route-options'

type Slot = { id: number; target: NetworkTarget | null }

export function ApplicationRouteEditor({
  name,
  path,
  rule,
  defaultDirect,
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
  const [policy, setPolicy] = useState(() =>
    applicationPolicy(rule, defaultDirect),
  )
  const [slots, setSlots] = useState<Slot[]>(() =>
    (rule && rule.target.kind !== 'subscription'
      ? [rule.target, ...(rule.fallbacks ?? [])]
      : [null]
    ).map((target, id) => ({ id, target })),
  )
  const nextSlotRef = useRef(slots.length)
  const targets = slots.flatMap(({ target }) => (target ? [target] : []))
  const chosen = new Set(targets.map(targetKey))
  const canSave =
    policy !== 'custom' ||
    (slots.length === targets.length && targets.length > 0)
  const canAdd =
    slots.length === targets.length &&
    (!chosen.has('direct') ||
      options.proxies.some((name) => !chosen.has('proxy:' + name)))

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
          else if (policy === 'subscription')
            onSave(defaultDirect ? { kind: 'subscription' } : null, null)
          else {
            const [primary, ...fallbacks] = targets
            onSave(primary, fallbacks)
          }
        }}
      >
        <DialogTitle>设置线路 · {name}</DialogTitle>
        <DialogContent className="network-route-form">
          <p className="network-route-editor-path" title={path}>
            {path}
          </p>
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
          {policy === 'custom' && (
            <>
              <ol className="network-route-priority">
                {slots.map(({ id, target }, index) => (
                  <li key={id}>
                    <div className="network-route-priority-label">
                      <strong>第 {index + 1} 条线路</strong>
                      {target && (
                        <LineLatency
                          line={targetLineName(target, measurements.members)}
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
                <strong>最后使用订阅规则</strong>
                <p>
                  线路无法连通或测速超过 {timeout / 1000}{' '}
                  秒时，新连接按顺序尝试下一条。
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
