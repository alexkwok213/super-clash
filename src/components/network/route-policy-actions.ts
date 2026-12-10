import type {
  NetworkRuleMutation,
  NetworkSelector,
  NetworkTarget,
} from '@/services/bindings'

import { defaultSmartRouteFor, targetKey, targetLabel } from './route-options'
import type {
  EnrichedRouteRow,
  RegionGroupKey,
  RouteAnomaly,
  VirtualEntry,
} from './routing-view-model'

export type VirtualBlock =
  | {
      kind: 'header'
      key: string
      entry: Extract<VirtualEntry, { kind: 'header' }>
    }
  | {
      kind: 'rows'
      key: string
      rows: EnrichedRouteRow[]
      sectionKey: string
    }

export type GroupBatchAction =
  | 'direct'
  | 'subscription'
  | 'smart'
  | 'restore-preset'

export function regionClassBadgeLabel(
  regionClass: RegionGroupKey,
): string | null {
  switch (regionClass) {
    case 'ai':
      return 'AI'
    case 'overseas':
      return '海外'
    case 'domestic':
      return '国内'
    default:
      return null
  }
}

export function isRowConfigurable(row: EnrichedRouteRow): boolean {
  return Boolean(row.selector || row.siteDomains?.length)
}

export function canRestoreRowPreset(row: EnrichedRouteRow): boolean {
  return Boolean(row.hasPreset && (row.rule || row.groupRule))
}

export function buildVirtualBlocks(
  entries: readonly VirtualEntry[],
  grid: boolean,
  columns: number,
): VirtualBlock[] {
  const blocks: VirtualBlock[] = []
  const chunkSize = grid ? Math.max(1, columns) : 1
  let chunk: EnrichedRouteRow[] = []
  let chunkSectionKey = ''

  const flushChunk = () => {
    if (chunk.length === 0) return
    blocks.push({
      kind: 'rows',
      key: `rows:${chunkSectionKey}:${chunk[0].key}`,
      rows: chunk,
      sectionKey: chunkSectionKey,
    })
    chunk = []
  }

  for (const entry of entries) {
    if (entry.kind === 'header') {
      flushChunk()
      blocks.push({
        kind: 'header',
        key: entry.key,
        entry,
      })
      continue
    }

    if (chunk.length > 0 && entry.sectionKey !== chunkSectionKey) {
      flushChunk()
    }
    chunkSectionKey = entry.sectionKey
    chunk.push(entry.row)
    if (chunk.length >= chunkSize) {
      flushChunk()
    }
  }

  flushChunk()
  return blocks
}

export function buildRestorePresetMutations(
  row: EnrichedRouteRow,
): NetworkRuleMutation[] {
  if (row.siteDomains?.length) {
    return row.siteDomains.map((domain) => ({
      selector: { kind: 'website', value: domain },
      target: null,
      fallbacks: null,
    }))
  }

  if (row.selector?.kind === 'website') {
    const selector =
      row.rule?.selector.kind === 'website' ? row.rule.selector : row.selector
    return [{ selector, target: null, fallbacks: null }]
  }

  if (row.selector?.kind === 'application') {
    const mutations: NetworkRuleMutation[] = []
    if (row.rule) {
      mutations.push({
        selector: row.selector,
        target: null,
        fallbacks: null,
      })
    }
    if (row.groupRule) {
      mutations.push({
        selector: { kind: 'applicationGroup', value: row.selector.value },
        target: null,
        fallbacks: null,
      })
    }
    return mutations
  }

  return []
}

export function buildMutationsForTarget(
  row: EnrichedRouteRow,
  target: NetworkTarget | null,
): NetworkRuleMutation[] {
  if (target === null) {
    return buildRestorePresetMutations(row)
  }

  if (row.siteDomains?.length) {
    const resolvedTarget =
      target.kind === 'subscription' && !row.hasPreset ? null : target
    return row.siteDomains.map((domain) => ({
      selector: { kind: 'website', value: domain },
      target: resolvedTarget,
      fallbacks: null,
    }))
  }

  if (row.selector?.kind === 'website') {
    const resolvedTarget =
      target.kind === 'subscription' && !row.hasPreset ? null : target
    return [{ selector: row.selector, target: resolvedTarget, fallbacks: null }]
  }

  if (row.selector?.kind === 'application') {
    const useGroup = Boolean(row.members?.length || row.groupRule)
    const primarySelector: NetworkSelector = useGroup
      ? { kind: 'applicationGroup', value: row.selector.value }
      : row.selector

    const hasExternalInheritedRule =
      Boolean(row.inheritedRule) && row.inheritedRule !== row.groupRule
    if (
      target.kind === 'subscription' &&
      !row.hasPreset &&
      !hasExternalInheritedRule
    ) {
      const mutations: NetworkRuleMutation[] = []
      if (row.rule) {
        mutations.push({
          selector: row.selector,
          target: null,
          fallbacks: null,
        })
      }
      if (useGroup && row.groupRule) {
        mutations.push({
          selector: primarySelector,
          target: null,
          fallbacks: null,
        })
      }
      if (mutations.length === 0 && !useGroup) {
        mutations.push({
          selector: row.selector,
          target: null,
          fallbacks: null,
        })
      }
      return mutations
    }

    const mutations: NetworkRuleMutation[] = []
    if (useGroup && row.rule) {
      mutations.push({
        selector: row.selector,
        target: null,
        fallbacks: null,
      })
    }
    mutations.push({
      selector: primarySelector,
      target,
      fallbacks: null,
    })
    return mutations
  }

  return []
}

