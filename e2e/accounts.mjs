// Accounts e2e against `wrangler dev` with the test build (test-only sign-in provider) and a local D1.
//
//   node accounts.mjs                       starts and stops its own `wrangler dev` (needs network once for npx)
//   BASE_URL=http://localhost:8788 node accounts.mjs    uses a server you already started from cloud/ with
//                                                       `wrangler dev --config wrangler.test.toml`
import { randomBytes } from 'node:crypto';
import { accountsUi } from './lib/accounts-ui.mjs';
import { Client, check, failures, sleep, startServer, until, ws } from './lib/accounts.mjs';

const server = await startServer();
const BASE = server.base;
const run = randomBytes(3).toString('hex');
const mk = (name, ua) => new Client(BASE, name, ua);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Safari/604.1';
const CLUB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';

/** Sign a new test user up (or in) on a personal device. */
async function signUp(c, id, name, kind = 'phone') {
  const r = await c.post('/api/auth/test', { id: `${id}-${run}`, name, kind });
  return r;
}
/** The club PC asks for a QR; the phone approves with the right number. */
async function qrLogin(pc, phone) {
  const q = (await pc.post('/api/qr/start')).json;
  const info = (await phone.get(`/api/qr/info?code=${q.code}`)).json;
  const ap = await phone.post('/api/qr/approve', { code: q.code, number: q.match });
  const cl = await pc.post('/api/qr/claim', { id: q.id, pollKey: q.pollKey });
  return { q, info, ap, cl };
}

