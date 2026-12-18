import {
  DeleteForeverRounded,
  TableChartRounded,
  TableRowsRounded,
  ViewColumnRounded,
} from '@mui/icons-material'
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Fab,
  IconButton,
  MenuItem,
  Tooltip,
  Zoom,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { closeAllConnections } from 'tauri-plugin-mihomo-api'

import {
  BaseEmpty,
  BasePage,
  BaseSearchBox,
  BaseStyledSelect,
  type SearchState,
  VirtualList,
} from '@/components/base'
import {
  ConnectionDetail,
  ConnectionDetailRef,
} from '@/components/connection/connection-detail'
import { ConnectionRowItem } from '@/components/connection/connection-row-item'
import {
  getConnectionStartTime,
  useConnectionRowViews,
} from '@/components/connection/connection-row-view'
import { ConnectionTable } from '@/components/connection/connection-table'
import { PulseSubNav } from '@/components/layout/sub-nav-tabs'
import { connectionRuleLabel } from '@/components/network/network-route-rows'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useConnectionSetting } from '@/hooks/use-connection-setting'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVisibility } from '@/hooks/use-visibility'
import { mutate } from '@/services/mutate'
import parseTraffic from '@/utils/parse-traffic'

type OrderFunc = (list: IConnectionsItem[]) => IConnectionsItem[]

const ORDER_OPTIONS = [
  {
    id: 'default',
    labelKey: 'connections.components.order.default',
    fn: (list: IConnectionsItem[]) =>
      list.sort(
        (a, b) => getConnectionStartTime(b) - getConnectionStartTime(a),
      ),
  },
  {
    id: 'uploadSpeed',
    labelKey: 'connections.components.order.uploadSpeed',
    fn: (list: IConnectionsItem[]) =>
      list.sort((a, b) => (b.curUpload ?? 0) - (a.curUpload ?? 0)),
  },
  {
    id: 'downloadSpeed',
    labelKey: 'connections.components.order.downloadSpeed',
    fn: (list: IConnectionsItem[]) =>
      list.sort((a, b) => (b.curDownload ?? 0) - (a.curDownload ?? 0)),
  },
] as const

type OrderKey = (typeof ORDER_OPTIONS)[number]['id']

const orderFunctionMap = ORDER_OPTIONS.reduce<Record<OrderKey, OrderFunc>>(
  (acc, option) => {
    acc[option.id] = option.fn
    return acc
  },
  {} as Record<OrderKey, OrderFunc>,
)

