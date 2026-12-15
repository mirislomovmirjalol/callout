import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const DEFAULT_DEVICE = 'default'

function deviceLabel(device: MediaDeviceInfo, index: number, noun: string) {
  return device.label || `${noun} ${index + 1}`
}

interface DeviceSelectProps {
  id: string
  label: string
  noun: string
  value: string
  devices: MediaDeviceInfo[]
  onChange: (deviceId: string) => void
  className?: string
}

export function DeviceSelect({ id, label, noun, value, devices, onChange, className }: DeviceSelectProps) {
  const known = devices.some((d) => d.deviceId === value)
  return (
    <div className={className ?? 'grid gap-2'}>
      <Label htmlFor={id} className="label">
        {label}
      </Label>
      <Select value={known ? value : DEFAULT_DEVICE} onValueChange={(v) => onChange(v === DEFAULT_DEVICE ? '' : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="System default" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_DEVICE}>System default</SelectItem>
          {devices
            .filter((d) => d.deviceId && d.deviceId !== DEFAULT_DEVICE)
            .map((d, i) => (
              <SelectItem key={d.deviceId} value={d.deviceId}>
                {deviceLabel(d, i, noun)}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </div>
  )
}
