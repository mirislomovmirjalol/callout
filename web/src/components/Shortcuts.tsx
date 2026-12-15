import { useSetting } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { usePtt } from '@/hooks/use-ptt'
import { sheetClass } from '@/components/bar-styles'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function keyLabel(code: string): string {
  if (code === 'Backquote') return '`'
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  return code
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd className={cn('inline-grid h-6 min-w-6 place-items-center rounded-sm border border-current/30 px-1.5 text-xs font-medium', className)}>
      {children}
    </kbd>
  )
}

/** The shortcut list, shared by the `?` dialog and the settings section. */
export function ShortcutList() {
  const transmitMode = useSetting('transmitMode')
  const { inPageKey } = usePtt()
  const rows: Array<{ keys: string[]; action: string; note?: string }> = [
    { keys: ['M'], action: 'Mute or unmute your mic' },
    { keys: ['D'], action: 'Deafen or undeafen' },
    { keys: [keyLabel(inPageKey)], action: 'Hold to talk', note: transmitMode === 'ptt' ? 'While this tab is focused' : 'Needs push-to-talk mode' },
    { keys: ['1', '–', '9'], action: 'Jump to channel 1 to 9' },
    { keys: ['T'], action: 'Write in the chat', note: 'Enter does the same when nothing else is focused. Esc leaves it.' },
    { keys: ['?'], action: 'Show this list' },
  ]
  return (
    <dl className="grid gap-px overflow-hidden rounded-row border bg-border">
      {rows.map((row) => (
        <div key={row.action} className="flex items-center justify-between gap-4 bg-card px-4 py-3">
          <div className="grid gap-0.5">
            <dt className="text-[15px] font-medium">{row.action}</dt>
            {row.note && <dd className="text-xs text-muted-foreground">{row.note}</dd>}
          </div>
          <dd className="flex shrink-0 items-center gap-1">
            {row.keys.map((k, i) => (k === '–' ? <span key={i} className="text-muted-foreground">–</span> : <Kbd key={i}>{k}</Kbd>))}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`gap-5 sm:max-w-[26rem] ${sheetClass}`}>
        <DialogHeader className="text-left">
          <DialogTitle className="display text-[2rem]">shortcuts</DialogTitle>
          <DialogDescription className="text-muted-foreground">Active while this tab is in front.</DialogDescription>
        </DialogHeader>
        <ShortcutList />
      </DialogContent>
    </Dialog>
  )
}
