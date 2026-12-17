// Helpers for the browser e2e scripts: a new space starts with the Lobby only, so a script that needs a second
// channel makes it first, the way a person would (`create_channel`).

/**
 * Join `space` with a raw WebSocket and create the named channels (each moves its maker in). Call `close()` once a
 * real participant has joined: the made channels live as long as the space has somebody in it, and the maker must
 * not stay as a stray member of a channel the browsers count peers in.
 */
export async function makeChannels(baseUrl, space, names, name = 'Maker') {
  const ws = new WebSocket(baseUrl.replace(/^http/, 'ws') + '/ws');
  const inbox = [];
  ws.onmessage = (ev) => inbox.push(JSON.parse(ev.data));
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('maker: websocket error'));
  });
  const next = async (pred, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = inbox.findIndex(pred);
      if (i !== -1) return inbox.splice(i, 1)[0];
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('maker: timed out waiting for a message');
  };
  ws.send(JSON.stringify({ t: 'join', space, name, password: '', muted: false, deafened: false }));
  const w = await next((m) => m.t === 'welcome' || m.t === 'error');
  if (w.t !== 'welcome') throw new Error(`maker could not join: ${JSON.stringify(w)}`);
  for (const n of names) {
    ws.send(JSON.stringify({ t: 'create_channel', name: n }));
    await next((m) => m.t === 'moved' || m.t === 'error');
  }
  return { close: () => ws.close() };
}
