import { Typography } from '@mui/material'
import React, { ReactNode } from 'react'

import { BaseErrorBoundary } from './base-error-boundary'

interface Props {
  className?: string
  title?: React.ReactNode // the page title
  header?: React.ReactNode // something behind title
  contentStyle?: React.CSSProperties
  children?: ReactNode
  full?: boolean
}

export const BasePage: React.FC<Props> = (props) => {
  const { className, title, header, contentStyle, full, children } = props
  return (
    <BaseErrorBoundary>
      <div className={className ? `base-page ${className}` : 'base-page'}>
        <header style={{ userSelect: 'none' }}>
          {typeof title === 'string' ? (
            <Typography
              component="h1"
              sx={{
                fontSize: '0.96rem',
                fontWeight: 620,
                letterSpacing: '-0.02em',
              }}
            >
              {title}
            </Typography>
          ) : (
            <div>{title}</div>
          )}

          {header}
        </header>

        <div className={full ? 'base-container no-padding' : 'base-container'}>
          <section>
            <div className="base-content" style={contentStyle}>
              {children}
            </div>
          </section>
        </div>
      </div>
    </BaseErrorBoundary>
  )
}
