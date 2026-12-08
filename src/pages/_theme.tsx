import getSystem from '@/utils/get-system'
const OS = getSystem()

// default theme setting
export const defaultTheme = {
  primary_color: '#0066cc',
  secondary_color: '#FC9B76',
  primary_text: '#1d1d1f',
  secondary_text: '#63636a',
  info_color: '#007AFF',
  error_color: '#FF3B30',
  warning_color: '#FF9500',
  success_color: '#06943D',
  background_color: '#f5f5f7',
  font_family: `-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif, "Apple Color Emoji"${
    OS === 'windows' ? ', twemoji mozilla' : ''
  }`,
}

// dark mode
export const defaultDarkTheme = {
  ...defaultTheme,
  primary_color: '#10B981',
  secondary_color: '#FF9F0A',
  primary_text: '#F8FAFC',
  background_color: '#111318',
  secondary_text: '#94A3B8',
  info_color: '#38BDF8',
  error_color: '#FF453A',
  warning_color: '#FF9F0A',
  success_color: '#34D399',
}