try {
  // ---- config ----
  {
    const c = mk();
    const r = await c.get('/api/config');
    check('config says which providers are on (google/telegram off without secrets, steam stub off)', r.json?.providers?.google === false && r.json.providers.telegram === false && r.json.providers.steam === false && r.json.providers.test === true, JSON.stringify(r.json));
  }

  // ---- providers that are not configured ----
  {
    const c = mk();
    const r = await c.get('/api/auth/google/start?kind=phone', {});
    check('Google and Telegram are cleanly off when their secrets are unset', r.status === 404 && r.json?.error === 'provider_off' && (await c.get('/api/auth/telegram/start')).status === 404);
    check('a callback without its own start is refused', (await c.get('/api/auth/google/callback?code=x&state=y')).status === 404);
    check('Steam is a stub', (await c.get('/api/auth/steam/start')).status === 501);
  }

  // ---- sign-up and cookie shape ----
  const ana = mk('ana', IPHONE);
  {
    const r = await signUp(ana, 'ana', 'Ana');
    const sc = ana.lastSetCookie[0] || '';
    check('sign-up creates a user and a session', r.status === 200 && r.json.new === true);
    check('personal cookie: HttpOnly, SameSite=Lax, one year, 256-bit token', /HttpOnly/.test(sc) && /SameSite=Lax/.test(sc) && /Max-Age=31536000/.test(sc) && /callout_sid=[A-Za-z0-9_-]{43};/.test(sc), sc);
    const me = await ana.get('/api/me');
    check('/api/me shows the user and a phone device', me.json?.user?.name === 'Ana' && me.json.device.kind === 'phone');
    const again = mk('ana2', IPHONE);
    const r2 = await signUp(again, 'ana', 'Ana');
    check('signing in again finds the same user', r2.json.new === false && r2.json.user === r.json.user);
  }

  // ---- CSRF ----
  {
    const evil = await ana.post('/api/me'.replace('me', 'logout'), {}, { origin: 'https://evil.example' });
    check('cross-site POST refused (wrong Origin)', evil.status === 403 && evil.json.error === 'bad_origin');
    const none = await ana.post('/api/logout', {}, { origin: null });
    check('POST without Origin refused', none.status === 403);
    const patch = await ana.patch('/api/me', { name: 'Hacked' }, { origin: 'http://localhost:9999' });
    check('cross-site PATCH refused', patch.status === 403);
    check('still signed in after refused requests', (await ana.get('/api/me')).status === 200);
  }

  // ---- QR approve ----
  const pc1 = mk('pc1', CLUB);
  let pcDeviceId;
  {
    const q = (await pc1.post('/api/qr/start')).json;
    check('QR start returns id, poll key, code, 2-digit number, 60 s expiry', q.id && q.pollKey?.length === 43 && q.code?.length === 43 && q.match >= 10 && q.match <= 99 && q.codeExpiresAt - Date.now() < 61_000 && q.codeExpiresAt - Date.now() > 50_000);
    const sock = ws(BASE, `/api/qr/ws?id=${q.id}`, pc1.wsHeaders());
    await sock.opened;
    const anon = await mk('anon').get(`/api/qr/info?code=${q.code}`);
    check('anonymous phone sees which PC asks but no number choices', anon.json?.label === 'Chrome on Windows' && anon.json.choices === undefined && anon.json.signedIn === false, JSON.stringify(anon.json));
    const info = (await ana.get(`/api/qr/info?code=${q.code}`)).json;
    check('signed-in phone sees browser, time and three choices that include the real number', info.label === 'Chrome on Windows' && info.requestedAt > 0 && info.choices?.length === 3 && info.choices.includes(q.match), JSON.stringify(info));
    check('the poll key is not the code and the phone never sees the match number alone', JSON.stringify(info).indexOf(q.pollKey) < 0);
    const before = (await pc1.post('/api/qr/poll', { id: q.id, pollKey: q.pollKey })).json;
    check('PC polls: pending', before.status === 'pending');
    const noAuth = await mk('anon').post('/api/qr/approve', { code: q.code, number: q.match });
    check('approve needs a signed-in phone', noAuth.status === 401);
    const ap = await ana.post('/api/qr/approve', { code: q.code, number: q.match });
    check('phone approves with the right number', ap.status === 200);
    const msg = await sock.wait((m) => m.t === 'status');
    check('PC is told by WebSocket within a second', msg?.status === 'approved');
    sock.close();
    const poll = (await pc1.post('/api/qr/poll', { id: q.id, pollKey: q.pollKey })).json;
    check('PC polling sees approved too', poll.status === 'approved');
    const wrongKey = await pc1.post('/api/qr/claim', { id: q.id, pollKey: 'A'.repeat(43) });
    check('claim with a wrong poll key fails', wrongKey.status === 404);
    const cl = await pc1.post('/api/qr/claim', { id: q.id, pollKey: q.pollKey });
    const sc = pc1.lastSetCookie[0] || '';
    check('PC claims its own club session', cl.status === 200);
    check('club cookie is a browser-session cookie (no Max-Age, no Expires), HttpOnly, Lax', /HttpOnly/.test(sc) && /SameSite=Lax/.test(sc) && !/Max-Age|Expires/i.test(sc), sc);
    const me = await pc1.get('/api/me');
    check('club session is the approver user, kind pc', me.json?.user?.name === 'Ana' && me.json.device.kind === 'pc');
    const left = me.json.device.expiresAt - Date.now();
    check('club session ends in 12 hours', left > 11.9 * 3600e3 && left <= 12 * 3600e3);
    pcDeviceId = me.json.device.id;
    check('phone and PC have different tokens', ana.jar.get('callout_sid') !== pc1.jar.get('callout_sid'));
    const again = await pc1.post('/api/qr/claim', { id: q.id, pollKey: q.pollKey });
    check('claiming twice (replay) fails', again.status === 409);
    const reuse = await ana.post('/api/qr/approve', { code: q.code, number: q.match });
    check('approving a used code fails', reuse.status === 404);
    const reinfo = await ana.get(`/api/qr/info?code=${q.code}`);
    check('used code shows nothing', reinfo.status === 404);
  }

  // ---- club PC cannot approve, list devices shows both ----
  {
    const q = (await mk('x').post('/api/qr/start')).json;
    const r = await pc1.post('/api/qr/approve', { code: q.code, number: q.match });
    check('a club PC session cannot approve other logins', r.status === 403 && r.json.error === 'personal_device_only');
    const list = (await ana.get('/api/devices')).json.devices;
    const pcDev = list.find((d) => d.id === pcDeviceId);
    check('device list shows the phone (current) and the club PC with its label', list.length === 3 && list.find((d) => d.current)?.kind === 'phone' && pcDev?.kind === 'pc' && pcDev.label === 'Chrome on Windows' && pcDev.via === 'qr');
  }

  // ---- deny ----
  {
    const pc = mk('pc', CLUB);
    const q = (await pc.post('/api/qr/start')).json;
    const sock = ws(BASE, `/api/qr/ws?id=${q.id}`, pc.wsHeaders());
    await sock.opened;
    const d = await ana.post('/api/qr/deny', { code: q.code });
    const msg = await sock.wait((m) => m.t === 'status');
    check('deny: phone denies, PC is told', d.status === 200 && msg?.status === 'denied');
    sock.close();
    check('after deny the PC cannot claim', (await pc.post('/api/qr/claim', { id: q.id, pollKey: q.pollKey })).status === 409);
    check('after deny the code is dead', (await ana.post('/api/qr/approve', { code: q.code, number: q.match })).status === 404);
    check('PC has no session after deny', (await pc.get('/api/me')).status === 401);
  }

  // ---- wrong number burns the request ----
  {
    const pc = mk('pc', CLUB);
    const q = (await pc.post('/api/qr/start')).json;
    const wrong = q.match === 10 ? 11 : 10;
    const r = await ana.post('/api/qr/approve', { code: q.code, number: wrong });
    check('wrong number is refused', r.status === 403 && r.json.error === 'wrong_number');
    const r2 = await ana.post('/api/qr/approve', { code: q.code, number: q.match });
    check('and the request is burned: the right number afterwards fails too', r2.status === 404);
    check('PC sees denied', (await pc.post('/api/qr/poll', { id: q.id, pollKey: q.pollKey })).json.status === 'denied');
  }

  // ---- expiry and refresh ----
  {
    const pc = mk('pc', CLUB);
    const q = (await pc.post('/api/qr/start')).json;
    await pc.post('/_test'.replace('/_test', '/api/_test/age-login'), { id: q.id });
    check('expired QR shows as expired to the PC', (await pc.post('/api/qr/poll', { id: q.id, pollKey: q.pollKey })).json.status === 'expired');
    check('phone cannot see an expired code', (await ana.get(`/api/qr/info?code=${q.code}`)).status === 404);
    check('phone cannot approve an expired code', (await ana.post('/api/qr/approve', { code: q.code, number: q.match })).status === 404);
    const rf = (await pc.post('/api/qr/refresh', { id: q.id, pollKey: q.pollKey })).json;
    check('PC refreshes: new code and number, old code dead', rf.code && rf.code !== q.code && (await ana.get(`/api/qr/info?code=${q.code}`)).status === 404 && (await ana.get(`/api/qr/info?code=${rf.code}`)).status === 200);
    const okAp = await ana.post('/api/qr/approve', { code: rf.code, number: rf.match });
    check('refreshed code can be approved', okAp.status === 200);
    const noKey = await pc.post('/api/qr/refresh', { id: q.id, pollKey: 'B'.repeat(43) });
    check('refresh needs the poll key', noKey.status === 404);
    const pc2 = mk('pc2', CLUB);
    const q2 = (await pc2.post('/api/qr/start')).json;
    await pc2.post('/api/_test/age-login', { id: q2.id, hard: true });
    check('a request past its hard limit is gone', (await pc2.post('/api/qr/poll', { id: q2.id, pollKey: q2.pollKey })).json.status === 'gone');
  }

  // ---- guessing: rate limits ----
  {
    const g = mk('guess');
    let limited = 0;
    for (let i = 0; i < 30; i++) {
      const r = await g.get(`/api/qr/info?code=${randomBytes(32).toString('base64url')}`);
      if (r.status === 429) limited++;
    }
    check('guessing QR codes hits the rate limit', limited > 0);
    const pc = mk('pc', CLUB);
    let n = 0;
    for (let i = 0; i < 12; i++) if ((await pc.post('/api/qr/start')).status === 429) n++;
    check('starting many QR requests is rate limited', n > 0);
  }

  // ---- club session expiry ----
  {
    const pc = mk('pc', CLUB);
    const ph = mk('ph', IPHONE);
    await signUp(ph, 'club', 'Club');
    const r = await qrLogin(pc, ph);
    check('second QR sign-in works', r.cl.status === 200);
    const id = (await pc.get('/api/me')).json.device.id;
    await pc.post('/api/_test/age-device', { id });
    const me = await pc.get('/api/me');
    check('club session past its 12 hours is refused by the server', me.status === 401);
    check('and the phone stays signed in', (await ph.get('/api/me')).status === 200);
  }

  // ---- direct sign-in kinds ----
  {
    const own = mk('own', IPHONE);
    await signUp(own, 'kinds', 'K', 'phone');
    check('own device: phone kind', (await own.get('/api/me')).json.device.kind === 'phone');
    const shared = mk('shared', CLUB);
    await signUp(shared, 'kinds', 'K', null);
    const sc = shared.lastSetCookie[0] || '';
    check('unspecified device kind is treated as a club PC (session cookie, 12 h)', !/Max-Age/.test(sc) && (await shared.get('/api/me')).json.device.kind === 'pc');
  }

  // ---- remote sign-out ----
  {
    const ph = mk('ph', IPHONE), pc = mk('pc', CLUB), pc2 = mk('pc2', CLUB);
    await signUp(ph, 'remote', 'Remote');
    await qrLogin(pc, ph);
    await qrLogin(pc2, ph);
    const list = (await ph.get('/api/devices')).json.devices;
    const target = (await pc.get('/api/me')).json.device.id;
    const self = await pc.post('/api/devices/revoke', { id: list.find((d) => d.current)?.id ?? 'x' });
    check('club PC cannot sign the phone out', self.status === 403 || self.status === 404);
    const r = await ph.post('/api/devices/revoke', { id: target });
    check('phone signs one club PC out remotely', r.status === 200 && (await pc.get('/api/me')).status === 401);
    check('other devices unaffected', (await pc2.get('/api/me')).status === 200 && (await ph.get('/api/me')).status === 200);
    const other = mk('other', IPHONE);
    await signUp(other, 'someone-else', 'Else');
    const steal = await other.post('/api/devices/revoke', { id: (await pc2.get('/api/me')).json.device.id });
    check("cannot sign out another user's device", steal.status === 404 && (await pc2.get('/api/me')).status === 200);
    const out = await pc2.post('/api/logout');
    check('a PC signs itself out', out.status === 200 && (await pc2.get('/api/me')).status === 401);
    await qrLogin(pc, ph);
    const all = await ph.post('/api/devices/revoke-all');
    check('sign out everywhere: every device including the phone', all.status === 200 && (await pc.get('/api/me')).status === 401);
    check('the phone cookie was cleared', (await ph.get('/api/me')).status === 401);
  }

  // ---- sign-up on the phone inside the QR flow ----
  {
    const pc = mk('pc', CLUB);
    const q = (await pc.post('/api/qr/start')).json;
    const fresh = mk('fresh', IPHONE);
    const before = (await fresh.get(`/api/qr/info?code=${q.code}`)).json;
    check('new user opens the QR link: told to sign in first', before.signedIn === false);
    const su = await signUp(fresh, 'newbie', 'Newbie');
    const info = (await fresh.get(`/api/qr/info?code=${q.code}`)).json;
    check('after signing up in the same flow the phone can approve', su.json.new === true && info.choices?.includes(q.match));
    await fresh.post('/api/qr/approve', { code: q.code, number: q.match });
    const cl = await pc.post('/api/qr/claim', { id: q.id, pollKey: q.pollKey });
    check('PC gets the new user session', cl.status === 200 && (await pc.get('/api/me')).json.user.name === 'Newbie');
  }

  await squadsAndRooms();
  await friendsAndPresence();
  if (process.env.NO_UI !== '1') await accountsUi({ BASE, IPHONE, CLUB });
} finally {
  server.stop();
}


