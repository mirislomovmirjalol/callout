import { Check, Copy, Share2 } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useEffect, useState } from 'react'
import { sheetClass } from '@/components/bar-styles'
import { QrTile } from '@/components/QrTile'
import { Button } from '@/components/ui/button'
import { swapIcon } from '@/lib/motion'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface InviteSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  space: string
  locked: boolean
}

export function InviteSheet({ open, onOpenChange, space, locked }: InviteSheetProps) {
  const [copied, setCopied] = useState(false)
  const link = `${location.origin}/r/${space}`
  const canShare = typeof navigator.share === 'function'

  useEffect(() => {
    if (!open) setCopied(false)
  }, [open])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  const share = () => {
    navigator.share({ title: 'Callout', text: `Join ${space} on Callout`, url: link }).catch(() => undefined)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`gap-5 sm:max-w-[26rem] ${sheetClass}`}>
        <DialogHeader className="text-left">
          <DialogTitle className="text-[1.75rem] leading-none font-semibold tracking-[-0.035em]">invite</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Anyone with this link lands in <span className="font-medium text-foreground">{space}</span>.
            {locked && ' It has a password, so send that separately.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <input
            readOnly
            value={link}
            aria-label="Invite link"
            onClick={(e) => e.currentTarget.select()}
            className="h-11 min-w-0 flex-1 rounded-[10px] border border-input bg-transparent px-3.5 text-[13px] text-muted-foreground outline-none transition-[border-color] duration-150 focus-visible:border-foreground"
          />
          <Button onClick={copy} className="relative min-w-[6rem]" aria-live="polite">
            <AnimatePresence mode="popLayout" initial={false}>
              <m.span key={copied ? 'copied' : 'copy'} {...swapIcon} className="inline-flex items-center gap-2">
                {copied ? (
                  <>
                    <Check /> Copied
                  </>
                ) : (
                  <>
                    <Copy /> Copy
                  </>
                )}
              </m.span>
            </AnimatePresence>
          </Button>
        </div>

        <div className="grid justify-items-center gap-3 rounded-xl border bg-card px-4 py-5">
          <QrTile text={link} label={`QR code for ${link}`} className="size-44 rounded-lg" />
        </div>

        {canShare && (
          <Button variant="outline" onClick={share}>
            <Share2 /> Share…
          </Button>
        )}
      </DialogContent>
    </Dialog>
  )
}
