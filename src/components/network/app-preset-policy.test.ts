import { describe, expect, it } from 'vitest'

import type { AppPresetInfo, ResolvedSmartRoute } from '@/services/bindings'

import { resolveLiveAppRouteState } from './app-preset-policy'
import type { RouteRow } from './network-route-rows'
import { DEFAULT_ROUTING_DEFAULTS, smartTargetKey } from './route-options'

const SAMPLE_PRESETS: AppPresetInfo[] = [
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
    exeNames: ['ChatGPT.app', 'ChatGPT.exe', 'Codex.exe'],
  },
  {
    id: 'safari',
    name: 'Safari',
    regionClass: 'browser',
    probeHint: null,
    bundleIds: ['com.apple.Safari'],
    exeNames: ['Safari.app'],
  },
]

describe('resolveLiveAppRouteState', () => {
  it('resolves domestic preset (WeChat) to preset direct', () => {
    const row: RouteRow = {
      key: '/Applications/WeChat.app',
      name: '微信',
      selector: { kind: 'application', value: '/Applications/WeChat.app' },
      connections: [],
      installed: {
        name: '微信',
        path: '/Applications/WeChat.app',
        iconPng: null,
        system: false,
        bundleId: 'com.tencent.xinWeChat',
      },
    }

    const state = resolveLiveAppRouteState({
      row,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules: {},
    })

    expect(state.policy).toBe('direct')
    expect(state.target).toEqual({ kind: 'direct' })
    expect(state.isPreset).toBe(true)
    expect(state.hasPreset).toBe(true)
  })

  it('lets an AI app follow the subscription with legacy smart defaults enabled', () => {
    const row: RouteRow = {
      key: '/Applications/ChatGPT.app',
      name: 'ChatGPT',
      selector: { kind: 'application', value: '/Applications/ChatGPT.app' },
      connections: [],
    }
    const route = {
      probe: 'chatgpt',
      region: 'us',
      allowFallback: true,
    } as const
    const resolvedSmartRules: Record<string, ResolvedSmartRoute> = {
      [smartTargetKey(route)]: {
        effective: { probe: 'chatgpt', region: 'noHk', allowFallback: true },
        fallbackFrom: 'us',
        candidateCount: 3,
      },
    }

    const state = resolveLiveAppRouteState({
      row,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: { ...DEFAULT_ROUTING_DEFAULTS, presetAiSmart: true },
      resolvedSmartRules,
    })

    expect(state.policy).toBe('subscription')
    expect(state.target).toBeNull()
    expect(state.isPreset).toBe(false)
    expect(state.probeHint).toBe('chatgpt')

    const explicit = resolveLiveAppRouteState({
      row: {
        ...row,
        rule: {
          selector: row.selector!,
          target: { kind: 'smart', value: route },
        },
      },
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules,
    })
    expect(explicit.target).toEqual({ kind: 'smart', value: route })
    expect(explicit.resolvedFallbackNote).toContain('排除香港')
  })

  it('keeps explicit user rule above preset and marks hasPreset for restore', () => {
    const row: RouteRow = {
      key: '/Applications/WeChat.app',
      name: '微信',
      selector: { kind: 'application', value: '/Applications/WeChat.app' },
      rule: {
        selector: { kind: 'application', value: '/Applications/WeChat.app' },
        target: { kind: 'subscription' },
      },
      connections: [],
    }

    const state = resolveLiveAppRouteState({
      row,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules: {},
    })

    expect(state.policy).toBe('subscription')
    expect(state.isPreset).toBe(false)
    expect(state.hasPreset).toBe(true)
  })

  it('honors appRegionOverrides and system/background defaults while leaving browsers on subscription', () => {
    const customApp: RouteRow = {
      key: '/Applications/Custom.app',
      name: 'Custom',
      selector: { kind: 'application', value: '/Applications/Custom.app' },
      connections: [],
    }
    const overridden = resolveLiveAppRouteState({
      row: customApp,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: { '/Applications/Custom.app': 'ai' },
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules: {},
    })
    expect(overridden.policy).toBe('subscription')
    expect(overridden.rawRegionClass).toBe('ai')
    expect(overridden.isPreset).toBe(false)

    const safari: RouteRow = {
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
    }
    const safariState = resolveLiveAppRouteState({
      row: safari,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules: {},
    })
    expect(safariState.policy).toBe('subscription')
    expect(safariState.isPreset).toBe(false)

    const finder: RouteRow = {
      key: '/System/Library/CoreServices/Finder.app',
      name: 'Finder',
      selector: {
        kind: 'application',
        value: '/System/Library/CoreServices/Finder.app',
      },
      connections: [],
      installed: {
        name: 'Finder',
        path: '/System/Library/CoreServices/Finder.app',
        iconPng: null,
        system: true,
        bundleId: 'com.apple.finder',
      },
    }
    const finderState = resolveLiveAppRouteState({
      row: finder,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules: {},
    })
    expect(finderState.policy).toBe('direct')
    expect(finderState.isPreset).toBe(true)

    const helperAgent: RouteRow = {
      key: '/Applications/HelperAgent.app',
      name: 'HelperAgent',
      selector: {
        kind: 'application',
        value: '/Applications/HelperAgent.app',
      },
      connections: [],
      installed: {
        name: 'HelperAgent',
        path: '/Applications/HelperAgent.app',
        iconPng: null,
        system: false,
        backgroundService: true,
      },
    }
    const helperAgentState = resolveLiveAppRouteState({
      row: helperAgent,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules: {},
    })
    expect(helperAgentState.policy).toBe('direct')
    expect(helperAgentState.isPreset).toBe(true)

    const menuBarApp: RouteRow = {
      key: '/Applications/Raycast.app',
      name: 'Raycast',
      selector: { kind: 'application', value: '/Applications/Raycast.app' },
      connections: [],
      background: true,
      installed: {
        name: 'Raycast',
        path: '/Applications/Raycast.app',
        iconPng: null,
        system: false,
        backgroundService: false,
      },
    }
    const menuBarState = resolveLiveAppRouteState({
      row: menuBarApp,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules: {},
    })
    expect(menuBarState.policy).toBe('subscription')
    expect(menuBarState.isPreset).toBe(false)

    const daemon: RouteRow = {
      key: '/usr/libexec/nsurlsessiond',
      name: 'nsurlsessiond',
      selector: { kind: 'application', value: '/usr/libexec/nsurlsessiond' },
      connections: [],
      background: true,
      installed: {
        name: 'nsurlsessiond',
        path: '/usr/libexec/nsurlsessiond',
        iconPng: null,
        system: true,
        backgroundService: true,
      },
    }
    const daemonState = resolveLiveAppRouteState({
      row: daemon,
      appPresets: SAMPLE_PRESETS,
      appRegionOverrides: {},
      defaults: DEFAULT_ROUTING_DEFAULTS,
      resolvedSmartRules: {},
    })
    expect(daemonState.policy).toBe('subscription')
    expect(daemonState.isPreset).toBe(false)
  })
})
