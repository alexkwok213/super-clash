import { useCallback } from 'react'
import { matchPath, useNavigate } from 'react-router'

export function usePageNavigation() {
  const navigate = useNavigate()

  return useCallback(
    (path: string) => {
      // The URL already reflects a click even when React has yet to render it.
      if (!matchPath(path, window.location.pathname)) void navigate(path)
    },
    [navigate],
  )
}
