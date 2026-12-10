import { createBrowserRouter, Navigate, redirect } from 'react-router'

import { PopoverShell } from '@/components/home/control-center-popover'
import { customGroupsWorkbenchPath } from '@/services/network-routes'

import Layout from './_layout'
import { navItems } from './_navigation'
import { navigationItems } from './_navigation-meta'
import HomePage from './home'
import ApplicationRoutes from './network-routes'

export const router = createBrowserRouter([
  {
    path: '/popover',
    Component: PopoverShell,
  },
  {
    path: '/',
    Component: Layout,
    children: [
      ...navItems.map(({ path, Component }) => ({ path, Component })),
      {
        path: '/network-routes',
        loader: ({ request }) => {
          if (
            new URL(request.url).searchParams.get('workbench') ===
            'custom-groups'
          ) {
            return redirect(customGroupsWorkbenchPath)
          }
          return null
        },
        Component: ApplicationRoutes,
      },
      {
        path: navigationItems.profiles.path,
        element: <HomePage key="subscriptions" />,
      },
      {
        path: '/unlock',
        element: <Navigate replace to={navigationItems.dashboard.path} />,
      },
    ],
  },
])
