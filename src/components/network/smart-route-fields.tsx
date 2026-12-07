import {
  Box,
  MenuItem,
  Stack,
  TextField,
  ListSubheader,
  Typography,
} from '@mui/material'

import type { SmartCandidate, SmartRoute } from '@/services/bindings'

import {
  matchingCandidates,
  smartProbes,
  smartRegionLabel,
  smartRegionOptions,
} from './route-options'

export function SmartRouteFields({
  route,
  candidates,
  onChange,
  disabled,
}: {
  route: SmartRoute
  candidates: SmartCandidate[]
  onChange: (value: SmartRoute) => void
  disabled: boolean
}) {
  const nodes = matchingCandidates(candidates, route)
  const regions = smartRegionOptions(candidates, route)
  const items = regions.map(({ region, count }) => (
    <MenuItem key={region} value={region} disabled={!count}>
      {smartRegionLabel(region)}（{count} 条）
    </MenuItem>
  ))
  return (
    <Stack spacing={2}>
      <TextField
        select
        size="small"
        label="线路地区"
        value={route.region}
        disabled={disabled}
        onChange={(event) => onChange({ ...route, region: event.target.value })}
        slotProps={{
          select: {
            MenuProps: { slotProps: { paper: { sx: { maxHeight: 360 } } } },
          },
        }}
      >
        {items.slice(0, 2)}
        {items.length > 2 && (
          <ListSubheader disableSticky>指定地区</ListSubheader>
        )}
        {items.slice(2)}
      </TextField>
      <TextField
        select
        size="small"
        label="按什么用途测速？"
        value={route.probe}
        disabled={disabled}
        onChange={(event) =>
          onChange({
            ...route,
            probe: event.target.value as SmartRoute['probe'],
          })
        }
      >
        {Object.entries(smartProbes)
          .filter(([key]) => key !== 'website')
          .map(([key, label]) => (
            <MenuItem key={key} value={key}>
              {label}
            </MenuItem>
          ))}
      </TextField>
      {nodes.length ? (
        <Box
          component="details"
          sx={{
            fontSize: 14,
            bgcolor: 'action.hover',
            borderRadius: 2,
            p: 1.5,
          }}
        >
          <Box component="summary" sx={{ cursor: 'pointer', fontWeight: 600 }}>
            可选 {nodes.length} 条线路 · 查看名单
          </Box>
          <Box
            sx={{
              maxHeight: 148,
              overflowY: 'auto',
              mt: 1,
              lineHeight: 1.9,
              overflowWrap: 'anywhere',
            }}
          >
            {nodes.map((node) => (
              <div key={node.name}>{node.name}</div>
            ))}
          </Box>
        </Box>
      ) : (
        <Typography variant="body2" role="alert" color="warning.main">
          当前地区和用途下没有可选线路。请换个地区、用途或订阅。
        </Typography>
      )}
      <Stack spacing={0.6} sx={{ color: 'text.secondary' }}>
        <Typography variant="body2">
          使用时约每 5 分钟测速一次，新连接优先使用延迟最低的线路。
        </Typography>
        {route.region !== 'any' && (
          <Typography variant="body2">
            地区根据线路名和旗帜判断，跳过未知地区。没有符合条件的线路时暂停连接。
          </Typography>
        )}
        {route.probe !== 'web' && (
          <Typography variant="body2">
            有「AI
            专用」组时只从组内挑选。测速访问对应服务的公开页面，无法确认账号能否使用。
          </Typography>
        )}
      </Stack>
    </Stack>
  )
}
