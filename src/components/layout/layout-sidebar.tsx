import { DragDropProvider, KeyboardSensor, PointerSensor } from '@dnd-kit/react'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import { Box, List, ListItemButton, Menu, MenuItem } from '@mui/material'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'

import { useVerge } from '@/hooks/use-verge'
import { useNavMenuOrder } from '@/pages/_layout/hooks'
import { navItems } from '@/pages/_navigation'
import { navigationItems } from '@/pages/_navigation-meta'

import brandIcon from '../../../src-tauri/icons/super-clash.svg?url'
import { SortableItem } from '../base'

import { LayoutItem } from './layout-item'
import { LayoutTraffic } from './layout-traffic'

type MenuContextPosition = { top: number; left: number }

interface LayoutSidebarProps {
  isCollapsed: boolean
}

const SENSORS = [PointerSensor, KeyboardSensor]
const mainPages = new Set(['/overview', '/dashboard', '/', '/websites', '/settings'])

export const LayoutSidebar = (props: LayoutSidebarProps) => {
  const { isCollapsed } = props
  const { pathname } = useLocation()
  const { t } = useTranslation()
  const { verge, mutateVerge, patchVerge } = useVerge()
  const [menuUnlocked, setMenuUnlocked] = useState(false)
  const [disclosure, setDisclosure] = useState({ path: '', open: false })
  const homeChild =
    pathname === navigationItems.profiles.path ||
    pathname === navigationItems.proxies.path
  const advanced =
    disclosure.path === pathname
      ? disclosure.open
      : !mainPages.has(pathname) && !homeChild
  const [menuContextPosition, setMenuContextPosition] =
    useState<MenuContextPosition | null>(null)

  const handleMenuOrderOptimisticUpdate = useCallback(
    (order: string[]) => {
      mutateVerge(
        (prev) => (prev ? { ...prev, menu_order: order } : prev),
        false,
      )
    },
    [mutateVerge],
  )

  const handleMenuOrderPersist = useCallback(
    (order: string[]) => patchVerge({ menu_order: order }),
    [patchVerge],
  )

  const {
    menuOrder,
    navItemMap,
    handleMenuDragEnd,
    isDefaultOrder,
    resetMenuOrder,
  } = useNavMenuOrder({
    enabled: menuUnlocked,
    items: navItems,
    storedOrder: verge?.menu_order,
    onOptimisticUpdate: handleMenuOrderOptimisticUpdate,
    onPersist: handleMenuOrderPersist,
  })

  const handleMenuContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      setMenuContextPosition({ top: event.clientY, left: event.clientX })
    },
    [],
  )

  const handleMenuContextClose = useCallback(() => {
    setMenuContextPosition(null)
  }, [])

  const handleResetMenuOrder = useCallback(() => {
    setMenuContextPosition(null)
    void resetMenuOrder()
  }, [resetMenuOrder])

  const handleUnlockMenu = useCallback(() => {
    setMenuUnlocked(true)
    setMenuContextPosition(null)
  }, [])

  const handleLockMenu = useCallback(() => {
    setMenuUnlocked(false)
    setMenuContextPosition(null)
  }, [])

  const handleToggleNavCollapsed = useCallback(() => {
    setMenuContextPosition(null)
    void patchVerge({ collapse_navbar: !isCollapsed })
  }, [isCollapsed, patchVerge])

  // Navigation menu items
  const navMenuItem = (path: string, index: number) => {
    const item = navItemMap.get(path)
    if (!item) return null

    // A registered sortable, even a disabled one, gets the drag-and-drop ARIA
    // attributes, so screen readers announce every item as a disabled draggable.
    if (!menuUnlocked) {
      return (
        <LayoutItem
          key={item.path}
          to={item.path}
          icon={item.icon}
          parentActive={
            item.path === navigationItems.home.path && homeChild && !advanced
          }
        >
          {t(item.label)}
        </LayoutItem>
      )
    }

    return (
      <SortableItem key={item.path} id={item.path} index={index}>
        {(sortable) => (
          <LayoutItem to={item.path} icon={item.icon} sortable={sortable}>
            {t(item.label)}
          </LayoutItem>
        )}
      </SortableItem>
    )
  }

  return (
    <div className="layout-content__left">
      {/* Logo */}
      <div className="the-logo" data-tauri-drag-region="false">
        <div
          data-tauri-drag-region="true"
          style={{
            height: '27px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <img
            src={brandIcon}
            alt=""
            style={{ width: 25, height: 25, flexShrink: 0 }}
          />
          {!isCollapsed && (
            <strong style={{ whiteSpace: 'nowrap' }}>Super Clash</strong>
          )}
        </div>
      </div>

      {/* Edit navigation menu badge */}
      {menuUnlocked && (
        <Box
          sx={(theme) => ({
            px: 1.5,
            py: 0.75,
            mx: 'auto',
            mb: 1,
            maxWidth: 250,
            borderRadius: 1.5,
            fontSize: 12,
            fontWeight: 600,
            textAlign: 'center',
            color: theme.palette.warning.contrastText,
            bgcolor:
              theme.palette.mode === 'light'
                ? theme.palette.warning.main
                : theme.palette.warning.dark,
          })}
        >
          {t('layout.components.navigation.menu.reorderMode')}
        </Box>
      )}

      {/* Navigation menu */}
      <List className="the-menu" onContextMenu={handleMenuContextMenu}>
        <DragDropProvider sensors={SENSORS} onDragEnd={handleMenuDragEnd}>
          {(menuUnlocked
            ? menuOrder
            : menuOrder.filter((path) => mainPages.has(path))
          ).map(navMenuItem)}
        </DragDropProvider>
        {!menuUnlocked && (
          <ListItemButton
            aria-expanded={advanced}
            aria-label={t('layout.components.navigation.tabs.advanced')}
            onClick={() => setDisclosure({ path: pathname, open: !advanced })}
            title={
              isCollapsed
                ? t('layout.components.navigation.tabs.advanced')
                : undefined
            }
            sx={{
              gap: 1,
              borderRadius: 2,
              mx: 1.25,
              mt: 1,
              minHeight: 40,
              color: 'text.secondary',
              fontSize: '0.82rem',
            }}
          >
            <ExpandMoreRoundedIcon
              fontSize="small"
              sx={{ transform: advanced ? 'rotate(180deg)' : undefined }}
            />
            {!isCollapsed && t('layout.components.navigation.tabs.advanced')}
          </ListItemButton>
        )}
        {!menuUnlocked &&
          advanced &&
          menuOrder.filter((path) => !mainPages.has(path)).map(navMenuItem)}
      </List>

      {/* Context menu */}
      <Menu
        open={Boolean(menuContextPosition)}
        onClose={handleMenuContextClose}
        anchorReference="anchorPosition"
        anchorPosition={
          menuContextPosition
            ? {
                top: menuContextPosition.top,
                left: menuContextPosition.left,
              }
            : undefined
        }
        transitionDuration={200}
        slotProps={{
          list: {
            sx: { py: 0.5 },
          },
        }}
      >
        <MenuItem onClick={handleToggleNavCollapsed} dense>
          {isCollapsed
            ? t('layout.components.navigation.menu.expandNavBar')
            : t('layout.components.navigation.menu.collapseNavBar')}
        </MenuItem>
        <MenuItem
          onClick={menuUnlocked ? handleLockMenu : handleUnlockMenu}
          dense
        >
          {menuUnlocked
            ? t('layout.components.navigation.menu.lock')
            : t('layout.components.navigation.menu.unlock')}
        </MenuItem>
        <MenuItem
          onClick={handleResetMenuOrder}
          dense
          disabled={isDefaultOrder}
        >
          {t('layout.components.navigation.menu.restoreDefaultOrder')}
        </MenuItem>
      </Menu>

      {/* Traffic */}
      {advanced && !isCollapsed && (
        <div className="the-traffic">
          <LayoutTraffic />
        </div>
      )}
    </div>
  )
}
