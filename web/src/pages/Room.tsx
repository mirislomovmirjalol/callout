import { AnimatePresence, m } from 'motion/react'
import { Link2 } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ChannelList } from '@/components/ChannelList'
import { ChannelSwitcher } from '@/components/ChannelSwitcher'
import { CHAT_INPUT_ID, ChatPanel } from '@/components/ChatPanel'
import { ClubCheckCard } from '@/components/ClubCheckCard'
import { ControlBar } from '@/components/ControlBar'
import { ReconnectBanner } from '@/components/ReconnectBanner'
import { RoomHeader } from '@/components/RoomHeader'
import { PeerRow, SelfRow } from '@/components/RosterRows'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useClubCheckDone } from '@/hooks/use-onboarding'
import { useHotkeys } from '@/hooks/use-hotkeys'
import { useMediaQuery } from '@/hooks/use-media-query'
import '@/lib/debug'
import { setChatVisible, useUnread } from '@/lib/chat'
import { enter, exit, move } from '@/lib/motion'
import { createChannel, moveToChannel, sessionStore } from '@/lib/session'
import { toggleDeafen, toggleMute } from '@/lib/session'
import { useStore } from '@/lib/store'
import { sameList, useRenderProbe, useSelect } from '@/lib/ui-store'
import { cn } from '@/lib/utils'

const SettingsDialog = lazy(() => import('@/components/SettingsDialog').then((m) => ({ default: m.SettingsDialog })))
const InviteSheet = lazy(() => import('@/components/InviteSheet').then((m) => ({ default: m.InviteSheet })))
const ShortcutsDialog = lazy(() => import('@/components/Shortcuts').then((m) => ({ default: m.ShortcutsDialog })))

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
      className="mt-2 flex flex-wrap items-center gap-3 rounded-row border border-dashed border-input px-4 py-3.5"
    >
      <Link2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-sm leading-snug text-muted-foreground">
        <span className="font-medium text-foreground">Just you in {name}.</span> Send the invite link to your squad.
      </p>
      <button
        type="button"
        onClick={onInvite}
        className="h-9 shrink-0 cursor-pointer rounded-control bg-primary px-3.5 text-[13px] font-medium text-primary-foreground hover:opacity-85"
      >
        Show QR code
      </button>
    </m.div>
  )
}

