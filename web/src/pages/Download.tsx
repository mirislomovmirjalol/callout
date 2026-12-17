import { useEffect, useState } from 'react'
import { Icon } from '@/components/Icon'
import { tray } from '@/components/tray/tray-store'
import { navigate } from '@/lib/router'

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

function Item({ os, note, asset, checking }: { os: string; note: string; asset?: Asset; checking: boolean }) {
  return (
    <li className="dl-row">
      <div className="tx">
        <b>{os}</b>
        <small>{asset ? `${note}, ${Math.round(asset.size / 1e6)} MB` : note}</small>
      </div>
      {asset ? (
        <a href={asset.browser_download_url} className="pill-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Icon name="download" size={18} stroke={2} /> Download
        </a>
      ) : checking ? (
        <span className="stat-note">Checking</span>
      ) : (
        <a href={RELEASES} target="_blank" rel="noreferrer" className="stat-note">See all releases</a>
      )}
    </li>
  )
}

export default function DownloadPage() {
  const latest = useLatest()
  return (
    <main className="view pg-lobby" data-tray-inert aria-label="Desktop app">
      <div className="home">
        <div className="top">
          <a
            href="/"
            className="back"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
          >
            <Icon name="chevr" size={20} style={{ transform: 'scaleX(-1)' }} />
            Back
          </a>
          <span className="grow" />
          <button type="button" className="ibtn" aria-label="Settings" onClick={() => tray.open('settings')}>
            <Icon name="sliders" size={22} />
          </button>
        </div>
        <div className="dl-body">
        <h1 className="h1">Desktop app</h1>
        <p className="note mt8" style={{ maxWidth: 380 }}>
          The app has an overlay that stays over the game, and hotkeys that work while the game has focus.
        </p>
        <ul className="stack mt24">
          {FILES.map((f) => (
            <Item
              key={f.key}
              os={f.os}
              note={f.note}
              checking={latest.state === 'checking'}
              asset={latest.state === 'ready' ? latest.assets.find((a) => f.match(a.name)) : undefined}
            />
          ))}
        </ul>
        {latest.state === 'ready' && latest.version && <p className="note mt24">Version {latest.version}</p>}
        <p className="note mt8" style={{ maxWidth: 380 }}>
          The installers are not signed yet. On Windows choose More info, then Run anyway. On a Mac, right-click the app and choose Open the first time.
        </p>
        </div>
      </div>
    </main>
  )
}
