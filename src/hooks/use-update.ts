import { setCacheData, useQuery } from '@/services/query-client'
import { checkUpdateSafe, type AvailableUpdate } from '@/services/update'
import getSystem from '@/utils/get-system'

import { useVerge } from './use-verge'

const LAST_CHECK_KEY = 'last_check_update'
const REQUEST_KEY = ['updatePromptRequest']
export const supportsAppUpdates = ['windows', 'macos'].includes(getSystem())

const readLastCheckTime = (): number | null => {
  const stored = localStorage.getItem(LAST_CHECK_KEY)
  if (!stored) return null
  const ts = parseInt(stored, 10)
  return isNaN(ts) ? null : ts
}

const updateLastCheckTime = () => {
  const now = Date.now()
  localStorage.setItem(LAST_CHECK_KEY, now.toString())
  setCacheData([LAST_CHECK_KEY], now)
}

const fetchUpdate = async () => {
  const result = await checkUpdateSafe({ timeout: 15000 })
  updateLastCheckTime()
  return result
}

export const requestUpdate = async () => {
  const update = await fetchUpdate()
  if (update) await setCacheData(REQUEST_KEY, update)
  return update
}

export const clearUpdateRequest = () => setCacheData(REQUEST_KEY, null)

export const useUpdatePrompt = () => {
  const { verge } = useVerge()
  const { data: availableUpdate } = useQuery({
    queryKey: ['checkUpdate'],
    queryFn: fetchUpdate,
    enabled:
      supportsAppUpdates && !!verge && verge.notify_app_updates !== false,
    retry: 2,
    staleTime: 60 * 60 * 1000,
    refetchInterval: 24 * 60 * 60 * 1000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
  })

  const { data: requestedUpdate } = useQuery<AvailableUpdate | null>({
    queryKey: REQUEST_KEY,
    queryFn: () => null,
    revalidateOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  return { availableUpdate, requestedUpdate }
}

export const useLastUpdateCheck = () => {
  const { data: lastCheckUpdate } = useQuery({
    queryKey: [LAST_CHECK_KEY],
    queryFn: readLastCheckTime,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })

  return lastCheckUpdate ?? null
}
