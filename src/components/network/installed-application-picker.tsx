import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  InputAdornment,
  List,
  ListItemButton,
  ListItemText,
  TextField,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'

import { useAppIcons } from '@/hooks/use-app-icons'
import type { InstalledApplication } from '@/services/bindings'
import { installedApplicationsQuery } from '@/services/network-routes'
import { useQuery } from '@/services/query-client'

import { ApplicationIcon } from './application-icon'
import { isWindowsUtility } from './network-route-rows'

export function InstalledApplicationPicker({
  busy,
  browseError,
  onClose,
  onSelect,
  onBrowse,
  windowsDirectory,
  association,
}: {
  association?: { name: string; choices: InstalledApplication[] }
  busy: boolean
  browseError: string
  onClose: () => void
  onSelect: (app: InstalledApplication) => void
  onBrowse: () => void
  windowsDirectory?: string
}) {
  const [search, setSearch] = useState('')
  const { data, error, isPending, refetch } = useQuery(
    installedApplicationsQuery,
  )
  const searchText = search.trim().toLowerCase()
  const apps = (
    association?.choices ??
    (data ?? []).filter(
      ({ path, system }) =>
        !system && !isWindowsUtility(path, windowsDirectory),
    )
  )
    .map((app) => ({ ...app, executable: app.path.split(/[\\/]/).pop() }))
    .filter(({ name, executable }) =>
      [name, executable].some((value) =>
        value?.toLowerCase().includes(searchText),
      ),
    )

  const pickerIconPaths = useMemo(
    () =>
      apps
        .slice(0, 64)
        .flatMap((app) => (!app.iconPng && app.path ? [app.path] : [])),
    [apps],
  )
  const pickerIcons = useAppIcons(pickerIconPaths)

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{association ? '关联到哪个应用？' : '选择应用'}</DialogTitle>
      <DialogContent sx={{ px: 3, pb: 0 }}>
        {association && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mb: 2, overflowWrap: 'anywhere' }}
          >
            将 {association.name}{' '}
            放进所选应用的卡片。每个程序保留自己的线路，随时可以拆分。
          </Typography>
        )}
        <TextField
          autoFocus
          fullWidth
          size="small"
          type="search"
          placeholder="搜索已安装应用"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          slotProps={{
            htmlInput: { 'aria-label': '搜索已安装应用' },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRounded fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
        />
        {browseError && (
          <Typography role="alert" color="error" variant="body2" sx={{ mt: 2 }}>
            {browseError}
          </Typography>
        )}
        {apps.length > 0 ? (
          <List
            component="div"
            role="group"
            aria-label="已安装应用"
            disablePadding
            sx={{ my: 1.5, maxHeight: 'min(45vh, 360px)', overflowY: 'auto' }}
          >
            {apps.map((app) => (
              <ListItemButton
                key={app.name + app.path}
                onClick={() => onSelect(app)}
                disabled={busy}
                sx={{ borderRadius: 1.5, gap: 1.5, px: 1, py: 0.5 }}
              >
                <ApplicationIcon
                  iconPng={app.iconPng ?? pickerIcons[app.path]}
                  fallbackName={app.name}
                />
                <ListItemText
                  primary={app.name}
                  secondary={association ? app.path : app.executable}
                  sx={{ overflowWrap: 'anywhere' }}
                />
                <ChevronRightRounded color="action" fontSize="small" />
              </ListItemButton>
            ))}
          </List>
        ) : (
          <Box
            role={error ? 'alert' : 'status'}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              py: 3,
              color: 'text.secondary',
            }}
          >
            {isPending && <CircularProgress size={16} />}
            <Typography variant="body2">
              {isPending
                ? '正在读取已安装应用…'
                : error
                  ? '读取已安装应用失败。'
                  : searchText
                    ? '没有找到匹配的应用。'
                    : '没有可选的已安装应用。'}
            </Typography>
            {error && <Button onClick={() => void refetch()}>重试</Button>}
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, justifyContent: 'space-between' }}>
        {!association && (
          <Button onClick={onBrowse} disabled={busy}>
            手动选择程序
          </Button>
        )}
        <Button onClick={onClose} disabled={busy}>
          取消
        </Button>
      </DialogActions>
    </Dialog>
  )
}
