// The stage is the area right of the rail. When the chat column is there, the stage steps aside with a spring.
import { RESIZE, Spring } from './spring'

const spring = new Spring(0, { ...RESIZE, eps: 0.05 })
let el: HTMLElement | null = null
spring.on = (v) => {
  if (el) el.style.right = v ? `${v}px` : ''
}

export function registerStage(node: HTMLElement | null) {
  el = node
  if (el) el.style.right = spring.x ? `${spring.x}px` : ''
}

export const CHAT_INSET = 380

/** Move the stage's right edge. `instant` for first paint and for keyboard actions. */
export function insetStage(px: number, instant = false) {
  if (instant) spring.set(px)
  else void spring.to(px)
}
