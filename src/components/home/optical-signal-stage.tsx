import { memo } from 'react'

import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVisibility } from '@/hooks/use-visibility'

interface OpticalSignalStageProps {
  connected: boolean
  scanning: boolean
  pulseTrigger: number
}

export const OpticalSignalStage = memo(function OpticalSignalStage({
  connected,
  scanning,
  pulseTrigger,
}: OpticalSignalStageProps) {
  const visible = useVisibility()
  const {
    response: { data: traffic },
  } = useTrafficData({ enabled: visible })

  const hasTraffic = (traffic?.down ?? 0) > 0 || (traffic?.up ?? 0) > 0
  const moving = visible && (scanning || (connected && hasTraffic))

  return (
    <div
      className="spatial-stage__signal"
      aria-hidden="true"
      data-scanning={scanning}
    >
      <div className="spatial-stage__signal-track">
        {moving && <span className="spatial-stage__signal-sweep" />}
      </div>
      {pulseTrigger > 0 && (
        <span key={pulseTrigger} className="spatial-stage__signal-result" />
      )}
    </div>
  )
})
