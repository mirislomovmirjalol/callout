// The squad's game state: what my PC tells the room, and what the teammates' PCs tell mine.
// The room server only relays it (about 3 a second per PC) and keeps nothing.
import { gameStore } from './game'
import type { GamePos, SquadMember } from './game-types'
import type { ServerMessage, SquadGameShare } from './protocol'
import { sendDeck, setRoomGameHandler, sessionStore } from './session'
import { createStore } from './store'
import { pushTrail } from './trail'

const SEND_GAP = 334 // at most 3 a second
const FRESH_MS = 10_000 // my game data is live while it is this young
const DROP_MS = 15_000 // a teammate who has been silent this long is gone

interface Heard {
  m: SquadMember
}

const heard = new Map<string, Heard>()
/** Changes whenever the list of teammates does. */
export const squadStore = createStore<{ n: number }>({ n: 0 })
const bump = () => squadStore.patch({ n: squadStore.get().n + 1 })

function member(id: string) {
  return sessionStore.get().channels.flatMap((c) => c.members).find((x) => x.id === id)
}

// ---- receive --------------------------------------------------------------------------------

function onShare(msg: Extract<ServerMessage, { t: 'game' }>) {
  if (!msg || typeof msg.from !== 'string' || !msg.me || msg.from === sessionStore.get().selfId) return
  const now = Date.now()
  const known = heard.get(msg.from)
  const who = member(msg.from)
  const prev = known?.m
  // A new round (the sender is alive again after being dead) starts a fresh trail.
  let trail = prev && !(msg.me.alive && !prev.alive) ? prev.trail : []
  const pos = msg.pos && [msg.pos.x, msg.pos.y, msg.pos.z, msg.pos.yaw].every(Number.isFinite) ? msg.pos : null
  // The sender's clock is not mine: stamp samples with my own time so the replay window is mine.
  if (pos) trail = pushTrail(trail, { ...pos, at: now })
  let diedAt = prev?.diedAt ?? null
  if (msg.me.alive) diedAt = null
  else if (prev?.alive) diedAt = trail[trail.length - 1] ?? null
  heard.set(msg.from, {
    m: {
      id: msg.from,
      name: who?.name ?? prev?.name ?? 'Teammate',
      color: who?.color ?? prev?.color ?? 0,
      me: false,
      team: msg.me.team,
      alive: msg.me.alive,
      health: msg.me.health,
      money: msg.me.money,
      primary: msg.me.primary,
      trail,
      diedAt,
      seen: now,
    },
  })
  bump()
}

/** Me first, then the teammates who were heard in the last 15 s. Drops the silent ones. */
export function squadMembers(): SquadMember[] {
  const now = Date.now()
  let dropped = false
  for (const [id, h] of heard) {
    if (now - h.m.seen > DROP_MS) {
      heard.delete(id)
      dropped = true
    }
  }
  if (dropped) bump()
  const out: SquadMember[] = []
  const g = gameStore.get()
  const s = sessionStore.get()
  if (g.live && g.seenAt && now - g.seenAt < DROP_MS) {
    const self = s.selfId ? member(s.selfId) : undefined
    out.push({
      id: s.selfId ?? 'me',
      name: self?.name ?? s.name ?? 'Me',
      color: self?.color ?? 0,
      me: true,
      team: g.live.team,
      alive: g.live.alive,
      health: g.live.health,
      money: g.live.money,
      primary: g.live.primary,
      trail: g.trail,
      diedAt: g.live.alive ? null : g.diedAt,
      seen: g.seenAt,
    })
  }
  for (const h of heard.values()) out.push(h.m)
  return out
}

// ---- send -----------------------------------------------------------------------------------

let lastSend = 0
let timer = 0

function share(): SquadGameShare | null {
  const { live, pos, seenAt } = gameStore.get()
  if (!live || !live.map || live.phase === '' || live.phase === 'gameover' || Date.now() - seenAt > FRESH_MS) return null
  const fresh = pos && Date.now() - pos.at < FRESH_MS ? pos : null
  const p: GamePos | null = live.alive ? fresh : null
  return {
    me: { team: live.team, alive: live.alive, health: live.health, money: live.money, primary: live.primary },
    pos: p ? { x: p.x, y: p.y, z: p.z, yaw: p.yaw, at: p.at } : null,
  }
}

function flush() {
  timer = 0
  if (sessionStore.get().phase !== 'room') return
  const body = share()
  if (!body) return
  lastSend = performance.now()
  sendDeck({ t: 'game', ...body })
}

function schedule() {
  if (timer || sessionStore.get().phase !== 'room') return
  timer = window.setTimeout(flush, Math.max(0, SEND_GAP - (performance.now() - lastSend)))
}

let started = false
/** Starts sharing and listening. Safe to call more than once. */
export function startSquadGame() {
  if (started) return
  started = true
  setRoomGameHandler(onShare)
  let round = ''
  gameStore.subscribe(() => {
    // A new round or map: the teammates' trails start over too.
    const { live } = gameStore.get()
    const key = live ? `${live.map}/${live.round}` : round
    if (key !== round) {
      round = key
      for (const h of heard.values()) h.m = { ...h.m, trail: [], diedAt: null }
    }
    schedule()
  })
  // Keeps a standing player in the squad's list, and drops the silent ones.
  window.setInterval(() => {
    schedule()
    squadMembers()
  }, 5000)
  sessionStore.subscribe(() => {
    if (sessionStore.get().phase !== 'room' && heard.size) {
      heard.clear()
      bump()
    }
  })
}
