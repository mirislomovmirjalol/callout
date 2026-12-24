// The tray's steps: loading them, which open as a window, and the window's sidebar sections. TrayHost.tsx draws them.
import type { IconName } from '@/components/Icon'
import { GROUP_STEP, OLD_STEPS } from '@/lib/app/settings-index'
import type { StepDef } from './step-types'
import type { StepName, StepParams } from './tray-store'

export interface Entry {
  key: number
  name: StepName
  params: StepParams
}

type Steps = Record<StepName, StepDef>
export let STEPS: Steps | null = null
let loading: Promise<Steps> | null = null
/** The step bodies pull in the call code, so they load on first use (or when the page is idle). */
export function loadSteps(): Promise<Steps> {
  loading ??= import('./steps').then((m) => {
    // The settings pages are their own chunk: fetch them a little later, off the critical path.
    window.setTimeout(m.warmSettings, 2500)
    return (STEPS = m.STEPS)
  })
  return loading
}

/** Steps that open as a window on a desktop unless their definition says otherwise (StepDef.size). Everything else
    is small: a popover beside its control. */
const ACCOUNT_PAGES: StepName[] = ['account', 'profile', 'password', 'devices', 'friends']
const SMALL_SETTINGS: StepName[] = ['phone']
export const settingsFamily = (n: StepName) => n === 'settings' || n.startsWith('settings.') || n === 'doctor' || n === 'phone' || n === 'moments.settings' || n === 'cs2'
export function sizeOf(n: StepName): 'small' | 'window' {
  const own = STEPS?.[n]?.size
  if (own) return own
  return (settingsFamily(n) && !SMALL_SETTINGS.includes(n)) || ACCOUNT_PAGES.includes(n) ? 'window' : 'small'
}

/** The window's sidebar: "Check my mic", then My voice, What I hear, Delay and Alerts, then Account (while accounts
    exist; signed out it is the way in), App and Game tools. `gap` leaves some air above the first of a block. */
export interface Section {
  name: StepName
  icon: IconName
  tint: string
  gap?: boolean
}
const CHECK: Section = { name: 'doctor', icon: 'wave', tint: 'var(--green)' }
const FIRST: Section[] = [
  { name: 'settings.voice', icon: 'mic', tint: 'var(--blue)', gap: true },
  { name: 'settings.hear', icon: 'headphones', tint: 'var(--teal)' },
  { name: 'settings.delay', icon: 'monitor', tint: 'var(--orange)' },
  { name: 'settings.alerts', icon: 'bell', tint: 'var(--red)' },
]
const APP: Section = { name: 'settings.app', icon: 'sliders', tint: 'var(--indigo)' }
const TOOLS: Section = { name: 'settings.tools', icon: 'star', tint: 'var(--gold)' }
export function sections(available: boolean, signedIn: boolean): Section[] {
  const who: Section[] = available ? [{ name: signedIn ? 'account' : 'signin', icon: 'user', tint: 'var(--green)', gap: true }] : []
  return [CHECK, ...FIRST, ...who, who.length ? APP : { ...APP, gap: true }, TOOLS]
}
const GROUP_STEPS = new Set<string>(Object.values(GROUP_STEP))
/** The sidebar section a step belongs to: a group's page is its own, and the old step names, Save this place, the
    phone remote, CS2 and the recording settings belong to the group they now live in. */
function sectionOf(n: StepName): StepName | null {
  if (n === 'settings' || n === 'settings.place') return 'settings.voice'
  if (n === 'doctor') return 'doctor'
  if (n === 'phone') return 'settings.app'
  if (n === 'cs2' || n === 'moments.settings') return 'settings.tools'
  if (n in OLD_STEPS) return GROUP_STEP[OLD_STEPS[n].group] as StepName
  if (GROUP_STEPS.has(n)) return n === 'account' ? 'account' : n
  if (ACCOUNT_PAGES.includes(n)) return 'account'
  if (n === 'signin' || n === 'signin.phone') return 'signin'
  return null
}
/** A page of the window, like picking it in the sidebar: going there replaces what is shown instead of stacking on it. */
export const isPage = (n: StepName) => n === 'settings' || n === 'settings.search' || n === 'doctor' || n === 'signin' || n in OLD_STEPS || GROUP_STEPS.has(n)

/** In the window "Settings" is its first page, My voice. */
export const stepDef = (n: StepName, win: boolean): StepDef => STEPS![n === 'settings' && win ? 'settings.voice' : n]
/** The section a stack is in: the deepest entry that is one. */
export function activeSection(stack: Entry[], list: Section[]): StepName | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    const sec = sectionOf(stack[i].name)
    if (sec && list.some((x) => x.name === sec)) return sec
  }
  return null
}
export const stepLabel = (n: StepName, p: StepParams = {}) => {
  if (!STEPS) return ''
  const step = stepDef(n, true)
  return step.title(p) || step.aria?.(p) || ''
}
