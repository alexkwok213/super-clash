import type {
  AppRegionClass,
  NetworkRule,
  NetworkTarget,
  ResolvedSmartRoute,
  RoutingDefaults,
  RoutingPresetsSnapshot,
  RunningApplications,
  SiteServicePresetInfo,
  SmartCandidate,
  SmartProbe,
} from '@/services/bindings'

import {
  formatResolvedFallbackNote,
  resolveLiveAppRouteState,
} from './app-preset-policy'
import {
  type Connection,
  isRouteRunning,
  type RouteRow,
  selectorKey,
} from './network-route-rows'
import { isCustomSmartGroupName } from './route-options'
import {
  type ApplicationPolicy,
  applicationPolicy,
  DEFAULT_ROUTING_DEFAULTS,
  isApplicationRouteGroup,
  targetKey,
} from './route-options'

export type RegionGroupKey = 'ai' | 'overseas' | 'domestic' | 'other'
export type GroupByDimension = 'region' | 'policy' | 'status'
export type RoutingViewMode = 'list' | 'grid' | 'board'
export type RouteAnomalyKind = 'domestic-on-proxy' | 'ai-on-hk'

export interface EnrichedRouteRow extends RouteRow {
  lastDirect?: string
  regionClass: RegionGroupKey
  rawRegionClass: AppRegionClass | null
  manualRegionClass: AppRegionClass | null
  effectivePolicy: ApplicationPolicy
  effectiveTarget: NetworkTarget | null
  isPreset: boolean
  hasPreset: boolean
  fallbackCount: number
  presetId: string | null
  siteDomains?: string[]
  subdomains?: RouteRow[]
  probeHint?: SmartProbe
  resolvedFallbackNote?: string
}

export interface RouteSection {
  key: string
  label: string
  rows: EnrichedRouteRow[]
  activeCount: number
  runningCount: number
}

export interface RouteAnomaly {
  kind: RouteAnomalyKind
  rows: EnrichedRouteRow[]
}

export type VirtualEntry =
  | {
      kind: 'header'
      key: string
      section: RouteSection
      collapsed: boolean
    }
  | {
      kind: 'row'
      key: string
      row: EnrichedRouteRow
      sectionKey: string
    }

const REGION_SECTIONS: readonly { key: RegionGroupKey; label: string }[] = [
  { key: 'ai', label: 'AI 专属' },
  { key: 'overseas', label: '海外' },
  { key: 'domestic', label: '国内' },
  { key: 'other', label: '其他' },
]

export interface AppCategories {
  custom: string[]
  assignments: Partial<Record<string, string>>
}

export function appCategoryOptions(custom: readonly string[]) {
  return [
    { key: 'overseas', label: '海外' },
    { key: 'domestic', label: '国内' },
    ...custom.map((label) => ({ key: `custom:${label}`, label })),
    { key: 'other', label: '未分类' },
  ]
}

export function defaultAppCategory(region: RegionGroupKey) {
  return region === 'ai' ? 'overseas' : region
}

const POLICY_SECTIONS: readonly { key: ApplicationPolicy; label: string }[] = [
  { key: 'smart', label: '智能选线' },
  { key: 'custom', label: '自选线路' },
  { key: 'direct', label: '直连' },
  { key: 'subscription', label: '跟随订阅' },
]

const TWO_PART_PUBLIC_SUFFIXES = new Set([
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'ac.cn',
  'co.uk',
  'org.uk',
  'me.uk',
  'net.uk',
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'ed.jp',
  'go.jp',
  'com.hk',
  'org.hk',
  'net.hk',
  'edu.hk',
  'gov.hk',
  'com.tw',
  'org.tw',
  'net.tw',
  'edu.tw',
  'gov.tw',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'co.kr',
  'ne.kr',
  'or.kr',
  'com.sg',
  'org.sg',
  'net.sg',
  'edu.sg',
  'com.br',
  'org.br',
  'net.br',
  'co.nz',
  'org.nz',
  'co.in',
  'net.in',
  'org.in',
  'com.my',
  'com.mo',
  'com.tr',
])

