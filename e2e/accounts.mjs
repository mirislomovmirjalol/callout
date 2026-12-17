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
const PW = 'correct horse battery';
const uname = (tag) => `${tag}_${run}`.slice(0, 20);
const sigPw = (c, username, password = PW, keep = true, extra = {}) => c.post('/api/auth/password/signup', { username, password, keep, ...extra });
const logPw = (c, username, password = PW, keep = true) => c.post('/api/auth/password/login', { username, password, keep });
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const timed = async (fn) => { const t = performance.now(); const r = await fn(); return [r, performance.now() - t]; };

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
    check('config says which providers are on (google/telegram off without secrets, steam stub off, password on)', r.json?.providers?.google === false && r.json.providers.telegram === false && r.json.providers.steam === false && r.json.providers.test === true && r.json.providers.password === true, JSON.stringify(r.json));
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
  await passwordApi();
  await dataApi();
  await peekApi();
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

  // permanence: chat survives an empty room, made channels do not pile up; a link space is still wiped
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
    check('after everybody left, the squad room keeps only the Lobby (made channels do not pile up)', (b.first.channels || []).map((c) => c.id).join() === 'lobby', JSON.stringify(b.first.channels));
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

// ====================================================================================================================
// Username and password, /data and /peek (the API of the one-room release). Runs with NO_UI=1 as well.

