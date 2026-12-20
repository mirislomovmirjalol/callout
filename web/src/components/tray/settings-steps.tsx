import '@/ui/screens/settings.css'
import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { PersonCircle } from '@/components/PersonCircle'
import { BigRow, SearchField, SearchResults, startMicCheck, warmDoctor } from '@/components/settings-parts'
import type { StepDef } from '@/components/tray/step-types'
import { settingsSearch, tray, type StepName } from '@/components/tray/tray-store'
import { setClubCheckDone } from '@/hooks/use-onboarding'
import { personIndex, useAccount } from '@/lib/account'
import { t } from '@/lib/i18n'
import { FIRST_BLOCK, GROUP_STEP, GROUPS, OLD_STEPS, type GroupId } from '@/lib/settings-index'
import { useStore } from '@/lib/store'
import type { IconName } from '@/components/Icon'
import type { PageProps } from '@/components/settings-sections'

type Sections = typeof import('@/components/settings-sections')
const sections = () => import('@/components/settings-sections')
/** The settings pages are a chunk of their own: nothing of them loads until a tray step needs one (or the browser is idle). */
export const warmSettings = () => void sections()
function page(name: keyof Sections): ComponentType<PageProps> {
  const Page = lazy(() => sections().then((m) => ({ default: m[name] as ComponentType<PageProps> })))
  return function SettingsPage(props: PageProps) {
    return (
      <Suspense fallback={null}>
        <Page {...props} />
      </Suspense>
    )
  }
}
const VoicePage = page('VoicePage')
const HearPage = page('HearPage')
const DelayPage = page('DelayPage')
const AlertsPage = page('AlertsPage')
const AppPage = page('AppPage')
const ToolsPage = page('ToolsPage')

const MicDoctorBody = lazy(() => import('@/components/MicDoctor').then((m) => ({ default: m.MicDoctorBody })))
const PlaceBody = lazy(() => import('@/components/Places').then((m) => ({ default: m.PlaceBody })))
const PairPanel = lazy(() => import('@/deck/PairPanel').then((m) => ({ default: m.PairPanel })))
// The Moments pages are written elsewhere: loose lookups so a missing export is an empty step, not a build error.
const clipsBody = (name: 'MomentsSettingsBody' | 'GameBody') =>
  lazy(() => import('@/components/Clips').then((m) => ({ default: (m as unknown as Record<string, ComponentType>)[name] ?? (() => null) })))
const MomentsSettingsBody = clipsBody('MomentsSettingsBody')
const GameBody = clipsBody('GameBody')

/** Level 1's rows: the group's icon and colour. */
const LOOK: Record<GroupId, { icon: IconName; tint: string }> = {
  voice: { icon: 'mic', tint: 'var(--blue)' },
  hear: { icon: 'headphones', tint: 'var(--teal)' },
  delay: { icon: 'monitor', tint: 'var(--orange)' },
  alerts: { icon: 'bell', tint: 'var(--red)' },
  account: { icon: 'user', tint: 'var(--green)' },
  app: { icon: 'sliders', tint: 'var(--indigo)' },
  tools: { icon: 'star', tint: 'var(--gold)' },
}

/**
 * Level 1: search on top, "Check my mic", then the groups in two blocks. Every other row is one level down, on its
 * group's page. (With a mouse this step is the window, which opens on My voice: TrayHost shows that page instead.)
 */
function SettingsList() {
  const available = useAccount((s) => s.available)
  const user = useAccount((s) => s.user)
  const q = useStore(settingsSearch, (s) => s.q).trim()
  useEffect(warmDoctor, [])
  const row = (id: GroupId) => {
    const g = GROUPS.find((x) => x.id === id)!
    const look = LOOK[id]
    if (id === 'account') {
      if (!available) return null
      return (
        <BigRow
          key={id}
          lead={user ? <PersonCircle name={user.name} color={personIndex(user.color)} glyph={user.glyph} size={40} /> : undefined}
          icon={look.icon}
          tint={look.tint}
          label={user ? t(g.label) : t('Sign in')}
          hint={user ? t(g.hint) : undefined}
          onClick={() => tray.go(user ? 'account' : 'signin')}
        />
      )
    }
    return <BigRow key={id} icon={look.icon} tint={look.tint} label={t(g.label)} hint={t(g.hint)} onClick={() => tray.go(GROUP_STEP[id] as StepName)} />
  }
  return (
    <div className="st-home">
      <div className="st-sticky">
        <SearchField />
      </div>
      {q ? (
        <SearchResults />
      ) : (
        <>
          <BigRow icon="wave" tint="var(--green)" label={t('Check my mic')} hint={t('Tunes you in 5 seconds')} onClick={startMicCheck} />
          <div className="ui-stack">{GROUPS.slice(0, FIRST_BLOCK).map((g) => row(g.id))}</div>
          <div className="ui-stack">{GROUPS.slice(FIRST_BLOCK).map((g) => row(g.id))}</div>
        </>
      )}
    </div>
  )
}

