import { describe, expect, it } from 'vitest'

import {
  applicationPolicy,
  compactCustomGroupLabel,
  compactProxyLabel,
  compactSmartLabel,
  DEFAULT_ROUTING_DEFAULTS,
  defaultSmartRouteFor,
  lineLabel,
  localizeSmartGroupName,
  resolveProbeSwitchRegion,
  smartTargetKey,
} from './route-options'

describe('compactSmartLabel', () => {
  it('produces concise 5-7 char labels without truncation', () => {
    expect(
      compactSmartLabel({ probe: 'web', region: 'us', allowFallback: true }),
    ).toBe('智能·美国')
    expect(
      compactSmartLabel({
        probe: 'web',
        region: 'noHk',
        allowFallback: false,
      }),
    ).toBe('智能·非港')
    expect(
      compactSmartLabel({ probe: 'web', region: 'any', allowFallback: false }),
    ).toBe('智能·全球')
    expect(
      compactSmartLabel({
        probe: 'website',
        region: 'sg',
        allowFallback: false,
      }),
    ).toBe('智能·新加坡')
    expect(
      compactSmartLabel({
        probe: 'chatgpt',
        region: 'us',
        allowFallback: true,
      }),
    ).toBe('GPT·美国')
    expect(
      compactSmartLabel({
        probe: 'claude',
        region: 'noHk',
        allowFallback: false,
      }),
    ).toBe('Claude·非港')
    expect(
      compactSmartLabel({
        probe: 'gemini',
        region: 'jp',
        allowFallback: false,
      }),
    ).toBe('Gemini·日本')
    expect(
      compactSmartLabel({ probe: 'web', region: 'fr', allowFallback: false }),
    ).toBe('智能·法国')
  })
})

describe('localizeSmartGroupName', () => {
  it('translates internal Mihomo smart group names to Chinese', () => {
    expect(localizeSmartGroupName('Smart · Web · Exclude HK')).toBe(
      '智能 · 排除香港',
    )
    expect(localizeSmartGroupName('Smart · Web · US only')).toBe(
      '智能 · 仅美国',
    )
    expect(localizeSmartGroupName('Smart · Web · All')).toBe('智能 · 不限地区')
    expect(localizeSmartGroupName('Smart · ChatGPT · JP only')).toBe(
      'ChatGPT · 仅日本',
    )
    expect(localizeSmartGroupName('Smart · Claude · SG only')).toBe(
      'Claude · 仅新加坡',
    )
    expect(localizeSmartGroupName('🇺🇸 美国洛杉矶')).toBeNull()
  })
})

describe('lineLabel', () => {
  it('localizes DIRECT, Smart group names, and adapter names while leaving manual nodes intact', () => {
    const adapters = [
      {
        id: '{eth0}',
        name: 'Ethernet',
        online: true,
        clashTunnel: false,
        physical: true,
      },
    ]
    expect(lineLabel('DIRECT', adapters)).toBe('直连')
    expect(lineLabel('Smart · ChatGPT · US only', adapters)).toBe(
      'ChatGPT · 仅美国',
    )
    expect(lineLabel('Smart · Web · Exclude HK', adapters)).toBe(
      '智能 · 排除香港',
    )
    expect(lineLabel('super-clash-adapter-eth0', adapters)).toBe('Ethernet')
    expect(lineLabel('🇺🇸 US-01', adapters)).toBe('🇺🇸 US-01')
  })
})

describe('smartTargetKey', () => {
  it('formats canonical smart route keys matching backend resolved_smart_rules', () => {
    expect(
      smartTargetKey({ probe: 'chatgpt', region: 'us', allowFallback: true }),
    ).toBe('smart:chatgpt:us:true')
    expect(smartTargetKey({ probe: 'web', region: 'noHk' })).toBe(
      'smart:web:noHk:false',
    )
  })
})

