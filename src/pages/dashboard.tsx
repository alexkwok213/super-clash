import { Alert, Button, LinearProgress } from '@mui/material'
import { useSearchParams } from 'react-router'

import { BasePage } from '@/components/base'
import { PulseSubNav } from '@/components/layout/sub-nav-tabs'
import { CustomGroupWorkbench } from '@/components/network/custom-group-workbench'
import { resolveMainExitView } from '@/components/network/main-exit-switcher'
import { useProfiles } from '@/hooks/use-profiles'
import {
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import { networkRoutesQuery } from '@/services/network-routes'
import { useQuery } from '@/services/query-client'
import { findCurrentGroupMember } from '@/types/proxy-view'

import './dashboard.scss'

export default function DashboardPage() {
  const [params, setParams] = useSearchParams()
  const { current } = useProfiles()
  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const { data, error, refetch } = useQuery(networkRoutesQuery)
  const tab = params.get('tab') === 'groups' ? 'manage' : 'probe'
  const nodes = data?.smart_candidates
  const active = resolveMainExitView(proxyView, clashConfig?.mode).activeGroup
  let group = active
  let currentExit: string | undefined
  const visited = new Set<string>()
  while (proxyView && group && !visited.has(group.name)) {
    visited.add(group.name)
    const exit = findCurrentGroupMember(proxyView, group)?.member
    if (exit?.kind === 'node') {
      if (nodes?.some(({ name }) => name === exit.ref.name))
        currentExit = exit.ref.name
      break
    }
    group = exit?.kind === 'group' ? exit.group : undefined
  }

  if (data) {
    return (
      <CustomGroupWorkbench
        key={current?.uid}
        navigation={<PulseSubNav />}
        groups={data.custom_smart_groups}
        nodes={data.smart_candidates}
        tab={tab}
        currentExit={currentExit}
        onTabChange={(next) => {
          const updated = new URLSearchParams(params)
          if (next === 'manage') updated.set('tab', 'groups')
          else updated.delete('tab')
          setParams(updated, { replace: true })
        }}
      />
    )
  }

  return (
    <BasePage title={<PulseSubNav />}>
      <main className="dashboard">
        {error ? (
          <Alert
            severity="error"
            action={
              <Button color="inherit" onClick={() => void refetch()}>
                重试
              </Button>
            }
          >
            无法读取当前订阅线路。
          </Alert>
        ) : (
          <LinearProgress aria-label="读取订阅线路" />
        )}
      </main>
    </BasePage>
  )
}
