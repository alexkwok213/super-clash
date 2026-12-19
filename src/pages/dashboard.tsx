import { Alert, Button, LinearProgress } from '@mui/material'
import { useLocation, useSearchParams } from 'react-router'

import { BasePage } from '@/components/base'
import { LineSubNav } from '@/components/layout/sub-nav-tabs'
import { CustomGroupWorkbench } from '@/components/network/custom-group-workbench'
import { resolveMainExitView } from '@/components/network/main-exit-switcher'
import type { RouteDiagnosis } from '@/components/network/probe-targets'
import {
  buildMutationsForTarget,
  isRowConfigurable,
} from '@/components/network/route-policy-actions'
import { useProfiles } from '@/hooks/use-profiles'
import { useProxySelection } from '@/hooks/use-proxy-selection'
import {
  useAppRefreshers,
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import {
  enqueueNetworkRuleBatch,
  networkRoutesQuery,
} from '@/services/network-routes'
import { useQuery } from '@/services/query-client'

import './dashboard.scss'

export default function DashboardPage() {
  const [params, setParams] = useSearchParams()
  const { current } = useProfiles()
  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const { data, error, refetch } = useQuery(networkRoutesQuery)
  const view = params.get('tab')
  const tab = view === 'groups' ? 'manage' : view === 'apps' ? 'apps' : 'probe'
  const location = useLocation()
  const diagnosis = (location.state as { diagnosis?: RouteDiagnosis } | null)
    ?.diagnosis
  const { refreshProxy } = useAppRefreshers()
  const { handleProxyGroupChange } = useProxySelection()
  const state = resolveMainExitView(proxyView, clashConfig?.mode)
  const exit = diagnosis ? diagnosis.exit : state.resolvedExitNode
  const currentExit =
    exit && data?.smart_candidates.some(({ name }) => name === exit)
      ? exit
      : undefined
  const group = state.activeGroup
  const canUseLine = (name: string) =>
    diagnosis
      ? data?.active === true &&
        !diagnosis.overridingWebsite &&
        diagnosis.row !== null &&
        name !== currentExit &&
        isRowConfigurable(diagnosis.row)
      : Boolean(
          group?.now !== name &&
            group?.members.some((member) => member.name === name),
        )
  const applyLine = async (name: string) => {
    if (diagnosis?.row) {
      const mutations = buildMutationsForTarget(diagnosis.row, {
        kind: 'proxy',
        value: name,
      })
      await enqueueNetworkRuleBatch(mutations)
      return `已为「${diagnosis.label}」保存线路策略，等待新连接验证。`
    }
    if (!group || !(await handleProxyGroupChange(group, { name }))) {
      throw new Error('内核未接受线路切换，请重试。')
    }
    await refreshProxy().catch(() => {})
    return `默认线路已切换至 ${name}。`
  }

  if (data) {
    return (
      <CustomGroupWorkbench
        key={JSON.stringify([
          current?.uid,
          diagnosis?.application?.key,
          diagnosis?.label,
          diagnosis?.target,
          diagnosis?.exit,
        ])}
        navigation={<LineSubNav />}
        groups={data.custom_smart_groups}
        nodes={data.smart_candidates}
        tab={tab}
        currentExit={currentExit}
        diagnosis={diagnosis}
        canUseLine={canUseLine}
        onUseLine={applyLine}
        onTabChange={(next) => {
          const updated = new URLSearchParams(params)
          if (next === 'manage') updated.set('tab', 'groups')
          else if (next === 'apps') updated.set('tab', 'apps')
          else updated.delete('tab')
          setParams(updated, {
            replace: true,
            state: diagnosis ? location.state : null,
          })
        }}
      />
    )
  }

  return (
    <BasePage title={<LineSubNav />}>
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
