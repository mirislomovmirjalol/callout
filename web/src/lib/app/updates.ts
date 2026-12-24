// New builds, from the page's side (the service worker is public/sw.js). A new build installs in the background and
// waits; nothing is ever shown and a call is never touched:
//  - a fresh launch opens the newest installed build straight from the worker's cache;
//  - a page that came from the network is that new build already, so the build takes over at once, nothing reloads;
//  - a page that keeps running (an iPhone Home Screen app that only resumes, a club PC tab) takes the new build when it
//    is out of sight and not busy (no call, no recording): the build takes over and the page reloads while hidden.
// A page in a call keeps its own build to the end; the worker keeps that build's files for it.
import { recorderStore } from '@/lib/clips/recorder'
import { sessionStore } from '@/lib/call/session-state'
import { CHECK_EVERY_MS, isBusy, nextStep, reloadAllowed } from './update-core'

const container = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
/** This page's build (web/vite-precache.ts writes it into the page). Empty in dev. */
const pageBuild = document.querySelector<HTMLMetaElement>('meta[name="callout-build"]')?.content ?? ''
const RELOADED_KEY = 'callout.updateReload'

let reg: ServiceWorkerRegistration | null = null
let stale = false
let lastCheck = Date.now()

const busyNow = () => isBusy(sessionStore.get().phase, recorderStore.get().state)

/** The build of a worker, or null if it does not say within a second (an older worker, or the kill switch). */
function buildOf(worker: ServiceWorker | null): Promise<string | null> {
  if (!worker) return Promise.resolve(null)
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = window.setTimeout(() => resolve(null), 1000)
    channel.port1.onmessage = (event: MessageEvent<{ build?: string }>) => {
      window.clearTimeout(timer)
      resolve(typeof event.data?.build === 'string' ? event.data.build : null)
    }
    worker.postMessage({ t: 'build' }, [channel.port2])
  })
}

function reload() {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY)) || null
    if (!reloadAllowed(last, Date.now())) return
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()))
  } catch {
    // no storage: reload anyway, the worker serves the new build so it cannot loop
  }
  location.reload()
}

/** Takes the new build if now is a safe moment. */
function apply() {
  const step = nextStep({ hidden: document.visibilityState === 'hidden', busy: busyNow(), waiting: !!reg?.waiting, stale })
  if (step === 'activate') reg?.waiting?.postMessage({ t: 'skip' })
  else if (step === 'reload') reload()
}

/** A waiting build that is this page's own takes over at once: the page already runs it. */
function adopt() {
  if (pageBuild) reg?.waiting?.postMessage({ t: 'adopt', build: pageBuild })
  apply()
}

/** Tells the registration's workers whether this page is in a call: an install holds its downloads meanwhile. */
function tellBusy(busy: boolean, workers = [reg?.installing, reg?.waiting, reg?.active]) {
  for (const worker of workers) worker?.postMessage({ t: 'busy', busy })
}

function watch(registration: ServiceWorkerRegistration) {
  if (reg === registration) return
  reg = registration
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing
    if (busyNow()) tellBusy(true, [worker])
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') adopt()
    })
  })
  if (busyNow()) tellBusy(true)
  adopt()
}

async function onControllerChange() {
  const controller = container?.controller ?? null
  controller?.postMessage({ t: 'hello', build: pageBuild })
  const build = await buildOf(controller)
  stale = build !== null && build !== pageBuild
  apply()
}

/** Asks for a new build now and then, never during a call (an install downloads in the background). */
function check() {
  if (!reg || busyNow() || Date.now() - lastCheck < CHECK_EVERY_MS) return
  lastCheck = Date.now()
  void reg.update().catch(() => undefined)
}

export function startUpdates() {
  if (!import.meta.env.PROD || !container || !pageBuild) return
  // Tell the worker which build this page runs, so its worklets come from the same build.
  container.controller?.postMessage({ t: 'hello', build: pageBuild })
  container.addEventListener('controllerchange', () => void onControllerChange())
  container.addEventListener('message', (event: MessageEvent<{ t?: string }>) => {
    // The kill switch asks before it reloads a page; a page in a call answers no and reloads itself after the call.
    if (event.data?.t !== 'reload?') return
    const busy = busyNow()
    if (busy) stale = true
    event.ports[0]?.postMessage({ ok: !busy })
  })
  void container.getRegistration().then((r) => r && watch(r)).catch(() => undefined)

  // The first install downloads the whole build: once the page has loaded and is idle, and not during a call.
  let ready = false
  let registered = false
  const register = () => {
    if (!ready || registered || busyNow()) return
    registered = true
    void container.register('/sw.js').then(watch).catch(() => undefined)
  }
  const idle = window.requestIdleCallback as typeof window.requestIdleCallback | undefined
  const later = () => {
    const go = () => {
      ready = true
      register()
    }
    if (idle) idle(go, { timeout: 4000 })
    else window.setTimeout(go, 1500)
  }
  if (document.readyState === 'complete') later()
  else window.addEventListener('load', later, { once: true })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') apply()
    else check()
  })
  // A call that ends (or a recording that stops), maybe while the page is out of sight.
  let wasBusy = busyNow()
  const onState = () => {
    const busy = busyNow()
    if (busy !== wasBusy) tellBusy(busy)
    if (wasBusy && !busy) {
      register()
      apply()
    }
    wasBusy = busy
  }
  sessionStore.subscribe(onState)
  recorderStore.subscribe(onState)
}
