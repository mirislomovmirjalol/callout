import '@/design/sound.css'
import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { Icon } from '@/components/Icon'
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

const VoiceLabSection = lazy(() => import('@/components/VoiceLab').then((m) => ({ default: m.VoiceLabSection })))
const MicDoctorBody = lazy(() => import('@/components/MicDoctor').then((m) => ({ default: m.MicDoctorBody })))
const AssistantBody = lazy(() => import('@/components/VoiceFeatures').then((m) => ({ default: m.AssistantBody })))
const PositionsBody = lazy(() => import('@/components/VoiceFeatures').then((m) => ({ default: m.PositionsBody })))
const PlaceBody = lazy(() => import('@/components/Places').then((m) => ({ default: m.PlaceBody })))
const PairPanel = lazy(() => import('@/deck/PairPanel').then((m) => ({ default: m.PairPanel })))

const THEMES: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: t('System') },
  { value: 'light', label: t('Light') },
  { value: 'dark', label: t('Dark') },
]
const LANG_OPTIONS = LANGS.map((l) => ({ value: l.id, label: l.label }))

/** The language: changing it reloads the page. */
function LangRow() {
  return (
    <div className="aprow">
      <div className="aphead">
        <Icon name="chat" />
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
    <div className="aprow">
      <div className="aphead">
        <Icon name={theme === 'light' ? 'sun' : 'moonl'} />
        <span>{t('Appearance')}</span>
      </div>
      <Segment label={t('Appearance')} value={theme} options={THEMES} onChange={(v) => updateSettings({ theme: v })} />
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
    <div className="stack" style={{ gap: 8 }}>
      {available && <Row icon="user" label={user ? t('Account') : t('Sign in')} value={user?.name} onClick={() => tray.go(user ? 'account' : 'signin')} />}
      <Row icon="mic" label={t('Sound')} value={cur?.name ?? t('Custom')} onClick={() => tray.go('settings.sound')} />
      <Row icon="bell" label={t('Alerts')} value={cues ? t('On') : t('Off')} onClick={() => tray.go('settings.alerts')} />
      <ThemeRow />
      <LangRow />
      <Row icon="sliders" label={t('More')} onClick={() => tray.go('settings.more')} />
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
    </Suspense>
  )
}

const def = (title: string, Body: StepDef['Body'], extra?: Partial<StepDef>): StepDef => ({ title: () => title, Body, ...extra })

export const SETTINGS_STEPS: Record<Extract<StepName, 'settings' | 'doctor' | 'phone' | `settings.${string}`>, StepDef> = {
  settings: def(t('Settings'), SettingsList),
  doctor: def(t('Check my mic'), DoctorBody),
  phone: def(t('Your phone'), PhoneBody),
  'settings.sound': def('Sound', SoundSection),
  'settings.place': def('Sound place', PlaceStep, { title: (p) => (p.id ? 'Sound place' : 'Save this place') }),
  'settings.tune': def('Fine-tune', TuneSection),
  'settings.mic': def('Microphone', MicSection),
  'settings.out': def('Headphones', OutputSection),
  'settings.noise': def('Noise filter', NoiseSection),
  'settings.gate': def('How loud you must be', GateSection),
  'settings.level': def('Mic volume', LevelSection),
  'settings.delay': def('Delay', DelaySection),
  'settings.ptt': def('Push to talk', PttSection),
  'settings.alerts': def('Alerts', AlertsSection),
  'settings.assistant': def('Voice assistant', AssistantStep),
  'settings.more': def('More', MoreSection),
  'settings.keys': def('Shortcuts', ShortcutsSection),
  'settings.overlay': def('Overlay', OverlaySection),
  'settings.positions': def('Voice positions', PositionsStep),
  'settings.lab': def('Voice lab', LabBody),
}
