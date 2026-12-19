import { expect, it } from 'vitest'

import type { NetworkRule, RunningApplications } from '@/services/bindings'

import {
  applicationCategory,
  closedApplicationConnections,
  groupApplications,
  groupConnections,
  routeSearchText,
  connectionRuleLabel,
  websiteHost,
  makeRouteRows,
  selectorKey,
} from './network-route-rows'

const main = 'C:\\Apps\\GameViewer\\GameViewer.exe'
const service = 'C:\\Apps\\GameViewer\\GameViewerService.exe'
const offline = 'C:\\Apps\\GameViewer\\bin\\GameViewerServer.exe'
const shared = 'C:\\Program Files\\nodejs\\node.exe'
const key = (value: string) => selectorKey({ kind: 'application', value })
const installed = [{ path: main, name: 'UU远程', iconPng: null, system: false }]

it('shows a macOS app and traffic from its bundled helper on one card', () => {
  const bundle = '/Applications/Example Browser.app'
  const helper = `${bundle}/Contents/Frameworks/Helper.app/Contents/MacOS/Helper`
  const connection = {
    metadata: { processPath: helper, process: 'Helper' },
  } as IConnectionsItem
  const rows = makeRouteRows(
    'application',
    [],
    [connection],
    [{ path: bundle, name: 'Example Browser', iconPng: null, system: false }],
    undefined,
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    name: 'Example Browser',
    selector: { kind: 'application', value: bundle },
    connections: [connection],
  })
  expect(key('/usr/local/bin/Tool')).not.toBe(key('/usr/local/bin/tool'))
})

it('keeps closed helper traffic with its owner even when another app contacted the same domain', () => {
  const path = '/Applications/Gemini.app'
  const history = [
    path + '/Contents/MacOS/Gemini',
    '/Applications/Other.app/Contents/MacOS/Gemini',
    service,
    '',
  ].map(
    (processPath) =>
      ({
        metadata: { host: 'accounts.google.com', processPath },
      }) as IConnectionsItem,
  )
  const app = {
    key: key(path),
    members: [{ key: key(service), name: 'Service', connections: [] }],
  }
  expect(closedApplicationConnections(app, history)).toEqual([
    history[2],
    history[0],
  ])
})

it('shows each member once under its installed application, including stopped programs and saved paths', () => {
  const processes: RunningApplications = {
    windowsDirectory: 'C:\\Windows',
    entries: [
      {
        name: 'GameViewerService.exe',
        path: service,
        pid: 1,
        parentPid: 0,
        startedAt: 1,
        background: true,
      },
      {
        name: 'node.exe',
        path: shared,
        pid: 2,
        parentPid: 0,
        startedAt: 1,
        background: false,
      },
    ],
    members: { [service]: key(main), [offline]: key(main) },
  }
  const groupRule: NetworkRule = {
    selector: { kind: 'applicationGroup', value: main },
    target: { kind: 'subscription' },
  }
  const programRule: NetworkRule = {
    selector: { kind: 'application', value: offline.toLowerCase() },
    target: { kind: 'direct' },
  }
  const rows = makeRouteRows(
    'application',
    [groupRule, programRule],
    [],
    installed,
    processes,
  )
  const cards = groupApplications(rows, {}, processes)
  expect(cards.map(({ key }) => key).sort()).toEqual(
    [main, shared].map(key).sort(),
  )
  const members = cards.find((row) => row.key === key(main))?.members ?? []
  expect(members.map(({ key }) => key).sort()).toEqual(
    [main, service, offline].map(key).sort(),
  )
  expect(members.find((row) => row.key === key(service))?.inheritedRule).toBe(
    groupRule,
  )
  expect(members.find((row) => row.key === key(offline))).toMatchObject({
    rule: programRule,
    inheritedRule: groupRule,
  })
  expect(
    members.find((row) => row.key === key(offline))?.running,
  ).toBeUndefined()

  const split = groupApplications(rows, { [key(offline)]: null }, processes)
  expect(split.find((row) => row.key === key(offline))).toMatchObject({
    rule: programRule,
  })
  expect(
    split.find((row) => row.key === key(offline))?.inheritedRule,
  ).toBeUndefined()
})

it('shows registered service products under System and Background', () => {
  const apps = [{ ...installed[0], backgroundService: true }]
  const rows = makeRouteRows('application', [], [], apps, undefined)
  expect(applicationCategory(rows[0])).toBe('system')
})

