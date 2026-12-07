import { createBrowserRouter, Navigate } from 'react-router'

import Layout from './_layout'
import { navItems } from './_navigation'
import { navigationItems } from './_navigation-meta'
import HomePage from './home'

export const router = createBrowserRouter([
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
