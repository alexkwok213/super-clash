import AutoModeRounded from '@mui/icons-material/AutoModeRounded'
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import { useAppRefreshers, useProxiesData } from '@/providers/app-data-context'
import type { SmartRoute } from '@/services/bindings'
import {
  networkRouteError,
  networkRoutesQuery,
  saveNetworkRule,
} from '@/services/network-routes'
import { useQuery } from '@/services/query-client'

import {
  matchingCandidates,
  smartRegionLabel,
  smartProbes,
} from './route-options'
import { SmartRouteFields } from './smart-route-fields'

export function SmartRoutePanel({ profile }: { profile: string }) {
  const { proxyView } = useProxiesData()
  const { refreshProxy } = useAppRefreshers()
  const { data, error: loadError } = useQuery(networkRoutesQuery)
  const [name, setName] = useState('')
  const [draft, setDraft] = useState<SmartRoute | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const groups =
    proxyView?.groups.filter(
      (group) => group.type === 'Selector' && !group.hidden,
    ) ?? []
  const group = groups.find((item) => item.name === name) ?? groups[0]
  if (!group) return null
  function savedFor(groupName: string) {
    const target = data?.rules.find(
      ({ selector }) =>
        selector.kind === 'group' &&
        selector.value.profile === profile &&
        selector.value.name === groupName,
    )?.target
    return target?.kind === 'smart' ? target.value : undefined
  }
  const saved = savedFor(group.name)
  const current = proxyView?.groups.find(
    (child) => child.name === group.now,
  )?.now
  const candidates = data?.smart_candidates ?? []
  function edit(groupName: string) {
    setName(groupName)
    setDraft(savedFor(groupName) ?? { region: 'any', probe: 'web' })
    setError('')
  }
  async function apply(route: SmartRoute | null) {
    setSaving(true)
    setError('')
    try {
      await saveNetworkRule(
        { kind: 'group', value: { profile, name: group.name } },
        route ? { kind: 'smart', value: route } : null,
      )
      setDraft(null)
      void refreshProxy()
    } catch (reason) {
      setError(networkRouteError(reason))
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <Stack
        direction="row"
        spacing={1.25}
        sx={{
          alignItems: 'center',
          mx: 1.5,
          mb: 1,
          px: 1.75,
          py: 1,
          borderRadius: '16px',
          background: 'var(--surface-panel)',
          backdropFilter: 'var(--glass-blur)',
          WebkitBackdropFilter: 'var(--glass-blur)',
          border: '1px solid var(--hairline)',
          boxShadow: 'var(--glass-rim)',
        }}
      >
        <AutoModeRounded
          sx={{
            fontSize: 18,
            color: saved ? 'var(--primary-main)' : 'var(--text-secondary)',
            flexShrink: 0,
          }}
        />
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'baseline',
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          <Typography sx={{ fontSize: '0.84375rem', fontWeight: 600 }}>
            智能选线{saved && ' · ' + smartRegionLabel(saved.region)}
          </Typography>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ fontSize: '0.78rem', overflowWrap: 'anywhere' }}
          >
            {loadError
              ? '无法读取选线设置，请稍后重试。'
              : saved
                ? group.name +
                  ' · ' +
                  smartProbes[saved.probe] +
                  ' · ' +
                  (matchingCandidates(candidates, saved).length
                    ? current
                      ? '当前 ' + current
                      : '自动测速中'
                    : '没有符合条件的线路，已暂停')
                : '按地区和用途自动挑选最低延迟线路'}
          </Typography>
        </Box>
        <Button
          size="small"
          variant={saved ? 'outlined' : 'contained'}
          disabled={!data || Boolean(loadError)}
          onClick={() => edit(group.name)}
        >
          {saved ? '调整选线' : '设置智能选线'}
        </Button>
      </Stack>
      {draft && group.name === name && (
        <Dialog
          open
          maxWidth="xs"
          fullWidth
          onClose={saving ? undefined : () => setDraft(null)}
        >
          <DialogTitle>智能选线</DialogTitle>
          <DialogContent>
            <Stack spacing={2.25} sx={{ pt: 0.5 }}>
              {groups.length > 1 && (
                <TextField
                  select
                  size="small"
                  label="线路组"
                  value={group.name}
                  disabled={saving}
                  onChange={(event) => edit(event.target.value)}
                >
                  {groups.map((item) => (
                    <MenuItem key={item.name} value={item.name}>
                      {item.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
              <Typography variant="body2" color="text.secondary">
                仅接管当前订阅的「{group.name}
                」组。要单独设置某个应用或网站，请到「应用联网」或「网站联网」。
              </Typography>
              <SmartRouteFields
                route={draft}
                candidates={candidates}
                onChange={setDraft}
                disabled={saving}
              />
              {error && (
                <Typography variant="body2" color="error" role="alert">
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
                saving ||
                group.name !== name ||
                !matchingCandidates(candidates, draft).length
              }
              onClick={() => void apply(draft)}
            >
              {saved ? '保存' : '开启智能选线'}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  )
}
