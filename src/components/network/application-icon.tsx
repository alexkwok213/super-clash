import AppsRounded from '@mui/icons-material/AppsRounded'
import { Avatar } from '@mui/material'

export function ApplicationIcon({
  iconPng,
  fallbackName,
}: {
  iconPng?: string | null
  fallbackName?: string
}) {
  const initials = Array.from(fallbackName ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase()

  return (
    <Avatar
      component="span"
      variant="rounded"
      aria-hidden
      alt=""
      src={iconPng ? 'data:image/png;base64,' + iconPng : undefined}
      title={iconPng ? undefined : '暂无独立图标'}
      sx={{
        width: 34,
        height: 34,
        flex: '0 0 auto',
        borderRadius: 1.5,
        fontSize: 12,
        fontWeight: 700,
        bgcolor: iconPng ? 'transparent' : 'background.paper',
        color: 'text.secondary',
        '& img': { width: '100%', height: '100%', objectFit: 'contain' },
      }}
    >
      {initials || <AppsRounded fontSize="small" />}
    </Avatar>
  )
}
