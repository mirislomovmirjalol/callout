// Moving to another channel shows at once (session.ts): the channel list follows the store at once, the voices follow
// the server's `moved` reply. No browser APIs, shared by the app and the tests.

interface Member {
  id: string
}
interface ChannelLike {
  id: string
  members: Member[]
}

/** Me in the target channel (and nowhere else), without waiting for the server's next snapshot. */
export function relocateSelf<C extends ChannelLike>(channels: C[], selfId: string | null, target: string): C[] {
  const me = channels.flatMap((c) => c.members).find((m) => m.id === selfId)
  if (!me) return channels
  return channels.map((c) => {
    const rest = c.members.filter((m) => m.id !== selfId)
    return { ...c, members: c.id === target ? [...rest, me] : rest }
  })
}

/** With no `moved` reply in this long, the move is undone (the server never refuses silently, so this is a bad link). */
export const MOVE_TIMEOUT_MS = 6000

/** The errors that answer a move: that channel is gone, or full. */
export const isMoveRefusal = (code: string) => code === 'channel_full' || code === 'bad_request'

/**
 * A `moved` reply arrived: the move still on its way afterwards, if any. A reply for another channel answers an
 * earlier move (two taps in a row) or a channel I just made, so the newer move keeps waiting for its own reply.
 */
export const stillMoving = (pending: string | null, moved: string): string | null => (pending !== null && pending !== moved ? pending : null)

/** The channel list as shown: the server's, with me already in the channel I am moving to. */
export function shownChannels<C extends ChannelLike>(server: C[], selfId: string | null, pending: string | null): C[] {
  return pending === null ? server : relocateSelf(server, selfId, pending)
}
