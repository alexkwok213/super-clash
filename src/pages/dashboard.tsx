import {
  AddRounded,
  EditOutlined,
  LanguageRounded,
  RefreshRounded,
  RouteOutlined,
  VerifiedOutlined,
} from '@mui/icons-material'
import { Box, Button, Switch } from '@mui/material'
import { useInterval, useLockFn } from 'ahooks'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { BasePage } from '@/components/base'
import { PulseSubNav } from '@/components/layout/sub-nav-tabs'
import { readHeadState } from '@/components/proxy/use-head-state'
import { DEFAULT_TEST_LIST } from '@/components/test/default-tests'
import { TestViewer, type TestViewerRef } from '@/components/test/test-viewer'
import { useProfiles } from '@/hooks/use-profiles'
import { useVerge } from '@/hooks/use-verge'
import {
  useClashConfigData,
  useProxiesData,
} from '@/providers/app-data-context'
import { cmdTestDelay } from '@/services/cmds'
import delayManager from '@/services/delay'
import {
  findCurrentGroupMember,
  isInteractableMember,
  resolveMember,
} from '@/types/proxy-view'
import { classifyDelay, DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'

import { navigationItems } from './_navigation-meta'
import { useServiceTests } from './unlock'

import './dashboard.scss'

type Target = {
  key: string
  name: string
  detail?: string
  timeout?: number
  measure: () => Promise<number>
  edit?: () => void
}

type Reading = { ms: number; at: number }
type Sample = { delay: number; time: string; history: Reading[] }
const lastMeasurements = new Map<string, Sample>()

function Trend({ values }: { values: Reading[] }) {
  const { t } = useTranslation()
  const peak = Math.max(1, ...values.map((value) => value.ms))
  return (
    <span
      className="latency-trend"
      title={t('tests.dashboard.history', { count: values.length })}
    >
      {values.map(({ ms, at }) => (
        <span
          key={at}
          data-failed={!ms}
          title={
            new Date(at).toLocaleTimeString() +
            ' · ' +
            (ms ? `${ms} ms` : t('tests.dashboard.timeout'))
          }
          style={{ height: ms ? `${Math.max(10, (100 * ms) / peak)}%` : '20%' }}
        />
      ))}
    </span>
  )
}

function LatencyPanel({
  kind,
  targets,
  samples,
  run,
  busy,
  children,
}: {
  kind: 'routes' | 'sites'
  targets: Target[]
  samples: Record<string, Sample>
  run: (targets: Target[]) => void
  busy: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const rows = targets.map((target) => {
    const sample = samples[target.key]
    const state = classifyDelay(sample?.delay ?? -1, target.timeout)
    return { target, sample, state }
  })
  const values = rows.flatMap(({ sample, state }) =>
    state === 'measured' ? [sample.delay] : [],
  )
  const tested = rows.filter(
    ({ state }) => state !== 'untested' && state !== 'testing',
  ).length
  const max = Math.max(1, ...values)
  const average = values.length
    ? Math.round(values.reduce((sum, n) => sum + n, 0) / values.length)
    : null
  const routes = kind === 'routes'

  return (
    <section className={`monitor-panel ${kind}`}>
      <div className="monitor-heading">
        <h2>
          {routes ? <RouteOutlined /> : <LanguageRounded />}
          {t(`tests.dashboard.${kind}`)}
        </h2>
        <Button
          size="small"
          disabled={busy || !targets.length}
          onClick={() => run(targets)}
        >
          {t('tests.dashboard.run')}
        </Button>
      </div>
      <div className="monitor-summary" aria-live="polite">
        <div>
          <small>{t('tests.dashboard.mean')}</small>
          <strong>
            {average ?? '—'} <span>ms</span>
          </strong>
        </div>
        <small>
          {tested
            ? t('tests.dashboard.responded', {
                ok: values.length,
                total: tested,
              })
            : t('tests.dashboard.untested')}
        </small>
      </div>
      <div className="monitor-toolbar">{children}</div>
      <div className="latency-rows">
        {!rows.length && (
          <p>
            {t(
              routes
                ? 'tests.dashboard.emptyRoutes'
                : 'tests.dashboard.emptySites',
            )}
          </p>
        )}
        {rows.map(({ target, sample, state }) => (
          <div className="latency-row" key={target.key}>
            <button
              type="button"
              disabled={busy}
              onClick={() => run([target])}
              title={t('tests.dashboard.retest', { name: target.name })}
            >
              <span className="latency-label">
                <b>{target.name}</b>
                {target.detail && <small>{target.detail}</small>}
              </span>
              {sample?.history.length > 1 && <Trend values={sample.history} />}
              <span className="latency-value" data-state={state}>
                {state === 'measured'
                  ? `${sample.delay} ms`
                  : t(`tests.dashboard.${state}`)}
                {sample?.time && <small>{sample.time}</small>}
              </span>
              <span className="latency-track" aria-hidden="true">
                <span
                  style={{
                    width:
                      state === 'measured'
                        ? `${(100 * sample.delay) / max}%`
                        : '0',
                  }}
                />
              </span>
            </button>
            {target.edit && (
              <button
                className="edit-site"
                type="button"
                disabled={busy}
                aria-label={t('tests.dashboard.edit', { name: target.name })}
                onClick={target.edit}
              >
                <EditOutlined fontSize="inherit" />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

export default function DashboardPage() {
  const { t } = useTranslation()
  const { verge, mutateVerge } = useVerge()
  const { current } = useProfiles()
  const { proxyView } = useProxiesData()
  const { clashConfig } = useClashConfigData()
  const headState = useMemo(
    () => readHeadState(current?.uid ?? ''),
    [current?.uid],
  )
  const viewerRef = useRef<TestViewerRef>(null)
  const [scope, setScope] = useState('')
  const [automatic, setAutomatic] = useState(false)
  const [samples, setSamples] = useState(() =>
    Object.fromEntries(lastMeasurements),
  )
  const [busy, setBusy] = useState(false)
  const services = useServiceTests()
  const checked = services.items.filter(
    (item) => !item.pending && item.status !== 'Pending',
  )
  const supported = checked.filter((item) => item.status === 'Yes').length
  const groups = proxyView?.groups.filter((group) => !group.hidden) ?? []
  if (clashConfig?.mode?.toLowerCase() === 'global' && proxyView?.global)
    groups.unshift(proxyView.global)
  const selected = groups.find((group) => group.name === scope)
  const timeout = verge?.default_latency_timeout || DEFAULT_DELAY_TIMEOUT
  const routes: Target[] = (selected ? [selected] : groups).flatMap((group) => {
    if (!proxyView) return []
    const active = findCurrentGroupMember(proxyView, group)
    const members = selected
      ? group.members
          .map((ref) => resolveMember(proxyView, ref))
          .filter(isInteractableMember)
      : active
        ? [active.member]
        : []
    const url =
      headState[group.name]?.testUrl?.trim() ||
      group.testUrl ||
      verge?.default_latency_test?.trim() ||
      'http://cp.cloudflare.com/generate_204'
    return members
      .filter(
        ({ ref }) =>
          !['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS'].includes(ref.name),
      )
      .map((member, index) => ({
        key: JSON.stringify([
          current?.uid,
          group.name,
          member.ref,
          url,
          selected ? index : active?.memberIndex,
        ]),
        name: selected ? member.ref.name : group.name,
        detail: selected ? undefined : member.ref.name,
        timeout,
        measure: async () => {
          delayManager.setUrl(group.name, url)
          return (await delayManager.checkDelay(member, group.name, timeout))
            .delay
        },
      }))
  })
  const sites: Target[] = (verge?.test_list ?? DEFAULT_TEST_LIST).flatMap(
    (item) => {
      const url = item.url
      if (!url) return []
      return [
        {
          key: JSON.stringify([current?.uid, item.uid, url]),
          name: item.name || url,
          measure: () => cmdTestDelay(url),
          edit: () => viewerRef.current?.edit(item),
        },
      ]
    },
  )

  const run = useLockFn(async (targets: Target[]) => {
    if (!targets.length) return
    setBusy(true)
    const queue = [...targets]
    const worker = async () => {
      while (queue.length) {
        const target = queue.shift()!
        const prior = lastMeasurements.get(target.key)?.history ?? []
        setSamples((prev) => ({
          ...prev,
          [target.key]: { delay: -2, time: '', history: prior },
        }))
        const delay = await target.measure().catch(() => 1e6)
        const value =
          classifyDelay(delay, target.timeout) === 'measured' ? delay : 0
        const sample = {
          delay,
          time: new Date().toLocaleTimeString(),
          history: [...prior.slice(-11), { ms: value, at: Date.now() }],
        }
        lastMeasurements.set(target.key, sample)
        setSamples((prev) => ({ ...prev, [target.key]: sample }))
      }
    }
    try {
      await Promise.all(
        Array.from({ length: Math.min(6, targets.length) }, worker),
      )
    } finally {
      setBusy(false)
    }
  })
  const measureAll = () => run([...sites, ...routes])
  useInterval(
    () => {
      if (!document.hidden) void measureAll()
    },
    automatic ? 60000 : undefined,
  )
  const latencyProps = { samples, run, busy }
  return (
    <BasePage
      title={<PulseSubNav />}
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Box
            component="label"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.5,
              fontSize: '0.8rem',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            {t('tests.dashboard.auto')}
            <Switch
              size="small"
              checked={automatic}
              onChange={(_, enabled) => {
                setAutomatic(enabled)
                if (enabled) void measureAll()
              }}
            />
          </Box>
          <Button
            variant="contained"
            size="small"
            startIcon={<RefreshRounded />}
            disabled={
              busy ||
              services.busy ||
              services.loading ||
              !(routes.length || sites.length || services.items.length)
            }
            onClick={() => {
              void measureAll()
              if (services.items.length) void services.checkAll()
            }}
          >
            {t(
              busy || services.busy
                ? 'tests.dashboard.testing'
                : 'tests.dashboard.all',
            )}
          </Button>
        </Box>
      }
    >
      <main className="dashboard">
        <div className="latency-panels">
          <LatencyPanel kind="routes" targets={routes} {...latencyProps}>
            <select
              disabled={busy || !groups.length}
              aria-label={t('tests.dashboard.scope')}
              value={selected?.name ?? ''}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="">{t('tests.dashboard.choose')}</option>
              {groups.map((group) => (
                <option key={group.name} value={group.name}>
                  {group.name}
                </option>
              ))}
            </select>
            <Link to={navigationItems.proxies.path}>
              {t('tests.dashboard.chooseRoute')}
            </Link>
          </LatencyPanel>
          <LatencyPanel kind="sites" targets={sites} {...latencyProps}>
            <Button
              size="small"
              startIcon={<AddRounded />}
              disabled={busy}
              onClick={() => viewerRef.current?.create()}
            >
              {t('tests.dashboard.add')}
            </Button>
          </LatencyPanel>
        </div>
        <section className="monitor-panel services">
          <div className="monitor-heading">
            <h2>
              <VerifiedOutlined />
              {t('tests.dashboard.services')}
            </h2>
            <Button
              size="small"
              disabled={services.busy || !services.items.length}
              onClick={services.checkAll}
            >
              {t('tests.dashboard.check')}
            </Button>
          </div>
          {services.loadFailed ? (
            <p role="alert">
              {t('tests.dashboard.loadFailed')}{' '}
              <Button onClick={services.retry}>
                {t('shared.actions.retry')}
              </Button>
            </p>
          ) : !services.items.length ? (
            <p>
              {t(
                services.loading
                  ? 'shared.statuses.loading'
                  : 'tests.dashboard.emptyServices',
              )}
            </p>
          ) : (
            <>
              <div className="service-progress" aria-live="polite">
                <b>
                  {checked.length
                    ? t('tests.dashboard.serviceCounts', {
                        supported,
                        done: checked.length,
                        total: services.items.length,
                      })
                    : t(
                        services.busy
                          ? 'tests.dashboard.testing'
                          : 'tests.statuses.test.pending',
                      )}
                </b>
                <div aria-hidden="true">
                  {services.items.map((item) => (
                    <span
                      key={item.name}
                      data-status={item.pending ? 'Pending' : item.status}
                    />
                  ))}
                </div>
              </div>
              <div className="service-list">
                {services.items.map((item) => (
                  <button
                    type="button"
                    key={item.name}
                    disabled={services.busy}
                    data-status={item.pending ? 'Pending' : item.status}
                    title={t('tests.dashboard.retest', { name: item.name })}
                    onClick={() => void services.checkOne(item.name)}
                  >
                    <b>{item.name}</b>
                    <span>
                      {item.pending
                        ? t('tests.dashboard.testing')
                        : [item.label, item.region].filter(Boolean).join(' · ')}
                    </span>
                    {!item.pending && item.check_time && (
                      <small>{item.check_time}</small>
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
        <TestViewer ref={viewerRef} onChange={() => void mutateVerge()} />
      </main>
    </BasePage>
  )
}
