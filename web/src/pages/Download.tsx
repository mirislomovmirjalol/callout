import { useEffect, useState } from 'react'
import { Icon } from '@/components/Icon'
import { tray } from '@/components/tray/tray-store'
import { navigate } from '@/lib/router'

const FILES = [
  { os: 'Windows', file: 'Callout-Setup.exe', note: 'Windows 10 and 11' },
  { os: 'macOS', file: 'Callout.dmg', note: 'macOS 13 or newer' },
  { os: 'Push-to-talk helper', file: 'callout-ptt.exe', note: 'Windows, for the browser version. Lets a key work inside the game.' },
] as const

type Found = 'checking' | 'yes' | 'no'

function useFound(file: string): Found {
  const [found, setFound] = useState<Found>('checking')
  useEffect(() => {
    let cancelled = false
    fetch(`/download/${file}`, { method: 'HEAD' })
      .then((r) => {
        // The server answers unknown paths with the web app, which is HTML.
        const html = r.headers.get('content-type')?.includes('text/html')
        if (!cancelled) setFound(r.ok && !html ? 'yes' : 'no')
      })
      .catch(() => !cancelled && setFound('no'))
    return () => {
      cancelled = true
    }
  }, [file])
  return found
}

function Item({ os, file, note }: (typeof FILES)[number]) {
  const found = useFound(file)
  return (
    <li className="dl-row">
      <div className="tx">
        <b>{os}</b>
        <small>{note}</small>
      </div>
      {found === 'yes' ? (
        <a href={`/download/${file}`} download className="pill-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Icon name="download" size={18} stroke={2} /> Download
        </a>
      ) : (
        <span className="stat-note">{found === 'checking' ? 'Checking' : 'Not on this server yet'}</span>
      )}
    </li>
  )
}

export default function DownloadPage() {
  return (
    <main className="view pg-lobby" data-tray-inert aria-label="Desktop app">
      <div className="col">
        <div className="head-row">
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
          <button type="button" className="ibtn" aria-label="Settings" onClick={() => tray.open('settings')}>
            <Icon name="sliders" size={22} />
          </button>
        </div>
        <h1 className="h1 mt24">Desktop app</h1>
        <p className="note mt8" style={{ maxWidth: 380 }}>
          The app has an overlay that stays over the game, and a push-to-talk key that works while the game has focus.
        </p>
        <ul className="stack mt24">
          {FILES.map((f) => (
            <Item key={f.file} {...f} />
          ))}
        </ul>
      </div>
    </main>
  )
}
