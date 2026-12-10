import { describe, expect, it } from 'vitest'

import type {
  AppPresetInfo,
  NetworkRule,
  ResolvedSmartRoute,
  RoutingPresetsSnapshot,
  SmartCandidate,
} from '@/services/bindings'

import type { Connection, RouteRow } from './network-route-rows'
import { DEFAULT_ROUTING_DEFAULTS, smartTargetKey } from './route-options'
import {
  buildWebsiteViews,
  detectRouteAnomalies,
  enrichApplicationRows,
  flattenVirtualEntries,
  groupRowsByDimension,
} from './routing-view-model'

function makeConnection(
  id: string,
  host: string,
  chains: string[],
): Connection {
  return {
    id,
    chains,
    metadata: {
      network: 'tcp',
      type: 'HTTPS',
      host,
      sourceIP: '127.0.0.1',
      sourcePort: '50000',
      destinationPort: '443',
    },
    upload: 0,
    download: 0,
    start: '2026-12-09T10:00:00Z',
    rule: 'MATCH',
    rulePayload: '',
  }
}

const SAMPLE_APPS: AppPresetInfo[] = [
  {
    id: 'wechat',
    name: '微信',
    regionClass: 'domestic',
    probeHint: null,
    bundleIds: ['com.tencent.xinWeChat'],
    exeNames: ['WeChat.app', 'WeChat.exe'],
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    regionClass: 'ai',
    probeHint: 'chatgpt',
    bundleIds: ['com.openai.chat'],
    exeNames: ['ChatGPT.app'],
  },
  {
    id: 'safari',
    name: 'Safari',
    regionClass: 'browser',
    probeHint: null,
    bundleIds: ['com.apple.Safari'],
    exeNames: ['Safari.app'],
  },
  {
    id: 'iterm2',
    name: 'iTerm2',
    regionClass: 'localTool',
    probeHint: null,
    bundleIds: ['com.googlecode.iterm2'],
    exeNames: ['iTerm.app'],
  },
  {
    id: 'telegram',
    name: 'Telegram',
    regionClass: 'overseas',
    probeHint: null,
    bundleIds: ['ru.keepcoder.Telegram'],
    exeNames: ['Telegram.app'],
  },
]

