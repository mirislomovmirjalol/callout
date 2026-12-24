import '@/ui/screens/settings.css'
import { useRef, useState, type FormEvent } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { tray, trayState } from '@/components/tray/tray-store'
import { Label } from '@/components/settings/settings-parts'
import { Btn, Sq, TextField } from '@/components/tray/ui'
import { t } from '@/lib/i18n'
import { useAccount } from '@/lib/account/account'
import { setClubCheckDone } from '@/hooks/use-onboarding'
import { success, tap } from '@/lib/app/haptics'
import {
  applyPlace,
  describePlace,
  MAX_NAME,
  MAX_PLACES,
  placesStore,
  PRESETS,
  removeSavedPlace,
  renameSavedPlace,
  saveCurrentPlace,
  updateCurrentPlace,
  useCurrentPlace,
  usePlaces,
} from '@/lib/audio/places'
import type { SoundSettings } from '@/lib/audio/places-core'
import { useStore } from '@/lib/app/store'

const HOLD_MS = 480

function Dots() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5.5" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="18.5" cy="12" r="1.7" />
    </svg>
  )
}

const FILTER_NAME: Record<string, string> = { off: 'No filter', browser: 'Browser filter', rnnoise: 'AI filter', gtcrn: 'Max filter' }
const PRESET_LOOK: Record<string, { icon: IconName; tint: string }> = {
  'preset:quiet': { icon: 'moonl', tint: 'var(--indigo)' },
  'preset:loud': { icon: 'users', tint: 'var(--orange)' },
  'preset:delay': { icon: 'wave', tint: 'var(--green)' },
}

/** The line under a place's name: its filter, and what else it switches on ("Max filter, Only my voice"). */
function hint(s: Partial<SoundSettings>): string {
  return [s.suppression && t(FILTER_NAME[s.suppression]), s.onlyMe && t('Only my voice'), s.instantGate && t('Instant gate')].filter(Boolean).join(', ')
}

/** A tile for a saved place or a ready-made one. Tap to use it, hold (or the dots) to rename or delete a saved one. */
function Tile({ id, name, about, saved, selected, dirty }: { id: string; name: string; about: string; saved: boolean; selected: boolean; dirty: boolean }) {
  const timer = useRef(0)
  const held = useRef(false)
  const menu = () => tray.go('settings.place', { id })
  const cancel = () => window.clearTimeout(timer.current)
  const look = PRESET_LOOK[id] ?? { icon: 'star' as IconName, tint: 'var(--blue)' }
  return (
    <div className="st-place" data-on={selected} data-place={id}>
      <button
        type="button"
        className="st-place-main"
        aria-pressed={selected}
        onClick={() => {
          if (held.current) return void (held.current = false)
          tap()
          applyPlace(id)
        }}
        onPointerDown={() => {
          if (!saved) return
          held.current = false
          cancel()
          timer.current = window.setTimeout(() => {
            held.current = true
            menu()
          }, HOLD_MS)
        }}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onContextMenu={(e) => saved && e.preventDefault()}
      >
        <Sq icon={look.icon} color={look.tint} />
        <span className="tx">
          <b>{name}</b>
          <small>{about}</small>
        </span>
      </button>
      {saved && selected && dirty && (
        <button
          type="button"
          className="st-place-upd"
          onClick={() => {
            updateCurrentPlace()
            success()
          }}
        >
          {t('Update')}
        </button>
      )}
      {saved && (
        <button type="button" className="st-place-menu" aria-label={t('Rename or delete {name}', { name })} onClick={menu}>
          <Dots />
        </button>
      )}
    </div>
  )
}

/** The places as tiles: yours first, then the ready-made ones, then "Save this place". */
export function Places() {
  const places = usePlaces()
  const cur = useCurrentPlace()
  return (
    <div className="st-places" role="group" aria-label={t('Sound place')} data-nodrag>
      {places.map((p) => (
        <Tile key={p.id} id={p.id} name={p.name} about={hint(p)} saved selected={cur?.id === p.id} dirty={cur?.id === p.id && cur.dirty} />
      ))}
      {PRESETS.map((p) => (
        <Tile key={p.id} id={p.id} name={t(p.name)} about={hint(p.set)} saved={false} selected={cur?.id === p.id} dirty={cur?.id === p.id && cur.dirty} />
      ))}
      {places.length < MAX_PLACES && (
        <div className="st-place" data-add>
          <button type="button" className="st-place-main" onClick={() => tray.go('settings.place', {})}>
            <Icon name="plus" size={20} />
            <span>{t('Save this place')}</span>
          </button>
        </div>
      )}
    </div>
  )
}

/** A name and one button: keeps the sound settings you have now. Used at the end of the mic check and in its own step. */
function SavePlaceForm({ onSaved, autoFocus }: { onSaved?: (name: string) => void; autoFocus?: boolean }) {
  const [name, setName] = useState('')
  const signedIn = useAccount((s) => !!s.user)
  const net = useStore(placesStore, (s) => s.here)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const saved = saveCurrentPlace(name)
    if (!saved) return
    success()
    onSaved?.(saved.name)
  }
  return (
    <form className="st-save" onSubmit={submit}>
      <h3 className="ui-label">{t('Name this place')}</h3>
      <TextField label={t('Name of this place')} name="place" placeholder={t('Arena club')} maxLength={MAX_NAME} autoComplete="off" autoCapitalize="words" enterKeyHint="done" autoFocus={autoFocus} value={name} onChange={(e) => setName(e.target.value)} />
      <Btn type="submit" label={t('Save this place')} disabled={!name.trim()} />
      {signedIn && net && <p className="st-note">{t('Next time you sign in on this network, they are set for you.')}</p>}
    </form>
  )
}

/** The step behind a tile's dots, and behind "Save this place": no id means a new place. */
export function PlaceBody({ id }: { id?: string }) {
  const places = usePlaces()
  const place = id ? places.find((p) => p.id === id) : undefined
  const [name, setName] = useState(place?.name ?? '')
  const [armed, setArmed] = useState(false)
  if (!id) {
    return (
      <SavePlaceForm
        autoFocus
        onSaved={() => {
          setClubCheckDone()
          if (trayState.get().depth > 1) tray.back()
          else tray.close()
        }}
      />
    )
  }
  if (!place) return null
  const rename = (e: FormEvent) => {
    e.preventDefault()
    renameSavedPlace(place.id, name)
    success()
    tray.back()
  }
  return (
    <div className="st-page">
      <form className="st-save" onSubmit={rename}>
        <Label title="Name" info={describePlace(place)} />
        <TextField label={t('Name of this place')} name="place" maxLength={MAX_NAME} autoComplete="off" autoCapitalize="words" enterKeyHint="done" value={name} onChange={(e) => setName(e.target.value)} />
        <Btn type="submit" label={t('Save name')} disabled={!name.trim() || name.trim() === place.name} />
      </form>
      <Btn
        tone={armed ? 'danger' : 'quiet'}
        label={armed ? t('Tap again to delete') : t('Delete place')}
        onClick={() => {
          if (!armed) return setArmed(true)
          removeSavedPlace(place.id)
          tray.back()
        }}
      />
    </div>
  )
}