function Roster({ onInvite }: { onInvite: () => void }) {
  useRenderProbe('Roster')
  const channel = useStore(sessionStore, (s) => s.channel)
  const ids = useSelect(sessionStore, (s) => s.peers.map((p) => p.id), sameList)
  const channelName = useStore(sessionStore, (s) => s.channels.find((c) => c.id === s.channel)?.name)
  const clubDone = useClubCheckDone()
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
  }, [])
  // Moving channel swaps the whole roster: fade the new one in. First paint is handled by the page transition.
  const swap = mounted.current

  return (
    <>
      <h2 className="sr-only">People in {channelName}</h2>
      {!clubDone && <ClubCheckCard />}
      <m.ul
        key={channel}
        initial={swap ? { opacity: 0, y: 6 } : false}
        animate={{ opacity: 1, y: 0, transition: enter }}
        className="relative flex flex-col gap-1.5"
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

type Tab = 'people' | 'chat'

export function Room() {
  useRenderProbe('Room')
  const space = useStore(sessionStore, (s) => s.space)
  const locked = useStore(sessionStore, (s) => s.locked)
  const channels = useStore(sessionStore, (s) => s.channels)
  const channel = useStore(sessionStore, (s) => s.channel)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const online = useStore(sessionStore, (s) => s.socket === 'open')
  const unread = useUnread()
  const wide = useMediaQuery('(min-width: 1100px)')
  const medium = useMediaQuery('(min-width: 640px)')
  const [tab, setTab] = useState<Tab>('people')
  const [drawer, setDrawer] = useState(false)
  const [invite, setInvite] = useState(false)
  const [settings, setSettings] = useState(false)
  const [shortcuts, setShortcuts] = useState(false)
  const [opened, setOpened] = useState({ invite: false, settings: false, shortcuts: false })
  const open = (key: keyof typeof opened, set: (v: boolean) => void) => {
    setOpened((o) => ({ ...o, [key]: true }))
    set(true)
  }

  const chatVisible = wide || (medium ? drawer : tab === 'chat')
  useEffect(() => {
    setChatVisible(chatVisible)
    return () => setChatVisible(false)
  }, [chatVisible])

  useEffect(() => {
    document.title = `${space} · Callout`
    return () => {
      document.title = 'Callout'
    }
  }, [space])

  const focusChat = useCallback(() => {
    if (!wide) {
      if (medium) setDrawer(true)
      else setTab('chat')
    }
    // The panel may only just have been mounted.
    window.requestAnimationFrame(() => document.getElementById(CHAT_INPUT_ID)?.focus())
  }, [wide, medium])

  const leaveChat = useCallback(() => {
    if (!wide && medium) setDrawer(false)
    else if (!wide) setTab('people')
  }, [wide, medium])

  useHotkeys(
    {
      m: toggleMute,
      d: toggleDeafen,
      t: focusChat,
      '?': () => open('shortcuts', setShortcuts),
      ...Object.fromEntries(
        channels.slice(0, 9).map((c, i) => [String(i + 1), () => c.id !== channel && moveToChannel(c.id)]),
      ),
    },
    ['?'],
  )

  // Enter opens the chat too, but only when nothing that uses Enter has the focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (document.activeElement && document.activeElement !== document.body) return
      if (document.querySelector('[data-slot="dialog-content"]')) return
      event.preventDefault()
      focusChat()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusChat])

  const nav = { channels, current: channel, selfId, canMove: online, onMove: moveToChannel, onCreate: createChannel }
  const showInvite = () => open('invite', setInvite)

  const roster = (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4">
      <Roster onInvite={showInvite} />
    </div>
  )

  return (
    <TooltipProvider>
    <div className="flex h-dvh flex-col">
      <RoomHeader onShare={showInvite} onShortcuts={() => open('shortcuts', setShortcuts)} onChat={medium && !wide ? () => setDrawer((v) => !v) : undefined} />
      <Connection />

      <div className="relative flex min-h-0 flex-1">
        {medium && (
          <aside className="w-60 shrink-0 overflow-y-auto border-r px-3 py-4">
            <ChannelList {...nav} />
          </aside>
        )}

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!medium && (
            <div className="shrink-0 px-3 pt-3">
              <ChannelSwitcher {...nav} />
              <div role="tablist" aria-label="Room view" className="mb-1 grid grid-cols-2 rounded-control bg-raised p-1">
                {(['people', 'chat'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tab === t}
                    onClick={() => setTab(t)}
                    className={cn(
                      'flex h-10 cursor-pointer items-center justify-center gap-2 rounded-sm text-sm font-semibold transition-colors',
                      tab === t ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t === 'people' ? 'People' : 'Chat'}
                    {t === 'chat' && unread > 0 && (
                      <span className={cn('grid min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold tabular-nums', tab === 'chat' ? 'bg-background text-foreground' : 'bg-bad text-background')}>
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
          {medium || tab === 'people' ? roster : <ChatPanel className="min-h-0 flex-1" onEscape={leaveChat} />}
        </main>

        {wide && <ChatPanel className="w-[22rem] shrink-0 border-l" onEscape={() => undefined} />}
        {!wide && medium && drawer && (
          <ChatPanel
            className="absolute inset-y-0 right-0 z-20 w-[min(22rem,100%)] border-l shadow-lg"
            onEscape={leaveChat}
            onClose={() => setDrawer(false)}
          />
        )}
      </div>

      <ControlBar onSettings={() => open('settings', setSettings)} />

      <Suspense fallback={null}>
        {opened.invite && <InviteSheet open={invite} onOpenChange={setInvite} space={space} locked={locked} />}
        {opened.settings && <SettingsDialog open={settings} onOpenChange={setSettings} />}
        {opened.shortcuts && <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />}
      </Suspense>
    </div>
    </TooltipProvider>
  )
}
