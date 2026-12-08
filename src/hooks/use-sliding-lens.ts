import { useCallback, useLayoutEffect, useRef } from 'react'

export function useSlidingLens<T extends HTMLElement = HTMLDivElement>(
  activeKey: string | null,
) {
  const containerRef = useRef<T | null>(null)
  const lensRef = useRef<HTMLSpanElement | null>(null)
  const initializedRef = useRef(false)

  const positionLens = useCallback(() => {
    const container = containerRef.current
    const lens = lensRef.current
    if (!container || !lens) return

    if (!activeKey) {
      lens.style.opacity = '0'
      return
    }

    const items = container.querySelectorAll<HTMLElement>('[data-lens-key]')
    let target: HTMLElement | null = null
    for (const item of items) {
      if (item.dataset.lensKey === activeKey) {
        target = item
        break
      }
    }

    if (!target) {
      lens.style.opacity = '0'
      return
    }

    const left = target.offsetLeft
    const width = target.offsetWidth

    if (!initializedRef.current) {
      // Skip entrance slide on initial mount so the lens rests in place immediately.
      lens.style.transition = 'none'
      lens.style.width = `${width}px`
      lens.style.transform = `translate3d(${left}px, 0, 0)`
      lens.style.opacity = '1'
      void lens.offsetWidth
      lens.style.transition = ''
      initializedRef.current = true
      return
    }

    lens.style.width = `${width}px`
    lens.style.transform = `translate3d(${left}px, 0, 0)`
    lens.style.opacity = '1'
  }, [activeKey])

  useLayoutEffect(() => {
    positionLens()

    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(() => {
      positionLens()
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [positionLens])

  return { containerRef, lensRef }
}
