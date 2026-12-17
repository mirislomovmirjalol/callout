import '@/design/sound.css'
import { useRef, useState, type FormEvent } from 'react'
import { Icon } from '@/components/Icon'
import { tray, trayState } from '@/components/tray/tray-store'
import { Btn, TextField } from '@/components/tray/ui'
import { useAccount } from '@/lib/account'
import { setClubCheckDone } from '@/hooks/use-onboarding'
import { success, tap } from '@/lib/haptics'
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
} from '@/lib/places'
import { useStore } from '@/lib/store'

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

/** A tile for a saved place or a ready-made one. Tap to use it, hold (or the dots) to rename or delete a saved one. */
function Tile({ id, name, about, saved, selected, dirty }: { id: string; name: string; about: string; saved: boolean; selected: boolean; dirty: boolean }) {
  const timer = useRef(0)
  const held = useRef(false)
  const menu = () => tray.go('settings.place', { id })
  const cancel = () => window.clearTimeout(timer.current)
  return (
    <div className="ptile" data-on={selected} data-place={id}>
      <button
        type="button"
        className="pmain"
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
        <b>{name}</b>
        <small>{selected && dirty ? 'Changed' : about}</small>
      </button>
      {saved && (
        <button type="button" className="pmenu" aria-label={`Rename or delete ${name}`} onClick={menu}>
          <Dots />
        </button>
      )}
      {saved && selected && dirty && (
        <button
          type="button"
          className="pupd"
          onClick={() => {
            updateCurrentPlace()
            success()
          }}
        >
          Update
        </button>
      )}
    </div>
  )
}

/** The places: yours first, then the ready-made ones, then "Save this place". */
export function Places() {
  const places = usePlaces()
  const cur = useCurrentPlace()
  return (
    <div className="grp">
      <div className="places-h">
        <h3>Sound places</h3>
        {cur && <span>{cur.name}</span>}
      </div>
      <div className="places" role="group" aria-label="Sound places">
        {places.map((p) => (
          <Tile key={p.id} id={p.id} name={p.name} about={describePlace(p)} saved selected={cur?.id === p.id} dirty={cur?.id === p.id && cur.dirty} />
        ))}
        {PRESETS.map((p) => (
          <Tile key={p.id} id={p.id} name={p.name} about={p.about} saved={false} selected={cur?.id === p.id} dirty={cur?.id === p.id && cur.dirty} />
        ))}
        {places.length < MAX_PLACES && (
          <div className="ptile add">
            <button type="button" className="pmain" onClick={() => tray.go('settings.place', {})}>
              <Icon name="plus" size={18} />
              <b>Save this place</b>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** A name and one button: keeps the sound settings you have now. Used at the end of the mic check and in its own step. */
export function SavePlaceForm({ onSaved, autoFocus }: { onSaved?: (name: string) => void; autoFocus?: boolean }) {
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
    <form className="savebox" onSubmit={submit}>
      <h3 className="lbl">Name this place</h3>
      <TextField label="Name of this place" name="place" placeholder="Arena club" maxLength={MAX_NAME} autoComplete="off" autoCapitalize="words" enterKeyHint="done" autoFocus={autoFocus} value={name} onChange={(e) => setName(e.target.value)} />
      <Btn type="submit" label="Save this place" disabled={!name.trim()} />
      <p className="note" style={{ margin: '0 4px' }}>
        {signedIn && net ? 'Keeps your noise and mic settings. Next time you sign in on this network, they are set for you.' : 'Keeps your noise and mic settings. Tap it any time to use them again.'}
      </p>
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
    <div className="onepage">
      <form className="savebox" onSubmit={rename}>
        <h3 className="lbl">Name</h3>
        <TextField label="Name of this place" name="place" maxLength={MAX_NAME} autoComplete="off" autoCapitalize="words" enterKeyHint="done" value={name} onChange={(e) => setName(e.target.value)} />
        <Btn type="submit" label="Save name" disabled={!name.trim() || name.trim() === place.name} />
      </form>
      <p className="note">{describePlace(place)}</p>
      <Btn
        tone={armed ? 'danger' : 'quiet'}
        label={armed ? 'Tap again to delete' : 'Delete place'}
        onClick={() => {
          if (!armed) return setArmed(true)
          removeSavedPlace(place.id)
          tray.back()
        }}
      />
    </div>
  )
}
