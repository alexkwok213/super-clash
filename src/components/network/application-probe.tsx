import AppsRounded from '@mui/icons-material/AppsRounded'
import LanguageRounded from '@mui/icons-material/LanguageRounded'
import { Button, TextField } from '@mui/material'
import { useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { useRouteDirectory } from '@/hooks/use-route-directory'
import { useSystemState } from '@/hooks/use-system-state'
import { nodeTestingPath } from '@/services/network-routes'
import parseTraffic from '@/utils/parse-traffic'

import { ApplicationIcon } from './application-icon'
import {
  closedApplicationConnections,
  connectionRuleLabel,
  isRouteRunning,
} from './network-route-rows'
import { applicationProbeRows, type RouteDiagnosis } from './probe-targets'
import {
  isApplicationRouteGroup,
  lineLabel,
  targetLabel,
} from './route-options'

export function ProbeMode({
  apps,
  disabled,
  onChange,
}: {
  apps: boolean
  disabled: boolean
  onChange: (tab: 'probe' | 'apps') => void
}) {
  return (
    <div className="probe-mode" role="group" aria-label="检测目标">
      <button
        type="button"
        aria-pressed={!apps}
        onClick={() => onChange('probe')}
      >
        <LanguageRounded />
        网站
      </button>
      <button
        type="button"
        aria-pressed={apps}
        disabled={disabled}
        onClick={() => onChange('apps')}
      >
        <AppsRounded />
        应用
      </button>
    </div>
  )
}

const batchSize = 24

export function ApplicationProbe({ mode }: { mode: ReactNode }) {
  const navigate = useNavigate()
  const { state } = useLocation()
  const { runningMode, isLoading } = useSystemState()
  const running = runningMode !== 'NotRunning'
  const {
    appCards,
    adapters,
    installedAppsLoading,
    routesData,
    closedConnections,
    pathAliases,
  } = useRouteDirectory(running)
  const [selected, setSelected] = useState<string | undefined>(
    state?.application,
  )
  const [search, setSearch] = useState('')
  const [closed, setClosed] = useState(Boolean(state?.closed))
  const [limit, setLimit] = useState(batchSize)
  const app = appCards.find((item) => item.key === selected)
  const query = search.trim().toLowerCase()
  const apps = app
    ? []
    : appCards
        .filter(
          (item) =>
            item.selector &&
            (item.name.toLowerCase().includes(query) ||
              item.installed?.bundleId?.toLowerCase().includes(query)),
        )
        .sort(
          (a, b) =>
            Number(b.rawRegionClass === 'ai') -
              Number(a.rawRegionClass === 'ai') ||
            Number(Boolean(b.connections.length)) -
              Number(Boolean(a.connections.length)) ||
            Number(Boolean(b.installed)) - Number(Boolean(a.installed)),
        )
  const active = running && app ? app.connections : []
  const history = app
    ? closedApplicationConnections(app, closedConnections, pathAliases)
    : []
  const connections = closed ? history : active
  const rows = applicationProbeRows(connections).filter(({ connection }) =>
    (connection.metadata.host || connection.metadata.destinationIP || '')
      .toLowerCase()
      .includes(query),
  )
  const items = app ? rows : apps

  function updateSearch(value: string) {
    setSearch(value)
    setLimit(batchSize)
  }

  function selectApp(key?: string) {
    setSelected(key)
    setClosed(false)
    updateSearch('')
  }

  function compare(row: (typeof rows)[number]) {
    if (!app || !row.domain) return
    const groupId = routesData?.custom_smart_groups.find(({ id }) =>
      row.connection.chains.includes(routesData.custom_group_names[id]),
    )?.id
    const diagnosis: RouteDiagnosis = {
      application: { key: app.key, groupId, closed },
      label: app.name + ' · ' + row.domain,
      target: { kind: 'url', value: 'https://' + row.domain + '/' },
      exit: row.exit ?? null,
      active: routesData?.active ?? null,
      overridingWebsite: null,
      row: null,
    }
    void navigate(nodeTestingPath, { state: { diagnosis } })
  }

  return (
    <section
      className="insight-panel insight-config app-probe"
      aria-label="应用检测"
    >
      <header className="insight-toolbar">
        {mode}
        {app ? (
          <Button size="small" onClick={() => selectApp(undefined)}>
            切换应用
          </Button>
        ) : (
          <TextField
            type="search"
            size="small"
            placeholder="搜索应用"
            slotProps={{ htmlInput: { 'aria-label': '搜索应用' } }}
            value={search}
            onChange={(e) => updateSearch(e.target.value)}
          />
        )}
      </header>
      {!app ? (
        <>
          <p className="app-probe-note">
            {selected && !installedAppsLoading
              ? '原应用暂时不可用，请重新选择。'
              : '选择应用查看实时连接，再按域名比较线路。'}
          </p>
          <div className="app-probe-list">
            {apps.slice(0, limit).map((item) => (
              <button
                type="button"
                key={item.key}
                title={item.selector?.value}
                aria-label={'查看 ' + item.name + ' 的连接'}
                onClick={() => selectApp(item.key)}
              >
                <ApplicationIcon
                  iconPng={item.installed?.iconPng}
                  fallbackName={item.name}
                  size={30}
                />
                <span>{item.name}</span>
                <small data-live={running && item.connections.length > 0}>
                  {running && item.connections.length
                    ? item.connections.length + ' 条连接'
                    : isRouteRunning(item)
                      ? '已运行'
                      : '未启动'}
                </small>
              </button>
            ))}
          </div>
          {!apps.length && (
            <p role="status">
              {installedAppsLoading
                ? '正在读取应用…'
                : '未找到应用，试试其他名称或先打开应用。'}
            </p>
          )}
        </>
      ) : (
        <>
          <div className="app-probe-heading">
            <ApplicationIcon
              iconPng={app.installed?.iconPng}
              fallbackName={app.name}
            />
            <div>
              <h2>{app.name}</h2>
              <span>
                {routesData?.active === false
                  ? '当前模式未启用分流'
                  : '应用默认线路 · ' +
                    (app.effectiveTarget
                      ? targetLabel(
                          app.effectiveTarget,
                          adapters,
                          routesData?.custom_smart_groups,
                        )
                      : '跟随订阅')}
              </span>
            </div>
            <div className="app-probe-tabs">
              <strong>
                {closed
                  ? history.length + ' 条已结束连接'
                  : active.length + ' 条实时连接'}
              </strong>
              {(closed || history.length > 0) && (
                <Button
                  size="small"
                  onClick={() => {
                    setClosed(!closed)
                    updateSearch('')
                  }}
                >
                  {closed ? '查看实时连接' : '已结束（' + history.length + '）'}
                </Button>
              )}
            </div>
          </div>
          {!connections.length ? (
            <p role="status" className="app-probe-empty">
              {closed
                ? '暂无已结束的连接。'
                : isLoading
                  ? '正在读取连接…'
                  : !running
                    ? '内核未运行，请先在总览连接。'
                    : '暂无实时连接。请在 ' +
                      app.name +
                      ' 中打开页面或刷新，新的连接会自动显示。'}
            </p>
          ) : (
            <>
              {(connections.length > 5 || search) && (
                <TextField
                  size="small"
                  type="search"
                  fullWidth
                  placeholder="筛选域名或 IP"
                  slotProps={{ htmlInput: { 'aria-label': '筛选域名或 IP' } }}
                  value={search}
                  onChange={(e) => updateSearch(e.target.value)}
                />
              )}
              {!rows.length && <p role="status">没有匹配的连接</p>}
              {rows.slice(0, limit).map((row) => {
                const {
                  key,
                  connection,
                  domain,
                  exit,
                  count,
                  upload,
                  download,
                } = row
                const { metadata } = connection
                const chain = connection.chains
                  .filter((name) => !isApplicationRouteGroup(name))
                  .map((name) => lineLabel(name, adapters))
                  .join(' · ')
                return (
                  <article className="app-probe-connection" key={key}>
                    <div>
                      <strong>
                        {metadata.host ||
                          metadata.destinationIP ||
                          '目标未识别'}
                      </strong>
                      <small>
                        {[
                          metadata.type === 'Tun' ? 'TUN' : metadata.type,
                          metadata.network.toUpperCase(),
                          count + ' 条',
                          connectionRuleLabel(connection) || connection.rule,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </div>
                    <div>
                      <strong data-direct={exit === 'DIRECT'}>
                        {chain || '未知出口'}
                      </strong>
                      <small>
                        {download
                          ? '已收 ' + parseTraffic(download).join(' ')
                          : '尚未收到数据'}{' '}
                        · 已发 {upload ? parseTraffic(upload).join(' ') : '0 B'}
                      </small>
                    </div>
                    {domain ? (
                      <Button
                        size="small"
                        variant="outlined"
                        aria-label={'比较 ' + domain + ' 的线路'}
                        onClick={() => compare(row)}
                      >
                        比较线路
                      </Button>
                    ) : (
                      <small>仅查看</small>
                    )}
                  </article>
                )
              })}
            </>
          )}
        </>
      )}
      {items.length > limit && (
        <Button size="small" onClick={() => setLimit(limit + batchSize)}>
          显示更多（剩余 {items.length - limit}）
        </Button>
      )}
    </section>
  )
}
