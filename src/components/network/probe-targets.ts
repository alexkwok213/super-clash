import type {
  IVergeTestItem,
  ProbeTarget,
  ProbeTargetResult,
} from '@/services/bindings'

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

export const defaultProbeTargets = probeTargetCategories[0].choices
  .slice(0, 3)
  .map(({ target }) => target)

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

export function describeProbeResult(result: ProbeTargetResult) {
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
