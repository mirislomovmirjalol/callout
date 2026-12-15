/** Opens a space in the desktop app, which registers the callout:// scheme. */
export function appLink(space = ''): string {
  const params = `server=${encodeURIComponent(location.origin)}${space ? `&space=${encodeURIComponent(space)}` : ''}`
  return `callout://join?${params}`
}
