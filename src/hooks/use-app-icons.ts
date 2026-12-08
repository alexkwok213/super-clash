import { useEffect, useMemo, useState } from 'react'

import { readProcessIcons } from '@/services/cmds'

const CHUNK_SIZE = 16
const MAX_CACHE_SIZE = 512

const iconCache = new Map<string, string | null>()
const inFlightPaths = new Set<string>()

function buildSnapshot(paths: readonly string[]) {
  const result: Record<string, string | null> = {}
  for (const path of paths) {
    if (iconCache.has(path)) {
      result[path] = iconCache.get(path) ?? null
    }
  }
  return result
}

export function useAppIcons(
  paths: readonly string[],
  enabled = true,
): Record<string, string | null> {
  const normalizedPaths = useMemo(() => {
    const seen = new Set<string>()
    const next: string[] = []
    for (const path of paths) {
      if (path && !seen.has(path)) {
        seen.add(path)
        next.push(path)
      }
    }
    next.sort()
    return next
  }, [paths])

  const pathKey = useMemo(() => normalizedPaths.join('\0'), [normalizedPaths])
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!enabled || normalizedPaths.length === 0) return

    const missing = normalizedPaths.filter(
      (path) => !iconCache.has(path) && !inFlightPaths.has(path),
    )
    if (missing.length === 0) return

    let cancelled = false

    const fetchChunks = async () => {
      for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
        if (cancelled) break
        const chunk = missing.slice(i, i + CHUNK_SIZE).filter((path) => {
          if (iconCache.has(path) || inFlightPaths.has(path)) return false
          inFlightPaths.add(path)
          return true
        })
        if (chunk.length === 0) continue

        try {
          const icons = await readProcessIcons(chunk)
          if (iconCache.size > MAX_CACHE_SIZE) {
            const keys = Array.from(iconCache.keys())
            for (const oldKey of keys.slice(
              0,
              iconCache.size - MAX_CACHE_SIZE,
            )) {
              iconCache.delete(oldKey)
            }
          }
          for (const path of chunk) {
            iconCache.set(path, icons[path] ?? null)
          }
          if (!cancelled) {
            setRevision((prev) => prev + 1)
          }
        } catch {
          // Ignore transient icon fetch failures; uncached paths can retry on next activation.
        } finally {
          for (const path of chunk) {
            inFlightPaths.delete(path)
          }
        }
      }
    }

    void fetchChunks()

    return () => {
      cancelled = true
    }
  }, [enabled, pathKey, normalizedPaths])

  return useMemo(() => {
    void revision
    return buildSnapshot(normalizedPaths)
  }, [normalizedPaths, revision])
}
