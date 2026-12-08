import { Activity, useState } from 'react'
import { matchPath, Outlet, useLocation } from 'react-router'

import { navigationItems } from '@/pages/_navigation-meta'
import DashboardPage from '@/pages/dashboard'
import HomePage from '@/pages/home'
import ApplicationRoutes, { WebsiteRoutes } from '@/pages/network-routes'
import ProxyPage from '@/pages/proxies'

import { TabActiveContext } from './tab-active-context'

const KEEP_ALIVE_TABS = [
  { path: navigationItems.home.path, page: <HomePage /> },
  { path: navigationItems.proxies.path, page: <ProxyPage /> },
  { path: navigationItems.applications.path, page: <ApplicationRoutes /> },
  { path: navigationItems.websites.path, page: <WebsiteRoutes /> },
  { path: navigationItems.dashboard.path, page: <DashboardPage /> },
]

export const KeepAliveOutlet = () => {
  const { pathname } = useLocation()
  const activePath = KEEP_ALIVE_TABS.find(({ path }) =>
    matchPath(path, pathname),
  )?.path

  const [mountedPaths, setMountedPaths] = useState<string[]>(() =>
    activePath ? [activePath] : [],
  )

  if (activePath && !mountedPaths.includes(activePath)) {
    setMountedPaths([...mountedPaths, activePath])
  }

  return (
    <>
      {KEEP_ALIVE_TABS.map(({ path, page }) => {
        if (!mountedPaths.includes(path)) return null
        const active = activePath === path
        return (
          <Activity key={path} mode={active ? 'visible' : 'hidden'}>
            <TabActiveContext value={active}>{page}</TabActiveContext>
          </Activity>
        )
      })}
      {!activePath && <Outlet />}
    </>
  )
}
