import MoreHorizRounded from '@mui/icons-material/MoreHorizRounded'
import { Box, Button, Popover } from '@mui/material'
import { type ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

export function MoreControls({
  children,
}: {
  children: ReactNode | ((dismiss: () => void) => ReactNode)
}) {
  const { t } = useTranslation()
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const id = useId()
  return (
    <>
      <Button
        size="small"
        startIcon={<MoreHorizRounded />}
        aria-expanded={!!anchor}
        aria-controls={anchor ? id : undefined}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {t('shared.actions.moreOptions')}
      </Button>
      <Popover
        id={id}
        open={!!anchor}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 1,
            p: 1.5,
            maxWidth: 340,
          }}
        >
          {typeof children === 'function'
            ? children(() => setAnchor(null))
            : children}
        </Box>
      </Popover>
    </>
  )
}
