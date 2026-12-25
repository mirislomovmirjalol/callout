/* Callout fast lane, the middle: moves packets between the audio thread (lane.js) and each friend's data channel.
 * A worker, so a busy page or a tab behind the game never holds a voice up. Driven by src/lib/call/lane.ts. */
const links = new Map()
/** Bytes a channel may have waiting. More means the network is behind, and an old packet is worth nothing. */
const MAX_WAITING = 4096

function fromMic({ data }) {
  for (const link of links.values()) {
    if (link.on && link.channel.readyState === 'open' && link.channel.bufferedAmount < MAX_WAITING) {
      try {
        link.channel.send(data)
      } catch {
        // closing: the page removes it
      }
    }
  }
}

onmessage = ({ data }) => {
  if (data.t === 'mic') data.port.onmessage = fromMic
  else if (data.t === 'add') {
    const { id, channel, port } = data
    channel.binaryType = 'arraybuffer'
    channel.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) port.postMessage(event.data, [event.data])
    }
    links.set(id, { channel, on: false })
  } else if (data.t === 'send') {
    const link = links.get(data.id)
    if (link) link.on = data.on
  } else if (data.t === 'remove') {
    links.get(data.id)?.channel.close()
    links.delete(data.id)
  }
}
