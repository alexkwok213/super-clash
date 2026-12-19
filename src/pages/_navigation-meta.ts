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

export const settingsTabs = [
  {
    label: '连接',
    path: '/settings',
    keywords: 'TUN 虚拟网卡 系统代理 接入 开机自启 静默启动',
  },
  {
    label: '分流',
    path: '/settings?tab=routing',
    keywords: '国内直连 国内网站 应用默认线路 内置预设 后台 重置',
  },
  {
    label: '偏好',
    path: '/settings?tab=preferences',
    keywords: '外观 语言 主题 快捷键 启动页 布局',
  },
  {
    label: '内核',
    path: '/settings?tab=core',
    keywords: 'Mihomo 端口 DNS IPv6 GeoData 局域网',
  },
  {
    label: '维护',
    path: '/settings?tab=maintenance',
    keywords: '备份 版本 配置文件 日志目录 轻量模式 导出诊断',
  },
]
