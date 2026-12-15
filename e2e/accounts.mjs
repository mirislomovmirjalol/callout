// Accounts e2e against `wrangler dev` with the test build (test-only sign-in provider) and a local D1.
//
//   node accounts.mjs                       starts and stops its own `wrangler dev` (needs network once for npx)
//   BASE_URL=http://localhost:8788 node accounts.mjs    uses a server you already started from cloud/ with
//                                                       `wrangler dev --config wrangler.test.toml`
import { randomBytes } from 'node:crypto';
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
    check('config says which providers are on (google/telegram off without secrets, passkey on)', r.json?.providers?.google === false && r.json.providers.telegram === false && r.json.providers.passkey === true && r.json.providers.test === true, JSON.stringify(r.json));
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

  await runLater(ana);
} finally {
  server.stop();
}

async function runLater() {}

console.log(failures() ? `\n${failures()} FAILED` : '\nall passed');
process.exit(failures() ? 1 : 0);
