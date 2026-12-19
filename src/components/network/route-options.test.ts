import { describe, expect, it } from 'vitest'

import {
  applicationPolicy,
  compactCustomGroupLabel,
  compactProxyLabel,
  compactSmartLabel,
  countExits,
  defaultSmartRouteFor,
  lineLabel,
  localizeSmartGroupName,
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
  it('runs new automatic selections across all lines with the appropriate latency probe', () => {
    expect(defaultSmartRouteFor()).toEqual({
      probe: 'web',
      region: 'any',
      allowFallback: false,
    })
    expect(defaultSmartRouteFor(true)).toEqual({
      probe: 'website',
      region: 'any',
      allowFallback: false,
    })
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

it('counts actual exits once per connection and keeps unknown exits separate', () => {
  expect(
    countExits([
      { chains: ['US', 'Custom · GEMINI'] },
      { chains: ['DIRECT'] },
      { chains: ['US', 'super-clash-app-routes-1'] },
      { chains: [] },
    ]),
  ).toEqual([
    ['US', 2],
    ['DIRECT', 1],
    ['', 1],
  ])
})
