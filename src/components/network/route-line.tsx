import { Box } from '@mui/material'

import delayManager from '@/services/delay'
import { useQuery } from '@/services/query-client'
import { memberDetails, providerNameOf } from '@/types/proxy-view'
import { classifyDelay } from '@/utils/delay'

import type { RouteMeasurements } from './route-options'

export function LineLatency({
  line,
  probe = true,
  sample,
  measurements: { members, testUrl, timeout },
}: {
  line: string | undefined
  probe?: boolean
  sample?: number
  measurements: RouteMeasurements
}) {
  const member = line ? members.get(line) : undefined
  const node = member?.kind === 'node' ? member.node : undefined
  const proxyName = node?.source.proxyName ?? member?.ref.name
  const provider = node && providerNameOf(node)
  const history = member && memberDetails(member)?.history.at(-1)
  const { data, error, isPending } = useQuery({
    queryKey: ['applicationLineDelay', provider, proxyName, testUrl, timeout],
    queryFn: async () =>
      (
        await delayManager.unifiedDelayCheck(
          proxyName!,
          testUrl!,
          timeout,
          provider,
        )
      ).delay,
    enabled: Boolean(probe && proxyName && testUrl && !history),
    staleTime: 30_000,
    retry: false,
  })
  const delay =
    sample ?? history?.delay ?? data ?? (isPending ? -2 : error ? 1e6 : -1)
  const state = classifyDelay(delay, timeout)
  const label =
    state === 'measured'
      ? delayManager.formatDelay(delay, timeout) + ' ms'
      : {
          untested: '未测速',
          testing: '测速中',
          timeout: '超时',
          error: '测速失败',
        }[state]

  return (
    <Box
      component="span"
      className="network-route-latency"
      data-badge={!probe}
      title="线路最近测速"
      sx={{
        color:
          delayManager.formatDelayColor(delay, timeout) || 'text.secondary',
        ...(!probe && {
          bgcolor: 'action.selected',
          borderRadius: 10,
          px: 1,
          py: 0.25,
          fontWeight: 650,
        }),
      }}
    >
      {label}
    </Box>
  )
}
