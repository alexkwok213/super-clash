import { GitHub, HelpOutlineRounded } from '@mui/icons-material'
import { Box, Grid, IconButton, Tooltip } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useTranslation } from 'react-i18next'

import { BasePage } from '@/components/base'
import { DetailDisclosure } from '@/components/base/detail-disclosure'
import SettingClash from '@/components/setting/setting-clash'
import SettingSystem from '@/components/setting/setting-system'
import SettingVergeAdvanced from '@/components/setting/setting-verge-advanced'
import SettingVergeBasic from '@/components/setting/setting-verge-basic'
import { showNotice } from '@/services/notice-service'
import { openExternalUrl } from '@/utils/open-external-url'

const glassCardSx = {
  borderRadius: '20px',
  background: 'var(--glass-surface)',
  border: '1px solid var(--glass-outline)',
  boxShadow: 'var(--glass-shadow)',
  overflow: 'hidden',
} as const

const SettingPage = () => {
  const { t } = useTranslation()

  const onError = (err: any) => {
    showNotice.error(err)
  }

  const toGithubRepo = useLockFn(() =>
    openExternalUrl('https://github.com/alexkwok213/super-clash').catch(
      onError,
    ),
  )

  const toGithubDoc = useLockFn(() =>
    openExternalUrl('https://clash-verge-rev.github.io/index.html').catch(
      onError,
    ),
  )

  return (
    <BasePage
      title={t('settings.page.title')}
      header={
        <Box
          sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}
          aria-label={t('settings.page.actionsGroupLabel')}
        >
          <Tooltip title={t('settings.page.actions.manual')}>
            <IconButton
              size="small"
              color="inherit"
              onClick={toGithubDoc}
              sx={{
                color: 'text.secondary',
                borderRadius: '10px',
                '&:hover': { bgcolor: 'var(--selection-color)' },
              }}
            >
              <HelpOutlineRounded fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={t('settings.page.actions.github')}>
            <IconButton
              size="small"
              color="inherit"
              onClick={toGithubRepo}
              sx={{
                color: 'text.secondary',
                borderRadius: '10px',
                '&:hover': { bgcolor: 'var(--selection-color)' },
              }}
            >
              <GitHub fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      }
    >
      <Box sx={{ maxWidth: 940, mx: 'auto', p: 1.5 }}>
        <Grid container spacing={2} columns={{ xs: 6, md: 12 }}>
          <Grid size={6}>
            <Box sx={glassCardSx}>
              <SettingSystem onError={onError} />
            </Box>
          </Grid>
          <Grid size={6}>
            <Box sx={glassCardSx}>
              <SettingVergeBasic onError={onError} />
            </Box>
          </Grid>
        </Grid>
        <Box sx={{ mt: 2 }}>
          <DetailDisclosure
            title={t('settings.page.advanced')}
            description={t('settings.page.advancedHint')}
          >
            <Grid container spacing={2} columns={{ xs: 6, md: 12 }}>
              <Grid size={6}>
                <Box sx={glassCardSx}>
                  <SettingClash onError={onError} />
                </Box>
              </Grid>
              <Grid size={6}>
                <Box sx={glassCardSx}>
                  <SettingVergeAdvanced onError={onError} />
                </Box>
              </Grid>
            </Grid>
          </DetailDisclosure>
        </Box>
      </Box>
    </BasePage>
  )
}

export default SettingPage