describe('buildWebsiteViews', () => {
  it('aggregates ChatGPT subdomains under one service card and isolates random CDN domains into liveCapture', () => {
    const presets: RoutingPresetsSnapshot = {
      apps: [],
      sites: [
        {
          id: 'site:chatgpt',
          name: 'ChatGPT',
          regionClass: 'ai',
          domains: ['chatgpt.com', 'openai.com'],
          probeHint: 'chatgpt',
        },
        {
          id: 'site:kuaishou',
          name: '快手',
          regionClass: 'domestic',
          domains: ['kuaishou.com', 'cdnkuai.com'],
          probeHint: null,
        },
      ],
    }
    const connections = [
      makeConnection('1', 'ws.chatgpt.com', ['Smart · ChatGPT · US only']),
      makeConnection('2', 'ab.chatgpt.com', ['Smart · ChatGPT · US only']),
      makeConnection('3', 'chat.openai.com', ['Smart · ChatGPT · US only']),
      makeConnection('4', 'bed04fe5-tpt87n.sj11.cdnkuai.com', ['🇮🇩 印尼']),
      makeConnection('5', 'sub.unknown-example.io', ['🇺🇸 US-1']),
    ]

    const { serviceRows, liveCaptureRows } = buildWebsiteViews(
      presets,
      [],
      connections,
      DEFAULT_ROUTING_DEFAULTS,
      {},
    )

    const gpt = serviceRows.find((r) => r.presetId === 'site:chatgpt')
    expect(gpt).toBeDefined()
    expect(gpt?.connections).toHaveLength(3)
    expect(gpt?.subdomains?.map((s) => s.name).sort()).toEqual([
      'ab.chatgpt.com',
      'chat.openai.com',
      'ws.chatgpt.com',
    ])

    const ks = serviceRows.find((r) => r.presetId === 'site:kuaishou')
    expect(ks?.connections).toHaveLength(1)
    expect(liveCaptureRows.map((r) => r.name)).toEqual(['unknown-example.io'])
    expect(liveCaptureRows[0]?.subdomains?.map((sub) => sub.name)).toEqual([
      'sub.unknown-example.io',
    ])
  })

  it('picks longest domain suffix match between overlapping site presets', () => {
    const presets: RoutingPresetsSnapshot = {
      apps: [],
      sites: [
        {
          id: 'site:google',
          name: 'Google',
          regionClass: 'overseas',
          domains: ['google.com', 'googleapis.com'],
          probeHint: null,
        },
        {
          id: 'site:gemini',
          name: 'Gemini',
          regionClass: 'ai',
          domains: ['gemini.google.com', 'generativelanguage.googleapis.com'],
          probeHint: 'gemini',
        },
      ],
    }
    const connections = [
      makeConnection('1', 'gemini.google.com', ['🇺🇸 US-1']),
      makeConnection('2', 'generativelanguage.googleapis.com', ['🇺🇸 US-1']),
      makeConnection('3', 'docs.google.com', ['🇺🇸 US-1']),
    ]

    const { serviceRows, liveCaptureRows } = buildWebsiteViews(
      presets,
      [],
      connections,
      DEFAULT_ROUTING_DEFAULTS,
      {},
    )

    expect(liveCaptureRows).toHaveLength(0)
    expect(
      serviceRows.find((r) => r.presetId === 'site:gemini')?.connections,
    ).toHaveLength(2)
    expect(
      serviceRows.find((r) => r.presetId === 'site:google')?.connections,
    ).toHaveLength(1)
  })

  it('folds multi-part public suffixes by eTLD+1 and preserves IP addresses as-is', () => {
    const presets: RoutingPresetsSnapshot = { apps: [], sites: [] }
    const connections = [
      makeConnection('1', 'news.video.sina.com.cn', ['DIRECT']),
      makeConnection('2', 'img.sina.com.cn', ['DIRECT']),
      makeConnection('3', 'api.bbc.co.uk', ['🇺🇸 US-1']),
      makeConnection('4', 'shop.rakuten.co.jp', ['🇯🇵 JP-1']),
      makeConnection('5', 'cdn.hktv.com.hk', ['🇭🇰 HK-1']),
      makeConnection('6', 'm.pchome.com.tw', ['🇹🇼 TW-1']),
      makeConnection('7', 'static.abc.com.au', ['🇦🇺 AU-1']),
      makeConnection('8', 'mail.gov.cn', ['DIRECT']),
      makeConnection('9', 'portal.univ.edu.cn', ['DIRECT']),
      makeConnection('10', '192.168.1.50', ['DIRECT']),
      makeConnection('11', '2001:db8::1', ['DIRECT']),
      makeConnection('12', 'localhost', ['DIRECT']),
    ]

    const { liveCaptureRows } = buildWebsiteViews(
      presets,
      [],
      connections,
      DEFAULT_ROUTING_DEFAULTS,
      {},
    )

    expect(liveCaptureRows.map((r) => r.name).sort()).toEqual([
      '192.168.1.50',
      '2001:db8::1',
      'abc.com.au',
      'bbc.co.uk',
      'hktv.com.hk',
      'localhost',
      'mail.gov.cn',
      'pchome.com.tw',
      'rakuten.co.jp',
      'sina.com.cn',
      'univ.edu.cn',
    ])

    const sina = liveCaptureRows.find((r) => r.name === 'sina.com.cn')
    expect(sina?.connections).toHaveLength(2)
    expect(sina?.subdomains?.map((s) => s.name).sort()).toEqual([
      'img.sina.com.cn',
      'news.video.sina.com.cn',
    ])
    const ip = liveCaptureRows.find((r) => r.name === '192.168.1.50')
    expect(ip?.subdomains).toBeUndefined()
  })

  it('includes standalone saved website rules in serviceRows and honors preset fallback notes and user overrides', () => {
    const presets: RoutingPresetsSnapshot = {
      apps: [],
      sites: [
        {
          id: 'site:chatgpt',
          name: 'ChatGPT',
          regionClass: 'ai',
          domains: ['chatgpt.com', 'openai.com'],
          probeHint: 'chatgpt',
        },
        {
          id: 'site:github',
          name: 'GitHub',
          regionClass: 'overseas',
          domains: ['github.com'],
          probeHint: null,
        },
      ],
    }
    const aiRoute = {
      probe: 'chatgpt',
      region: 'us',
      allowFallback: true,
    } as const
    const overseasRoute = {
      probe: 'website',
      region: 'us',
      allowFallback: true,
    } as const
    const resolvedSmartRules: Record<string, ResolvedSmartRoute> = {
      [smartTargetKey(aiRoute)]: {
        effective: { probe: 'chatgpt', region: 'noHk', allowFallback: true },
        fallbackFrom: 'us',
        candidateCount: 2,
      },
      [smartTargetKey(overseasRoute)]: {
        effective: { probe: 'website', region: 'any', allowFallback: true },
        fallbackFrom: 'us',
        candidateCount: 4,
      },
    }
    const subRule: NetworkRule = {
      selector: { kind: 'website', value: 'ws.chatgpt.com' },
      target: { kind: 'proxy', value: '🇺🇸 US-2' },
    }
    const standaloneRule: NetworkRule = {
      selector: { kind: 'website', value: 'company.internal' },
      target: { kind: 'direct' },
    }
    const githubRule: NetworkRule = {
      selector: { kind: 'website', value: 'github.com' },
      target: { kind: 'proxy', value: '🇸🇬 SG-1' },
    }

    const connections = [
      makeConnection('1', 'ws.chatgpt.com', ['🇺🇸 US-2']),
      makeConnection('2', 'api.company.internal', ['DIRECT']),
    ]

    const { serviceRows, liveCaptureRows } = buildWebsiteViews(
      presets,
      [subRule, standaloneRule, githubRule],
      connections,
      {
        ...DEFAULT_ROUTING_DEFAULTS,
        presetOverseasIndependentSmart: true,
      },
      resolvedSmartRules,
    )

    expect(liveCaptureRows).toHaveLength(0)

    const gpt = serviceRows.find((r) => r.presetId === 'site:chatgpt')
    expect(gpt?.effectivePolicy).toBe('subscription')
    expect(gpt?.isPreset).toBe(false)
    expect(gpt?.subdomains?.[0]?.rule).toEqual(subRule)

    const github = serviceRows.find((r) => r.presetId === 'site:github')
    expect(github?.effectivePolicy).toBe('custom')
    expect(github?.isPreset).toBe(false)
    expect(github?.hasPreset).toBe(false)

    const standalone = serviceRows.find((r) => r.key === 'company.internal')
    expect(standalone).toBeDefined()
    expect(standalone?.regionClass).toBe('other')
    expect(standalone?.isPreset).toBe(false)
    expect(standalone?.effectivePolicy).toBe('direct')
    expect(standalone?.connections).toHaveLength(1)
    expect(standalone?.subdomains?.map((s) => s.name)).toEqual([
      'api.company.internal',
    ])
  })

  it('respects preset toggle defaults for domestic and AI sites', () => {
    const presets: RoutingPresetsSnapshot = {
      apps: [],
      sites: [
        {
          id: 'site:qq',
          name: 'QQ',
          regionClass: 'domestic',
          domains: ['qq.com'],
          probeHint: null,
        },
        {
          id: 'site:claude',
          name: 'Claude',
          regionClass: 'ai',
          domains: ['claude.ai'],
          probeHint: 'claude',
        },
      ],
    }

    const disabled = buildWebsiteViews(
      presets,
      [],
      [],
      {
        ...DEFAULT_ROUTING_DEFAULTS,
        presetDomesticWebsitesDirect: false,
        presetAiSmart: false,
      },
      {},
    )
    expect(
      disabled.serviceRows.every((r) => r.effectivePolicy === 'subscription'),
    ).toBe(true)
    expect(disabled.serviceRows.every((r) => !r.isPreset && !r.hasPreset)).toBe(
      true,
    )

    const nonAutoProbe = buildWebsiteViews(
      presets,
      [],
      [],
      {
        ...DEFAULT_ROUTING_DEFAULTS,
        autoAiProbe: false,
        defaultSmartProbe: 'web',
        defaultAiRegion: 'jp',
        smartRegionFallback: false,
      },
      {},
    )
    const claude = nonAutoProbe.serviceRows.find(
      (r) => r.presetId === 'site:claude',
    )
    expect(claude?.effectivePolicy).toBe('subscription')
    expect(claude?.effectiveTarget).toBeNull()
  })
})