it('uses the process snapshot to identify product cards while icons are loading', () => {
  const apps = [{ ...installed[0], backgroundService: true }]
  const processes: RunningApplications = {
    windowsDirectory: 'C:\\Windows',
    entries: [],
    members: { [service]: key(main) },
    applications: apps,
  }
  const rows = makeRouteRows('application', [], [], undefined, processes)
  expect(groupApplications(rows, {}, processes)).toMatchObject([
    {
      name: apps[0].name,
      members: [{ key: key(main) }, { key: key(service) }],
    },
  ])
})

it('uses one card for a registered executable and its redirected running path', () => {
  const relocated = 'D:\\Moved\\GameViewer\\GameViewer.exe'
  const processes: RunningApplications = {
    windowsDirectory: 'C:\\Windows',
    entries: [
      {
        name: 'GameViewer.exe',
        path: relocated,
        pid: 1,
        parentPid: 0,
        startedAt: 1,
        background: false,
      },
    ],
    members: { [service]: key(main) },
    pathAliases: { 'd:\\moved\\gameviewer\\': 'c:\\apps\\gameviewer\\' },
  }
  const rows = makeRouteRows('application', [], [], installed, processes)
  expect(groupApplications(rows, {}, processes)).toMatchObject([
    {
      key: key(main),
      running: true,
      members: [{ key: key(main), running: true }, { key: key(service) }],
    },
  ])
})

it('keeps different routes, apps and rules separate for the same host', () => {
  const base = {
    metadata: { host: 'login.example.com', processPath: main, network: 'tcp' },
    rule: 'ProcessName',
    rulePayload: main,
    chains: ['Tokyo'],
  } as IConnectionsItem
  const groups = groupConnections([
    base,
    { ...base, id: 'second' },
    { ...base, chains: ['DIRECT'] },
    { ...base, metadata: { ...base.metadata, processPath: service } },
    { ...base, rule: 'DomainSuffix' },
  ])
  expect([...groups.values()].map((items) => items.length)).toEqual([
    2, 1, 1, 1,
  ])
})

it('uses only the host of a web URL when creating a website rule', () => {
  expect(
    websiteHost('https://LOGIN.Example.com:8443/path?ticket=demo#link'),
  ).toBe('login.example.com')
  expect(websiteHost('  www.12306.cn.  ')).toBe('www.12306.cn')
  expect(websiteHost('http://intranet:8080/portal')).toBe('intranet')
  expect(websiteHost('https://中文.中国/a')).toBe('xn--fiq228c.xn--fiqs8s')
  for (const invalid of [
    '[::1]',
    'a..com',
    'file:///notes',
    'https://user:pw@example.org',
    '127.0.0.1',
    '*.com',
    'example.org,REJECT',
  ]) {
    expect(websiteHost(invalid)).toBeNull()
  }
})

it('keeps search terms readable and extracts the host from website addresses', () => {
  expect(routeSearchText(' 国内直连 ')).toBe('国内直连')
  expect(routeSearchText('Chrome')).toBe('chrome')
  expect(routeSearchText('www.12306.cn/login?ticket=123')).toBe('www.12306.cn')
  expect(routeSearchText('https://Gemini.Google.com/app')).toBe(
    'gemini.google.com',
  )
  expect(routeSearchText('12306')).toBe('12306')
})

it('describes Chrome domestic routing without relabelling unrelated AND rules', () => {
  const row = {
    rule: 'AND',
    rulePayload:
      '((ProcessPathRegex,^/Applications/Google Chrome.app/Contents/.+$) && (GeoSite,cn))',
    chains: ['DIRECT'],
  }
  expect(connectionRuleLabel(row)).toBe('国内网站优先直连')
  expect(connectionRuleLabel({ ...row, chains: ['Proxy'] })).toBeNull()
  expect(
    connectionRuleLabel({ ...row, rulePayload: '(GeoSite,cn)' }),
  ).toBeNull()
  expect(
    connectionRuleLabel({
      ...row,
      rule: 'DomainSuffix',
      rulePayload: 'qq.com',
    }),
  ).toBe('网站规则 · qq.com')
  expect(connectionRuleLabel({ ...row, rule: 'ProcessPathRegex' })).toBe(
    '按应用分流',
  )
})
