import {
  AppsRounded,
  ChevronRightRounded,
  CloudOutlined,
  HelpOutlineRounded,
  HistoryEduOutlined,
  LanguageRounded,
  RouteOutlined,
  SettingsOutlined,
  SpeedOutlined,
} from '@mui/icons-material'
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Grid,
  Skeleton,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { Suspense, lazy, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'

import { BasePage } from '@/components/base'
import { DetailDisclosure } from '@/components/base/detail-disclosure'
import { CurrentProxyCard } from '@/components/home/current-proxy-card'
import { EnhancedCard } from '@/components/home/enhanced-card'
import { EnhancedTrafficStats } from '@/components/home/enhanced-traffic-stats'
import { HomeProfileCard } from '@/components/home/home-profile-card'
import { NetworkManagementCard } from '@/components/home/network-management-card'
import { useProfiles } from '@/hooks/use-profiles'
import { useVerge } from '@/hooks/use-verge'
import {
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import { entry_lightweight_mode } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { openExternalUrl } from '@/utils/open-external-url'
import parseTraffic from '@/utils/parse-traffic'

import { navigationItems } from './_navigation-meta'
import SubscriptionManager from './profiles'

import './home.scss'

const preloadTestCard = () =>
  import('@/components/home/test-card').then((module) => ({
    default: module.TestCard,
  }))
const preloadIpInfoCard = () =>
  import('@/components/home/ip-info-card').then((module) => ({
    default: module.IpInfoCard,
  }))
const preloadClashInfoCard = () =>
  import('@/components/home/clash-info-card').then((module) => ({
    default: module.ClashInfoCard,
  }))
const preloadSystemInfoCard = () =>
  import('@/components/home/system-info-card').then((module) => ({
    default: module.SystemInfoCard,
  }))

const LazyTestCard = lazy(preloadTestCard)
const LazyIpInfoCard = lazy(preloadIpInfoCard)
const LazyClashInfoCard = lazy(preloadClashInfoCard)
const LazySystemInfoCard = lazy(preloadSystemInfoCard)

// Used by bootstrap to initiate optional card imports without blocking render.
// eslint-disable-next-line react-refresh/only-export-components
export const preloadHomePageCards = () =>
  Promise.all([
    preloadTestCard().catch(() => {}),
    preloadIpInfoCard().catch(() => {}),
    preloadClashInfoCard().catch(() => {}),
    preloadSystemInfoCard().catch(() => {}),
  ])

// 定义首页卡片设置接口
interface HomeCardsSettings {
  profile: boolean
  proxy: boolean
  traffic: boolean
  info: boolean
  clashinfo: boolean
  systeminfo: boolean
  test: boolean
  ip: boolean
  [key: string]: boolean
}

const DEFAULT_HOME_CARDS: HomeCardsSettings = {
  info: false,
  profile: true,
  proxy: true,
  traffic: true,
  clashinfo: true,
  systeminfo: true,
  test: true,
  ip: true,
}

const serializeCardFlags = (cards: HomeCardsSettings) =>
  Object.keys(cards)
    .sort()
    .map((key) => `${key}:${cards[key] ? 1 : 0}`)
    .join('|')

// 首页设置对话框组件接口
interface HomeSettingsDialogProps {
  onClose: () => void
  homeCards: HomeCardsSettings
}

// 首页设置对话框组件
const HomeSettingsDialog = ({
  onClose,
  homeCards,
}: HomeSettingsDialogProps) => {
  const { t } = useTranslation()
  const [cards, setCards] = useState<HomeCardsSettings>(homeCards)
  const { patchVerge } = useVerge()

  const handleToggle = (key: string) => {
    setCards((prev: HomeCardsSettings) => ({
      ...prev,
      [key]: !prev[key],
    }))
  }

  const handleSave = async () => {
    await patchVerge({ home_cards: cards })
    onClose()
  }

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('home.page.settings.title')}</DialogTitle>
      <DialogContent>
        <FormGroup>
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.profile || false}
                onChange={() => handleToggle('profile')}
              />
            }
            label={t('home.page.settings.cards.profile')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.proxy || false}
                onChange={() => handleToggle('proxy')}
              />
            }
            label={t('home.page.settings.cards.currentProxy')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.traffic || false}
                onChange={() => handleToggle('traffic')}
              />
            }
            label={t('home.page.settings.cards.traffic')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.test || false}
                onChange={() => handleToggle('test')}
              />
            }
            label={t('home.page.settings.cards.tests')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.ip || false}
                onChange={() => handleToggle('ip')}
              />
            }
            label={t('home.page.settings.cards.ip')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.clashinfo || false}
                onChange={() => handleToggle('clashinfo')}
              />
            }
            label={t('home.page.settings.cards.clashInfo')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.systeminfo || false}
                onChange={() => handleToggle('systeminfo')}
              />
            }
            label={t('home.page.settings.cards.systemInfo')}
          />
        </FormGroup>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('shared.actions.cancel')}</Button>
        <Button onClick={handleSave} color="primary">
          {t('shared.actions.save')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

const HomePage = () => {
  const { t } = useTranslation()
  const { verge } = useVerge()
  const { current, profiles, error, mutateProfiles } = useProfiles()
  const { pathname } = useLocation()
  const [managing, setManaging] = useState(
    pathname === navigationItems.profiles.path,
  )
  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const mode = clashConfig?.mode?.toLowerCase()
  const group =
    mode === 'global'
      ? proxyView?.global
      : mode === 'rule'
        ? proxyView?.groups.find(
            (item) =>
              !item.hidden &&
              item.now &&
              (item.type === 'Selector' || item.type === 'URLTest'),
          )
        : undefined
  const hasProfiles = profiles?.items?.some(
    (item) => item.type === 'remote' || item.type === 'local',
  )
  const extra = current?.extra
  const profileSummary = error
    ? t('home.page.daily.profileError')
    : !profiles
      ? t('shared.statuses.loading')
      : extra && extra.total > 0
        ? t('home.page.daily.remaining', {
            amount: parseTraffic(
              Math.max(0, extra.total - extra.upload - extra.download),
            ).join(' '),
          })
        : current
          ? t('home.page.daily.profileReady')
          : hasProfiles
            ? t('home.page.daily.profileChoose')
            : t('home.page.daily.profileEmpty')

  // 设置弹窗的状态
  const [settingsOpen, setSettingsOpen] = useState(false)

  // 卡片显示状态
  const homeCards =
    (verge?.home_cards as HomeCardsSettings | undefined) ?? DEFAULT_HOME_CARDS

  // 文档链接函数
  const toGithubDoc = useLockFn(() =>
    openExternalUrl('https://clash-verge-rev.github.io/index.html').catch(
      showNotice.error,
    ),
  )

  // 新增：打开设置弹窗
  const openSettings = useCallback(() => {
    setSettingsOpen(true)
  }, [])

  const renderCard = useCallback(
    (cardKey: string, component: React.ReactNode, size: number = 6) => {
      if (!homeCards[cardKey]) return null

      return (
        <Grid size={size} key={cardKey}>
          {component}
        </Grid>
      )
    },
    [homeCards],
  )

  const criticalCards = useMemo(
    () => [
      renderCard(
        'profile',
        <HomeProfileCard current={current} onProfileUpdated={mutateProfiles} />,
      ),
      renderCard('proxy', <CurrentProxyCard />),
    ],
    [current, mutateProfiles, renderCard],
  )

  const nonCriticalCards = useMemo(
    () => [
      renderCard(
        'traffic',
        <EnhancedCard
          title={t('home.page.cards.trafficStats')}
          icon={<SpeedOutlined />}
          iconColor="secondary"
        >
          <EnhancedTrafficStats />
        </EnhancedCard>,
        12,
      ),
      renderCard(
        'test',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyTestCard />
        </Suspense>,
      ),
      renderCard(
        'ip',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyIpInfoCard />
        </Suspense>,
      ),
      renderCard(
        'clashinfo',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyClashInfoCard />
        </Suspense>,
      ),
      renderCard(
        'systeminfo',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazySystemInfoCard />
        </Suspense>,
      ),
    ],
    [t, renderCard],
  )
  return (
    <BasePage
      title={t('home.page.title')}
      header={
        <Button
          size="small"
          onClick={toGithubDoc}
          startIcon={<HelpOutlineRounded />}
        >
          {t('home.page.tooltips.manual')}
        </Button>
      }
    >
      <main className="overview">
        <NetworkManagementCard
          firstUse={Boolean(profiles && !error && !hasProfiles)}
          onAdd={() => setManaging(true)}
        />
        <section>
          <h2>{t('home.page.daily.connection')}</h2>
          <div className="overview-list">
            <button
              type="button"
              className="subscription-toggle"
              aria-expanded={managing}
              aria-controls="subscriptions"
              onClick={() => setManaging(!managing)}
            >
              <span className="overview-icon">
                <CloudOutlined />
              </span>
              <span className="overview-label">
                <strong>{t('home.page.daily.profile')}</strong>
                <small>{profileSummary}</small>
              </span>
              <span className="overview-action">
                {t(
                  managing
                    ? 'home.page.daily.collapse'
                    : !profiles || error || current
                      ? 'home.page.daily.manage'
                      : hasProfiles
                        ? 'home.page.daily.choose'
                        : 'home.page.daily.add',
                )}
              </span>
              <ChevronRightRounded />
            </button>
            <div id="subscriptions" hidden={!managing}>
              {managing && <SubscriptionManager />}
            </div>
            <Link to={navigationItems.proxies.path}>
              <span className="overview-icon">
                <RouteOutlined />
              </span>
              <span className="overview-label">
                <strong>{t('home.page.daily.route')}</strong>
                <small>
                  {current && group?.now
                    ? t('home.page.daily.groupSelection', {
                        group: group.name,
                        line: group.now.startsWith('Smart · ')
                          ? (proxyView?.groups.find(
                              (child) => child.name === group.now,
                            )?.now ?? t('proxies.page.labels.auto'))
                          : group.now,
                      })
                    : t('home.page.daily.routeHint')}
                </small>
              </span>
              <span className="overview-action">
                {t('home.page.daily.choose')}
              </span>
              <ChevronRightRounded />
            </Link>
          </div>
        </section>
        <section>
          <h2>{t('home.page.daily.exceptions')}</h2>
          <div className="overview-shortcuts">
            <Link to={navigationItems.applications.path}>
              <span className="overview-icon">
                <AppsRounded />
              </span>
              <span className="overview-label">
                <strong>
                  {t('layout.components.navigation.tabs.applications')}
                </strong>
                <small>{t('home.page.daily.appsHint')}</small>
              </span>
              <ChevronRightRounded />
            </Link>
            <Link to={navigationItems.websites.path}>
              <span className="overview-icon">
                <LanguageRounded />
              </span>
              <span className="overview-label">
                <strong>
                  {t('layout.components.navigation.tabs.websites')}
                </strong>
                <small>{t('home.page.daily.sitesHint')}</small>
              </span>
              <ChevronRightRounded />
            </Link>
          </div>
        </section>
        <DetailDisclosure
          title={t('home.page.daily.details')}
          description={t('home.page.daily.detailsHint')}
        >
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, my: 1 }}>
            <Button
              size="small"
              startIcon={<SettingsOutlined />}
              onClick={openSettings}
            >
              {t('home.page.tooltips.settings')}
            </Button>
            <Button
              size="small"
              startIcon={<HistoryEduOutlined />}
              onClick={() =>
                void mutate(() => entry_lightweight_mode(), {
                  id: 'entry-lightweight-mode',
                }).catch(() => {})
              }
            >
              {t('home.page.tooltips.lightweightMode')}
            </Button>
          </Box>
          <Grid container spacing={1.5} columns={{ xs: 6, md: 12 }}>
            {criticalCards}
            {nonCriticalCards}
          </Grid>
        </DetailDisclosure>
      </main>

      {/* 首页设置弹窗 */}
      {settingsOpen && (
        <HomeSettingsDialog
          key={serializeCardFlags(homeCards)}
          onClose={() => setSettingsOpen(false)}
          homeCards={homeCards}
        />
      )}
    </BasePage>
  )
}

export default HomePage
