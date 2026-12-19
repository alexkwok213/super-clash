import { describe, expect, it } from 'vitest'

import { resolveMainExitView } from './main-exit-switcher'

describe('resolveMainExitView', () => {
  it('reports the leaf exit when the selected subscription group chooses a line', () => {
    const view = {
      groups: [
        {
          name: 'Subscription',
          type: 'Selector',
          now: 'Auto',
          members: [{ kind: 'group', name: 'Auto' }],
        },
        {
          name: 'Auto',
          type: 'URLTest',
          now: 'Tokyo',
          members: [{ kind: 'node', name: 'Tokyo', recordId: '1' }],
        },
      ],
      records: {
        '1': { name: 'Tokyo', recordId: '1', source: { kind: 'core' } },
      },
      standalone: [],
    } as unknown as Parameters<typeof resolveMainExitView>[0]

    const result = resolveMainExitView(view, 'rule')
    expect(result.resolvedExitNode).toBe('Tokyo')
    expect(result.activeExit?.groupName).toBe('Auto')
  })

  it('keeps the current legacy choice visible and hides inactive country shortcuts', () => {
    const view = {
      groups: [
        {
          name: 'Ghelper',
          type: 'Selector',
          hidden: false,
          now: 'Smart · Web · Exclude HK',
          members: [
            { kind: 'group', name: 'Smart · Web · Exclude HK' },
            { kind: 'group', name: 'Smart · Web · US only' },
            { kind: 'node', name: '🇲🇾 马来西亚', recordId: '1' },
          ],
        },
        {
          name: 'Smart · Web · Exclude HK',
          type: 'URLTest',
          hidden: true,
          now: '🇲🇾 马来西亚',
          members: [{ kind: 'node', name: '🇲🇾 马来西亚', recordId: '1' }],
        },
        {
          name: 'Smart · Web · US only',
          type: 'URLTest',
          hidden: true,
          now: '🇺🇸 US-1',
          members: [{ kind: 'node', name: '🇺🇸 US-1', recordId: '2' }],
        },
      ],
      records: {
        '1': { name: '🇲🇾 马来西亚', recordId: '1', source: { kind: 'core' } },
        '2': { name: '🇺🇸 US-1', recordId: '2', source: { kind: 'core' } },
      },
      standalone: [],
    } as any

    const state = resolveMainExitView(view, 'rule')
    expect(state.isGlobalMode).toBe(false)
    expect(state.isDirectMode).toBe(false)
    expect(state.isSmartActive).toBe(true)
    expect(state.activeSmartName).toBe('智能 · 排除香港')
    expect(state.resolvedExitNode).toBe('🇲🇾 马来西亚')
    expect(state.headlineLabel).toBe('智能 · 排除香港 · 🇲🇾 马来西亚')
    expect(state.smartOptions).toEqual([
      {
        rawName: 'Smart · Web · Exclude HK',
        displayName: '智能 · 排除香港',
        candidateCount: 1,
        currentNode: '🇲🇾 马来西亚',
        active: true,
      },
    ])
    expect(state.manualMembers.map((m) => m.ref.name)).toEqual(['🇲🇾 马来西亚'])
  })

  it('preserves manual selection and offers all-line automatic selection', () => {
    const view = {
      groups: [
        {
          name: 'Ghelper',
          type: 'Selector',
          hidden: false,
          now: '🇲🇾 马来西亚',
          members: [
            { kind: 'group', name: 'Smart · Web · All' },
            { kind: 'node', name: '🇲🇾 马来西亚', recordId: '1' },
            { kind: 'node', name: '🇺🇸 US-1', recordId: '2' },
          ],
        },
        {
          name: 'Smart · Web · All',
          type: 'URLTest',
          hidden: true,
          now: '🇺🇸 US-1',
          members: [{ kind: 'node', name: '🇺🇸 US-1', recordId: '2' }],
        },
      ],
      records: {
        '1': { name: '🇲🇾 马来西亚', recordId: '1', source: { kind: 'core' } },
        '2': { name: '🇺🇸 US-1', recordId: '2', source: { kind: 'core' } },
      },
      standalone: [],
    } as any

    const state = resolveMainExitView(view, 'rule')
    expect(state.isSmartActive).toBe(false)
    expect(state.activeSmartName).toBeNull()
    expect(state.resolvedExitNode).toBe('🇲🇾 马来西亚')
    expect(state.headlineLabel).toBe('Ghelper · 🇲🇾 马来西亚')
    expect(state.smartOptions).toHaveLength(1)
    expect(state.smartOptions[0].active).toBe(false)
    expect(state.manualMembers.map((m) => m.ref.name)).toEqual([
      '🇲🇾 马来西亚',
      '🇺🇸 US-1',
    ])
  })

  it('exposes global manual members in GLOBAL mode', () => {
    const view = {
      global: {
        name: 'GLOBAL',
        type: 'Selector',
        hidden: false,
        now: '🇺🇸 US-1',
        members: [
          { kind: 'group', name: 'Smart · Web · Exclude HK' },
          { kind: 'node', name: '🇺🇸 US-1', recordId: '2' },
        ],
      },
      groups: [
        {
          name: 'Smart · Web · Exclude HK',
          type: 'URLTest',
          hidden: true,
          now: '🇺🇸 US-1',
          members: [{ kind: 'node', name: '🇺🇸 US-1', recordId: '2' }],
        },
      ],
      records: {
        '2': { name: '🇺🇸 US-1', recordId: '2', source: { kind: 'core' } },
      },
      standalone: [],
    } as any

    const state = resolveMainExitView(view, 'global')
    expect(state.isGlobalMode).toBe(true)
    expect(state.isDirectMode).toBe(false)
    expect(state.isSmartActive).toBe(false)
    expect(state.headlineLabel).toBe('GLOBAL · 🇺🇸 US-1')
    expect(state.smartOptions).toEqual([])
    expect(state.manualMembers.map((m) => m.ref.name)).toEqual(['🇺🇸 US-1'])
  })

  it('returns direct mode headline with no active group or options in direct mode', () => {
    const view = {
      groups: [
        {
          name: 'Ghelper',
          type: 'Selector',
          hidden: false,
          now: '🇲🇾 马来西亚',
          members: [{ kind: 'node', name: '🇲🇾 马来西亚', recordId: '1' }],
        },
      ],
      records: {
        '1': { name: '🇲🇾 马来西亚', recordId: '1', source: { kind: 'core' } },
      },
      standalone: [],
    } as any

    const state = resolveMainExitView(view, 'direct')
    expect(state.isDirectMode).toBe(true)
    expect(state.isGlobalMode).toBe(false)
    expect(state.activeGroup).toBeUndefined()
    expect(state.isSmartActive).toBe(false)
    expect(state.headlineLabel).toBe('直连模式')
    expect(state.smartOptions).toEqual([])
    expect(state.manualMembers).toEqual([])
  })
})

