import '@/ui/screens/moments.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { tray } from '@/components/tray/tray-store'
import { Btn, IconButton, Info, Note, Section, Sq, ToggleRow } from '@/ui/kit'
import { useAccount } from '@/lib/account/account'
import { canRecord, clipNow, keepMoment, toggleRecording } from '@/lib/clips/clip-actions'
import { clipsStore, deleteClip, listClips, type Clip } from '@/lib/clips/clips'
import { gameStore } from '@/lib/game/game'
import { canPickFolder, CFG_FILE, connectCs2, downloadCfg, pickFolder, STEAM_PATH, useGsi } from '@/lib/game/gsi'
import { anglesOf, groupByMatch, lengthText, mapName } from '@/lib/clips/moments-core'
import { recorderStore } from '@/lib/clips/recorder'
import { useStore } from '@/lib/app/store'
import { updateSettings, useSetting } from '@/lib/app/settings'
import { lang, t } from '@/lib/i18n'

/** A Blob URL that lives as long as the component. */
function useBlobUrl(blob: Blob): string {
  const url = useMemo(() => URL.createObjectURL(blob), [blob])
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  return url
}

const fileName = (c: Clip) => `callout-${(c.title || c.kind).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${c.id.slice(0, 6)}.mp4`

function saveFile(c: Clip) {
  const url = URL.createObjectURL(c.blob)
  Object.assign(document.createElement('a'), { href: url, download: fileName(c) }).click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

function ago(at: number): string {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 60) return t('Just now')
  if (s < 3600) return t('{n} min ago', { n: Math.round(s / 60) })
  if (s < 86400) return t('{n} h ago', { n: Math.round(s / 3600) })
  return t('{n} d ago', { n: Math.round(s / 86400) })
}

