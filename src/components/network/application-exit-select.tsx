import { Autocomplete, Button, MenuItem, TextField } from '@mui/material'
import { useId, useState } from 'react'

import type { NetworkTarget } from '@/services/bindings'
import delayManager from '@/services/delay'

import { LineLatency } from './route-line'
import {
  availableCustomGroupNodes,
  targetKey,
  targetLabel,
  type RouteMeasurements,
  type RouteOptions,
} from './route-options'

type ExitOption = {
  target: NetworkTarget
  label: string
  section: string
  line?: string
  unavailable?: boolean
}

export function ApplicationExitSelect({
  name,
  target,
  options,
  measurements,
  unavailableTargets,
  disabled,
  onChange,
}: {
  name: string
  target: NetworkTarget | null
  options: RouteOptions
  measurements: RouteMeasurements
  unavailableTargets: Set<string>
  disabled: boolean
  onChange: (target: NetworkTarget | null) => void
}) {
  const testId = useId()
  const [scope, setScope] = useState('')
  const [testing, setTesting] = useState(false)
  const [samples, setSamples] = useState<Record<string, number>>({})
  const groups = options.proxies.flatMap((proxy) => {
    const member = measurements.members.get(proxy)
    return member?.kind === 'group' ? [member.group] : []
  })
  const group = groups.find(({ name }) => name === scope)
  const allowed = group && new Set(group.members.map(({ name }) => name))
  const exits: ExitOption[] = [
    { target: { kind: 'direct' }, label: '直连', section: '直连' },
    ...(options.customGroups ?? []).map(
      (group): ExitOption => ({
        target: { kind: 'customGroup', value: group.id },
        label: `★ ${group.name}`,
        section: '我的组合',
        line: options.customGroupNames?.[group.id],
        unavailable: !availableCustomGroupNodes(group, options.smartCandidates),
      }),
    ),
    ...groups
      .filter(({ name }) => !group || name === group.name)
      .map(
        ({ name, now }): ExitOption => ({
          target: { kind: 'proxy', value: name },
          label: name,
          section: '订阅代理',
          line: now || name,
        }),
      ),
    ...options.proxies
      .filter(
        (proxy) =>
          !groups.some(({ name }) => name === proxy) &&
          (!allowed || allowed.has(proxy)),
      )
      .map(
        (proxy): ExitOption => ({
          target: { kind: 'proxy', value: proxy },
          label: proxy,
          section: '订阅代理',
          line: proxy,
        }),
      ),
  ]
  const key = targetKey(target)
  const current = exits.find((exit) => targetKey(exit.target) === key)
  const value =
    current ??
    (target && {
      target,
      label: targetLabel(target, options.adapters, options.customGroups),
      section: '当前线路',
      unavailable: true,
    })
  const choices =
    value && !current && target?.kind !== 'adapter' ? [value, ...exits] : exits
  const lines = new Set(exits.flatMap(({ line }) => (line ? [line] : [])))
  const testMembers = [...lines].flatMap((line) => {
    const member = measurements.members.get(line)
    return member ? [member] : []
  })

  async function test() {
    if (!measurements.testUrl) return
    setTesting(true)
    try {
      delayManager.setUrl(testId, measurements.testUrl)
      await delayManager.checkListDelay(
        testMembers,
        testId,
        measurements.timeout,
        8,
      )
      setSamples((previous) => ({
        ...previous,
        ...Object.fromEntries(
          testMembers.map((member) => [
            member.ref.name,
            delayManager.getDelayFix(member, testId),
          ]),
        ),
      }))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="network-route-exit-picker">
      <div className="network-route-exit-toolbar">
        {groups.length > 0 && (
          <TextField
            size="small"
            select
            fullWidth
            label="代理组"
            value={group?.name ?? ''}
            disabled={disabled}
            onChange={(event) => setScope(event.target.value)}
          >
            <MenuItem value="">全部线路</MenuItem>
            {groups.map(({ name }) => (
              <MenuItem key={name} value={name}>
                {name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <Button
          size="small"
          disabled={
            disabled || testing || !measurements.testUrl || !testMembers.length
          }
          onClick={() => void test()}
        >
          {testing ? '测速中…' : '测速'}
        </Button>
      </div>
      <Autocomplete
        size="small"
        value={value}
        options={choices}
        disabled={disabled}
        groupBy={({ section }) => section}
        getOptionKey={(option) => targetKey(option.target)}
        getOptionLabel={({ label }) => label}
        getOptionDisabled={(option) =>
          Boolean(
            option.unavailable ||
              unavailableTargets.has(targetKey(option.target)),
          )
        }
        isOptionEqualToValue={(option, chosen) =>
          targetKey(option.target) === targetKey(chosen.target)
        }
        onChange={(_, option) => onChange(option?.target ?? null)}
        noOptionsText="没有匹配的线路"
        renderInput={(params) => (
          <TextField {...params} label={name} placeholder="搜索线路" />
        )}
        renderOption={(props, option) => {
          const { key, ...rest } = props
          return (
            <li key={key} {...rest}>
              <span className="network-route-exit-option">
                <span>{option.label}</span>
                {option.line && (
                  <LineLatency
                    line={option.line}
                    measurements={measurements}
                    probe={false}
                    sample={samples[option.line]}
                  />
                )}
              </span>
            </li>
          )
        }}
      />
    </div>
  )
}
