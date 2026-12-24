// The Phone tile's live half: it needs the pairing code (deck-host), which loads with the call code.
import { useDeck } from '@/lib/phone/deck-host'
import { t } from '@/lib/i18n'
import { phoneTile } from './Setup'

export default function SetupPhone() {
  const on = useDeck().phones.some((p) => !p.local)
  return phoneTile(on ? t('On') : t('Show code'), on)
}
