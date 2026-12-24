// Share a clip from the phone: the share sheet with the video file and our link (Telegram is one tap from there).
// Clips live only in the PC's browser, so this is also how a clip survives a club PC. Without file sharing (older
// browsers), Telegram's own share page opens with the link, and the video is saved to the phone instead.
import { useState } from 'react'
import { Icon } from './icons'
import { select } from '@/lib/app/haptics'
import { t } from '@/lib/i18n'

const SITE = 'https://callout.elsewise-web.workers.dev'

async function fileOf(url: string, title: string): Promise<File | null> {
  try {
    const blob = await (await fetch(url)).blob()
    const name = `${title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'callout-clip'}.mp4`
    return new File([blob], name, { type: blob.type || 'video/mp4' })
  } catch {
    return null
  }
}

function save(file: File) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

/** `className` adds to the button's own; `tone` is a kit button tone (on-color: white, over a video). */
export function ShareClip({ url, title, className, tone, size }: { url: string; title: string; className?: string; tone?: 'on-color' | 'glass'; size?: 'md' | 'sm' }) {
  const [busy, setBusy] = useState(false)
  const share = async () => {
    select()
    setBusy(true)
    try {
      const text = t('My CS2 replay. Made with Callout:')
      const file = await fileOf(url, title)
      if (file && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title, text: `${text} ${SITE}` }).catch(() => undefined)
        return
      }
      if (file) save(file)
      window.open(`https://t.me/share/url?url=${encodeURIComponent(SITE)}&text=${encodeURIComponent(text)}`, '_blank', 'noopener')
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      type="button"
      className={`ui-btn share${className ? ` ${className}` : ''}`}
      data-tone={tone}
      data-size={size}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation()
        void share()
      }}
    >
      <Icon name="share" size={18} sw={2} />
      {t('Share')}
    </button>
  )
}
