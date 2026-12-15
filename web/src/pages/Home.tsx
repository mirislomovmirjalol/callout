import { ArrowUpRight, X } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { RosterPreview } from '@/components/RosterPreview'
import { ThemeToggle } from '@/components/ThemeToggle'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { startJoin } from '@/lib/join'
import { addRecent, removeRecent, timeAgo, useRecent } from '@/lib/recent'
import { navigate, randomSpaceName, sanitizeSpace } from '@/lib/router'
import { updateSettings, useSetting } from '@/lib/settings'
import { appLink } from '@/lib/app-link'
import { personColor } from '@/lib/person'

/** Accepts a pasted invite link as well as a plain name. */
function nameFromInput(value: string): string {
  const match = /\/r\/([^/?#\s]+)/i.exec(value)
  return sanitizeSpace(match ? match[1] : value)
}

/** A stable colour per space name, so the recent list is easy to scan. */
const spaceColor = (space: string) => [...space].reduce((n, c) => n + c.charCodeAt(0), 0)

function Wordmark() {
  return <p className="display text-[1.75rem]">Callout</p>
}

export function Home() {
  const nickname = useSetting('nickname')
  const recent = useRecent()
  const [target, setTarget] = useState('')
  const [hint, setHint] = useState(false)
  const nameField = useRef<HTMLInputElement>(null)

  /** Runs inside the click: the call code creates the AudioContext right here, then the page follows. */
  const enter = (space: string, as = nickname) => {
    const name = as.trim()
    if (!name) {
      setHint(true)
      nameField.current?.focus()
      return
    }
    updateSettings({ nickname: name })
    addRecent(space, name)
    startJoin(space, name)
    navigate(`/r/${space}`)
  }

  const submitLink = (event: FormEvent) => {
    event.preventDefault()
    const space = nameFromInput(target).replace(/^-+/, '')
    if (space) enter(space)
    else document.getElementById('link')?.focus()
  }

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-[1120px] content-start gap-12 px-5 py-6 sm:px-8 lg:content-center lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-center lg:gap-20">
      <div className="grid content-start gap-9 lg:py-10">
        <header className="flex items-center justify-between lg:-mb-2">
          <Wordmark />
          <ThemeToggle className="-mr-2" />
        </header>

        <div className="grid gap-3">
          <h1 className="display text-[3.5rem] text-balance sm:text-[4.5rem]">Talk to your squad</h1>
          <p className="max-w-[24rem] text-[17px] leading-snug text-muted-foreground">
            Voice goes straight from browser to browser. No account, no download.
          </p>
        </div>

        <div className="grid gap-3">
          <div className="grid gap-2">
            <Label htmlFor="nickname" className="label">
              Nickname
            </Label>
            <Input
              id="nickname"
              ref={nameField}
              value={nickname}
              maxLength={24}
              autoComplete="nickname"
              placeholder="Your nickname"
              aria-describedby={hint ? 'nickname-hint' : undefined}
              aria-invalid={hint && nickname.trim() === ''}
              onChange={(e) => {
                updateSettings({ nickname: e.target.value })
                if (e.target.value.trim()) setHint(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  enter(randomSpaceName())
                }
              }}
            />
            {hint && nickname.trim() === '' && (
              <p id="nickname-hint" role="status" className="text-[13px] text-bad">
                Type a nickname first, so the squad knows who is who.
              </p>
            )}
          </div>
          <Button size="lg" className="h-14 w-full text-base" onClick={() => enter(randomSpaceName())}>
            Start a squad
          </Button>
        </div>

        <form onSubmit={submitLink} className="grid gap-2">
          <Label htmlFor="link" className="label">
            Have a link or a name?
          </Label>
          <div className="flex gap-2">
            <Input
              id="link"
              value={target}
              maxLength={120}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="squad-k4m or paste an invite link"
              onChange={(e) => setTarget(e.target.value)}
            />
            <Button type="submit" variant="outline" className="h-11 px-5">
              Join
            </Button>
          </div>
        </form>

        {recent.length > 0 && (
          <section aria-labelledby="recent-title" className="grid gap-2">
            <h2 id="recent-title" className="label">
              Recent
            </h2>
            <ul className="grid gap-1">
              {recent.map((r) => (
                <li key={r.space} className="group relative">
                  <button
                    type="button"
                    onClick={() => enter(r.space, nickname.trim() ? nickname : r.name)}
                    className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-row border bg-surface py-2 pr-12 pl-4 text-left transition-colors duration-150 hover:bg-raised"
                  >
                    <span aria-hidden="true" className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: personColor(spaceColor(r.space)) }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">{r.space}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {r.name ? `as ${r.name} · ` : ''}
                        {timeAgo(r.at)}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${r.space} from recent`}
                    onClick={() => removeRecent(r.space)}
                    className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-control text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-150 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background hover:text-foreground [@media(hover:none)]:opacity-70"
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">
          <a
            href="/download"
            onClick={(e) => {
              e.preventDefault()
              navigate('/download')
            }}
            className="rounded-sm underline-offset-4 hover:text-foreground hover:underline"
          >
            Get the desktop app
          </a>
          <a href={appLink(nameFromInput(target))} className="inline-flex items-center gap-0.5 rounded-sm underline-offset-4 hover:text-foreground hover:underline">
            Open in app <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </a>
        </p>
      </div>

      <div className="lg:py-10">
        <RosterPreview big />
        <p className="mt-6 max-w-[26rem] text-sm leading-snug text-muted-foreground">
          Everyone gets a colour. When someone talks, you see who by the colour, without reading.
        </p>
      </div>
    </main>
  )
}
