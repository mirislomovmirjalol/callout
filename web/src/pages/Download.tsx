import { useEffect, useState } from 'react'
import { Icon } from '@/components/Icon'
import { tray } from '@/components/tray/tray-store'
import { navigate } from '@/lib/app/router'
import { Btn, IconButton, Note, Sq } from '@/ui/kit'
import '@/ui/screens/misc.css'

/** Installers come from the newest public GitHub Release (built by .github/workflows/desktop-release.yml). */
const RELEASES = 'https://github.com/mirislomovmirjalol/callout/releases'
const LATEST_API = 'https://api.github.com/repos/mirislomovmirjalol/callout/releases/latest'

const FILES = [
  { key: 'win', os: 'Windows', note: 'Windows 10 and 11', match: (n: string) => n.endsWith('.exe') },
  { key: 'mac-arm', os: 'macOS, Apple chip', note: 'M1 or newer, macOS 13 or newer', match: (n: string) => n.endsWith('arm64.dmg') },
  { key: 'mac-intel', os: 'macOS, Intel', note: 'macOS 13 or newer', match: (n: string) => n.endsWith('x86_64.dmg') },
] as const

type Asset = { name: string; browser_download_url: string; size: number }
type Latest = { state: 'checking' } | { state: 'ready'; version: string; assets: Asset[] } | { state: 'failed' }

function useLatest(): Latest {
  const [latest, setLatest] = useState<Latest>({ state: 'checking' })
  useEffect(() => {
    let cancelled = false
    fetch(LATEST_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { tag_name?: string; assets?: Asset[] }) => {
        if (cancelled) return
        setLatest({ state: 'ready', version: (j.tag_name ?? '').replace(/^desktop-v/, ''), assets: j.assets ?? [] })
      })
      .catch(() => !cancelled && setLatest({ state: 'failed' }))
    return () => {
      cancelled = true
    }
  }, [])
  return latest
}

/** The file this visitor most likely needs gets the main (white) button; the others stay quiet. */
const likelyKey: (typeof FILES)[number]['key'] = typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent) ? 'win' : 'mac-arm'

function Item({ os, note, asset, checking, primary }: { os: string; note: string; asset?: Asset; checking: boolean; primary: boolean }) {
  return (
    <li className="ui-row ms-item">
      <span className="tx">
        <b>{os}</b>
        <small>{asset ? `${note}, ${Math.round(asset.size / 1e6)} MB` : note}</small>
      </span>
      {asset ? (
        <Btn
          label="Download"
          icon="download"
          size="md"
          inline
          tone={primary ? undefined : 'quiet'}
          onClick={() => window.location.assign(asset.browser_download_url)}
        />
      ) : checking ? (
        <span className="ms-stat">Checking</span>
      ) : (
        <a href={RELEASES} target="_blank" rel="noreferrer" className="ui-link">
          See all releases
        </a>
      )}
    </li>
  )
}

export default function DownloadPage() {
  const latest = useLatest()
  return (
    <main className="view" data-tray-inert aria-label="Desktop app">
      <div className="ui-pad ms-page">
        <div className="ui-topbar">
          <a
            href="/"
            className="ui-link"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
          >
            <Icon name="chevr" size={20} className="ms-flip" />
            Back
          </a>
          <span className="ui-grow" />
          <IconButton icon="sliders" label="Settings" iconSize={22} onClick={() => tray.open('settings')} />
        </div>
        <div className="ms-col">
          <div className="ms-hero">
            <Sq icon="monitor" color="var(--blue)" size="xl" />
            <h1 className="ui-h1">Desktop app</h1>
            <Note className="ms-lede">The app has an overlay that stays over the game, and hotkeys that work while the game has focus.</Note>
          </div>
          <ul className="ui-stack ms-list">
            {FILES.map((f) => (
              <Item
                key={f.key}
                os={f.os}
                note={f.note}
                checking={latest.state === 'checking'}
                primary={f.key === likelyKey}
                asset={latest.state === 'ready' ? latest.assets.find((a) => f.match(a.name)) : undefined}
              />
            ))}
          </ul>
          {latest.state === 'ready' && latest.version && <Note small>Version {latest.version}</Note>}
          <Note small className="ms-foot">
            The installers are not signed yet. On Windows choose More info, then Run anyway. On a Mac, right-click the app and choose Open the first time.
          </Note>
        </div>
      </div>
    </main>
  )
}
