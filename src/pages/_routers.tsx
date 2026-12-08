import { createBrowserRouter, Navigate } from 'react-router'

import { ControlCenterCard } from '@/components/home/control-center-popover'

import Layout from './_layout'
import { navItems } from './_navigation'
import { navigationItems } from './_navigation-meta'
import HomePage from './home'

export const router = createBrowserRouter([
  {
    path: '/popover',
    element: (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 8,
          background: 'transparent',
        }}
      >
        <ControlCenterCard />
      </div>
    ),
  },
  {
    path: '/',
    Component: Layout,
    children: [
      ...navItems.map(({ path, Component }) => ({ path, Component })),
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
