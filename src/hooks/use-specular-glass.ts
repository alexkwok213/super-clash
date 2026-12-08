import { type PointerEvent, useCallback, useEffect, useRef } from 'react'

export function useSpecularHandlers() {
  const rafRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
      }
    },
    [],
  )

  const onPointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }
    const target = event.currentTarget
    const clientX = event.clientX
    const clientY = event.clientY
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
    }
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      const rect = target.getBoundingClientRect()
      const x = clientX - rect.left
      const y = clientY - rect.top
      target.style.setProperty('--mx', `${x.toFixed(1)}px`)
      target.style.setProperty('--my', `${y.toFixed(1)}px`)
      target.style.setProperty('--specular-opacity', '1')
    })
  }, [])

  const onPointerLeave = useCallback((event: PointerEvent<HTMLElement>) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    event.currentTarget.style.setProperty('--specular-opacity', '0')
  }, [])

  return { onPointerMove, onPointerLeave }
}
