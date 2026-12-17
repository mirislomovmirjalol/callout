import { usePtt } from '@/hooks/use-ptt'
import { useSetting } from '@/lib/settings'
import { cn } from '@/lib/utils'

export function keyLabel(code: string): string {
  if (code === 'Backquote') return '`'
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  return code
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cn('kbd', className)}>{children}</kbd>
}

/** The shortcut list, shared by the `?` shortcut and the settings page. */
export function ShortcutList() {
  const transmitMode = useSetting('transmitMode')
  const { inPageKey } = usePtt()
  const rows: Array<{ keys: string[]; action: string; note?: string }> = [
    { keys: ['M'], action: 'Mute or unmute your mic' },
    { keys: ['D'], action: 'Deafen or undeafen' },
    { keys: [keyLabel(inPageKey)], action: 'Hold to talk', note: transmitMode === 'ptt' ? 'While this tab is focused' : 'Needs push to talk' },
    { keys: ['1', 'to', '9'], action: 'Jump to a channel' },
    { keys: ['S'], action: 'Open the sounds' },
    { keys: ['K'], action: 'Clip the last 30 seconds', note: 'While recording' },
    { keys: ['R'], action: 'Replay the last thing said' },
    { keys: ['T'], action: 'Write in the chat', note: 'Enter does the same when nothing else is focused. Esc leaves it.' },
    { keys: ['?'], action: 'Show this list' },
    { keys: ['Esc'], action: 'Close' },
  ]
  return (
    <dl className="tilebox">
      {rows.map((row) => (
        <div key={row.action} className="row-in">
          <div className="tx">
            <dt style={{ fontSize: 16, fontWeight: 500 }}>{row.action}</dt>
            {row.note && <dd style={{ fontSize: 14, color: 'var(--text2)' }}>{row.note}</dd>}
          </div>
          <dd style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
            {row.keys.map((k, i) => (k === 'to' ? <span key={i} style={{ color: 'var(--text2)', fontSize: 12 }}>to</span> : <Kbd key={i}>{k}</Kbd>))}
          </dd>
        </div>
      ))}
    </dl>
  )
}
