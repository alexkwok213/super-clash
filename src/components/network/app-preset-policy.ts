import type {
  AppPresetInfo,
  AppRegionClass,
  NetworkTarget,
  ResolvedSmartRoute,
  RoutingDefaults,
  SmartProbe,
  SmartRoute,
} from '@/services/bindings'

import { fileName, type RouteRow } from './network-route-rows'
import {
  type ApplicationPolicy,
  applicationPolicy,
  DEFAULT_ROUTING_DEFAULTS,
  smartRegionLabel,
  smartTargetKey,
} from './route-options'

const EXCLUDED_SYSTEM_BUNDLE_IDS = new Set([
  'com.apple.safari',
  'com.apple.safaritechnologypreview',
  'com.apple.appstore',
])

const EXCLUDED_SYSTEM_APP_NAMES = new Set([
  'safari.app',
  'safari technology preview.app',
  'app store.app',
])

function macosBundleRoot(path: string): string {
  return /^(.+?\.app)\/Contents\//i.exec(path)?.[1] ?? path
}

function normalizedLeafName(path: string): string {
  const base = macosBundleRoot(path).replace(/[\\/]+$/, '')
  return fileName(base).toLowerCase()
}

function isExcludedSystemApp(row: RouteRow): boolean {
  const bundleId = row.installed?.bundleId?.trim().toLowerCase()
  if (bundleId && EXCLUDED_SYSTEM_BUNDLE_IDS.has(bundleId)) return true
  const path = row.installed?.path ?? row.selector?.value ?? ''
  return EXCLUDED_SYSTEM_APP_NAMES.has(normalizedLeafName(path))
}

function sanitizeAppProbe(probe: SmartProbe): SmartProbe {
  return probe === 'website' ? 'web' : probe
}

function matchAppPreset(
  row: RouteRow,
  appPresets: readonly AppPresetInfo[] | undefined,
): AppPresetInfo | undefined {
  if (!appPresets?.length) return undefined

  const bundleId = row.installed?.bundleId?.trim().toLowerCase()
  if (bundleId) {
    const exact = appPresets.find((preset) =>
      preset.bundleIds.some((id) => id.toLowerCase() === bundleId),
    )
    if (exact) return exact

    const prefixed = appPresets.find((preset) =>
      preset.bundleIds.some((prefix) => {
        const lower = prefix.toLowerCase()
        return bundleId.startsWith(`${lower}.`)
      }),
    )
    if (prefixed) return prefixed
  }

  const path = row.installed?.path ?? row.selector?.value ?? ''
  const leaf = path ? normalizedLeafName(path) : ''
  if (leaf) {
    const byExe = appPresets.find((preset) =>
      preset.exeNames.some((name) => name.toLowerCase() === leaf),
    )
    if (byExe) return byExe
  }

  if (row.key === 'openai.codex_2p2nqsd0c76g0') {
    return appPresets.find((preset) => preset.id === 'chatgpt')
  }

  return undefined
}

function resolveAppPresetTarget(
  region: AppRegionClass,
  probeHint: SmartProbe | null | undefined,
  defaultsInput: RoutingDefaults | undefined,
): NetworkTarget | null {
  const defaults = { ...DEFAULT_ROUTING_DEFAULTS, ...defaultsInput }

  switch (region) {
    case 'domestic':
    case 'localTool':
      return defaults.presetDomesticAppsDirect ? { kind: 'direct' } : null
    case 'ai': {
      if (!defaults.presetAiSmart) return null
      const probe = defaults.autoAiProbe
        ? (probeHint ?? defaults.defaultSmartProbe)
        : defaults.defaultSmartProbe
      return {
        kind: 'smart',
        value: {
          region:
            defaults.defaultAiRegion ||
            DEFAULT_ROUTING_DEFAULTS.defaultAiRegion,
          probe: sanitizeAppProbe(probe),
          allowFallback: defaults.smartRegionFallback,
        },
      }
    }
    case 'overseas': {
      if (!defaults.presetOverseasIndependentSmart) return null
      return {
        kind: 'smart',
        value: {
          region:
            defaults.defaultSmartRegion ||
            DEFAULT_ROUTING_DEFAULTS.defaultSmartRegion,
          probe: sanitizeAppProbe(defaults.defaultSmartProbe),
          allowFallback: defaults.smartRegionFallback,
        },
      }
    }
    case 'browser':
      return null
  }
}

