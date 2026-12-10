import { pointerIntersection } from '@dnd-kit/collision'
import { PointerActivationConstraints } from '@dnd-kit/dom'
import {
  type DragEndEvent,
  type DragStartEvent,
  DragDropProvider,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
} from '@dnd-kit/react'
import CheckRounded from '@mui/icons-material/CheckRounded'
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded'
import LanguageRounded from '@mui/icons-material/LanguageRounded'
import SearchRounded from '@mui/icons-material/SearchRounded'
import { Popover, type PopoverActions } from '@mui/material'
import {
  type MouseEvent,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import type {
  NetworkTarget,
  RoutingDefaults,
  SmartRoute,
} from '@/services/bindings'

import { ApplicationIcon } from './application-icon'
import { CustomGroupChoices } from './custom-group-choices'
import { isRouteRunning } from './network-route-rows'
import { LineLatency } from './route-line'
import {
  type ApplicationPolicy,
  compactCustomGroupLabel,
  compactProxyLabel,
  compactSmartLabel,
  defaultSmartRouteFor,
  matchingCandidates,
  resolveProbeSwitchRegion,
  type RouteMeasurements,
  type RouteOptions,
  smartRegionLabel,
  smartRegionOptions,
} from './route-options'
import {
  canRestoreRowPreset,
  defaultSmartTargetForRow,
  isRowConfigurable,
  regionClassBadgeLabel,
  resolveConnectedAnchor as pickConnectedAnchor,
  summarizeRowPolicy,
  updateAnchorElementMap,
} from './route-policy-actions'
import type { EnrichedRouteRow } from './routing-view-model'

import './route-policy-strip.scss'

const QUICK_SMART_REGIONS = ['us', 'noHk', 'any', 'jp', 'sg'] as const
const QUICK_SMART_REGION_SET = new Set<string>(QUICK_SMART_REGIONS)

const BASE_PROBE_CHIPS: readonly {
  value: SmartRoute['probe']
  label: string
}[] = [
  { value: 'web', label: '日常' },
  { value: 'chatgpt', label: 'ChatGPT' },
  { value: 'claude', label: 'Claude' },
  { value: 'gemini', label: 'Gemini' },
]

const KANBAN_COLUMNS: readonly {
  policy: ApplicationPolicy
  title: string
  hint: string
}[] = [
  { policy: 'direct', title: '直连', hint: '不经代理节点' },
  { policy: 'subscription', title: '跟随订阅', hint: '使用订阅主出口' },
  { policy: 'smart', title: '智能选线', hint: '按地区与用途自动优选' },
  { policy: 'custom', title: '自选线路', hint: '固定节点、组或备用链路' },
]

const KANBAN_POLICY_SET = new Set<string>(
  KANBAN_COLUMNS.map((column) => column.policy),
)

const kanbanPointerSensor = PointerSensor.configure({
  activationConstraints: (event) =>
    event.pointerType === 'touch'
      ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
      : [new PointerActivationConstraints.Distance({ value: 6 })],
  preventActivation: (event) =>
    event.target instanceof Element &&
    event.target.closest(
      'button, a, input, textarea, select, [data-no-drag="true"]',
    ) !== null,
})

const KANBAN_SENSORS = [kanbanPointerSensor, KeyboardSensor]

export interface RouteKanbanBoardProps {
  rows: EnrichedRouteRow[]
  isApp: boolean
  defaults: RoutingDefaults
  options: RouteOptions
  measurements: RouteMeasurements
  processIcons?: Record<string, string | null>
  disabled?: boolean
  onSelectTarget: (row: EnrichedRouteRow, target: NetworkTarget | null) => void
  onRestorePreset?: (row: EnrichedRouteRow) => void
  onOpenAdvanced?: (row: EnrichedRouteRow) => void
  onOpenWorkbench: () => void
  onSelectRow?: (row: EnrichedRouteRow) => void
}

type BoardPopover = {
  kind: 'smart' | 'custom' | 'quick'
  rowKey: string
  anchorEl: HTMLElement
  anchorKind: 'chip' | 'card'
}

function getCardChipLabel(
  row: EnrichedRouteRow,
  isApp: boolean,
  defaults: RoutingDefaults,
  options: RouteOptions,
): string {
  switch (row.effectivePolicy) {
    case 'direct':
      return '直连'
    case 'subscription':
      return '跟随订阅'
    case 'smart': {
      if (row.effectiveTarget?.kind === 'customGroup') {
        const id = row.effectiveTarget.value
        return compactCustomGroupLabel(
          options.customGroups?.find((group) => group.id === id)?.name ??
            '我的组合',
        )
      }
      const route =
        row.effectiveTarget?.kind === 'smart'
          ? row.effectiveTarget.value
          : defaultSmartRouteFor({
              name: row.name,
              path: row.selector?.value,
              isWebsite: !isApp,
              isAi: row.regionClass === 'ai',
              probeHint: row.probeHint,
              defaults,
              candidates: options.smartCandidates,
            })
      return compactSmartLabel(route)
    }
    case 'custom': {
      if (row.effectiveTarget?.kind === 'proxy') {
        return compactProxyLabel(row.effectiveTarget.value, 11)
      }
      return compactProxyLabel(
        summarizeRowPolicy(row, options.adapters, options.customGroups),
        11,
      )
    }
  }
}

interface KanbanCardContentProps {
  row: EnrichedRouteRow
  isApp: boolean
  defaults: RoutingDefaults
  options: RouteOptions
  iconPng?: string | null
  disabled: boolean
  isOverlay?: boolean
  registerChipElement?: (
    rowKey: string,
    el: HTMLElement | null,
    prevEl?: HTMLElement | null,
  ) => void
  onChipClick?: (
    row: EnrichedRouteRow,
    event: MouseEvent<HTMLButtonElement>,
  ) => void
  onSelectRow?: (row: EnrichedRouteRow) => void
}

function KanbanCardContent({
  row,
  isApp,
  defaults,
  options,
  iconPng,
  disabled,
  isOverlay = false,
  registerChipElement,
  onChipClick,
  onSelectRow,
}: KanbanCardContentProps) {
  const running = isRouteRunning(row)
  const regionBadge = regionClassBadgeLabel(row.regionClass)
  const chipLabel = getCardChipLabel(row, isApp, defaults, options)
  const configurable = isRowConfigurable(row)
  const policyTitle = summarizeRowPolicy(
    row,
    options.adapters,
    options.customGroups,
  )
  const chipElRef = useRef<HTMLButtonElement | null>(null)

  const setChipRef = useCallback(
    (element: HTMLButtonElement | null) => {
      if (!registerChipElement) return
      if (element) {
        chipElRef.current = element
        registerChipElement(row.key, element)
      } else if (chipElRef.current) {
        registerChipElement(row.key, null, chipElRef.current)
        chipElRef.current = null
      }
    },
    [registerChipElement, row.key],
  )

  return (
    <>
      <div className="network-route-kanban-card__top">
        <div className="network-route-kanban-card__identity">
          {isApp ? (
            <ApplicationIcon
              size={24}
              iconPng={iconPng}
              fallbackName={row.name}
            />
          ) : (
            <span className="network-route-kanban-card__site-icon">
              <LanguageRounded fontSize="inherit" />
            </span>
          )}
          <div className="network-route-kanban-card__titles">
            <strong title={row.name}>{row.name}</strong>
            {row.connections.length > 0 && (
              <small>{row.connections.length} 条连接</small>
            )}
          </div>
        </div>
        <div className="network-route-kanban-card__badges">
          {regionBadge && (
            <span
              className="network-route-region-tag"
              data-region={row.regionClass}
            >
              {regionBadge}
            </span>
          )}
          <span
            className="network-route-kanban-card__dot"
            data-running={running ? 'true' : undefined}
            title={
              running
                ? isApp
                  ? '运行中'
                  : '有活动连接'
                : isApp
                  ? '未运行'
                  : '无活动连接'
            }
            aria-hidden="true"
          />
          {!isOverlay && onSelectRow && (
            <button
              type="button"
              className="network-route-kanban-card__detail-btn"
              aria-label={`查看 ${row.name} 详情`}
              onClick={() => onSelectRow(row)}
            >
              <ChevronRightRounded fontSize="small" />
            </button>
          )}
        </div>
      </div>

      <div className="network-route-kanban-card__footer">
        <button
          ref={isOverlay ? undefined : setChipRef}
          type="button"
          className="network-route-kanban-chip"
          data-policy={row.effectivePolicy}
          data-preset={row.isPreset ? 'true' : undefined}
          disabled={disabled || !configurable || isOverlay}
          title={
            configurable
              ? `${policyTitle}${row.isPreset ? '（内置预设）' : ''} · 点击调整`
              : '无法读取路径'
          }
          onClick={onChipClick ? (event) => onChipClick(row, event) : undefined}
        >
          <span className="network-route-kanban-chip__text">{chipLabel}</span>
          {row.effectivePolicy === 'custom' && row.fallbackCount > 0 && (
            <span className="network-route-kanban-chip__badge">
              +{row.fallbackCount}
            </span>
          )}
          {configurable &&
            (row.effectivePolicy === 'smart' ||
              row.effectivePolicy === 'custom') && (
              <ExpandMoreRounded className="network-route-kanban-chip__caret" />
            )}
        </button>
        {row.isPreset && (
          <span className="network-route-kanban-card__preset-tag">预设</span>
        )}
      </div>
    </>
  )
}

interface KanbanCardProps {
  row: EnrichedRouteRow
  isApp: boolean
  defaults: RoutingDefaults
  options: RouteOptions
  iconPng?: string | null
  disabled: boolean
  registerCardElement: (
    rowKey: string,
    el: HTMLElement | null,
    prevEl?: HTMLElement | null,
  ) => void
  registerChipElement: (
    rowKey: string,
    el: HTMLElement | null,
    prevEl?: HTMLElement | null,
  ) => void
  onChipClick: (
    row: EnrichedRouteRow,
    event: MouseEvent<HTMLButtonElement>,
  ) => void
  onSelectRow?: (row: EnrichedRouteRow) => void
}

function KanbanCard({
  row,
  isApp,
  defaults,
  options,
  iconPng,
  disabled,
  registerCardElement,
  registerChipElement,
  onChipClick,
  onSelectRow,
}: KanbanCardProps) {
  const configurable = isRowConfigurable(row)
  const { ref: draggableRef, isDragging } = useDraggable({
    id: row.key,
    data: { row },
    disabled: disabled || !configurable,
  })
  const cardElRef = useRef<HTMLElement | null>(null)

  const setRef = useCallback(
    (element: Element | null) => {
      draggableRef(element)
      if (element instanceof HTMLElement) {
        cardElRef.current = element
        registerCardElement(row.key, element)
      } else if (cardElRef.current) {
        registerCardElement(row.key, null, cardElRef.current)
        cardElRef.current = null
      }
    },
    [draggableRef, registerCardElement, row.key],
  )

  return (
    <div
      ref={setRef}
      className="network-route-kanban-card"
      data-dragging={isDragging ? 'true' : undefined}
      data-running={isRouteRunning(row) ? 'true' : undefined}
      data-disabled={disabled || !configurable ? 'true' : undefined}
    >
      <KanbanCardContent
        row={row}
        isApp={isApp}
        defaults={defaults}
        options={options}
        iconPng={iconPng}
        disabled={disabled}
        registerChipElement={registerChipElement}
        onChipClick={onChipClick}
        onSelectRow={onSelectRow}
      />
    </div>
  )
}

interface KanbanColumnProps {
  policy: ApplicationPolicy
  title: string
  hint: string
  rows: EnrichedRouteRow[]
  isApp: boolean
  defaults: RoutingDefaults
  options: RouteOptions
  processIcons?: Record<string, string | null>
  disabled: boolean
  registerCardElement: (
    rowKey: string,
    el: HTMLElement | null,
    prevEl?: HTMLElement | null,
  ) => void
  registerChipElement: (
    rowKey: string,
    el: HTMLElement | null,
    prevEl?: HTMLElement | null,
  ) => void
  onChipClick: (
    row: EnrichedRouteRow,
    event: MouseEvent<HTMLButtonElement>,
  ) => void
  onSelectRow?: (row: EnrichedRouteRow) => void
}

function KanbanColumn({
  policy,
  title,
  hint,
  rows,
  isApp,
  defaults,
  options,
  processIcons,
  disabled,
  registerCardElement,
  registerChipElement,
  onChipClick,
  onSelectRow,
}: KanbanColumnProps) {
  const { ref: droppableRef, isDropTarget } = useDroppable({
    id: policy,
    collisionDetector: pointerIntersection,
  })
  const runningCount = useMemo(
    () => rows.filter((row) => isRouteRunning(row)).length,
    [rows],
  )

  return (
    <section
      ref={droppableRef}
      className="network-route-kanban-col"
      data-policy={policy}
      data-drop-target={isDropTarget ? 'true' : undefined}
      aria-label={`${title} 策略列`}
    >
      <header className="network-route-kanban-col__header">
        <div className="network-route-kanban-col__title">
          <span
            className="network-route-kanban-col__dot"
            data-policy={policy}
            aria-hidden="true"
          />
          <strong>{title}</strong>
          <span className="network-route-count">{rows.length}</span>
        </div>
        {runningCount > 0 ? (
          <span className="network-route-kanban-col__running">
            {runningCount} {isApp ? '运行中' : '活跃'}
          </span>
        ) : (
          <span className="network-route-kanban-col__hint">{hint}</span>
        )}
      </header>

      <div className="network-route-kanban-col__list">
        {rows.length > 0 ? (
          rows.map((row) => {
            const path =
              row.selector?.kind === 'application'
                ? row.selector.value
                : undefined
            const iconPng =
              row.installed?.iconPng ?? (path ? processIcons?.[path] : null)
            return (
              <KanbanCard
                key={row.key}
                row={row}
                isApp={isApp}
                defaults={defaults}
                options={options}
                iconPng={iconPng}
                disabled={disabled}
                registerCardElement={registerCardElement}
                registerChipElement={registerChipElement}
                onChipClick={onChipClick}
                onSelectRow={onSelectRow}
              />
            )
          })
        ) : (
          <div className="network-route-kanban-col__empty">
            拖拽卡片到此设为{title}
          </div>
        )}
      </div>
    </section>
  )
}

export function RouteKanbanBoard({
  rows,
  isApp,
  defaults,
  options,
  measurements,
  processIcons,
  disabled = false,
  onSelectTarget,
  onRestorePreset,
  onOpenAdvanced,
  onOpenWorkbench,
  onSelectRow,
}: RouteKanbanBoardProps) {
  const [popover, setPopover] = useState<BoardPopover | null>(null)
  const [search, setSearch] = useState('')
  const [activeDragKey, setActiveDragKey] = useState<string | null>(null)
  const cardElementsRef = useRef(new Map<string, HTMLElement>())
  const chipElementsRef = useRef(new Map<string, HTMLElement>())
  const popoverActionRef = useRef<PopoverActions | null>(null)
  const lastPopoverPolicyRef = useRef<{
    rowKey: string
    policy: ApplicationPolicy
  } | null>(null)

  const registerCardElement = useCallback(
    (rowKey: string, el: HTMLElement | null, prevEl?: HTMLElement | null) => {
      updateAnchorElementMap(cardElementsRef.current, rowKey, el, prevEl)
    },
    [],
  )

  const registerChipElement = useCallback(
    (rowKey: string, el: HTMLElement | null, prevEl?: HTMLElement | null) => {
      updateAnchorElementMap(chipElementsRef.current, rowKey, el, prevEl)
    },
    [],
  )

  const resolveConnectedAnchor = useCallback(
    (
      rowKey: string,
      preferred: 'chip' | 'card',
      fallback?: HTMLElement | null,
    ): HTMLElement | null =>
      pickConnectedAnchor(
        chipElementsRef.current.get(rowKey),
        cardElementsRef.current.get(rowKey),
        preferred,
        fallback,
      ),
    [],
  )

  const rowByKey = useMemo(
    () => new Map(rows.map((row) => [row.key, row])),
    [rows],
  )

  const columns = useMemo(() => {
    const grouped: Record<ApplicationPolicy, EnrichedRouteRow[]> = {
      direct: [],
      subscription: [],
      smart: [],
      custom: [],
    }
    for (const row of rows) {
      grouped[row.effectivePolicy].push(row)
    }
    return grouped
  }, [rows])

  const handleChipClick = useCallback(
    (row: EnrichedRouteRow, event: MouseEvent<HTMLButtonElement>) => {
      if (disabled || !isRowConfigurable(row)) return
      const anchorEl = event.currentTarget
      if (row.effectivePolicy === 'smart') {
        setPopover((current) =>
          current?.rowKey === row.key && current.kind === 'smart'
            ? null
            : {
                kind: 'smart',
                rowKey: row.key,
                anchorEl,
                anchorKind: 'chip',
              },
        )
        return
      }
      if (row.effectivePolicy === 'custom') {
        setSearch('')
        setPopover((current) =>
          current?.rowKey === row.key && current.kind === 'custom'
            ? null
            : {
                kind: 'custom',
                rowKey: row.key,
                anchorEl,
                anchorKind: 'chip',
              },
        )
        return
      }
      setPopover((current) =>
        current?.rowKey === row.key && current.kind === 'quick'
          ? null
          : {
              kind: 'quick',
              rowKey: row.key,
              anchorEl,
              anchorKind: 'chip',
            },
      )
    },
    [disabled],
  )

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const sourceId = event.operation.source?.id
    setPopover(null)
    setActiveDragKey(sourceId != null ? String(sourceId) : null)
  }, [])

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveDragKey(null)
      const { operation, canceled } = event
      if (canceled || !operation.source || !operation.target) return

      const sourceId = String(operation.source.id)
      const targetId = String(operation.target.id)
      if (!KANBAN_POLICY_SET.has(targetId)) return

      const sourceRow = rowByKey.get(sourceId)
      if (!sourceRow || !isRowConfigurable(sourceRow)) return

      const targetPolicy = targetId as ApplicationPolicy
      if (sourceRow.effectivePolicy === targetPolicy) return

      if (targetPolicy === 'direct') {
        onSelectTarget(sourceRow, { kind: 'direct' })
        return
      }
      if (targetPolicy === 'subscription') {
        onSelectTarget(sourceRow, { kind: 'subscription' })
        return
      }
      if (targetPolicy === 'smart') {
        onSelectTarget(
          sourceRow,
          defaultSmartTargetForRow(sourceRow, {
            isApp,
            defaults,
            candidates: options.smartCandidates,
          }),
        )
        return
      }

      const anchorEl =
        resolveConnectedAnchor(sourceRow.key, 'card') ??
        (operation.source.element instanceof HTMLElement &&
        operation.source.element.isConnected
          ? operation.source.element
          : null)
      if (anchorEl) {
        setSearch('')
        setPopover({
          kind: 'custom',
          rowKey: sourceRow.key,
          anchorEl,
          anchorKind: 'card',
        })
      } else if (isApp && onOpenAdvanced) {
        onOpenAdvanced(sourceRow)
      }
    },
    [
      defaults,
      isApp,
      onOpenAdvanced,
      onSelectTarget,
      options.smartCandidates,
      resolveConnectedAnchor,
      rowByKey,
    ],
  )

  const draggedRow = activeDragKey ? rowByKey.get(activeDragKey) : undefined
  const draggedIconPng = draggedRow
    ? (draggedRow.installed?.iconPng ??
      (draggedRow.selector?.kind === 'application'
        ? processIcons?.[draggedRow.selector.value]
        : null))
    : null

  const popoverRow = popover ? rowByKey.get(popover.rowKey) : undefined

  const getPopoverAnchor = useCallback((): HTMLElement | null => {
    if (!popover) return null
    return resolveConnectedAnchor(
      popover.rowKey,
      popover.anchorKind,
      popover.anchorEl,
    )
  }, [popover, resolveConnectedAnchor])

  // Re-position Popover after commit whenever a policy change moves the card across columns.
  useLayoutEffect(() => {
    if (!popover || !popoverRow) {
      lastPopoverPolicyRef.current = null
      return
    }
    const prev = lastPopoverPolicyRef.current
    const movedColumns =
      prev !== null &&
      prev.rowKey === popover.rowKey &&
      prev.policy !== popoverRow.effectivePolicy
    lastPopoverPolicyRef.current = {
      rowKey: popover.rowKey,
      policy: popoverRow.effectivePolicy,
    }
    if (movedColumns) {
      const liveAnchor = resolveConnectedAnchor(
        popover.rowKey,
        popover.anchorKind,
        popover.anchorEl,
      )
      liveAnchor?.scrollIntoView?.({ block: 'nearest' })
    }
    popoverActionRef.current?.updatePosition()
  }, [columns, popover, popoverRow, resolveConnectedAnchor])
  const activeSmart = popoverRow
    ? popoverRow.effectiveTarget?.kind === 'smart'
      ? popoverRow.effectiveTarget.value
      : defaultSmartRouteFor({
          name: popoverRow.name,
          path: popoverRow.selector?.value,
          isWebsite: !isApp,
          isAi: popoverRow.regionClass === 'ai',
          probeHint: popoverRow.probeHint,
          defaults,
          candidates: options.smartCandidates,
        })
    : null
  const activeSmartMatches = activeSmart
    ? matchingCandidates(options.smartCandidates, activeSmart)
    : []
  const regionOptions = activeSmart
    ? smartRegionOptions(options.smartCandidates, activeSmart)
    : []
  const regionCountMap = new Map(
    regionOptions.map(({ region, count }) => [region, count]),
  )
  const extraRegions = activeSmart
    ? regionOptions.filter(
        ({ region, count }) =>
          !QUICK_SMART_REGION_SET.has(region) &&
          (count > 0 || region === activeSmart.region),
      )
    : []

  const probeChips = !isApp
    ? [
        BASE_PROBE_CHIPS[0],
        { value: 'website' as const, label: '本站' },
        ...BASE_PROBE_CHIPS.slice(1),
      ]
    : BASE_PROBE_CHIPS

  const normalizedSearch = search.trim().toLowerCase()
  const groupProxies: string[] = []
  const nodeProxies: string[] = []
  if (popover?.kind === 'custom') {
    for (const proxyName of options.proxies) {
      const member = measurements.members.get(proxyName)
      const nowName = member?.kind === 'group' ? member.group.now : undefined
      if (
        normalizedSearch &&
        !proxyName.toLowerCase().includes(normalizedSearch) &&
        !(nowName && nowName.toLowerCase().includes(normalizedSearch))
      ) {
        continue
      }
      if (member?.kind === 'group') groupProxies.push(proxyName)
      else nodeProxies.push(proxyName)
    }
  }
  const selectedProxy =
    popoverRow?.effectiveTarget?.kind === 'proxy'
      ? popoverRow.effectiveTarget.value
      : undefined

  const selectSmartRoute = (row: EnrichedRouteRow, next: SmartRoute) => {
    setPopover(null)
    onSelectTarget(row, {
      kind: 'smart',
      value: { ...next, allowFallback: false },
    })
  }

  const selectSmartProbe = (
    row: EnrichedRouteRow,
    currentSmart: SmartRoute,
    nextProbe: SmartRoute['probe'],
  ) => {
    const nextRegion = resolveProbeSwitchRegion(
      options.smartCandidates,
      currentSmart.region,
      nextProbe,
      defaults,
    )
    selectSmartRoute(row, { probe: nextProbe, region: nextRegion })
  }

  const renderProxyItem = (row: EnrichedRouteRow, proxyName: string) => {
    const member = measurements.members.get(proxyName)
    const line =
      member?.kind === 'group' ? member.group.now || proxyName : proxyName
    const selected = selectedProxy === proxyName

    return (
      <button
        key={proxyName}
        type="button"
        className="route-policy-strip-popover__item"
        data-selected={selected ? 'true' : undefined}
        title={proxyName}
        onClick={() => {
          setPopover(null)
          onSelectTarget(row, { kind: 'proxy', value: proxyName })
        }}
      >
        <span className="route-policy-strip-popover__item-name">
          {selected && <CheckRounded />}
          <span>{proxyName}</span>
        </span>
        <LineLatency line={line} measurements={measurements} probe={false} />
      </button>
    )
  }

  const showRestoreInPopover = Boolean(
    popoverRow && onRestorePreset && canRestoreRowPreset(popoverRow),
  )

  return (
    <>
      <DragDropProvider
        sensors={KANBAN_SENSORS}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div
          className="network-route-kanban"
          role="region"
          aria-label={isApp ? '应用策略看板' : '网站策略看板'}
        >
          {KANBAN_COLUMNS.map((column) => (
            <KanbanColumn
              key={column.policy}
              policy={column.policy}
              title={column.title}
              hint={column.hint}
              rows={columns[column.policy]}
              isApp={isApp}
              defaults={defaults}
              options={options}
              processIcons={processIcons}
              disabled={disabled}
              registerCardElement={registerCardElement}
              registerChipElement={registerChipElement}
              onChipClick={handleChipClick}
              onSelectRow={onSelectRow}
            />
          ))}
        </div>

        <DragOverlay dropAnimation={null}>
          {draggedRow ? (
            <div className="network-route-kanban-card network-route-kanban-card--overlay">
              <KanbanCardContent
                row={draggedRow}
                isApp={isApp}
                defaults={defaults}
                options={options}
                iconPng={draggedIconPng}
                disabled={false}
                isOverlay
              />
            </div>
          ) : null}
        </DragOverlay>
      </DragDropProvider>

      <Popover
        action={popoverActionRef}
        open={Boolean(popover && popoverRow) && !disabled}
        anchorEl={popover ? getPopoverAnchor : null}
        onClose={() => setPopover(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: {
            className:
              popover?.kind === 'custom'
                ? 'route-policy-strip-popover route-policy-strip-popover--custom'
                : 'route-policy-strip-popover route-policy-strip-popover--smart',
          },
        }}
      >
        {popover?.kind === 'smart' && popoverRow && activeSmart && (
          <>
            <CustomGroupChoices
              options={options}
              selectedId={
                popoverRow.effectiveTarget?.kind === 'customGroup'
                  ? popoverRow.effectiveTarget.value
                  : undefined
              }
              onSelect={(id) => {
                setPopover(null)
                onSelectTarget(popoverRow, { kind: 'customGroup', value: id })
              }}
            />
            {popoverRow.resolvedFallbackNote && (
              <div className="route-policy-strip-popover__note">
                {popoverRow.resolvedFallbackNote}
              </div>
            )}

            <div className="route-policy-strip-popover__section">
              <div className="route-policy-strip-popover__label">地区偏好</div>
              <div className="route-policy-strip-popover__chips">
                {QUICK_SMART_REGIONS.map((region) => {
                  const count = regionCountMap.get(region) ?? 0
                  const selected = activeSmart.region === region
                  return (
                    <button
                      key={region}
                      type="button"
                      className="route-policy-strip-popover__chip"
                      data-selected={selected ? 'true' : undefined}
                      disabled={count === 0 && !selected}
                      onClick={() =>
                        selectSmartRoute(popoverRow, {
                          ...activeSmart,
                          region,
                        })
                      }
                    >
                      {smartRegionLabel(region)}
                      <span>{count}</span>
                    </button>
                  )
                })}
              </div>
              {extraRegions.length > 0 && (
                <select
                  className="route-policy-strip-popover__select"
                  aria-label="更多地区"
                  value={
                    QUICK_SMART_REGION_SET.has(activeSmart.region)
                      ? ''
                      : activeSmart.region
                  }
                  onChange={(event) => {
                    const region = event.target.value
                    if (region) {
                      selectSmartRoute(popoverRow, { ...activeSmart, region })
                    }
                  }}
                >
                  <option value="">更多地区…</option>
                  {extraRegions.map(({ region, count }) => (
                    <option
                      key={region}
                      value={region}
                      disabled={count === 0 && region !== activeSmart.region}
                    >
                      {smartRegionLabel(region)}（{count} 条）
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="route-policy-strip-popover__section">
              <div className="route-policy-strip-popover__label">测速用途</div>
              <div className="route-policy-strip-popover__chips">
                {probeChips.map((probeItem) => {
                  const selected = activeSmart.probe === probeItem.value
                  const hasAnyForProbe =
                    matchingCandidates(options.smartCandidates, {
                      region: 'any',
                      probe: probeItem.value,
                    }).length > 0
                  return (
                    <button
                      key={probeItem.value}
                      type="button"
                      className="route-policy-strip-popover__chip"
                      data-selected={selected ? 'true' : undefined}
                      disabled={!hasAnyForProbe && !selected}
                      onClick={() =>
                        selectSmartProbe(
                          popoverRow,
                          activeSmart,
                          probeItem.value,
                        )
                      }
                    >
                      {probeItem.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div
              className="route-policy-strip-popover__hint"
              data-empty={activeSmartMatches.length === 0 ? 'true' : undefined}
            >
              {activeSmartMatches.length > 0
                ? `当前可用 ${activeSmartMatches.length} 条候选线路`
                : '当前地区与用途下暂无可用线路'}
            </div>

            <div className="route-policy-strip-popover__footer">
              <button
                type="button"
                className="route-policy-strip-popover__footer-btn"
                onClick={() => {
                  setPopover(null)
                  onOpenWorkbench()
                }}
              >
                + 创建组合 / 测速筛选
              </button>
            </div>
            {showRestoreInPopover && (
              <div className="route-policy-strip-popover__footer">
                <button
                  type="button"
                  className="route-policy-strip-popover__footer-btn"
                  onClick={() => {
                    setPopover(null)
                    onRestorePreset?.(popoverRow)
                  }}
                >
                  恢复默认预设
                </button>
              </div>
            )}
          </>
        )}

        {popover?.kind === 'custom' && popoverRow && (
          <>
            <div className="route-policy-strip-popover__search">
              <SearchRounded />
              <input
                type="search"
                autoFocus
                placeholder="搜索节点或代理组…"
                aria-label="搜索线路"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>

            <div className="route-policy-strip-popover__list">
              {groupProxies.length > 0 && (
                <>
                  <div className="route-policy-strip-popover__group-label">
                    代理组
                  </div>
                  {groupProxies.map((proxyName) =>
                    renderProxyItem(popoverRow, proxyName),
                  )}
                </>
              )}
              {nodeProxies.length > 0 && (
                <>
                  {groupProxies.length > 0 && (
                    <div className="route-policy-strip-popover__group-label">
                      节点
                    </div>
                  )}
                  {nodeProxies.map((proxyName) =>
                    renderProxyItem(popoverRow, proxyName),
                  )}
                </>
              )}
              {groupProxies.length === 0 && nodeProxies.length === 0 && (
                <div className="route-policy-strip-popover__empty">
                  {options.proxies.length
                    ? '没有匹配的线路'
                    : '暂无可用线路，请先加载订阅'}
                </div>
              )}
            </div>

            {((isApp && onOpenAdvanced) || showRestoreInPopover) && (
              <div className="route-policy-strip-popover__footer">
                {isApp && onOpenAdvanced && (
                  <button
                    type="button"
                    className="route-policy-strip-popover__footer-btn route-policy-strip-popover__footer-btn--primary"
                    onClick={() => {
                      setPopover(null)
                      onOpenAdvanced(popoverRow)
                    }}
                  >
                    配置备用线路与故障转移…
                  </button>
                )}
                {showRestoreInPopover && (
                  <button
                    type="button"
                    className="route-policy-strip-popover__footer-btn"
                    onClick={() => {
                      setPopover(null)
                      onRestorePreset?.(popoverRow)
                    }}
                  >
                    恢复默认预设
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {popover?.kind === 'quick' && popoverRow && (
          <div className="route-policy-strip-popover__section">
            <div className="route-policy-strip-popover__label">
              快速切换 · {popoverRow.name}
            </div>
            <div className="route-policy-strip-popover__list">
              <button
                type="button"
                className="route-policy-strip-popover__item"
                data-selected={
                  popoverRow.effectivePolicy === 'direct' ? 'true' : undefined
                }
                onClick={() => {
                  setPopover(null)
                  onSelectTarget(popoverRow, { kind: 'direct' })
                }}
              >
                <span className="route-policy-strip-popover__item-name">
                  {popoverRow.effectivePolicy === 'direct' && <CheckRounded />}
                  <span>直连</span>
                </span>
              </button>
              <button
                type="button"
                className="route-policy-strip-popover__item"
                data-selected={
                  popoverRow.effectivePolicy === 'subscription'
                    ? 'true'
                    : undefined
                }
                onClick={() => {
                  setPopover(null)
                  onSelectTarget(popoverRow, { kind: 'subscription' })
                }}
              >
                <span className="route-policy-strip-popover__item-name">
                  {popoverRow.effectivePolicy === 'subscription' && (
                    <CheckRounded />
                  )}
                  <span>跟随订阅</span>
                </span>
              </button>
              <button
                type="button"
                className="route-policy-strip-popover__item"
                onClick={() => {
                  onSelectTarget(
                    popoverRow,
                    defaultSmartTargetForRow(popoverRow, {
                      isApp,
                      defaults,
                      candidates: options.smartCandidates,
                    }),
                  )
                  setPopover({
                    kind: 'smart',
                    rowKey: popoverRow.key,
                    anchorEl: popover.anchorEl,
                    anchorKind: popover.anchorKind,
                  })
                }}
              >
                <span className="route-policy-strip-popover__item-name">
                  <span>智能选线…</span>
                </span>
              </button>
              <button
                type="button"
                className="route-policy-strip-popover__item"
                onClick={() => {
                  setSearch('')
                  setPopover({
                    kind: 'custom',
                    rowKey: popoverRow.key,
                    anchorEl: popover.anchorEl,
                    anchorKind: popover.anchorKind,
                  })
                }}
              >
                <span className="route-policy-strip-popover__item-name">
                  <span>自选节点或代理组…</span>
                </span>
              </button>
            </div>
            <div className="route-policy-strip-popover__footer">
              <button
                type="button"
                className="route-policy-strip-popover__footer-btn"
                onClick={() => {
                  setPopover(null)
                  onOpenWorkbench()
                }}
              >
                + 创建组合 / 测速筛选
              </button>
            </div>
            {showRestoreInPopover && (
              <div className="route-policy-strip-popover__footer">
                <button
                  type="button"
                  className="route-policy-strip-popover__footer-btn"
                  onClick={() => {
                    setPopover(null)
                    onRestorePreset?.(popoverRow)
                  }}
                >
                  恢复默认预设
                </button>
              </div>
            )}
          </div>
        )}
      </Popover>
    </>
  )
}
