import { describe, expect, it } from 'vitest'

import {
  buildAnomalyFixMutations,
  buildBatchSelectedAppMutations,
  buildGroupBatchMutations,
  buildMutationsForTarget,
  buildRestorePresetMutations,
  canRestoreGroupPreset,
  defaultSmartTargetForRow,
  diagnosisRouteScope,
  hasGroupPresetOverrides,
  resolveConnectedAnchor,
  updateAnchorElementMap,
} from './route-policy-actions'
import type { EnrichedRouteRow } from './routing-view-model'

function makeRow(overrides: Partial<EnrichedRouteRow> = {}): EnrichedRouteRow {
  return {
    key: 'row-1',
    name: 'TestApp',
    selector: { kind: 'application', value: '/Applications/TestApp.app' },
    connections: [],
    regionClass: 'overseas',
    rawRegionClass: 'overseas',
    manualRegionClass: null,
    effectivePolicy: 'subscription',
    effectiveTarget: null,
    isPreset: false,
    hasPreset: false,
    fallbackCount: 0,
    presetId: null,
    ...overrides,
  }
}

it('only changes the tested host when diagnosing an aggregated website', () => {
  const website = makeRow({
    selector: { kind: 'website', value: 'github.com' },
    siteDomains: ['github.com', 'githubassets.com'],
  })
  const scope = diagnosisRouteScope(website, 'api.github.com')!
  const target = { kind: 'proxy', value: 'Tokyo' } as const

  expect(buildMutationsForTarget(scope, target)).toEqual([
    {
      selector: { kind: 'website', value: 'api.github.com' },
      target,
      fallbacks: null,
    },
  ])
})

it('uses the diagnosed program within a linked application group', () => {
  const helper = makeRow({
    key: 'helper',
    selector: { kind: 'application', value: '/Example/Helper' },
  })
  const scope = diagnosisRouteScope(
    makeRow({ members: [helper] }),
    undefined,
    'helper',
  )!
  const target = { kind: 'proxy', value: 'Tokyo' } as const

  expect(buildMutationsForTarget(scope, target)).toEqual([
    { selector: helper.selector, target, fallbacks: null },
  ])
})

describe('buildGroupBatchMutations', () => {
  it.each([
    { kind: 'customGroup', value: 'work' },
    { kind: 'proxy', value: 'JP-01' },
  ] as const)(
    'applies the chosen $kind to every configurable row',
    (target) => {
      const app = makeRow()
      const service = makeRow({
        selector: { kind: 'website', value: 'example.com' },
        siteDomains: ['example.com', 'example.org'],
      })
      expect(
        buildGroupBatchMutations(
          [app, service, makeRow({ selector: undefined })],
          target,
        ),
      ).toEqual([
        { selector: app.selector, target, fallbacks: null },
        {
          selector: { kind: 'website', value: 'example.com' },
          target,
          fallbacks: null,
        },
        {
          selector: { kind: 'website', value: 'example.org' },
          target,
          fallbacks: null,
        },
      ])
    },
  )
})

