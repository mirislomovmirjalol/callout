import type { SVGProps } from 'react'
import type { GlyphName } from '@/lib/room/identity'

/** Outline icons for rows and the dock: 1.75 stroke, rounded. Paths come from the approved prototype. */
const PATHS = {
  plan: '<path d="M4 6.5l5-2 6 2 5-2v13l-5 2-6-2-5 2zM9 4.5v13M15 6.5v13"/>',
  record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.2"/>',
  film: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M10 9.5v5l4.2-2.5z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  micoff: '<path d="M15 9.3V6a3 3 0 0 0-5.6-1.5M9 9v2a3 3 0 0 0 4.5 2.6"/><path d="M5.5 11.5a6.5 6.5 0 0 0 10.2 5.3M18.5 11.5a6.4 6.4 0 0 1-.3 1.9M12 18v3M4 4l16 16"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4" height="6" rx="1.8"/><rect x="16.5" y="14" width="4" height="6" rx="1.8"/>',
  headphonesoff: '<path d="M4 15v-3a8 8 0 0 1 13.2-6M20 12v3"/><rect x="3.5" y="14" width="4" height="6" rx="1.8"/><rect x="16.5" y="14" width="4" height="6" rx="1.8"/><path d="M4 4l16 16"/>',
  sound: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/>',
  chat: '<path d="M6 4.5h12A2.5 2.5 0 0 1 20.5 7v8a2.5 2.5 0 0 1-2.5 2.5h-6L7.5 21v-3.5H6A2.5 2.5 0 0 1 3.5 15V7A2.5 2.5 0 0 1 6 4.5z"/>',
  leave: '<path d="M9.5 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20h3M15.5 8l4 4-4 4M19.5 12H9.5"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  poll: '<path d="M5 20v-7M12 20V4M19 20v-11"/>',
  pick: '<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="8.4" stroke-dasharray="4 4.8"/>',
  coin: '<circle cx="12" cy="12" r="8.2"/><path d="M12 8v8M9.4 9.6h5.2"/>',
  chevd: '<path d="M7 10l5 5 5-5"/>',
  chevr: '<path d="M9.5 6l6 6-6 6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="3"/><path d="M15.5 8.5V7A2.5 2.5 0 0 0 13 4.5H7A2.5 2.5 0 0 0 4.5 7v6A2.5 2.5 0 0 0 7 15.5h1.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5a2.2 2.2 0 0 0 4 0"/>',
  keyboard: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 10h.01M11 10h.01M15 10h.01M7.5 14h9"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12" rx="3"/><path d="M9 20h6M12 16.5V20"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6L18 18M18 6l-1.4 1.4M7.4 16.6L6 18"/>',
  moonl: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  send: '<path d="M12 19V5.5M6 11.5l6-6 6 6"/>',
  users: '<circle cx="9.5" cy="8.5" r="3.5"/><path d="M3.5 19.5a6 6 0 0 1 12 0M16 5.3a3.5 3.5 0 0 1 0 6.4M17.5 14a6 6 0 0 1 3 5.5"/>',
  wave: '<path d="M3 12h2.5l2-6 3 12 3-9 2 3H21"/>',
  volume: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  volumeoff: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4zM16 9.5l4 5M20 9.5l-4 5"/>',
  hash: '<path d="M9 4L7 20M17 4l-2 18M4 9h16M3.5 15h16"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  x: '<path d="M7 7l10 10M17 7L7 17"/>',
  star: '<path d="M12 3.6l2.5 5.4 5.9.7-4.4 4 1.2 5.8L12 16.6l-5.2 2.9L8 13.7l-4.4-4 5.9-.7z"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  overlay: '<rect x="3" y="5" width="18" height="14" rx="3"/><rect x="12" y="11" width="7" height="5.5" rx="1.6"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="3"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="3"/><path d="M10.5 18.5h3"/>',
  replay: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 3.8v4.5H9M10.5 9.3v5.4l4.3-2.7z"/>',
  flask: '<path d="M9.5 4h5M10.5 4v5.5L5 18.5A1.8 1.8 0 0 0 6.6 21h10.8a1.8 1.8 0 0 0 1.6-2.5l-5.5-9V4"/>',
  info: '<circle cx="12" cy="12" r="8.2"/><path d="M12 11.2v4.6M12 8.2h.01"/>',
  home: '<path d="M4.5 10.8L12 4.5l7.5 6.3v6.7a2.5 2.5 0 0 1-2.5 2.5H7a2.5 2.5 0 0 1-2.5-2.5z"/><path d="M10 20v-5h4v5"/>',
  tune: '<rect x="5" y="3" width="6" height="10.5" rx="3"/><path d="M2.5 11a5.5 5.5 0 0 0 9.4 3.9M8 16.8V21"/><path d="M16 8v8M20 5.5v13"/>',
  more: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="3.4"/>',
  talk: '<path d="M12 4a3 3 0 0 1 3 3v4a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v3"/>',
  // room v2: room
  share: '<path d="M12 3.5v11M8 7.5l4-4 4 4"/><path d="M8.5 10.5H7A2.5 2.5 0 0 0 4.5 13v5A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5v-5a2.5 2.5 0 0 0-2.5-2.5h-1.5"/>',
  back: '<path d="M14.5 6l-6 6 6 6"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 18.5V20M18.5 14H20"/>',
  hand: '<path d="M8.5 12.5V6a1.5 1.5 0 0 1 3 0v5.5M11.5 11V4.8a1.5 1.5 0 0 1 3 0V11M14.5 11V6.3a1.5 1.5 0 0 1 3 0v7.2a7 7 0 0 1-7 7h-.3a6 6 0 0 1-4.6-2.2l-2.4-3a1.6 1.6 0 0 1 2.4-2.1l1.4 1.3"/>',
  seat: '<path d="M7.5 11V6.5A2.5 2.5 0 0 1 10 4h4a2.5 2.5 0 0 1 2.5 2.5V11M5.5 11h13l-1.2 4.5H6.7zM7.5 15.5V20M16.5 15.5V20"/>',
  // soundboard
  airhorn: '<path d="M4 10v4h3l7 4V6L7 10H4zM17.5 9a4 4 0 0 1 0 6"/>',
  rimshot: '<path d="M4 9c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 9v6c0 1.7 3.6 3 8 3s8-1.3 8-3V9"/>',
  'sad-trombone': '<path d="M12 5v13M6.5 13l5.5 5.5 5.5-5.5"/>',
  ding: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5a2.2 2.2 0 0 0 4 0"/>',
  buzzer: '<path d="M7 7l10 10M17 7L7 17"/>',
  crickets: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  fanfare: '<circle cx="12" cy="12" r="8"/><path d="M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  boing: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 20, stroke = 1.75, ...rest }: { name: IconName; size?: number; stroke?: number } & Omit<SVGProps<SVGSVGElement>, 'name' | 'stroke' | 'size'>) {
  return (
    <svg
      className="ic"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
      {...rest}
    />
  )
}

