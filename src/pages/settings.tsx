import {
  ArrowBackRounded,
  GitHub,
  HelpOutlineRounded,
} from '@mui/icons-material'
import { Box, Button, IconButton, Stack, Tooltip } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { BasePage } from '@/components/base'
import { DetailDisclosure } from '@/components/base/detail-disclosure'
import SettingClash from '@/components/setting/setting-clash'
import { SettingRoutingDefaults } from '@/components/setting/setting-routing-defaults'
import SettingSystem from '@/components/setting/setting-system'
import SettingVergeAdvanced from '@/components/setting/setting-verge-advanced'
import SettingVergeBasic from '@/components/setting/setting-verge-basic'
import { navigationItems } from '@/pages/_navigation-meta'
import { showNotice } from '@/services/notice-service'
import { openExternalUrl } from '@/utils/open-external-url'

const settingsGroupSx = {
  borderRadius: '18px',
  background: 'var(--surface-panel)',
  backdropFilter: 'var(--glass-blur)',
  WebkitBackdropFilter: 'var(--glass-blur)',
  border: '1px solid var(--hairline)',
  boxShadow: 'var(--glass-rim), var(--glass-depth)',
  overflow: 'hidden',
} as const

const SettingPage = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()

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

  const goBack = () => {
    if (window.history.length > 1) {
      void navigate(-1)
    } else {
      void navigate(navigationItems.home.path)
    }
  }

  return (
    <BasePage
      title={t('settings.page.title')}
      header={
        <Box
          sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}
          aria-label={t('settings.page.actionsGroupLabel')}
        >
          <Button
            size="small"
            startIcon={<ArrowBackRounded sx={{ fontSize: 16 }} />}
            onClick={goBack}
            sx={{ color: 'var(--text-secondary)', mr: 0.5 }}
          >
            返回
          </Button>
          <Tooltip title={t('settings.page.actions.manual')}>
            <IconButton
              size="small"
              color="inherit"
              onClick={toGithubDoc}
              sx={{
                color: 'var(--text-secondary)',
                borderRadius: '8px',
                '&:hover': { bgcolor: 'var(--surface-hover)' },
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
                color: 'var(--text-secondary)',
                borderRadius: '8px',
                '&:hover': { bgcolor: 'var(--surface-hover)' },
              }}
            >
              <GitHub fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      }
    >
      <Box sx={{ maxWidth: 760, mx: 'auto', py: 1.5, px: 1 }}>
        <Stack spacing={2}>
          <Box sx={settingsGroupSx}>
            <SettingSystem onError={onError} />
          </Box>
          <Box sx={settingsGroupSx}>
            <SettingRoutingDefaults onError={onError} />
          </Box>
          <Box sx={settingsGroupSx}>
            <SettingVergeBasic onError={onError} />
          </Box>
          <DetailDisclosure
            title={t('settings.page.advanced')}
            description={t('settings.page.advancedHint')}
          >
            <Stack spacing={2} sx={{ pt: 1 }}>
              <Box sx={settingsGroupSx}>
                <SettingClash onError={onError} />
              </Box>
              <Box sx={settingsGroupSx}>
                <SettingVergeAdvanced onError={onError} />
              </Box>
            </Stack>
          </DetailDisclosure>
        </Stack>
      </Box>
    </BasePage>
  )
}

export default SettingPage