describe('route policy mutations', () => {
  it('writes all siteDomains atomically and preserves subscription override when preset exists', () => {
    const chatgptSite = makeRow({
      key: 'site:chatgpt',
      name: 'ChatGPT',
      selector: { kind: 'website', value: 'chatgpt.com' },
      siteDomains: ['chatgpt.com', 'openai.com'],
      regionClass: 'ai',
      rawRegionClass: 'ai',
      presetId: 'site:chatgpt',
      hasPreset: true,
      isPreset: true,
      effectivePolicy: 'smart',
    })

    expect(buildMutationsForTarget(chatgptSite, { kind: 'direct' })).toEqual([
      {
        selector: { kind: 'website', value: 'chatgpt.com' },
        target: { kind: 'direct' },
        fallbacks: null,
      },
      {
        selector: { kind: 'website', value: 'openai.com' },
        target: { kind: 'direct' },
        fallbacks: null,
      },
    ])

    expect(
      buildMutationsForTarget(chatgptSite, { kind: 'subscription' }),
    ).toEqual([
      {
        selector: { kind: 'website', value: 'chatgpt.com' },
        target: { kind: 'subscription' },
        fallbacks: null,
      },
      {
        selector: { kind: 'website', value: 'openai.com' },
        target: { kind: 'subscription' },
        fallbacks: null,
      },
    ])

    expect(buildRestorePresetMutations(chatgptSite)).toEqual([
      {
        selector: { kind: 'website', value: 'chatgpt.com' },
        target: null,
        fallbacks: null,
      },
      {
        selector: { kind: 'website', value: 'openai.com' },
        target: null,
        fallbacks: null,
      },
    ])
  })

  it('targets applicationGroup and clears conflicting main rule for multi-member apps', () => {
    const groupedApp = makeRow({
      key: '/Applications/Slack.app',
      name: 'Slack',
      selector: { kind: 'application', value: '/Applications/Slack.app' },
      rule: {
        selector: { kind: 'application', value: '/Applications/Slack.app' },
        target: { kind: 'direct' },
      },
      members: [makeRow({ key: '/Applications/Slack.app' })],
    })

    expect(
      buildMutationsForTarget(groupedApp, {
        kind: 'proxy',
        value: 'US-01',
      }),
    ).toEqual([
      {
        selector: { kind: 'application', value: '/Applications/Slack.app' },
        target: null,
        fallbacks: null,
      },
      {
        selector: {
          kind: 'applicationGroup',
          value: '/Applications/Slack.app',
        },
        target: { kind: 'proxy', value: 'US-01' },
        fallbacks: null,
      },
    ])
  })

  it('clears rules cleanly on subscription for non-preset grouped apps and clears member overrides in batch selection', () => {
    const groupRule = {
      selector: {
        kind: 'applicationGroup' as const,
        value: '/Applications/Slack.app',
      },
      target: { kind: 'direct' as const },
    }
    const helperMember = makeRow({
      key: '/Applications/SlackHelper.app',
      name: 'SlackHelper',
      selector: {
        kind: 'application',
        value: '/Applications/SlackHelper.app',
      },
      rule: {
        selector: {
          kind: 'application',
          value: '/Applications/SlackHelper.app',
        },
        target: { kind: 'proxy', value: 'US-01' },
      },
      inheritedRule: groupRule,
    })
    const nonPresetGrouped = makeRow({
      key: '/Applications/Slack.app',
      name: 'Slack',
      selector: { kind: 'application', value: '/Applications/Slack.app' },
      hasPreset: false,
      groupRule,
      inheritedRule: groupRule,
      members: [makeRow({ key: '/Applications/Slack.app' }), helperMember],
    })
    const presetGrouped = makeRow({
      key: '/Applications/WeChat.app',
      name: '微信',
      selector: { kind: 'application', value: '/Applications/WeChat.app' },
      hasPreset: true,
      members: [makeRow({ key: '/Applications/WeChat.app' })],
    })

    expect(
      buildBatchSelectedAppMutations(
        [nonPresetGrouped, presetGrouped],
        'subscription',
      ),
    ).toEqual([
      {
        selector: {
          kind: 'applicationGroup',
          value: '/Applications/Slack.app',
        },
        target: null,
        fallbacks: null,
      },
      {
        selector: {
          kind: 'application',
          value: '/Applications/SlackHelper.app',
        },
        target: null,
        fallbacks: null,
      },
      {
        selector: {
          kind: 'applicationGroup',
          value: '/Applications/WeChat.app',
        },
        target: { kind: 'subscription' },
        fallbacks: null,
      },
    ])
  })

  it('includes all lines when automatic selection is requested for an AI app', () => {
    const aiRow = makeRow({
      key: '/Applications/Perplexity.app',
      name: 'Perplexity',
      selector: { kind: 'application', value: '/Applications/Perplexity.app' },
      regionClass: 'ai',
      rawRegionClass: 'ai',
      probeHint: 'web',
    })
    expect(defaultSmartTargetForRow(aiRow)).toEqual({
      kind: 'smart',
      value: { probe: 'web', region: 'any', allowFallback: false },
    })
  })

  it('skips standalone user websites on group restore-preset and fixes anomalies atomically', () => {
    const presetApp = makeRow({
      key: '/Applications/WeChat.app',
      name: '微信',
      selector: { kind: 'application', value: '/Applications/WeChat.app' },
      regionClass: 'domestic',
      rawRegionClass: 'domestic',
      hasPreset: true,
      presetId: 'wechat',
      rule: {
        selector: { kind: 'application', value: '/Applications/WeChat.app' },
        target: { kind: 'subscription' },
      },
    })
    const standaloneWebsite = makeRow({
      key: 'example.com',
      name: 'example.com',
      selector: { kind: 'website', value: 'example.com' },
      regionClass: 'other',
      rawRegionClass: null,
      hasPreset: false,
      presetId: null,
      rule: {
        selector: { kind: 'website', value: 'example.com' },
        target: { kind: 'direct' },
      },
    })

    expect(canRestoreGroupPreset([standaloneWebsite])).toBe(false)
    expect(canRestoreGroupPreset([presetApp, standaloneWebsite])).toBe(true)
    expect(hasGroupPresetOverrides([presetApp, standaloneWebsite])).toBe(true)
    expect(
      hasGroupPresetOverrides([makeRow({ key: 'clean', hasPreset: true })]),
    ).toBe(false)

    expect(
      buildGroupBatchMutations(
        [presetApp, standaloneWebsite],
        'restore-preset',
      ),
    ).toEqual([
      {
        selector: { kind: 'application', value: '/Applications/WeChat.app' },
        target: null,
        fallbacks: null,
      },
    ])

    const aiApp = makeRow({
      key: '/Applications/ChatGPT.app',
      name: 'ChatGPT',
      selector: { kind: 'application', value: '/Applications/ChatGPT.app' },
      regionClass: 'ai',
      probeHint: 'chatgpt',
    })

    expect(
      buildAnomalyFixMutations({
        kind: 'domestic-on-proxy',
        rows: [presetApp],
      }),
    ).toEqual([
      {
        selector: { kind: 'application', value: '/Applications/WeChat.app' },
        target: { kind: 'direct' },
        fallbacks: null,
      },
    ])

    expect(
      buildAnomalyFixMutations({ kind: 'ai-on-hk', rows: [aiApp] }),
    ).toEqual([])
  })
})

describe('kanban anchor resolution', () => {
  it('preserves newly mounted destination anchor even if old anchor unmounts afterward, and rejects detached elements', () => {
    const map = new Map<string, { id: string; isConnected: boolean }>()
    const oldChip = { id: 'direct-chip', isConnected: true }
    const newChip = { id: 'smart-chip', isConnected: true }
    const newCard = { id: 'smart-card', isConnected: true }

    updateAnchorElementMap(map, 'row-1', oldChip)
    // Simulate cross-column remount: new column mounts before old column's detach runs.
    updateAnchorElementMap(map, 'row-1', newChip)
    oldChip.isConnected = false
    updateAnchorElementMap(map, 'row-1', null, oldChip)

    expect(map.get('row-1')).toBe(newChip)
    expect(resolveConnectedAnchor(newChip, newCard, 'chip', oldChip)).toBe(
      newChip,
    )

    // Falls back to connected card if chip is detached, and never returns a disconnected element.
    newChip.isConnected = false
    expect(resolveConnectedAnchor(newChip, newCard, 'chip', oldChip)).toBe(
      newCard,
    )

    newCard.isConnected = false
    expect(resolveConnectedAnchor(newChip, newCard, 'chip', oldChip)).toBeNull()
  })
})
