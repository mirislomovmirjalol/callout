import { lazy, Suspense, useEffect } from 'react'
import { setClubCheckDone } from '@/hooks/use-onboarding'
import { AppearanceSection, MicSection, NoiseSection, OutputSection, OverlaySection, PttSection, ShortcutsSection, SoundsSection, VoiceSection } from '@/components/settings-sections'
import { Row } from '@/components/tray/ui'
import type { StepDef } from '@/components/tray/step-types'
import { tray, type StepName } from '@/components/tray/tray-store'
import { isOverlaySupported } from '@/overlay/controller'
import { useSetting } from '@/lib/settings'

const VoiceLabSection = lazy(() => import('@/components/VoiceLab').then((m) => ({ default: m.VoiceLabSection })))
const MicDoctorBody = lazy(() => import('@/components/MicDoctor').then((m) => ({ default: m.MicDoctorBody })))

const MODE: Record<string, string> = { voice: 'Voice', ptt: 'Push to talk', open: 'Open mic' }
const NOISE: Record<string, string> = { off: 'Off', browser: 'Browser', rnnoise: 'AI', gtcrn: 'Max' }
const THEME: Record<string, string> = { system: 'System', light: 'Light', dark: 'Dark' }

function SettingsList() {
  const mode = useSetting('transmitMode')
  const noise = useSetting('suppression')
  const theme = useSetting('theme')
  return (
    <div className="stack" style={{ gap: 6 }}>
      <Row icon="mic" label="Microphone" onClick={() => tray.go('settings.mic')} />
      <Row icon="headphones" label="Headphones" onClick={() => tray.go('settings.out')} />
      <Row icon="talk" label="Talk with" value={MODE[mode]} onClick={() => tray.go('settings.voice')} />
      <Row icon="wave" label="Noise" value={NOISE[noise]} onClick={() => tray.go('settings.noise')} />
      <Row icon="flask" label="Voice lab" onClick={() => tray.go('settings.lab')} />
      <Row icon="bell" label="Sounds" onClick={() => tray.go('settings.sounds')} />
      {isOverlaySupported() && <Row icon="monitor" label="Overlay" onClick={() => tray.go('settings.overlay')} />}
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

const def = (title: string, Body: StepDef['Body'], extra?: Partial<StepDef>): StepDef => ({ title: () => title, Body, ...extra })

export const SETTINGS_STEPS: Record<Extract<StepName, 'settings' | 'doctor' | `settings.${string}`>, StepDef> = {
  settings: def('Settings', SettingsList),
  doctor: def('Check microphone', DoctorBody),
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
}
