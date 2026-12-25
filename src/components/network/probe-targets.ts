import type {
  IVergeTestItem,
  NodeIpInfo,
  ProbeTarget,
  ProbeTargetResult,
} from '@/services/bindings'

import {
  type Connection,
  groupConnections,
  websiteHost,
} from './network-route-rows'
import { connectionLine } from './route-options'
import type { EnrichedRouteRow } from './routing-view-model'

export type RouteDiagnosis = {
  application?: { key: string; groupId?: string; closed: boolean }
  label: string
  active: boolean | null
  exit: string | null
  overridingWebsite: string | null
  target: ProbeTarget | null
  row: EnrichedRouteRow | null
}

export function applicationProbeRows(connections: Connection[]) {
  return Array.from(groupConnections(connections), ([key, items]) => {
    const connection = items[0]
    const host = websiteHost(connection.metadata.host || '')
    const domain =
      host?.includes('.') &&
      !/\.(localhost|local|lan|internal|home\.arpa)$/.test(host)
        ? host
        : null
    let upload = 0
    let download = 0
    for (const item of items) {
      upload += item.upload
      download += item.download
    }
    return {
      key,
      connection,
      domain,
      exit: connectionLine(connection),
      count: items.length,
      upload,
      download,
    }
  })
}

export function resolveProbeScope(
  scope: string,
  currentExit: string | undefined,
  group?: string[],
) {
  if (scope === 'current')
    return currentExit ? { region: 'any', nodes: [currentExit] } : null
  if (scope === 'group')
    return group?.length ? { region: 'any', nodes: group } : null
  return { region: scope, nodes: null }
}

type ProbeChoice = { name: string; target: ProbeTarget }

export type CatalogChoice = ProbeChoice & { categoryId: string | null }
export type ProbeCatalog = {
  categories: { id: string; label: string }[]
  choices: CatalogChoice[]
}

const builtin = (value: string, name: string): ProbeChoice => ({
  name,
  target: { kind: 'builtin', value },
})
const website = (name: string, value: string): ProbeChoice => ({
  name,
  target: { kind: 'url', value },
})

export const probeTargetCategories = [
  {
    id: 'ai',
    label: 'AI 应用',
    choices: [
      builtin('gemini', 'Gemini 网页'),
      builtin('chatgpt', 'ChatGPT'),
      builtin('claude', 'Claude'),
      builtin('muse', 'Muse AI'),
    ],
  },
  {
    id: 'search',
    label: '搜索与资讯',
    choices: [
      website('Google', 'https://www.google.com/'),
      website('Bing', 'https://www.bing.com/'),
    ],
  },
  {
    id: 'tools',
    label: '开发与工具',
    choices: [
      website('GitHub', 'https://github.com/'),
      website('Apple', 'https://www.apple.com/'),
    ],
  },
  {
    id: 'media',
    label: '视频与音乐',
    choices: [
      builtin('youtube', 'YouTube Premium'),
      website('YouTube 网页', 'https://www.youtube.com/'),
      builtin('netflix', 'Netflix'),
      builtin('disney', 'Disney+'),
      builtin('spotify', 'Spotify'),
      builtin('prime', 'Prime Video'),
      builtin('bahamut', '巴哈姆特动画疯'),
      builtin('bilibili-cn', '哔哩哔哩大陆'),
      builtin('bilibili-hk', '哔哩哔哩港澳台'),
    ],
  },
  {
    id: 'social',
    label: '社交',
    choices: [
      builtin('tiktok', 'TikTok'),
      website('X', 'https://x.com/'),
      website('Instagram', 'https://www.instagram.com/'),
    ],
  },
  { id: 'custom', label: '自定义', choices: [] },
]

export const probeTargetKey = ({ kind, value }: ProbeTarget) =>
  `${kind}:${value}`

