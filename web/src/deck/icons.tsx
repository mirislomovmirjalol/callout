import type { ReactNode } from 'react'

const OUTLINE: Record<string, ReactNode> = {
  chevd: <path d="M7 10l5 5 5-5" />,
  chevr: <path d="M9.5 6l6 6-6 6" />,
  chevl: <path d="M14.5 6l-6 6 6 6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  x: <path d="M7 7l10 10M17 7L7 17" />,
  send: <path d="M12 19V5.5M6 11.5l6-6 6 6" />,
  share: <path d="M12 3v11.5M7.5 7.5L12 3l4.5 4.5M5.5 11.5v7A2.5 2.5 0 0 0 8 21h8a2.5 2.5 0 0 0 2.5-2.5v-7" />,
  replay: <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 3.8v4.5H9M10.5 9.3v5.4l4.3-2.7z" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="3" />
      <path d="M11 18.5h2" />
    </>
  ),
  wifioff: <path d="M3 9a14 14 0 0 1 18 0M6 12.5a9 9 0 0 1 12 0M9.2 16a4.3 4.3 0 0 1 5.6 0M4 4l16 16" />,
}

export function Icon({ name, size = 20, sw = 1.75, className }: { name: keyof typeof OUTLINE; size?: number; sw?: number; className?: string }) {
  return (
    <svg className={className ? `ic ${className}` : 'ic'} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {OUTLINE[name]}
    </svg>
  )
}

/** Filled, rounded family: tab bar and the big buttons. */
const FILLED = {
  game: (
    <>
      <path fillRule="evenodd" d="M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4zm0 3a6.2 6.2 0 1 1 0 12.4 6.2 6.2 0 0 1 0-12.4z" />
      <circle cx="12" cy="12" r="2.3" />
      <path d="M11 1.2h2v5h-2zM11 17.8h2v5h-2zM1.2 11h5v2h-5zM17.8 11h5v2h-5z" />
    </>
  ),
  room: (
    <>
      <circle cx="9" cy="8" r="3.7" />
      <path d="M2.6 20a6.4 6.4 0 0 1 12.8 0z" />
      <circle cx="17.2" cy="9" r="2.7" />
      <path d="M16.6 14.1a5.2 5.2 0 0 1 4.9 5.9h-4.2a8 8 0 0 0-2-4.6 5 5 0 0 1 1.3-1.3z" />
    </>
  ),
  plan: <path d="M2.6 6.2l5.6-2.4 7.6 2.4 5.6-2.4v14l-5.6 2.4-7.6-2.4-5.6 2.4zM8.2 3.8v14M15.8 6.2v14" fillRule="evenodd" />,
  film: <path d="M5.8 4.6h12.4a3.2 3.2 0 0 1 3.2 3.2v8.4a3.2 3.2 0 0 1-3.2 3.2H5.8a3.2 3.2 0 0 1-3.2-3.2V7.8a3.2 3.2 0 0 1 3.2-3.2zm4.2 4v6.8l5.6-3.4z" fillRule="evenodd" />,
  chat: <path d="M6 3.8h12A3.2 3.2 0 0 1 21.2 7v8A3.2 3.2 0 0 1 18 18.2h-5.4L8 21.8v-3.6H6A3.2 3.2 0 0 1 2.8 15V7A3.2 3.2 0 0 1 6 3.8z" />,
  sounds: (
    <>
      <rect x="2.6" y="9" width="3.2" height="6" rx="1.6" />
      <rect x="7.6" y="5.5" width="3.2" height="13" rx="1.6" />
      <rect x="12.6" y="2.5" width="3.2" height="19" rx="1.6" />
      <rect x="17.6" y="7" width="3.2" height="10" rx="1.6" />
    </>
  ),
  audio: (
    <>
      <path d="M3.5 9.4h3.6L12 5v14l-4.9-4.4H3.5z" />
      <path d="M15.6 9a4.1 4.1 0 0 1 0 6M18.4 6.3a8 8 0 0 1 0 11.4" fill="none" strokeWidth="2.1" />
    </>
  ),
  alerts: (
    <>
      <path d="M12 2.8a6.2 6.2 0 0 0-6.2 6.2v4.3L4.2 16v1.6h15.6V16l-1.6-2.7V9A6.2 6.2 0 0 0 12 2.8z" />
      <path d="M9.6 19.2h4.8a2.4 2.4 0 0 1-4.8 0z" />
    </>
  ),
  mic: (
    <>
      <rect x="8.2" y="2.4" width="7.6" height="12.4" rx="3.8" />
      <path d="M5 11.4a7 7 0 0 0 14 0M12 18.4v3.2" fill="none" strokeWidth="2.2" />
    </>
  ),
  micoff: (
    <>
      <rect x="8.2" y="2.4" width="7.6" height="12.4" rx="3.8" />
      <path d="M5 11.4a7 7 0 0 0 14 0M12 18.4v3.2" fill="none" strokeWidth="2.2" />
      <path d="M4.2 3.6l16 16.6" fill="none" strokeWidth="2.6" />
    </>
  ),
  headphones: (
    <>
      <path d="M4.2 15v-3a7.8 7.8 0 0 1 15.6 0v3" fill="none" strokeWidth="2.2" />
      <rect x="2.8" y="13" width="5" height="8" rx="2.3" />
      <rect x="16.2" y="13" width="5" height="8" rx="2.3" />
    </>
  ),
  headphonesoff: (
    <>
      <path d="M4.2 15v-3a7.8 7.8 0 0 1 15.6 0v3" fill="none" strokeWidth="2.2" />
      <rect x="2.8" y="13" width="5" height="8" rx="2.3" />
      <rect x="16.2" y="13" width="5" height="8" rx="2.3" />
      <path d="M4.2 3.6l16 16.6" fill="none" strokeWidth="2.6" />
    </>
  ),
  horn: <path d="M3.5 9.6v4.8h3.6l7.4 4.2V5.4L7.1 9.6zM17.4 8.6a4.6 4.6 0 0 1 0 6.8" strokeWidth="2" />,
  drum: <path d="M3.5 8.5c0-1.9 3.8-3.2 8.5-3.2s8.5 1.3 8.5 3.2-3.8 3.2-8.5 3.2-8.5-1.3-8.5-3.2zM3.5 9.6v5.9c0 1.9 3.8 3.2 8.5 3.2s8.5-1.3 8.5-3.2V9.6c-1.7 1.6-5 2.3-8.5 2.3s-6.8-.7-8.5-2.3z" />,
  down: <path d="M10.4 4h3.2v9.6l3.6-3.6 2.2 2.2-7.4 7.4-7.4-7.4L6.8 10l3.6 3.6z" />,
  bell: (
    <>
      <path d="M12 2.8a6.2 6.2 0 0 0-6.2 6.2v4.3L4.2 16v1.6h15.6V16l-1.6-2.7V9A6.2 6.2 0 0 0 12 2.8z" />
      <path d="M9.6 19.2h4.8a2.4 2.4 0 0 1-4.8 0z" />
    </>
  ),
  buzz: <path d="M6.2 4.2l5.8 5.8 5.8-5.8 2 2-5.8 5.8 5.8 5.8-2 2-5.8-5.8-5.8 5.8-2-2 5.8-5.8-5.8-5.8z" />,
  moon: <path d="M19.6 14.2A8.2 8.2 0 0 1 9.8 4.4a8.2 8.2 0 1 0 9.8 9.8z" />,
  party: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.2 14a4.2 4.2 0 0 0 7.6 0M9 9.8h.01M15 9.8h.01" fill="none" stroke="var(--obj, #000)" strokeWidth="1.9" />
    </>
  ),
  spring: <path d="M4 12h2.2l2.6-6.4 3.4 12.8 3-9.4 1.8 3H20" fill="none" strokeWidth="2.4" />,
  more: (
    <>
      <circle cx="5.5" cy="12" r="2.2" />
      <circle cx="12" cy="12" r="2.2" />
      <circle cx="18.5" cy="12" r="2.2" />
    </>
  ),
  plug: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.2l2.8 2.8L16 9.2" fill="none" stroke="var(--obj, #000)" strokeWidth="2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 7.6h.01" fill="none" stroke="var(--obj, #000)" strokeWidth="2.2" />
    </>
  ),
  warn: <path d="M12 3.2l9.6 16.6H2.4zM12 9.4v4.6M12 17h.01" strokeWidth="1.6" />,
}