async function passwordApi() {
  // ---- sign-up
  const zed = mk('zed', IPHONE);
  const name = uname('zed');
  {
    check('sign-up rejects bad usernames', (await sigPw(mk('v1'), 'ab')).json?.error === 'bad_username' && (await sigPw(mk('v2'), 'has space')).status === 400 && (await sigPw(mk('v3'), 'a'.repeat(21))).status === 400 && (await sigPw(mk('v4'), 'ana-9')).status === 400 && (await sigPw(mk('v5'), 'ана_ана')).status === 400);
    check('sign-up rejects weak passwords', (await sigPw(mk('w1'), uname('w1'), 'short')).json?.error === 'weak_password' && (await sigPw(mk('w2'), uname('w2'), 'password')).status === 400 && (await sigPw(mk('w3'), uname('w3'), 'x'.repeat(129))).status === 400 && (await sigPw(mk('w4'), uname('w4'), 'zzzzzzzzzz')).status === 400);
    check('a password equal to the username is weak', (await sigPw(mk('w5'), 'samename1', 'samename1')).json?.error === 'weak_password');
    const r = await sigPw(zed, name.toUpperCase(), PW, true, { name: 'Zed' });
    const sc = zed.lastSetCookie[0] || '';
    check('sign-up answers { user: { id, name, username } } with the name in lower case', r.status === 200 && r.json?.user?.id?.length === 10 && r.json.user.name === 'Zed' && r.json.user.username === name && Object.keys(r.json).join() === 'user', JSON.stringify(r.json));
    check('keep: true is a kept device: HttpOnly, SameSite=Lax, one year', /HttpOnly/.test(sc) && /SameSite=Lax/.test(sc) && /Max-Age=31536000/.test(sc), sc);
    check('the response never carries the password or a hash', !/argon2|correct horse/.test(r.text));
    const me = (await zed.get('/api/me')).json;
    check('/api/me has the username and a phone device, via password', me?.user?.username === name && me.device.kind === 'phone' && (await zed.get('/api/devices')).json.devices[0].via === 'password');
    check('a new user with no name given gets the username as name', (await sigPw(mk('nn'), uname('nn'))).json?.user?.name === uname('nn'));
    const dupc = mk('dup');
    const dup = await sigPw(dupc, name);
    check('the same username again (any case) is taken', dup.status === 409 && dup.json.error === 'username_taken' && dupc.lastSetCookie.length === 0);
    const noName = mk('noname', IPHONE);
    await signUp(noName, 'pw-noname', 'NoName');
    check('a provider account has username null', (await noName.get('/api/me')).json.user.username === null);
    const club = mk('club', CLUB);
    const c = await sigPw(club, uname('club'), PW, false);
    const cs = club.lastSetCookie[0] || '';
    check('keep: false is a club session: no Max-Age, 12 hours', c.status === 200 && !/Max-Age|Expires/i.test(cs) && (await club.get('/api/me')).json.device.kind === 'pc' && (await club.get('/api/me')).json.device.expiresAt - Date.now() <= 12 * 3600e3);
  }

  // ---- login
  {
    const c = mk('l1', CLUB);
    const r = await logPw(c, name.toUpperCase(), PW, false);
    check('login answers the same shape and starts a club session', r.status === 200 && r.json?.user?.id === (await zed.get('/api/me')).json.user.id && r.json.user.username === name && (await c.get('/api/me')).json.device.kind === 'pc');
    const k = mk('l2', IPHONE);
    await logPw(k, name, PW, true);
    check('login with keep: true is a kept device', /Max-Age=31536000/.test(k.lastSetCookie[0] || '') && (await k.get('/api/me')).json.device.kind === 'phone');
    const [wc, uc] = [mk('l3'), mk('l4')];
    const wrong = await logPw(wc, name, 'not the password');
    const unknown = await logPw(uc, uname('nobody'), 'not the password');
    check('a wrong password and an unknown name get the same answer', wrong.status === 401 && unknown.status === 401 && wrong.text === unknown.text && wrong.json.error === 'wrong_login', `${wrong.text} / ${unknown.text}`);
    check('and set no cookie', wc.lastSetCookie.length === 0 && uc.lastSetCookie.length === 0);
    check('a name or password that could never exist is the same answer too', (await logPw(mk('l5'), 'x', PW)).json?.error === 'wrong_login' && (await logPw(mk('l6'), name, '')).json?.error === 'wrong_login' && (await logPw(mk('l7'), name, 'x'.repeat(300))).json?.error === 'wrong_login');
    const known = [], missing = [];
    for (let i = 0; i < 3; i++) {
      known.push((await timed(() => logPw(mk('t1'), name, `wrong guess ${i}`)))[1]);
      missing.push((await timed(() => logPw(mk('t2'), uname('ghost' + i), `wrong guess ${i}`)))[1]);
    }
    const [mk1, mm] = [median(known), median(missing)];
    check('an unknown name takes about as long as a known one (same hashing work)', mm > mk1 * 0.5 && mm < mk1 * 2 + 15, `known ${mk1.toFixed(0)} ms, unknown ${mm.toFixed(0)} ms`);
    console.log(`      login timing: known name ${mk1.toFixed(0)} ms, unknown ${mm.toFixed(0)} ms (wrong password)`);
    const ok = [];
    for (let i = 0; i < 3; i++) ok.push((await timed(() => logPw(mk('t3'), name)))[1]);
    console.log(`      login timing: correct password ${median(ok).toFixed(0)} ms (median of 3, includes the session write)`);
    const evil = await mk('l8').post('/api/auth/password/login', { username: name, password: PW }, { origin: 'https://evil.example' });
    check('cross-site login is refused (Origin)', evil.status === 403 && evil.json.error === 'bad_origin' && (await mk('l9').post('/api/auth/password/signup', { username: uname('o1'), password: PW }, { origin: null })).status === 403);
    check('a huge body is refused before it is parsed', (await mk('l10').post('/api/auth/password/login', { username: name, password: 'x'.repeat(20_000) })).status === 413);
    check('a password that is not text is a plain bad request', (await mk('l11').post('/api/auth/password/login', { username: name, password: 12345678 })).status === 400);
  }

  // ---- guessing is slowed down: per name (whatever the address) and per address
  {
    const victim = uname('victim');
    await sigPw(mk('vic'), victim);
    let codes = [];
    for (let i = 0; i < 8; i++) codes.push((await logPw(mk(`g${i}`), victim, `guess number ${i}`)).status); // eight different visitors
    check('eight wrong guesses from eight different addresses are all answered as wrong', codes.every((s) => s === 401), codes.join());
    const [locked, ms] = await timed(() => logPw(mk('g9'), victim, 'guess number 9'));
    check('the ninth is slowed down for everybody, with no hashing', locked.status === 429 && locked.json.error === 'slow_down', `${ms.toFixed(0)} ms`);
    console.log(`      a throttled attempt is answered in ${ms.toFixed(0)} ms (no hashing)`);
    check('even the right password waits: the name is under guessing', (await logPw(mk('g10'), victim)).status === 429);
    const ghost = uname('ghosty');
    codes = [];
    for (let i = 0; i < 9; i++) codes.push((await logPw(mk(`h${i}`), ghost, `guess number ${i}`)).status);
    check('a name that does not exist is slowed down in exactly the same way', codes.slice(0, 8).every((s) => s === 401) && codes[8] === 429, codes.join());
    const one = mk('flood');
    codes = [];
    for (let i = 0; i < 40; i++) codes.push((await logPw(one, uname(`f${i}`), 'whatever it is')).status);
    check('one address trying many names is slowed down after a burst of 30', codes.slice(0, 30).every((s) => s === 401) && codes.slice(30).includes(429), codes.join(''));
    const su = mk('su');
    codes = [];
    for (let i = 0; i < 12; i++) codes.push((await sigPw(su, uname(`m${i}`))).status);
    check('one address creating many accounts is slowed down after ten', codes.slice(0, 10).every((s) => s === 200) && codes.slice(10).every((s) => s === 429), codes.join(' '));
  }

  // ---- change
  {
    const user = uname('chg');
    const kept = mk('c1', IPHONE);
    await sigPw(kept, user);
    const other = mk('c2', IPHONE);
    await logPw(other, user, PW, true);
    const club = mk('c3', CLUB);
    await logPw(club, user, PW, false);
    const sockKept = ws(BASE, '/api/ws', kept.wsHeaders());
    const sockOther = ws(BASE, '/api/ws', other.wsHeaders());
    await Promise.all([sockKept.opened, sockOther.opened]);
    await Promise.all([sockKept.wait((m) => m.t === 'hello'), sockOther.wait((m) => m.t === 'hello')]);

    check('a club session must send the current password', (await club.post('/api/auth/password/change', { password: 'a brand new one' })).json?.error === 'current_required');
    check('and the right one', (await club.post('/api/auth/password/change', { password: 'a brand new one', current: 'not it at all' })).json?.error === 'wrong_login');
    check('a weak new password is refused', (await kept.post('/api/auth/password/change', { password: 'short' })).json?.error === 'weak_password');
    check('nobody signed in cannot change', (await mk('c4').post('/api/auth/password/change', { password: 'a brand new one' })).status === 401);
    check('cross-site change is refused', (await kept.post('/api/auth/password/change', { password: 'a brand new one' }, { origin: 'https://evil.example' })).status === 403);
    const NEW = 'a brand new one';
    const r = await kept.post('/api/auth/password/change', { password: NEW });
    check('a kept device changes the password without the old one', r.status === 200 && r.json?.ok === true && Object.keys(r.json).join() === 'ok', JSON.stringify(r.json));
    check('it stays signed in', (await kept.get('/api/me')).status === 200 && !!(await until(() => sockKept.events.length > 0)));
    check('every other device is signed out', (await other.get('/api/me')).status === 401 && (await club.get('/api/me')).status === 401);
    check('and its account socket is closed', !!(await sockOther.wait((m) => m.t === 'signed_out')) && !sockKept.events.some((m) => m.t === 'signed_out'));
    check('the device list is just this one', (await kept.get('/api/devices')).json.devices.length === 1);
    check('the old password no longer works, the new one does', (await logPw(mk('c5'), user, PW)).status === 401 && (await logPw(mk('c6'), user, NEW)).status === 200);
    const club2 = mk('c7', CLUB);
    await logPw(club2, user, NEW, false);
    const r2 = await club2.post('/api/auth/password/change', { password: 'and yet another', current: NEW });
    check('a club session changes it with the current password', r2.status === 200 && (await logPw(mk('c8'), user, 'and yet another')).status === 200);
    check('and that signed the kept device out', (await kept.get('/api/me')).status === 401);
    sockKept.close(); sockOther.close();
  }
  {
    // an account from a provider has no password until it picks a username with one
    const prov = mk('p1', IPHONE);
    await signUp(prov, 'pw-prov', 'Provy');
    check('a provider account has no password: change needs a username', (await prov.post('/api/auth/password/change', { password: PW })).json?.error === 'bad_username' && (await prov.post('/api/auth/password/change', { password: PW, username: 'a b' })).json?.error === 'bad_username');
    check('a taken username is refused', (await prov.post('/api/auth/password/change', { password: PW, username: name })).json?.error === 'username_taken');
    const clubProv = mk('p2', CLUB);
    await signUp(clubProv, 'pw-prov', 'Provy', 'pc');
    check('a club session cannot add a password to an account', (await clubProv.post('/api/auth/password/change', { password: PW, username: uname('prov') })).json?.error === 'personal_device_only');
    const want = uname('prov');
    const ok = await prov.post('/api/auth/password/change', { password: PW, username: want.toUpperCase() });
    check('a kept device picks a username and a password together', ok.status === 200 && (await prov.get('/api/me')).json.user.username === want);
    const back = await logPw(mk('p3'), want);
    check('and can sign in with them afterwards, as the same user', back.status === 200 && back.json.user.id === (await prov.get('/api/me')).json.user.id);
    check('the other devices of the account were signed out', (await clubProv.get('/api/me')).status === 401);
    check('once there is a password, a username in change is ignored', (await prov.post('/api/auth/password/change', { password: 'second password', username: uname('other') })).status === 200 && (await prov.get('/api/me')).json.user.username === want);
  }
}

