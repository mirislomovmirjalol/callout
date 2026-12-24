import '@/ui/screens/sounds.css'
import { ReplayTile } from '@/components/room/Replay'
import { VoiceFxRow } from '@/components/settings/VoiceFx'
import { Info, PillSlider, Sq } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { colorVar, type ObjectColor } from '@/lib/room/identity'
import { sendSound } from '@/lib/call/session'
import { updateSettings, useSetting } from '@/lib/app/settings'
import { SOUNDS } from '@/lib/audio/soundboard'
import { tap } from '@/lib/app/haptics'
import { reducedMotion } from '@/lib/app/spring'

function ripple(tile: HTMLElement, x?: number, y?: number) {
  if (reducedMotion()) return
  const r = tile.getBoundingClientRect()
  const px = x ?? r.left + r.width / 2
  const py = y ?? r.top + r.height / 2
  const size = Math.hypot(r.width, r.height) * 2.1
  const n = document.createElement('i')
  n.className = 'rm-ripple'
  n.style.cssText = `left:${px - r.left}px;top:${py - r.top}px;width:${size}px;height:${size}px`
  tile.appendChild(n)
  n.animate([{ transform: 'translate(-50%,-50%) scale(.2)', opacity: 0.16 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }], { duration: 640, easing: 'cubic-bezier(.23,1,.32,1)' }).onfinish = () => n.remove()
}

/** The sounds, in the Sounds tray and in the side panel. */
export function SoundsBody() {
  const volume = useSetting('soundVolume')
  return (
    <div className="rm-sounds">
      <VoiceFxRow />
      <div className="rm-pads">
        <div className="st-lab">
          <h3 className="ui-label">{t('Soundboard')}</h3>
          <Info text={t('Plays for everyone in your channel.')} about={t('Soundboard')} />
        </div>
        <div className="rm-tiles">
          <ReplayTile />
          {SOUNDS.map(({ id, label, color }) => (
            <button
              key={id}
              type="button"
              className="rm-tile"
              aria-label={label}
              onClick={(e) => {
                tap()
                ripple(e.currentTarget, e.clientX || undefined, e.clientY || undefined)
                sendSound(id)
              }}
            >
              <Sq icon={id as never} color={colorVar(color as ObjectColor)} />
              <span>{t(label)}</span>
            </button>
          ))}
        </div>
      </div>
      <PillSlider label={t('Volume')} value={Math.round(volume * 100)} min={0} max={100} step={5} onChange={(v) => updateSettings({ soundVolume: v / 100 })} />
    </div>
  )
}
