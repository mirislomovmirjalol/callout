import { AnimatePresence, LayoutGroup, m } from 'motion/react'
import { HeadphoneOff, MicOff } from 'lucide-react'
import { useMemo } from 'react'
import { Avatar } from '@/components/Avatar'
import { MAX_CHANNELS, NewChannel } from '@/components/NewChannel'
import { enter, exit, move } from '@/lib/motion'
import { sessionStore, type ChannelView } from '@/lib/session'
import { useSelect } from '@/lib/ui-store'
import { cn } from '@/lib/utils'

export const CHANNEL_CAPACITY = 10

export interface ChannelNavProps {
  channels: ChannelView[]
  current: string
  selfId: string | null
  canMove: boolean
  onMove: (id: string) => void
  onCreate: (name: string) => void
}

/** Ids of the people speaking in your own channel, as one stable string (so only real changes re-render). */
function useSpeakingKey(): string {
  return useSelect(sessionStore, (s) => {
    const ids = s.peers.filter((p) => p.speaking).map((p) => p.id)
    if (s.localSpeaking && s.selfId) ids.push(s.selfId)
    return ids.sort().join('|')
  })
}

/** Wide layout: the TeamSpeak-style tree with everyone listed under their channel. */
export function ChannelList({ channels, current, selfId, canMove, onMove, onCreate }: ChannelNavProps) {
  const speakingKey = useSpeakingKey()
  const speaking = useMemo(() => new Set(speakingKey ? speakingKey.split('|') : []), [speakingKey])

  return (
    <nav aria-label="Channels" className="grid gap-1">
      <div className="flex items-baseline justify-between px-2.5 pb-1">
        <h2 className="label">Channels</h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          {channels.length}/{MAX_CHANNELS}
        </span>
      </div>
      <LayoutGroup id="channel-tree">
        <ul className="grid gap-0.5">
          {channels.map((channel, index) => {
            const active = channel.id === current
            const full = channel.members.length >= CHANNEL_CAPACITY && !active
            return (
              <m.li key={channel.id} layout="position" transition={move}>
                <button
                  type="button"
                  disabled={active || full || !canMove}
                  aria-current={active ? 'true' : undefined}
                  aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
                  title={full ? 'This channel is full' : active ? undefined : `Move to ${channel.name}${index < 9 ? ` (${index + 1})` : ''}`}
                  onClick={() => onMove(channel.id)}
                  className={cn(
                    'group relative isolate flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-control px-2.5 py-1.5 text-left text-[14px] transition-[background-color,color,transform] duration-150 ease-out enabled:active:scale-[0.98]',
                    active
                      ? 'cursor-default font-semibold text-foreground'
                      : 'font-medium text-muted-foreground enabled:hover:bg-raised/70 enabled:hover:text-foreground disabled:cursor-not-allowed',
                  )}
                >
                  {active && (
                    <m.span layoutId="channel-active" transition={move} aria-hidden="true" className="absolute inset-0 -z-10 rounded-control bg-raised" />
                  )}
                  <span className="truncate">{channel.name}</span>
                  {full && <span className="text-[11px] font-medium text-muted-foreground">Full</span>}
                  <span className="ml-auto flex items-center gap-2">
                    {index < 9 && !active && (
                      <kbd className="hidden rounded-sm border border-input px-1 text-[10px] leading-4 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 lg:inline">
                        {index + 1}
                      </kbd>
                    )}
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">
                      {channel.members.length > 0 ? channel.members.length : ''}
                    </span>
                  </span>
                </button>
                <ul className="mt-0.5 mb-1 grid gap-1 pl-3.5">
                  <AnimatePresence initial={false} mode="popLayout">
                    {channel.members.map((member) => {
                      const live = active && speaking.has(member.id) && !member.muted && !member.deafened
                      return (
                        <m.li
                          key={member.id}
                          layout="position"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1, transition: enter }}
                          exit={{ opacity: 0, transition: exit }}
                          transition={move}
                          className={cn(
                            'flex min-h-7 items-center gap-2 rounded-sm px-2 py-0.5 text-[13px] transition-colors duration-150',
                            live ? 'font-semibold text-foreground' : active ? 'text-foreground' : 'text-muted-foreground',
                          )}
                        >
                          <Avatar name={member.name} color={member.color} size="sm" dim={member.away && !live} layoutId={`chan-avatar-${member.id}`} className={live ? 'ring-[1.5px] ring-foreground ring-offset-1 ring-offset-background' : undefined} />
                          <span className="truncate">
                            {member.name}
                            {member.id === selfId && <span className="text-muted-foreground"> (you)</span>}
                          </span>
                          {(member.muted || member.deafened) && (
                            <span className="ml-auto text-bad">
                              {member.deafened ? (
                                <HeadphoneOff className="size-3" aria-label="Deafened" role="img" />
                              ) : (
                                <MicOff className="size-3" aria-label="Muted" role="img" />
                              )}
                            </span>
                          )}
                        </m.li>
                      )
                    })}
                  </AnimatePresence>
                </ul>
              </m.li>
            )
          })}
        </ul>
      </LayoutGroup>
      <NewChannel count={channels.length} supported={canMove} onCreate={onCreate} className="mt-1" />
    </nav>
  )
}
