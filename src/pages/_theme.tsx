import getSystem from '@/utils/get-system'
const OS = getSystem()

// default theme setting — Retina Silver
export const defaultTheme = {
  primary_color: '#0071E3',
  secondary_color: '#5E5CE6',
  primary_text: '#1D1D1F',
  secondary_text: '#6E6E73',
  info_color: '#0071E3',
  error_color: '#EF4444',
  warning_color: '#F59E0B',
  success_color: '#10B981',
  background_color: '#F5F5F7',
  font_family: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", sans-serif, "Apple Color Emoji"${
    OS === 'windows' ? ', twemoji mozilla' : ''
  }`,
}

// dark mode — Obsidian Steel
export const defaultDarkTheme = {
  ...defaultTheme,
  primary_color: '#0A84FF',
  secondary_color: '#5E5CE6',
  primary_text: '#F5F5F7',
  background_color: '#0D0E11',
  secondary_text: '#8E929B',
  info_color: '#0A84FF',
  error_color: '#FF453A',
  warning_color: '#FBBF24',
  success_color: '#34D399',
}
