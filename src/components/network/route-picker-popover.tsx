import { ClickAwayListener, Paper, Popper } from '@mui/material'
import type { ReactNode } from 'react'

const focusPicker = (element: HTMLDivElement | null) => {
  element?.focus({ preventScroll: true })
}

export function RoutePickerPopover({
  anchor,
  placement,
  className,
  onClose,
  children,
}: {
  anchor: HTMLElement | null
  placement: 'left-start' | 'bottom-start'
  className?: string
  onClose: () => void
  children: ReactNode
}) {
  if (!anchor) return null
  return (
    <Popper
      open
      role="presentation"
      anchorEl={anchor}
      placement={placement}
      sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
      modifiers={[
        { name: 'offset', options: { offset: [0, 6] } },
        {
          name: 'preventOverflow',
          options: {
            altAxis: true,
            tether: false,
            padding: { top: 56, left: 10, right: 10, bottom: 10 },
          },
        },
      ]}
    >
      <ClickAwayListener
        mouseEvent="onMouseDown"
        onClickAway={(event) => {
          if (!anchor.contains(event.target as Node)) onClose()
        }}
      >
        <Paper
          tabIndex={-1}
          ref={focusPicker}
          className={`route-picker ${className ?? ''}`}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            event.stopPropagation()
            event.preventDefault()
            onClose()
            anchor.focus({ preventScroll: true })
          }}
          onBlur={(event) => {
            const next = event.relatedTarget
            if (
              next &&
              !event.currentTarget.contains(next) &&
              !anchor.contains(next)
            )
              onClose()
          }}
          sx={{ maxHeight: 'calc(100vh - 70px)', overflowY: 'auto' }}
        >
          {children}
        </Paper>
      </ClickAwayListener>
    </Popper>
  )
}