function Thumb({ clip }: { clip: Clip }) {
  const url = useBlobUrl(clip.blob)
  // The cards only show the first frame; the one being watched is opened large (ClipStage).
  return <video src={`${url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
}

const PlayGlyph = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M8.5 6v12l10-6z" />
  </svg>
)

/** After the death the clip runs on for this long (the cut is 5 s before, 2 s after). */
const AFTER_DEATH = 2000

/** A clip opened large: dark, full-bleed, with glass controls. Opens from its card. Esc or Close ends it. */
function ClipStage({ clip, all, angle, setAngle, origin, onClose }: { clip: Clip; all: Clip[]; angle: string; setAngle: (id: string) => void; origin: { x: number; y: number } | null; onClose: () => void }) {
  const angles = anglesOf(all, clip.id)
  const shown = angle === clip.id ? clip : (angles.find((a) => a.id === angle) ?? clip)
  const url = useBlobUrl(shown.blob)
  const track = useRef<HTMLDivElement>(null)
  const sub = [clip.round ? t('Round {n}', { n: clip.round }) : '', lengthText(shown.ms), ago(clip.at)].filter(Boolean).join(' · ')
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const death = shown.kind === 'death' && shown.ms > 0 ? Math.max(0, Math.min(100, ((shown.ms - AFTER_DEATH) / shown.ms) * 100)) : null
  return createPortal(
    <div className="mo-stage" role="dialog" aria-label={clip.title} style={origin ? ({ '--ox': `${origin.x}px`, '--oy': `${origin.y}px` } as React.CSSProperties) : undefined}>
      <div className="mo-stage-top">
        <span className="mo-stage-t">
          <b>{clip.title}</b>
          <small>{sub}</small>
        </span>
        <IconButton icon="x" label={t('Close')} tone="glass" autoFocus onClick={onClose} />
      </div>
      <video
        key={shown.id}
        src={url}
        autoPlay
        controls
        playsInline
        loop
        onTimeUpdate={(e) => {
          const v = e.currentTarget
          if (v.duration > 0) track.current?.style.setProperty('--p', `${(v.currentTime / v.duration) * 100}%`)
        }}
      />
      <div ref={track} className="mo-track" aria-hidden="true">
        <i />
        {death !== null && <s style={{ left: `${death}%` }} />}
      </div>
      <div className="mo-stage-foot">
        {angles.length > 0 && (
          <div className="mo-clip-angles" role="group" aria-label={t('Angles')}>
            {[{ id: clip.id, name: 'Mine' }, ...angles.map((a) => ({ id: a.id, name: a.owner || 'Mate' }))].map((a) => (
              <Btn key={a.id} small tone="glass" label={a.name} aria-pressed={angle === a.id} onClick={() => setAngle(a.id)} />
            ))}
          </div>
        )}
        <Btn size="md" tone="glass" icon="star" label={clip.saved ? t('Kept') : t('Keep')} aria-pressed={!!clip.saved} onClick={() => void keepMoment(clip.id, !clip.saved)} />
        <Btn size="md" tone="glass" icon="download" label={t('Save .mp4')} onClick={() => saveFile(shown)} />
        <Btn
          size="md"
          tone="danger"
          label={t('Delete')}
          onClick={() => {
            onClose()
            void deleteClip(clip.id)
          }}
        />
      </div>
    </div>,
    document.body,
  )
}

function ClipTile({ clip, all, i }: { clip: Clip; all: Clip[]; i: number }) {
  const [playing, setPlaying] = useState(false)
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null)
  const [angle, setAngle] = useState(clip.id)
  const angles = anglesOf(all, clip.id)
  const shown = angle === clip.id ? clip : (angles.find((a) => a.id === angle) ?? clip)
  const sub = [clip.round ? t('Round {n}', { n: clip.round }) : '', ago(clip.at)].filter(Boolean).join(' · ')
  const close = () => setPlaying(false)
  return (
    <div className={`mo-clip${i >= 0 ? ' ui-rise' : ''}`} style={i >= 0 ? ({ '--i': Math.min(i, 10) } as React.CSSProperties) : undefined} data-open={playing || undefined}>
      <button
        type="button"
        className="mo-clip-thumb"
        aria-label={t('Play {title}', { title: clip.title })}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setOrigin({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
          setPlaying(!playing)
        }}
      >
        <Thumb key={shown.id} clip={shown} />
        <span className="mo-clip-tag">{mapName(clip.map)}</span>
        <span className="mo-clip-dur">{lengthText(shown.ms)}</span>
        <span className="mo-clip-play" aria-hidden="true">
          <PlayGlyph />
        </span>
      </button>
      <div className="mo-clip-meta">
        <b>{clip.title}</b>
        <small>{sub}</small>
      </div>
      {angles.length > 0 && (
        <div className="mo-clip-angles" role="group" aria-label={t('Angles')}>
          {[{ id: clip.id, name: 'Mine' }, ...angles.map((a) => ({ id: a.id, name: a.owner || 'Mate' }))].map((a) => (
            <button key={a.id} type="button" className="ui-chip mo-angle" aria-pressed={angle === a.id} onClick={() => setAngle(a.id)}>
              {a.name}
            </button>
          ))}
        </div>
      )}
      <div className="mo-clip-acts">
        <Btn size="md" tone="quiet" icon="star" label={clip.saved ? t('Kept') : t('Keep')} aria-pressed={!!clip.saved} onClick={() => void keepMoment(clip.id, !clip.saved)} />
        <Btn size="md" tone="quiet" icon="download" label={t('Save .mp4')} onClick={() => saveFile(shown)} />
        <Btn size="md" tone="danger-quiet" label={t('Delete')} onClick={() => void deleteClip(clip.id)} />
      </div>
      {playing && <ClipStage clip={clip} all={all} angle={angle} setAngle={setAngle} origin={origin} onClose={close} />}
    </div>
  )
}

/** Every death of a match, one after another at normal speed, oldest first. Esc or Close ends it. */
function DeathsReel({ list, onClose }: { list: Clip[]; onClose: () => void }) {
  const [i, setI] = useState(0)
  const c = list[i]
  const url = useBlobUrl(c.blob)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') setI((n) => Math.min(list.length - 1, n + 1))
      else if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [list.length, onClose])
  return createPortal(
    <div className="mo-stage" role="dialog" aria-label={t('All my deaths')}>
      <div className="mo-stage-top">
        <span className="mo-stage-t">
          <b>{t('Death {i} of {n}', { i: i + 1, n: list.length })}</b>
          {c.round ? <small>{t('Round {n}', { n: c.round })}</small> : null}
        </span>
        <IconButton icon="x" label={t('Close')} tone="glass" onClick={onClose} />
      </div>
      <video key={c.id} src={url} autoPlay controls playsInline onEnded={() => (i + 1 < list.length ? setI(i + 1) : onClose())} />
      <div className="mo-stage-foot">
        <Btn size="md" tone="glass" label={t('Previous')} disabled={i === 0} onClick={() => setI(i - 1)} />
        <Btn size="md" tone="glass" label={t('Next')} disabled={i + 1 >= list.length} onClick={() => setI(i + 1)} />
        <Btn size="md" tone="on-color" label={t('Close')} onClick={onClose} />
      </div>
    </div>,
    document.body,
  )
}

/** The clips in Moments: clip the last 30 seconds, then every clip by match: play, keep, switch angles, save or delete. */
export function ClipsBody() {
  const rec = useStore(recorderStore, (s) => s)
  const clips = useStore(clipsStore, (s) => s.clips)
  const auto = useSetting('autoDelete')
  const groups = useMemo(() => groupByMatch(clips.filter((c) => c.kind !== 'lineup')), [clips])
  const lineups = useMemo(() => clips.filter((c) => c.kind === 'lineup' && !c.parent), [clips])
  const [reel, setReel] = useState<Clip[] | null>(null)
  useEffect(() => void listClips(), [])
  // Tiles rise in one after another, unless a view transition is already moving the page.
  const rise = !document.documentElement.dataset.vt
  if (!canRecord()) {
    return (
      <div className="ui-empty">
        <Sq icon="record" color="var(--graphite)" size="xl" />
        <p>
          {t('Clips are made on your PC')}
          <Info about={t('Moments')} text={t('Recording needs Chrome, Edge or the desktop app on a computer.')} />
        </p>
      </div>
    )
  }
  const on = rec.state === 'on'
  let i = 0
  return (
    <div>
      {on && (
        <div className="mo-recbar">
          <Btn icon="film" label={t('Clip the last 30 seconds')} onClick={() => void clipNow()} />
        </div>
      )}
      {clips.length === 0 ? (
        <div className="ui-empty">
          <Sq icon="film" color="var(--red)" size="xl" />
          <p>
            {t('Your deaths and best rounds show up here.')}
            {auto && <Info about={t('Moments')} text={t('Keep the ones you want: the rest go when the next match starts.')} />}
          </p>
        </div>
      ) : (
        groups.map((g) => {
          const deaths = g.items.filter((c) => c.kind === 'death').sort((a, b) => a.at - b.at)
          return (
            <section key={g.match} className="mo-batch" aria-label={mapName(g.map)}>
              <div className="mo-batch-h">
                <h3 className="ui-label">
                  {mapName(g.map)} · {new Date(g.at).toLocaleDateString(lang(), { day: 'numeric', month: 'short' })}
                </h3>
                {deaths.length > 1 && <Btn small tone="quiet" label={t('Play all my deaths ({n})', { n: deaths.length })} onClick={() => setReel(deaths)} />}
              </div>
              <div className="mo-clips">
                {g.items.map((c) => (
                  <ClipTile key={c.id} clip={c} all={clips} i={rise ? i++ : -1} />
                ))}
              </div>
            </section>
          )
        })
      )}
      {lineups.length > 0 && (
        <section className="mo-batch" aria-label={t('Lineups')}>
          <div className="mo-batch-h">
            <h3 className="ui-label">
              {t('Lineups')}
              <Info about={t('Lineups')} text={t('Your phone shows the ones for your map, side and grenades in freeze time.')} />
            </h3>
          </div>
          <div className="mo-clips">
            {lineups.map((c) => (
              <ClipTile key={c.id} clip={c} all={clips} i={-1} />
            ))}
          </div>
        </section>
      )}
      {reel && <DeathsReel list={reel} onClose={() => setReel(null)} />}
    </div>
  )
}

/** The Recording tray: everything about recording and clips, and nothing else. */
export function MomentsSettingsBody() {
  const rec = useStore(recorderStore, (s) => s)
  const share = useSetting('shareAngles')
  const death = useSetting('deathReplay')
  const auto = useSetting('autoDelete')
  const again = useSetting('autoRecord')
  const on = rec.state === 'on'
  const status = rec.state === 'asking' ? t('Pick a screen') : rec.state === 'error' ? t(rec.error ?? 'Could not record') : on ? (rec.sound ? t('With game sound') : t('No game sound')) : undefined
  return (
    <div className="ui-stack">
      {canRecord() && <ToggleRow icon="record" tint="var(--red)" label={t('Record')} status={status} hint={t('Keeps the last 30 seconds. For game sound, pick Entire screen and turn on "Share system audio".')} on={on || rec.state === 'asking'} onChange={() => toggleRecording()} />}
      {canRecord() && <ToggleRow icon="replay" tint="var(--orange)" label={t('Record every time')} hint={t('Entering a room asks for your screen by itself. The browser always asks which screen: no website can skip that.')} on={again} onChange={(v) => updateSettings({ autoRecord: v })} />}
      <ToggleRow icon="phone" tint="var(--violet)" label={t('Show my death on the phone')} hint={t('Full screen at half speed, once. Tap to skip.')} on={death} onChange={(v) => updateSettings({ deathReplay: v })} />
      <ToggleRow icon="film" tint="var(--blue)" label={t("Delete clips I didn't keep")} hint={t('When the match ends. Kept clips stay.')} on={auto} onChange={(v) => updateSettings({ autoDelete: v })} />
      <ToggleRow icon="users" tint="var(--indigo)" label={t('Share my view')} hint={t('When a teammate keeps a clip, they get your screen for that moment. Needs Record on.')} on={share} onChange={(v) => updateSettings({ shareAngles: v })} />
    </div>
  )
}

/** Copy button that says what happened. */
function CopyLine({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="mo-code">
      <code>{text}</code>
      <IconButton
        tone="plain"
        icon={done ? 'check' : 'copy'}
        label={t('Copy path')}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
        }}
      />
    </div>
  )
}

function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

function Status({ connected }: { connected: boolean }) {
  const seen = useStore(gameStore, (s) => s.seenAt)
  const now = useNow(1000)
  const secs = seen ? Math.max(0, Math.round((now - seen) / 1000)) : null
  const fresh = secs !== null && secs < 30
  const text = fresh ? t('Connected') : seen ? t('Last seen {when}', { when: ago(seen).toLowerCase() }) : connected ? t('Waiting for CS2') : t('Not connected yet')
  return (
    <div className="mo-status" role="status">
      <span className="ui-dot" style={fresh ? undefined : ({ '--c': 'var(--fg-3)' } as React.CSSProperties)} aria-hidden="true" />
      <span>{text}</span>
    </div>
  )
}

/** The Counter-Strike 2 tray: connect the game. */
export function GameBody() {
  const user = useAccount((s) => s.user)
  const gsi = useGsi()
  const seen = useStore(gameStore, (s) => s.seenAt)
  if (!user) {
    return (
      <div className="ui-stack">
        <Note>
          {t('Sign in, so CS2 knows whose phone to send to.')}
        </Note>
        <Btn label={t('Sign in')} onClick={() => tray.go('signin')} />
      </div>
    )
  }
  const connected = gsi.phase === 'done' || gsi.phase === 'manual' || !!seen
  const ready = gsi.phase === 'command' || gsi.phase === 'manual'
  return (
    <div className="ui-stack" data-gap="lg">
      <div className="mo-row">
        <Status connected={connected} />
        <Info about="Counter-Strike 2" text={t('Callout learns from CS2 when you die and when you do well. It adds one small file and never touches the game itself.')} />
      </div>
      <Btn label={gsi.phase === 'working' ? t('Connecting') : connected || ready ? t('Connect again') : t('Connect CS2')} disabled={gsi.phase === 'working'} onClick={() => void connectCs2()} />
      {gsi.phase === 'error' && <Note tone="bad">{gsi.error}</Note>}
      {ready && gsi.command && (
        <Section label={gsi.copied ? t('Copied. Now:') : t('Copy this, then:')}>
          <ol className="ui-note mo-steps">
            <li>{t('Start CS2')}</li>
            <li>{t('Press Win + R, type powershell, press Enter')}</li>
            <li>{t('Paste with Ctrl + V, press Enter')}</li>
            <li>{t('Wait for Connected, then restart CS2')}</li>
          </ol>
          <CopyLine text={gsi.command} />
        </Section>
      )}
      {gsi.phase === 'done' && <Note>{t('Added {file}. Restart CS2 once.', { file: CFG_FILE })}</Note>}
      {gsi.phase === 'done' && gsi.warn && <Note className="mo-warn">{t('That folder is not named cfg. If CS2 stays quiet, pick the cfg folder.')}</Note>}
      {gsi.phase === 'manual' && <Note>{t('The file is in your downloads. Put it in the cfg folder below, then restart CS2 once.')}</Note>}
      {ready && (
        <Section
          label={
            <>
              {t('PowerShell blocked?')}
              <Info about={t('PowerShell blocked?')} text={t('Picking only works when CS2 is not under Program Files. Otherwise put the file in the folder above.')} />
            </>
          }
        >
          {canPickFolder() && <Btn tone="quiet" label={t('Pick the cfg folder')} onClick={() => void pickFolder()} />}
          <Btn tone="quiet" label={t('Download the file')} onClick={downloadCfg} />
          <CopyLine text={STEAM_PATH} />
        </Section>
      )}
    </div>
  )
}
