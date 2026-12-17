import '@/design/sound.css'
import '@/design/clips.css'
import { useEffect, useMemo, useState } from 'react'
import { Icon } from '@/components/Icon'
import { tray } from '@/components/tray/tray-store'
import { Btn, ToggleRow } from '@/components/tray/ui'
import { useAccount } from '@/lib/account'
import { canRecord, clipNow, keepMoment, toggleRecording } from '@/lib/clip-actions'
import { clipsStore, deleteClip, listClips, type Clip } from '@/lib/clips'
import { gameStore } from '@/lib/game'
import { canPickFolder, CFG_FILE, connectCs2, downloadCfg, pickFolder, STEAM_PATH, useGsi } from '@/lib/gsi'
import { anglesOf, groupByMatch, lengthText, mapName } from '@/lib/moments-core'
import { recorderStore } from '@/lib/recorder'
import { useStore } from '@/lib/store'
import { updateSettings, useSetting } from '@/lib/settings'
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

function Thumb({ clip, playing }: { clip: Clip; playing: boolean }) {
  const url = useBlobUrl(clip.blob)
  // Only the one being played loads fully; the others show their first frame.
  return playing ? <video src={url} autoPlay controls playsInline loop /> : <video src={`${url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
}

function ClipTile({ clip, all, i }: { clip: Clip; all: Clip[]; i: number }) {
  const [playing, setPlaying] = useState(false)
  const [angle, setAngle] = useState(clip.id)
  const angles = anglesOf(all, clip.id)
  const shown = angle === clip.id ? clip : (angles.find((a) => a.id === angle) ?? clip)
  const sub = [clip.round ? t('Round {n}', { n: clip.round }) : '', lengthText(clip.ms), ago(clip.at)].filter(Boolean).join(' · ')
  return (
    <div className={`ctile${playing ? ' playing' : ''}${i >= 0 ? ' rise' : ''}`} style={i >= 0 ? ({ '--i': Math.min(i, 10) } as React.CSSProperties) : undefined}>
      <button type="button" className="cthumb" aria-label={t('Play {title}', { title: clip.title })} onClick={() => setPlaying(!playing)}>
        <Thumb key={shown.id} clip={shown} playing={playing} />
        {!playing && <Icon name="film" size={26} />}
      </button>
      <div className="cmeta">
        <b>{clip.title}</b>
        <small>{sub}</small>
      </div>
      {angles.length > 0 && (
        <div className="cangles" role="group" aria-label="Angles">
          {[{ id: clip.id, name: 'Mine' }, ...angles.map((a) => ({ id: a.id, name: a.owner || 'Mate' }))].map((a) => (
            <button key={a.id} type="button" aria-pressed={angle === a.id} onClick={() => setAngle(a.id)}>
              {a.name}
            </button>
          ))}
        </div>
      )}
      <div className="cacts">
        <button type="button" className="keep" aria-pressed={!!clip.saved} onClick={() => void keepMoment(clip.id, !clip.saved)}>
          <Icon name="star" size={16} /> {clip.saved ? t('Kept') : t('Keep')}
        </button>
        <button type="button" onClick={() => saveFile(shown)}>
          {t('Save .mp4')}
        </button>
        <button type="button" className="del" onClick={() => void deleteClip(clip.id)}>
          {t('Delete')}
        </button>
      </div>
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
  return (
    <div className="reel" role="dialog" aria-label={t('All my deaths')}>
      <video key={c.id} src={url} autoPlay controls playsInline onEnded={() => (i + 1 < list.length ? setI(i + 1) : onClose())} />
      <div className="reel-bar">
        <span className="reel-t">
          <b>{t('Death {i} of {n}', { i: i + 1, n: list.length })}</b>
          {c.round ? <small>{t('Round {n}', { n: c.round })}</small> : null}
        </span>
        <Btn small tone="quiet" label={t('Previous')} disabled={i === 0} onClick={() => setI(i - 1)} />
        <Btn small tone="quiet" label={t('Next')} disabled={i + 1 >= list.length} onClick={() => setI(i + 1)} />
        <Btn small label={t('Close')} onClick={onClose} />
      </div>
    </div>
  )
}

/** The Clips page of Moments: clip the last 30 seconds, then every clip by match: play, keep, switch angles, save or delete. */
export function ClipsBody({ onSettings }: { onSettings: () => void }) {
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
      <div className="onepage">
        <p className="note">{t('Recording needs Chrome, Edge or the desktop app on a computer.')}</p>
      </div>
    )
  }
  const on = rec.state === 'on'
  let i = 0
  return (
    <div className="onepage">
      <div className="mo-cliprow">
        {on ? <Btn label={t('Clip the last 30 seconds')} onClick={() => void clipNow()} /> : <Btn label={t('Turn on Record')} onClick={onSettings} />}
        <p className="note">{on ? t('Recording. Press K any time to clip.') : t('Record keeps the last 30 seconds of your screen, so a great round is never lost.')}</p>
      </div>
      {clips.length === 0 ? (
        <div className="mo-empty">
          <Icon name="film" size={28} />
          <p className="note">
            {t('Your deaths and best rounds show up here.')}
            {auto ? ` ${t('Keep the ones you want: the rest go when the next match starts.')}` : ''}
          </p>
        </div>
      ) : (
        groups.map((g) => {
          const deaths = g.items.filter((c) => c.kind === 'death').sort((a, b) => a.at - b.at)
          return (
            <section key={g.match} className="cgroup" aria-label={mapName(g.map)}>
              <div className="cg-head">
                <h3 className="lbl">
                  {mapName(g.map)} · {new Date(g.at).toLocaleDateString(lang(), { day: 'numeric', month: 'short' })}
                </h3>
                {deaths.length > 1 && <Btn small tone="quiet" label={t('Play all my deaths ({n})', { n: deaths.length })} onClick={() => setReel(deaths)} />}
              </div>
              <div className="cgrid">
                {g.items.map((c) => (
                  <ClipTile key={c.id} clip={c} all={clips} i={rise ? i++ : -1} />
                ))}
              </div>
            </section>
          )
        })
      )}
      {lineups.length > 0 && (
        <section className="cgroup" aria-label={t('Lineups')}>
          <h3 className="lbl">{t('Lineups')}</h3>
          <p className="note">{t('Your phone shows the ones for your map, side and grenades in freeze time.')}</p>
          <div className="cgrid">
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

/** Settings > Moments: everything about recording and clips, and nothing else. */
export function MomentsSettingsBody() {
  const rec = useStore(recorderStore, (s) => s)
  const share = useSetting('shareAngles')
  const death = useSetting('deathReplay')
  const auto = useSetting('autoDelete')
  const on = rec.state === 'on'
  const hint = rec.state === 'asking' ? 'Pick your game screen' : rec.state === 'error' ? (rec.error ?? 'Could not record') : on ? (rec.sound ? 'Keeping the last 30 seconds, with sound' : 'No game sound: stop, then pick Entire screen and turn on "Share system audio"') : 'Pick Entire screen and turn on "Share system audio" for game sound'
  return (
    <div className="onepage">
      <div className="stack">
        {canRecord() && <ToggleRow icon="record" label="Record" hint={hint} on={on || rec.state === 'asking'} onChange={() => toggleRecording()} />}
        <ToggleRow label="Show my death on the phone" hint="Full screen at half speed, once. Tap to skip." on={death} onChange={(v) => updateSettings({ deathReplay: v })} />
        <ToggleRow label="Delete clips I didn't keep" hint={auto ? 'When the match ends. Kept clips stay.' : 'Off: every clip stays until you delete it.'} on={auto} onChange={(v) => updateSettings({ autoDelete: v })} />
        <ToggleRow label="Share my view when a teammate keeps a clip" hint="They get your screen for that moment. Needs Record on." on={share} onChange={(v) => updateSettings({ shareAngles: v })} />
      </div>
    </div>
  )
}

/** Copy button that says what happened. */
function CopyLine({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="pathline">
      <code>{text}</code>
      <button
        type="button"
        aria-label="Copy path"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
        }}
      >
        <Icon name={done ? 'check' : 'copy'} size={18} />
      </button>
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

export function Status({ connected }: { connected: boolean }) {
  const seen = useStore(gameStore, (s) => s.seenAt)
  const now = useNow(1000)
  const secs = seen ? Math.max(0, Math.round((now - seen) / 1000)) : null
  const fresh = secs !== null && secs < 30
  const text = fresh ? `Connected, last seen ${secs} s ago` : seen ? `Last seen ${secs! < 90 ? `${secs} s` : `${Math.round(secs! / 60)} min`} ago` : connected ? 'Waiting for CS2' : 'Not connected yet'
  return (
    <div className="saved-ok" role="status">
      <span className={`sdot${fresh ? ' on' : ''}`} aria-hidden="true" />
      <span>{text}</span>
    </div>
  )
}

/** Moments > Settings: connect CS2. */
export function GameBody() {
  const user = useAccount((s) => s.user)
  const gsi = useGsi()
  const seen = useStore(gameStore, (s) => s.seenAt)
  if (!user) {
    return (
      <div className="onepage">
        <p className="note">Sign in first, so the game knows whose account to send to.</p>
        <Btn label="Sign in" onClick={() => tray.go('signin')} />
      </div>
    )
  }
  const connected = gsi.phase === 'done' || gsi.phase === 'manual' || !!seen
  const ready = gsi.phase === 'command' || gsi.phase === 'manual'
  return (
    <div className="onepage">
      <p className="note">Callout learns from CS2 when you die and when you do well. It adds one small file and never touches the game itself.</p>
      <Status connected={connected} />
      <Btn label={gsi.phase === 'working' ? 'Connecting' : connected || ready ? 'Connect again' : 'Connect CS2'} disabled={gsi.phase === 'working'} onClick={() => void connectCs2()} />
      {gsi.phase === 'error' && <p className="note bad">{gsi.error}</p>}
      {ready && gsi.command && (
        <div className="grp">
          <h3 className="lbl">{gsi.copied ? 'Copied. Now:' : 'Copy this, then:'}</h3>
          <ol className="note" style={{ margin: '0 4px 8px', paddingLeft: 18 }}>
            <li>Start CS2 (it helps find the game)</li>
            <li>Press Win + R, type powershell, press Enter</li>
            <li>Paste with Ctrl + V, press Enter</li>
            <li>Wait for Connected below, then restart CS2</li>
          </ol>
          <CopyLine text={gsi.command} />
          <p className="note" style={{ margin: '0 4px' }}>It finds CS2 through Steam and writes {CFG_FILE}. Nothing else.</p>
        </div>
      )}
      {gsi.phase === 'done' && <p className="note">Added {CFG_FILE}. Restart CS2 once.</p>}
      {gsi.phase === 'done' && gsi.warn && <p className="note warn">That folder is not named cfg. If CS2 stays quiet, pick the cfg folder.</p>}
      {gsi.phase === 'manual' && <p className="note">The file is in your downloads. Put it in the cfg folder below, then restart CS2 once.</p>}
      {ready && (
        <div className="grp">
          <h3 className="lbl">PowerShell blocked?</h3>
          {canPickFolder() && <Btn tone="quiet" label="Pick the cfg folder" onClick={() => void pickFolder()} />}
          <Btn tone="quiet" label="Download the file" onClick={downloadCfg} />
          <CopyLine text={STEAM_PATH} />
          <p className="note" style={{ margin: '0 4px' }}>Picking only works when CS2 is not under Program Files. Otherwise put the file in the folder above.</p>
        </div>
      )}
    </div>
  )
}
