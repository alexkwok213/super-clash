import ListAltRounded from '@mui/icons-material/ListAltRounded'
import RestartAltRounded from '@mui/icons-material/RestartAltRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  InputAdornment,
  List,
  ListItem,
  ListSubheader,
  MenuItem,
  Select,
  type SelectChangeEvent,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react'

import { Switch } from '@/components/base'
import {
  DEFAULT_ROUTING_DEFAULTS,
  smartProbes,
  smartRegionLabel,
  smartRegionOptions,
} from '@/components/network/route-options'
import { useVerge } from '@/hooks/use-verge'
import type {
  AppPresetInfo,
  AppRegionClass,
  RoutingDefaults,
  SiteServicePresetInfo,
  SmartCandidate,
  SmartProbe,
  SystemDefaultPolicy,
} from '@/services/bindings'
import {
  networkRouteError,
  networkRoutesKey,
  networkRoutesQuery,
  resetNetworkRoutingOverrides,
} from '@/services/network-routes'
import { showNotice } from '@/services/notice-service'
import { revalidateQueries, useQuery } from '@/services/query-client'

import { GuardState } from './mods/guard-state'
import { SettingItem, SettingList } from './mods/setting-comp'

interface Props {
  onError?: (err: unknown) => void
  embedded?: boolean
}

type AppDefaultSmartProbe = Exclude<SmartProbe, 'website'>

const BASE_SMART_REGIONS = ['us', 'noHk', 'any', 'jp', 'sg'] as const

const NO_SMART_CANDIDATES: SmartCandidate[] = []
const NO_APP_PRESETS: AppPresetInfo[] = []
const NO_SITE_PRESETS: SiteServicePresetInfo[] = []

const APP_DEFAULT_SMART_PROBES: readonly AppDefaultSmartProbe[] = [
  'web',
  'chatgpt',
  'claude',
  'gemini',
]

const PRESET_GROUPS: ReadonlyArray<{
  key: string
  label: string
  description: string
  match: (regionClass: AppRegionClass) => boolean
}> = [
  {
    key: 'ai',
    label: 'AI 专属',
    description: '默认按智能选线（AI 默认地区与专属测速）分流',
    match: (regionClass) => regionClass === 'ai',
  },
  {
    key: 'overseas',
    label: '海外',
    description: '开启独立智能选线时走默认智能，否则跟随主出口',
    match: (regionClass) => regionClass === 'overseas',
  },
  {
    key: 'domestic',
    label: '国内',
    description: '默认自动直连，不经代理消耗流量',
    match: (regionClass) => regionClass === 'domestic',
  },
  {
    key: 'browserLocal',
    label: '浏览器与本机工具',
    description: '浏览器跟随主出口；系统与本机小工具默认直连',
    match: (regionClass) =>
      regionClass === 'browser' || regionClass === 'localTool',
  },
]

const selectSx = { minWidth: 162, '> div': { py: '7.5px' } } as const

function buildRegionChoices(
  candidates: SmartCandidate[],
  probe: SmartProbe,
  selectedRegion: string,
): string[] {
  const seen = new Set<string>(BASE_SMART_REGIONS)
  const ordered: string[] = [...BASE_SMART_REGIONS]
  const discovered = smartRegionOptions(candidates, {
    probe,
    region: selectedRegion,
  })

  for (const { region, count } of discovered) {
    if (!seen.has(region) && (count > 0 || region === selectedRegion)) {
      seen.add(region)
      ordered.push(region)
    }
  }

  if (selectedRegion && !seen.has(selectedRegion)) {
    ordered.push(selectedRegion)
  }

  return ordered
}

function appPresetMatchesQuery(app: AppPresetInfo, keyword: string): boolean {
  if (!keyword) return true
  const fields = [app.name, app.id, ...app.bundleIds, ...app.exeNames]
  return fields.some((value) => value.toLowerCase().includes(keyword))
}

function sitePresetMatchesQuery(
  site: SiteServicePresetInfo,
  keyword: string,
): boolean {
  if (!keyword) return true
  const fields = [site.name, site.id, ...site.domains]
  return fields.some((value) => value.toLowerCase().includes(keyword))
}

