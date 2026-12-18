import { useVirtualizer } from '@tanstack/react-virtual'
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
} from 'react'

import type { EnrichedRouteRow, VirtualEntry } from './routing-view-model'

type RouteResultsProps = Pick<
  ComponentProps<'div'>,
  'aria-label' | 'id' | 'role'
> & {
  entries: VirtualEntry[]
  scrollRef: RefObject<HTMLDivElement | null>
  header?: ReactNode
  empty: ReactNode
  renderHeader: (entry: Extract<VirtualEntry, { kind: 'header' }>) => ReactNode
  children: (row: EnrichedRouteRow) => ReactNode
}

export function RouteResults({
  entries,
  scrollRef,
  header,
  empty,
  renderHeader,
  children,
  ...regionProps
}: RouteResultsProps) {
  const scrollMargin = header ? 36 : 0
  const getItemKey = useCallback(
    (index: number) => entries[index].key,
    [entries],
  )
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    getItemKey,
    estimateSize: (index) => (entries[index].kind === 'header' ? 44 : 64),
    overscan: 4,
    scrollMargin,
    useAnimationFrameWithResizeObserver: true,
  })

  return (
    <div
      {...regionProps}
      ref={scrollRef}
      className="network-route-results"
      data-view="list"
      tabIndex={0}
    >
      {header}
      {entries.length > 0 ? (
        <div
          style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const entry = entries[item.index]
            if (!entry) return null
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className={
                  entry.kind === 'header'
                    ? 'network-route-virtual-row network-route-virtual-row--header'
                    : 'network-route-virtual-row'
                }
                style={{
                  position: 'absolute',
                  top: 0,
                  insetInline: 0,
                  transform: `translateY(${item.start - scrollMargin}px)`,
                }}
              >
                {entry.kind === 'header'
                  ? renderHeader(entry)
                  : children(entry.row)}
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
