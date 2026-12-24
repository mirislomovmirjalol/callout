// "Use as a normal app": remembered for 30 minutes. No imports, so the phone page can use it without the main app.
const KEY = 'callout.deck.auto.off'
const FOR_MS = 30 * 60_000

export function stayInNormalApp(): void {
  try {
    localStorage.setItem(KEY, String(Date.now() + FOR_MS))
  } catch {
    /* private mode: the choice lasts until the next start */
  }
}

export function normalAppChosen(): boolean {
  try {
    return Number(localStorage.getItem(KEY)) > Date.now()
  } catch {
    return false
  }
}
