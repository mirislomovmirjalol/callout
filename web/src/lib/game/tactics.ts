// The room's side of plans, and the old shared board. Both the PC app (through the room socket, session.ts) and the
// phone deck (its own socket to the same Space object, deck/client.ts) feed `handleTac` and hand `tacConnected` a send
// function. The server (cloud/src/core/tac.rs) keeps the one plan on everyone's screen (`plan_show` carries the whole
// plan), who took which role in it, and relays every change. Plans themselves are each person's (lib/game/playbook.ts).
// The stroke board (`add`, `del`, `get`...) is only read now, to copy old room plans' drawings (playbook-import.ts).
import { createStore } from '@/lib/app/store'
import { fitPlan, type Plan } from './playbook-core'
import { MAX_POINTS, type Stroke } from './tactics-core'

interface TacState {
  /** Finished strokes per board key. */
  boards: Record<string, Stroke[]>
  /** Strokes other people are drawing right now, by `from:id`. */
  live: Record<string, { key: string; s: Stroke; at: number }>
  /** Bumped on every (re)connect so a board asks for what it missed. */
  epoch: number
  /** In a room right now: plans can be shown. */
  linked: boolean
}

export const tac = createStore<TacState>({ boards: {}, live: {}, epoch: 0, linked: false })

interface Shown {
  /** Map id. */
  m: string
  /** Plan id (the same as plan.id). */
  id: string
  plan: Plan
  /** When it was shown (this device's clock). Changes only with a new show, never with an edit or a role pick. */
  at: number
  /** Who showed it (member id). */
  by: string
  /** Member id -> role id: who took which role. */
  picks: Record<string, string>
}

interface PlanState {
  /** Plans an older version kept in this room, per map id (read only: to copy into my playbook). */
  byMap: Record<string, Plan[]>
  /** The plan on everyone's screen, or null. */
  shown: Shown | null
}
export const plans = createStore<PlanState>({ byMap: {}, shown: null })

type Send = (m: Record<string, unknown>) => boolean
let send: Send | null = null
const LIVE_MS = 5000

/** The room socket (or the phone's socket) is open: use `fn` to send, and let boards ask for their strokes. */
export function tacConnected(fn: Send | null) {
  send = fn
  if (!fn) return tac.patch({ linked: false })
  tac.patch({ epoch: tac.get().epoch + 1, linked: true })
  // What is on screen in this room (a late joiner, or back after a drop).
  fn({ t: 'tac', op: 'plan_get', m: '' })
}

export interface TacMessage {
  op: string
  m: string
  from?: string
  s?: Stroke
  id?: string
  strokes?: Stroke[]
  plan?: Plan
  plans?: Plan[]
  picks?: Record<string, string>
  by?: string
  who?: string
  ago?: number
  quiet?: boolean
}

const sane = (s: unknown): s is Stroke => !!s && typeof (s as Stroke).id === 'string' && Array.isArray((s as Stroke).p) && (s as Stroke).p.length <= MAX_POINTS * 2

export function handleTac(msg: TacMessage) {
  const st = tac.get()
  const key = msg.m
  if (typeof key !== 'string') return
  if (msg.op.startsWith('plan') || msg.op === 'plans') return handlePlan(msg)
  const list = st.boards[key] ?? []
  const live = { ...st.live }
  const now = Date.now()
  for (const k of Object.keys(live)) if (now - live[k].at > LIVE_MS) delete live[k]
  switch (msg.op) {
    case 'live':
      if (!sane(msg.s)) return
      live[`${msg.from}:${msg.s.id}`] = { key, s: msg.s, at: now }
      tac.set({ ...st, live })
      return
    case 'add': {
      if (!sane(msg.s)) return
      delete live[`${msg.from}:${msg.s.id}`]
      tac.set({ ...st, live, boards: { ...st.boards, [key]: [...list.filter((x) => x.id !== msg.s!.id), msg.s] } })
      return
    }
    case 'del':
      tac.set({ ...st, live, boards: { ...st.boards, [key]: list.filter((x) => x.id !== msg.id) } })
      return
    case 'clear':
      tac.set({ ...st, live, boards: { ...st.boards, [key]: [] } })
      return
    case 'board':
      if (Array.isArray(msg.strokes)) tac.set({ ...st, live, boards: { ...st.boards, [key]: msg.strokes.filter(sane) } })
  }
}

