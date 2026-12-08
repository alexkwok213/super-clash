import { Link, useLocation } from 'react-router'

import { useSlidingLens } from '@/hooks/use-sliding-lens'
import { navigationItems } from '@/pages/_navigation-meta'

export interface SubNavTabItem {
  label: string
  path: string
}

const ROUTING_TABS: readonly SubNavTabItem[] = [
  { label: '应用', path: navigationItems.applications.path },
  { label: '网站', path: navigationItems.websites.path },
  { label: '全部线路', path: navigationItems.proxies.path },
]

const PULSE_TABS: readonly SubNavTabItem[] = [
  { label: '测速与解锁', path: navigationItems.dashboard.path },
  { label: '实时连接', path: navigationItems.connections.path },
  { label: '路由规则', path: navigationItems.rules.path },
  { label: '内核日志', path: navigationItems.logs.path },
]

export function SubNavTabs({ items }: { items: readonly SubNavTabItem[] }) {
  const { pathname } = useLocation()
  const activePath = items.some((item) => item.path === pathname)
    ? pathname
    : null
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
        const active = pathname === item.path
        return (
          <Link
            key={item.path}
            to={item.path}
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

export function PulseSubNav() {
  return <SubNavTabs items={PULSE_TABS} />
}