const NON_PROXY_EXITS = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'PASS-RULE',
  'COMPATIBLE',
  'GLOBAL',
])

const ADAPTER_EXIT_PREFIX = 'super-clash-adapter-'
const HK_NODE_PATTERN =
  /香港|港岛|港島|hong[ -]?kong|🇭🇰|(?:^|[^a-z])hkg?(?:$|[^a-z])/i
const HK_EXCLUDE_PATTERN = /排除香港|exclude\s*hk/i
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/

/** Maps backend AppRegionClass into the 4 UI region sections. */
function mapAppRegionToGroupKey(
  region: AppRegionClass | null | undefined,
): RegionGroupKey {
  switch (region) {
    case 'ai':
      return 'ai'
    case 'overseas':
    case 'browser':
      return 'overseas'
    case 'domestic':
    case 'localTool':
      return 'domestic'
    default:
      return 'other'
  }
}

function normalizeHost(raw: string | undefined | null): string {
  const trimmed = raw?.trim() ?? ''
  if (!trimmed) return ''
  let host = trimmed
  if (trimmed.includes('://')) {
    try {
      host = new URL(trimmed).hostname
    } catch {
      host = trimmed
    }
  }
  return host.toLowerCase().replace(/\.$/, '')
}

function isIpHost(host: string): boolean {
  return IPV4_PATTERN.test(host) || host.includes(':')
}

function extractRootDomain(host: string): string {
  if (!host || isIpHost(host)) return host
  const labels = host.split('.').filter(Boolean)
  if (labels.length <= 2) return host
  const lastTwo = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`
  if (TWO_PART_PUBLIC_SUFFIXES.has(lastTwo) && labels.length >= 3) {
    return labels.slice(-3).join('.')
  }
  return labels.slice(-2).join('.')
}

function domainMatchesSuffix(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`)
}

function resolveSitePresetTarget(
  site: SiteServicePresetInfo,
  defaultsInput: RoutingDefaults | undefined,
): NetworkTarget | null {
  const defaults = { ...DEFAULT_ROUTING_DEFAULTS, ...defaultsInput }

  return defaults.presetDomesticWebsitesDirect &&
    (site.regionClass === 'domestic' || site.regionClass === 'localTool')
    ? { kind: 'direct' }
    : null
}

function targetPolicy(target: NetworkTarget | null): ApplicationPolicy {
  if (!target) return 'subscription'
  if (target.kind === 'smart' || target.kind === 'customGroup') return 'smart'
  if (target.kind === 'direct') return 'direct'
  if (target.kind === 'subscription') return 'subscription'
  return 'custom'
}

function resolveRuleFields(
  rule: NetworkRule | undefined,
  presetTarget: NetworkTarget | null,
  resolvedSmartRules: Readonly<Record<string, ResolvedSmartRoute>> | undefined,
): {
  effectivePolicy: ApplicationPolicy
  effectiveTarget: NetworkTarget | null
  isPreset: boolean
  hasPreset: boolean
  fallbackCount: number
  resolvedFallbackNote?: string
} {
  const hasPreset = presetTarget !== null

  if (rule) {
    return {
      effectivePolicy: applicationPolicy(rule, false),
      effectiveTarget: rule.target,
      isPreset: false,
      hasPreset,
      fallbackCount: rule.fallbacks?.length ?? 0,
      resolvedFallbackNote:
        rule.target.kind === 'smart'
          ? formatResolvedFallbackNote(rule.target.value, resolvedSmartRules)
          : undefined,
    }
  }

  if (presetTarget) {
    return {
      effectivePolicy: targetPolicy(presetTarget),
      effectiveTarget: presetTarget,
      isPreset: true,
      hasPreset: true,
      fallbackCount: 0,
      resolvedFallbackNote:
        presetTarget.kind === 'smart'
          ? formatResolvedFallbackNote(presetTarget.value, resolvedSmartRules)
          : undefined,
    }
  }

  return {
    effectivePolicy: 'subscription',
    effectiveTarget: null,
    isPreset: false,
    hasPreset: false,
    fallbackCount: 0,
  }
}

