import { ArrowRight, ArrowUpRight, Shuffle, Monitor, Moon, Sun, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { Avatar } from '@/components/Avatar'
import { Intro } from '@/components/Intro'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RosterPreview } from '@/components/RosterPreview'
import { updateSettings, useSetting, type ThemeChoice } from '@/lib/settings'
import { finalizeSpace, navigate, randomSpaceName, sanitizeSpace } from '@/lib/router'
import { enter, exit, move, riseIn } from '@/lib/motion'
import { removeRecent, timeAgo, useRecent } from '@/lib/recent'

const FACTS: Array<{ title: string; text: string }> = [
  { title: 'Direct.', text: 'Voice goes browser to browser. No server sits in the middle adding delay.' },
  { title: 'On your device.', text: 'Noise suppression runs locally, so it never waits on a round trip.' },
  { title: 'Club-proof.', text: 'A 10 second check sets your gate above the people next to you, or switches you to push-to-talk.' },
]

const THEMES: Array<{ value: ThemeChoice; label: string; icon: typeof Sun }> = [
  { value: 'system', label: 'System theme', icon: Monitor },
  { value: 'light', label: 'Light theme', icon: Sun },
  { value: 'dark', label: 'Dark theme', icon: Moon },
]

function ThemeToggle() {
  const theme = useSetting('theme')
  const index = Math.max(0, THEMES.findIndex((t) => t.value === theme))
  const current = THEMES[index]
  const next = THEMES[(index + 1) % THEMES.length]
  const Icon = current.icon
  return (
    <button
      type="button"
      onClick={() => updateSettings({ theme: next.value })}
      aria-label={`${current.label}. Switch to ${next.label.toLowerCase()}`}
      title={current.label}
      className="absolute top-4 right-4 grid size-10 cursor-pointer place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 active:scale-[0.96] lg:top-8 lg:right-8"
    >
      <Icon className="size-[18px]" />
    </button>
  )
}

function RecentSpaces() {
  const recent = useRecent()
  if (recent.length === 0) return null
  return (
    <section aria-labelledby="recent-title" className="grid gap-2">
      <h2 id="recent-title" className="label px-2.5">
        Recent
      </h2>
      <ul className="flex flex-col gap-0.5">
        <AnimatePresence initial={false}>
        {recent.map((r) => (
          <m.li
            key={r.space}
            layout="position"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0, transition: enter }}
            exit={{ opacity: 0, x: -8, transition: exit }}
            transition={move}
            className="group relative rounded-xl transition-colors duration-150 hover:bg-card/70"
          >
            <a
              href={`/r/${r.space}`}
              onClick={(e) => {
                e.preventDefault()
                navigate(`/r/${r.space}`)
              }}
              className="flex min-h-[3.75rem] items-center gap-3 rounded-xl px-2.5 py-2.5 pr-12 outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <Avatar name={r.space} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium tracking-[-0.01em]">{r.space}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {r.name ? `as ${r.name} · ` : ''}
                  {timeAgo(r.at)}
                </span>
              </span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-[transform,color] duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" aria-hidden="true" />
            </a>
            <button
              type="button"
              aria-label={`Remove ${r.space} from recent`}
              onClick={() => removeRecent(r.space)}
              className="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-150 outline-none group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 [@media(hover:none)]:opacity-60"
            >
              <X className="size-3.5" />
            </button>
          </m.li>
        ))}
        </AnimatePresence>
      </ul>
    </section>
  )
}

/** Accepts a pasted invite link as well as a plain name. */
function nameFromInput(value: string): string {
  const match = /\/r\/([^/?#\s]+)/i.exec(value)
  return sanitizeSpace(match ? match[1] : value)
}

export function Home() {
  const [space, setSpace] = useState(randomSpaceName)
  const recent = useRecent()
  const target = finalizeSpace(space)
  const isKnown = recent.some((r) => r.space === target)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (target) navigate(`/r/${target}`)
  }

  return (
    <main className="relative mx-auto flex min-h-dvh w-full max-w-[440px] flex-col gap-12 px-6 py-14 lg:max-w-[1040px] lg:grid lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:items-start lg:gap-20 lg:py-28">
      <ThemeToggle />
      <div className="grid content-start gap-10 lg:gap-12">
        <m.div {...riseIn(0)}>
          <h1 className="text-[2.5rem] leading-none font-semibold tracking-[-0.035em] lg:text-[3.5rem]">callout</h1>
          <p className="mt-4 max-w-[22rem] text-[17px] leading-snug text-balance text-foreground">
            Voice for your squad, built for the round you are in.
          </p>
          <p className="mt-2 max-w-[22rem] text-[15px] leading-snug text-muted-foreground">
            Open a link and talk. No account, no download.
          </p>
        </m.div>

        <m.form {...riseIn(1)} onSubmit={submit} className="grid gap-2.5">
          <Label htmlFor="space" className="label">
            Space name
          </Label>
          <div className="relative">
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-muted-foreground">
              /r/
            </span>
            <Input
              id="space"
              value={space}
              maxLength={80}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby="space-hint"
              onChange={(e) => setSpace(nameFromInput(e.target.value))}
              onFocus={(e) => e.currentTarget.select()}
              className="pr-11 pl-10"
            />
            <button
              type="button"
              onClick={() => setSpace(randomSpaceName())}
              aria-label="Suggest another name"
              title="Suggest another name"
              className="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 active:scale-[0.94]"
            >
              <Shuffle className="size-4" />
            </button>
          </div>
          <p id="space-hint" className="text-[13px] text-muted-foreground">
            {isKnown
              ? 'You have been here before. Straight back in.'
              : 'A new name makes a space. An existing one lands you with whoever is in it. You can paste an invite link too.'}
          </p>
          <Button type="submit" size="lg" disabled={!target} className="group mt-3 w-full">
            {isKnown ? 'Open space' : 'Create or join space'}
            <ArrowRight className="transition-transform duration-200 ease-out group-hover:translate-x-0.5" />
          </Button>
        </m.form>

        <m.div {...riseIn(2)}>
          <RecentSpaces />
        </m.div>
      </div>

      <m.div {...riseIn(3)} className="grid gap-10 lg:pt-2">
        <RosterPreview />
        <section aria-label="Why it is fast">
          <ul className="grid gap-3.5 border-t pt-6">
            {FACTS.map((f) => (
              <li key={f.title} className="text-[14px] leading-snug text-muted-foreground">
                <span className="font-medium text-foreground">{f.title}</span> {f.text}
              </li>
            ))}
          </ul>
          <p className="mt-6 text-xs text-muted-foreground">Up to 10 people per channel. Works in a narrow window next to the game.</p>
        </section>
      </m.div>
      <Intro />
    </main>
  )
}