/** Filled, rounded glyphs for circles and cards. One family. */
const GLYPH_PATHS: Record<GlyphName, string> = {
  bolt: '<path d="M13.6 3.2L5.8 13.4h5.2l-.7 7.4 7.9-10.2h-5.2z"/>',
  moon: '<path d="M19.6 14.2A8.2 8.2 0 0 1 9.8 4.4a8.2 8.2 0 1 0 9.8 9.8z"/>',
  flame:
    '<path d="M12.6 3C13 6 18 8.4 18 13.4a6 6 0 0 1-12 0c0-2.1 1-3.8 2.3-5 .1 1.6.8 2.6 1.8 3C9.6 8.2 10.4 5 12.6 3z"/><path d="M12 19.4a2.5 2.5 0 0 1-2.5-2.5c0-1.4 1-2.3 2.5-3.7 1.5 1.4 2.5 2.3 2.5 3.7a2.5 2.5 0 0 1-2.5 2.5z" fill="var(--obj,#000)" stroke="none"/>',
  leaf: '<path d="M5.2 18.8C5 10.6 10 5.2 19 5c.1 9-5 13.9-13.8 13.8z"/><path d="M5 19.2c1.8-4.2 4.5-7 8-8.6" fill="none" stroke="var(--obj,#000)" stroke-opacity=".45" stroke-width="1.5"/>',
  star: '<path d="M12 3.6l2.5 5.4 5.9.7-4.4 4 1.2 5.8L12 16.6l-5.2 2.9L8 13.7l-4.4-4 5.9-.7z"/>',
  crown: '<path d="M4.4 8.6l4.3 3.6L12 5.8l3.3 6.4 4.3-3.6-1.3 9.4H5.7z"/>',
  ghost:
    '<path d="M5.6 20.2v-8.7a6.4 6.4 0 0 1 12.8 0v8.7l-2.1-1.7-2.1 1.7-2.2-1.7-2.2 1.7-2.1-1.7z"/><circle cx="9.6" cy="11" r="1.2" fill="var(--obj,#000)" stroke="none"/><circle cx="14.4" cy="11" r="1.2" fill="var(--obj,#000)" stroke="none"/>',
  wave: '<path d="M4.5 10v4M8.5 6.5v11M12.5 3.5v17M16.5 7.5v9M20 10.5v3" fill="none" stroke-width="2.8"/>',
}

export function Glyph({ name, size = 24 }: { name: GlyphName; size?: number }) {
  return (
    <svg
      className="gl"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: GLYPH_PATHS[name] }}
    />
  )
}
