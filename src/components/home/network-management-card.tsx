import { Button } from '@mui/material'
import { useTranslation } from 'react-i18next'

import ProxyControlSwitches from '@/components/shared/proxy-control-switches'

export function NetworkManagementCard({
  firstUse,
  onAdd,
}: {
  firstUse: boolean
  onAdd: () => void
}) {
  const { t } = useTranslation()

  return (
    <section aria-labelledby="connection-title">
      <h2 id="connection-title">{t('home.page.management.title')}</h2>
      <div className="connection-card">
        {firstUse && (
          <div className="connection-setup">
            {t('home.page.management.firstUse')}
            <Button variant="contained" size="small" onClick={onAdd}>
              {t('home.page.daily.add')}
            </Button>
          </div>
        )}
        <ProxyControlSwitches mode="home" />
      </div>
    </section>
  )
}