export function defaultSmartTargetForRow(row: EnrichedRouteRow): NetworkTarget {
  return {
    kind: 'smart',
    value: defaultSmartRouteFor(row.selector?.kind === 'website'),
  }
}

function isEligibleForGroupRestore(row: EnrichedRouteRow): boolean {
  if (!row.rule && !row.groupRule) return false
  return Boolean(
    row.hasPreset ||
      row.presetId !== null ||
      row.rawRegionClass !== null ||
      row.selector?.kind === 'application',
  )
}

export function canRestoreGroupPreset(
  rows: readonly EnrichedRouteRow[],
): boolean {
  return rows.some(
    (row) =>
      row.hasPreset ||
      row.presetId !== null ||
      row.rawRegionClass !== null ||
      (row.selector?.kind === 'application' &&
        Boolean(row.rule || row.groupRule)),
  )
}

export function hasGroupPresetOverrides(
  rows: readonly EnrichedRouteRow[],
): boolean {
  return rows.some(isEligibleForGroupRestore)
}

export function buildBatchSelectedAppMutations(
  cards: readonly EnrichedRouteRow[],
  action: 'direct' | 'subscription' | 'smart',
): NetworkRuleMutation[] {
  const mutations: NetworkRuleMutation[] = []

  for (const card of cards) {
    if (!isRowConfigurable(card)) continue
    const target: NetworkTarget =
      action === 'direct'
        ? { kind: 'direct' }
        : action === 'subscription'
          ? { kind: 'subscription' }
          : defaultSmartTargetForRow(card)

    mutations.push(...buildMutationsForTarget(card, target))
    if (card.members?.length) {
      for (const member of card.members) {
        if (member.key !== card.key && member.rule && member.selector) {
          mutations.push({
            selector: member.selector,
            target: null,
            fallbacks: null,
          })
        }
      }
    }
  }

  return mutations
}

export function buildGroupBatchMutations(
  rows: readonly EnrichedRouteRow[],
  action: GroupBatchAction,
): NetworkRuleMutation[] {
  const mutations: NetworkRuleMutation[] = []

  for (const row of rows) {
    if (!isRowConfigurable(row)) continue
    if (action === 'restore-preset') {
      if (isEligibleForGroupRestore(row)) {
        mutations.push(...buildRestorePresetMutations(row))
      }
      continue
    }

    const target: NetworkTarget =
      action === 'direct'
        ? { kind: 'direct' }
        : action === 'subscription'
          ? { kind: 'subscription' }
          : defaultSmartTargetForRow(row)

    mutations.push(...buildMutationsForTarget(row, target))
  }

  return mutations
}

export function buildAnomalyFixMutations(
  anomaly: RouteAnomaly,
): NetworkRuleMutation[] {
  if (anomaly.kind !== 'domestic-on-proxy') return []
  return anomaly.rows.flatMap((row) =>
    buildMutationsForTarget(row, { kind: 'direct' }),
  )
}

export function updateAnchorElementMap<T>(
  map: Map<string, T>,
  key: string,
  element: T | null,
  previousElement?: T | null,
): void {
  if (element !== null) {
    map.set(key, element)
  } else if (
    previousElement === undefined ||
    map.get(key) === previousElement
  ) {
    map.delete(key)
  }
}

export function resolveConnectedAnchor<T extends { isConnected: boolean }>(
  chip: T | undefined,
  card: T | undefined,
  preferred: 'chip' | 'card',
  fallback?: T | null,
): T | null {
  const ordered = preferred === 'card' ? [card, chip] : [chip, card]
  for (const candidate of ordered) {
    if (candidate?.isConnected) return candidate
  }
  return fallback?.isConnected ? fallback : null
}

export function summarizeRowPolicy(
  row: EnrichedRouteRow,
  adapters: Parameters<typeof targetLabel>[1],
  customGroups?: Parameters<typeof targetLabel>[2],
): string {
  if (row.members?.length) {
    const baseKey = targetKey(row.effectiveTarget) || row.effectivePolicy
    const mixed = row.members.some((member) => {
      const memberRule = member.rule ?? member.inheritedRule
      const memberKey =
        targetKey(memberRule?.target) || (memberRule ? '' : baseKey)
      return memberRule !== undefined && memberKey !== baseKey
    })
    if (mixed) return '成员线路不同'
  }

  if (row.effectiveTarget) {
    const label = targetLabel(row.effectiveTarget, adapters, customGroups)
    return row.effectiveTarget.kind === 'direct' && row.fallbackCount > 0
      ? `${label}优先`
      : label
  }

  switch (row.effectivePolicy) {
    case 'direct':
      return '直连'
    case 'subscription':
      return '跟随订阅'
    case 'smart':
      return '智能选线'
    case 'custom':
      return '自选线路'
  }
}
