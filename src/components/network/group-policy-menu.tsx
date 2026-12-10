import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import {
  Divider,
  ListSubheader,
  MenuItem,
  MenuList,
  Paper,
  Popover,
  Popper,
} from '@mui/material'
import { useEffect, useId, useRef, useState } from 'react'

import { availableCustomGroupNodes, type RouteOptions } from './route-options'
import type { GroupBatchAction } from './route-policy-actions'

export function GroupPolicyMenu({
  anchorEl,
  label,
  options,
  restoreDisabled,
  onClose,
  onSelect,
  onOpenCustom,
  onOpenWorkbench,
}: {
  anchorEl: HTMLElement
  label: string
  options: RouteOptions
  restoreDisabled?: boolean
  onClose: () => void
  onSelect: (action: GroupBatchAction) => void
  onOpenCustom: () => void
  onOpenWorkbench: () => void
}) {
  const submenuId = useId()
  const [smartMenu, setSmartMenu] = useState<{
    anchor: HTMLElement
    focus: boolean
  } | null>(null)
  const closeTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), [])

  function cancelSmartClose() {
    window.clearTimeout(closeTimerRef.current)
  }

  function closeSmartMenu() {
    cancelSmartClose()
    setSmartMenu(null)
  }

  function scheduleSmartClose() {
    cancelSmartClose()
    closeTimerRef.current = window.setTimeout(() => setSmartMenu(null), 200)
  }

  function focusSmartMenu(anchor: HTMLElement) {
    cancelSmartClose()
    setSmartMenu({ anchor, focus: true })
  }

  return (
    <Popover
      open
      anchorEl={anchorEl}
      onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{
        paper: {
          sx: { minWidth: 185, borderRadius: 3, overflow: 'visible' },
          onMouseLeave: scheduleSmartClose,
        },
      }}
    >
      <MenuList
        autoFocusItem
        variant="menu"
        aria-label={`批量设置「${label}」`}
        onKeyDown={(event) => {
          if (event.key === 'Tab') {
            event.preventDefault()
            onClose()
          }
        }}
      >
        <MenuItem
          onMouseEnter={scheduleSmartClose}
          onFocus={closeSmartMenu}
          onClick={() => onSelect({ kind: 'direct' })}
        >
          直连
        </MenuItem>
        <MenuItem
          onMouseEnter={scheduleSmartClose}
          onFocus={closeSmartMenu}
          onClick={() => onSelect({ kind: 'subscription' })}
        >
          订阅
        </MenuItem>
        <MenuItem
          aria-haspopup="menu"
          aria-expanded={Boolean(smartMenu)}
          aria-controls={smartMenu ? submenuId : undefined}
          selected={Boolean(smartMenu)}
          onMouseEnter={(event) => {
            cancelSmartClose()
            const anchor = event.currentTarget
            setSmartMenu((current) => current ?? { anchor, focus: false })
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') {
              event.preventDefault()
              focusSmartMenu(event.currentTarget)
            }
          }}
          onClick={(event) => focusSmartMenu(event.currentTarget)}
        >
          智能
          <ChevronRightRounded
            fontSize="small"
            sx={{ ml: 'auto', color: 'text.secondary' }}
          />
        </MenuItem>
        <MenuItem
          aria-haspopup="dialog"
          onMouseEnter={scheduleSmartClose}
          onFocus={closeSmartMenu}
          onClick={onOpenCustom}
        >
          自选
          <ChevronRightRounded
            fontSize="small"
            sx={{ ml: 'auto', color: 'text.secondary' }}
          />
        </MenuItem>
        {restoreDisabled !== undefined && (
          <MenuItem
            sx={{ borderTop: 1, borderColor: 'divider' }}
            disabled={restoreDisabled}
            onMouseEnter={scheduleSmartClose}
            onFocus={closeSmartMenu}
            onClick={() => onSelect('restore-preset')}
          >
            恢复本组预设
          </MenuItem>
        )}
      </MenuList>
      {smartMenu && (
        <Popper
          open
          disablePortal
          anchorEl={smartMenu.anchor}
          placement="right-start"
          onMouseEnter={cancelSmartClose}
          onMouseLeave={scheduleSmartClose}
          modifiers={[
            { name: 'flip', options: { fallbackPlacements: ['left-start'] } },
          ]}
          sx={{ zIndex: 1 }}
        >
          <Paper
            elevation={6}
            sx={{
              minWidth: 185,
              maxWidth: 320,
              maxHeight: '70vh',
              overflowY: 'auto',
              borderRadius: 2,
            }}
          >
            <MenuList
              id={submenuId}
              aria-label="整组智能选线"
              autoFocusItem={smartMenu.focus}
              variant="menu"
              dense
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' || event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  smartMenu.anchor.focus()
                  closeSmartMenu()
                } else if (event.key === 'Tab') {
                  event.preventDefault()
                  onClose()
                }
              }}
            >
              {!!options.customGroups?.length && (
                <ListSubheader disableSticky>我的组合</ListSubheader>
              )}
              {options.customGroups?.map((group) => (
                <MenuItem
                  key={group.id}
                  disabled={
                    !availableCustomGroupNodes(group, options.smartCandidates)
                  }
                  onClick={() =>
                    onSelect({ kind: 'customGroup', value: group.id })
                  }
                  sx={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                >
                  {group.name}
                </MenuItem>
              ))}
              <MenuItem
                disabled={!options.smartCandidates.length}
                onClick={() => onSelect('smart')}
              >
                自动最快（全部线路）
              </MenuItem>
              <Divider />
              <MenuItem onClick={onOpenWorkbench}>测速与解锁</MenuItem>
            </MenuList>
          </Paper>
        </Popper>
      )}
    </Popover>
  )
}