describe('defaultSmartRouteFor', () => {
  it('uses AI probe and defaultAiRegion with allowFallback for AI apps', () => {
    const route = defaultSmartRouteFor({
      name: 'ChatGPT',
      defaults: {
        ...DEFAULT_ROUTING_DEFAULTS,
        defaultSmartRegion: 'noHk',
        defaultAiRegion: 'us',
        smartRegionFallback: true,
      },
      candidates: [{ name: 'US-1', region: 'us', ai: true }],
    })
    expect(route).toEqual({
      probe: 'chatgpt',
      region: 'us',
      allowFallback: true,
    })
  })

  it('respects probeHint, autoAiProbe: false, website probe, and app probe sanitization', () => {
    expect(
      defaultSmartRouteFor({
        name: 'Custom AI Tool',
        probeHint: 'claude',
        defaults: {
          ...DEFAULT_ROUTING_DEFAULTS,
          defaultAiRegion: 'jp',
          smartRegionFallback: false,
        },
        candidates: [],
      }),
    ).toEqual({ probe: 'claude', region: 'jp', allowFallback: false })

    expect(
      defaultSmartRouteFor({
        name: 'ChatGPT',
        defaults: {
          ...DEFAULT_ROUTING_DEFAULTS,
          autoAiProbe: false,
          defaultSmartRegion: 'noHk',
          defaultSmartProbe: 'web',
        },
        candidates: [],
      }),
    ).toEqual({ probe: 'web', region: 'noHk', allowFallback: true })

    expect(
      defaultSmartRouteFor({
        name: 'GitHub',
        isWebsite: true,
        defaults: {
          ...DEFAULT_ROUTING_DEFAULTS,
          defaultSmartRegion: 'sg',
          defaultSmartProbe: 'web',
        },
        candidates: [],
      }),
    ).toEqual({ probe: 'website', region: 'sg', allowFallback: true })

    expect(
      defaultSmartRouteFor({
        name: 'Telegram',
        isWebsite: false,
        defaults: {
          ...DEFAULT_ROUTING_DEFAULTS,
          defaultSmartRegion: 'jp',
          defaultSmartProbe: 'website',
        },
        candidates: [],
      }),
    ).toEqual({ probe: 'web', region: 'jp', allowFallback: true })
  })

  it('uses defaultAiRegion for AI items even when autoAiProbe is off, probeHint is web, or defaultSmartProbe is AI', () => {
    const defaults = {
      ...DEFAULT_ROUTING_DEFAULTS,
      defaultSmartRegion: 'noHk',
      defaultAiRegion: 'us',
      smartRegionFallback: true,
    }

    expect(
      defaultSmartRouteFor({
        name: 'Perplexity',
        isAi: true,
        probeHint: 'web',
        defaults,
        candidates: [],
      }),
    ).toEqual({ probe: 'web', region: 'us', allowFallback: true })

    expect(
      defaultSmartRouteFor({
        name: 'ChatGPT',
        isAi: true,
        defaults: { ...defaults, autoAiProbe: false },
        candidates: [],
      }),
    ).toEqual({ probe: 'web', region: 'us', allowFallback: true })

    expect(
      defaultSmartRouteFor({
        name: 'CustomApp',
        isAi: false,
        defaults: { ...defaults, defaultSmartProbe: 'claude' },
        candidates: [],
      }),
    ).toEqual({ probe: 'claude', region: 'us', allowFallback: true })
  })
})

describe('resolveProbeSwitchRegion', () => {
  it('prefers defaultSmartRegion for web/website probes and defaultAiRegion for AI probes', () => {
    const candidates = [
      { name: '🇯🇵 JP-Web', region: 'jp', ai: false },
      { name: '🇺🇸 US-AI', region: 'us', ai: true },
    ]
    const defaults = {
      ...DEFAULT_ROUTING_DEFAULTS,
      defaultSmartRegion: 'jp',
      defaultAiRegion: 'us',
    }

    expect(resolveProbeSwitchRegion(candidates, 'sg', 'web', defaults)).toBe(
      'jp',
    )
    expect(
      resolveProbeSwitchRegion(candidates, 'sg', 'website', defaults),
    ).toBe('jp')
    expect(resolveProbeSwitchRegion(candidates, 'jp', 'claude', defaults)).toBe(
      'us',
    )
    expect(resolveProbeSwitchRegion(candidates, 'us', 'claude', defaults)).toBe(
      'us',
    )
  })
})

describe('compactProxyLabel', () => {
  it('truncates long proxy names cleanly without splitting flag pairs', () => {
    expect(compactProxyLabel('DIRECT')).toBe('直连')
    expect(compactProxyLabel('Smart · Web · Exclude HK')).toBe(
      '智能 · 排除香港',
    )
    expect(compactProxyLabel('🇺🇸 US-1')).toBe('🇺🇸 US-1')
    expect(compactProxyLabel('🇺🇸 美国洛杉矶 CN2 GIA 01', 8)).toBe(
      '🇺🇸 美国洛杉矶…',
    )
  })
})

describe('custom smart groups', () => {
  it('shows custom targets under smart routing with a compact label', () => {
    expect(
      applicationPolicy({
        selector: { kind: 'website', value: 'example.com' },
        target: { kind: 'customGroup', value: 'stable-id' },
      }),
    ).toBe('smart')
    expect(compactCustomGroupLabel('日本电视优选线路')).toBe('★ 日本电视…')
    expect(localizeSmartGroupName('Custom · 日本优选')).toBe('★ 日本优选')
  })
})