/** The window's right side while something is typed in the sidebar's search. */
function SearchPage() {
  return <SearchResults />
}

function DoctorBody() {
  // Opening the doctor from anywhere counts as having seen the loud-room nudge.
  useEffect(() => setClubCheckDone(), [])
  return (
    <Suspense fallback={null}>
      <MicDoctorBody />
    </Suspense>
  )
}

function PlaceStep(props: { id?: string }) {
  return (
    <Suspense fallback={null}>
      <PlaceBody {...props} />
    </Suspense>
  )
}

function PhoneBody() {
  return (
    <Suspense fallback={null}>
      <PairPanel />
    </Suspense>
  )
}

function MomentsSettingsStep() {
  return (
    <Suspense fallback={null}>
      <MomentsSettingsBody />
    </Suspense>
  )
}

function Cs2Step() {
  return (
    <Suspense fallback={null}>
      <GameBody />
    </Suspense>
  )
}

const def = (title: string, Body: StepDef['Body'], extra?: Partial<StepDef>): StepDef => ({ title: () => title, Body, ...extra })
const groupLabel = (id: GroupId) => t(GROUPS.find((g) => g.id === id)!.label)

const PAGES: Partial<Record<GroupId, ComponentType<PageProps>>> = { voice: VoicePage, hear: HearPage, delay: DelayPage, alerts: AlertsPage, app: AppPage, tools: ToolsPage }

/** An old step name: it still opens (it is called from files that were not moved), on its group's page, at the row it was about. */
function alias(name: string): StepDef {
  const to = OLD_STEPS[name]
  const Page = PAGES[to.group]!
  return def(groupLabel(to.group), (p: PageProps) => <Page hl={p.hl ?? to.row} open={p.open ?? to.open} />)
}

export const SETTINGS_STEPS: Record<Extract<StepName, 'settings' | 'doctor' | 'phone' | 'moments.settings' | 'cs2' | `settings.${string}`>, StepDef> = {
  settings: def(t('Settings'), SettingsList),
  'settings.search': def(t('Search'), SearchPage),
  doctor: def(t('Check my mic'), DoctorBody),
  phone: def(t('Phone remote'), PhoneBody),
  'moments.settings': def(t('Recording'), MomentsSettingsStep),
  cs2: def('Counter-Strike 2', Cs2Step),
  'settings.place': def(t('Sound place'), PlaceStep, { title: (p) => (p.id ? t('Sound place') : t('Save this place')) }),
  // The group pages.
  'settings.voice': def(groupLabel('voice'), VoicePage),
  'settings.hear': def(groupLabel('hear'), HearPage),
  'settings.delay': def(groupLabel('delay'), DelayPage),
  'settings.alerts': def(groupLabel('alerts'), AlertsPage),
  'settings.app': def(groupLabel('app'), AppPage),
  'settings.tools': def(groupLabel('tools'), ToolsPage),
  // The old names.
  'settings.sound': alias('settings.sound'),
  'settings.tune': alias('settings.tune'),
  'settings.mic': alias('settings.mic'),
  'settings.out': alias('settings.out'),
  'settings.noise': alias('settings.noise'),
  'settings.gate': alias('settings.gate'),
  'settings.level': alias('settings.level'),
  'settings.ptt': alias('settings.ptt'),
  'settings.assistant': alias('settings.assistant'),
  'settings.more': alias('settings.more'),
  'settings.keys': alias('settings.keys'),
  'settings.overlay': alias('settings.overlay'),
  'settings.positions': alias('settings.positions'),
  'settings.lab': alias('settings.lab'),
}
