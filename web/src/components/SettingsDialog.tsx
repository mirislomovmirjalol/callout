import { m } from 'motion/react'
import { useEffect, useState } from 'react'
import { sheetBase } from '@/components/bar-styles'
import {
  AppearanceSection,
  DevicesSection,
  NoiseSection,
  PttSection,
  ShortcutsSection,
  SoundsSection,
  VoiceSection,
  type SectionId,
} from '@/components/settings-sections'
import { VoiceLabSection } from '@/components/VoiceLab'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { enter, move } from '@/lib/motion'
import { cn } from '@/lib/utils'

const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: 'voice', label: 'Voice' },
  { id: 'noise', label: 'Noise' },
  { id: 'devices', label: 'Devices' },
  { id: 'mictest', label: 'Voice lab' },
  { id: 'sounds', label: 'Sounds' },
  { id: 'ptt', label: 'Push-to-talk' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'shortcuts', label: 'Shortcuts' },
]

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Section to show each time the dialog opens. */
  initialSection?: SectionId
}

export function SettingsDialog({ open, onOpenChange, initialSection = 'voice' }: SettingsDialogProps) {
  const [section, setSection] = useState<SectionId>(initialSection)

  useEffect(() => {
    if (open) setSection(initialSection)
  }, [open, initialSection])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          'grid-cols-[minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-[780px] sm:p-0',
          'h-[min(86dvh,44rem)] sm:h-[min(80dvh,38rem)]',
          sheetBase,
        )}
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">Voice, noise, devices, voice lab, push-to-talk and appearance. Saved on this device.</DialogDescription>
        <div className="flex h-full min-h-0 min-w-0 flex-col sm:flex-row">
          <div className="min-w-0 shrink-0 border-b sm:w-52 sm:border-r sm:border-b-0 sm:bg-card/40">
            <p className="px-5 pt-5 pb-2 text-[1.75rem] leading-none font-semibold tracking-[-0.035em] sm:px-6 sm:pt-7 sm:pb-4" aria-hidden="true">
              settings
            </p>
            <nav aria-label="Settings sections" className="no-scrollbar flex gap-1 overflow-x-auto px-3 pb-3 sm:grid sm:content-start sm:gap-0.5 sm:overflow-visible sm:pb-5">
              {SECTIONS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={section === s.id ? 'page' : undefined}
                  onClick={() => setSection(s.id)}
                  className={cn(
                    'relative h-10 shrink-0 cursor-pointer rounded-full px-3.5 text-left text-[13px] font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:h-9 sm:rounded-lg sm:px-3 sm:text-[14px]',
                    section === s.id
                      ? 'text-background sm:font-semibold sm:text-foreground'
                      : 'text-muted-foreground hover:text-foreground sm:hover:bg-accent/60',
                  )}
                >
                  {section === s.id && (
                    <m.span layoutId="settings-nav" transition={move} className="absolute inset-0 rounded-full bg-foreground sm:rounded-lg sm:bg-accent" />
                  )}
                  <span className="relative">{s.label}</span>
                </button>
              ))}
            </nav>
          </div>
          <m.div
            key={section}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0, transition: enter }}
            className="min-h-0 min-w-0 flex-1 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-7"
          >
            {section === 'voice' && <VoiceSection goto={setSection} />}
            {section === 'noise' && <NoiseSection />}
            {section === 'devices' && <DevicesSection />}
            {section === 'mictest' && <VoiceLabSection />}
            {section === 'sounds' && <SoundsSection />}
            {section === 'ptt' && <PttSection />}
            {section === 'appearance' && <AppearanceSection />}
            {section === 'shortcuts' && <ShortcutsSection />}
          </m.div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
