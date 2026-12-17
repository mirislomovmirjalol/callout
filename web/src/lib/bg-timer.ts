// A setTimeout that keeps its pace in a hidden tab. Chrome holds a hidden tab's timers to once a second, and after five
// quiet minutes to once a minute; a worker's timers are not held back, and its messages arrive at once. While CS2 runs
// fullscreen the PC tab is hidden, and that is exactly when the phone and the squad need their updates on time.

let worker: Worker | null | undefined
let seq = 0
const waiting = new Map<number, () => void>()

function ticker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    const src = 'onmessage=function(e){setTimeout(function(){postMessage(e.data[0])},e.data[1])}'
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })))
    worker.onmessage = (e: MessageEvent<number>) => {
      const fn = waiting.get(e.data)
      waiting.delete(e.data)
      fn?.()
    }
  } catch {
    worker = null
  }
  return worker
}

/** Calls `fn` after `ms`, hidden tab or not. Returns a cancel function. */
export function bgTimeout(fn: () => void, ms: number): () => void {
  const w = ticker()
  if (!w) {
    const id = window.setTimeout(fn, ms)
    return () => window.clearTimeout(id)
  }
  const id = ++seq
  waiting.set(id, fn)
  w.postMessage([id, Math.max(0, ms)])
  return () => waiting.delete(id)
}