async function dataApi() {
  const u = mk('data1', IPHONE);
  await signUp(u, 'data-1', 'Dana');
  const v2 = mk('data2', IPHONE);
  await signUp(v2, 'data-2', 'Dora');
  check('data needs a signed-in user', (await mk('d0').get('/api/data')).status === 401 && (await mk('d0').req('PUT', '/api/data/rooms', { v: [], base: null })).status === 401);
  const g0 = await u.get('/api/data');
  check('a new user has no data and an opaque id for this network', g0.status === 200 && g0.json.data.rooms === null && g0.json.data.places === null && g0.json.data.prefs === null && /^[0-9a-f]{16}$/.test(g0.json.here), g0.text);
  const here = g0.json.here;
  check('`here` is stable for one user and network', (await u.get('/api/data')).json.here === here);
  const ip0 = u.ip;
  u.ip = '10.200.0.1';
  const elsewhere = (await u.get('/api/data')).json.here;
  u.ip = ip0;
  check('and differs for another user on the same network, and for another network', (await v2.get('/api/data')).json.here !== here && elsewhere !== here);
  const put = (c, key, body, opts) => c.req('PUT', `/api/data/${key}`, body, opts);
  const first = await put(u, 'rooms', { v: [{ space: 'evening-7kx3', at: 1 }], at: 1, base: null });
  check('first write: { ok, at } with the server time', first.status === 200 && first.json.ok === true && Math.abs(first.json.at - Date.now()) < 60_000 && Object.keys(first.json).sort().join() === 'at,ok', first.text);
  const got = (await u.get('/api/data')).json.data;
  check('GET gives { v, at } for what was written and null for the rest', got.rooms.at === first.json.at && got.rooms.v[0].space === 'evening-7kx3' && got.places === null && got.prefs === null);
  const second = await put(u, 'rooms', { v: [{ space: 'x', at: 2 }], at: 2, base: first.json.at });
  check('writing with the `at` you saw works and moves `at` forward', second.status === 200 && second.json.at > first.json.at);
  const stale = await put(u, 'rooms', { v: [{ space: 'late', at: 3 }], at: 3, base: first.json.at });
  check('writing with an old base is 409 stale and returns what is stored', stale.status === 409 && stale.json.error === 'stale' && stale.json.at === second.json.at && stale.json.v[0].space === 'x', stale.text);
  const nobase = await put(u, 'rooms', { v: [], at: 4, base: null });
  check('writing with no base when something is stored is stale too', nobase.status === 409 && nobase.json.at === second.json.at);
  check('the loser did not change anything', (await u.get('/api/data')).json.data.rooms.v[0].space === 'x');
  const quick = [];
  let base = second.json.at;
  for (let i = 0; i < 4; i++) { const r = await put(u, 'prefs', { v: { n: i }, at: 0, base: i ? base : null }); base = r.json.at; quick.push(base); }
  check('`at` never repeats, even inside one millisecond', new Set(quick).size === 4 && quick.every((x, i) => i === 0 || x > quick[i - 1]), quick.join());
  const cur = (await u.get('/api/data')).json.data.places;
  const [a, b] = await Promise.all([put(u, 'places', { v: [{ id: 'a' }], at: 1, base: null }), put(u, 'places', { v: [{ id: 'b' }], at: 1, base: null })]);
  check('two writers with the same base: exactly one wins (one atomic statement)', cur === null && [a.status, b.status].sort().join() === '200,409', `${a.status} ${b.status}`);
  check('key, shape and size are checked', (await put(u, 'other', { v: [], base: null })).status === 404 && (await put(u, 'prefs', { v: 'text', base: null })).status === 400 && (await put(u, 'prefs', { v: 5, base: null })).status === 400 && (await put(u, 'prefs', { v: null, base: null })).status === 400 && (await put(u, 'prefs', { base: null })).status === 400);
  const at = (await u.get('/api/data')).json.data.prefs.at;
  const pad = (n) => ['x'.repeat(n)]; // JSON: ["xxxx"], 4 characters of overhead
  check('12 kB of JSON fits exactly', (await put(u, 'prefs', { v: pad(12 * 1024 - 4), base: at })).status === 200);
  const at2 = (await u.get('/api/data')).json.data.prefs.at;
  const big = await put(u, 'prefs', { v: pad(12 * 1024 - 3), base: at2 });
  check('one byte more is 413', big.status === 413 && big.json.error === 'too_big');
  check('cross-site write is refused', (await put(u, 'prefs', { v: [], base: at2 }, { origin: 'https://evil.example' })).status === 403);
  check('data is private to its user', (await v2.get('/api/data')).json.data.rooms === null);
  const flood = [];
  for (let i = 0; i < 25; i++) flood.push((await put(v2, 'prefs', { v: { i }, base: null })).status);
  check('writes are rate limited per user (a burst of 20)', flood.slice(0, 20).every((s) => s === 200 || s === 409) && flood.slice(20).includes(429), flood.join(' '));
}

