import { Link, useLocation } from 'react-router'

import { useSlidingLens } from '@/hooks/use-sliding-lens'
import { navigationItems } from '@/pages/_navigation-meta'

interface SubNavTabItem {
  label: string
  path: string
}

const ROUTING_TABS = [
  { label: '应用', path: navigationItems.applications.path },
  { label: '网站', path: navigationItems.websites.path },
]

const LINE_TABS = [
  { label: '线路检测', path: navigationItems.dashboard.path },
  { label: '全部线路', path: navigationItems.proxies.path },
  { label: '我的组合', path: navigationItems.dashboard.path + '?tab=groups' },
]

const PULSE_TABS = [
  { label: '实时连接', path: navigationItems.connections.path },
  { label: '路由规则', path: navigationItems.rules.path },
  { label: '内核日志', path: navigationItems.logs.path },
]

export function SubNavTabs({ items }: { items: readonly SubNavTabItem[] }) {
  const { pathname, search } = useLocation()
  const tab = new URLSearchParams(search).get('tab')
  const activePath =
    items.find((item) => tab && item.path === pathname + '?tab=' + tab)?.path ??
    pathname
  const { containerRef, lensRef } = useSlidingLens<HTMLElement>(activePath)

  return (
    <nav
      ref={containerRef}
      className="sub-nav-tabs"
      aria-label="子视图切换"
      data-tauri-drag-region="false"
    >
      <span ref={lensRef} className="sub-nav-tabs__lens" aria-hidden="true" />
      {items.map((item) => {
        const active = activePath === item.path
        return (
          <Link
            key={item.path}
            to={item.path}
            replace={pathname === navigationItems.settings.path}
            data-lens-key={item.path}
            aria-current={active ? 'page' : undefined}
            className={`sub-nav-tabs__tab${active ? ' is-active' : ''}`}
          >
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}

export function RoutingSubNav() {
  return <SubNavTabs items={ROUTING_TABS} />
}

export function LineSubNav() {
  return <SubNavTabs items={LINE_TABS} />
}

export function PulseSubNav() {
  return <SubNavTabs items={PULSE_TABS} />
}