async function friendsAndPresence() {
  const person = async (id, name) => { const c = mk(id, IPHONE); const r = await signUp(c, id, name); c.uid = r.json.user; return c; };
  const [al, bo, ca] = [await person('fr-al', 'Alice'), await person('fr-bo', 'Bob'), await person('fr-ca', 'Carol')];
  const open = async (c) => { const w = ws(BASE, '/api/ws', c.wsHeaders()); await w.opened; return w; };
  const pres = (w, uid, pred = () => true) => w.wait((m) => m.t === 'presence' && m.uid === uid && pred(m));

  check('account socket needs a session', await ws(BASE, '/api/ws', { Origin: BASE }).opened.then(() => false, () => true));
  check('account socket refuses a foreign page', await ws(BASE, '/api/ws', { ...al.wsHeaders(), Origin: 'https://evil.example' }).opened.then(() => false, () => true));
  const wa = await open(al), wb = await open(bo);
  check('account socket greets with an empty roster', (await wa.wait((m) => m.t === 'hello'))?.friends.length === 0);

  // add by code
  const code = (await bo.post('/api/friends/code')).json.code;
  check('friend code', typeof code === 'string' && code.length === 12);
  check('look up a code shows who it is', (await al.get(`/api/friends/lookup?code=${code}`)).json?.name === 'Bob');
  check('cannot friend yourself', (await bo.post('/api/friends/request', { code })).status === 400);
  check('a stranger without code or shared squad is refused', (await ca.post('/api/friends/request', { uid: al.uid })).json?.error === 'no_shared_squad');
  check('a wrong code finds nobody', (await al.post('/api/friends/request', { code: 'nope' })).status === 404);
  const rq = await al.post('/api/friends/request', { code });
  check('request by code', rq.json?.status === 'out');
  const note = await wb.wait((m) => m.t === 'friend' && m.ev === 'request');
  check('the other side is notified on its socket', note?.uid === al.uid && note.name === 'Alice');
  check('lists show incoming and outgoing', (await bo.get('/api/friends')).json.incoming[0]?.uid === al.uid && (await al.get('/api/friends')).json.outgoing[0]?.uid === bo.uid);
  check('accepting needs a request addressed to you', (await al.post('/api/friends/accept', { uid: bo.uid })).status === 404);
  const before = wa.events.length;
  check('accept', (await bo.post('/api/friends/accept', { uid: al.uid })).json?.status === 'friend');
  check('the requester is told it was accepted', !!(await wa.wait((m) => m.t === 'friend' && m.ev === 'accepted')));
  check('new friends see each other online right away', (await pres(wa, bo.uid))?.online === true && (await pres(wb, al.uid))?.online === true);

  // presence follows rooms, invisibility, and the socket
  const squad = (await al.post('/api/squads', { name: 'Friends Room' })).json;
  const room = ws(BASE, `/ws?space=${squad.room}`, al.wsHeaders());
  await room.opened; room.send({ t: 'join', space: squad.room, name: 'Alice' });
  const p1 = await pres(wb, al.uid, (m) => m.squad);
  check('friends see which squad room I am in', p1?.squad?.id === squad.id && p1.squad.name === 'Friends Room', JSON.stringify(p1));
  room.close();
  check('and when I leave it', !!(await pres(wb, al.uid, (m) => m.online && m.squad === null)));
  await al.patch('/api/me', { invisible: true });
  check('invisible: friends see me offline', !!(await pres(wb, al.uid, (m) => m.online === false)));
  const wb2 = await open(bo);
  const hello = await wb2.wait((m) => m.t === 'hello');
  check('a fresh friend socket does not reveal an invisible friend', hello.friends.find((f) => f.uid === al.uid)?.online === false);
  wb2.close();
  check('I still see my friends while invisible', (await wa.wait((m) => m.t === 'invisible'))?.on === true);
  await al.patch('/api/me', { invisible: false });
  check('visible again', !!(await pres(wb, al.uid, (m) => m.online === true)));
  const wcc = await open(ca);
  await sleep(300);
  check('a non-friend receives no presence', !wcc.events.some((m) => m.t === 'presence'));
  wcc.close();
  wa.close();
  check('closing the socket shows me offline', !!(await pres(wb, al.uid, (m) => m.online === false)));
  const wa2 = await open(al);
  const h2 = await wa2.wait((m) => m.t === 'hello');
  check('roster on connect lists friends with their state', h2.friends.length === 1 && h2.friends[0].uid === bo.uid && h2.friends[0].online === true);
  check('and the friend sees me come back', !!(await pres(wb, al.uid, (m) => m.online === true)));

  // friends by shared squad, blocking
  const inv = (await al.post(`/api/squads/${squad.id}/invite`)).json.invite;
  await ca.post('/api/squads/join', { code: inv });
  check('people in the same squad can add each other by id', (await ca.post('/api/friends/request', { uid: al.uid })).json?.status === 'out');
  check('block removes the request and hides me', (await al.post('/api/friends/block', { uid: ca.uid })).status === 200 && (await ca.get('/api/friends')).json.outgoing.length === 0);
  check('a blocked person cannot find me or ask again', (await ca.post('/api/friends/request', { uid: al.uid })).status === 404);
  check('I must unblock before asking them', (await al.post('/api/friends/request', { uid: ca.uid })).json?.error === 'unblock_first');
  check('blocked list', (await al.get('/api/friends')).json.blocked[0]?.uid === ca.uid);
  await al.post('/api/friends/unblock', { uid: ca.uid });
  check('unblock', (await al.get('/api/friends')).json.blocked.length === 0);
  check('block a friend: friendship ends and presence stops', (await bo.post('/api/friends/block', { uid: al.uid })).status === 200 && !!(await pres(wa2, bo.uid, (m) => m.online === false)) && (await al.get('/api/friends')).json.friends.length === 0);
  await bo.post('/api/friends/unblock', { uid: al.uid });
  await al.post('/api/friends/request', { code });
  await bo.post('/api/friends/accept', { uid: al.uid });
  check('friends again after unblocking and a new request', (await al.get('/api/friends')).json.friends.length === 1);
  check('remove a friend', (await al.post('/api/friends/remove', { uid: bo.uid })).status === 200 && (await bo.get('/api/friends')).json.friends.length === 0);
  const wrongNew = await ca.post('/api/friends/accept', { uid: bo.uid });
  check('accepting a request nobody made fails', wrongNew.status === 404);

  // remote sign-out closes the account socket
  const phone2 = mk('fr-al2', IPHONE);
  await signUp(phone2, 'fr-al', 'Alice');
  const w2 = await open(phone2);
  await w2.wait((m) => m.t === 'hello');
  const dev = (await phone2.get('/api/me')).json.device.id;
  await al.post('/api/devices/revoke', { id: dev });
  check('signing a device out closes its account socket', !!(await w2.wait((m) => m.t === 'signed_out')));
  wa2.close(); wb.close(); w2.close();
}