async function peekApi() {
  const room = `peek-${run}`;
  const peek = (c, rooms) => c.get(`/api/peek?rooms=${rooms}`);
  const reader = mk('peeker');
  const empty = await peek(reader, `${room},nope-${run}`);
  check('an empty room costs only { n: 0 }', empty.status === 200 && empty.json.rooms[room].n === 0 && empty.json.rooms[room].people.length === 0 && empty.json.rooms[room].locked === false, empty.text);
  const a = ws(BASE, `/ws?space=${room}`, { Origin: BASE });
  await a.opened; a.send({ t: 'join', space: room, name: 'Gʻayrat', glyph: 'flame', color: 4 });
  const wa = await a.wait((m) => m.t === 'welcome');
  const b = ws(BASE, `/ws?space=${room}`, { Origin: BASE });
  await b.opened; b.send({ t: 'join', space: room, name: 'Malika', glyph: 'not-a-glyph' });
  await b.wait((m) => m.t === 'welcome');
  check('join carries a glyph back for every member (and ignores an unknown one)', wa.channels[0].peers[0].glyph === 'flame' && wa.channels.length === 1 && wa.channels[0].id === 'lobby');
  const sp = await a.wait((m) => m.t === 'space' && m.channels[0].peers.length === 2);
  check('and the others see it', sp.channels[0].peers[0].glyph === 'flame' && sp.channels[0].peers[1].glyph === undefined);
  const r = (await peek(reader, room)).json.rooms[room];
  check('peek: who is in, with name, colour and glyph, and no ids', r.n === 2 && r.locked === false && r.people.length === 2 && r.people[0].name === 'Gʻayrat' && r.people[0].color === 4 && r.people[0].glyph === 'flame' && r.people[1].name === 'Malika' && !JSON.stringify(r).includes(wa.id), JSON.stringify(r));
  const locked = `peeklock-${run}`;
  const l = ws(BASE, `/ws?space=${locked}`, { Origin: BASE });
  await l.opened; l.send({ t: 'join', space: locked, name: 'Secret', password: 'hunter22' });
  await l.wait((m) => m.t === 'welcome');
  const lr = (await peek(reader, locked)).json.rooms[locked];
  check('a room with a password gives only how many are in (and that it is locked)', lr.n === 1 && lr.locked === true && lr.people === undefined && !JSON.stringify(lr).includes('Secret'), JSON.stringify(lr));
  const many = Array.from({ length: 12 }, (_, i) => `m${i}-${run}`).join(',');
  check('at most 8 rooms are answered; bad names are left out', Object.keys((await peek(reader, many)).json.rooms).length === 8 && Object.keys((await peek(reader, `Bad Name,../x,${room.toUpperCase()}`)).json.rooms).join() === room);
  check('peek is public and never needs a body or Origin', (await reader.get(`/api/peek?rooms=${room}`, { origin: null })).status === 200 && (await reader.get('/api/peek')).json.rooms && Object.keys((await reader.get('/api/peek')).json.rooms).length === 0);
  check('a very long list is refused', (await reader.get(`/api/peek?rooms=${'a,'.repeat(400)}`)).status === 400);

  // a squad's room answers only to its members
  const owner = mk('pk-own', IPHONE); await signUp(owner, 'pk-own', 'Owner');
  const stranger = mk('pk-str', IPHONE); await signUp(stranger, 'pk-str', 'Stranger');
  const sq = (await owner.post('/api/squads', { name: 'Hidden' })).json;
  const s1 = ws(BASE, `/ws?space=${sq.room}`, owner.wsHeaders());
  await s1.opened; s1.send({ t: 'join', space: sq.room, name: 'Owner' });
  await s1.wait((m) => m.t === 'welcome');
  const q = `${sq.room},${room}`;
  const [anon, str, mem] = [(await peek(mk('pk-a'), q)).json.rooms, (await peek(stranger, q)).json.rooms, (await peek(owner, q)).json.rooms];
  check('a squad room is left out for anybody who is not a member', anon[sq.room] === undefined && str[sq.room] === undefined && anon[room] && str[room]);
  check('and answered for a member', mem[sq.room]?.n === 1 && mem[sq.room].people[0].name === 'Owner', JSON.stringify(mem));
  s1.close(); a.close(); b.close(); l.close();
  await owner.del(`/api/squads/${sq.id}`);

  const hammer = mk('hammer');
  const codes = [];
  for (let i = 0; i < 75; i++) codes.push((await peek(hammer, room)).status);
  check('peek is limited per address, with room for a club polling every 12 s', codes.slice(0, 55).every((s) => s === 200) && codes.includes(429), `${codes.filter((s) => s === 200).length} ok, ${codes.filter((s) => s === 429).length} limited`);
}

console.log(failures() ? `\n${failures()} FAILED` : '\nall passed');
process.exit(failures() ? 1 : 0);
