import { alpha, createTheme, Theme as MuiTheme, Shadows } from '@mui/material'
import {
  getCurrentWebviewWindow,
  WebviewWindow,
} from '@tauri-apps/api/webviewWindow'
import { Theme as TauriOsTheme } from '@tauri-apps/api/window'
import { useEffect, useMemo } from 'react'

import { useVerge } from '@/hooks/use-verge'
import { defaultDarkTheme, defaultTheme } from '@/pages/_theme'
import { useSetThemeMode, useThemeMode } from '@/services/states'
import getSystem from '@/utils/get-system'

const IS_MACOS = getSystem() === 'macos'

const CSS_INJECTION_SCOPE_ROOT = '[data-css-injection-root]'
const CSS_INJECTION_SCOPE_LIMIT =
  ':is(.monaco-editor .view-lines, .monaco-editor .view-line, .monaco-editor .margin, .monaco-editor .margin-view-overlays, .monaco-editor .view-overlays, .monaco-editor [class^="mtk"], .monaco-editor [class*=" mtk"])'
const TOP_LEVEL_AT_RULES = [
  '@charset',
  '@import',
  '@namespace',
  '@font-face',
  '@keyframes',
  '@counter-style',
  '@page',
  '@property',
  '@font-feature-values',
  '@color-profile',
]
let cssScopeSupport: boolean | null = null

const canUseCssScope = () => {
  if (cssScopeSupport !== null) {
    return cssScopeSupport
  }
  try {
    const testStyle = document.createElement('style')
    testStyle.textContent = '@scope (:root) { }'
    document.head.appendChild(testStyle)
    cssScopeSupport = !!testStyle.sheet?.cssRules?.length
    document.head.removeChild(testStyle)
  } catch {
    cssScopeSupport = false
  }
  return cssScopeSupport
}

const wrapCssInjectionWithScope = (css?: string) => {
  if (!css?.trim()) {
    return ''
  }
  const lowerCss = css.toLowerCase()
  const hasTopLevelOnlyRule = TOP_LEVEL_AT_RULES.some((rule) =>
    lowerCss.includes(rule),
  )
  if (hasTopLevelOnlyRule) {
    return null
  }
  const scopeRoot = CSS_INJECTION_SCOPE_ROOT
  const scopeLimit = `${CSS_INJECTION_SCOPE_LIMIT} > *`
  const scopedBlock = `@scope (${scopeRoot}) to (${scopeLimit}) {
${css}
}`
  return scopedBlock
}

/**
 * custom theme
 */
