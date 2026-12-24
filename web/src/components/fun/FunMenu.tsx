// What the "+" next to the composer opens: poll, pick a player, flip a coin. There is no other menu. The sender
// makes every result (which person, which side); the server only passes it on.
import './fun.css'
import { useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { tray } from '@/components/tray/tray-store'
import { chatStore, myId } from '@/lib/room/chat'
import { t } from '@/lib/i18n'
import { sendFun, sessionStore } from '@/lib/call/session'
import { useStore } from '@/lib/app/store'
import { Sq } from '@/ui/kit'

/** The sheet's way out, so the ring is seen from its first hop. */
const SHEET_MS = 260

const random = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0] % n

function flipCoin() {
  const side = random(2) ? 'CT' : 'T'
  sendFun('coin', t('Coin flip: {side}', { side: side === 'CT' ? t('CT side') : t('T side') }), { side })
}

/** One of the people in my channel, me included. */
function pickPlayer() {
  const s = sessionStore.get()
  const me = myId()
  const people = [...s.peers.map((p) => ({ id: p.id, name: p.name })), ...(me ? [{ id: me, name: s.name }] : [])]
  if (people.length < 2) return
  const who = people[random(people.length)]
  sendFun('pick', t('Who entries? {name}', { name: who.name }), { to: who.id })
}

export default function FunMenu({ open, byKey, inTray, onClose }: { open: boolean; byKey: boolean; inTray: boolean; onClose: (refocus: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const alone = useStore(sessionStore, (s) => s.peers.length === 0)
  const messages = useStore(chatStore, (s) => s.messages)
  // One poll at a time.
  const [, tick] = useState(0)
  const running = messages.reduce((until, m) => (m.kind === 'poll' ? Math.max(until, m.d?.endsAt ?? 0) : until), 0)
  const polling = open && running > performance.now()
  useEffect(() => {
    if (!polling) return
    const id = window.setTimeout(() => tick((n) => n + 1), running - performance.now() + 50)
    return () => window.clearTimeout(id)
  }, [polling, running])

  useEffect(() => {
    if (open && byKey) box.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [open, byKey])

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      const el = e.target as Element
      if (!box.current?.contains(el) && !el.closest?.('.rm-plus')) onClose(false)
    }
    // Before the tray and the panel hear it: this Escape closes the menu only.
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose(true)
        return
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      const items = [...(box.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
      const at = items.indexOf(document.activeElement as HTMLButtonElement)
      if (at < 0) return
      e.preventDefault()
      items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', key, true)
    }
  }, [open, onClose])

  const item = (icon: IconName, color: string, label: string, disabled: boolean, run: () => void) => (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        onClose(true)
        run()
      }}
    >
      <Sq color={color}>
        <Icon name={icon} size={18} stroke={2} />
      </Sq>
      {label}
    </button>
  )

  return (
    <div ref={box} className="fun-menu" role="menu" aria-label={t('Play in the chat')} data-closed={!open || undefined} data-kb={byKey || undefined}>
      {item('poll', 'var(--blue)', t('Poll: eco or force?'), polling, () => sendFun('poll', t('Eco or force?')))}
      {item('pick', 'var(--orange)', t('Pick a player'), alone, () => {
        if (!inTray) return pickPlayer()
        tray.close()
        window.setTimeout(pickPlayer, SHEET_MS)
      })}
      {item('coin', 'var(--gold)', t('Flip a coin'), false, flipCoin)}
    </div>
  )
}
