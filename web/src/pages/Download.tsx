import { ArrowLeft, Download as DownloadIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ThemeToggle } from '@/components/ThemeToggle'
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

function Row({ os, file, note }: (typeof FILES)[number]) {
  const found = useFound(file)
  return (
    <li className="flex items-center gap-4 rounded-row border bg-surface px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="display text-[1.5rem]">{os}</p>
        <p className="text-[13px] leading-snug text-muted-foreground">{note}</p>
      </div>
      {found === 'yes' ? (
        <a
          href={`/download/${file}`}
          download
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-control bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/85"
        >
          <DownloadIcon className="size-4" aria-hidden="true" /> Download
        </a>
      ) : (
        <span className="shrink-0 text-[13px] text-muted-foreground">{found === 'checking' ? 'Checking…' : 'Not on this server yet'}</span>
      )}
    </li>
  )
}

export default function DownloadPage() {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-[40rem] content-start gap-8 px-5 py-6 sm:px-8">
      <header className="flex items-center justify-between">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault()
            navigate('/')
          }}
          className="-ml-1 inline-flex items-center gap-1.5 rounded-sm px-1 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> Back
        </a>
        <ThemeToggle className="-mr-2" />
      </header>
      <div className="grid gap-3">
        <h1 className="display text-[3.5rem]">Desktop app</h1>
        <p className="max-w-[28rem] text-[17px] leading-snug text-muted-foreground">
          The app has an overlay that stays over the game, and a push-to-talk key that works while the game has focus.
        </p>
      </div>
      <ul className="grid gap-2">
        {FILES.map((f) => (
          <Row key={f.file} {...f} />
        ))}
      </ul>
    </main>
  )
}