describe('enrichApplicationRows', () => {
  it('applies region overrides above presets, maps AppRegionClass, and keeps grouped members & fallback notes', () => {
    const presets: RoutingPresetsSnapshot = {
      apps: SAMPLE_APPS,
      sites: [],
    }
    const aiRoute = {
      probe: 'chatgpt',
      region: 'us',
      allowFallback: true,
    } as const
    const resolvedSmartRules: Record<string, ResolvedSmartRoute> = {
      [smartTargetKey(aiRoute)]: {
        effective: { probe: 'chatgpt', region: 'noHk', allowFallback: true },
        fallbackFrom: 'us',
        candidateCount: 2,
      },
    }
    const groupRule: NetworkRule = {
      selector: { kind: 'applicationGroup', value: '/Applications/WeChat.app' },
      target: { kind: 'proxy', value: '🇭🇰 HK-1' },
    }
    const memberRow: RouteRow = {
      key: '/Applications/WeChat.app/Contents/MacOS/WeChatAppEx',
      name: 'WeChatAppEx',
      selector: {
        kind: 'application',
        value: '/Applications/WeChat.app/Contents/MacOS/WeChatAppEx',
      },
      inheritedRule: groupRule,
      connections: [],
    }
    const rows: RouteRow[] = [
      {
        key: '/Applications/ChatGPT.app',
        name: 'ChatGPT',
        selector: { kind: 'application', value: '/Applications/ChatGPT.app' },
        connections: [],
        installed: {
          name: 'ChatGPT',
          path: '/Applications/ChatGPT.app',
          iconPng: null,
          system: false,
          bundleId: 'com.openai.chat',
        },
      },
      {
        key: '/Applications/Safari.app',
        name: 'Safari',
        selector: { kind: 'application', value: '/Applications/Safari.app' },
        connections: [],
        installed: {
          name: 'Safari',
          path: '/Applications/Safari.app',
          iconPng: null,
          system: true,
          bundleId: 'com.apple.Safari',
        },
      },
      {
        key: '/Applications/iTerm.app',
        name: 'iTerm',
        selector: { kind: 'application', value: '/Applications/iTerm.app' },
        connections: [],
        installed: {
          name: 'iTerm',
          path: '/Applications/iTerm.app',
          iconPng: null,
          system: false,
          bundleId: 'com.googlecode.iterm2',
        },
      },
      {
        key: '/Applications/WeChat.app',
        name: 'WeChat',
        selector: { kind: 'application', value: '/Applications/WeChat.app' },
        groupRule,
        inheritedRule: groupRule,
        members: [memberRow],
        connections: [],
        installed: {
          name: 'WeChat',
          path: '/Applications/WeChat.app',
          iconPng: null,
          system: false,
          bundleId: 'com.tencent.xinWeChat',
        },
      },
      {
        key: '/Applications/CustomTool.app',
        name: 'CustomTool',
        selector: {
          kind: 'application',
          value: '/Applications/CustomTool.app',
        },
        connections: [],
      },
    ]

    const enriched = enrichApplicationRows(
      rows,
      presets,
      DEFAULT_ROUTING_DEFAULTS,
      { '/Applications/CustomTool.app': 'overseas' },
      resolvedSmartRules,
    )

    const gpt = enriched.find((r) => r.key === '/Applications/ChatGPT.app')
    expect(gpt?.regionClass).toBe('ai')
    expect(gpt?.presetId).toBe('chatgpt')
    expect(gpt?.effectivePolicy).toBe('subscription')
    expect(gpt?.isPreset).toBe(false)

    const safari = enriched.find((r) => r.key === '/Applications/Safari.app')
    expect(safari?.regionClass).toBe('overseas')
    expect(safari?.rawRegionClass).toBe('browser')
    expect(safari?.effectivePolicy).toBe('subscription')

    const iterm = enriched.find((r) => r.key === '/Applications/iTerm.app')
    expect(iterm?.regionClass).toBe('domestic')
    expect(iterm?.rawRegionClass).toBe('localTool')
    expect(iterm?.effectivePolicy).toBe('direct')

    const wechat = enriched.find((r) => r.key === '/Applications/WeChat.app')
    expect(wechat?.regionClass).toBe('domestic')
    expect(wechat?.effectivePolicy).toBe('custom')
    expect(wechat?.isPreset).toBe(false)
    expect(wechat?.members).toHaveLength(1)

    const groupedWithoutInherited = enrichApplicationRows(
      [
        {
          key: '/Applications/Telegram.app',
          name: 'Telegram',
          selector: {
            kind: 'application',
            value: '/Applications/Telegram.app',
          },
          groupRule: {
            selector: {
              kind: 'applicationGroup',
              value: '/Applications/Telegram.app',
            },
            target: { kind: 'direct' },
          },
          members: [memberRow],
          connections: [],
        },
      ],
      presets,
      DEFAULT_ROUTING_DEFAULTS,
      {},
      {},
    )
    expect(groupedWithoutInherited[0]?.effectivePolicy).toBe('direct')
    expect(groupedWithoutInherited[0]?.isPreset).toBe(false)
    expect(groupedWithoutInherited[0]?.members).toHaveLength(1)

    const custom = enriched.find(
      (r) => r.key === '/Applications/CustomTool.app',
    )
    expect(custom?.regionClass).toBe('overseas')
    expect(custom?.manualRegionClass).toBe('overseas')
    expect(custom?.presetId).toBeNull()
  })
})

