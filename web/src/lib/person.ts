import tokens from '@shared/tokens.json'

const COUNT = tokens.people.length

/** CSS colour of a teammate: the server's `color` wraps around the palette. */
export const personColor = (color: number | undefined) => `var(--person-${(color ?? 0) % COUNT})`

/** Ink for text that sits on a teammate colour. */
export const ON_PERSON = 'var(--on-person)'
