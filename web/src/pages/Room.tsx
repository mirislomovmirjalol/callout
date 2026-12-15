import { AnimatePresence, m } from 'motion/react'
import { Keyboard, Link2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ChannelList } from '@/components/ChannelList'
import { ChannelSwitcher } from '@/components/ChannelSwitcher'
import { ControlBar } from '@/components/ControlBar'
import { InviteSheet } from '@/components/InviteSheet'
import { ReconnectBanner } from '@/components/ReconnectBanner'
import { PeerRow, SelfRow } from '@/components/RosterRows'
import { SettingsDialog } from '@/components/SettingsDialog'
import { ShortcutsDialog } from '@/components/Shortcuts'
import { useHotkeys } from '@/hooks/use-hotkeys'
import { useMediaQuery } from '@/hooks/use-media-query'
import { enter, exit, move } from '@/lib/motion'
import { createChannel, moveToChannel, sessionStore, toggleDeafen, toggleMute } from '@/lib/session'
import { ROUTE_LABEL, worstRoute } from '@/lib/stats'
import { useStore } from '@/lib/store'
import { sameList, useRenderProbe, useSelect } from '@/lib/ui-store'
import { cn } from '@/lib/utils'

/** Connection line above the space name. Own component: it re-renders on connection changes only. */
function RoomHeader({ onShortcuts }: { onShortcuts: () => void }) {
  const space = useStore(sessionStore, (s) => s.space)
  const socket = useStore(sessionStore, (s) => s.socket)
  const locked = useStore(sessionStore, (s) => s.locked)
  const count = useStore(sessionStore, (s) => s.peers.length + 1)
  const route = useStore(sessionStore, (s) => worstRoute(s.peers.map((p) => p.type)))
  const channelName = useStore(sessionStore, (s) => s.channels.find((c) => c.id === s.channel)?.name ?? 'channel')
  const online = socket === 'open'

  const parts = [online ? 'Connected' : 'Connecting…']
  if (route) parts.push(ROUTE_LABEL[route])
  parts.push(`${count} in ${channelName}`)
  if (locked) parts.push('locked')

  return (
    <header className="flex items-start justify-between gap-3 px-3 pb-3 sm:pb-6">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn('size-1.5 rounded-full transition-colors duration-300', online ? 'bg-ok' : 'animate-pulse bg-warn')}
          />
          {parts.join(' · ')}
        </p>
        <h1 className="headline mt-1.5 truncate sm:text-[3rem]" title={space}>
          {space}
        </h1>
      </div>
      <button
        type="button"
        onClick={onShortcuts}
        aria-label="Keyboard shortcuts"
        aria-keyshortcuts="?"
        title="Keyboard shortcuts (?)"
        className="mt-1 hidden size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 active:scale-[0.96] [@media(hover:hover)]:grid"
      >
        <Keyboard className="size-[18px]" />
      </button>
    </header>
  )
}

function Connection() {
  const socket = useStore(sessionStore, (s) => s.socket)
  return <AnimatePresence>{socket === 'reconnecting' && <ReconnectBanner key="reconnecting" />}</AnimatePresence>
}

/** Shown after a short beat so it never flashes while the first connections come up. */
function EmptyChannel({ onInvite }: { onInvite: () => void }) {
  const name = useStore(sessionStore, (s) => s.channels.find((c) => c.id === s.channel)?.name ?? 'this channel')
  return (
    <m.div
      key="empty"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0, transition: { ...enter, delay: 0.5 } }}
      exit={{ opacity: 0, transition: exit }}
      className="mt-3 flex items-center gap-3 rounded-xl border border-dashed border-input px-3.5 py-3.5"
    >
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full border border-dashed border-input text-muted-foreground">
        <Link2 className="size-4" />
      </span>
      <p className="min-w-0 flex-1 text-sm leading-snug text-muted-foreground">
        <span className="font-medium text-foreground">Just you in {name}.</span> Quiet in here.
      </p>
      <button
        type="button"
        onClick={onInvite}
        className="h-9 shrink-0 cursor-pointer rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background transition-[opacity,transform] duration-150 outline-none hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.96]"
      >
        Invite the squad
      </button>
    </m.div>
  )
}

function Roster({ onInvite }: { onInvite: () => void }) {
  useRenderProbe('Roster')
  const channel = useStore(sessionStore, (s) => s.channel)
  const ids = useSelect(sessionStore, (s) => s.peers.map((p) => p.id), sameList)
  const channelName = useStore(sessionStore, (s) => s.channels.find((c) => c.id === s.channel)?.name)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
  }, [])
  // Moving channel swaps the whole roster: fade the new one in. First paint is handled by the page transition.
  const swap = mounted.current

  return (
    <>
      <h2 className="sr-only">People in {channelName}</h2>
      <m.ul
        key={channel}
        initial={swap ? { opacity: 0, y: 6 } : false}
        animate={{ opacity: 1, y: 0, transition: enter }}
        className="relative flex flex-col gap-0.5"
      >
        <m.li layout="position" transition={move}>
          <SelfRow />
        </m.li>
        <AnimatePresence initial={false} mode="popLayout">
          {ids.map((id) => (
            <m.li
              key={id}
              layout="position"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: enter }}
              exit={{ opacity: 0, transition: exit }}
              transition={move}
            >
              <PeerRow id={id} />
            </m.li>
          ))}
        </AnimatePresence>
      </m.ul>
      <AnimatePresence>{ids.length === 0 && <EmptyChannel onInvite={onInvite} />}</AnimatePresence>
    </>
  )
}

export function Room() {
  useRenderProbe('Room')
  const space = useStore(sessionStore, (s) => s.space)
  const locked = useStore(sessionStore, (s) => s.locked)
  const channels = useStore(sessionStore, (s) => s.channels)
  const channel = useStore(sessionStore, (s) => s.channel)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const online = useStore(sessionStore, (s) => s.socket === 'open')
  const wide = useMediaQuery('(min-width: 640px)')
  const [invite, setInvite] = useState(false)
  const [settings, setSettings] = useState(false)
  const [shortcuts, setShortcuts] = useState(false)

  useEffect(() => {
    document.title = `${space} · Callout`
    return () => {
      document.title = 'Callout'
    }
  }, [space])

  useHotkeys(
    {
      m: toggleMute,
      d: toggleDeafen,
      '?': () => setShortcuts((v) => !v),
      ...Object.fromEntries(
        channels.slice(0, 9).map((c, i) => [String(i + 1), () => c.id !== channel && moveToChannel(c.id)]),
      ),
    },
    ['?'],
  )

  const nav = { channels, current: channel, selfId, canMove: online, onMove: moveToChannel, onCreate: createChannel }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col px-3 pt-8 pb-32 sm:max-w-[960px]">
      <RoomHeader onShortcuts={() => setShortcuts(true)} />
      <Connection />

      <div className="sm:grid sm:grid-cols-[15rem_minmax(0,1fr)] sm:items-start sm:gap-8">
        {wide && (
          <aside className="sm:sticky sm:top-8 sm:block">
            <ChannelList {...nav} />
          </aside>
        )}

        <main className="min-w-0">
          {!wide && <ChannelSwitcher {...nav} />}
          <Roster onInvite={() => setInvite(true)} />
        </main>
      </div>

      <ControlBar onInvite={() => setInvite(true)} onSettings={() => setSettings(true)} />
      <InviteSheet open={invite} onOpenChange={setInvite} space={space} locked={locked} />
      <SettingsDialog open={settings} onOpenChange={setSettings} />
      <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
    </div>
  )
}