export function Filled({ name, size = 24 }: { name: keyof typeof FILLED; size?: number }) {
  return (
    <svg className="ic" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {FILLED[name]}
    </svg>
  )
}

/** One glyph per person, chosen by their colour index. */
const GLYPHS: ReactNode[] = [
  <path key="bolt" d="M13.6 3.2L5.8 13.4h5.2l-.7 7.4 7.9-10.2h-5.2z" />,
  <path key="moon" d="M19.6 14.2A8.2 8.2 0 0 1 9.8 4.4a8.2 8.2 0 1 0 9.8 9.8z" />,
  <path key="flame" d="M12.6 3C13 6 18 8.4 18 13.4a6 6 0 0 1-12 0c0-2.1 1-3.8 2.3-5 .1 1.6.8 2.6 1.8 3C9.6 8.2 10.4 5 12.6 3z" />,
  <path key="leaf" d="M5.2 18.8C5 10.6 10 5.2 19 5c.1 9-5 13.9-13.8 13.8z" />,
  <path key="star" d="M12 3.6l2.5 5.4 5.9.7-4.4 4 1.2 5.8L12 16.6l-5.2 2.9L8 13.7l-4.4-4 5.9-.7z" />,
  <path key="crown" d="M4.4 8.6l4.3 3.6L12 5.8l3.3 6.4 4.3-3.6-1.3 9.4H5.7z" />,
  <path key="ghost" d="M5.6 20.2v-8.7a6.4 6.4 0 0 1 12.8 0v8.7l-2.1-1.7-2.1 1.7-2.2-1.7-2.2 1.7-2.1-1.7z" />,
  <path key="wave" d="M4.5 10v4M8.5 6.5v11M12.5 3.5v17M16.5 7.5v9M20 10.5v3" fill="none" strokeWidth="2.8" />,
]

export function Glyph({ index, size = 24 }: { index: number; size?: number }) {
  return (
    <svg className="gl" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      {GLYPHS[((index % GLYPHS.length) + GLYPHS.length) % GLYPHS.length]}
    </svg>
  )
}
