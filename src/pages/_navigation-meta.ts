export const navigationItems = {
  dashboard: {
    label: 'layout.components.navigation.tabs.dashboard',
    path: '/dashboard',
  },
  applications: {
    label: 'layout.components.navigation.tabs.applications',
    path: '/',
  },
  websites: {
    label: 'layout.components.navigation.tabs.websites',
    path: '/websites',
  },
  home: { label: 'layout.components.navigation.tabs.home', path: '/overview' },
  proxies: {
    label: 'layout.components.navigation.tabs.proxies',
    path: '/proxies',
  },
  profiles: {
    label: 'layout.components.navigation.tabs.profiles',
    path: '/profile',
  },
  connections: {
    label: 'layout.components.navigation.tabs.connections',
    path: '/connections',
  },
  rules: { label: 'layout.components.navigation.tabs.rules', path: '/rules' },
  logs: { label: 'layout.components.navigation.tabs.logs', path: '/logs' },
  settings: {
    label: 'layout.components.navigation.tabs.settings',
    path: '/settings',
  },
} as const
