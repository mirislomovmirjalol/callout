// CS2 economy helpers for the squad money card (no browser APIs).
// Simplified on purpose: kill rewards, bomb bonuses and the 16000 cap are ignored.

export const LOSS_BASE = 1400
export const LOSS_STEP = 500
export const LOSS_MAX = 3400
export const WIN_REWARD = 3250

export type BuyCall = 'eco' | 'force' | 'full'

/**
 * Loss bonus for the next loss, from my side's recent results (oldest first). Consecutive losses at the
 * end of the list count: 0 -> 1400, 1 -> 1900 ... capped at 3400. A win resets it.
 * `wins` holds round winners; `team` is my side. Without a team the bonus is the base.
 */
export function lossBonus(wins: readonly ('CT' | 'T')[], team: 'CT' | 'T' | ''): number {
  if (!team) return LOSS_BASE
  let streak = 0
  for (let i = wins.length - 1; i >= 0 && wins[i] !== team; i--) streak++
  return Math.min(LOSS_MAX, LOSS_BASE + LOSS_STEP * streak)
}

/** My least money next round: after a win the 3250 round reward, after a loss the loss bonus. */
export function nextMin(money: number, wins: readonly ('CT' | 'T')[], team: 'CT' | 'T' | ''): { win: number; loss: number } {
  return { win: Math.max(0, money) + WIN_REWARD, loss: Math.max(0, money) + lossBonus(wins, team) }
}

/**
 * Buy call from the squad's average money: average >= 4000 is a full buy; >= 2500 is a force when the loss
 * bonus is still low (below 2400, a save would not fix the next round); anything else is an eco.
 */
export function buyCall(moneys: readonly number[], bonus: number): BuyCall {
  if (moneys.length === 0) return 'eco'
  const avg = moneys.reduce((a, b) => a + b, 0) / moneys.length
  if (avg >= 4000) return 'full'
  if (avg >= 2500 && bonus < 2400) return 'force'
  return 'eco'
}
