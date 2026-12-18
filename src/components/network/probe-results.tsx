import { Box, Button, Checkbox, Stack, Typography } from '@mui/material'
import { useState } from 'react'

import type {
  NodeProbeEvent,
  ProbeTarget,
  ProbeTargetResult,
} from '@/services/bindings'

import { describeProbeResult, probeTargetKey } from './probe-targets'
import { smartRegionLabel } from './route-options'

export type NodeResult = Extract<NodeProbeEvent, { type: 'nodeResult' }>

const statusColors: Record<string, string> = {
  success: 'success.main',
  warning: 'warning.main',
  error: 'error.main',
  muted: 'text.secondary',
}

export function ApplicationProbeResults({
  rows,
  currentExit,
}: {
  rows: NodeResult[]
  currentExit?: string
}) {
  return (
    <div
      className="insight-matrix app-probe-matrix"
      role="region"
      aria-label="应用线路比较"
      tabIndex={0}
    >
      <table>
        <thead>
          <tr>
            <th scope="col">线路</th>
            <th scope="col">域名请求耗时</th>
            <th scope="col">HTTPS 响应</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ nodeName, results: [result] }) => {
            const { label, detail, tone } = describeProbeResult(result, true)
            return (
              <tr key={nodeName}>
                <th scope="row">
                  {nodeName}
                  {nodeName === currentExit && (
                    <span className="insight-subline insight-current">
                      观测出口
                    </span>
                  )}
                </th>
                <td className="insight-latency">
                  {result.latencyMs === null ? '—' : result.latencyMs + ' ms'}
                </td>
                <td>
                  <Box component="span" sx={{ color: statusColors[tone] }}>
                    {label}
                  </Box>
                  {detail && <span className="insight-subline">{detail}</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function ProbeResults({
  rows,
  targets,
  targetName,
  currentExit,
  observedExit,
  useLabel,
  applicationEnabled,
  appliedLine,
  canUseLine,
  onUseLine,
  selected,
  onToggle,
}: {
  rows: NodeResult[]
  targets: ProbeTarget[]
  targetName: (target: ProbeTarget) => string
  currentExit?: string
  observedExit: boolean
  useLabel: string
  applicationEnabled: boolean
  appliedLine?: string
  canUseLine: (name: string) => boolean
  onUseLine: (name: string) => void
  selected: Set<string>
  onToggle: (name: string, checked: boolean) => void
}) {
  const [detail, setDetail] = useState<{ node: string; target: string } | null>(
    null,
  )
  const entry = rows.find(({ nodeName }) => nodeName === detail?.node)
  const item = entry?.results.find(
    ({ target }) => probeTargetKey(target) === detail?.target,
  )

  const selectedResult = item && describeProbeResult(item)

  function cell(node: string, result: ProbeTargetResult) {
    const { label, detail: region, tone } = describeProbeResult(result)
    const key = probeTargetKey(result.target)
    const active = detail?.node === node && detail.target === key
    return (
      <Box
        component="button"
        className="insight-cell"
        type="button"
        aria-label={`${node} · ${targetName(result.target)} · ${[label, region].filter(Boolean).join(' · ')}`}
        aria-pressed={active}
        onClick={() => setDetail(active ? null : { node, target: key })}
      >
        <Box component="span" sx={{ color: statusColors[tone] }}>
          {label}
        </Box>
        {region && <span className="insight-subline">{region}</span>}
      </Box>
    )
  }

  return (
    <>
      <Box
        className="insight-matrix"
        role="region"
        aria-label="线路检测结果"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th scope="col" aria-label="勾选" />
              <th scope="col">线路</th>
              <th scope="col">基础延迟</th>
              {targets.map((target) => (
                <th scope="col" key={probeTargetKey(target)}>
                  {targetName(target)}
                </th>
              ))}
              <th scope="col">换线</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const cells = new Map(
                row.results.map((result) => [
                  probeTargetKey(result.target),
                  result,
                ]),
              )
              return (
                <tr key={row.nodeName}>
                  <td>
                    <Checkbox
                      size="small"
                      checked={selected.has(row.nodeName)}
                      slotProps={{
                        input: { 'aria-label': `选择 ${row.nodeName}` },
                      }}
                      onChange={(_, checked) => onToggle(row.nodeName, checked)}
                    />
                  </td>
                  <th scope="row">
                    {row.nodeName}
                    {row.nodeName === currentExit ? (
                      <span className="insight-subline insight-current">
                        {observedExit ? '观测出口' : '当前出口'}
                      </span>
                    ) : (
                      row.region && (
                        <span className="insight-subline">
                          {smartRegionLabel(row.region).replace(/^仅/, '')}
                        </span>
                      )
                    )}
                  </th>
                  <td className="insight-latency">
                    {row.baselineLatencyMs === null
                      ? '—'
                      : `${row.baselineLatencyMs} ms`}
                  </td>
                  {targets.map((target) => {
                    const key = probeTargetKey(target)
                    const result = cells.get(key)
                    return (
                      <td key={key}>
                        {result ? cell(row.nodeName, result) : '—'}
                      </td>
                    )
                  })}
                  <td>
                    {appliedLine === row.nodeName ? (
                      <span className="insight-current">已保存</span>
                    ) : (
                      row.allPassed &&
                      canUseLine(row.nodeName) && (
                        <Button
                          size="small"
                          disabled={!applicationEnabled}
                          aria-label={`${useLabel} · ${row.nodeName}`}
                          onClick={() => onUseLine(row.nodeName)}
                        >
                          {useLabel}
                        </Button>
                      )
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Box>
      {entry && item && selectedResult && (
        <Stack className="insight-detail" spacing={0.25} role="status">
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {entry.nodeName} · {targetName(item.target)}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {[
              selectedResult.detail,
              selectedResult.label === '地区风险'
                ? 'Google 识别的出口地区'
                : null,
              item.latencyMs === null ? null : `探测耗时 ${item.latencyMs} ms`,
            ]
              .filter(Boolean)
              .join(' · ') || selectedResult.label}
          </Typography>
        </Stack>
      )}
    </>
  )
}
