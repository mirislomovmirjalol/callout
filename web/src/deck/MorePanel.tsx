// More tab: what is not needed mid-round. Chat (with its unread count), Audio, the language, and the way out to the
// normal app. Solo has no call: no Chat, no Audio.
import { Filled, Icon } from './icons'
import { select } from '@/lib/haptics'
import { stayInNormalApp } from '@/lib/deck-optout'
import { LANGS, lang, setLang, t } from '@/lib/i18n'

export function MorePanel({ unread, solo, onOpen }: { unread: number; solo?: boolean; onOpen: (tab: 'chat' | 'audio') => void }) {
  return (
    <div className="scroll more">
      <h1 className="h1">{t('More')}</h1>
      <div className="stack">
        {!solo && (
          <button type="button" className="row" onClick={() => { select(); onOpen('chat') }}>
            <Filled name="chat" size={24} />
            <span className="tx">
              {t('Chat')}
              <small>{unread > 0 ? t('{n} new', { n: unread }) : t('Message the room')}</small>
            </span>
            {unread > 0 && <span className="cnt2">{unread > 9 ? '9+' : unread}</span>}
            <Icon name="chevr" size={20} />
          </button>
        )}
        {!solo && (
          <button type="button" className="row" onClick={() => { select(); onOpen('audio') }}>
            <Filled name="audio" size={24} />
            <span className="tx">
              {t('Audio')}
              <small>{t("Mic, talk mode, noise, each person's volume")}</small>
            </span>
            <Icon name="chevr" size={20} />
          </button>
        )}
        <a className="row" href="/" onClick={() => stayInNormalApp()}>
          <Icon name="phone" size={24} />
          <span className="tx">
            {t('Use as a normal app')}
            <small>{t('Open the full Callout on this device')}</small>
          </span>
          <Icon name="chevr" size={20} />
        </a>
      </div>
      <h2 className="lbl more-lbl">{t('Language')}</h2>
      <div className="cchips" role="group" aria-label={t('Language')}>
        {LANGS.map((l) => (
          <button key={l.id} type="button" className="chip" aria-pressed={lang() === l.id} lang={l.id} onClick={() => { select(); setLang(l.id) }}>
            {l.label}
          </button>
        ))}
      </div>
    </div>
  )
}