export function SettingRoutingDefaults({ onError, embedded = false }: Props) {
  const { verge, patchVerge, mutateVerge } = useVerge()
  const { data: routesData, isPending: routesLoading } =
    useQuery(networkRoutesQuery)

  const [presetsOpen, setPresetsOpen] = useState(false)
  const [presetSearch, setPresetSearch] = useState('')
  const [resetOpen, setResetOpen] = useState(false)
  const [resetting, setResetting] = useState(false)

  const currentDefaults: Required<RoutingDefaults> = useMemo(
    () => ({
      ...DEFAULT_ROUTING_DEFAULTS,
      ...routesData?.routing_defaults,
      ...verge?.routing_defaults,
    }),
    [routesData?.routing_defaults, verge?.routing_defaults],
  )

  const defaultSmartRegion =
    currentDefaults.defaultSmartRegion ||
    DEFAULT_ROUTING_DEFAULTS.defaultSmartRegion
  const defaultAiRegion =
    currentDefaults.defaultAiRegion || DEFAULT_ROUTING_DEFAULTS.defaultAiRegion
  const normalizedDefaultProbe: AppDefaultSmartProbe =
    currentDefaults.defaultSmartProbe === 'website'
      ? 'web'
      : currentDefaults.defaultSmartProbe

  const latestDefaultsRef = useRef<Required<RoutingDefaults>>(currentDefaults)
  useEffect(() => {
    latestDefaultsRef.current = currentDefaults
  }, [currentDefaults])

  const smartCandidates = routesData?.smart_candidates ?? NO_SMART_CANDIDATES
  const smartRegionChoices = useMemo(
    () => buildRegionChoices(smartCandidates, 'web', defaultSmartRegion),
    [defaultSmartRegion, smartCandidates],
  )
  const aiRegionChoices = useMemo(
    () => buildRegionChoices(smartCandidates, 'chatgpt', defaultAiRegion),
    [defaultAiRegion, smartCandidates],
  )

  const reportError = (err: unknown) => {
    if (onError) {
      onError(err)
    } else {
      showNotice.error(networkRouteError(err))
    }
  }

  const onSwitchFormat = (_e: ChangeEvent<HTMLInputElement>, value: boolean) =>
    value
  const onSelectFormat = <T extends string>(e: SelectChangeEvent<T>): T =>
    e.target.value as T

  const applyLocalDefaults = (patch: Partial<RoutingDefaults>) => {
    const next: Required<RoutingDefaults> = {
      ...latestDefaultsRef.current,
      ...patch,
    }
    latestDefaultsRef.current = next
    mutateVerge(
      (prev) => ({
        ...prev,
        routing_defaults: {
          ...DEFAULT_ROUTING_DEFAULTS,
          ...routesData?.routing_defaults,
          ...prev?.routing_defaults,
          ...patch,
        },
      }),
      false,
    )
  }

  const persistDefaults = async (patch: Partial<RoutingDefaults>) => {
    const next: Required<RoutingDefaults> = {
      ...latestDefaultsRef.current,
      ...patch,
    }
    latestDefaultsRef.current = next
    await patchVerge({ routing_defaults: next })
    void revalidateQueries([networkRoutesKey])
  }

  const handleConfirmReset = async () => {
    if (resetting) return
    setResetting(true)
    try {
      await resetNetworkRoutingOverrides()
      showNotice.success('已重置为出厂默认预设')
      setResetOpen(false)
    } catch (err) {
      reportError(err)
    } finally {
      setResetting(false)
    }
  }

  const normalizedPresetSearch = presetSearch.trim().toLowerCase()
  const apps = routesData?.presets.apps ?? NO_APP_PRESETS
  const sites = routesData?.presets.sites ?? NO_SITE_PRESETS

  const groupedPresets = useMemo(
    () =>
      PRESET_GROUPS.map((group) => ({
        ...group,
        apps: apps.filter(
          (app) =>
            group.match(app.regionClass) &&
            appPresetMatchesQuery(app, normalizedPresetSearch),
        ),
        sites: sites.filter(
          (site) =>
            group.match(site.regionClass) &&
            sitePresetMatchesQuery(site, normalizedPresetSearch),
        ),
      })).filter((group) => group.apps.length > 0 || group.sites.length > 0),
    [apps, normalizedPresetSearch, sites],
  )

  const subheaderSx = {
    background: 'transparent',
    lineHeight: '28px',
    pt: embedded ? 0.75 : 1.25,
    pb: 0.25,
    px: embedded ? 0.5 : 2,
    fontSize: '12px',
    fontWeight: 650,
    color: 'text.secondary',
  } as const

  const items = (
    <>
      <ListSubheader disableSticky sx={subheaderSx}>
        一键「智能选线」默认行为
      </ListSubheader>

      <SettingItem label="默认地区">
        <GuardState
          value={defaultSmartRegion}
          onCatch={reportError}
          onFormat={onSelectFormat<string>}
          onChange={(value) =>
            applyLocalDefaults({ defaultSmartRegion: value })
          }
          onGuard={(value) => persistDefaults({ defaultSmartRegion: value })}
        >
          <Select size="small" sx={selectSx}>
            {smartRegionChoices.map((region) => (
              <MenuItem key={region} value={region}>
                {smartRegionLabel(region)}
              </MenuItem>
            ))}
          </Select>
        </GuardState>
      </SettingItem>

      <SettingItem label="默认测速用途">
        <GuardState
          value={normalizedDefaultProbe}
          onCatch={reportError}
          onFormat={onSelectFormat<AppDefaultSmartProbe>}
          onChange={(value) => applyLocalDefaults({ defaultSmartProbe: value })}
          onGuard={(value) => persistDefaults({ defaultSmartProbe: value })}
        >
          <Select size="small" sx={selectSx}>
            {APP_DEFAULT_SMART_PROBES.map((probe) => (
              <MenuItem key={probe} value={probe}>
                {smartProbes[probe]}
              </MenuItem>
            ))}
          </Select>
        </GuardState>
      </SettingItem>

      <SettingItem label="AI 应用自动匹配专属测速">
        <GuardState
          value={currentDefaults.autoAiProbe}
          valueProps="checked"
          onCatch={reportError}
          onFormat={onSwitchFormat}
          onChange={(value) => applyLocalDefaults({ autoAiProbe: value })}
          onGuard={(value) => persistDefaults({ autoAiProbe: value })}
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>

      <SettingItem label="AI 默认地区">
        <GuardState
          value={defaultAiRegion}
          onCatch={reportError}
          onFormat={onSelectFormat<string>}
          onChange={(value) => applyLocalDefaults({ defaultAiRegion: value })}
          onGuard={(value) => persistDefaults({ defaultAiRegion: value })}
        >
          <Select size="small" sx={selectSx}>
            {aiRegionChoices.map((region) => (
              <MenuItem key={region} value={region}>
                {smartRegionLabel(region)}
              </MenuItem>
            ))}
          </Select>
        </GuardState>
      </SettingItem>

      <SettingItem
        label="无匹配地区节点时自动降级"
        secondary="当前订阅缺少所选地区节点时，依次降级为排除香港 → 不限地区，避免断网"
      >
        <GuardState
          value={currentDefaults.smartRegionFallback}
          valueProps="checked"
          onCatch={reportError}
          onFormat={onSwitchFormat}
          onChange={(value) =>
            applyLocalDefaults({ smartRegionFallback: value })
          }
          onGuard={(value) => persistDefaults({ smartRegionFallback: value })}
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>

      <Divider
        variant={embedded ? 'fullWidth' : 'middle'}
        component="li"
        sx={{ my: 0.75, borderColor: 'var(--hairline)' }}
      />

      <ListSubheader disableSticky sx={subheaderSx}>
        出厂动态预设
      </ListSubheader>

      <SettingItem label="国内应用默认直连">
        <GuardState
          value={currentDefaults.presetDomesticAppsDirect}
          valueProps="checked"
          onCatch={reportError}
          onFormat={onSwitchFormat}
          onChange={(value) =>
            applyLocalDefaults({ presetDomesticAppsDirect: value })
          }
          onGuard={(value) =>
            persistDefaults({ presetDomesticAppsDirect: value })
          }
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>

      <SettingItem label="国内网站默认直连">
        <GuardState
          value={currentDefaults.presetDomesticWebsitesDirect}
          valueProps="checked"
          onCatch={reportError}
          onFormat={onSwitchFormat}
          onChange={(value) =>
            applyLocalDefaults({ presetDomesticWebsitesDirect: value })
          }
          onGuard={(value) =>
            persistDefaults({ presetDomesticWebsitesDirect: value })
          }
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>

      <SettingItem label="AI 专属应用与网站默认智能选线">
        <GuardState
          value={currentDefaults.presetAiSmart}
          valueProps="checked"
          onCatch={reportError}
          onFormat={onSwitchFormat}
          onChange={(value) => applyLocalDefaults({ presetAiSmart: value })}
          onGuard={(value) => persistDefaults({ presetAiSmart: value })}
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>

      <SettingItem
        label="普通海外应用与网站独立智能选线"
        secondary="关闭时默认跟随顶部菜单栏与首页主出口"
      >
        <GuardState
          value={currentDefaults.presetOverseasIndependentSmart}
          valueProps="checked"
          onCatch={reportError}
          onFormat={onSwitchFormat}
          onChange={(value) =>
            applyLocalDefaults({ presetOverseasIndependentSmart: value })
          }
          onGuard={(value) =>
            persistDefaults({ presetOverseasIndependentSmart: value })
          }
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>

      <SettingItem label="系统与后台程序默认策略">
        <GuardState
          value={currentDefaults.systemBackgroundDefault}
          onCatch={reportError}
          onFormat={onSelectFormat<SystemDefaultPolicy>}
          onChange={(value) =>
            applyLocalDefaults({ systemBackgroundDefault: value })
          }
          onGuard={(value) =>
            persistDefaults({ systemBackgroundDefault: value })
          }
        >
          <Select size="small" sx={selectSx}>
            <MenuItem value="direct">直连</MenuItem>
            <MenuItem value="subscription">跟随订阅</MenuItem>
          </Select>
        </GuardState>
      </SettingItem>

      <Divider
        variant={embedded ? 'fullWidth' : 'middle'}
        component="li"
        sx={{ my: 0.75, borderColor: 'var(--hairline)' }}
      />

      <ListSubheader disableSticky sx={subheaderSx}>
        切换生效体验
      </ListSubheader>

      <SettingItem label="切换线路后自动刷新该目标旧连接">
        <GuardState
          value={currentDefaults.autoCloseTargetConnections}
          valueProps="checked"
          onCatch={reportError}
          onFormat={onSwitchFormat}
          onChange={(value) =>
            applyLocalDefaults({ autoCloseTargetConnections: value })
          }
          onGuard={(value) =>
            persistDefaults({ autoCloseTargetConnections: value })
          }
        >
          <Switch edge="end" />
        </GuardState>
      </SettingItem>

      <Divider
        variant={embedded ? 'fullWidth' : 'middle'}
        component="li"
        sx={{ my: 0.75, borderColor: 'var(--hairline)' }}
      />

      <ListSubheader disableSticky sx={subheaderSx}>
        管理与重置
      </ListSubheader>

      <ListItem sx={{ pt: 1, pb: embedded ? 0.5 : 1.5 }}>
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ width: '100%', flexWrap: 'wrap' }}
        >
          <Button
            size="small"
            variant="outlined"
            startIcon={<ListAltRounded fontSize="small" />}
            onClick={() => {
              setPresetSearch('')
              setPresetsOpen(true)
            }}
          >
            查看内置预设名单
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="warning"
            startIcon={<RestartAltRounded fontSize="small" />}
            onClick={() => setResetOpen(true)}
          >
            重置全部手动覆写为出厂预设
          </Button>
        </Stack>
      </ListItem>
    </>
  )

  return (
    <>
      {embedded ? (
        <List dense disablePadding sx={{ '& .MuiListItem-root': { px: 0.5 } }}>
          {items}
        </List>
      ) : (
        <SettingList title="默认分流策略">{items}</SettingList>
      )}

      <Dialog
        open={presetsOpen}
        onClose={() => setPresetsOpen(false)}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle
          sx={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: 2,
            flexWrap: 'wrap',
          }}
        >
          <span>内置动态预设名单</span>
          {!routesLoading && (
            <Typography
              component="span"
              variant="caption"
              color="text.secondary"
            >
              共 {apps.length} 个应用 · {sites.length} 组网站服务
            </Typography>
          )}
        </DialogTitle>
        <DialogContent dividers sx={{ maxHeight: '68vh' }}>
          <Stack spacing={2}>
            <TextField
              size="small"
              fullWidth
              value={presetSearch}
              onChange={(event) => setPresetSearch(event.target.value)}
              placeholder="搜索应用名称、Bundle ID、进程名或域名…"
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRounded fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
            />

            {routesLoading && !routesData ? (
              <Typography variant="body2" color="text.secondary">
                正在加载内置预设名单…
              </Typography>
            ) : groupedPresets.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                没有匹配的内置预设条目
              </Typography>
            ) : (
              groupedPresets.map((group) => (
                <Box key={group.key}>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{
                      mb: 1,
                      alignItems: 'baseline',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      {group.label}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {group.description}
                    </Typography>
                  </Stack>

                  <Stack spacing={1.25}>
                    {group.apps.length > 0 && (
                      <Box>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ display: 'block', mb: 0.75, fontWeight: 600 }}
                        >
                          应用（{group.apps.length}）
                        </Typography>
                        <Box
                          sx={{
                            display: 'grid',
                            gridTemplateColumns: {
                              xs: '1fr',
                              sm: 'repeat(2, minmax(0, 1fr))',
                            },
                            gap: 1,
                          }}
                        >
                          {group.apps.map((app) => {
                            const hints = [...app.bundleIds, ...app.exeNames]
                            return (
                              <Box
                                key={app.id}
                                sx={{
                                  p: 1.25,
                                  borderRadius: '10px',
                                  border: '1px solid var(--hairline)',
                                  bgcolor: 'var(--surface-subtle)',
                                }}
                              >
                                <Stack
                                  direction="row"
                                  spacing={0.75}
                                  useFlexGap
                                  sx={{
                                    alignItems: 'center',
                                    flexWrap: 'wrap',
                                  }}
                                >
                                  <Typography
                                    variant="body2"
                                    sx={{ fontWeight: 600 }}
                                  >
                                    {app.name}
                                  </Typography>
                                  {app.regionClass === 'browser' && (
                                    <Chip size="small" label="浏览器" />
                                  )}
                                  {app.regionClass === 'localTool' && (
                                    <Chip size="small" label="本机工具" />
                                  )}
                                  {app.probeHint && (
                                    <Chip
                                      size="small"
                                      variant="outlined"
                                      label={smartProbes[app.probeHint]}
                                    />
                                  )}
                                </Stack>
                                {hints.length > 0 && (
                                  <Typography
                                    variant="caption"
                                    color="text.secondary"
                                    sx={{
                                      display: 'block',
                                      mt: 0.5,
                                      wordBreak: 'break-all',
                                    }}
                                  >
                                    {hints.join(' · ')}
                                  </Typography>
                                )}
                              </Box>
                            )
                          })}
                        </Box>
                      </Box>
                    )}

                    {group.sites.length > 0 && (
                      <Box>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ display: 'block', mb: 0.75, fontWeight: 600 }}
                        >
                          网站服务（{group.sites.length}）
                        </Typography>
                        <Box
                          sx={{
                            display: 'grid',
                            gridTemplateColumns: {
                              xs: '1fr',
                              sm: 'repeat(2, minmax(0, 1fr))',
                            },
                            gap: 1,
                          }}
                        >
                          {group.sites.map((site) => (
                            <Box
                              key={site.id}
                              sx={{
                                p: 1.25,
                                borderRadius: '10px',
                                border: '1px solid var(--hairline)',
                                bgcolor: 'var(--surface-subtle)',
                              }}
                            >
                              <Stack
                                direction="row"
                                spacing={0.75}
                                useFlexGap
                                sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                              >
                                <Typography
                                  variant="body2"
                                  sx={{ fontWeight: 600 }}
                                >
                                  {site.name}
                                </Typography>
                                {site.probeHint && (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    label={smartProbes[site.probeHint]}
                                  />
                                )}
                              </Stack>
                              <Typography
                                variant="caption"
                                color="text.secondary"
                                sx={{
                                  display: 'block',
                                  mt: 0.5,
                                  wordBreak: 'break-all',
                                }}
                              >
                                {site.domains.join(' · ')}
                              </Typography>
                            </Box>
                          ))}
                        </Box>
                      </Box>
                    )}
                  </Stack>
                </Box>
              ))
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPresetsOpen(false)}>关闭</Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={resetOpen}
        onClose={resetting ? undefined : () => setResetOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>重置全部手动覆写为出厂预设</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            此操作将清除所有应用与网站的手动分流规则，以及应用列表中的「海内外归属」手动覆盖，恢复为当前默认策略下的出厂动态预设（不会修改上方「默认分流策略」中的全局偏好）。确定要继续吗？
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button disabled={resetting} onClick={() => setResetOpen(false)}>
            取消
          </Button>
          <Button
            variant="contained"
            color="warning"
            disabled={resetting}
            onClick={() => void handleConfirmReset()}
          >
            {resetting ? '正在重置…' : '确认重置'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
