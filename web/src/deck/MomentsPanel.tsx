// Moments on the phone: every clip on the PC, by match. Open one to play it here; keep it or delete it; switch angles.
import { useEffect, useMemo, useState } from 'react'
import { closeMoment, command, moments, openMoment, opened, requestMoments } from './client'
import { Filled, Icon } from './icons'
import { select } from '@/lib/haptics'
import { anglesOf, groupByMatch, lengthText, mapName } from '@/lib/moments-core'
import { useStore } from '@/lib/store'

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

function Item({ id }: { id: string }) {
  const list = useStore(moments, (s) => s.list)
  const open = useStore(opened, (s) => s)
  const clip = list.find((c) => c.id === id)
  const angles = anglesOf(list, id)
  if (!clip) return null
  const shown = open.id === id || angles.some((a) => a.id === open.id)
  const sub = [clip.round ? `Round ${clip.round}` : '', lengthText(clip.ms)].filter(Boolean).join(' · ')
  return (
    <div className={`mo-item${shown ? ' open' : ''}`}>
      <div className="mo-row">
        <button type="button" className="mo-main" onClick={() => { select(); shown ? closeMoment() : openMoment(id) }}>
          <Filled name="film" size={22} />
          <span>
            <b>{clip.title}</b>
            <small>{sub}</small>
          </span>
        </button>
        <button
          type="button"
          className="mo-keep"
          aria-pressed={clip.saved}
          onClick={() => {
            select()
            moments.patch({ list: list.map((c) => (c.id === id ? { ...c, saved: !clip.saved } : c)) })
            command({ action: 'clip_keep', args: { id, saved: !clip.saved } })
          }}
        >
          {clip.saved ? 'Kept' : 'Keep'}
        </button>
        <button
          type="button"
          className="mo-del"
          aria-label={`Delete ${clip.title}`}
          onClick={() => {
            select()
            if (shown) closeMoment()
            moments.patch({ list: list.filter((c) => c.id !== id && c.parent !== id) })
            command({ action: 'clip_delete', args: { id } })
          }}
        >
          <Icon name="x" size={18} />
        </button>
      </div>
      {shown && (
        <div className="mo-play">
          {open.url ? <SoundVideo key={open.url} src={open.url} /> : <div className="mo-load">Loading…</div>}
          {angles.length > 0 && (
            <div className="cchips" role="group" aria-label="Angles">
              {[{ id, owner: 'Mine' }, ...angles.map((a) => ({ id: a.id, owner: a.owner || 'Mate' }))].map((a) => (
                <button key={a.id} type="button" className="chip" aria-pressed={open.id === a.id} onClick={() => { select(); openMoment(a.id) }}>
                  {a.owner}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function MomentsSheet({ onClose }: { onClose: () => void }) {
  const { list, loaded } = useStore(moments, (s) => s)
  const groups = useMemo(() => groupByMatch(list), [list])
  useEffect(() => {
    requestMoments()
    return closeMoment
  }, [])
  return (
    <div className="mo" role="dialog" aria-label="Moments">
      <div className="mo-head">
        <h1 className="h2">Moments</h1>
        <button type="button" className="cx" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={20} />
        </button>
      </div>
      <div className="mo-scroll">
        {!loaded && <p className="note">Loading…</p>}
        {loaded && groups.length === 0 && <p className="note">Nothing yet. Turn on Record on the PC and your deaths and best rounds show up here.</p>}
        {groups.map((g) => (
          <section key={g.match}>
            <h3 className="lbl">
              {mapName(g.map)} · {day(g.at)}
            </h3>
            <div className="mo-list">
              {g.items.map((c) => (
                <Item key={c.id} id={c.id} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

/** The big row under the Clip button. */
export function MomentsEntry({ compact }: { compact?: boolean } = {}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={`big${compact ? '' : ' clipbtn'}`} onClick={() => { select(); setOpen(true) }}>
        <Filled name="film" size={24} />
        <span>
          Moments
          <small>{compact ? 'Saved clips' : 'Your clips by match, keep the best'}</small>
        </span>
      </button>
      {open && <MomentsSheet onClose={() => setOpen(false)} />}
    </>
  )
}

/** Plays with sound when the phone allows it (the user just tapped), else muted; the controls can unmute. */
function SoundVideo({ src }: { src: string }) {
  return (
    <video
      src={src}
      loop
      playsInline
      controls
      ref={(v) => {
        if (!v || v.dataset.tried) return
        v.dataset.tried = '1'
        v.muted = false
        v.play().catch(() => {
          v.muted = true
          void v.play().catch(() => undefined)
        })
      }}
    />
  )
}
