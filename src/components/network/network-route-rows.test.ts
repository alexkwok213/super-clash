import { expect, it } from 'vitest'

import type { NetworkRule, RunningApplications } from '@/services/bindings'

import {
  applicationCategory,
  groupApplications,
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
