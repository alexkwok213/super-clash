import { CheckCircleOutlineRounded } from '@mui/icons-material'
import {
  alpha,
  Box,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  styled,
  type SxProps,
  type Theme,
} from '@mui/material'
import { useTranslation } from 'react-i18next'

import { BaseLoading } from '@/components/base'
import { useProxyDelayState } from '@/hooks/use-proxy-delay-state'
import delayManager from '@/services/delay'
import {
  memberDetails,
  type ProxyGroupView,
  type ResolvedProxyMember,
} from '@/types/proxy-view'

interface Props {
  group: ProxyGroupView
  member: ResolvedProxyMember
  selected: boolean
  showType?: boolean
  sx?: SxProps<Theme>
  onClick?: (member: ResolvedProxyMember) => void
}

const Widget = styled(Box)(() => ({
  padding: '3px 9px',
  fontSize: 12.5,
  fontWeight: 600,
  fontVariantNumeric: 'tabular-nums',
  borderRadius: '999px',
}))

const TypeBox = styled('span')(({ theme }) => ({
  display: 'inline-block',
  backgroundColor:
    theme.palette.mode === 'light'
      ? 'rgba(15, 23, 42, 0.055)'
      : 'rgba(255, 255, 255, 0.08)',
  color: theme.palette.text.secondary,
  borderRadius: 6,
  fontSize: 10,
  fontWeight: 550,
  marginRight: '4px',
  padding: '1px 6px',
  lineHeight: 1.35,
}))

export const ProxyItem = (props: Props) => {
  const { t } = useTranslation()
  const { group, member, selected, showType = true, sx, onClick } = props
  const details = memberDetails(member)
  const unresolved = member.kind === 'unresolved'
  const name = member.ref.name
  const type = unresolved ? member.ref.reason : (details?.type ?? '')
  const now = member.kind === 'group' ? member.group.now : undefined

  const automatic =
    member.kind === 'group' &&
    member.group.hidden &&
    name.startsWith('Smart · ')
  const label = automatic
    ? t('proxies.page.labels.smart') +
      ' · ' +
      t('proxies.page.labels.nodeCount', { count: member.group.members.length })
    : name

  // -1/<=0 为不显示，-2 为 loading
  const { delayValue, isPreset, timeout, onDelay } = useProxyDelayState(
    member,
    group.name,
  )

  return (
    <ListItem sx={sx}>
      <ListItemButton
        dense
        disabled={unresolved}
        selected={!unresolved && selected}
        onClick={unresolved ? undefined : () => onClick?.(member)}
        sx={[
          {
            borderRadius: '13px',
            border: '1px solid var(--glass-outline)',
            background: 'var(--glass-surface)',
            marginBottom: '8px',
            height: '46px',
            transition: 'background 0.14s ease, border-color 0.14s ease',
          },
          ({ palette: { mode } }) => {
            const isLight = mode === 'light'
            const showDelay = delayValue > 0

            return {
              '&:hover': {
                background: 'var(--glass-surface-hover)',
              },
              '&:hover .the-check': { display: !showDelay ? 'block' : 'none' },
              '&:hover .the-delay': { display: showDelay ? 'block' : 'none' },
              '&:hover .the-icon': { display: 'none' },
              '&.Mui-selected': {
                borderColor: isLight
                  ? 'rgba(16, 185, 129, 0.55)'
                  : 'rgba(52, 211, 153, 0.52)',
                background: isLight
                  ? 'rgba(16, 185, 129, 0.1)'
                  : 'rgba(16, 185, 129, 0.16)',
                boxShadow: isLight
                  ? '0 6px 18px -8px rgba(16, 185, 129, 0.28)'
                  : '0 8px 22px -8px rgba(16, 185, 129, 0.36)',
              },
              '&.Mui-selected:hover': {
                background: isLight
                  ? 'rgba(16, 185, 129, 0.14)'
                  : 'rgba(16, 185, 129, 0.22)',
              },
            }
          },
        ]}
      >
        <ListItemText
          title={label}
          secondary={
            <>
              <Box
                sx={{
                  display: 'inline-block',
                  marginRight: '8px',
                  fontSize: '14px',
                  color: 'text.primary',
                }}
              >
                {label}
                {showType && now && ` - ${now}`}
              </Box>
              {showType && (
                <TypeBox>
                  {automatic ? t('proxies.page.labels.auto') : type}
                </TypeBox>
              )}
              {!unresolved && showType && details?.udp && (
                <TypeBox>UDP</TypeBox>
              )}
              {!unresolved && showType && details?.xudp && (
                <TypeBox>XUDP</TypeBox>
              )}
              {!unresolved && showType && details?.tfo && (
                <TypeBox>TFO</TypeBox>
              )}
              {!unresolved && showType && details?.mptcp && (
                <TypeBox>MPTCP</TypeBox>
              )}
              {!unresolved && showType && details?.smux && (
                <TypeBox>SMUX</TypeBox>
              )}
            </>
          }
        />

        <ListItemIcon
          sx={{
            justifyContent: 'flex-end',
            color: 'primary.main',
            display: isPreset ? 'none' : '',
          }}
        >
          {!unresolved && delayValue === -2 && (
            <Widget>
              <BaseLoading />
            </Widget>
          )}

          {!unresolved && delayValue !== -2 && (
            <Widget
              className="the-check"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                void onDelay()
              }}
              sx={({ palette }) => ({
                display: 'none', // hover 时显示
                ':hover': { bgcolor: alpha(palette.primary.main, 0.15) },
              })}
            >
              {t('shared.actions.check')}
            </Widget>
          )}

          {!unresolved && delayValue > 0 && (
            // 显示延迟
            <Widget
              className="the-delay"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                void onDelay()
              }}
              sx={({ palette }) => ({
                color: delayManager.formatDelayColor(delayValue, timeout),
                ':hover': { bgcolor: alpha(palette.primary.main, 0.15) },
              })}
            >
              {delayManager.formatDelay(delayValue, timeout)}
            </Widget>
          )}

          {!unresolved && delayValue !== -2 && delayValue <= 0 && selected && (
            // 展示已选择的 icon
            <CheckCircleOutlineRounded
              className="the-icon"
              sx={{ fontSize: 16 }}
            />
          )}
        </ListItemIcon>
      </ListItemButton>
    </ListItem>
  )
}