it('resolves a selected custom smart group to its current exit node', () => {
  const member = { kind: 'node', name: 'US-1', recordId: '1' } as const
  const capabilities = {
    udp: false,
    xudp: false,
    tfo: false,
    mptcp: false,
    smux: false,
  }
  const view = {
    schemaVersion: 1,
    orderSource: 'runtime',
    providerState: 'ready',
    global: null,
    direct: null,
    providers: [],
    groups: [
      {
        ...capabilities,
        history: [],
        name: 'Main',
        type: 'Selector',
        hidden: false,
        now: 'Custom · Gemini',
        members: [{ kind: 'group', name: 'Custom · Gemini' }, member],
      },
      {
        ...capabilities,
        history: [],
        name: 'Custom · Gemini',
        type: 'Fallback',
        hidden: true,
        now: 'US-1',
        members: [member],
      },
    ],
    records: {
      '1': {
        ...capabilities,
        history: [],
        type: 'Shadowsocks',
        name: 'US-1',
        recordId: '1',
        source: { kind: 'core', proxyName: 'US-1' },
      },
    },
    standalone: [],
  } satisfies Parameters<typeof resolveMainExitView>[0]
  const state = resolveMainExitView(view, 'rule')
  expect(state.isSmartActive).toBe(true)
  expect(state.activeSmartName).toBe('★ Gemini')
  expect(state.resolvedExitNode).toBe('US-1')
  expect(state.smartOptions[0]).toMatchObject({
    rawName: 'Custom · Gemini',
    active: true,
  })
})
