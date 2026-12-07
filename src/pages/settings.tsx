import { GitHub, HelpOutlineRounded } from '@mui/icons-material'
import { Box, ButtonGroup, IconButton, Grid } from '@mui/material'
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
        <ButtonGroup
          variant="contained"
          aria-label={t('settings.page.actionsGroupLabel')}
        >
          <IconButton
            size="medium"
            color="inherit"
            title={t('settings.page.actions.manual')}
            onClick={toGithubDoc}
          >
            <HelpOutlineRounded fontSize="inherit" />
          </IconButton>
          <IconButton
            size="medium"
            color="inherit"
            title={t('settings.page.actions.github')}
            onClick={toGithubRepo}
          >
            <GitHub fontSize="inherit" />
          </IconButton>
        </ButtonGroup>
      }
    >
      <Box sx={{ maxWidth: 920, mx: 'auto', p: 1 }}>
        <Grid container spacing={1.5} columns={{ xs: 6, md: 12 }}>
          <Grid size={6}>
            <Box sx={{ borderRadius: 3, bgcolor: 'var(--card-surface)' }}>
              <SettingSystem onError={onError} />
            </Box>
          </Grid>
          <Grid size={6}>
            <Box sx={{ borderRadius: 3, bgcolor: 'var(--card-surface)' }}>
              <SettingVergeBasic onError={onError} />
            </Box>
          </Grid>
        </Grid>
        <DetailDisclosure
          title={t('settings.page.advanced')}
          description={t('settings.page.advancedHint')}
        >
          <Grid container spacing={1.5} columns={{ xs: 6, md: 12 }}>
            <Grid size={6}>
              <Box sx={{ borderRadius: 3, bgcolor: 'var(--card-surface)' }}>
                <SettingClash onError={onError} />
              </Box>
            </Grid>
            <Grid size={6}>
              <Box sx={{ borderRadius: 3, bgcolor: 'var(--card-surface)' }}>
                <SettingVergeAdvanced onError={onError} />
              </Box>
            </Grid>
          </Grid>
        </DetailDisclosure>
      </Box>
    </BasePage>
  )
}

export default SettingPage