export function normalizeProbeUrl(input: string) {
  const value = input.trim()
  if (!value) return null
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`)
    if (url.protocol !== 'https:' || url.username || url.password) return null
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

export const presetServices = probeTargetCategories.flatMap(({ choices }) =>
  choices.filter(({ target }) => target.kind === 'builtin'),
)

export function createProbeCatalog(
  legacySites: readonly IVergeTestItem[],
): ProbeCatalog {
  const categories = probeTargetCategories.map(({ id, label }) => ({
    id,
    label,
  }))
  const choices: CatalogChoice[] = probeTargetCategories.flatMap(
    ({ id, choices }) =>
      choices.map((choice) => ({ ...choice, categoryId: id })),
  )
  const known = new Set(choices.map(({ target }) => probeTargetKey(target)))
  for (const site of legacySites) {
    const value = normalizeProbeUrl(site.url ?? '')
    if (!value) continue
    const target = { kind: 'url', value } as const
    const key = probeTargetKey(target)
    if (known.has(key)) continue
    known.add(key)
    choices.push({
      name: site.name?.trim() || new URL(value).hostname,
      target,
      categoryId: 'custom',
    })
  }
  return { categories, choices }
}

export function choicesInCategory(catalog: ProbeCatalog, categoryId: string) {
  if (categoryId === 'all') return catalog.choices
  const id = categoryId === 'unassigned' ? null : categoryId
  return catalog.choices.filter((choice) => choice.categoryId === id)
}

export function removeProbeCategory(
  catalog: ProbeCatalog,
  id: string,
): ProbeCatalog {
  return {
    categories: catalog.categories.filter((category) => category.id !== id),
    choices: catalog.choices.map((choice) =>
      choice.categoryId === id ? { ...choice, categoryId: null } : choice,
    ),
  }
}

const isoRegions = new Intl.DisplayNames(['zh-CN'], { type: 'region' })
const isoAlpha2: Record<string, string> = {
  CHN: 'CN',
  USA: 'US',
  HKG: 'HK',
  MAC: 'MO',
  TWN: 'TW',
  JPN: 'JP',
  SGP: 'SG',
  GBR: 'GB',
  KOR: 'KR',
  DEU: 'DE',
  NLD: 'NL',
  CAN: 'CA',
  AUS: 'AU',
}

function regionName(region: string | null) {
  const code = region
    ?.trim()
    .match(/[A-Za-z]{2,3}$/)?.[0]
    ?.toUpperCase()
  if (!code) return region
  const iso = isoAlpha2[code] ?? code
  return iso === 'CN'
    ? '中国大陆'
    : iso.length === 2
      ? isoRegions.of(iso)
      : region
}

export function describeProbeResult(
  result: ProbeTargetResult,
  application = false,
) {
  const region = regionName(result.region)
  const http = result.httpStatus === null ? null : `HTTP ${result.httpStatus}`
  if (result.detail === 'timeout') {
    return { label: '超时', detail: null, tone: 'muted' }
  }
  if (result.passed) {
    return {
      label: result.target.kind === 'url' ? '可达' : '通过',
      detail: http ?? region,
      tone: 'success',
    }
  }
  if (result.target.kind === 'url') {
    if (application && result.httpStatus !== null) {
      const messages: Record<number, string> = {
        401: '需要认证',
        403: '请求被拒绝',
        404: '未找到根路径',
        405: '不支持 GET',
        429: '请求过于频繁',
      }
      return {
        label: messages[result.httpStatus] ?? '收到错误响应',
        detail: http,
        tone: 'warning',
      }
    }
    return {
      label: result.httpStatus === 403 ? '请求被拒绝' : '访问失败',
      detail: http,
      tone: 'error',
    }
  }
  if (
    result.target.value === 'gemini' &&
    /(?:CHN|CN)$/i.test(result.region?.trim() ?? '')
  ) {
    return { label: '地区风险', detail: '中国大陆（CHN）', tone: 'warning' }
  }
  if (result.detail === 'Unsupported Country/Region') {
    return { label: '地区受限', detail: region, tone: 'error' }
  }
  if (result.detail === 'No' || result.detail?.startsWith('No (')) {
    return { label: '不支持', detail: region, tone: 'error' }
  }
  return { label: '无法确认', detail: region, tone: 'muted' }
}

export function isResidentialIp(info: NodeIpInfo | null | undefined) {
  return info?.kind === 'residential' || info?.kind === 'mobile'
}

export function describeNodeIpInfo(info: NodeIpInfo | null | undefined) {
  if (!info) {
    return {
      label: '—',
      subline: null as string | null,
      detail: null as string | null,
      tone: 'muted' as const,
    }
  }
  const kinds = {
    residential: { label: '住宅 / ISP', tone: 'success' as const },
    mobile: { label: '移动网络', tone: 'success' as const },
    business: { label: '商宽 / 机构', tone: 'muted' as const },
    datacenter: { label: '机房 / IDC', tone: 'warning' as const },
    unknown: { label: '未知类型', tone: 'muted' as const },
  }
  const { label, tone } = kinds[info.kind]
  const asn = info.asn === null ? null : `AS${info.asn}`
  const subline = info.org ?? asn
  const flags = [
    info.isProxy ? '代理标记' : null,
    info.isVpn ? 'VPN 标记' : null,
    info.isTor ? 'Tor 节点' : null,
  ].filter(Boolean)
  const country = regionName(info.countryCode)
  const detail = [
    info.ip ? `出口 IP ${info.ip}` : null,
    country,
    [info.org, asn].filter(Boolean).join(' · ') || null,
    flags.length ? flags.join(' / ') : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return {
    label,
    subline,
    detail: detail || label,
    tone,
  }
}
