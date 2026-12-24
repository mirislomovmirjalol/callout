/**
 * SDP munging for low-latency voice: tune the Opus fmtp line and ask for
 * 10 ms packets. Everything else in the SDP is left alone.
 */

const OPUS_PARAMS: ReadonlyArray<readonly [string, string]> = [
  ['minptime', '10'],
  ['useinbandfec', '1'],
  ['usedtx', '0'],
  ['stereo', '0'],
  ['sprop-stereo', '0'],
  ['maxaveragebitrate', '40000'],
  ['cbr', '0'],
]

function tuneFmtp(existing: string): string {
  const params = new Map<string, string>()
  for (const part of existing.split(';')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) params.set(trimmed, '')
    else params.set(trimmed.slice(0, eq), trimmed.slice(eq + 1))
  }
  for (const [key, value] of OPUS_PARAMS) params.set(key, value)
  return [...params].map(([k, v]) => (v === '' ? k : `${k}=${v}`)).join(';')
}

function mungeAudioSection(section: string[]): string[] {
  const out = [...section]
  const rtpmap = out.findIndex((l) => /^a=rtpmap:\d+ opus\/48000/i.test(l))
  if (rtpmap !== -1) {
    const pt = /^a=rtpmap:(\d+)/.exec(out[rtpmap])?.[1]
    const fmtpPrefix = `a=fmtp:${pt} `
    const fmtp = out.findIndex((l) => l.startsWith(fmtpPrefix))
    if (fmtp !== -1) out[fmtp] = fmtpPrefix + tuneFmtp(out[fmtp].slice(fmtpPrefix.length))
    else out.splice(rtpmap + 1, 0, fmtpPrefix + tuneFmtp(''))
  }
  if (!out.some((l) => l.startsWith('a=ptime:'))) out.push('a=ptime:10')
  if (!out.some((l) => l.startsWith('a=maxptime:'))) out.push('a=maxptime:10')
  return out
}

export function mungeOpusSdp(sdp: string): string {
  const lines = sdp.split(/\r?\n/)
  if (lines[lines.length - 1] === '') lines.pop()

  const result: string[] = []
  let section: string[] | null = null
  const flush = () => {
    if (section) result.push(...mungeAudioSection(section))
    section = null
  }
  for (const line of lines) {
    if (line.startsWith('m=')) {
      flush()
      if (line.startsWith('m=audio')) {
        section = [line]
        continue
      }
    }
    if (section) section.push(line)
    else result.push(line)
  }
  flush()
  return result.join('\r\n') + '\r\n'
}