export function requestBoard(key: string) {
  send?.({ t: 'tac', op: 'get', m: key })
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const planOk = (p: unknown): p is Plan => isRecord(p) && typeof p.id === 'string' && typeof p.n === 'string' && Array.isArray(p.r)
const picksOf = (v: unknown): Record<string, string> => (isRecord(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {})

function handlePlan(msg: TacMessage) {
  const p = plans.get()
  const m = msg.m
  switch (msg.op) {
    case 'plans':
      if (Array.isArray(msg.plans)) plans.patch({ byMap: { ...p.byMap, [m]: msg.plans.filter(planOk) } })
      return
    case 'plan_show': {
      if (!planOk(msg.plan)) return
      // A quiet edit, or the echo of my own show a moment ago: same show, same time (nothing pops up twice).
      const by = msg.by ?? msg.from ?? ''
      const same = p.shown?.id === msg.plan.id && (msg.quiet || (p.shown.by === by && Date.now() - p.shown.at < 4000))
      plans.patch({ shown: same ? { ...p.shown!, plan: msg.plan, by } : { m, id: msg.plan.id, plan: msg.plan, at: Date.now(), by, picks: {} } })
      return
    }
    case 'plan_shown': {
      if (!planOk(msg.plan)) {
        if (p.shown) plans.patch({ shown: null })
        return
      }
      const at = Date.now() - Math.max(0, msg.ago ?? 0)
      // The same show as the one here keeps its time, so nothing pops up again after a reconnect.
      const same = p.shown?.id === msg.plan.id && Math.abs(p.shown.at - at) < 5000
      plans.patch({ shown: { m, id: msg.plan.id, plan: msg.plan, at: same ? p.shown!.at : at, by: msg.by ?? '', picks: picksOf(msg.picks) } })
      return
    }
    case 'plan_take':
      if (p.shown && typeof msg.who === 'string') plans.patch({ shown: { ...p.shown, picks: withPick(p.shown.picks, msg.who, msg.id ?? '') } })
      return
    case 'plan_hide':
      plans.patch({ shown: null })
  }
}

function withPick(picks: Record<string, string>, who: string, role: string): Record<string, string> {
  const next = { ...picks }
  if (role) next[who] = role
  else delete next[who]
  return next
}

/** Old room plans for a map (read only), into `plans.byMap`. */
export function requestPlans(map: string) {
  send?.({ t: 'tac', op: 'plan_list', m: map })
}

/** Puts the whole plan on everyone's screen. `quiet`: the same plan, edited (no pop-up, picks stay). */
export function sendShow(map: string, plan: Plan, me: string, quiet = false) {
  const fit = fitPlan(plan)
  const p = plans.get()
  const same = quiet && p.shown?.id === plan.id
  plans.patch({ shown: same ? { ...p.shown!, plan: fit } : { m: map, id: plan.id, plan: fit, at: Date.now(), by: me, picks: {} } })
  return send?.({ t: 'tac', op: 'plan_show', m: map, plan: fit, ...(same ? { quiet: true } : {}) }) ?? false
}

/** I play this role in the shown plan (empty: none). `me` is my member id (the phone's PC on the deck). */
export function sendTake(roleId: string, me: string | null) {
  const p = plans.get()
  if (!p.shown) return
  if (me) plans.patch({ shown: { ...p.shown, picks: withPick(p.shown.picks, me, roleId) } })
  send?.({ t: 'tac', op: 'plan_take', m: '', id: roleId })
}

/** Off everyone's screen. */
export function sendHide() {
  plans.patch({ shown: null })
  send?.({ t: 'tac', op: 'plan_hide', m: '' })
}
