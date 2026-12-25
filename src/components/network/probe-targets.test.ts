import { describe, expect, it } from 'vitest'

import type { ProbeTargetResult } from '@/services/bindings'

import {
  applicationProbeRows,
  choicesInCategory,
  createProbeCatalog,
  describeNodeIpInfo,
  describeProbeResult,
  isResidentialIp,
  resolveProbeScope,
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
  it('keeps each actual exit and its own byte counts when a domain has mixed routes', () => {
    const connection = {
      metadata: { host: 'API.example.com.', network: 'tcp' },
      chains: ['Tokyo', 'Custom · GEMINI'],
      upload: 5,
      download: 12,
    } as IConnectionsItem
    const rows = applicationProbeRows([
      connection,
      { ...connection, upload: 3 },
      { ...connection, chains: ['DIRECT'], download: 0 },
    ])
    expect(rows).toMatchObject([
      {
        domain: 'api.example.com',
        exit: 'Tokyo',
        count: 2,
        upload: 8,
        download: 24,
      },
      {
        domain: 'api.example.com',
        exit: 'DIRECT',
        count: 1,
        upload: 5,
        download: 0,
      },
    ])
  })

  it('shows IP and local connections without offering them to external probes', () => {
    const hosts = [
      '',
      '192.168.1.1',
      '[::1]',
      'localhost',
      'router.local',
      'user:pass@host.com',
    ]
    const rows = applicationProbeRows(
      hosts.map(
        (host) =>
          ({
            metadata: { host, destinationIP: '10.0.0.1' },
            chains: ['DIRECT'],
          }) as IConnectionsItem,
      ),
    )
    expect(rows).toHaveLength(hosts.length)
    expect(rows.every(({ domain }) => domain === null)).toBe(true)
  })

  it('uses only the observed exit for a current-line test and never expands a missing exit', () => {
    expect(resolveProbeScope('current', 'Tokyo')).toEqual({
      region: 'any',
      nodes: ['Tokyo'],
    })
    expect(resolveProbeScope('current', undefined)).toBeNull()
    expect(resolveProbeScope('any', undefined)).toEqual({
      region: 'any',
      nodes: null,
    })
  })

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

  it('lists specialized media unlock checks in the media category', () => {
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

  it('distinguishes an API responding at its root from an application timeout', () => {
    const target = { kind: 'url', value: 'https://api.example.com/' } as const
    for (const httpStatus of [401, 403, 404]) {
      expect(
        describeProbeResult(gemini({ target, httpStatus }), true),
      ).toMatchObject({
        tone: 'warning',
        detail: 'HTTP ' + httpStatus,
      })
    }
    expect(
      describeProbeResult(gemini({ target, detail: 'timeout' }), true),
    ).toMatchObject({
      label: '超时',
    })
  })

  it('describes exit IP types and filters residential or mobile lines', () => {
    const datacenter = {
      ip: '64.32.13.244',
      kind: 'datacenter' as const,
      asn: 46844,
      org: 'Sharktech',
      countryCode: 'US',
      isProxy: false,
      isVpn: true,
      isTor: false,
    }
    expect(describeNodeIpInfo(datacenter)).toMatchObject({
      label: '机房 / IDC',
      subline: 'Sharktech',
      tone: 'warning',
    })
    expect(describeNodeIpInfo(datacenter).detail).toContain(
      '出口 IP 64.32.13.244',
    )
    expect(describeNodeIpInfo(datacenter).detail).toContain('AS46844')
    expect(describeNodeIpInfo(datacenter).detail).toContain('VPN 标记')
    expect(isResidentialIp(datacenter)).toBe(false)

    const residential = {
      ip: '73.15.20.1',
      kind: 'residential' as const,
      asn: 7922,
      org: 'Comcast Cable',
      countryCode: 'US',
      isProxy: false,
      isVpn: false,
      isTor: false,
    }
    expect(describeNodeIpInfo(residential)).toMatchObject({
      label: '住宅 / ISP',
      subline: 'Comcast Cable',
      tone: 'success',
    })
    expect(isResidentialIp(residential)).toBe(true)
    expect(describeNodeIpInfo(null)).toMatchObject({
      label: '—',
      tone: 'muted',
    })
  })
})
