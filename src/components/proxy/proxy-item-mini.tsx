import { CheckCircleOutlineRounded } from '@mui/icons-material'
import { alpha, Box, ListItemButton, styled, Typography } from '@mui/material'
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
  onClick?: (member: ResolvedProxyMember) => void
}

// 多列布局
export const ProxyItemMini = (props: Props) => {
  const { group, member, selected, showType = true, onClick } = props
  const details = memberDetails(member)
  const unresolved = member.kind === 'unresolved'
  const name = member.ref.name
  const type = unresolved ? member.ref.reason : (details?.type ?? '')
  const now = member.kind === 'group' ? member.group.now : undefined

  const { t } = useTranslation()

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
    <ListItemButton
      dense
      disabled={unresolved}
      selected={!unresolved && selected}
      onClick={unresolved ? undefined : () => onClick?.(member)}
      sx={[
        {
          height: 58,
          borderRadius: '14px',
          pl: 1.5,
          pr: 1.25,
          justifyContent: 'space-between',
          alignItems: 'center',
          border: '1px solid var(--hairline)',
          background: 'var(--surface-panel)',
          backdropFilter: 'blur(16px) saturate(160%)',
          WebkitBackdropFilter: 'blur(16px) saturate(160%)',
          boxShadow: 'var(--glass-rim)',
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
            '& .the-pin, & .the-unpin': {
              position: 'absolute',
              fontSize: '12px',
              top: '-5px',
              right: '-5px',
            },
            '& .the-unpin': { filter: 'grayscale(1)' },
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
      <Box
        title={
          nodeCount
            ? `${label} · ${nodeCount}\n${now ?? ''}`
            : `${label}\n${now ?? ''}`
        }
        sx={{ overflow: 'hidden' }}
      >
        <Typography
          variant="body2"
          component="div"
          color="text.primary"
          sx={{
            display: 'block',
            textOverflow: 'ellipsis',
            wordBreak: 'break-all',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </Typography>

        {showType && (
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'nowrap',
              flex: 'none',
              marginTop: '4px',
            }}
          >
            {now && (
              <Typography
                variant="body2"
                component="div"
                color="text.secondary"
                sx={{
                  display: 'block',
                  textOverflow: 'ellipsis',
                  wordBreak: 'break-all',
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  marginRight: '8px',
                }}
              >
                {now}
              </Typography>
            )}
            <TypeBox color="text.secondary" component="span">
              {automatic ? t('proxies.page.labels.auto') : type}
            </TypeBox>
            {nodeCount && (
              <TypeBox color="text.secondary" component="span">
                {nodeCount}
              </TypeBox>
            )}
            {!unresolved && details?.udp && (
              <TypeBox color="text.secondary" component="span">
                UDP
              </TypeBox>
            )}
            {!unresolved && details?.xudp && (
              <TypeBox color="text.secondary" component="span">
                XUDP
              </TypeBox>
            )}
            {!unresolved && details?.tfo && (
              <TypeBox color="text.secondary" component="span">
                TFO
              </TypeBox>
            )}
            {!unresolved && details?.mptcp && (
              <TypeBox color="text.secondary" component="span">
                MPTCP
              </TypeBox>
            )}
            {!unresolved && details?.smux && (
              <TypeBox color="text.secondary" component="span">
                SMUX
              </TypeBox>
            )}
          </Box>
        )}
        {showType ? null : nodeCount ? (
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'nowrap',
              flex: 'none',
              marginTop: '4px',
            }}
          >
            <TypeBox color="text.secondary" component="span">
              {nodeCount}
            </TypeBox>
          </Box>
        ) : null}
      </Box>
      <Box
        sx={{ ml: 0.5, color: 'primary.main', display: isPreset ? 'none' : '' }}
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

        {!unresolved && delayValue >= 0 && (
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
        {!unresolved &&
          type !== 'Direct' &&
          delayValue !== -2 &&
          delayValue < 0 &&
          selected && (
            // 展示已选择的 icon
            <CheckCircleOutlineRounded
              className="the-icon"
              sx={{ fontSize: 16, mr: 0.5, display: 'block' }}
            />
          )}
      </Box>
      {!unresolved && group.fixed && group.fixed === name && (
        // 展示 fixed 状态
        <span
          className={name === group.now ? 'the-pin' : 'the-unpin'}
          title={
            group.type === 'URLTest'
              ? t('proxies.page.labels.delayCheckReset')
              : ''
          }
        >
          📌
        </span>
      )}
    </ListItemButton>
  )
}

const Widget = styled(Box)(({ theme: { typography } }) => ({
  padding: '3px 8px',
  fontSize: 12.5,
  fontWeight: 600,
  fontVariantNumeric: 'tabular-nums',
  fontFamily: typography.fontFamily,
  borderRadius: '999px',
}))

const TypeBox = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'component',
})<{ component?: React.ElementType }>(({ theme }) => ({
  display: 'inline-block',
  backgroundColor:
    theme.palette.mode === 'light'
      ? 'rgba(15, 23, 42, 0.055)'
      : 'rgba(255, 255, 255, 0.08)',
  color: theme.palette.text.secondary,
  borderRadius: 6,
  fontSize: 10,
  fontWeight: 550,
  fontFamily: theme.typography.fontFamily,
  marginRight: '4px',
  marginTop: 'auto',
  padding: '1px 6px',
  lineHeight: 1.5,
}))