const EMPTY_CONNECTIONS: IConnectionsItem[] = []
const ConnectionsPage = () => {
  const { t } = useTranslation()
  const pageVisible = useVisibility()
  const [match, setMatch] = useState<(input: string) => boolean>(
    () => () => true,
  )
  const [hasSearch, setHasSearch] = useState(false)
  const [curOrderOpt, setCurOrderOpt] = useState<OrderKey>('default')
  const [connectionsType, setConnectionsType] = useState<'active' | 'closed'>(
    'active',
  )

  const {
    response: { data: connections },
    clearClosedConnections,
  } = useConnectionData({ enabled: pageVisible })
  const {
    response: { data: traffic },
  } = useTrafficData({ enabled: pageVisible })

  const [setting, setSetting] = useConnectionSetting()

  const isTableLayout = setting.layout === 'table'

  const [confirmClose, setConfirmClose] = useState(false)
  const [closing, setClosing] = useState(false)
  const [isColumnManagerOpen, setIsColumnManagerOpen] = useState(false)

  const selectedConnections =
    connectionsType === 'active'
      ? (connections?.activeConnections ?? EMPTY_CONNECTIONS)
      : (connections?.closedConnections ?? EMPTY_CONNECTIONS)

  const filterConn = useMemo(() => {
    const orderFunc = orderFunctionMap[curOrderOpt]

    if (isTableLayout && !hasSearch) return selectedConnections
    if (!hasSearch) return orderFunc([...selectedConnections])

    const matchConns = selectedConnections.filter((conn) => {
      const { host, destinationIP, process, processPath } = conn.metadata
      return (
        match(host || '') ||
        match(destinationIP || '') ||
        match(process || processPath || '') ||
        match(conn.rule ?? '') ||
        match(conn.rulePayload ?? '') ||
        match(connectionRuleLabel(conn) ?? '') ||
        conn.chains.some(
          (name) => match(name) || (name === 'DIRECT' && match('直连')),
        )
      )
    })

    return orderFunc ? orderFunc(matchConns) : matchConns
  }, [selectedConnections, isTableLayout, hasSearch, match, curOrderOpt])

  const displayRows = useConnectionRowViews(
    isTableLayout ? EMPTY_CONNECTIONS : filterConn,
  )

  const detailRef = useRef<ConnectionDetailRef>(null!)

  const selectConnectionsType = useCallback(
    (type: 'active' | 'closed') => {
      if (type === connectionsType) return
      detailRef.current?.close()
      setIsColumnManagerOpen(false)
      setConnectionsType(type)
    },
    [connectionsType],
  )

  const showDetailById = useCallback(
    (id: string) => {
      const connection = filterConn.find((item) => item.id === id)
      if (connection) {
        detailRef.current?.open(connection, connectionsType === 'closed')
      }
    },
    [connectionsType, filterConn],
  )

  const onCloseAll = useLockFn(async () => {
    setClosing(true)
    try {
      await mutate(() => closeAllConnections(), { id: 'close-all-connections' })
      setConfirmClose(false)
    } finally {
      setClosing(false)
    }
  })

  const handleSearch = useCallback(
    (match: (content: string) => boolean, state: SearchState) => {
      setMatch(() => match)
      setHasSearch(state.text.length > 0)
    },
    [],
  )
  const hasTableData = filterConn.length > 0

  return (
    <BasePage
      full
      title={<PulseSubNav />}
      contentStyle={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderRadius: '8px',
        minHeight: 0,
      }}
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <Box
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 1.5,
              px: 1.5,
              py: 0.45,
              borderRadius: '999px',
              background: 'var(--surface-panel)',
              border: '1px solid var(--hairline)',
              fontSize: '0.78rem',
              fontVariantNumeric: 'tabular-nums',
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap',
              '@media (max-width: 640px)': {
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: 0,
                padding: '2px 6px',
                borderRadius: '10px',
                fontSize: '0.7rem',
                lineHeight: 1.35,
              },
            }}
          >
            <span>↓ {parseTraffic(traffic?.downTotal || 0).join(' ')}</span>
            <span>↑ {parseTraffic(traffic?.upTotal || 0).join(' ')}</span>
          </Box>
          <IconButton
            color="inherit"
            size="small"
            onClick={() =>
              setSetting((o) =>
                o?.layout !== 'table'
                  ? { ...o, layout: 'table' }
                  : { ...o, layout: 'list' },
              )
            }
          >
            {isTableLayout ? (
              <TableRowsRounded titleAccess={t('shared.actions.listView')} />
            ) : (
              <TableChartRounded titleAccess={t('shared.actions.tableView')} />
            )}
          </IconButton>
          <Button
            size="small"
            variant="outlined"
            color="inherit"
            disabled={
              connectionsType !== 'active' || !selectedConnections.length
            }
            onClick={() => setConfirmClose(true)}
            sx={{
              borderRadius: '999px',
              borderColor: 'var(--hairline-strong)',
              px: 1.5,
            }}
          >
            <span style={{ whiteSpace: 'nowrap' }}>
              {t('shared.actions.closeAll')}
            </span>
          </Button>
        </Box>
      }
    >
      <Box
        sx={{
          pt: 1.25,
          mb: 0.5,
          mx: '14px',
          minHeight: '36px',
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          userSelect: 'text',
          position: 'sticky',
          top: 0,
          zIndex: 2,
        }}
      >
        <Box
          role="tablist"
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            p: '2px',
            mr: 0.5,
            borderRadius: '8px',
            bgcolor: 'var(--surface-subtle)',
            border: '1px solid var(--hairline)',
            flexShrink: 0,
          }}
        >
          {(
            [
              {
                key: 'active',
                label: t('connections.components.actions.active'),
                count: connections?.activeConnections.length ?? 0,
              },
              {
                key: 'closed',
                label: t('connections.components.actions.closed'),
                count: connections?.closedConnections.length ?? 0,
              },
            ] as const
          ).map((tab) => {
            const active = connectionsType === tab.key
            return (
              <Button
                key={tab.key}
                role="tab"
                aria-selected={active}
                size="small"
                onClick={() => selectConnectionsType(tab.key)}
                sx={(theme) => ({
                  minWidth: 0,
                  height: 26,
                  px: 1.4,
                  py: 0,
                  borderRadius: '6px',
                  fontSize: '0.78rem',
                  fontVariantNumeric: 'tabular-nums',
                  fontWeight: active ? 600 : 500,
                  color: active
                    ? 'var(--text-primary)'
                    : 'var(--text-secondary)',
                  bgcolor: active ? 'var(--surface-elevated)' : 'transparent',
                  boxShadow: active
                    ? theme.palette.mode === 'light'
                      ? '0 1px 2px rgba(0, 0, 0, 0.08)'
                      : '0 1px 3px rgba(0, 0, 0, 0.45)'
                    : 'none',
                  '&:hover': {
                    bgcolor: active ? 'var(--surface-elevated)' : 'transparent',
                    color: 'var(--text-primary)',
                  },
                })}
              >
                {tab.label} {tab.count}
              </Button>
            )
          })}
        </Box>
        {!isTableLayout && (
          <BaseStyledSelect
            value={curOrderOpt}
            onChange={(e) => setCurOrderOpt(e.target.value as OrderKey)}
          >
            {ORDER_OPTIONS.map((option) => (
              <MenuItem key={option.id} value={option.id}>
                <span style={{ fontSize: 14 }}>{t(option.labelKey)}</span>
              </MenuItem>
            ))}
          </BaseStyledSelect>
        )}
        <Box
          sx={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            '& > *': {
              flex: 1,
            },
          }}
        >
          <BaseSearchBox
            placeholder="查找域名、应用、线路或规则"
            onSearch={handleSearch}
          />
        </Box>
        {isTableLayout && hasTableData && (
          <Tooltip title={t('connections.components.columnManager.title')}>
            <IconButton
              size="small"
              aria-label={t('connections.components.columnManager.title')}
              onClick={() => setIsColumnManagerOpen(true)}
              sx={{ flex: '0 0 auto' }}
            >
              <ViewColumnRounded fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Box>

      {!hasTableData ? (
        <BaseEmpty
          text={
            hasSearch
              ? '没有匹配的连接，试试其他域名或应用'
              : connectionsType === 'closed'
                ? '暂无已关闭的连接'
                : '暂无活跃连接，打开网站后再来查看'
          }
        />
      ) : isTableLayout ? (
        <ConnectionTable
          connections={filterConn}
          onShowDetail={showDetailById}
          columnManagerOpen={isColumnManagerOpen}
          onCloseColumnManager={() => setIsColumnManagerOpen(false)}
        />
      ) : (
        <VirtualList
          key={connectionsType}
          count={displayRows.length}
          estimateSize={56}
          renderItem={(i) => (
            <ConnectionRowItem
              row={displayRows[i]}
              closed={connectionsType === 'closed'}
              onShowDetail={showDetailById}
            />
          )}
          style={{
            flex: 1,
            borderRadius: '8px',
            WebkitOverflowScrolling: 'touch',
            overscrollBehavior: 'contain',
          }}
        />
      )}
      <ConnectionDetail ref={detailRef} />
      <Dialog
        open={confirmClose}
        onClose={() => !closing && setConfirmClose(false)}
        maxWidth="xs"
      >
        <DialogTitle>断开全部活跃连接？</DialogTitle>
        <DialogContent>
          <DialogContentText>
            这会中断所有应用当前的网络请求
            {hasSearch ? '，包括筛选范围之外的连接' : ''}
            。下载和通话可能中断，应用可以重新连接。
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            autoFocus
            disabled={closing}
            onClick={() => setConfirmClose(false)}
          >
            取消
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={closing}
            onClick={() => void onCloseAll().catch(() => {})}
          >
            {closing ? '正在断开…' : '全部断开'}
          </Button>
        </DialogActions>
      </Dialog>
      <Zoom
        in={connectionsType === 'closed' && filterConn.length > 0}
        unmountOnExit
      >
        <Fab
          size="medium"
          variant="extended"
          sx={{
            position: 'absolute',
            right: 16,
            bottom: isTableLayout ? 70 : 16,
          }}
          color="primary"
          onClick={() => clearClosedConnections()}
        >
          <DeleteForeverRounded sx={{ mr: 1 }} fontSize="small" />
          {t('shared.actions.clear')}
        </Fab>
      </Zoom>
    </BasePage>
  )
}

export default ConnectionsPage
