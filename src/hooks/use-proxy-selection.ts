import { useCallback } from 'react'
import {
  closeConnection,
  getConnections,
  selectNodeForGroup,
  unfixedProxy,
} from 'tauri-plugin-mihomo-api'

import {
  useForgetSelection,
  useRecordSelection,
} from '@/hooks/use-record-selection'
import { useVerge } from '@/hooks/use-verge'
import { syncTrayProxySelection } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { networkRoutesKey } from '@/services/network-routes'
import { revalidateQueries } from '@/services/query-client'
import { debugLog } from '@/utils/debug'

// 缓存连接清理
const cleanupConnections = async (previousProxy: string) => {
  try {
    const { connections } = await getConnections()
    const cleanupPromises = (connections ?? [])
      .filter((conn) => conn.chains.includes(previousProxy))
      .map((conn) => closeConnection(conn.id))

    if (cleanupPromises.length > 0) {
      await Promise.allSettled(cleanupPromises)
      debugLog(`[ProxySelection] 清理了 ${cleanupPromises.length} 个连接`)
    }
  } catch (error) {
    console.warn('[ProxySelection] 连接清理失败:', error)
  }
}

interface ProxySelectionOptions {
  onSuccess?: () => void
  onError?: (error: any) => void
  enableConnectionCleanup?: boolean
}

export const useProxySelection = (options: ProxySelectionOptions = {}) => {
  const recordSelection = useRecordSelection()
  const forgetSelection = useForgetSelection()
  const { verge } = useVerge()

  const { onSuccess, onError, enableConnectionCleanup = true } = options

  const autoCloseConnection = verge?.auto_close_connection ?? false

  // 切换节点
  const syncTraySelection = useCallback(() => {
    mutate(() => syncTrayProxySelection(), {
      id: 'sync-tray-selection',
      errorNotice: false,
    }).catch((error) => {
      console.error('[ProxySelection] 托盘状态同步失败:', error)
    })
  }, [])

  const changeProxy = useCallback(
    async (
      groupName: string,
      proxyName: string,
      previousProxy?: string | null,
      fixed?: string | null,
    ) => {
      const unfix = fixed === proxyName
      try {
        await mutate(
          async () => {
            if (unfix) await unfixedProxy(groupName)
            else await selectNodeForGroup(groupName, proxyName)

            onSuccess?.()
            syncTraySelection()
            if (unfix) await forgetSelection(groupName)
            else await recordSelection(groupName, proxyName)
            void revalidateQueries([networkRoutesKey])

            if (
              enableConnectionCleanup &&
              autoCloseConnection &&
              previousProxy
            ) {
              void cleanupConnections(previousProxy)
            }
          },
          { id: `select-proxy-node:${groupName}`, errorNotice: false },
        )
        return true
      } catch (error) {
        onError?.(error)
        return false
      }
    },
    [
      autoCloseConnection,
      enableConnectionCleanup,
      forgetSelection,
      onError,
      onSuccess,
      recordSelection,
      syncTraySelection,
    ],
  )

  const handleSelectChange = useCallback(
    (groupName: string, previousProxy?: string, fixed?: string) =>
      (event: { target: { value: string } }) => {
        return changeProxy(groupName, event.target.value, previousProxy, fixed)
      },
    [changeProxy],
  )

  const handleProxyGroupChange = useCallback(
    (
      group: { name: string; now?: string | null; fixed?: string | null },
      proxy: { name: string },
    ) => {
      return changeProxy(group.name, proxy.name, group.now, group.fixed)
    },
    [changeProxy],
  )

  return {
    changeProxy,
    handleSelectChange,
    handleProxyGroupChange,
  }
}
