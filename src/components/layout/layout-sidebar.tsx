import { DragDropProvider, KeyboardSensor, PointerSensor } from '@dnd-kit/react'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import SearchRoundedIcon from '@mui/icons-material/SearchRounded'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import {
  Box,
  IconButton,
  List,
  ListItemButton,
  Menu,
  MenuItem,
  Tooltip,
} from '@mui/material'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'

import { usePageNavigation } from '@/hooks/use-page-navigation'
import { useVerge } from '@/hooks/use-verge'
import { useNavMenuOrder } from '@/pages/_layout/hooks'
import { navItems } from '@/pages/_navigation'
import { navigationItems } from '@/pages/_navigation-meta'

import brandIcon from '../../../src-tauri/icons/super-clash.svg?url'
import { SortableItem } from '../base'

import { openCommandPalette } from './command-palette-events'
import { LayoutItem } from './layout-item'
import { LayoutTraffic } from './layout-traffic'

type MenuContextPosition = { top: number; left: number }

interface LayoutSidebarProps {
  isCollapsed: boolean
}

const SENSORS = [PointerSensor, KeyboardSensor]
const mainPages = new Set(['/overview', '/proxies', '/', '/dashboard'])

export const LayoutSidebar = (props: LayoutSidebarProps) => {
  const { isCollapsed } = props
  const { pathname } = useLocation()
  const navigate = usePageNavigation()
  const { t } = useTranslation()
  const { verge, mutateVerge, patchVerge } = useVerge()
  const [menuUnlocked, setMenuUnlocked] = useState(false)
  const [disclosure, setDisclosure] = useState({ path: '', open: false })
  const homeChild = pathname === navigationItems.profiles.path
  const routeChild = pathname === navigationItems.websites.path
  const isSettingsActive = pathname === navigationItems.settings.path
  const advanced =
    disclosure.path === pathname
      ? disclosure.open
      : !mainPages.has(pathname) &&
        !homeChild &&
        !routeChild &&
        !isSettingsActive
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

  const navMenuItem = (path: string, index: number) => {
    const item = navItemMap.get(path)
    if (!item) return null

    if (!menuUnlocked) {
      return (
        <LayoutItem
          key={item.path}
          to={item.path}
          icon={item.icon}
          parentActive={
            (item.path === navigationItems.home.path &&
              homeChild &&
              !advanced) ||
            (item.path === navigationItems.applications.path &&
              routeChild &&
              !advanced)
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
      {/* Logo (also draggable for immersive macOS titlebar) */}
      <div className="the-logo" data-tauri-drag-region="true">
        <div
          data-tauri-drag-region="true"
          style={{
            height: '28px',
            display: 'flex',
            alignItems: 'center',
            gap: 9,
          }}
        >
          <img
            src={brandIcon}
            alt=""
            style={{ width: 24, height: 24, flexShrink: 0, borderRadius: 6 }}
          />
          {!isCollapsed && (
            <strong
              style={{
                whiteSpace: 'nowrap',
                fontSize: '0.96rem',
                fontWeight: 680,
                letterSpacing: '-0.02em',
              }}
            >
              Super Clash
            </strong>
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
        {menuUnlocked ? (
          <DragDropProvider sensors={SENSORS} onDragEnd={handleMenuDragEnd}>
            {menuOrder.map(navMenuItem)}
          </DragDropProvider>
        ) : (
          menuOrder.filter((path) => mainPages.has(path)).map(navMenuItem)
        )}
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
              borderRadius: '10px',
              mx: 1.25,
              mt: 1,
              minHeight: 36,
              color: 'text.secondary',
              fontSize: '0.8rem',
            }}
          >
            <ExpandMoreRoundedIcon
              fontSize="small"
              sx={{
                transform: advanced ? 'rotate(180deg)' : undefined,
                transition: 'transform 0.2s ease',
              }}
            />
            {!isCollapsed && t('layout.components.navigation.tabs.advanced')}
          </ListItemButton>
        )}
        {!menuUnlocked &&
          advanced &&
          menuOrder
            .filter(
              (path) =>
                !mainPages.has(path) &&
                path !== navigationItems.settings.path &&
                path !== navigationItems.websites.path,
            )
            .map(navMenuItem)}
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

      {/* Bottom Dock: Settings gear + ⌘K Command Palette */}
      <div className="the-sidebar-dock">
        <Tooltip title={t(navigationItems.settings.label)} placement="top">
          <IconButton
            size="small"
            aria-label={t(navigationItems.settings.label)}
            onClick={() => navigate(navigationItems.settings.path)}
            sx={(theme) => ({
              width: 34,
              height: 34,
              borderRadius: '10px',
              color: isSettingsActive
                ? theme.palette.mode === 'light'
                  ? '#059669'
                  : '#34d399'
                : 'text.secondary',
              bgcolor: isSettingsActive
                ? theme.palette.mode === 'light'
                  ? 'rgba(255, 255, 255, 0.85)'
                  : 'rgba(255, 255, 255, 0.1)'
                : 'transparent',
              '&:hover': {
                bgcolor:
                  theme.palette.mode === 'light'
                    ? 'rgba(0, 0, 0, 0.05)'
                    : 'rgba(255, 255, 255, 0.08)',
              },
            })}
          >
            <SettingsOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>

        {!isCollapsed && (
          <Box
            component="button"
            type="button"
            onClick={openCommandPalette}
            aria-label="打开命令面板"
            sx={(theme) => ({
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 0.5,
              height: 32,
              px: 1,
              borderRadius: '9px',
              border: '1px solid var(--divider-color)',
              background:
                theme.palette.mode === 'light'
                  ? 'rgba(255, 255, 255, 0.65)'
                  : 'rgba(255, 255, 255, 0.05)',
              color: 'text.secondary',
              fontSize: '0.76rem',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
              cursor: 'pointer',
              transition: 'all 0.16s ease',
              '&:hover': {
                background:
                  theme.palette.mode === 'light'
                    ? 'rgba(255, 255, 255, 0.94)'
                    : 'rgba(255, 255, 255, 0.1)',
                color: 'text.primary',
              },
            })}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.5,
                minWidth: 0,
                overflow: 'hidden',
              }}
            >
              <SearchRoundedIcon sx={{ fontSize: 14, flexShrink: 0 }} />
              <span style={{ whiteSpace: 'nowrap' }}>搜索</span>
            </Box>
            <Box
              component="kbd"
              sx={{
                fontSize: '0.68rem',
                opacity: 0.75,
                fontFamily: 'inherit',
                flexShrink: 0,
              }}
            >
              ⌘K
            </Box>
          </Box>
        )}
      </div>
    </div>
  )
}
