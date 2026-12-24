import { t } from '@/lib/i18n'
import '@/ui/screens/cards.css'
import { forwardRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { Glyph, Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { colorVar, spaceTitle, type RoomLook } from '@/lib/room/identity'
import type { PeekPerson } from '@/lib/room/peek-core'
import { useRoomLook } from '@/lib/room/recent'
import { cn } from '@/lib/app/utils'

interface ChannelPill {
  id: string
  name: string
  count: number
  active: boolean
  full?: boolean
}

interface CardProps {
  space: string
  className?: string
  style?: CSSProperties
}

function useLook(space: string, override?: RoomLook) {
  const saved = useRoomLook(space)
  const l = override ?? saved
  return { l, style: { '--c': colorVar(l.color) } as CSSProperties }
}

const SHOWN = 4

/** Up to four overlapped circles of who is inside, then "+N". */
function PeekCircles({ people, n, size = 36 }: { people: PeekPerson[]; n: number; size?: number }) {
  if (n <= 0) return null
  const shown = people.slice(0, SHOWN)
  const more = n - shown.length
  return (
    <span className="rc-ppl" aria-hidden="true">
      {shown.map((p, i) => (
        <PersonCircle key={`${p.name}-${i}`} name={p.name} color={p.color} size={size} />
      ))}
      {more > 0 && <span className="rc-more" style={{ width: size, height: size }}>+{more}</span>}
    </span>
  )
}

interface BigProps extends CardProps {
  /** The status line under the name. */
  status: string
  people?: PeekPerson[]
  n?: number
  /** A button when given; otherwise the card only shows the room (the invite page). */
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void
  label?: string
  /** Makes room at the top right for a button that sits over the card (a squad's settings). */
  shifted?: boolean
}

/** The room on Home: one large solid card in its colour. The whole card is the button; the white pill is its visual. */
export const BigCard = forwardRef<HTMLElement, BigProps>(function BigCard({ space, status, people = [], n = 0, onClick, label, shifted, className, style }, ref) {
  const join = label ?? t('Join')
  const { l, style: s } = useLook(space)
  const inner = (
    <span className="l-home rc-home">
      <span className="rc-tile">
        <Glyph name={l.glyph} size={32} />
      </span>
      <span className="rc-top" data-shifted={shifted || undefined}>
        <PeekCircles people={people} n={n} />
      </span>
      <span className="rc-text">
        <span className="nm">{spaceTitle(space)}</span>
        <span className="st">{status}</span>
      </span>
      {onClick && <span className="rc-join">{join}</span>}
    </span>
  )
  const common = { className: cn('rcard big', onClick && 'btn-like has-join', className), 'data-col': l.color, 'data-space': space, style: { ...s, ...style } as CSSProperties }
  return onClick ? (
    <button ref={ref as React.Ref<HTMLButtonElement>} type="button" {...common} aria-label={`${spaceTitle(space)}, ${status}. ${join}`} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div ref={ref as React.Ref<HTMLDivElement>} {...common} role="group" aria-label={`${spaceTitle(space)}, ${status}`}>
      {inner}
    </div>
  )
})

/** A row on Home: a 40 px rounded square in the room's colour (the part that travels), its name and status. */
export function RoomRow({ space, status, onOpen, children }: { space: string; status: string; onOpen: (square: HTMLElement) => void; children?: ReactNode }) {
  const { l, style } = useLook(space)
  return (
    <div className="rrow">
      <button type="button" className="rr-main" aria-label={`${spaceTitle(space)}, ${status}`} onClick={(e) => onOpen(e.currentTarget.querySelector<HTMLElement>('.rcard')!)}>
        <span className="rcard sq" data-col={l.color} data-space={space} style={style}>
          <span className="l-home rc-mini">
            <Glyph name={l.glyph} size={24} />
          </span>
        </span>
        <span className="rc-rt">
          <span className="nm">{spaceTitle(space)}</span>
          <span className="st">{status}</span>
        </span>
      </button>
      {children}
    </div>
  )
}

interface HeaderProps extends CardProps {
  channels?: ChannelPill[]
  onMove?: (id: string) => void
  canMove?: boolean
  onChannels?: () => void
  onNewChannel?: () => void
  onInvite?: () => void
  /** What the invite button says: "Invite" (with a plus) for a room, "Squad" for a squad. */
  inviteLabel?: string
  /** The settings button next to Invite (the room only, not the preview). */
  onSettings?: () => void
  /** The live voice line (canvas) or any decoration that belongs at the bottom of the card. */
  children?: ReactNode
  /** The new-message pill in the lower band (components/room/ChatPeek.tsx). */
  peek?: ReactNode
  /** One channel: the sub line, such as "5 here". It opens Channels. */
  here?: string
  /** Subtitle under the name when there are no channels (the lobby). */
  sub?: string
  /** Narrow preview in a tray. */
  preview?: boolean
  /** Overrides the saved look: the New room preview. */
  look?: RoomLook
}

/**
 * The room's header card (SPEC-room-v2, Room): glyph, name and "5 here" (it opens Channels); Invite and Settings on
 * the right; the voice line along the bottom. Several channels show as pills under the name. Styles: cards.css.
 */
export const RoomHeader = forwardRef<HTMLDivElement, HeaderProps>(function RoomHeader(
  { space, channels, onMove, canMove = true, onChannels, onNewChannel, onInvite, inviteLabel, onSettings, children, peek, sub, here, preview, look, className, style },
  ref,
) {
  const { l, style: s } = useLook(space, look)
  const active = channels?.find((c) => c.active)
  const many = !!channels && channels.length > 1
  return (
    <div
      ref={ref}
      className={cn('rcard hdr', preview && 'narrow', className)}
      data-col={l.color}
      data-space={space}
      style={{ ...s, ...(preview ? { width: '100%', maxWidth: 352 } : null), ...style } as CSSProperties}
      aria-hidden={preview || undefined}
    >
      <div className="l-room">
        <div className="rc-head">
          <span className="rc-gl" aria-hidden="true">
            <Glyph name={l.glyph} size={28} />
          </span>
          <div className="rc-id">
            <h1 className="rc-name">{spaceTitle(space)}</h1>
            {many ? null : channels && channels.length === 1 ? (
              <div className="rc-sub">
                <button type="button" className="chan" aria-haspopup="dialog" aria-label={`${here ?? active?.name ?? ''}. ${t('Channels')}`} onClick={onChannels}>
                  <span>{here ?? active?.name}</span>
                </button>
              </div>
            ) : (
              sub && (
                <div className="rc-sub">
                  <span>{sub}</span>
                </div>
              )
            )}
          </div>
          {(onInvite || onSettings) && (
            <div className="rc-acts">
              {onInvite && (
                <button type="button" className="rc-glass rc-invite" onClick={onInvite}>
                  {!inviteLabel && <Icon name="plus" size={16} stroke={2.2} />}
                  {inviteLabel ?? t('Invite')}
                </button>
              )}
              {onSettings && (
                <button type="button" className="rc-glass round" aria-label={t('Settings')} aria-haspopup="dialog" onClick={onSettings}>
                  <Icon name="sliders" size={18} stroke={2} />
                </button>
              )}
            </div>
          )}
        </div>
        {many && (
          <div className="rc-chans" role="group" aria-label={t('Channels')}>
            {channels.map((c, i) => (
              <button
                key={c.id}
                type="button"
                className={c.active ? 'on' : undefined}
                aria-pressed={c.active}
                aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                disabled={!canMove || (c.full && !c.active)}
                onClick={() => onMove?.(c.id)}
              >
                <span>{c.name}</span>
                {c.count > 0 && <i>{c.count}</i>}
              </button>
            ))}
            {onNewChannel && (
              <button type="button" className="add" aria-label={t('New channel')} disabled={!canMove} onClick={onNewChannel}>
                <Icon name="plus" size={16} stroke={2} />
              </button>
            )}
          </div>
        )}
        {peek}
        {children}
      </div>
    </div>
  )
})
