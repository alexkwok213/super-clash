import { useLockFn } from 'ahooks'
import { useMemo, useState } from 'react'

import { isSmartGroupName } from '@/components/network/route-options'
import { useProxySelection } from '@/hooks/use-proxy-selection'
import { useVerge } from '@/hooks/use-verge'
import {
  useAppRefreshers,
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import delayManager from '@/services/delay'
import { showNotice } from '@/services/notice-service'
import { isInteractableMember, resolveMember } from '@/types/proxy-view'
import { DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'
import { isValidUrl } from '@/utils/network'

const EXCLUDED_BUILTIN_NAMES = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'PASS-RULE',
  'COMPATIBLE',
  'GLOBAL',
])

export interface AutopilotResult {
  nodeName: string
  delay: number
  groupName: string
}

export function useAutopilotNode() {
  const { verge } = useVerge()
  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const { refreshProxy } = useAppRefreshers()
  const [autopiloting, setAutopiloting] = useState(false)
  const [lastResult, setLastResult] = useState<AutopilotResult | null>(null)

  const { handleProxyGroupChange } = useProxySelection({
    onSuccess: () => {
      void refreshProxy()
    },
    onError: (err) => {
      showNotice.error(err)
    },
  })

  const clashMode = clashConfig?.mode?.toLowerCase() ?? 'rule'

  const targetGroup = useMemo(() => {
    if (!proxyView) return undefined
    if (clashMode === 'global') return proxyView.global ?? undefined
    return proxyView.groups.find(
      (item) =>
        !item.hidden && item.type === 'Selector' && item.members.length > 0,
    )
  }, [clashMode, proxyView])

  const candidates = useMemo(() => {
    if (!proxyView || !targetGroup) return []
    return targetGroup.members
      .map((ref) => resolveMember(proxyView, ref))
      .filter(isInteractableMember)
      .filter(
        (member) =>
          !EXCLUDED_BUILTIN_NAMES.has(member.ref.name) &&
          !isSmartGroupName(member.ref.name),
      )
  }, [proxyView, targetGroup])

  const runAutopilot = useLockFn(async (): Promise<AutopilotResult | null> => {
    if (!targetGroup || candidates.length === 0 || autopiloting) return null
    setAutopiloting(true)
    try {
      const timeout = verge?.default_latency_timeout || DEFAULT_DELAY_TIMEOUT
      const customUrl = verge?.default_latency_test?.trim()
      if (customUrl && isValidUrl(customUrl)) {
        delayManager.setUrl(targetGroup.name, customUrl)
      }

      await delayManager.checkListDelay(candidates, targetGroup.name, timeout)

      let bestMember = candidates[0]
      let bestDelay = Number.POSITIVE_INFINITY

      for (const member of candidates) {
        const delay = delayManager.getDelayFix(member, targetGroup.name)
        if (delay > 0 && delay < timeout && delay < 1e5 && delay < bestDelay) {
          bestDelay = delay
          bestMember = member
        }
      }

      if (!Number.isFinite(bestDelay)) {
        showNotice.error('暂无可用节点，请检查订阅或网络')
        return null
      }

      handleProxyGroupChange(targetGroup, { name: bestMember.ref.name })
      const result: AutopilotResult = {
        nodeName: bestMember.ref.name,
        delay: bestDelay,
        groupName: targetGroup.name,
      }
      setLastResult(result)
      return result
    } finally {
      setAutopiloting(false)
    }
  })

  return {
    targetGroup,
    canAutopilot: Boolean(targetGroup && candidates.length > 0),
    autopiloting,
    lastResult,
    runAutopilot,
  }
}