function buildHostSubdomains(
  byHost: ReadonlyMap<string, Connection[]>,
  ruleByDomain: ReadonlyMap<string, NetworkRule>,
): RouteRow[] {
  return [...byHost.entries()]
    .map(([host, hostConnections]) => {
      const subRule = ruleByDomain.get(host)
      return {
        key: host,
        name: host,
        selector: { kind: 'website' as const, value: host },
        ...(subRule ? { rule: subRule } : {}),
        connections: hostConnections,
      }
    })
    .sort(
      (a, b) =>
        b.connections.length - a.connections.length ||
        a.name.localeCompare(b.name),
    )
}

export function directHistoryByApp(
  closed: readonly Connection[],
  aliases?: RunningApplications['pathAliases'],
) {
  const history = new Map<string, Connection>()
  for (const connection of closed) {
    const path = connection.metadata.processPath
    // Website exceptions and explicit process routes take precedence over the application default.
    if (
      !path ||
      connection.chains.length !== 1 ||
      connection.chains[0] !== 'DIRECT' ||
      /^(DomainSuffix|ProcessPath|ProcessPathRegex)$/i.test(connection.rule)
    )
      continue
    const key = selectorKey({ kind: 'application', value: path }, aliases)
    const previous = history.get(key)
    if (!previous || Date.parse(connection.start) > Date.parse(previous.start))
      history.set(key, connection)
  }
  return history
}

