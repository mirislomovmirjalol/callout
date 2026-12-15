/* Callout prototype: views, cards, voices, dock, navigation */
(function () {
  const { $, $$, html, Spring, ic, gl, clamp, lerp, S } = Object.assign({}, C, { S: C.S });
  const root = document.documentElement;
  const params = new URLSearchParams(location.search);
  document.body.classList.toggle('still', C.still);
  const A = (C.app = {});

  /* ---------- cards ---------- */
  const status = (r) => (r.members.length ? `${r.members.length} talking` : 'Empty');
  C.buildCard = (room, mode) => {
    const hdr = mode !== 'home' && mode !== 'fly';
    const el = html(`<div class="rcard${mode === 'hdr' || mode === 'prev' ? ' hdr' : ''}${mode === 'fly' ? ' fly' : ''}" data-room="${room.id}" data-col="${room.col}" style="--c:${C.COL[room.col]}">
      <div class="l-home"><span class="g">${gl(room.gl, 24)}</span><span class="who">${room.members.slice(0, 3).map((id) => C.circle(C.person(id), 24)).join('')}</span><span class="nm">${room.name}</span><span class="st">${status(room)}</span></div>
      <div class="l-room"><span class="rg">${gl(room.gl, 28)}</span><div class="rn">${room.name}</div>
        <button class="chan" aria-haspopup="dialog" aria-label="Channel ${S.channel}, change"><span class="lab">${S.channel}</span>${ic('chevd', 16, 2)}</button>
        <div class="chans" role="group" aria-label="Channels">${C.CHANNELS.map(([n, c]) => `<button data-n="${n}" class="${n === S.channel ? 'on' : ''}" aria-pressed="${n === S.channel}">${n}${c ? `<i class="num">${c}</i>` : ''}</button>`).join('')}</div>
        <button class="invite">Invite</button><canvas class="vline" aria-hidden="true"></canvas></div>
    </div>`);
    C.setLabel($('.chan', el), S.channel);
    if (!hdr) { el.setAttribute('aria-label', `${room.name}, ${status(room)}`); el.setAttribute('role', 'button'); el.tabIndex = 0; el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); el.click(); } }); $$('.l-room button', el).forEach((b) => (b.tabIndex = -1)); }
    if (mode !== 'home') $$('.chans button', el).forEach((b) => b.addEventListener('click', () => A.setChannel(b.dataset.n)));
    if (mode === 'prev') { el.style.width = '352px'; el.style.setProperty('--rw2', '352px'); el.classList.add('narrow'); $('.chan', el).tabIndex = -1; $('.invite', el).tabIndex = -1; el.setAttribute('aria-hidden', 'true'); el.style.pointerEvents = 'none'; }
    return el;
  };
  const joinTile = () => html(`<button class="rcard tile-join"><div class="l-home"><span class="jc">${ic('link', 20)}</span><span class="jl">Join with a link</span></div></button>`);

  /* ---------- Home ---------- */
  A.renderHome = () => {
    const me = C.person('me');
    const h = $('#home .col'); h.innerHTML = '';
    h.append(html(`<div class="top"><button class="me-btn" aria-label="${C.ME}, edit your circle">${C.circle(me, 28)}<span>${C.ME}</span></button><button class="ibtn" aria-label="Settings">${ic('sliders', 22)}</button></div>`),
      html(`<div class="sec rooms-head"><h1 class="h1">Rooms</h1><button class="plus" aria-label="New room">${ic('plus', 18, 2)}</button></div>`));
    const g = html('<div class="grid"></div>');
    C.rooms.forEach((r) => { const c = C.buildCard(r, 'home'); c.addEventListener('click', () => A.openRoom(r.id)); g.appendChild(c); });
    const j = joinTile(); j.addEventListener('click', () => C.tray.open('join')); g.appendChild(j);
    h.appendChild(g);
    const order = [...C.people].filter((p) => !p.me).sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0));
    h.append(html('<div class="sec people-h"><h2 class="h2">People</h2></div>'));
    const row = html('<div class="prow"></div>');
    order.forEach((p) => { const b = html(`<button class="pp${p.online ? '' : ' off'}" aria-label="${p.name}${p.online ? ', online' : ', offline'}">${C.circle(p, 56)}<span class="n">${p.name}</span><span class="st2">${p.online ? (C.rooms.find((rm) => rm.members.includes(p.id))?.name ?? 'Online') : 'Away'}</span></button>`); b.addEventListener('click', () => C.tray.open('person', { id: p.id }, { anchor: $('.pc', b) })); row.appendChild(b); });
    h.appendChild(row);
    $('.me-btn', h).addEventListener('click', () => C.tray.open('profile'));
    $('.ibtn', h).addEventListener('click', () => C.tray.open('settings'));
    $('.plus', h).addEventListener('click', () => { C.nr.name = ''; C.tray.open('newroom'); });
  };
  ['g', 'd', 'o', 's'].forEach((id) => (C.person(id).online = true));

  /* ---------- Room ---------- */
  A.cols = () => {
    const n = $$('#people .person').length, g = innerWidth >= 900 ? 40 : 32, W = $('#room .col').clientWidth || 440, fit = Math.floor((W + g) / (C.ps() + g));
    if (n <= 3) return Math.max(1, n);
    if (innerWidth >= 900 && n <= 5) return n;
    if (fit >= 5) return n <= 5 ? n : n === 6 ? 3 : n <= 8 ? 4 : 5;
    return n === 4 ? 2 : 3;
  };
  const personEl = (p) => {
    const muted = p.me ? S.mic || S.deaf : p.muted;
    const sub = muted ? 'Muted' : p.weak ? 'Weak connection' : '';
    const b = html(`<button class="person" data-p="${p.id}" aria-label="${p.me ? 'You' : p.name}${sub ? ', ' + sub : ''}">${C.circle(p, C.ps())}<span class="nm">${p.me ? 'You' : p.name}</span><span class="sub">${sub}</span></button>`);
    if (muted) $('.pc', b).insertAdjacentHTML('beforeend', `<span class="badge" aria-hidden="true">${ic('micoff', 14, 2)}</span>`);
    if (!sub) $('.sub', b).remove();
    b.addEventListener('click', () => C.tray.open('person', { id: p.id }, { anchor: $('.pc', b) }));
    return b;
  };
  A.members = () => [...C.curRoom().members, 'me'].map((id) => C.person(id));
  A.renderPeople = () => {
    const g = $('#people'); g.innerHTML = '';
    A.members().forEach((p) => g.appendChild(personEl(p)));
    g.style.setProperty('--cols', A.cols());
  };
  C.curRoom = () => C.rooms.find((r) => r.id === S.roomId) || C.rooms[0];
  A.refreshPeople = () => { A.renderHome(); A.renderRail(); if (S.roomId) { A.renderPeople(); } };

  /* ---------- dock ---------- */
  const DOCK = [
    ['mic', 'Mute', 'M'], ['deaf', 'Deafen', 'D'], ['sounds', 'Sounds', 'S'], ['chat', 'Chat', 'C'], ['leave', 'Leave', ''],
  ];
  A.buildDock = () => {
    const d = $('#dock'); d.innerHTML = '';
    DOCK.forEach(([id, label, key]) => {
      const b = html(`<button class="dbtn ${id === 'leave' ? 'leave' : ''}" data-id="${id}" aria-label="${label}"><span class="i"></span><span class="tip" aria-hidden="true"><span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}</span></button>`);
      d.appendChild(b);
    });
    let lastTip = 0;
    $$('.dbtn', d).forEach((b) => {
      b.addEventListener('pointerenter', () => { const t = $('.tip', b); t.classList.toggle('instant', Date.now() - lastTip < 500); lastTip = Date.now(); });
      b.addEventListener('pointerleave', () => (lastTip = Date.now()));
    });
    $('[data-id=mic]', d).addEventListener('click', () => A.toggleMic());
    $('[data-id=deaf]', d).addEventListener('click', () => A.toggleDeaf());
    $('[data-id=sounds]', d).addEventListener('click', () => (C.tray.isOpen && C.tray.cur.name === 'sounds' ? C.tray.close() : C.tray.open('sounds')));
    $('[data-id=chat]', d).addEventListener('click', () => A.toggleChat());
    $('[data-id=leave]', d).addEventListener('click', () => (C.curRoom().host ? C.tray.open('leave') : A.goHome()));
    A.syncDock();
  };
  A.syncDock = () => {
    const mo = S.mic || S.deaf;
    const m = $('[data-id=mic]'), dd = $('[data-id=deaf]');
    m.classList.toggle('off', mo); m.setAttribute('aria-pressed', mo); $('.i', m).innerHTML = ic(mo ? 'micoff' : 'mic', 22);
    $('.tip span', m).textContent = S.mic ? 'Unmute' : 'Mute'; m.setAttribute('aria-label', S.mic ? 'Unmute' : 'Mute');
    dd.classList.toggle('off', S.deaf); dd.setAttribute('aria-pressed', S.deaf); $('.i', dd).innerHTML = ic(S.deaf ? 'headphonesoff' : 'headphones', 22);
    $('.tip span', dd).textContent = S.deaf ? 'Undeafen' : 'Deafen'; dd.setAttribute('aria-label', S.deaf ? 'Undeafen' : 'Deafen');
    $('[data-id=sounds] .i').innerHTML = ic('sound', 22); $('[data-id=leave] .i').innerHTML = ic('leave', 22);
    const ch = $('[data-id=chat]'); $('.i', ch).innerHTML = ic('chat', 22);
    let cnt = $('.cnt', ch); if (C.unread > 0) { if (!cnt) { cnt = html('<span class="cnt"></span>'); ch.appendChild(cnt); } cnt.textContent = C.unread; } else cnt && cnt.remove();
    const mePerson = $('#people .person[data-p=me]');
    if (mePerson) { const n = personEl(C.person('me')); mePerson.replaceWith(n); }
  };
  const instant = (el) => { el.style.transition = 'none'; requestAnimationFrame(() => requestAnimationFrame(() => (el.style.transition = ''))); };
  A.toggleMic = (kb) => { if (S.deaf) { S.deaf = false; } S.mic = !S.mic; if (kb) $$('.dbtn').forEach(instant); A.syncDock(); };
  A.toggleDeaf = (kb) => { S.deaf = !S.deaf; if (kb) $$('.dbtn').forEach(instant); A.syncDock(); };
  A.toggleChat = () => {
    if (innerWidth < 900) { C.tray.isOpen && C.tray.cur.name === 'chat' ? C.tray.close() : C.tray.open('chat'); }
    else C.chatPanel.toggle();
  };
  C.unread = 2;
  C.chatUnread = (n) => { C.unread = n; if ($('#dock').children.length) A.syncDock(); };
  C.soundPlayed = (k, fromTile) => {
    const [name] = C.SOUNDS[k]; if (!fromTile) { const t = $('.stile[data-k="' + k + '"]'); t ? C.ripple(t) : C.notice(C.person('me'), name); }
  };

  /* ---------- channel ---------- */
  A.setChannel = (n) => { S.channel = n; $$('.chan').forEach((c) => C.morph(c, n)); $$('.chans button').forEach((b) => { const on = b.dataset.n === n; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); };
  document.addEventListener('click', (e) => {
    const c = e.target.closest('.chan'); if (c && !c.closest('.prev')) C.tray.open('channels');
    const iv = e.target.closest('.invite'); if (iv && !iv.closest('.prev')) C.tray.open('invite', { room: C.curRoom() });
  });
  // channel label: morph works on .lab inside the chan button which has no .btn; reuse via the same markup
  const _m = C.morph; C.morph = (btn, t) => _m(btn, t);

  /* ---------- voice engine ---------- */
  const rnd = (a, b) => a + Math.random() * (b - a);
  const sim = { voices: [], nextAt: 1.2, t: 0 };
  const eligible = () => A.members().filter((p) => !(p.me ? S.mic || S.deaf : p.muted) && (!p.me || Math.random() < 0.2));
  const words = (dur) => { const a = []; let t = 0; while (t < dur) { const w = rnd(0.16, 0.62); a.push([t, Math.min(dur, t + w)]); t += w + rnd(0.07, 0.24); } return a; };
  const startUtt = (p, dur, loud) => sim.voices.push({ p, t: 0, dur, loud, w: words(dur), ph: rnd(0, 6) });
  const env = (v) => {
    const w = v.w.find((x) => v.t >= x[0] && v.t <= x[1]); if (!w) return 0;
    const sy = 0.5 + 0.5 * Math.abs(Math.sin(v.t * 14 + v.ph));
    return v.loud * sy * Math.min(1, (v.t - w[0]) / 0.05) * Math.min(1, (w[1] - v.t) / 0.09);
  };
  const stepSim = (dt) => {
    sim.t += dt;
    const room = S.view === 'room' || S.view === 'overlay';
    sim.voices.forEach((v) => (v.t += dt));
    sim.voices = sim.voices.filter((v) => v.t < v.dur);
    if (room) {
      if (!sim.voices.length && sim.t > sim.nextAt) { const el = eligible(); if (el.length) { const p = el[(Math.random() * el.length) | 0]; const dur = rnd(1.2, 4.8); startUtt(p, dur, rnd(0.55, 1)); sim.nextAt = sim.t + dur + rnd(0.3, 1.7); } }
      else if (sim.voices.length === 1 && sim.voices[0].t > 0.8 && Math.random() < dt * 0.14) {
        const busy = sim.voices[0].p; const el = eligible().filter((p) => p !== busy); if (el.length) startUtt(el[(Math.random() * el.length) | 0], rnd(0.4, 1.2), rnd(0.4, 0.7));
      }
    }
    const tgt = {}; sim.voices.forEach((v) => (tgt[v.p.id] = env(v)));
    C.people.forEach((p) => { const t = tgt[p.id] || 0; p.level += (t - p.level) * Math.min(1, dt * (t > p.level ? 30 : 9)); if (p.level < 0.004) p.level = 0; });
  };
  const speakDom = () => {
    C.people.forEach((p) => {
      const lv = p.me && (S.mic || S.deaf) ? 0 : p.level;
      if (!p.speaking && lv > 0.12) p.speaking = true; else if (p.speaking && lv < 0.06) p.speaking = false;
      p.lv = lv;
    });
    $$('#people .pc, .ov-pill .pc').forEach((el) => {
      const p = C.person(el.dataset.p); if (!p) return;
      const base = el.closest('.ov-pill') ? 2 : 3;
      el.classList.toggle('on', p.speaking);
      const g = (base + clamp(p.lv, 0, 1) * 2).toFixed(2); if (el._g !== g) { el._g = g; el.style.setProperty('--gap', g + 'px'); }
    });
  };

  /* ---------- voice line ---------- */
  const N = 170, PX = 6;
  const hist = new Array(N).fill(0); let nz = 0, pv = 0;
  const seed = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pushSample = (amp, r = Math.random) => { nz = nz * 0.84 + (r() * 2 - 1) * 0.42; nz = clamp(nz, -1, 1); pv = pv * 0.6 + amp * nz * 0.4; hist.push(pv); hist.shift(); };
  if (C.still) { const r = seed(7); for (let i = 0; i < N; i++) { const k = i / N; const amp = k < .12 ? 0 : k < .3 ? 0.35 * (k > .2 ? 1 : .6) : k < .38 ? 0.02 : k < .5 ? 0.5 : k < .58 ? 0.08 : k > .66 ? (0.95 - (k > .94 ? .15 : 0)) : 0.3; pushSample(amp, r); } }
  const drawLine = (cv, frac) => {
    const dpr = Math.min(devicePixelRatio || 1, 3), W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    const base = H - 31, amp = Math.round(H * 0.23), pts = [];
    for (let i = 0; i < N; i++) { const v = (hist[Math.max(0, i - 1)] + hist[i] * 2 + hist[Math.min(N - 1, i + 1)]) / 4; pts.push([W - (N - 1 - i + frac) * PX, base - v * amp]); }
    const vis = pts.filter((p) => p[0] > -PX * 2);
    x.beginPath(); x.moveTo(vis[0][0], vis[0][1]);
    for (let i = 0; i < vis.length - 1; i++) {
      const p0 = vis[Math.max(0, i - 1)], p1 = vis[i], p2 = vis[i + 1], p3 = vis[Math.min(vis.length - 1, i + 2)];
      x.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
    x.lineWidth = 2; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#fff'; x.stroke();
    x.globalCompositeOperation = 'destination-out';
    const g = x.createLinearGradient(0, 0, W * 0.25, 0); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, W * 0.25, H); x.globalCompositeOperation = 'source-over';
  };

  /* ---------- overlay lists ---------- */
  const ovPills = new Map();
  const ovTick = () => {
    const list = $('.ov-list'); if (!list || S.view !== 'overlay') return;
    const sp = S.ov.talking ? A.members().filter((p) => p.speaking) : [];
    ovPills.forEach((el, id) => { if (!sp.find((p) => p.id === id)) { el.remove(); ovPills.delete(id); } });
    sp.forEach((p) => {
      if (ovPills.has(p.id)) return;
      const el = html(`<div class="ov-pill${C.still ? '' : ' in'}" data-who="${p.id}">${C.circle(p, 28)}<span>${p.me ? 'You' : p.name}</span></div>`);
      const first = $('.ov-pill.note', list); first ? list.insertBefore(el, first) : list.appendChild(el); ovPills.set(p.id, el);
    });
  };
  const baseNotice = C.notice;
  C.notice = (p, t) => {
    if (S.view !== 'overlay') return baseNotice(p, t);
    if (!S.ov.notices) return;
    const el = html(`<div class="ov-pill note${C.still ? '' : ' in'}">${p ? C.circle(p, 20) : ''}<span>${t}</span></div>`);
    $('.ov-list').appendChild(el); if (!C.still) setTimeout(() => el.remove(), 3000);
  };

  /* ---------- main loop ---------- */
  let last = performance.now(), acc = 0, ovAt = 0;
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000) * C.ts; last = now;
    if (!C.still) { stepSim(dt); acc += dt; while (acc >= 1 / 24) { acc -= 1 / 24; const amp = clamp(A.members().reduce((s, p) => s + ((p.me && (S.mic || S.deaf)) ? 0 : p.level), 0) * 1.1, 0, 1); pushSample(amp); } }
    speakDom();
    $$('canvas.vline').forEach((c) => drawLine(c, C.still ? 0 : acc * 24));
    if (now - ovAt > 100) { ovAt = now; ovTick(); }
    if (C.liveMeter) { const t = now / 1000; const l = C.still ? 0.62 : clamp(0.35 + 0.3 * Math.sin(t * 7) * Math.sin(t * 2.3) + 0.25 * Math.sin(t * 17.3), 0.02, 1); C.liveMeter.bar.style.width = l * 100 + '%'; C.liveMeter.db.textContent = Math.round(-50 + l * 38) + ' dB'; }
    requestAnimationFrame(loop);
  };
  let room_vis = false;


  /* ---------- left rail (desktop) ---------- */
  A.renderRail = () => {
    const rl = $('#rail'); const me = C.person('me'); rl.innerHTML = '';
    rl.appendChild(html(`<span class="ind" aria-hidden="true"></span>`));
    const b0 = html(`<button class="rme" aria-label="${C.ME}, your circle">${C.circle(me, 38)}</button>`); b0.addEventListener('click', () => C.tray.open('profile')); rl.appendChild(b0);
    rl.appendChild(html('<span class="rgap"></span>'));
    C.rooms.forEach((rm) => {
      const st = rm.members.length ? `${rm.members.length} inside` : 'Empty';
      const b = html(`<button class="rbtn rr" data-room="${rm.id}" data-col="${rm.col}" style="--c:${C.COL[rm.col]};--obj:${C.COL[rm.col]}" aria-label="${rm.name}, ${st}">${gl(rm.gl, 22)}<span class="rtip" aria-hidden="true"><b>${rm.name}</b><span>${st}</span></span></button>`);
      b.addEventListener('click', () => { if (S.view === 'home') A.openRoom(rm.id); else if (S.view === 'room' && S.roomId !== rm.id) A.switchRoom(rm.id); });
      rl.appendChild(b);
    });
    const pl = html(`<button class="rbtn rp" aria-label="New room">${ic('plus', 22, 2)}<span class="rtip" aria-hidden="true"><b>New room</b></span></button>`); pl.addEventListener('click', () => { C.nr.name = ''; C.tray.open('newroom'); }); rl.appendChild(pl);
    const jn = html(`<button class="rbtn rj" aria-label="Join with a link">${ic('link', 20)}<span class="rtip" aria-hidden="true"><b>Join with a link</b></span></button>`); jn.addEventListener('click', () => C.tray.open('join')); rl.appendChild(jn);
    rl.appendChild(html('<span class="rspace"></span>'));
    const st = html(`<button class="rbtn rs" aria-label="Settings">${ic('sliders', 22)}<span class="rtip" aria-hidden="true"><b>Settings</b></span></button>`); st.addEventListener('click', () => C.tray.open('settings')); rl.appendChild(st);
    if (A.railIdx !== undefined) A.setActiveRail(S.view === 'room' ? S.roomId : null, false);
  };
  A.ind = new Spring(0, { ...C.RESIZE, eps: 0.05 });
  A.setActiveRail = (id, anim) => {
    const rl = $('#rail'); if (!rl) return; const ind = $('.ind', rl); if (!ind) return; A.railIdx = id;
    $$('.rr', rl).forEach((b) => { const on = b.dataset.room === id; b.classList.toggle('active', on); on ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'); });
    const t = id && $(`.rr[data-room="${id}"]`, rl);
    if (!t) { ind.style.opacity = 0; return; }
    const y = t.offsetTop + (t.offsetHeight - 24) / 2;
    A.ind.on = (v) => (ind.style.transform = `translateY(${v}px)`);
    if (!anim || ind.style.opacity !== '1' || C.still) A.ind.set(y); else A.ind.to(y);
    ind.style.opacity = 1;
    if (anim && !C.still && !C.RM) t.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: .4 }, { transform: 'scale(1)' }], { duration: 520, easing: C.OUT });
  };
  A.railPop = (id) => { const t = $(`.rr[data-room="${id}"]`); if (t && !C.still) t.animate([{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 520, delay: 380, easing: C.OUT, fill: 'backwards' }); };
  A.switchRoom = (id) => {
    const room = C.rooms.find((r) => r.id === id); S.roomId = id; S.channel = 'Lobby'; A.setActiveRail(id, true);
    const ap = () => { A.renderRoom(room); $('#people').getAnimations().forEach((x) => x.cancel()); [$('#room .rcard.hdr'), $('#people')].forEach((e) => e.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: C.OUT })); };
    if (C.still) return ap(); fade([$('#room .rcard.hdr'), $('#people')], 1, 0, 110); setTimeout(ap, 110);
  };

  /* ---------- travel (shared element) ---------- */
  const rect = (el) => el.getBoundingClientRect();
  const homeItems = () => $$('#home .col > *');
  const fade = (els, from, to, dur, delay = 0) => els.forEach((e) => e.animate([{ opacity: from }, { opacity: to }], { duration: dur, delay, easing: 'ease-out', fill: 'forwards' }));
  A.openRoom = (id, o = {}) => {
    const room = C.rooms.find((r) => r.id === id); const inst = o.instant || C.still;
    const cardEl = inst ? null : $(`#home .rcard[data-room="${id}"]`);
    const fromR = inst ? null : (o.fromRect || rect(cardEl));
    const smalls = cardEl ? $$('.who .pc', cardEl).map(rect) : [];
    S.roomId = id; S.view = 'room'; S.channel = 'Lobby';
    A.setActiveRail(id, !inst);
    C.chatPanel.enter(inst);
    A.renderRoom(room);
    root.style.setProperty('--tb', '100px');
    $('#room').style.visibility = 'visible'; $('#room').inert = false;
    if (inst) { $('#home').style.visibility = 'hidden'; $('#dockwrap').style.visibility = 'visible'; room_vis = true; A.hdrReady(); location.hash !== '#room' && history.replaceState(null, '', '#room'); return Promise.resolve(); }
    location.hash = 'room';
    const hdr = $('#room .rcard.hdr'), slot = rect(hdr);
    const fly = C.buildCard(room, o.fromRect ? 'fly' : 'fly'); $('#shift').appendChild(fly);
    fly.style.setProperty('--hw', fromR.width + 'px'); fly.style.setProperty('--rw2', slot.width + 'px');
    $$('.who', fly).forEach((w) => (w.style.opacity = 0));
    if (cardEl) cardEl.style.visibility = 'hidden';
    hdr.style.visibility = 'hidden'; room_vis = true;
    $('#room .vline').style.opacity = 0;
    const flip = !!o.flip;
    const q = new Spring(0, { ...C.RESIZE, eps: 0.0008 });
    const lh = $('.l-home', fly), lr = $('.l-room', fly);
    q.on = (v) => {
      fly.style.left = lerp(fromR.left, slot.left, v) + 'px'; fly.style.top = lerp(fromR.top, slot.top, v) + 'px';
      fly.style.width = lerp(fromR.width, slot.width, v) + 'px'; fly.style.height = lerp(fromR.height, slot.height, v) + 'px';
      if (o.fromRoomLayer) { lh.style.opacity = 0; lr.style.opacity = 1; } else { lh.style.opacity = 1 - clamp(v * 2.4, 0, 1); lr.style.opacity = clamp((v - 0.35) * 2.2, 0, 1); }
      if (flip) {
        const a = 360 * clamp(v * 1.0, 0, 1) * 1; const lift = Math.sin(Math.PI * clamp(v * 1.25, 0, 1)) * -22;
        fly.style.transform = `perspective(1200px) translateY(${lift}px) rotateY(${a}deg) scale(${1 + 0.04 * Math.sin(Math.PI * clamp(v * 1.25, 0, 1))})`;
        const m = a % 360; lr.style.opacity = m > 90 && m < 270 ? 0 : 1;
      }
    };
    q.on(0);
    // dock and rest of Home
    fade(homeItems(), 1, 0, 200);
    if (cardEl) cardEl.style.opacity = 1;
    // people fly out of the card
    const ppl = $$('#people .person'); const cx = fromR.left + fromR.width / 2, cy = fromR.top + fromR.height / 2;
    const prs = ppl.map((el, i) => {
      const pc = $('.pc', el), fr = rect(pc), id2 = el.dataset.p;
      const mi = room.members.indexOf(id2); const sm = mi > -1 && mi < 3 ? smalls[mi] : null;
      const sx = sm ? sm.left + sm.width / 2 : cx, sy = sm ? sm.top + sm.height / 2 : (id2 === 'me' ? fromR.top + fromR.height + 40 : cy);
      const dx = sx - (fr.left + fr.width / 2), dy = sy - (fr.top + fr.height / 2), s0 = sm ? sm.width / fr.width : 0.5;
      const p = new Spring(1, { ...C.RESIZE, eps: 0.0008 });
      const txt = $$('.nm,.sub', el);
      const apply = (v) => {
        pc.style.transform = `translate(${dx * v}px,${dy * v}px) scale(${lerp(1, s0, v)})`;
        pc.style.opacity = sm ? 1 : clamp(1 - v * 1.4, 0, 1); txt.forEach((t) => (t.style.opacity = clamp(1 - v * 1.6, 0, 1)));
      };
      p.on = apply; apply(1); pc.style.position = 'relative'; pc.style.zIndex = 3;
      return [p, i];
    });
    prs.forEach(([p, i]) => setTimeout(() => p.to(0).then(() => { const pc = $$('#people .pc')[i]; if (pc) { pc.style.transform = ''; pc.style.opacity = ''; pc.style.zIndex = ''; } const el = $$('#people .person')[i]; el && $$('.nm,.sub', el).forEach((t) => (t.style.opacity = '')); }), 60 + i * 45));
    const dk = $('#dockwrap'); dk.style.visibility = 'visible';
    dk.animate([{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 160, easing: C.OUT, fill: 'backwards' });
    return q.to(1).then(() => {
      hdr.style.visibility = ''; fly.remove(); $('#home').style.visibility = 'hidden'; $$('#home .col > *, #home .rcard').forEach((e) => e.getAnimations().forEach((a) => a.cancel()));
      $('#room .vline').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: 'ease-out' }); A.hdrReady();
    });
  };
  A.hdrReady = () => { const v = $('#room .vline'); if (v) v.style.opacity = 1; };
  A.renderRoom = (room) => {
    const slot = $('#room .hdr-slot'); slot.innerHTML = '';
    const hdr = C.buildCard(room, 'hdr'); slot.appendChild(hdr);
    A.renderPeople();
    A.syncDock();
  };

  A.goHome = (o = {}) => {
    if (S.view === 'home') return;
    const hdr0 = $('#room .rcard.hdr'), fromR0 = hdr0 && rect(hdr0);
    S.view = 'home'; root.style.setProperty('--tb', '24px'); C.chatPanel.hide(o.instant || C.still, true); A.setActiveRail(null, true);
    S.mic = S.mic; location.hash !== '#home' && (location.hash = 'home');
    const id = S.roomId; const hdr = hdr0;
    A.renderHome(); $('#home').style.visibility = 'visible';
    if (o.instant || C.still || !hdr) { $('#room').style.visibility = 'hidden'; $('#dockwrap').style.visibility = 'hidden'; room_vis = false; return; }
    const cardEl = $(`#home .rcard[data-room="${id}"]`); const fromR = fromR0, toR = rect(cardEl);
    cardEl.style.visibility = 'hidden';
    const room = C.rooms.find((r) => r.id === id);
    const fly = C.buildCard(room, 'fly'); $('#shift').appendChild(fly); fly.style.setProperty('--hw', toR.width + 'px'); fly.style.setProperty('--rw2', fromR.width + 'px');
    hdr.style.visibility = 'hidden'; $$('canvas.vline', fly).forEach((c) => c.remove());
    fade($$('#room .person'), 1, 0, 160); fade([$('#dockwrap')], 1, 0, 160);
    fade(homeItems(), 0, 1, 260, 80);
    const q = new Spring(1, { ...C.RESIZE, eps: 0.0008 }); const lh = $('.l-home', fly), lr = $('.l-room', fly);
    q.on = (v) => {
      fly.style.left = lerp(toR.left, fromR.left, v) + 'px'; fly.style.top = lerp(toR.top, fromR.top, v) + 'px'; fly.style.width = lerp(toR.width, fromR.width, v) + 'px'; fly.style.height = lerp(toR.height, fromR.height, v) + 'px';
      lh.style.opacity = 1 - clamp(v * 2.4, 0, 1); lr.style.opacity = clamp((v - 0.35) * 2.2, 0, 1);
    };
    q.on(1);
    return q.to(0).then(() => {
      cardEl.style.visibility = ''; fly.remove(); $('#room').style.visibility = 'hidden'; $('#dockwrap').style.visibility = 'hidden'; room_vis = false; hdr.style.visibility = '';
      $$('#room .person, #dockwrap, #home .col > *, #home .rcard').forEach((e) => e.getAnimations().forEach((a) => a.cancel()));
    });
  };

  A.createRoom = (room, previewEl) => {
    const r = previewEl.getBoundingClientRect();
    const id = 'r' + Date.now(); room.id = id; C.rooms.push(room);
    A.renderHome(); A.renderRail(); A.railPop(id);
    C.nr = { name: '', gl: 'moon', col: 'violet' };
    C.tray.close({ noFocus: true, done: () => {} });
    A.openRoom(id, { fromRect: r, flip: true, fromRoomLayer: true });
  };

  A.go = (view, o = {}) => {
    if (view === 'overlay') { C.tray.isOpen && C.tray.close({ instant: true }); C.chatPanel.hide(true); S.prev = S.view === 'overlay' ? S.prev : S.view; S.view = 'overlay'; $('#overlay').classList.add('show'); location.hash !== '#overlay' && (location.hash = 'overlay'); return; }
    if ($('#overlay').classList.contains('show')) { $('#overlay').classList.remove('show'); S.view = S.prev || 'home'; if (S.view === 'room') C.chatPanel.enter(true); ovPills.forEach((e) => e.remove()); ovPills.clear(); $$('.ov-pill.note').forEach((e) => e.remove()); }
    if (view === 'home') { if (S.view === 'room') A.goHome(o); }
    if (view === 'room') { if (S.view !== 'room') A.openRoom(o.id || 'evening', o); }
  };
  A.setTheme = (id) => {
    S.theme = id; const t = id === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : id;
    document.body.classList.add('tt'); document.body.parentElement.dataset.theme = t; $('#app').dataset.theme = t;
    clearTimeout(A._tt); A._tt = setTimeout(() => document.body.classList.remove('tt'), 450);
  };

  /* ---------- people arriving ---------- */
  A.joinMalika = () => {
    const m = C.person('m'), room = C.rooms[0]; if (room.members.includes('m')) return;
    room.members.push('m'); m.online = true;
    if (S.view === 'home') { A.renderHome(); } A.renderRail();
    if (S.roomId === 'evening' && (S.view === 'room' || S.view === 'overlay')) {
      const els = $$('#people .person'); const before = new Map(els.map((e) => [e, rect(e)]));
      const el = personEl(m); $('#people').insertBefore(el, $('#people .person[data-p=me]')); $('#people').style.setProperty('--cols', A.cols());
      els.forEach((e) => {
        const a = before.get(e), b = rect(e), dx = a.left - b.left, dy = a.top - b.top; if (!dx && !dy) return;
        const sp = new Spring(1, { ...C.RESIZE, eps: 0.0008 }); sp.on = (v) => { e.style.transform = v ? `translate(${dx * v}px,${dy * v}px)` : ''; }; sp.to(0);
      });
      const sp = new Spring(1, { ...C.RESIZE, eps: 0.0008 }); sp.on = (v) => { el.style.opacity = 1 - v; el.style.transform = v ? `translateY(${20 * v}px) scale(${1 - 0.18 * v})` : ''; }; sp.on(1); sp.to(0);
    }
    if (S.notices.joined) C.notice(m, 'Malika joined');
  };
  A.sayHi = () => {
    C.chat.push({ p: 'd', t: 'Готов? Начинаем' }); C.refreshChat();
    const open = C.chatPanel.isOpen || (C.tray.isOpen && C.tray.cur.name === 'chat');
    if (!open) { C.chatUnread(C.unread + 1); if (S.notices.message && S.view !== 'overlay') C.notice(C.person('d'), 'Дмитрий: Готов? Начинаем'); }
  };

  /* ---------- keyboard ---------- */
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target; if (t.matches && t.matches('input,textarea')) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') { if (C.tray.isOpen) C.tray.close(); else if (C.chatPanel.isOpen && C.chatPanel.mode() === 'toggle') C.chatPanel.hide(); else if (S.view === 'overlay') location.hash = S.prev || 'room'; return; }
    if (S.view !== 'room' && S.view !== 'overlay') return;
    if (k === 'm') { e.preventDefault(); A.toggleMic(true); } else if (k === 'd') { e.preventDefault(); A.toggleDeaf(true); }
    else if (k === 'c' && S.view === 'room') { e.preventDefault(); A.toggleChat(); }
    else if (k === 's' && S.view === 'room') { e.preventDefault(); C.tray.isOpen && C.tray.cur.name === 'sounds' ? C.tray.close() : C.tray.open('sounds'); }
    else if (/^[1-8]$/.test(k)) C.soundPlayed(+k - 1, false);
  });

  /* ---------- hashes ---------- */
  const openFlow = (h, inst) => {
    const room = () => { if (S.view !== 'room') return A.openRoom('evening', { instant: inst }); };
    const after = (fn) => (inst ? fn() : setTimeout(fn, 520));
    switch (h) {
      case 'home': A.go('home', { instant: inst }); break;
      case 'room': A.go('room', { instant: inst }); break;
      case 'overlay': A.go('overlay'); break;
      case 'chat': room(); if (innerWidth < 900) C.tray.open('chat'); else C.chatPanel.show(true); break;
      case 'settings': room(); C.tray.open('settings'); break;
      case 'person': room(); C.tray.open('person', { id: 'g' }, { anchor: $('#people .person[data-p=g] .pc') }); break;
      case 'sounds': room(); C.tray.open('sounds'); break;
      case 'invite': room(); C.tray.open('invite', { room: C.rooms[0] }); break;
      case 'newroom': case 'newroom1': Object.assign(C.nr, h === 'newroom' ? { name: 'Late night', gl: 'ghost', col: 'teal' } : { name: '' }); C.tray.open(h === 'newroom' ? 'newroom2' : 'newroom'); break;
    }
  };
  let first = true;
  const route = () => {
    const h = location.hash.slice(1) || 'home';
    if (first) { first = false; if (['room', 'chat', 'settings', 'person', 'sounds', 'invite'].includes(h)) { A.openRoom('evening', { instant: true }); } if (h === 'overlay') { S.view = 'home'; $('#home').style.visibility = 'visible'; } openFlow(h, true); return; }
    if (h === 'room' && S.view === 'room') return;
    if (h === 'home' && S.view === 'home') return;
    if (['home', 'room', 'overlay'].includes(h)) { if (S.view === 'overlay' && h !== 'overlay') { $('#overlay').classList.remove('show'); S.view = S.prev || 'home'; if (S.view === 'room') C.chatPanel.enter(true); if (h === S.view) return; } openFlow(h, false); }
  };
  addEventListener('hashchange', route);

  /* ---------- boot ---------- */
  const th = params.get('theme') || 'dark'; A.setTheme(th); document.body.classList.remove('tt'); S.theme = th;
  A.renderHome(); A.renderRail(); A.buildDock(); C.chatPanel.init();
  $('#room .col').insertAdjacentHTML('beforeend', '');
  $('#home').style.visibility = 'visible'; $('#room').style.visibility = 'hidden'; $('#dockwrap').style.visibility = 'hidden';
  document.body.insertAdjacentHTML('beforeend', '');
  $$('#switcher button').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.v;
    if (v === 'theme') A.setTheme(S.theme === 'light' ? 'dark' : 'light'); else location.hash = v;
  }));
  document.addEventListener('tray', () => $$('#switcher button').forEach((b) => b.setAttribute('aria-current', b.dataset.v === S.view)));
  route();
  requestAnimationFrame(loop);
  if (!C.still) { setTimeout(A.joinMalika, 12000); setTimeout(A.sayHi, 26000); }
  if (C.still) { // deterministic voices: Gʻayrat loud, Дмитрий soft
    const g = C.person('g'), d = C.person('d'); g.level = 0.92; d.level = 0.34;
    const keep = () => { g.level = 0.92; d.level = 0.34; requestAnimationFrame(keep); }; keep();
    if (location.hash === '#overlay') setTimeout(() => { C.person('m').online = true; C.notice(C.person('m'), 'Malika joined'); }, 50);
  }
  window.__C = C;
})();
