import { closeAllConnections } from 'tauri-plugin-mihomo-api'

import { useDisplayedMixedPort } from '@/hooks/use-displayed-mixed-port'
import { useVerge } from '@/hooks/use-verge'
import { useSystemData } from '@/providers/app-data-context'
import { getAutoProxy, getEmbeddedServerPort } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { changeNetworkManagement } from '@/services/network-routes'
import { revalidateQueries, useQuery } from '@/services/query-client'

export const useSystemProxyState = () => {
  const { verge } = useVerge()
  const { sysproxy, isSysproxyError } = useSystemData()
  const port = useDisplayedMixedPort()
  const pac = Boolean(verge?.proxy_auto_config)
  const { data: autoproxy, error: autoError } = useQuery({
    queryKey: ['getAutoProxy'],
    queryFn: getAutoProxy,
    enabled: pac,
    refetchInterval: 3000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  })
  const { data: pacPort, error: portError } = useQuery({
    queryKey: ['getEmbeddedServerPort'],
    queryFn: getEmbeddedServerPort,
    enabled: pac,
  })

  const host = verge?.proxy_host || '127.0.0.1'
  const readError = pac ? Boolean(autoError || portError) : isSysproxyError
  let indicator: boolean | undefined
  if (verge && !readError) {
    if (pac && autoproxy && pacPort) {
      indicator =
        autoproxy.enable &&
        autoproxy.url === `http://${host}:${pacPort}/commands/pac`
    } else if (!pac && sysproxy) {
      indicator = sysproxy.enable && sysproxy.server === `${host}:${port}`
    }
  }

  const invalidateProxyState = () =>
    revalidateQueries([
      ['getSystemProxy'],
      ['getAutoProxy'],
      ['getEmbeddedServerPort'],
    ])

  const toggleSystemProxy = async (
    enabled: boolean,
    tunEnabled: boolean | null = null,
  ) => {
    try {
      await changeNetworkManagement(enabled, tunEnabled)
      if (
        !enabled &&
        (tunEnabled !== true || indicator) &&
        verge?.auto_close_connection
      ) {
        await mutate(() => closeAllConnections(), {
          id: 'close-all-connections',
          errorNotice: false,
        }).catch(() => {})
      }
    } finally {
      await invalidateProxyState().catch(() => {})
    }
  }

  return { indicator, readError, toggleSystemProxy, invalidateProxyState }
}
