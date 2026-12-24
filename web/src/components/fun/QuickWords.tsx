import { sendWord } from '@/components/fun/words'
import { tray } from '@/components/tray/tray-store'
import { CHAT_WORDS } from '@/lib/room/chat-core'
import { t } from '@/lib/i18n'

/** The words in a person's tray. The tray closes, so you see yours pop. */
export default function QuickWords({ id }: { id: string }) {
  return (
    <div className="fun-wordrow" role="group" aria-label={t('Quick words')}>
      {CHAT_WORDS.map((word) => (
        <button
          key={word}
          type="button"
          onClick={() => {
            sendWord(id, word)
            tray.close()
          }}
        >
          {word}
        </button>
      ))}
    </div>
  )
}
