import PowerSettingsNewRounded from '@mui/icons-material/PowerSettingsNewRounded'
import { Alert, Box, Button, Switch, Typography } from '@mui/material'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  changeNetworkManagement,
  networkRouteError,
  networkRoutesQuery,
} from '@/services/network-routes'
import { useQuery } from '@/services/query-client'

export function NetworkManagementCard() {
  const { t } = useTranslation()
  const { data, error: loadError, refetch } = useQuery(networkRoutesQuery)
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState('')
  const enabled = data?.system_proxy === true

  async function toggle(next: boolean) {
    setError('')
    setChanging(true)
    try {
      await changeNetworkManagement(next)
    } catch (reason) {
      const code =
        reason && typeof reason === 'object' && 'code' in reason
          ? reason.code
          : null
      if (code === 'networkRouteProxyConflict') {
        setError(t('home.page.management.proxyConflict'))
      } else {
        setError(networkRouteError(reason))
      }
    } finally {
      setChanging(false)
    }
  }

  return (
    <Box
      component="section"
      aria-labelledby="network-management-title"
      sx={({ palette }) => ({
        '--management-accent': palette.mode === 'dark' ? '#a5e4d3' : '#126355',
        bgcolor: palette.mode === 'dark' ? '#20332d' : '#eef6f2',
        border: '1px solid',
        borderColor: palette.mode === 'dark' ? '#3e5750' : '#d4e5de',
        borderRadius: 3,
        px: { xs: 1.5, sm: 2.5 },
        py: 2,
      })}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          flexWrap: 'wrap',
        }}
      >
        <Box
          aria-hidden
          sx={{
            display: 'grid',
            placeItems: 'center',
            width: 42,
            height: 42,
            borderRadius: 2,
            bgcolor: 'background.paper',
            color: 'var(--management-accent)',
          }}
        >
          <PowerSettingsNewRounded />
        </Box>
        <Box sx={{ flex: '1 1 190px' }}>
          <Typography
            component="h2"
            variant="h6"
            id="network-management-title"
            sx={{ fontWeight: 700 }}
          >
            {t('home.page.management.title')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('home.page.management.description')}
          </Typography>
        </Box>
        <Box
          sx={{ display: 'flex', alignItems: 'center', gap: 0.75, ml: 'auto' }}
        >
          <Typography
            variant="body2"
            role="status"
            color={enabled ? 'var(--management-accent)' : 'text.secondary'}
            sx={{ fontWeight: 650 }}
          >
            {changing
              ? t('home.page.management.updating')
              : data
                ? t(
                    enabled
                      ? 'home.page.management.enabled'
                      : 'home.page.management.off',
                  )
                : t('home.page.management.unavailable')}
          </Typography>
          <Switch
            checked={enabled}
            disabled={changing || !data}
            onChange={(_, next) => void toggle(next)}
            slotProps={{
              input: { 'aria-label': t('home.page.management.switchLabel') },
            }}
            sx={{
              '& .MuiSwitch-switchBase.Mui-checked': {
                color: 'var(--management-accent)',
              },
              '& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track': {
                bgcolor: 'var(--management-accent)',
              },
            }}
          />
        </Box>
      </Box>
      {(error || loadError) && (
        <Alert
          severity="error"
          sx={{ mt: 1.5 }}
          action={
            loadError && (
              <Button onClick={() => void refetch()}>
                {t('home.page.management.retry')}
              </Button>
            )
          }
        >
          {error || t('home.page.management.loadError')}
        </Alert>
      )}
    </Box>
  )
}
