import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import { type ReactNode, useId, useState } from 'react'

export function DetailDisclosure({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const id = useId()

  return (
    <div className="detail-disclosure">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span>
          {title}
          {description && <small>{description}</small>}
        </span>
        <ChevronRightRounded aria-hidden />
      </button>
      <div id={id} hidden={!open}>
        {open && children}
      </div>
    </div>
  )
}
