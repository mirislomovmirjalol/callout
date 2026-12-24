// Moments on the phone: every clip on the PC, by match. Open one to play it here; keep it or delete it; switch angles.
import './media.css'
import { useEffect, useMemo, useState } from 'react'
import { closeMoment, command, moments, openMoment, opened, requestMoments } from './client'
import { Filled, Icon } from './icons'
import { ShareClip } from './ShareClip'
import { Square } from './ui'
import { select } from '@/lib/app/haptics'
import { anglesOf, groupByMatch, lengthText, mapName } from '@/lib/clips/moments-core'
import { useStore } from '@/lib/app/store'
import { lang, t } from '@/lib/i18n'
import type { DeckClipInfo } from '@/lib/phone/deck-protocol'
import { IconButton } from '@/ui/kit'

/** What a clip is, as the colour of its square. */
const KIND_COLOR: Record<DeckClipInfo['kind'], string> = { death: 'var(--red)', moment: 'var(--gold)', manual: 'var(--blue)', lineup: 'var(--violet)' }

const day = (at: number) => new Date(at).toLocaleDateString(lang(), { day: 'numeric', month: 'short' })

function Item({ id }: { id: string }) {
  const list = useStore(moments, (s) => s.list)
  const open = useStore(opened, (s) => s)
  const clip = list.find((c) => c.id === id)
  const angles = anglesOf(list, id)
  if (!clip) return null
  const shown = open.id === id || angles.some((a) => a.id === open.id)
  const sub = [clip.round ? t('Round {n}', { n: clip.round }) : '', lengthText(clip.ms)].filter(Boolean).join(' · ')
  return (
    <div className={`mo-item${shown ? ' open' : ''}`}>
      <div className="mo-row">
        <button type="button" className="mo-main" onClick={() => { select(); shown ? closeMoment() : openMoment(id) }}>
          <Square color={KIND_COLOR[clip.kind]}>
            <Filled name="film" size={22} />
          </Square>
          <span className="tx">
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
          {clip.saved ? t('Kept') : t('Keep')}
        </button>
        <IconButton
          className="mo-del"
          tone="plain"
          label={t('Delete {title}', { title: clip.title })}
          onClick={() => {
            select()
            if (shown) closeMoment()
            moments.patch({ list: list.filter((c) => c.id !== id && c.parent !== id) })
            command({ action: 'clip_delete', args: { id } })
          }}
        >
          <Icon name="x" size={18} />
        </IconButton>
      </div>
      {shown && (
        <div className="mo-play">
          {open.url ? <SoundVideo key={open.url} src={open.url} /> : <div className="mo-load">{t('Loading…')}</div>}
          {open.url && <ShareClip url={open.url} title={clip.title} size="md" />}
          {angles.length > 0 && (
            <div className="chips" role="group" aria-label={t('Angles')}>
              {[{ id, owner: t('Mine') }, ...angles.map((a) => ({ id: a.id, owner: a.owner || t('Mate') }))].map((a) => (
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

/** One match's deaths in a row, oldest first: each is fetched from the PC when its turn comes. */
function Reel({ list, onClose }: { list: DeckClipInfo[]; onClose: () => void }) {
  const [i, setI] = useState(0)
  const open = useStore(opened, (s) => s)
  const c = list[i]
  useEffect(() => openMoment(c.id), [c.id])
  return (
    <div className="mo-reel" role="dialog" aria-label={t('All my deaths')}>
      <div className="mo-head">
        <h1 className="ui-h2">{t('Death {i} of {n}', { i: i + 1, n: list.length })}</h1>
        <IconButton label={t('Close')} onClick={() => { closeMoment(); onClose() }}>
          <Icon name="x" size={18} sw={2.2} />
        </IconButton>
      </div>
      {open.id === c.id && open.url ? (
        <video key={open.url} src={open.url} autoPlay muted playsInline controls onEnded={() => (i + 1 < list.length ? setI(i + 1) : (closeMoment(), onClose()))} />
      ) : (
        <div className="mo-load">{t('Loading…')}</div>
      )}
      <div className="mo-reel-acts">
        <button type="button" className="chip" disabled={i === 0} onClick={() => { select(); setI(i - 1) }}>{t('Previous')}</button>
        {c.round ? <span className="ui-note">{t('Round {n}', { n: c.round })}</span> : <span />}
        <button type="button" className="chip" disabled={i + 1 >= list.length} onClick={() => { select(); setI(i + 1) }}>{t('Next')}</button>
      </div>
    </div>
  )
}

function MomentsSheet({ onClose }: { onClose: () => void }) {
  const { list, loaded } = useStore(moments, (s) => s)
  const groups = useMemo(() => groupByMatch(list.filter((c) => c.kind !== 'lineup')), [list])
  const lineups = useMemo(() => list.filter((c) => c.kind === 'lineup' && !c.parent), [list])
  const [reel, setReel] = useState<DeckClipInfo[] | null>(null)
  useEffect(() => {
    requestMoments()
    return closeMoment
  }, [])
  return (
    <div className="mo" role="dialog" aria-label={t('Moments')}>
      <div className="mo-head">
        <h1 className="ui-h1">{t('Moments')}</h1>
        <IconButton label={t('Close')} onClick={onClose}>
          <Icon name="x" size={18} sw={2.2} />
        </IconButton>
      </div>
      <div className="mo-scroll">
        {!loaded && <p className="ui-note">{t('Loading…')}</p>}
        {loaded && groups.length === 0 && lineups.length === 0 && <p className="ui-note">{t('Nothing yet. Turn on Record on the PC and your deaths and best rounds show up here.')}</p>}
        {groups.map((g) => {
          const deaths = g.items.filter((c) => c.kind === 'death').sort((a, b) => a.at - b.at)
          return (
            <section key={g.match}>
              <h3 className="ui-label">
                {mapName(g.map)} · {day(g.at)}
              </h3>
              {deaths.length > 1 && (
                <button type="button" className="big mo-all" onClick={() => { select(); closeMoment(); setReel(deaths) }}>
                  <Square color="var(--red)">
                    <Filled name="film" size={22} />
                  </Square>
                  <span className="tx">
                    {t('Play all my deaths')}
                    <small>{t('{n} deaths, one after another', { n: deaths.length })}</small>
                  </span>
                </button>
              )}
              <div className="mo-list">
                {g.items.map((c) => (
                  <Item key={c.id} id={c.id} />
                ))}
              </div>
            </section>
          )
        })}
        {lineups.length > 0 && (
          <section>
            <h3 className="ui-label">{t('Lineups')}</h3>
            <div className="mo-list">
              {lineups.map((c) => (
                <Item key={c.id} id={c.id} />
              ))}
            </div>
          </section>
        )}
      </div>
      {reel && <Reel list={reel} onClose={() => setReel(null)} />}
    </div>
  )
}

/** The big row under the Clip button. */
export function MomentsEntry({ compact }: { compact?: boolean } = {}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="big" onClick={() => { select(); setOpen(true) }}>
        <Square color="var(--indigo)">
          <Filled name="film" size={22} />
        </Square>
        <span className="tx">
          {t('Moments')}
          <small>{compact ? t('Saved clips') : t('Your clips by match, keep the best')}</small>
        </span>
        <Icon name="chevr" size={20} className="chev" />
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