export function formatResolvedFallbackNote(
  route: SmartRoute,
  resolvedSmartRules: Readonly<Record<string, ResolvedSmartRoute>> | undefined,
): string | undefined {
  const resolved = resolvedSmartRules?.[smartTargetKey(route)]
  if (!resolved?.fallbackFrom) return undefined
  if (resolved.effective) {
    return `${smartRegionLabel(resolved.fallbackFrom)} 暂无可用节点，已自动回退为「${smartRegionLabel(resolved.effective.region)}」（${resolved.candidateCount} 条）`
  }
  return `${smartRegionLabel(resolved.fallbackFrom)} 及备选地区均暂无可用节点`
}

export interface LiveAppPresetInput {
  row: RouteRow
  appPresets: readonly AppPresetInfo[] | undefined
  appRegionOverrides: Readonly<Record<string, AppRegionClass>> | undefined
  defaults: RoutingDefaults | undefined
  resolvedSmartRules: Readonly<Record<string, ResolvedSmartRoute>> | undefined
}

export interface LiveAppRouteState {
  policy: ApplicationPolicy
  target: NetworkTarget | null
  isPreset: boolean
  hasPreset: boolean
  presetTarget: NetworkTarget | null
  fallbackCount: number
  presetId: string | null
  rawRegionClass: AppRegionClass | null
  manualRegionClass: AppRegionClass | null
  probeHint?: SmartProbe
  resolvedFallbackNote?: string
}

export function resolveLiveAppRouteState({
  row,
  appPresets,
  appRegionOverrides,
  defaults: defaultsInput,
  resolvedSmartRules,
}: LiveAppPresetInput): LiveAppRouteState {
  const defaults = { ...DEFAULT_ROUTING_DEFAULTS, ...defaultsInput }
  const preset = matchAppPreset(row, appPresets)
  const path = row.installed?.path ?? row.selector?.value ?? ''
  const manualRegionClass =
    appRegionOverrides?.[row.key] ??
    (row.selector ? appRegionOverrides?.[row.selector.value] : undefined) ??
    null
  const rawRegionClass = manualRegionClass ?? preset?.regionClass ?? null
  const presetId = preset?.id ?? null
  const probeHint = preset?.probeHint ?? undefined

  let presetTarget: NetworkTarget | null = null
  if (rawRegionClass) {
    presetTarget = resolveAppPresetTarget(rawRegionClass, probeHint, defaults)
  } else if (defaults.systemBackgroundDefault === 'direct') {
    const trimmedPosixPath = path.startsWith('/')
      ? path.replace(/\/+$/, '')
      : ''
    const isPosixSystemBackground =
      /^\/.+\.app(?:\/Contents\/|$)/i.test(trimmedPosixPath) &&
      ((Boolean(row.installed?.system) && !isExcludedSystemApp(row)) ||
        Boolean(row.installed?.backgroundService))
    const isWindowsSystemBackground =
      OS_PLATFORM === 'win32' &&
      row.selector?.kind === 'application' &&
      (!row.installed ||
        row.installed.system ||
        Boolean(row.installed.backgroundService) ||
        Boolean(row.background))
    if (isPosixSystemBackground || isWindowsSystemBackground) {
      presetTarget = { kind: 'direct' }
    }
  }

  const activeRule = row.rule ?? row.groupRule ?? row.inheritedRule
  const hasPreset = presetTarget !== null

  if (activeRule) {
    const policy = applicationPolicy(activeRule, false)
    const resolvedFallbackNote =
      activeRule.target.kind === 'smart'
        ? formatResolvedFallbackNote(
            activeRule.target.value,
            resolvedSmartRules,
          )
        : undefined
    return {
      policy,
      target: activeRule.target,
      isPreset: false,
      hasPreset,
      presetTarget,
      fallbackCount: activeRule.fallbacks?.length ?? 0,
      presetId,
      rawRegionClass,
      manualRegionClass,
      probeHint,
      resolvedFallbackNote,
    }
  }

  if (presetTarget) {
    const policy =
      presetTarget.kind === 'smart'
        ? 'smart'
        : presetTarget.kind === 'direct'
          ? 'direct'
          : 'subscription'
    const resolvedFallbackNote =
      presetTarget.kind === 'smart'
        ? formatResolvedFallbackNote(presetTarget.value, resolvedSmartRules)
        : undefined
    return {
      policy,
      target: presetTarget,
      isPreset: true,
      hasPreset: true,
      presetTarget,
      fallbackCount: 0,
      presetId,
      rawRegionClass,
      manualRegionClass,
      probeHint,
      resolvedFallbackNote,
    }
  }

  return {
    policy: 'subscription',
    target: null,
    isPreset: false,
    hasPreset: false,
    presetTarget: null,
    fallbackCount: 0,
    presetId,
    rawRegionClass,
    manualRegionClass,
    probeHint,
  }
}
