import TuneRounded from '@mui/icons-material/TuneRounded'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import { useProfiles } from '@/hooks/use-profiles'
import {
  useAppRefreshers,
  useClashConfigData,
} from '@/providers/app-data-context'
import type { SmartRoute } from '@/services/bindings'
import {
  networkRouteError,
  networkRoutesQuery,
  saveNetworkRule,
} from '@/services/network-routes'
import { useQuery } from '@/services/query-client'

import { matchingCandidates } from './route-options'
import { SmartRouteFields } from './smart-route-fields'

export function GroupAutomaticRoute({ groupName }: { groupName: string }) {
  const { current } = useProfiles()
  const { clashConfig } = useClashConfigData()
  const { refreshProxy } = useAppRefreshers()
  const { data } = useQuery(networkRoutesQuery)
  const [session, setSession] = useState<{
    profile: string
    route: SmartRoute
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const profile = current?.uid

  if (!profile || clashConfig?.mode?.toLowerCase() !== 'rule') return null

  const draft = session?.profile === profile ? session.route : null
  const setDraft = (route: SmartRoute | null) =>
    setSession(route ? { profile, route } : null)
  const selector = {
    kind: 'group',
    value: { profile, name: groupName },
  } as const
  const target = data?.rules.find(
    ({ selector: stored }) =>
      stored.kind === 'group' &&
      stored.value.profile === profile &&
      stored.value.name === groupName,
  )?.target
  const saved = target?.kind === 'smart' ? target.value : null
  const candidates = data?.smart_candidates ?? []

  async function apply(route: SmartRoute | null) {
    setSaving(true)
    setError('')
    try {
      await saveNetworkRule(
        selector,
        route ? { kind: 'smart', value: route } : null,
      )
      setDraft(null)
      void refreshProxy().catch(() => {})
    } catch (reason) {
      setError(networkRouteError(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Tooltip title="自动选择策略">
        <span>
          <IconButton
            size="small"
            aria-label="自动选择策略"
            color={saved ? 'primary' : 'default'}
            disabled={!data}
            onClick={(event) => {
              event.stopPropagation()
              setError('')
              setDraft(
                saved ?? { region: 'any', probe: 'web', allowFallback: false },
              )
            }}
          >
            <TuneRounded fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      {draft && (
        <Dialog
          open
          maxWidth="xs"
          fullWidth
          onClick={(event) => event.stopPropagation()}
          onClose={saving ? undefined : () => setDraft(null)}
        >
          <DialogTitle>{groupName} · 自动选择策略</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 0.5 }}>
              <SmartRouteFields
                route={draft}
                candidates={candidates}
                onChange={setDraft}
                disabled={saving}
              />
              {error && (
                <Typography role="alert" color="error">
                  {error}
                </Typography>
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            {saved && (
              <Button
                sx={{ mr: 'auto' }}
                disabled={saving}
                onClick={() => void apply(null)}
              >
                恢复手动
              </Button>
            )}
            <Button disabled={saving} onClick={() => setDraft(null)}>
              取消
            </Button>
            <Button
              variant="contained"
              disabled={
                saving || matchingCandidates(candidates, draft).length === 0
              }
              onClick={() => void apply(draft)}
            >
              保存自动策略
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  )
}
