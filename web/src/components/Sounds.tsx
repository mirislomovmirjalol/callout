import { Icon } from '@/components/Icon'
import { PillSlider } from '@/components/tray/ui'
import { colorVar, type ObjectColor } from '@/lib/identity'
import { sendSound } from '@/lib/session'
import { updateSettings, useSetting } from '@/lib/settings'
import { SOUNDS } from '@/lib/soundboard'
import { tap } from '@/lib/haptics'
import { reducedMotion } from '@/lib/spring'

function ripple(tile: HTMLElement, x?: number, y?: number) {
  if (reducedMotion()) return
  const r = tile.getBoundingClientRect()
  const px = x ?? r.left + r.width / 2
  const py = y ?? r.top + r.height / 2
  const size = Math.hypot(r.width, r.height) * 2.1
  const n = document.createElement('i')
  n.className = 'ripple'
  n.style.cssText = `left:${px - r.left}px;top:${py - r.top}px;width:${size}px;height:${size}px`
  tile.appendChild(n)
  n.animate([{ transform: 'translate(-50%,-50%) scale(0)', opacity: 0.5 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }], { duration: 640, easing: 'cubic-bezier(.2,.7,.2,1)' }).onfinish = () => n.remove()
}

/** The sounds, in the Sounds tray and in the side panel. */
export function SoundsBody() {
  const volume = useSetting('soundVolume')
  return (
    <div className="sounds">
      {/* SLOT (audio agent): <VoiceFxRow /> goes here, first thing in Sounds ("Your voice"). */}
      <p className="note sounds-note">Plays for everyone in your channel.</p>
      <div className="stiles">
        {/* SLOT (audio agent): <ReplayTile /> is the first tile of this grid. */}
        {SOUNDS.map(({ id, label, color }) => (
          <button
            key={id}
            type="button"
            className="stile"
            aria-label={label}
            onClick={(e) => {
              tap()
              ripple(e.currentTarget, e.clientX || undefined, e.clientY || undefined)
              sendSound(id)
            }}
          >
            <span className="sdot" style={{ background: colorVar(color as ObjectColor) }}>
              <Icon name={id as never} size={15} stroke={2} />
            </span>
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div className="mt">
        <PillSlider label="Volume" value={Math.round(volume * 100)} min={0} max={100} step={5} onChange={(v) => updateSettings({ soundVolume: v / 100 })} />
      </div>
    </div>
  )
}