describe('detectRouteAnomalies', () => {
  it('flags domestic services routing via proxy and AI services routing via HK', () => {
    const rows = [
      {
        key: 'a',
        name: '快手',
        regionClass: 'domestic',
        connections: [makeConnection('1', 'kuaishou.com', ['🇮🇩 印尼'])],
      },
      {
        key: 'b',
        name: 'ChatGPT',
        regionClass: 'ai',
        connections: [makeConnection('2', 'chatgpt.com', ['🇭🇰 香港 1'])],
      },
      {
        key: 'c',
        name: '微信',
        regionClass: 'domestic',
        connections: [makeConnection('3', 'qq.com', ['DIRECT'])],
      },
    ] as any
    const candidates: SmartCandidate[] = [
      { name: '🇮🇩 印尼', region: 'id', ai: true },
      { name: '🇭🇰 香港 1', region: 'hk', ai: false },
    ]
    const anomalies = detectRouteAnomalies(rows, candidates)
    expect(anomalies.map((a) => a.kind)).toEqual([
      'domestic-on-proxy',
      'ai-on-hk',
    ])
  })

  it('ignores app-route chains, REJECT/PASS, and Exclude HK groups while falling back to HK regex', () => {
    const rows = [
      {
        key: 'dom-ok',
        name: '钉钉',
        regionClass: 'domestic',
        connections: [
          makeConnection('1', 'dingtalk.com', [
            'REJECT',
            'super-clash-app-routes-dingtalk',
          ]),
        ],
      },
      {
        key: 'ai-ok',
        name: 'Claude',
        regionClass: 'ai',
        connections: [
          makeConnection('2', 'claude.ai', [
            '🇺🇸 US-1',
            'Smart · Claude · Exclude HK',
          ]),
        ],
      },
      {
        key: 'dom-global-direct',
        name: '淘宝',
        regionClass: 'domestic',
        connections: [makeConnection('4', 'taobao.com', ['DIRECT', 'GLOBAL'])],
      },
      {
        key: 'dom-sub-direct-group',
        name: '百度',
        regionClass: 'domestic',
        connections: [
          makeConnection('5', 'baidu.com', ['DIRECT', '🎯 全球直连']),
        ],
      },
      {
        key: 'dom-sub-reject-group',
        name: '知乎',
        regionClass: 'domestic',
        connections: [
          makeConnection('6', 'zhihu.com', ['REJECT', '🛑 广告拦截']),
        ],
      },
      {
        key: 'dom-adapter-exit',
        name: '网易',
        regionClass: 'domestic',
        connections: [
          makeConnection('7', '163.com', ['super-clash-adapter-eth0']),
        ],
      },
      {
        key: 'ai-us-under-hk-group',
        name: 'ChatGPT',
        regionClass: 'ai',
        connections: [
          makeConnection('8', 'chatgpt.com', ['🇺🇸 US-1', '🇭🇰 香港分组']),
        ],
      },
      {
        key: 'ai-hk-regex',
        name: 'Gemini',
        regionClass: 'ai',
        connections: [
          makeConnection('3', 'gemini.google.com', ['HKG-Edge-02']),
        ],
      },
    ] as any

    const anomalies = detectRouteAnomalies(rows, [
      { name: '🇺🇸 US-1', region: 'us', ai: true },
    ])
    expect(anomalies).toHaveLength(1)
    expect(anomalies[0]?.kind).toBe('ai-on-hk')
    expect(anomalies[0]?.rows.map((r) => r.key)).toEqual(['ai-hk-regex'])
  })

  it('still flags domestic proxy and AI HK leaf exits when nested under groups', () => {
    const rows = [
      {
        key: 'dom-proxy-nested',
        name: '快手',
        regionClass: 'domestic',
        connections: [
          makeConnection('1', 'kuaishou.com', [
            'super-clash-app-routes-kuaishou',
            '🇮🇩 印尼',
            'Proxy',
          ]),
        ],
      },
      {
        key: 'ai-hk-nested',
        name: 'Claude',
        regionClass: 'ai',
        connections: [
          makeConnection('2', 'claude.ai', ['🇭🇰 香港 1', '🇺🇸 美国分组']),
        ],
      },
    ] as any

    const anomalies = detectRouteAnomalies(rows, [
      { name: '🇮🇩 印尼', region: 'id', ai: true },
      { name: '🇭🇰 香港 1', region: 'hk', ai: false },
    ])
    expect(anomalies.map((a) => a.kind)).toEqual([
      'domestic-on-proxy',
      'ai-on-hk',
    ])
    expect(anomalies[0]?.rows.map((r) => r.key)).toEqual(['dom-proxy-nested'])
    expect(anomalies[1]?.rows.map((r) => r.key)).toEqual(['ai-hk-nested'])
  })

  it('matches digit/underscore HK node names (HK01, HK_01, HKG01) without false-positives on substrings', () => {
    const rows = [
      {
        key: 'hk01',
        name: 'ChatGPT',
        regionClass: 'ai',
        connections: [makeConnection('1', 'chatgpt.com', ['HK01'])],
      },
      {
        key: 'hk_01',
        name: 'Claude',
        regionClass: 'ai',
        connections: [makeConnection('2', 'claude.ai', ['HK_01'])],
      },
      {
        key: 'hkg01',
        name: 'Gemini',
        regionClass: 'ai',
        connections: [makeConnection('3', 'gemini.google.com', ['HKG01'])],
      },
      {
        key: 'think-node',
        name: 'Perplexity',
        regionClass: 'ai',
        connections: [makeConnection('4', 'perplexity.ai', ['think-node'])],
      },
      {
        key: 'check-01',
        name: 'Poe',
        regionClass: 'ai',
        connections: [makeConnection('5', 'poe.com', ['check-01'])],
      },
    ] as any

    const anomalies = detectRouteAnomalies(rows, [])
    expect(anomalies).toHaveLength(1)
    expect(anomalies[0]?.kind).toBe('ai-on-hk')
    expect(anomalies[0]?.rows.map((r) => r.key)).toEqual([
      'hk01',
      'hk_01',
      'hkg01',
    ])
  })
})

