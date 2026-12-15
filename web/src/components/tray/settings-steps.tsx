import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { setClubCheckDone } from '@/hooks/use-onboarding'
import { Row } from '@/components/tray/ui'
import type { StepDef } from '@/components/tray/step-types'
import { tray, type StepName } from '@/components/tray/tray-store'
import { isOverlaySupported } from '@/overlay/controller'
import { useAccount } from '@/lib/account'
import { useFeature } from '@/lib/features-settings'
import { useSetting } from '@/lib/settings'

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
const MicSection = page('MicSection')
const OutputSection = page('OutputSection')
const VoiceSection = page('VoiceSection')
const NoiseSection = page('NoiseSection')
const PttSection = page('PttSection')
const SoundsSection = page('SoundsSection')
const OverlaySection = page('OverlaySection')
const ShortcutsSection = page('ShortcutsSection')
const AppearanceSection = page('AppearanceSection')

const VoiceLabSection = lazy(() => import('@/components/VoiceLab').then((m) => ({ default: m.VoiceLabSection })))
const MicDoctorBody = lazy(() => import('@/components/MicDoctor').then((m) => ({ default: m.MicDoctorBody })))
const AssistantBody = lazy(() => import('@/components/VoiceFeatures').then((m) => ({ default: m.AssistantBody })))
const PositionsBody = lazy(() => import('@/components/VoiceFeatures').then((m) => ({ default: m.PositionsBody })))
const PairPanel = lazy(() => import('@/deck/PairPanel').then((m) => ({ default: m.PairPanel })))

const MODE: Record<string, string> = { voice: 'Voice', ptt: 'Push to talk', open: 'Open mic' }
const NOISE: Record<string, string> = { off: 'Off', browser: 'Browser', rnnoise: 'AI', gtcrn: 'Max' }
const THEME: Record<string, string> = { system: 'System', light: 'Light', dark: 'Dark' }

function SettingsList() {
  const mode = useSetting('transmitMode')
  const noise = useSetting('suppression')
  const theme = useSetting('theme')
  const available = useAccount((s) => s.available)
  const user = useAccount((s) => s.user)
  const assistant = useFeature('assistant')
  const positions = useFeature('positions')
  return (
    <div className="stack" style={{ gap: 6 }}>
      {available && <Row icon="user" label={user ? 'Account' : 'Sign in'} value={user?.name} onClick={() => tray.go(user ? 'account' : 'signin')} />}
      <Row icon="mic" label="Microphone" onClick={() => tray.go('settings.mic')} />
      <Row icon="headphones" label="Headphones" onClick={() => tray.go('settings.out')} />
      <Row icon="talk" label="Talk with" value={MODE[mode]} onClick={() => tray.go('settings.voice')} />
      <Row icon="wave" label="Noise" value={NOISE[noise]} onClick={() => tray.go('settings.noise')} />
      <Row icon="flask" label="Voice lab" onClick={() => tray.go('settings.lab')} />
      <Row icon="talk" label="Voice assistant" value={assistant ? 'On' : 'Off'} onClick={() => tray.go('settings.assistant')} />
      <Row icon="users" label="Voice positions" value={positions ? 'On' : 'Off'} onClick={() => tray.go('settings.positions')} />
      <Row icon="bell" label="Sounds" onClick={() => tray.go('settings.sounds')} />
      {isOverlaySupported() && <Row icon="monitor" label="Overlay" onClick={() => tray.go('settings.overlay')} />}
      <Row icon="phone" label="Phone" onClick={() => tray.go('phone')} />
      <Row icon="keyboard" label="Shortcuts" onClick={() => tray.go('settings.keys')} />
      <Row icon={theme === 'light' ? 'sun' : 'moonl'} label="Appearance" value={THEME[theme]} onClick={() => tray.go('settings.look')} />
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

function PhoneBody() {
  return (
    <Suspense fallback={null}>
      <PairPanel />
    </Suspense>
  )
}

const def = (title: string, Body: StepDef['Body'], extra?: Partial<StepDef>): StepDef => ({ title: () => title, Body, ...extra })

export const SETTINGS_STEPS: Record<Extract<StepName, 'settings' | 'doctor' | 'phone' | `settings.${string}`>, StepDef> = {
  settings: def('Settings', SettingsList),
  doctor: def('Check microphone', DoctorBody),
  phone: def('Phone', PhoneBody),
  'settings.mic': def('Microphone', MicSection),
  'settings.out': def('Headphones', OutputSection),
  'settings.voice': def('Talk with', VoiceSection),
  'settings.noise': def('Noise', NoiseSection),
  'settings.ptt': def('Push to talk', PttSection),
  'settings.lab': def('Voice lab', LabBody),
  'settings.sounds': def('Sounds', SoundsSection),
  'settings.overlay': def('Overlay', OverlaySection),
  'settings.keys': def('Shortcuts', ShortcutsSection),
  'settings.look': def('Appearance', AppearanceSection),
  'settings.assistant': def('Voice assistant', AssistantStep),
  'settings.positions': def('Voice positions', PositionsStep),
}