export const useCustomTheme = () => {
  const appWindow: WebviewWindow = useMemo(() => getCurrentWebviewWindow(), [])
  const { verge } = useVerge()
  const { theme_mode, theme_setting } = verge ?? {}
  const mode = useThemeMode()
  const setMode = useSetThemeMode()
  const themeSettingKey = JSON.stringify(theme_setting ?? null)
  const stableThemeSetting = useMemo(
    () =>
      themeSettingKey === 'null'
        ? undefined
        : (JSON.parse(themeSettingKey) as IVergeConfig['theme_setting']),
    [themeSettingKey],
  )
  const userBackgroundImage = stableThemeSetting?.background_image || ''
  const hasUserBackground = !!userBackgroundImage

  useEffect(() => {
    if (theme_mode === 'light' || theme_mode === 'dark') {
      setMode(theme_mode)
    }
  }, [theme_mode, setMode])

  useEffect(() => {
    if (theme_mode !== 'system') {
      return
    }

    let isMounted = true

    const timerId = setTimeout(() => {
      if (!isMounted) return
      appWindow
        .theme()
        .then((systemTheme) => {
          if (isMounted && systemTheme) {
            setMode(systemTheme)
          }
        })
        .catch((err) => {
          console.error('Failed to get initial system theme:', err)
        })
    }, 0)

    const unlistenPromise = appWindow.onThemeChanged(({ payload }) => {
      if (isMounted) {
        setMode(payload)
      }
    })

    return () => {
      isMounted = false
      clearTimeout(timerId)
      unlistenPromise
        .then((unlistenFn) => {
          if (typeof unlistenFn === 'function') {
            unlistenFn()
          }
        })
        .catch((err) => {
          console.error('Failed to unlisten from theme changes:', err)
        })
    }
  }, [theme_mode, appWindow, setMode])

  useEffect(() => {
    if (theme_mode === undefined) {
      return
    }

    if (theme_mode === 'system') {
      appWindow.setTheme(null).catch((err) => {
        console.error(
          'Failed to set window theme to follow system (setTheme(null)):',
          err,
        )
      })
    } else if (mode) {
      appWindow.setTheme(mode as TauriOsTheme).catch((err) => {
        console.error(`Failed to set window theme to ${mode}:`, err)
      })
    }
  }, [mode, appWindow, theme_mode])

  const theme = useMemo(() => {
    const setting = stableThemeSetting || {}
    const dt = mode === 'light' ? defaultTheme : defaultDarkTheme
    let muiTheme: MuiTheme

    try {
      muiTheme = createTheme({
        breakpoints: {
          values: { xs: 0, sm: 650, md: 900, lg: 1200, xl: 1536 },
        },
        palette: {
          mode,
          primary: { main: setting.primary_color || dt.primary_color },
          secondary: { main: setting.secondary_color || dt.secondary_color },
          info: { main: setting.info_color || dt.info_color },
          error: { main: setting.error_color || dt.error_color },
          warning: { main: setting.warning_color || dt.warning_color },
          success: { main: setting.success_color || dt.success_color },
          text: {
            primary: setting.primary_text || dt.primary_text,
            secondary: setting.secondary_text || dt.secondary_text,
          },
          background: {
            paper: dt.background_color,
            default: dt.background_color,
          },
        },
        shadows: Array(25).fill('none') as Shadows,
        typography: {
          fontFamily: setting.font_family
            ? `${setting.font_family}, ${dt.font_family}`
            : dt.font_family,
        },
      })
    } catch (e) {
      console.error('Error creating MUI theme, falling back to defaults:', e)
      muiTheme = createTheme({
        breakpoints: {
          values: { xs: 0, sm: 650, md: 900, lg: 1200, xl: 1536 },
        },
        palette: {
          mode,
          primary: { main: dt.primary_color },
          secondary: { main: dt.secondary_color },
          info: { main: dt.info_color },
          error: { main: dt.error_color },
          warning: { main: dt.warning_color },
          success: { main: dt.success_color },
          text: { primary: dt.primary_text, secondary: dt.secondary_text },
          background: {
            paper: dt.background_color,
            default: dt.background_color,
          },
        },
        typography: { fontFamily: dt.font_family },
      })
    }

    const isLight = mode === 'light'
    const rootEle = document.documentElement
    if (rootEle) {
      const canvasBg =
        IS_MACOS && !hasUserBackground
          ? isLight
            ? 'rgba(246, 248, 252, 0.89)'
            : 'rgba(18, 22, 31, 0.94)'
          : dt.background_color
      const selectColor = isLight
        ? 'rgba(15, 23, 42, 0.05)'
        : 'rgba(255, 255, 255, 0.08)'
      const scrollColor = isLight
        ? 'rgba(15, 23, 42, 0.16)'
        : 'rgba(255, 255, 255, 0.2)'
      const hairline = isLight
        ? 'rgba(15, 23, 42, 0.085)'
        : 'rgba(255, 255, 255, 0.105)'
      const hairlineStrong = isLight
        ? 'rgba(15, 23, 42, 0.15)'
        : 'rgba(255, 255, 255, 0.19)'
      const surfacePanel = IS_MACOS
        ? isLight
          ? 'rgba(255, 255, 255, 0.58)'
          : 'rgba(26, 30, 42, 0.5)'
        : isLight
          ? '#FFFFFF'
          : '#16181D'
      const surfaceElevated = IS_MACOS
        ? isLight
          ? 'rgba(255, 255, 255, 0.78)'
          : 'rgba(38, 44, 60, 0.66)'
        : isLight
          ? '#FFFFFF'
          : '#1E2128'
      const surfaceSubtle = isLight
        ? 'rgba(15, 23, 42, 0.045)'
        : 'rgba(255, 255, 255, 0.06)'
      const surfaceHover = isLight
        ? 'rgba(15, 23, 42, 0.075)'
        : 'rgba(255, 255, 255, 0.105)'
      const glassCapsule = isLight
        ? 'rgba(255, 255, 255, 0.52)'
        : 'rgba(24, 28, 40, 0.52)'
      const glassLens = isLight
        ? 'linear-gradient(180deg, rgba(255, 255, 255, 0.96) 0%, rgba(245, 248, 255, 0.86) 100%)'
        : 'linear-gradient(180deg, rgba(255, 255, 255, 0.2) 0%, rgba(255, 255, 255, 0.1) 100%)'
      const glassRim = isLight
        ? 'inset 0 1px 0 rgba(255, 255, 255, 0.82), inset 0 -0.5px 0 rgba(15, 23, 42, 0.04)'
        : 'inset 0 1px 0 rgba(255, 255, 255, 0.18), inset 0 -0.5px 0 rgba(0, 0, 0, 0.35)'
      const glassDepth = isLight
        ? '0 10px 30px -14px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.04)'
        : '0 18px 44px -16px rgba(0, 0, 0, 0.65), 0 2px 8px rgba(0, 0, 0, 0.3)'
      const glassSpecular = isLight
        ? 'rgba(255, 255, 255, 0.72)'
        : 'rgba(130, 195, 255, 0.2)'

      rootEle.classList.toggle('is-macos', IS_MACOS)
      rootEle.setAttribute('data-theme', mode)
      rootEle.style.setProperty('--surface-canvas', canvasBg)
      rootEle.style.setProperty('--surface-panel', surfacePanel)
      rootEle.style.setProperty('--surface-elevated', surfaceElevated)
      rootEle.style.setProperty('--surface-subtle', surfaceSubtle)
      rootEle.style.setProperty('--surface-hover', surfaceHover)
      rootEle.style.setProperty('--glass-blur', 'blur(28px) saturate(195%)')
      rootEle.style.setProperty(
        '--glass-blur-heavy',
        'blur(40px) saturate(210%)',
      )
      rootEle.style.setProperty('--glass-capsule', glassCapsule)
      rootEle.style.setProperty('--glass-lens', glassLens)
      rootEle.style.setProperty('--glass-rim', glassRim)
      rootEle.style.setProperty('--glass-depth', glassDepth)
      rootEle.style.setProperty('--glass-specular', glassSpecular)
      rootEle.style.setProperty('--hairline', hairline)
      rootEle.style.setProperty('--hairline-strong', hairlineStrong)
      rootEle.style.setProperty('--text-primary', muiTheme.palette.text.primary)
      rootEle.style.setProperty(
        '--text-secondary',
        muiTheme.palette.text.secondary,
      )
      rootEle.style.setProperty(
        '--text-tertiary',
        isLight ? '#86868B' : '#7A8191',
      )
      rootEle.style.setProperty('--status-ok', isLight ? '#059669' : '#34D399')
      rootEle.style.setProperty(
        '--status-warn',
        isLight ? '#F59E0B' : '#FBBF24',
      )
      rootEle.style.setProperty('--status-err', isLight ? '#EF4444' : '#FF453A')
      rootEle.style.setProperty(
        '--accent-cyan',
        isLight ? '#0284C7' : '#38BDF8',
      )
      rootEle.style.setProperty('--divider-color', hairline)
      rootEle.style.setProperty('--background-color', canvasBg)
      rootEle.style.setProperty('--card-surface', surfacePanel)
      rootEle.style.setProperty('--glass-surface', surfacePanel)
      rootEle.style.setProperty('--glass-surface-hover', surfaceElevated)
      rootEle.style.setProperty('--glass-border', hairline)
      rootEle.style.setProperty('--glass-outline', hairline)
      rootEle.style.setProperty('--glass-shadow', glassDepth)
      rootEle.style.setProperty('--sidebar-surface', canvasBg)
      rootEle.style.setProperty(
        '--secondary-text',
        muiTheme.palette.text.secondary,
      )
      rootEle.style.setProperty('--status-green', muiTheme.palette.success.main)
      rootEle.style.setProperty('--action-fill', muiTheme.palette.primary.main)
      rootEle.style.setProperty(
        '--action-text',
        muiTheme.palette.primary.contrastText,
      )
      rootEle.style.setProperty('--selection-color', selectColor)
      rootEle.style.setProperty('--scroller-color', scrollColor)
      rootEle.style.setProperty('--primary-main', muiTheme.palette.primary.main)
      rootEle.style.setProperty(
        '--background-color-alpha',
        alpha(muiTheme.palette.primary.main, 0.1),
      )
      rootEle.style.setProperty(
        '--window-border-color',
        isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.09)',
      )
      rootEle.style.setProperty('--scrollbar-bg', 'transparent')
      rootEle.style.setProperty('--scrollbar-thumb', scrollColor)
      rootEle.style.setProperty(
        '--user-background-image',
        hasUserBackground ? `url('${userBackgroundImage}')` : 'none',
      )
      rootEle.style.setProperty(
        '--background-blend-mode',
        setting.background_blend_mode || 'normal',
      )
      rootEle.style.setProperty(
        '--background-opacity',
        setting.background_opacity !== undefined
          ? String(setting.background_opacity)
          : '1',
      )
      rootEle.setAttribute('data-css-injection-root', 'true')
    }

    let styleElement = document.querySelector('style#verge-theme')
    if (!styleElement) {
      styleElement = document.createElement('style')
      styleElement.id = 'verge-theme'
      document.head.appendChild(styleElement)
    }

    if (styleElement) {
      let scopedCss: string | null = null
      if (canUseCssScope() && setting.css_injection) {
        scopedCss = wrapCssInjectionWithScope(setting.css_injection)
      }
      const effectiveInjectedCss = scopedCss ?? setting.css_injection ?? ''
      const globalStyles = `
        ::-webkit-scrollbar {
          width: 6px;
          height: 6px;
          background-color: transparent;
        }
        ::-webkit-scrollbar-thumb {
          background-color: var(--scrollbar-thumb);
          border-radius: 999px;
        }
        ::-webkit-scrollbar-thumb:hover {
          background-color: ${isLight ? 'rgba(0, 0, 0, 0.28)' : 'rgba(255, 255, 255, 0.3)'};
        }

        html {
          background-color: ${IS_MACOS && !hasUserBackground ? 'transparent' : 'var(--surface-canvas)'};
        }

        body {
          background-color: var(--surface-canvas);
          font-family: ${dt.font_family};
          color: var(--text-primary);
          font-variant-numeric: tabular-nums;
          -webkit-font-smoothing: antialiased;
          ${
            hasUserBackground
              ? `
            background-image: var(--user-background-image);
            background-size: cover;
            background-position: center;
            background-attachment: fixed;
            background-blend-mode: var(--background-blend-mode);
            opacity: var(--background-opacity);
          `
              : ''
          }
        }

        .MuiPaper-root {
          border-color: var(--hairline) !important;
        }

        .MuiDrawer-paper, .MuiDialog-paper, .MuiMenu-paper, .MuiPopover-paper, .route-picker {
          background-color: ${isLight ? '#f9fafc' : '#202530'} !important;
          background-image: none !important;
        }

        .MuiDialog-paper,
        .MuiMenu-paper,
        .MuiPopover-paper,
        .route-picker {
          border: 1px solid var(--hairline) !important;
          border-radius: 18px !important;
          box-shadow: var(--glass-rim), var(--glass-depth) !important;
        }

        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after {
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
          }
        }

        :focus-visible:not(.MuiDrawer-paper, .MuiInputBase-input, .MuiDialog-paper, .MuiPopover-paper, .route-picker) {
          outline: 2px solid var(--primary-main) !important;
          outline-offset: -2px;
        }
      `

      const nextCss = effectiveInjectedCss + globalStyles
      if (styleElement.textContent !== nextCss) {
        styleElement.textContent = nextCss
      }
    }

    return muiTheme
  }, [mode, stableThemeSetting, userBackgroundImage, hasUserBackground])

  useEffect(() => {
    const id = setTimeout(() => {
      const dom = document.querySelector('#Gradient2')
      if (dom) {
        dom.innerHTML = `
        <stop offset="0%" stop-color="${theme.palette.primary.main}" />
        <stop offset="80%" stop-color="${theme.palette.primary.dark}" />
        <stop offset="100%" stop-color="${theme.palette.primary.dark}" />
        `
      }
    }, 0)
    return () => clearTimeout(id)
  }, [theme.palette.primary.main, theme.palette.primary.dark])

  return { theme }
}
