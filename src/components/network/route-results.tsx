import { useVirtualizer } from '@tanstack/react-virtual'
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useState,
} from 'react'

import type { RouteRow } from './network-route-rows'

const gridGap = 10
const gridCardWidth = 195
const listHeaderHeight = 36

type RouteResultsProps = Pick<
  ComponentProps<'div'>,
  'aria-label' | 'aria-labelledby' | 'id' | 'role'
> & {
  rows: RouteRow[]
  scrollRef: RefObject<HTMLDivElement | null>
  grid: boolean
  header: ReactNode
  empty: ReactNode
  children: (row: RouteRow) => ReactNode
}

export function RouteResults({
  rows,
  scrollRef,
  grid,
  header,
  empty,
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

  const columns = grid ? gridColumns : 1
  const getItemKey = useCallback(
    (index: number) =>
      JSON.stringify([grid, columns, rows[index * columns].key]),
    [columns, grid, rows],
  )
  const scrollMargin = grid ? 0 : listHeaderHeight
  const virtualizer = useVirtualizer({
    count: Math.ceil(rows.length / columns),
    getScrollElement: () => scrollRef.current,
    getItemKey,
    estimateSize: () => (grid ? 112 : 60),
    overscan: 3,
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
      {rows.length > 0 ? (
        <div
          style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const offset = item.index * columns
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
                {rows.slice(offset, offset + columns).map(children)}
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