describe('groupRowsByDimension & flattenVirtualEntries', () => {
  it('groups by policy and omits collapsed section items from virtual entries', () => {
    const sections = groupRowsByDimension(
      [
        {
          key: '1',
          name: 'WeChat',
          regionClass: 'domestic',
          effectivePolicy: 'direct',
          connections: [],
        },
        {
          key: '2',
          name: 'ChatGPT',
          regionClass: 'ai',
          effectivePolicy: 'smart',
          connections: [],
        },
      ] as any,
      'policy',
    )
    expect(sections.map((s) => s.key)).toEqual(['smart', 'direct'])
    const entries = flattenVirtualEntries(sections, new Set(['direct']))
    expect(entries.map((e) => e.kind)).toEqual(['header', 'row', 'header'])
  })

  it('orders region and status dimensions accurately and computes section counts', () => {
    const input = [
      {
        key: 'other',
        name: 'Zed',
        regionClass: 'other',
        effectivePolicy: 'subscription',
        connections: [],
      },
      {
        key: 'dom',
        name: 'Bilibili',
        regionClass: 'domestic',
        effectivePolicy: 'direct',
        connections: [makeConnection('1', 'bilibili.com', ['DIRECT'])],
      },
      {
        key: 'ai',
        name: 'ChatGPT',
        regionClass: 'ai',
        effectivePolicy: 'smart',
        running: true,
        connections: [],
      },
    ] as any

    const byRegion = groupRowsByDimension(input, 'region')
    expect(byRegion.map((s) => s.key)).toEqual(['ai', 'domestic', 'other'])
    expect(byRegion.find((s) => s.key === 'ai')?.runningCount).toBe(1)
    expect(byRegion.find((s) => s.key === 'ai')?.activeCount).toBe(0)
    expect(byRegion.find((s) => s.key === 'domestic')?.activeCount).toBe(1)

    const appSections = groupRowsByDimension(input, 'region', {
      custom: ['工作'],
      assignments: { dom: 'custom:工作' },
    })
    expect(
      appSections.map(({ label, rows }) => [label, rows.map(({ key }) => key)]),
    ).toEqual([
      ['海外', ['ai']],
      ['工作', ['dom']],
      ['未分类', ['other']],
    ])
    expect(appSections[1]?.rows[0]?.effectivePolicy).toBe('direct')

    const byStatus = groupRowsByDimension(input, 'status')
    expect(byStatus.map((s) => s.key)).toEqual(['all'])
    expect(byStatus[0]?.rows.map((r) => r.key)).toEqual(['dom', 'ai', 'other'])
    expect(groupRowsByDimension([], 'status')).toEqual([])

    const byPolicySorted = groupRowsByDimension(
      [
        {
          key: 's2',
          name: 'Gemini',
          regionClass: 'ai',
          effectivePolicy: 'smart',
          effectiveTarget: {
            kind: 'smart',
            value: { probe: 'gemini', region: 'us' },
          },
          connections: [],
        },
        {
          key: 's1',
          name: 'ChatGPT',
          regionClass: 'ai',
          effectivePolicy: 'smart',
          effectiveTarget: {
            kind: 'smart',
            value: { probe: 'chatgpt', region: 'us' },
          },
          connections: [],
        },
      ] as any,
      'policy',
    )
    expect(byPolicySorted[0]?.rows.map((r) => r.key)).toEqual(['s1', 's2'])
  })
})
