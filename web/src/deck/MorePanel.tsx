// More tab: what is not needed mid-round. Audio, the language, and the way out to the normal app. Solo has no call: no Audio.
import { Filled, Icon } from './icons'
import { Square } from './ui'
import { select } from '@/lib/app/haptics'
import { stayInNormalApp } from '@/lib/phone/deck-optout'
import { LANGS, lang, setLang, t } from '@/lib/i18n'

const Chevron = () => <Icon name="chevr" size={20} className="chev" />

export function MorePanel({ solo, onOpen }: { solo?: boolean; onOpen: () => void }) {
  return (
    <div className="scroll more">
      <h1 className="ui-h1">{t('More')}</h1>
      <div className="ui-stack">
        {!solo && (
          <button type="button" className="ui-row" data-size="lg" onClick={() => { select(); onOpen() }}>
            <Square color="var(--indigo)">
              <Filled name="audio" size={22} />
            </Square>
            <span className="tx">
              <span>{t('Audio')}</span>
              <small>{t("Mic, talk mode, noise, each person's volume")}</small>
            </span>
            <Chevron />
          </button>
        )}
        <a className="ui-row" data-size="lg" href="/" onClick={() => stayInNormalApp()}>
          <Square color="var(--blue)">
            <Icon name="phone" size={22} sw={2} />
          </Square>
          <span className="tx">
            <span>{t('Use as a normal app')}</span>
            <small>{t('Open the full Callout on this device')}</small>
          </span>
          <Chevron />
        </a>
      </div>
      <h2 className="ui-label">{t('Language')}</h2>
      <div className="langs" role="group" aria-label={t('Language')}>
        {LANGS.map((l) => (
          <button key={l.id} type="button" className="chip" aria-pressed={lang() === l.id} lang={l.id} onClick={() => { select(); setLang(l.id) }}>
            {l.label}
          </button>
        ))}
      </div>
    </div>
  )
}