function lastDirectLabel(
  row: RouteRow,
  history: ReadonlyMap<string, Connection>,
) {
  let latest: Connection | undefined
  for (const member of row.members ?? [row]) {
    const connection = history.get(member.key)
    const rule = member.rule ?? member.groupRule ?? member.inheritedRule
    if (
      !connection ||
      !rule ||
      !['proxy', 'smart', 'customGroup'].includes(rule.target.kind) ||
      rule.fallbacks?.some(
        ({ kind }) => kind === 'direct' || kind === 'subscription',
      )
    )
      continue
    if (!latest || Date.parse(connection.start) > Date.parse(latest.start))
      latest = connection
  }
  if (!latest) return
  const { host, destinationIP, network, process } = latest.metadata
  return [
    new Date(latest.start).toLocaleString(),
    process,
    network.toUpperCase(),
    host || destinationIP,
    latest.rule,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Enriches application RouteRows with region classification, effective policy, and preset metadata. */
export function enrichApplicationRows(
  rows: readonly RouteRow[],
  presets: RoutingPresetsSnapshot | undefined,
  defaults: RoutingDefaults | undefined,
  overrides: Readonly<Record<string, AppRegionClass>> | undefined,
  resolvedSmartRules: Readonly<Record<string, ResolvedSmartRoute>> | undefined,
  directHistory?: ReadonlyMap<string, Connection>,
): EnrichedRouteRow[] {
  return rows.map((row) => {
    const state = resolveLiveAppRouteState({
      row,
      appPresets: presets?.apps,
      appRegionOverrides: overrides,
      defaults,
      resolvedSmartRules,
    })

    return {
      ...row,
      lastDirect: directHistory?.size
        ? lastDirectLabel(row, directHistory)
        : undefined,
      regionClass: mapAppRegionToGroupKey(state.rawRegionClass),
      rawRegionClass: state.rawRegionClass,
      manualRegionClass: state.manualRegionClass,
      effectivePolicy: state.policy,
      effectiveTarget: state.target,
      isPreset: state.isPreset,
      hasPreset: state.hasPreset,
      fallbackCount: state.fallbackCount,
      presetId: state.presetId,
      probeHint: state.probeHint,
      resolvedFallbackNote: state.resolvedFallbackNote,
    }
  })
}

/**
 * Aggregates website presets, user-saved website rules, and live connections into
 * service cards (`serviceRows`) and eTLD+1 folded live capture rows (`liveCaptureRows`).
 */
export function buildWebsiteViews(
  presets: RoutingPresetsSnapshot | undefined,
  rules: readonly NetworkRule[] | undefined,
  connections: readonly Connection[] | undefined,
  defaults: RoutingDefaults | undefined,
  resolvedSmartRules: Readonly<Record<string, ResolvedSmartRoute>> | undefined,
): { serviceRows: EnrichedRouteRow[]; liveCaptureRows: EnrichedRouteRow[] } {
  const sites = presets?.sites ?? []

  // Build website rule map (latest rule wins per canonical domain).
  const ruleByDomain = new Map<string, NetworkRule>()
  for (const rule of rules ?? []) {
    if (rule.selector.kind !== 'website') continue
    const domain = normalizeHost(rule.selector.value)
    if (!domain) continue
    ruleByDomain.set(domain, rule)
  }

  // Sort preset domain patterns longest-first so specific subdomains (e.g. gemini.google.com)
  // take precedence over broader parent domains (e.g. google.com).
  const siteSuffixMatchers: Array<{
    domain: string
    site: SiteServicePresetInfo
  }> = []
  for (const site of sites) {
    for (const rawDomain of site.domains) {
      const domain = normalizeHost(rawDomain)
      if (!domain) continue
      siteSuffixMatchers.push({ domain, site })
    }
  }
  siteSuffixMatchers.sort((a, b) => b.domain.length - a.domain.length)

  const matchSiteForHost = (host: string): SiteServicePresetInfo | undefined =>
    siteSuffixMatchers.find(({ domain }) => domainMatchesSuffix(host, domain))
      ?.site

  // Partition user website rules into preset-owned vs standalone custom rules.
  const siteExactDomainsMap = new Map<string, Set<string>>()
  for (const site of sites) {
    siteExactDomainsMap.set(
      site.id,
      new Set(site.domains.map(normalizeHost).filter(Boolean)),
    )
  }

  const standaloneRules: Array<{ domain: string; rule: NetworkRule }> = []
  const siteSubdomainRules = new Map<string, Map<string, NetworkRule>>()

  for (const [domain, rule] of ruleByDomain) {
    const matchedSite = matchSiteForHost(domain)
    if (!matchedSite) {
      standaloneRules.push({ domain, rule })
      continue
    }
    const exactSet = siteExactDomainsMap.get(matchedSite.id)
    if (exactSet && !exactSet.has(domain)) {
      let subRules = siteSubdomainRules.get(matchedSite.id)
      if (!subRules) {
        subRules = new Map()
        siteSubdomainRules.set(matchedSite.id, subRules)
      }
      subRules.set(domain, rule)
    }
  }

  const standaloneMatchers = standaloneRules
    .slice()
    .sort((a, b) => b.domain.length - a.domain.length)

  const matchStandaloneForHost = (
    host: string,
  ): { domain: string; rule: NetworkRule } | undefined =>
    standaloneMatchers.find(({ domain }) => domainMatchesSuffix(host, domain))

  // Distribute live connections into preset sites, standalone rules, or eTLD+1 live capture.
  const siteConnections = new Map<string, Connection[]>()
  const siteHosts = new Map<string, Map<string, Connection[]>>()
  const standaloneConnections = new Map<string, Connection[]>()
  const standaloneHosts = new Map<string, Map<string, Connection[]>>()
  const liveBuckets = new Map<
    string,
    { connections: Connection[]; byHost: Map<string, Connection[]> }
  >()

  const pushHostConnection = (
    hostMap: Map<string, Map<string, Connection[]>>,
    bucketKey: string,
    host: string,
    conn: Connection,
  ) => {
    let perHost = hostMap.get(bucketKey)
    if (!perHost) {
      perHost = new Map()
      hostMap.set(bucketKey, perHost)
    }
    const list = perHost.get(host) ?? []
    list.push(conn)
    perHost.set(host, list)
  }

  for (const conn of connections ?? []) {
    const host = normalizeHost(conn.metadata?.host)
    if (!host) continue

    const matchedSite = matchSiteForHost(host)
    if (matchedSite) {
      const list = siteConnections.get(matchedSite.id) ?? []
      list.push(conn)
      siteConnections.set(matchedSite.id, list)
      pushHostConnection(siteHosts, matchedSite.id, host, conn)
      continue
    }

    const matchedStandalone = matchStandaloneForHost(host)
    if (matchedStandalone) {
      const list = standaloneConnections.get(matchedStandalone.domain) ?? []
      list.push(conn)
      standaloneConnections.set(matchedStandalone.domain, list)
      pushHostConnection(standaloneHosts, matchedStandalone.domain, host, conn)
      continue
    }

    const root = extractRootDomain(host)
    let bucket = liveBuckets.get(root)
    if (!bucket) {
      bucket = { connections: [], byHost: new Map() }
      liveBuckets.set(root, bucket)
    }
    bucket.connections.push(conn)
    const hostList = bucket.byHost.get(host) ?? []
    hostList.push(conn)
    bucket.byHost.set(host, hostList)
  }

  const serviceRows: EnrichedRouteRow[] = []

  for (const site of sites) {
    const primaryDomain = site.domains[0]
    const explicitRule = site.domains
      .map((domain) => ruleByDomain.get(normalizeHost(domain)))
      .find((rule) => rule !== undefined)
    const presetTarget = resolveSitePresetTarget(site, defaults)
    const resolved = resolveRuleFields(
      explicitRule,
      presetTarget,
      resolvedSmartRules,
    )

    const hostMap = new Map(siteHosts.get(site.id))
    const savedSubRules = siteSubdomainRules.get(site.id)
    if (savedSubRules) {
      for (const domain of savedSubRules.keys()) {
        if (!hostMap.has(domain)) hostMap.set(domain, [])
      }
    }
    const subdomains = buildHostSubdomains(hostMap, ruleByDomain)

    serviceRows.push({
      key: site.id,
      name: site.name,
      selector: primaryDomain
        ? { kind: 'website', value: primaryDomain }
        : undefined,
      ...(explicitRule ? { rule: explicitRule } : {}),
      connections: siteConnections.get(site.id) ?? [],
      siteDomains: [...site.domains],
      subdomains,
      regionClass: mapAppRegionToGroupKey(site.regionClass),
      rawRegionClass: site.regionClass,
      manualRegionClass: null,
      presetId: site.id,
      probeHint: site.probeHint ?? undefined,
      ...resolved,
    })
  }

  const sortedStandalone = standaloneRules
    .slice()
    .sort((a, b) => a.domain.localeCompare(b.domain))
  for (const { domain, rule } of sortedStandalone) {
    const resolved = resolveRuleFields(rule, null, resolvedSmartRules)
    const hostMap = standaloneHosts.get(domain)
    const hostEntries = hostMap ? [...hostMap.keys()] : []
    const isFolded =
      hostEntries.length > 1 ||
      (hostEntries.length === 1 && hostEntries[0] !== domain)
    const subdomains =
      hostMap && isFolded ? buildHostSubdomains(hostMap, ruleByDomain) : []

    serviceRows.push({
      key: domain,
      name: domain,
      selector: { kind: 'website', value: domain },
      rule,
      connections: standaloneConnections.get(domain) ?? [],
      ...(subdomains.length > 0 ? { subdomains } : {}),
      regionClass: 'other',
      rawRegionClass: null,
      manualRegionClass: null,
      presetId: null,
      ...resolved,
    })
  }

  const liveCaptureRows: EnrichedRouteRow[] = [...liveBuckets.entries()]
    .map(([root, bucket]) => {
      const hostEntries = [...bucket.byHost.keys()]
      const isFolded =
        hostEntries.length > 1 ||
        (hostEntries.length === 1 && hostEntries[0] !== root)
      const subdomains = isFolded
        ? buildHostSubdomains(bucket.byHost, ruleByDomain)
        : undefined

      return {
        key: root,
        name: root,
        selector: { kind: 'website' as const, value: root },
        connections: bucket.connections,
        ...(subdomains ? { subdomains } : {}),
        regionClass: 'other' as const,
        rawRegionClass: null,
        manualRegionClass: null,
        effectivePolicy: 'subscription' as const,
        effectiveTarget: null,
        isPreset: false,
        hasPreset: false,
        fallbackCount: 0,
        presetId: null,
      }
    })
    .sort(
      (a, b) =>
        b.connections.length - a.connections.length ||
        a.name.localeCompare(b.name),
    )

  return { serviceRows, liveCaptureRows }
}

function compareByActivityAndName(
  a: EnrichedRouteRow,
  b: EnrichedRouteRow,
): number {
  const aConns = a.connections?.length ?? 0
  const bConns = b.connections?.length ?? 0
  const activeDiff = Number(bConns > 0) - Number(aConns > 0)
  if (activeDiff !== 0) return activeDiff

  const runningDiff = Number(isRouteRunning(b)) - Number(isRouteRunning(a))
  if (runningDiff !== 0) return runningDiff

  const countDiff = bConns - aConns
  if (countDiff !== 0) return countDiff

  return a.name.localeCompare(b.name)
}

function makeSection(
  key: string,
  label: string,
  rows: EnrichedRouteRow[],
): RouteSection {
  return {
    key,
    label,
    rows,
    activeCount: rows.filter((row) => (row.connections?.length ?? 0) > 0)
      .length,
    runningCount: rows.filter((row) => isRouteRunning(row)).length,
  }
}

/** Groups enriched rows by region, effective policy, or live running status. */
export function groupRowsByDimension(
  rows: readonly EnrichedRouteRow[],
  dimension: GroupByDimension,
  appCategories?: AppCategories,
): RouteSection[] {
  if (rows.length === 0) return []

  if (dimension === 'status') {
    const sorted = rows.slice().sort(compareByActivityAndName)
    return [makeSection('all', '按运行状态', sorted)]
  }

  if (dimension === 'region') {
    const options = appCategories
      ? appCategoryOptions(appCategories.custom)
      : REGION_SECTIONS
    const knownCategories = new Set(options.map(({ key }) => key))
    const buckets = new Map<string, EnrichedRouteRow[]>()
    for (const row of rows) {
      const assigned = appCategories?.assignments[row.key]
      const key =
        assigned && knownCategories.has(assigned)
          ? assigned
          : appCategories
            ? defaultAppCategory(row.regionClass)
            : row.regionClass
      const list = buckets.get(key) ?? []
      list.push(row)
      buckets.set(key, list)
    }

    const sections: RouteSection[] = []
    for (const { key, label } of options) {
      const sectionRows = buckets.get(key)
      if (!sectionRows?.length) continue
      sections.push(
        makeSection(
          key,
          label,
          sectionRows.slice().sort(compareByActivityAndName),
        ),
      )
    }
    return sections
  }

  const buckets = new Map<ApplicationPolicy, EnrichedRouteRow[]>()
  for (const row of rows) {
    const list = buckets.get(row.effectivePolicy) ?? []
    list.push(row)
    buckets.set(row.effectivePolicy, list)
  }

  const sections: RouteSection[] = []
  for (const { key, label } of POLICY_SECTIONS) {
    const sectionRows = buckets.get(key)
    if (!sectionRows?.length) continue
    const sorted = sectionRows.slice().sort((a, b) => {
      if (key === 'smart' || key === 'custom') {
        const targetDiff = targetKey(a.effectiveTarget).localeCompare(
          targetKey(b.effectiveTarget),
        )
        if (targetDiff !== 0) return targetDiff
      }
      return compareByActivityAndName(a, b)
    })
    sections.push(makeSection(key, label, sorted))
  }
  return sections
}

function connectionExitLine(conn: Connection): string | undefined {
  return (conn.chains ?? []).find(
    (line) => line !== '' && !isApplicationRouteGroup(line),
  )
}

function isHkChainLine(
  line: string,
  candidateRegionMap: ReadonlyMap<string, string | null>,
): boolean {
  if (candidateRegionMap.has(line)) {
    const region = candidateRegionMap.get(line)
    if (region === 'hk') return true
    if (region != null) return false
  }
  // Smart group names encode their target region suffix directly; avoid false-positives
  // on "Smart · ... · Exclude HK" matching the fallback HK word-boundary regex.
  if (line.startsWith('Smart · ')) {
    return line.endsWith(' · HK only')
  }
  if (isCustomSmartGroupName(line)) return false
  if (HK_EXCLUDE_PATTERN.test(line)) return false
  return HK_NODE_PATTERN.test(line)
}

/** Detects active domestic traffic on proxies and AI traffic hitting Hong Kong nodes. */
export function detectRouteAnomalies(
  rows: readonly EnrichedRouteRow[],
  smartCandidates: readonly SmartCandidate[] | undefined,
): RouteAnomaly[] {
  const candidateRegionMap = new Map<string, string | null>(
    (smartCandidates ?? []).map((candidate) => [
      candidate.name,
      candidate.region,
    ]),
  )

  const domesticOnProxyRows: EnrichedRouteRow[] = []
  const aiOnHkRows: EnrichedRouteRow[] = []

  for (const row of rows) {
    const connections = row.connections ?? []
    if (connections.length === 0) continue

    if (row.regionClass === 'domestic') {
      const hasProxyExit = connections.some((conn) => {
        const exit = connectionExitLine(conn)
        return (
          exit !== undefined &&
          !NON_PROXY_EXITS.has(exit) &&
          !exit.startsWith(ADAPTER_EXIT_PREFIX)
        )
      })
      if (hasProxyExit) domesticOnProxyRows.push(row)
    } else if (row.regionClass === 'ai') {
      const hasHkExit = connections.some((conn) => {
        const exit = connectionExitLine(conn)
        return (
          exit !== undefined &&
          !NON_PROXY_EXITS.has(exit) &&
          !exit.startsWith(ADAPTER_EXIT_PREFIX) &&
          isHkChainLine(exit, candidateRegionMap)
        )
      })
      if (hasHkExit) aiOnHkRows.push(row)
    }
  }

  const anomalies: RouteAnomaly[] = []
  if (domesticOnProxyRows.length > 0) {
    anomalies.push({ kind: 'domestic-on-proxy', rows: domesticOnProxyRows })
  }
  if (aiOnHkRows.length > 0) {
    anomalies.push({ kind: 'ai-on-hk', rows: aiOnHkRows })
  }
  return anomalies
}

/** Flattens grouped sections into virtualized header/row entries respecting collapsed state. */
export function flattenVirtualEntries(
  sections: readonly RouteSection[],
  collapsed: ReadonlySet<string>,
): VirtualEntry[] {
  const entries: VirtualEntry[] = []
  for (const section of sections) {
    const isCollapsed = collapsed.has(section.key)
    entries.push({
      kind: 'header',
      key: `header:${section.key}`,
      section,
      collapsed: isCollapsed,
    })
    if (isCollapsed) continue
    for (const row of section.rows) {
      entries.push({
        kind: 'row',
        key: `row:${section.key}:${row.key}`,
        row,
        sectionKey: section.key,
      })
    }
  }
  return entries
}
