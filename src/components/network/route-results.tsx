import { useVirtualizer } from '@tanstack/react-virtual'
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react'

import { buildVirtualBlocks } from './route-policy-actions'
import type { EnrichedRouteRow, VirtualEntry } from './routing-view-model'

const gridGap = 10
const gridCardWidth = 284
const listHeaderHeight = 36

type RouteResultsProps = Pick<
  ComponentProps<'div'>,
  'aria-label' | 'aria-labelledby' | 'id' | 'role'
> & {
  entries?: VirtualEntry[]
  rows?: EnrichedRouteRow[]
  scrollRef: RefObject<HTMLDivElement | null>
  grid: boolean
  header?: ReactNode
  empty: ReactNode
  renderHeader?: (entry: Extract<VirtualEntry, { kind: 'header' }>) => ReactNode
  children: (row: EnrichedRouteRow) => ReactNode
}

export function RouteResults({
  entries,
  rows,
  scrollRef,
  grid,
  header,
  empty,
  renderHeader,
  children,
  ...regionProps
}: RouteResultsProps) {
  const [gridColumns, setGridColumns] = useState(1)

  useLayoutEffect(() => {
    const scrollElement = scrollRef.current
    if (!grid || !scrollElement) return

    const observer = new ResizeObserver(() => {
      const cardWidth = gridCardWidth + gridGap
      setGridColumns(
        Math.max(
          1,
          Math.floor((scrollElement.clientWidth - gridGap) / cardWidth),
        ),
      )
    })
    observer.observe(scrollElement)
    return () => observer.disconnect()
  }, [grid, scrollRef])

  const resolvedEntries = useMemo<VirtualEntry[]>(() => {
    if (entries) return entries
    if (!rows?.length) return []
    return rows.map((row) => ({
      kind: 'row' as const,
      key: `row:flat:${row.key}`,
      row,
      sectionKey: 'flat',
    }))
  }, [entries, rows])

  const columns = grid ? gridColumns : 1
  const blocks = useMemo(
    () => buildVirtualBlocks(resolvedEntries, grid, columns),
    [resolvedEntries, grid, columns],
  )

  const getItemKey = useCallback(
    (index: number) =>
      JSON.stringify([grid, columns, blocks[index]?.key ?? index]),
    [blocks, columns, grid],
  )

  const scrollMargin = !grid && header ? listHeaderHeight : 0
  const virtualizer = useVirtualizer({
    count: blocks.length,
    getScrollElement: () => scrollRef.current,
    getItemKey,
    estimateSize: (index) =>
      blocks[index]?.kind === 'header' ? 44 : grid ? 156 : 64,
    overscan: 4,
    scrollMargin,
    useAnimationFrameWithResizeObserver: true,
    gap: grid ? gridGap : 0,
    paddingStart: grid ? gridGap : 0,
    paddingEnd: grid ? gridGap : 0,
  })

  return (
    <div
      {...regionProps}
      ref={scrollRef}
      className="network-route-results"
      data-view={grid ? 'grid' : 'list'}
      tabIndex={0}
    >
      {header}
      {blocks.length > 0 ? (
        <div
          style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const block = blocks[item.index]
            if (!block) return null

            if (block.kind === 'header') {
              return (
                <div
                  key={item.key}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  className="network-route-virtual-row network-route-virtual-row--header"
                  style={{
                    position: 'absolute',
                    top: 0,
                    insetInline: 0,
                    gridColumn: '1 / -1',
                    transform: `translateY(${item.start - scrollMargin}px)`,
                    ...(grid && { paddingInline: gridGap }),
                  }}
                >
                  {renderHeader?.(block.entry)}
                </div>
              )
            }

            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className="network-route-virtual-row"
                style={{
                  position: 'absolute',
                  top: 0,
                  insetInline: 0,
                  transform: `translateY(${item.start - scrollMargin}px)`,
                  ...(grid && {
                    display: 'grid',
                    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                    gap: gridGap,
                    paddingInline: gridGap,
                  }),
                }}
              >
                {block.rows.map(children)}
              </div>
            )
          })}
        </div>
      ) : (
        empty
      )}
    </div>
  )
}