async function squadsAndRooms() {
  const person = async (id, name) => { const c = mk(id, IPHONE); const r = await signUp(c, id, name); c.uid = r.json.user; return c; };
  const [host, bob, carol] = [await person('sq-host', 'Hosty'), await person('sq-bob', 'Bob'), await person('sq-carol', 'Carol')];
  const peersOf = (m) => (m?.channels || []).flatMap((c) => c.peers);
  const enter = async (c, room, name) => {
    const w = ws(BASE, `/ws?space=${room}`, c.wsHeaders());
    await w.opened;
    w.send({ t: 'join', space: room, name });
    const first = await w.wait((m) => m.t === 'welcome' || m.t === 'error');
    return { w, first };
  };

  // create, invite, join
  const created = await host.post('/api/squads', { name: '  Night Raid ' });
  const sq = created.json;
  check('create a squad: host role, room name, invite code', created.status === 200 && sq.role === 'host' && sq.room === `sq-${sq.id}` && sq.name === 'Night Raid' && sq.invite?.length === 16);
  const prev = await mk('anon').get(`/api/squads/invite?code=${sq.invite}`);
  check('invite preview shows the squad name and size', prev.json?.name === 'Night Raid' && prev.json.members === 1);
  check('an unsigned person cannot join', (await mk('anon').post('/api/squads/join', { code: sq.invite })).status === 401);
  check('a wrong invite is refused', (await bob.post('/api/squads/join', { code: 'zzzzzzzzzzzzzzzz' })).status === 404);
  const j = await bob.post('/api/squads/join', { code: sq.invite });
  check('invite link joins as guest', j.status === 200 && j.json.role === 'guest');
  const detail = (await host.get(`/api/squads/${sq.id}`)).json;
  check('members list has host and guest', detail.members.length === 2 && detail.members.find((m) => m.uid === bob.uid)?.role === 'guest' && detail.members.find((m) => m.uid === host.uid)?.role === 'host');
  check('a non-member cannot read the squad', (await carol.get(`/api/squads/${sq.id}`)).status === 404);
  check('my squads', (await bob.get('/api/squads')).json.squads[0]?.id === sq.id);

  // the room admits members only, and carries the verified identity
  const anon = ws(BASE, `/ws?space=${sq.room}`, { Origin: BASE });
  await anon.opened; anon.send({ t: 'join', space: sq.room, name: 'Sneak' });
  check('a guest with just a name cannot enter a squad room', (await anon.wait((m) => m.t === 'error'))?.code === 'not_member');
  const nm = await enter(carol, sq.room, 'Carol');
  check('a signed-in non-member cannot enter either', nm.first?.code === 'not_member');
  const h = await enter(host, sq.room, 'Hosty');
  check('host enters the squad room', h.first.t === 'welcome');
  const hsq = await h.w.wait((m) => m.t === 'squad');
  check('host is told its role and the squad', hsq?.role === 'host' && hsq.name === 'Night Raid' && hsq.locked === false);
  const b = await enter(bob, sq.room, 'Bob');
  const bsq = await b.w.wait((m) => m.t === 'squad');
  check('guest enters, role guest', b.first.t === 'welcome' && bsq?.role === 'guest');
  const peers = peersOf(b.first);
  check('peers carry the verified account id; the host is marked', peers.find((p) => p.name === 'Hosty')?.uid === host.uid && peers.find((p) => p.name === 'Hosty')?.host === true && peers.find((p) => p.name === 'Bob')?.uid === bob.uid && !peers.find((p) => p.name === 'Bob')?.host, JSON.stringify(peers));
  const bobPeer = peers.find((p) => p.name === 'Bob');

  // a guest is refused host actions
  b.w.send({ t: 'kick', to: peersOf(b.first).find((p) => p.name === 'Hosty').id });
  check('a guest cannot remove the host', (await b.w.wait((m) => m.t === 'error'))?.code === 'forbidden');
  b.w.send({ t: 'lock', locked: true });
  check('a guest cannot lock the room', (await b.w.wait((m) => m.t === 'error' && m !== null, 2000)) !== null);
  check('the room is still unlocked', (await host.get(`/api/squads/${sq.id}`)).json.locked === false);
  check('a guest cannot use the API for host actions', (await bob.patch(`/api/squads/${sq.id}`, { locked: true })).status === 403 && (await bob.post(`/api/squads/${sq.id}/kick`, { uid: host.uid })).status === 403 && (await bob.post(`/api/squads/${sq.id}/invite`)).status === 403 && (await bob.del(`/api/squads/${sq.id}`)).status === 403);

  // host locks: new people are refused, members stay
  h.w.send({ t: 'lock', locked: true });
  const lk = await b.w.wait((m) => m.t === 'squad' && m.locked === true);
  check('host locks the room and members are told', !!lk && (await host.get(`/api/squads/${sq.id}`)).json.locked === true);
  check('a locked squad refuses new people even with the invite', (await carol.post('/api/squads/join', { code: sq.invite })).json?.error === 'squad_locked');
  h.w.send({ t: 'lock', locked: false });
  await b.w.wait((m) => m.t === 'squad' && m.locked === false);

  // host removes a guest, from inside the room
  h.w.send({ t: 'kick', to: bobPeer.id });
  const kicked = await b.w.wait((m) => m.t === 'kicked');
  check('host removes a guest in the room: the guest is sent out', !!kicked);
  await sleep(300);
  check('the guest is no longer a member', (await bob.get(`/api/squads/${sq.id}`)).status === 404);
  const re = await enter(bob, sq.room, 'Bob');
  check('and cannot come back into the room', re.first?.code === 'not_member');
  const gone = await h.w.wait((m) => m.t === 'space' && !peersOf(m).some((p) => p.name === 'Bob') && h.w.events.indexOf(m) > h.w.events.findIndex((x) => x.t === 'space' && peersOf(x).some((p) => p.name === 'Bob')));
  check('the host sees the guest leave', !!gone);
  h.w.send({ t: 'kick', to: peersOf(h.first).find((p) => p.name === 'Hosty').id });
  check('the host cannot remove themselves', (await h.w.wait((m) => m.t === 'error'))?.code === 'bad_request');

  // reset invite, rename, rejoin, API removal, transfer
  const ri = await host.post(`/api/squads/${sq.id}/invite`);
  check('reset invite: the old link stops working, the new one works', ri.json.invite !== sq.invite && (await carol.post('/api/squads/join', { code: sq.invite })).status === 404 && (await bob.post('/api/squads/join', { code: ri.json.invite })).status === 200);
  check('rename (host only)', (await host.patch(`/api/squads/${sq.id}`, { name: 'Day Raid' })).status === 200 && (await bob.get(`/api/squads/${sq.id}`)).json.name === 'Day Raid');
  const b2 = await enter(bob, sq.room, 'Bob');
  check('rejoined member enters again', b2.first.t === 'welcome');
  check('host removes a member by API: their open socket is closed', (await host.post(`/api/squads/${sq.id}/kick`, { uid: bob.uid })).status === 200 && !!(await b2.w.wait((m) => m.t === 'kicked')));
  await bob.post('/api/squads/join', { code: ri.json.invite });
  check('host cannot leave while others are in', (await host.post(`/api/squads/${sq.id}/leave`)).status === 403);
  check('transfer host to a member', (await host.post(`/api/squads/${sq.id}/transfer`, { uid: bob.uid })).status === 200 && (await bob.get(`/api/squads/${sq.id}`)).json.role === 'host');
  check('old host is a guest and cannot manage', (await host.patch(`/api/squads/${sq.id}`, { name: 'x' })).status === 403);
  const hostPeer = await host.post(`/api/squads/${sq.id}/leave`);
  check('a guest leaves', hostPeer.status === 200 && (await host.get(`/api/squads/${sq.id}`)).status === 404);
  check('only the host deletes', (await carol.del(`/api/squads/${sq.id}`)).status === 404 && (await bob.del(`/api/squads/${sq.id}`)).status === 200);
  check('a deleted squad is gone', (await bob.get('/api/squads')).json.squads.length === 0);
  h.w.close(); b.w.close(); b2.w.close(); nm.w.close(); re.w.close(); anon.close();

  // permanence: channels and chat survive an empty room; a link space is still wiped
  {
    const owner = await person('sq-own', 'Owny');
    const mine = (await owner.post('/api/squads', { name: 'Stay', color: 'teal', glyph: 'moon' })).json;
    check('a squad has a colour and a glyph', mine.color === 'teal' && mine.glyph === 'moon' && (await owner.get('/api/squads')).json.squads[0].glyph === 'moon');
    check('an unknown colour or glyph is refused', (await owner.post('/api/squads', { name: 'x', color: 'chartreuse' })).status === 400 && (await owner.patch(`/api/squads/${mine.id}`, { glyph: 'poo' })).status === 400);
    check('the look can be changed by the host', (await owner.patch(`/api/squads/${mine.id}`, { color: 'gold', glyph: 'crown' })).status === 200 && (await owner.get(`/api/squads/${mine.id}`)).json.color === 'gold');
    const a = await enter(owner, mine.room, 'Owny');
    a.w.send({ t: 'create_channel', name: 'Raid' });
    await a.w.wait((m) => m.t === 'space' && (m.channels || []).some((c) => c.name === 'Raid'));
    for (let i = 0; i < 3; i++) { a.w.send({ t: 'chat', text: `remember ${i}` }); await sleep(2100); }
    a.w.close();
    await sleep(500);
    const b = await enter(owner, mine.room, 'Owny');
    check('after everybody left, the squad room still has its channels', (b.first.channels || []).some((c) => c.name === 'Raid'), JSON.stringify(b.first.channels));
    check('and its chat history', (b.first.chat || []).map((m) => m.text).join() === 'remember 0,remember 1,remember 2', JSON.stringify(b.first.chat));
    b.w.close();
    const lk = `gone-${run}`;
    const g1 = await enter(owner, lk, 'Owny');
    g1.w.send({ t: 'chat', text: 'bye' }); await sleep(300); g1.w.close(); await sleep(500);
    const g2 = await enter(owner, lk, 'Owny');
    check('a temporary link space is wiped when empty', (g2.first.chat || []).length === 0);
    g2.w.close();
    await owner.del(`/api/squads/${mine.id}`);
  }

  // identity on ordinary rooms
  const room = `plain-${run}`;
  const g = ws(BASE, `/ws?space=${room}`, { Origin: BASE, 'x-callout-uid': host.uid });
  await g.opened; g.send({ t: 'join', space: room, name: 'Guesty', uid: host.uid, host: true });
  const gw = await g.wait((m) => m.t === 'welcome');
  check('a guest cannot claim an account (header and message fields are ignored)', !peersOf(gw).some((p) => p.uid || p.host), JSON.stringify(peersOf(gw)));
  const s1 = await enter(host, room, 'Real');
  const seen = await g.wait((m) => m.t === 'space' && peersOf(m).some((p) => p.name === 'Real'));
  check('a signed-in connection carries its verified id to the others', peersOf(seen).find((p) => p.name === 'Real')?.uid === host.uid);
  const evil = ws(BASE, `/ws?space=${room}`, { Origin: 'https://evil.example', Cookie: host.cookie });
  check('a socket from a foreign page is refused outright', await evil.opened.then(() => false, () => true));
  g.close(); s1.w.close();
}

console.log(failures() ? `\n${failures()} FAILED` : '\nall passed');
process.exit(failures() ? 1 : 0);
