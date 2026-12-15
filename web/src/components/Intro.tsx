import { AnimatePresence, m } from 'motion/react'
import { PictureInPicture2, Radio } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { sheetClass } from '@/components/bar-styles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { setIntroSeen, useIntroSeen, useOnboarded } from '@/hooks/use-onboarding'
import { stepVariants } from '@/lib/motion'
import { isOverlaySupported } from '@/overlay/controller'
import { cn } from '@/lib/utils'

interface Slide {
  icon: ReactNode
  title: string
  body: ReactNode
}

function slides(): Slide[] {
  return [
    {
      icon: <Radio className="size-5" />,
      title: 'voice for the squad',
      body: 'Open a link, pick a nickname, talk. Voice goes browser to browser. The first time you join, a 10 second club check tunes your mic to the room.',
    },
    {
      icon: <PictureInPicture2 className="size-5" />,
      title: 'overlay',
      body: isOverlaySupported() ? (
        <>
          Keep who is talking on top of CS2. Set the game to <span className="font-medium text-foreground">Fullscreen Windowed</span>.
        </>
      ) : (
        <>
          On Chrome or Edge for desktop, an overlay keeps who is talking on top of CS2. Set the game to{' '}
          <span className="font-medium text-foreground">Fullscreen Windowed</span>.
        </>
      ),
    },
  ]
}

/** Two short cards on a first visit to the start page. Skippable; never shown again once finished or skipped. */
export function Intro() {
  const seen = useIntroSeen()
  const onboarded = useOnboarded()
  const [ready, setReady] = useState(false)
  const [[index, dir], setPage] = useState<[number, number]>([0, 1])
  const list = slides()

  // Wait for the page entrance to finish before a dialog lands on top of it.
  useEffect(() => {
    const id = window.setTimeout(() => setReady(true), 500)
    return () => window.clearTimeout(id)
  }, [])

  const open = ready && !seen && !onboarded
  const last = index === list.length - 1
  const slide = list[index]

  const go = (next: number) => setPage([next, next > index ? 1 : -1])

  return (
    <Dialog open={open} onOpenChange={(o) => !o && setIntroSeen()}>
      <DialogContent showCloseButton={false} onOpenAutoFocus={(e) => e.preventDefault()} className={`gap-0 sm:max-w-[26rem] ${sheetClass}`}>
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground tabular-nums">
            {index + 1} / {list.length}
          </p>
          <button
            type="button"
            onClick={setIntroSeen}
            className="-mr-2 h-9 cursor-pointer rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors duration-150 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            Skip
          </button>
        </div>

        <div className="relative mt-5 min-h-[17rem] overflow-hidden sm:min-h-[15rem]">
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <m.div key={index} custom={dir} variants={stepVariants} initial="enter" animate="center" exit="exit" className="grid content-start gap-5">
              <span className="grid size-11 place-items-center rounded-xl border bg-card" aria-hidden="true">
                {slide.icon}
              </span>
              <div className="grid gap-3">
                <DialogTitle className="text-[2rem] leading-none font-semibold tracking-[-0.035em]">{slide.title}</DialogTitle>
                <DialogDescription asChild>
                  <p className="text-[15px] leading-relaxed text-muted-foreground">{slide.body}</p>
                </DialogDescription>
              </div>
            </m.div>
          </AnimatePresence>
        </div>

        <div className="mt-2 flex items-center justify-between gap-4">
          <div className="flex gap-1.5" aria-hidden="true">
            {list.map((_, i) => (
              <span key={i} className={cn('size-1.5 rounded-full transition-colors duration-200', i === index ? 'bg-foreground' : 'bg-foreground/20')} />
            ))}
          </div>
          <div className="flex gap-2">
            {index > 0 && (
              <Button variant="ghost" onClick={() => go(index - 1)}>
                Back
              </Button>
            )}
            <Button onClick={() => (last ? setIntroSeen() : go(index + 1))}>{last ? 'Get started' : 'Next'}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
