const PATH = [
  'M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.5-1A4.5 4.5 0 0 1 17 18z',
  'M13 2L5 14h6l-1 8 8-12h-6z',
  'M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-10z',
  'M12 8a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM12 8V4h3',
]
const TINT = ['var(--fg-2)', 'var(--gold)', 'var(--orange)', 'var(--red)']

/** A grenade by its kind (playbook-core Nade.k): smoke, flash, molotov, HE. */
export function NadeIcon({ k, size = 22 }: { k: number; size?: number }) {
  const c = TINT[k] ?? TINT[0]
  return (
    <svg className="pl-ni" width={size} height={size} viewBox="0 0 24 24" style={{ fill: k === 3 ? 'none' : c, stroke: c }} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={PATH[k] ?? PATH[0]} />
    </svg>
  )
}
