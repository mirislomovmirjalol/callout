import { forwardRef, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Glyph, Icon } from '@/components/Icon'
import { colorVar, spaceTitle, type RoomLook } from '@/lib/identity'
import { useRoomLook } from '@/lib/recent'
import { cn } from '@/lib/utils'

export interface ChannelPill {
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

/** A room on Home: its glyph, name and when you were last there. Always a button. */
export const HomeCard = forwardRef<HTMLButtonElement, CardProps & { sub: string; onClick: (event: MouseEvent<HTMLButtonElement>) => void; children?: ReactNode }>(function HomeCard(
  { space, sub, onClick, className, style, children },
  ref,
) {
  const { l, style: s } = useLook(space)
  return (
    <button
      ref={ref}
      type="button"
      className={cn('rcard btn-like', className)}
      data-col={l.color}
      data-space={space}
      style={{ ...s, ...style }}
      aria-label={`${spaceTitle(space)}, ${sub}`}
      onClick={onClick}
    >
      <span className="l-home">
        <span className="g">
          <Glyph name={l.glyph} size={24} />
        </span>
        <span className="nm">{spaceTitle(space)}</span>
        <span className="st">{sub}</span>
        {children}
      </span>
    </button>
  )
})

/** The tile that sits among the room cards: same size, quiet colour. */
export function TileCard({ icon, label, onClick, ...rest }: { icon: 'link' | 'plus'; label: string; onClick: () => void } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  return (
    <button type="button" className="rcard tile-card btn-like" onClick={onClick} {...rest}>
      <span className="l-home">
        <span className="jc">
          <Icon name={icon} size={20} />
        </span>
        <span className="jl">{label}</span>
      </span>
    </button>
  )
}

interface HeaderProps extends CardProps {
  channels?: ChannelPill[]
  onMove?: (id: string) => void
  canMove?: boolean
  onChannels?: () => void
  onNewChannel?: () => void
  onInvite?: () => void
  /** What the pill says: "Invite" for a temporary room, "Squad" for a squad. */
  inviteLabel?: string
  /** The live voice line (canvas) or any decoration that belongs at the bottom of the card. */
  children?: ReactNode
  /** One channel: the sub line, such as "3 here". It opens Channels. */
  here?: string
  /** Subtitle under the name when there are no channels (the lobby). */
  sub?: string
  /** Narrow preview in a tray. */
  preview?: boolean
  /** Overrides the saved look: the New room preview. */
  look?: RoomLook
}

/** The room's header card: glyph, name, channel pills (the narrow form is one pill that opens the list), invite. */
export const RoomHeader = forwardRef<HTMLDivElement, HeaderProps>(function RoomHeader(
  { space, channels, onMove, canMove = true, onChannels, onNewChannel, onInvite, inviteLabel, children, sub, here, preview, look, className, style },
  ref,
) {
  const { l, style: s } = useLook(space, look)
  const active = channels?.find((c) => c.active)
  return (
    <div
      ref={ref}
      className={cn('rcard hdr', preview && 'narrow', className)}
      data-col={l.color}
      data-space={space}
      style={{ ...s, ...(preview ? { width: 352, '--rw2': '352px' } : null), ...style } as CSSProperties}
      aria-hidden={preview || undefined}
    >
      <div className="l-room">
        <span className="rg">
          <Glyph name={l.glyph} size={28} />
        </span>
        <h1 className="rn">{spaceTitle(space)}</h1>
        {channels && channels.length > 1 ? (
          <div className="chans" role="group" aria-label="Channels">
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
                {c.name}
                {c.count > 0 && <i className="num">{c.count}</i>}
              </button>
            ))}
            {onNewChannel && (
              <button type="button" className="add" aria-label="New channel" disabled={!canMove} onClick={onNewChannel}>
                <Icon name="plus" size={16} stroke={2} />
              </button>
            )}
          </div>
        ) : channels && channels.length === 1 ? (
          <button type="button" className="chan" aria-haspopup="dialog" aria-label={`${here ?? ''} here. Channels`} onClick={onChannels}>
            <span className="lab">{here ?? active?.name}</span>
            <Icon name="chevd" size={16} stroke={2} />
          </button>
        ) : (
          sub && <span className="rsub">{sub}</span>
        )}
        {onInvite && (
          <button type="button" className="invite" onClick={onInvite}>
            {inviteLabel ?? 'Invite'}
          </button>
        )}
        {children}
      </div>
    </div>
  )
})

export function onCardKey(e: KeyboardEvent, go: () => void) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    go()
  }
}
