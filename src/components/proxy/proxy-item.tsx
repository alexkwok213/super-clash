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
import {
  isSmartGroupName,
  localizeSmartGroupName,
} from '@/components/network/route-options'
import { useProxyDelayState } from '@/hooks/use-proxy-delay-state'
import delayManager from '@/services/delay'
import {
  memberDetails,
  type ProxyGroupView,
  type ResolvedProxyMember,
} from '@/types/proxy-view'
import { classifyDelay } from '@/utils/delay'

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
    member.kind === 'group' && member.group.hidden && isSmartGroupName(name)
  const nodeCount = automatic
    ? t('proxies.page.labels.nodeCount', { count: member.group.members.length })
    : undefined
  const label = automatic
    ? (localizeSmartGroupName(name) ?? t('proxies.page.labels.smart'))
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
            borderRadius: '14px',
            border: '1px solid var(--hairline)',
            background: 'var(--surface-panel)',
            backdropFilter: 'blur(16px) saturate(160%)',
            WebkitBackdropFilter: 'blur(16px) saturate(160%)',
            boxShadow: 'var(--glass-rim)',
            marginBottom: '6px',
            height: '46px',
            transition: 'background-color 0.14s ease, border-color 0.14s ease',
          },
          ({ palette: { mode, primary } }) => {
            const isLight = mode === 'light'
            const showDelay = delayValue > 0

            return {
              '&:hover': {
                background: 'var(--surface-elevated)',
                borderColor: 'var(--hairline-strong)',
              },
              '&:hover .the-check': { display: !showDelay ? 'block' : 'none' },
              '&:hover .the-delay': { display: showDelay ? 'block' : 'none' },
              '&:hover .the-icon': { display: 'none' },
              '&.Mui-selected': {
                borderColor: primary.main,
                boxShadow:
                  'var(--glass-rim), 0 0 0 1px color-mix(in srgb, var(--primary-main) 22%, transparent)',
                background: isLight
                  ? 'rgba(0, 113, 227, 0.09)'
                  : 'rgba(10, 132, 255, 0.16)',
              },
              '&.Mui-selected:hover': {
                background: isLight
                  ? 'rgba(0, 113, 227, 0.09)'
                  : 'rgba(10, 132, 255, 0.16)',
              },
            }
          },
        ]}
      >
        <ListItemText
          title={nodeCount ? `${label} · ${nodeCount}` : label}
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
              {nodeCount && <TypeBox>{nodeCount}</TypeBox>}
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
              {classifyDelay(delayValue, timeout) === 'measured' && ' ms'}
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
