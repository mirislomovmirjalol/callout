import '@/ui/screens/settings.css'
import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { Sq } from '@/ui/kit'
import { setClubCheckDone } from '@/hooks/use-onboarding'
import { Row, Segment } from '@/components/tray/ui'
import type { StepDef } from '@/components/tray/step-types'
import { tray, type StepName } from '@/components/tray/tray-store'
import { useAccount } from '@/lib/account'
import { useCurrentPlace } from '@/lib/places'
import { updateSettings, useSetting, type ThemeChoice } from '@/lib/settings'
import { LANGS, lang, setLang, t, type Lang } from '@/lib/i18n'

type Sections = typeof import('@/components/settings-sections')
const sections = () => import('@/components/settings-sections')
/** The settings pages are a chunk of their own: nothing of them loads until a tray step needs one (or the browser is idle). */
export const warmSettings = () => void sections()
function page(name: keyof Sections): ComponentType {
  const Page = lazy(() => sections().then((m) => ({ default: m[name] as ComponentType })))
  return function SettingsPage() {
    return (
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    )
  }
}
const SoundSection = page('SoundSection')
const TuneSection = page('TuneSection')
const GateSection = page('GateSection')
const LevelSection = page('LevelSection')
const DelaySection = page('DelaySection')
const AlertsSection = page('AlertsSection')
const MoreSection = page('MoreSection')
const MicSection = page('MicSection')
const OutputSection = page('OutputSection')
const NoiseSection = page('NoiseSection')
const PttSection = page('PttSection')
const OverlaySection = page('OverlaySection')
const ShortcutsSection = page('ShortcutsSection')
const OverlayRow = page('OverlayRow')

const VoiceLabSection = lazy(() => import('@/components/VoiceLab').then((m) => ({ default: m.VoiceLabSection })))
const MicDoctorBody = lazy(() => import('@/components/MicDoctor').then((m) => ({ default: m.MicDoctorBody })))
const AssistantBody = lazy(() => import('@/components/VoiceFeatures').then((m) => ({ default: m.AssistantBody })))
const PositionsBody = lazy(() => import('@/components/VoiceFeatures').then((m) => ({ default: m.PositionsBody })))
const PlaceBody = lazy(() => import('@/components/Places').then((m) => ({ default: m.PlaceBody })))
const PairPanel = lazy(() => import('@/deck/PairPanel').then((m) => ({ default: m.PairPanel })))
// The Moments pages are written elsewhere: loose lookups so a missing export is an empty step, not a build error.
const clipsBody = (name: 'MomentsSettingsBody' | 'GameBody') =>
  lazy(() => import('@/components/Clips').then((m) => ({ default: (m as unknown as Record<string, ComponentType>)[name] ?? (() => null) })))
const MomentsSettingsBody = clipsBody('MomentsSettingsBody')
const GameBody = clipsBody('GameBody')

const THEMES = (): Array<{ value: ThemeChoice; label: string }> => [
  { value: 'system', label: t('System') },
  { value: 'light', label: t('Light') },
  { value: 'dark', label: t('Dark') },
]
const LANG_OPTIONS = LANGS.map((l) => ({ value: l.id, label: l.label }))

/** The language: changing it reloads the page. */
function LangRow() {
  return (
    <div className="aprow st-pick">
      <div className="st-pick-h">
        <Sq icon="chat" color="var(--green)" />
        <span>{t('Language')}</span>
      </div>
      <Segment label={t('Language')} value={lang()} options={LANG_OPTIONS} onChange={(v: Lang) => setLang(v)} />
    </div>
  )
}

/** Appearance is a switch inside its own row: there is no page to open for it. */
function ThemeRow() {
  const theme = useSetting('theme')
  return (
    <div className="aprow st-pick">
      <div className="st-pick-h">
        <Sq icon={theme === 'light' ? 'sun' : 'moonl'} color="var(--indigo)" />
        <span>{t('Appearance')}</span>
      </div>
      <Segment label={t('Appearance')} value={theme} options={THEMES()} onChange={(v) => updateSettings({ theme: v })} />
    </div>
  )
}

/** Five rows at most (the phone deck lives in Moments, Live). The sound is the one that matters, so it is second, with the place you are at as its value. */
function SettingsList() {
  const available = useAccount((s) => s.available)
  const user = useAccount((s) => s.user)
  const cues = useSetting('cues')
  const cur = useCurrentPlace()
  return (
    <div className="ui-stack">
      {available && <Row icon="user" tint="var(--green)" label={user ? t('Account') : t('Sign in')} value={user?.name} onClick={() => tray.go(user ? 'account' : 'signin')} />}
      <Row icon="mic" tint="var(--blue)" label={t('Sound')} value={cur ? (cur.id.startsWith('preset:') ? t(cur.name) : cur.name) : t('Custom')} onClick={() => tray.go('settings.sound')} />
      <Row icon="bell" tint="var(--red)" label={t('Alerts')} value={cues ? t('On') : t('Off')} onClick={() => tray.go('settings.alerts')} />
      <ThemeRow />
      <LangRow />
      <Row icon="sliders" tint="var(--graphite)" label={t('More')} onClick={() => tray.go('settings.more')} />
    </div>
  )
}

function LabBody() {
  return (
    <Suspense fallback={null}>
      <VoiceLabSection />
    </Suspense>
  )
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

function AssistantStep() {
  return (
    <Suspense fallback={null}>
      <AssistantBody />
    </Suspense>
  )
}

function PositionsStep() {
  return (
    <Suspense fallback={null}>
      <PositionsBody />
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
      <div className="ui-stack st-after">
        <OverlayRow />
      </div>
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

export const SETTINGS_STEPS: Record<Extract<StepName, 'settings' | 'doctor' | 'phone' | 'moments.settings' | 'cs2' | `settings.${string}`>, StepDef> = {
  settings: def(t('Settings'), SettingsList),
  doctor: def(t('Check my mic'), DoctorBody),
  phone: def(t('Phone and overlay'), PhoneBody),
  'moments.settings': def(t('Recording'), MomentsSettingsStep),
  cs2: def('Counter-Strike 2', Cs2Step),
  'settings.sound': def(t('Sound'), SoundSection),
  'settings.place': def(t('Sound place'), PlaceStep, { title: (p) => (p.id ? t('Sound place') : t('Save this place')) }),
  'settings.tune': def(t('More sound settings'), TuneSection),
  'settings.mic': def(t('Microphone'), MicSection),
  'settings.out': def(t('Headphones'), OutputSection),
  'settings.noise': def(t('Noise filter'), NoiseSection),
  'settings.gate': def(t('How loud you must be'), GateSection),
  'settings.level': def(t('Mic volume'), LevelSection),
  'settings.delay': def(t('Delay'), DelaySection),
  'settings.ptt': def(t('Push to talk'), PttSection),
  'settings.alerts': def(t('Alerts'), AlertsSection),
  'settings.assistant': def(t('Voice assistant'), AssistantStep),
  'settings.more': def(t('More'), MoreSection),
  'settings.keys': def(t('Shortcuts'), ShortcutsSection),
  'settings.overlay': def(t('Overlay'), OverlaySection),
  'settings.positions': def(t('Voice positions'), PositionsStep),
  'settings.lab': def(t('Voice lab'), LabBody),
}
