import { ChevronRight, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DeviceSelect } from '@/components/DeviceSelect'
import { LevelMeter } from '@/components/LevelMeter'
import { useDevices } from '@/hooks/use-devices'
import { useMicPreview, type PreviewStatus } from '@/hooks/use-mic-preview'
import { updateSettings, useSetting } from '@/lib/settings'
import { cn } from '@/lib/utils'

const PROBLEMS: Partial<Record<PreviewStatus, string>> = {
  denied: 'Microphone access is blocked. Click the lock icon in the address bar, set Microphone to Allow, then try again.',
  missing: 'No microphone found. Plug one in, then try again.',
  failed: 'The microphone could not be opened. Another app may be using it.',
}

function useMicGranted(): boolean {
  const [granted, setGranted] = useState(false)
  useEffect(() => {
    let status: PermissionStatus | null = null
    const update = () => setGranted(status?.state === 'granted')
    navigator.permissions
      ?.query({ name: 'microphone' as PermissionName })
      .then((s) => {
        status = s
        update()
        s.addEventListener('change', update)
      })
      .catch(() => undefined)
    return () => status?.removeEventListener('change', update)
  }, [])
  return granted
}

/**
 * Collapsed by default: most people just join. It opens by itself when the mic has a problem.
 * The mic is not opened for the preview until the section is open, unless the browser already allows it.
 */
export function MicDisclosure({ joining, problem }: { joining: boolean; problem: boolean }) {
  const micId = useSetting('micId')
  const granted = useMicGranted()
  const [open, setOpen] = useState(false)
  const { inputs, refresh } = useDevices()
  const { level, status, retry } = useMicPreview(micId, !joining && (open || granted), refresh)
  const broken = problem || status in PROBLEMS

  useEffect(() => {
    if (broken) setOpen(true)
  }, [broken])

  return (
    <section className="grid gap-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="mic-panel"
        onClick={() => setOpen((v) => !v)}
        className="flex w-fit cursor-pointer items-center gap-1.5 rounded-sm text-[13px] font-medium text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn('size-4 transition-transform duration-150', open && 'rotate-90')} aria-hidden="true" />
        Microphone
        {broken && !open && <span className="text-bad">Needs attention</span>}
      </button>
      {open && (
        <div id="mic-panel" className="grid gap-3 rounded-row border bg-surface p-4">
          <DeviceSelect id="mic" label="Input device" noun="Microphone" value={micId} devices={inputs} onChange={(deviceId) => updateSettings({ micId: deviceId })} />
          <LevelMeter level={level} />
          <div role="status" className="text-[13px] leading-snug">
            {status === 'asking' && (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Waiting for microphone permission…
              </p>
            )}
            {PROBLEMS[status] && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-bad">
                {PROBLEMS[status]}
                <button type="button" onClick={retry} className="cursor-pointer rounded-sm font-medium underline underline-offset-4">
                  Try again
                </button>
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
