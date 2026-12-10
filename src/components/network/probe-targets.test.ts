import { describe, expect, it } from 'vitest'

import type { ProbeTargetResult } from '@/services/bindings'

import {
  choicesInCategory,
  createProbeCatalog,
  defaultProbeTargets,
  describeProbeResult,
  probeTargetCategories,
  removeProbeCategory,
} from './probe-targets'

function gemini(overrides: Partial<ProbeTargetResult> = {}): ProbeTargetResult {
  return {
    target: { kind: 'builtin', value: 'gemini' },
    passed: false,
    region: null,
    latencyMs: null,
    httpStatus: null,
    detail: 'Failed',
    ...overrides,
  }
}

describe('insight probe results', () => {
  it('lists only members of the browsed category and includes every point under All', () => {
    const catalog = createProbeCatalog([
      { name: 'Example', url: 'example.org#section' },
    ])
    expect(
      choicesInCategory(catalog, 'search').map(({ name }) => name),
    ).toEqual(['Google', 'Bing'])
    expect(
      choicesInCategory(catalog, 'custom').map(({ target }) => target.value),
    ).toEqual(['https://example.org/'])
    expect(choicesInCategory(catalog, 'all')).toHaveLength(
      catalog.choices.length,
    )
    expect(choicesInCategory(catalog, 'all').map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Google', 'Gemini 网页', 'Example']),
    )
  })

  it('moves points to Uncategorized when their category is removed', () => {
    const catalog = createProbeCatalog([])
    const next = removeProbeCategory(catalog, 'search')
    expect(next.categories.some(({ id }) => id === 'search')).toBe(false)
    expect(
      choicesInCategory(next, 'unassigned').map(({ name }) => name),
    ).toEqual(['Google', 'Bing'])
    expect(choicesInCategory(next, 'all')).toHaveLength(catalog.choices.length)
  })

  it('starts with the AI choices and groups the other targets by use', () => {
    expect(defaultProbeTargets.map(({ value }) => value)).toEqual([
      'gemini',
      'chatgpt',
      'claude',
    ])
    expect(
      probeTargetCategories.find(({ id }) => id === 'media')?.choices,
    ).toContainEqual({
      name: 'Netflix',
      target: { kind: 'builtin', value: 'netflix' },
    })
  })

  it('keeps Gemini’s CHN signal separate from explicit blocks and timeouts', () => {
    expect(
      describeProbeResult(gemini({ region: '🇨🇳CHN', detail: 'No' })),
    ).toMatchObject({
      label: '地区风险',
      detail: '中国大陆（CHN）',
      tone: 'warning',
    })
    expect(
      describeProbeResult(gemini({ detail: 'Unsupported Country/Region' }))
        .label,
    ).toBe('地区受限')
    expect(
      describeProbeResult(gemini({ detail: 'timeout', region: 'CHN' })).label,
    ).toBe('超时')
    expect(describeProbeResult(gemini()).label).toBe('无法确认')
    expect(
      describeProbeResult(
        gemini({ passed: true, region: '🇺🇸USA', detail: 'Yes' }),
      ),
    ).toMatchObject({ label: '通过', detail: '美国' })
  })

  it('reports website reachability and keeps HTTP denial separate from regional restrictions', () => {
    const url = { kind: 'url', value: 'https://example.org/' } as const
    expect(
      describeProbeResult(
        gemini({ target: url, httpStatus: 200, passed: true }),
      ),
    ).toMatchObject({ label: '可达', detail: 'HTTP 200' })
    expect(
      describeProbeResult(gemini({ target: url, httpStatus: 403 })),
    ).toMatchObject({ label: '请求被拒绝', detail: 'HTTP 403' })
  })
})
