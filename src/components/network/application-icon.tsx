import AppsRounded from '@mui/icons-material/AppsRounded'
import { Avatar } from '@mui/material'

export function ApplicationIcon({
  iconPng,
  fallbackName,
  size = 34,
}: {
  iconPng?: string | null
  fallbackName?: string
  size?: number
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
        width: size,
        height: size,
        flex: '0 0 auto',
        borderRadius: size <= 28 ? '7px' : 1.5,
        fontSize: size <= 28 ? 11 : 12,
        fontWeight: 700,
        bgcolor: iconPng ? 'transparent' : 'var(--surface-subtle)',
        color: 'var(--text-secondary)',
        '& img': { width: '100%', height: '100%', objectFit: 'contain' },
      }}
    >
      {initials || <AppsRounded fontSize="small" />}
    </Avatar>
  )
}
