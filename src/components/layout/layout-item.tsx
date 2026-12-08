import {
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
} from '@mui/material'
import type { ReactNode } from 'react'
import { useMatch, useResolvedPath } from 'react-router'

import type { SortableItemRenderProps } from '@/components/base/sortable-item'
import { usePageNavigation } from '@/hooks/use-page-navigation'
import { useVerge } from '@/hooks/use-verge'

interface Props {
  to: string
  children: string
  icon: ReactNode[]
  sortable?: SortableItemRenderProps
  parentActive?: boolean
}
export const LayoutItem = (props: Props) => {
  const { to, children, icon, sortable, parentActive } = props
  const { verge } = useVerge()
  const { menu_icon } = verge ?? {}
  const navCollapsed = verge?.collapse_navbar ?? false
  const resolved = useResolvedPath(to)
  const match = useMatch({ path: resolved.pathname, end: true })
  const navigate = usePageNavigation()

  const effectiveMenuIcon =
    navCollapsed && menu_icon === 'disable' ? 'monochrome' : menu_icon

  return (
    <ListItem
      ref={sortable?.ref}
      style={sortable?.style}
      sx={{ maxWidth: 250, mx: 'auto', padding: '2px 0' }}
    >
      <ListItemButton
        ref={sortable?.handleRef}
        selected={!!match || parentActive}
        aria-current={match ? 'page' : parentActive ? 'location' : undefined}
        sx={[
          {
            borderRadius: '11px',
            marginLeft: 1.25,
            paddingLeft: 1.5,
            paddingRight: 1.25,
            paddingTop: 0.85,
            paddingBottom: 0.85,
            marginRight: 1.25,
            cursor: 'pointer',
            border: '1px solid transparent',
            transition: 'all 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
            '& .MuiListItemText-primary': {
              color: 'text.primary',
              fontSize: '0.88rem',
              letterSpacing: '-0.01em',
              fontWeight: match || parentActive ? 600 : 450,
            },
          },
          ({ palette: { mode } }) => {
            const isLight = mode === 'light'
            const bgcolor = isLight
              ? 'rgba(255, 255, 255, 0.86)'
              : 'rgba(255, 255, 255, 0.09)'
            const borderColor = isLight
              ? 'rgba(15, 23, 42, 0.06)'
              : 'rgba(255, 255, 255, 0.12)'
            const shadow = isLight
              ? '0 4px 14px -4px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.95)'
              : '0 6px 18px -6px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.1)'
            return {
              '&:hover': {
                bgcolor: isLight
                  ? 'rgba(255, 255, 255, 0.5)'
                  : 'rgba(255, 255, 255, 0.05)',
              },
              '&.Mui-selected': {
                bgcolor,
                borderColor,
                boxShadow: shadow,
              },
              '&.Mui-selected:hover': { bgcolor },
              '&.Mui-selected .MuiListItemIcon-root': {
                color: isLight ? '#059669' : '#34d399',
              },
            }
          },
        ]}
        title={navCollapsed ? children : undefined}
        aria-label={navCollapsed ? children : undefined}
        onClick={() => navigate(resolved.pathname)}
      >
        {(effectiveMenuIcon === 'monochrome' || !effectiveMenuIcon) && (
          <ListItemIcon
            sx={{
              color: 'text.primary',
              minWidth: 33,
              cursor: 'inherit',
            }}
          >
            {icon[0]}
          </ListItemIcon>
        )}
        {effectiveMenuIcon === 'colorful' && (
          <ListItemIcon sx={{ minWidth: 33, cursor: 'inherit' }}>
            {icon[1]}
          </ListItemIcon>
        )}
        <ListItemText sx={{ textAlign: 'start' }} primary={children} />
      </ListItemButton>
    </ListItem>
  )
}
