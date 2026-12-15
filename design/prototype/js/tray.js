/* The one tray. Every action opens it; every next step changes its content and height. */
(function () {
  const { $, $$, html, Spring, ic, gl, clamp } = C;
  C.S = {
    mic: false, deaf: false, channel: 'Lobby', roomId: null, view: 'home',
    noise: 'standard', talk: 'open', micDev: 0, outDev: 0, theme: 'dark',
    notices: { joined: true, left: true, message: true }, ov: { talking: true, notices: true },
  };
  C.esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  C.chat = [
    { p: 'd', t: 'Играем в семь?' },
    { p: 'd', t: 'Я на мираже' },
    { p: 'g', t: 'Tayyorman, 5 daqiqa' },
    { p: 'g', t: 'Oʻtkir ham keladi' },
    { p: 'o', t: 'Mikrofon ishlamayapti, hozir tuzataman' },
  ];
  const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]),input:not([disabled]),[tabindex]:not([tabindex="-1"]),a[href]';
  const tbPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tb')) || 24;
  const isPhone = () => innerWidth <= 640;
  C.isPhone = isPhone;

  class Tray {
    constructor() {
      this.el = html(`<div class="tray" role="dialog" aria-modal="true" aria-labelledby="t-title" tabindex="-1">
        <div class="t-head"><div class="t-title" id="t-title"></div>
          <button class="close" aria-label="Close"><svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><line class="a"/><line class="b"/></svg></button></div>
        <div class="t-stage"></div></div>`);
      $('#shift').appendChild(this.el);
      this.stage = $('.t-stage', this.el); this.titleEl = $('.t-title', this.el); this.closeBtn = $('.close', this.el);
      this.scrim = $('#scrim');
      this.isOpen = false; this.closing = false; this.stack = []; this.Y0 = 600;
      this.ys = new Spring(0, { ...C.OPEN, eps: 0.05 }); this.ys.on = (y) => this._y(y);
      this.hs = new Spring(0, { ...C.RESIZE, eps: 0.05 }); this.hs.on = (h) => { this.stage.style.height = h + 'px'; };
      this.bk = new Spring(0, { ...C.RESIZE, eps: 0.001 }); this.bk.on = (t) => this._icon(t);
      this._icon(0);
      this.closeBtn.addEventListener('click', () => (this.stack.length > 1 ? this.back() : this.close()));
      this.scrim.addEventListener('click', () => this.isOpen && this.close());
      this.el.addEventListener('keydown', (e) => this._key(e));
      this._drag();
      addEventListener('resize', () => this.isOpen && this.refit());
    }
    _icon(t) {
      const a = $('.a', this.el), b = $('.b', this.el), L = C.lerp;
      a.setAttribute('x1', L(10.5, 11, t)); a.setAttribute('y1', L(10.5, 15, t)); a.setAttribute('x2', L(19.5, 17, t)); a.setAttribute('y2', L(19.5, 21, t));
      b.setAttribute('x1', L(19.5, 17, t)); b.setAttribute('y1', L(10.5, 9, t)); b.setAttribute('x2', L(10.5, 11, t)); b.setAttribute('y2', L(19.5, 15, t));
    }
    _place(a, h) {
      const sh = $('#shift').getBoundingClientRect(), ar = a.getBoundingClientRect(), W = 360, H = h + 54;
      let left = ar.right + 22 - sh.left; if (left + W > sh.width - 16) left = ar.left - 22 - W - sh.left;
      const top = clamp(ar.top + ar.height / 2 - 150, 16, Math.max(16, innerHeight - H - 16));
      this.el.style.left = left + 'px'; this.el.style.top = top + 'px';
      this.el.style.transformOrigin = `${ar.left + ar.width / 2 - sh.left - left}px ${ar.top + ar.height / 2 - top}px`;
    }
    _y(y) {
      this.y = y;
      if (this.pop) { const p = clamp(1 - y, 0, 1); this.el.style.transform = C.RM ? '' : `scale(${0.88 + 0.12 * p})`; this.el.style.opacity = p; this.scrim.style.opacity = 0; return; }
      const p = clamp(1 - y / this.Y0, 0, 1);
      if (C.RM) { this.el.style.transform = ''; this.el.style.opacity = p; } else this.el.style.transform = `translateY(${y}px)`;
      this.scrim.style.opacity = p;
    }
    _make(name, params) {
      const def = C.steps[name](params || {}, this);
      const pane = html(`<div class="pane${def.flat ? ' flat' : ''}"></div>`);
      pane.appendChild(def.el);
      return { name, params, def, pane };
    }
    _max() { return Math.max(240, innerHeight - tbPx() - 24 - 54); }
    _measure(pane) {
      const prev = pane.style.maxHeight; pane.style.maxHeight = 'none';
      const h = pane.scrollHeight; pane.style.maxHeight = prev;
      return Math.min(h, this._max());
    }
    _title(text, instant) {
      const old = [...this.titleEl.children];
      const n = html(`<span style="position:absolute;left:0;top:0;white-space:nowrap">${text || ''}</span>`);
      this.titleEl.appendChild(n);
      this.el.setAttribute('aria-label', text || 'Details');
      if (instant || C.still) { old.forEach((o) => o.remove()); return; }
      n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      old.forEach((o) => o.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' }).onfinish = () => o.remove());
    }
    _focus(pane) {
      const f = $('input[type=text],input:not([type])', pane);
      (f || this.el).focus({ preventScroll: true });
    }
    open(name, params, opts = {}) {
      if (this.isOpen && !this.closing) { this.go(name, params, { reset: true }); return; }
      this.pop = !!(opts.anchor && innerWidth >= 900);
      this.el.classList.toggle('pop', this.pop);
      this.trigger = document.activeElement;
      this.closing = false; this.isOpen = true;
      const s = this._make(name, params); this.stack = [s]; this.cur = s;
      this.el.classList.add('show'); this.stage.innerHTML = ''; this.stage.appendChild(s.pane);
      $$('.pane', this.stage).forEach((p) => p !== s.pane && p.remove());
      this._title(s.def.title, true);
      const h = this._measure(s.pane); this.hs.set(h);
      this.bk.set(0); this.closeBtn.setAttribute('aria-label', 'Close');
      this.Y0 = this.el.offsetHeight + tbPx() + 8;
      this.ys.eps = 0.05;
      if (this.pop) { this._place(opts.anchor, h); this.Y0 = 1; this.ys.eps = 0.0008; }
      this.scrim.style.pointerEvents = 'auto';
      this.ys.set(this.Y0);
      this.ys.to(0);
      s.def.onShow && s.def.onShow(s);
      this._focus(s.pane);
      document.dispatchEvent(new CustomEvent('tray', { detail: { open: true, name } }));
    }
    go(name, params, o = {}) {
      if (!this.isOpen) return this.open(name, params);
      let s;
      if (o.back) { this.stack.pop(); s = this.stack[this.stack.length - 1]; s = this._make(s.name, s.params); this.stack[this.stack.length - 1] = s; }
      else { s = this._make(name, params); if (o.reset) this.stack = [s]; else this.stack.push(s); }
      const old = this.cur; this.cur = s;
      // retire every other pane
      $$('.pane', this.stage).forEach((p) => { if (p !== old?.pane) p.remove(); });
      if (old) {
        old.pane.inert = true; old.def.onHide && old.def.onHide(old);
        const fo = old.pane.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: C.RM ? 'none' : 'scale(1.02)' }], { duration: C.still ? 1 : 200, easing: 'ease-out', fill: 'forwards' });
        fo.onfinish = () => old.pane.remove();
      }
      this.stage.appendChild(s.pane);
      s.pane.animate([{ opacity: 0, transform: C.RM ? 'none' : 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: C.still ? 1 : 200, easing: C.OUT });
      this._title(s.def.title);
      this.hs.to(this._measure(s.pane));
      const multi = this.stack.length > 1;
      this.bk.to(multi ? 1 : 0);
      this.closeBtn.setAttribute('aria-label', multi ? 'Back' : 'Close');
      s.def.onShow && s.def.onShow(s);
      this._focus(s.pane);
    }
    back() { if (this.stack.length > 1) this.go(null, null, { back: true }); }
    refit() { if (this.cur) this.hs.to(this._measure(this.cur.pane)); }
    close(o = {}) {
      if (!this.isOpen || this.closing) return;
      this.closing = true;
      this.cur && this.cur.def.onHide && this.cur.def.onHide(this.cur);
      const done = () => {
        this.isOpen = false; this.closing = false; this.el.classList.remove('show'); this.el.style.transform = ''; this.el.style.opacity = ''; this.el.style.left = ''; this.el.style.top = ''; this.el.style.transformOrigin = '';
        this.scrim.style.opacity = 0; this.scrim.style.pointerEvents = 'none'; this.stage.innerHTML = ''; this.ys.stop();
        const t = this.trigger; if (t && document.contains(t) && !o.noFocus) t.focus({ preventScroll: true });
        document.dispatchEvent(new CustomEvent('tray', { detail: { open: false } }));
        o.done && o.done();
      };
      this.ys.stop();
      if (C.still || o.instant) return done();
      const y0 = this.y || 0, t0 = performance.now(), D = C.RM ? 140 : 140;
      const run = (now) => {
        const t = clamp((now - t0) / D, 0, 1);
        this._y(C.lerp(y0, this.Y0, t * t)); // the one ease-in: it is leaving the screen
        t < 1 ? requestAnimationFrame(run) : done();
      };
      requestAnimationFrame(run);
    }
    _key(e) {
      if (e.key === 'Tab') {
        const f = $$(FOCUSABLE, this.el).filter((x) => x.offsetParent !== null && !x.closest('[inert]'));
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
    /* phone: drag down to close with velocity, rubber-band upward */
    _drag() {
      let d = null;
      this.el.addEventListener('pointerdown', (e) => {
        if (!isPhone() || e.target.closest('[data-nodrag],input,.close')) return;
        const sc = e.target.closest('.pane'); if (sc && sc.scrollTop > 0) return;
        d = { id: e.pointerId, y0: e.clientY, pts: [[performance.now(), e.clientY]], on: false };
      });
      this.el.addEventListener('pointermove', (e) => {
        if (!d || e.pointerId !== d.id) return;
        let dy = e.clientY - d.y0;
        if (!d.on && Math.abs(dy) < 6) return;
        if (!d.on) { d.on = true; this.el.setPointerCapture(e.pointerId); this.ys.stop(); }
        d.pts.push([performance.now(), e.clientY]); if (d.pts.length > 6) d.pts.shift();
        this._y(dy > 0 ? dy : -Math.sqrt(-dy) * 3.2);
      });
      const end = (e) => {
        if (!d || e.pointerId !== d.id) return;
        const was = d; d = null; if (!was.on) return;
        const a = was.pts[0], b = was.pts[was.pts.length - 1];
        const v = (b[1] - a[1]) / Math.max(1, b[0] - a[0]);
        if (v > 0.5 || this.y > this.el.offsetHeight * 0.33) this.close();
        else { this.ys.x = this.y; this.ys.v = v * 1000; this.ys.to(0); }
      };
      this.el.addEventListener('pointerup', end); this.el.addEventListener('pointercancel', end);
    }
  }
  C.stageR = new Spring(0, { ...C.RESIZE, eps: 0.05 });
  C.stageR.on = (v) => { $('#shift').style.right = v ? v + 'px' : ''; };
  C.tray = new Tray();

  /* ---------- chat column (desktop): always there from 1200, a toggled column from 900; no scrim ---------- */
  C.chatPanel = {
    isOpen: false,
    mode() { return innerWidth >= 1200 ? 'fixed' : innerWidth >= 900 ? 'toggle' : 'none'; },
    init() {
      this.el = $('#chat');
      this.el.innerHTML = `<div class="t-head"><div class="t-title">Chat</div><button class="close" aria-label="Close chat"><svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M10.5 10.5l9 9M19.5 10.5l-9 9"/></svg></button></div>`;
      this.el.setAttribute('role', 'complementary'); this.el.setAttribute('aria-label', 'Chat');
      this.el.appendChild(C.buildChat());
      $('.close', this.el).addEventListener('click', () => this.hide());
      this.xs = new Spring(0, { ...C.OPEN, eps: 0.05 }); this.xs.on = (x) => { this.x = x; this.el.style.transform = C.RM ? '' : `translateX(${x}px)`; if (C.RM) this.el.style.opacity = 1 - x / 400; };
      this.sync();
    },
    sync() { this.el.classList.toggle('fixed', this.mode() === 'fixed'); },
    // entering a room: in fixed mode the column is there at once (stage insets immediately so the card can travel to its final place)
    enter(inst) { if (this.mode() === 'fixed') this.show(inst, true); },
    show(inst, stageNow) {
      if (this.isOpen || this.mode() === 'none') return; this.sync(); this.isOpen = true; this.el.classList.add('show');
      this.xs.set(400); C.chatUnread(0);
      if (inst || C.still) { this.xs.set(0); C.stageR.set(380); } else { this.xs.to(0); stageNow ? C.stageR.set(380) : C.stageR.to(380); }
      C.scrollChat();
    },
    hide(inst, stageNow) {
      if (!this.isOpen) return; this.isOpen = false;
      stageNow || inst || C.still ? C.stageR.set(0) : C.stageR.to(0);
      const fin = () => { this.el.classList.remove('show'); const t = this.trigger; t && document.contains(t) && t.focus({ preventScroll: true }); };
      if (inst || C.still) return fin();
      this.xs.stop(); const x0 = this.x || 0, t0 = performance.now();
      const run = (now) => { const t = clamp((now - t0) / 140, 0, 1); this.xs.on(C.lerp(x0, 400, t * t)); t < 1 ? requestAnimationFrame(run) : fin(); };
      requestAnimationFrame(run);
    },
    open() { this.trigger = document.activeElement; this.show(); },
    close() { if (this.mode() === 'toggle') this.hide(); },
    toggle() {
      const m = this.mode(); if (m === 'none') return;
      if (m === 'fixed') { $('input', this.el).focus(); return; }
      this.isOpen ? this.hide() : this.open();
    },
  };

  /* ---------- chat ---------- */
  C.buildChat = () => {
    const el = html(`<div class="chat"><div class="msgs" role="log" aria-live="polite" aria-label="Messages"></div>
      <form class="chat-form"><div class="chat-in"><input type="text" placeholder="Message" aria-label="Message" autocomplete="off" enterkeyhint="send"><button type="submit" class="send" aria-label="Send" tabindex="-1">${ic('send', 20, 2)}</button></div></form></div>`);
    const list = $('.msgs', el), input = $('input', el), send = $('.send', el);
    const render = () => {
      let last = null, html0 = '';
      C.chat.forEach((m) => {
        if (m.p !== last) { if (last) html0 += '</div></div>'; const p = C.person(m.p); html0 += `<div class="mg">${C.circle(p, 24)}<div><div class="mn">${p.me ? 'You' : p.name}</div>`; last = m.p; }
        html0 += `<div class="mt0">${C.esc(m.t)}</div>`;
      });
      list.innerHTML = html0 + '</div></div>';
    };
    render(); el._render = render;
    input.addEventListener('input', () => { const on = input.value.trim().length > 0; send.classList.toggle('on', on); send.tabIndex = on ? 0 : -1; });
    $('form', el).addEventListener('submit', (e) => {
      e.preventDefault(); const t = input.value.trim(); if (!t) return;
      C.chat.push({ p: 'me', t }); input.value = ''; send.classList.remove('on'); send.tabIndex = -1; C.refreshChat();
    });
    input.addEventListener('keydown', (e) => e.stopPropagation() || (e.key === 'Escape' && input.blur()));
    return el;
  };
  C.refreshChat = () => {
    $$('.chat').forEach((c) => { c._render(); const l = $('.msgs', c); l.scrollTop = l.scrollHeight; });
    C.tray.isOpen && C.tray.cur.name === 'chat' && C.tray.refit();
  };
  C.scrollChat = () => $$('.msgs').forEach((l) => { l.scrollTop = l.scrollHeight; });

  /* ---------- helpers for steps ---------- */
  const wrap = (inner = '') => html(`<div>${inner}</div>`);
  const toggleRow = (label, on, fn, icon) => {
    const r = html(`<button class="row" role="switch" aria-checked="${on}">${icon ? ic(icon) : ''}<span>${label}</span><span class="switch"></span></button>`);
    r.addEventListener('click', () => { on = !on; r.setAttribute('aria-checked', on); fn(on); });
    return r;
  };
  const choice = (list, cur, fn, tall) => {
    const box = html('<div class="stack" role="radiogroup"></div>');
    list.forEach(([id, label, sub, icon]) => {
      const r = html(`<button class="row ${sub ? 'tall' : ''}" role="radio" aria-checked="${id === cur}">${icon ? ic(icon) : ''}<span class="tx"><span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</span><span class="tick">${ic('check', 20, 2)}</span></button>`);
      r.addEventListener('click', () => { $$('.row', box).forEach((x) => x.setAttribute('aria-checked', x === r)); fn(id, label); });
      box.appendChild(r);
    });
    return box;
  };
  const row = (icon, label, value, fn, chev = true) => {
    const r = html(`<button class="row">${icon ? ic(icon) : ''}<span>${label}</span>${value != null ? `<span class="v">${value}</span>` : ''}${chev ? ic('chevr', 18) : ''}</button>`);
    r.addEventListener('click', fn); return r;
  };

  C.steps = {};

  /* Person */
  C.steps.person = ({ id }) => {
    const p = C.person(id);
    const sub = p.me ? 'That is you, 12 ms' : p.weak ? 'Weak connection, 186 ms' : `On your network, ${p.ms} ms`;
    const el = wrap(`<div class="ptop">${C.circle(p, 72)}<div class="nm">${p.name}</div><div class="sub num">${sub}</div></div>`);
    el.appendChild(C.slider({ label: p.me ? 'Microphone level' : 'Volume', value: p.vol ?? 100, onChange: (v) => (p.vol = v) }));
    const st = html('<div class="stack mt"></div>');
    if (p.me) st.appendChild(row('user', 'Edit your circle', null, () => C.tray.go('profile')));
    else {
      st.appendChild(toggleRow('Mute for me', !!p.mutedForMe, (v) => (p.mutedForMe = v), 'volume'));
      st.appendChild(toggleRow('Mute their sounds', !!p.soundsOff, (v) => (p.soundsOff = v), 'sound'));
    }
    el.appendChild(st);
    return { title: '', el };
  };

  /* Sounds */
  const SOUNDS = [['Nice', 'green', 's_nice'], ['Horn', 'orange', 's_horn'], ['Drum roll', 'violet', 's_drum'], ['Ace', 'blue', 's_ace'], ['Sad trombone', 'graphite', 's_sad'], ['Clock', 'gold', 's_clock'], ['Cheer', 'pink', 's_cheer'], ['Nope', 'red', 's_nope']];
  C.SOUNDS = SOUNDS;
  C.ripple = (tile, x, y) => {
    if (C.still) return;
    const r = tile.getBoundingClientRect(); const px = x ?? r.left + r.width / 2, py = y ?? r.top + r.height / 2;
    const s = Math.hypot(r.width, r.height) * 2.1;
    const n = html(`<i class="ripple" style="left:${px - r.left}px;top:${py - r.top}px;width:${s}px;height:${s}px"></i>`);
    tile.appendChild(n);
    n.animate([{ transform: 'translate(-50%,-50%) scale(0)', opacity: .5 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }], { duration: 640, easing: 'cubic-bezier(.2,.7,.2,1)' }).onfinish = () => n.remove();
  };
  C.steps.sounds = () => {
    const el = wrap('<div class="stiles"></div>'); const g = $('.stiles', el);
    SOUNDS.forEach(([n, c, i], k) => {
      const b = html(`<button class="stile" data-k="${k}"><span class="sdot" style="background:${C.COL[c]}">${ic(i, 15, 2)}</span><span>${n}</span><span class="key" style="margin-left:auto">${k + 1}</span></button>`);
      b.addEventListener('click', (e) => { C.ripple(b, e.clientX || undefined, e.clientY || undefined); C.soundPlayed(k, true); });
      g.appendChild(b);
    });
    return { title: 'Sounds', el };
  };

  /* QR with rounded dots */
  C.qrSvg = (text, color) => {
    const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount();
    const fz = (x, y) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7) || (x >= n - 9 && x <= n - 5 && y >= n - 9 && y <= n - 5);
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x) && !fz(x, y)) d += `<circle cx="${x + .5}" cy="${y + .5}" r=".445" data-x="${x}" data-y="${y}"/>`;
    const fin = (x, y) => `<g data-x="${x + 3}" data-y="${y + 3}" class="fp"><rect x="${x + .5}" y="${y + .5}" width="6" height="6" rx="2.1" fill="none" stroke="${color}" stroke-width="1"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="1.1"/></g>`;
    return { n, svg: `<svg viewBox="0 0 ${n} ${n}" fill="${color}" role="img" aria-label="QR code for example.com/r/evening-squad">${d}${fin(0, 0)}${fin(n - 7, 0)}${fin(0, n - 7)}<g data-x="${n - 7}" data-y="${n - 7}" class="fp"><rect x="${n - 8.5}" y="${n - 8.5}" width="4" height="4" rx="1.1" fill="none" stroke="${color}" stroke-width="1"/><rect x="${n - 7}" y="${n - 7}" width="1" height="1" rx=".35"/></g></svg>` };
  };
  C.steps.invite = ({ room } = {}) => {
    room = room || C.curRoom();
    const url = `https://example.com/r/${room.slug}`;
    const { n, svg } = C.qrSvg(url, C.COL[room.col === 'graphite' ? 'violet' : room.col]);
    const el = wrap(`<button class="qr" style="padding:${(400 / (n + 8)).toFixed(2)}%" aria-label="QR code. Tap to send a ripple through it">${svg}</button>
      <div class="linkrow num">${ic('link', 18)}<span>example.com/r/${room.slug}</span></div>
      <button class="btn"><span class="lab"></span></button>`);
    const btn = $('.btn', el); C.setLabel(btn, 'Copy link');
    const dots = () => $$('svg [data-x]', el);
    const wave = (cx, cy, kind) => dots().forEach((c) => {
      const dd = Math.hypot(c.dataset.x - cx, c.dataset.y - cy); const tg = c.tagName === 'g' ? 'g' : 'c';
      const ox = c.tagName === 'g' ? `${+c.dataset.x + .5}px ${+c.dataset.y + .5}px` : 'center';
      c.style.transformBox = c.tagName === 'g' ? 'view-box' : 'fill-box'; c.style.transformOrigin = c.tagName === 'g' ? `${+c.dataset.x + .5}px ${+c.dataset.y + .5}px` : 'center';
      c.animate(kind === 'in'
        ? [{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }]
        : [{ transform: 'scale(1)' }, { transform: 'scale(1.55)', offset: .35 }, { transform: 'scale(1)' }],
      { duration: kind === 'in' ? 520 : 520, delay: dd * (kind === 'in' ? 12 : 16), easing: C.OUT, fill: 'backwards' });
    });
    $('.qr', el).addEventListener('click', (e) => {
      if (C.RM || C.still) return;
      const r = $('svg', el).getBoundingClientRect();
      wave(((e.clientX - r.left) / r.width) * n, ((e.clientY - r.top) / r.height) * n, 'ripple');
    });
    let t;
    btn.addEventListener('click', () => {
      try { navigator.clipboard && navigator.clipboard.writeText(url); } catch (e) { /* ignore */ }
      C.morph(btn, 'Copied'); clearTimeout(t); t = setTimeout(() => C.morph(btn, 'Copy link'), 1800);
    });
    return { title: 'Invite', el, onShow: () => { if (!C.RM && !C.still) wave(n / 2, n / 2, 'in'); } };
  };

  /* New room: name, then glyph and colour on a live card, then Create */
  C.nr = { name: '', gl: 'moon', col: 'violet' };
  C.steps.newroom = () => {
    const el = wrap(`<div class="field"><input type="text" placeholder="Room name" maxlength="24" value="${C.esc(C.nr.name)}" aria-label="Room name" autocomplete="off" enterkeyhint="next"></div><p class="note hint mt" style="margin-top:12px">Friends join with a link. You can change the name later.</p><button class="btn mt8"><span class="lab"></span></button>`);
    const input = $('input', el), btn = $('.btn', el); C.setLabel(btn, 'Continue');
    const sync = () => { C.nr.name = input.value.trim(); btn.disabled = !C.nr.name; };
    input.addEventListener('input', sync); sync();
    const go = () => { sync(); if (C.nr.name) C.tray.go('newroom2'); };
    btn.addEventListener('click', go);
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); if (e.key === 'Escape') C.tray.close(); });
    return { title: 'New room', el };
  };
  C.pickers = (state, onChange, kind = 'room') => {
    const f = html('<div></div>');
    const g = html('<div class="gpick" role="radiogroup" aria-label="Glyph"></div>'), c = html('<div class="cpick" role="radiogroup" aria-label="Colour"></div>');
    C.GLYPHS.forEach((n) => { const b = html(`<button class="gp" role="radio" aria-label="${n}" aria-checked="${state.gl === n}">${gl(n, 20)}</button>`); b.addEventListener('click', () => { state.gl = n; $$('.gp', g).forEach((x) => x.setAttribute('aria-checked', x === b)); onChange(); }); g.appendChild(b); });
    C.COLNAMES.forEach((n) => { const b = html(`<button class="cp" data-c="${n}" role="radio" aria-label="${n}" aria-checked="${state.col === n}" style="--c:${C.COL[n]}"></button>`); b.addEventListener('click', () => { state.col = n; $$('.cp', c).forEach((x) => x.setAttribute('aria-checked', x === b)); onChange(); }); c.appendChild(b); });
    f.append(g, c); return f;
  };
  C.steps.newroom2 = () => {
    const el = wrap('<div class="prev"></div>');
    const room = () => ({ id: 'new', name: C.nr.name || 'New room', col: C.nr.col, gl: C.nr.gl, members: [], slug: 'new' });
    const mk = () => { const c = C.buildCard(room(), 'prev'); return c; };
    let card = mk(); $('.prev', el).appendChild(card);
    el.appendChild(C.pickers(C.nr, () => {
      card.style.setProperty('--c', C.COL[C.nr.col]); card.dataset.col = C.nr.col;
      $('.rg', card).innerHTML = gl(C.nr.gl, 28);
    }));
    const btn = html('<button class="btn"><span class="lab"></span></button>'); C.setLabel(btn, 'Create'); el.appendChild(btn);
    btn.addEventListener('click', () => C.app.createRoom({ ...room(), host: true, slug: (C.nr.name || 'room').toLowerCase().replace(/[^a-zа-я0-9]+/g, '-') }, card));
    return { title: 'Make it yours', el, onShow: () => $('.prev', el).dataset.ok = 1 };
  };

  /* Profile (your circle) */
  C.steps.profile = () => {
    const me = C.person('me'); const st = { gl: me.gl, col: me.col };
    const el = wrap(`<div class="ptop" style="padding-bottom:20px"><div class="pv">${C.circle(me, 72)}</div><div class="nm">${C.ME}</div><div class="sub">Pick a glyph and a colour</div></div>`);
    const pv = $('.pv', el);
    el.appendChild(C.pickers(st, () => { pv.innerHTML = C.circle({ ...me, ...st }, 72); }));
    const btn = html('<button class="btn"><span class="lab"></span></button>'); C.setLabel(btn, 'Save'); el.appendChild(btn);
    btn.addEventListener('click', () => { me.gl = st.gl; me.col = st.col; C.app.refreshPeople(); C.tray.close(); });
    return { title: 'Your circle', el };
  };
  C.steps.join = () => {
    const el = wrap('<div class="field"><input type="text" placeholder="Paste a room link" aria-label="Room link" autocomplete="off" inputmode="url"></div><p class="note" style="margin:12px 4px 16px">Ask a friend for their link, or scan their code.</p><button class="btn" disabled><span class="lab"></span></button>');
    const input = $('input', el), btn = $('.btn', el); C.setLabel(btn, 'Join');
    input.addEventListener('input', () => (btn.disabled = !input.value.trim()));
    const go = () => { if (input.value.trim()) C.tray.close({ done: () => C.app.openRoom('evening') }); };
    btn.addEventListener('click', go); input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); if (e.key === 'Escape') C.tray.close(); });
    return { title: 'Join with a link', el };
  };
  C.steps.leave = () => {
    const el = wrap('<p class="note" style="font-size:16px;line-height:22px;margin:-4px 0 20px;color:var(--text2)">You started this room. Closing it disconnects everyone.</p><button class="btn" style="background:var(--red);color:#fff"><span class="lab"></span></button><button class="btn mt8" style="background:var(--tile);color:var(--text)"><span class="lab"></span></button>');
    const [a, b] = $$('.btn', el); C.setLabel(a, 'Close room'); C.setLabel(b, 'Stay');
    a.addEventListener('click', () => C.tray.close({ done: () => C.app.goHome() })); b.addEventListener('click', () => C.tray.close());
    return { title: 'Close this room?', el };
  };
  C.steps.chat = () => ({ title: 'Chat', el: (() => { const c = C.buildChat(); $('.msgs', c).style.cssText += ';max-height:min(44vh,380px);padding-left:0;padding-right:0'; c.style.height = 'auto'; $('.chat-form', c).style.padding = '8px 0 0'; return c; })(), onShow: () => { C.chatUnread(0); C.scrollChat(); } });

  /* Channels */
  C.CHANNELS = [['Lobby', 4], ['Team 1', 2], ['Team 2', 0], ['AFK', 0]];
  C.steps.channels = () => {
    const el = wrap(); const box = html('<div class="stack" role="radiogroup"></div>');
    C.CHANNELS.forEach(([n, c]) => {
      const r = html(`<button class="row" role="radio" aria-checked="${n === C.S.channel}">${ic('hash')}<span>${n}</span>${c ? `<span class="v num">${c}</span>` : ''}<span class="tick">${ic('check', 20, 2)}</span></button>`);
      r.addEventListener('click', () => { $$('.row', box).forEach((x) => x.setAttribute('aria-checked', x === r)); C.app.setChannel(n); setTimeout(() => C.tray.close(), C.still ? 0 : 160); });
      box.appendChild(r);
    });
    const nw = html(`<button class="row">${ic('plus')}<span>New channel</span></button>`);
    nw.addEventListener('click', () => { const n = 'Team ' + (C.CHANNELS.length - 1); C.CHANNELS.push([n, 0]); C.app.setChannel(n); C.tray.close(); });
    box.appendChild(nw); el.appendChild(box);
    return { title: 'Channels', el };
  };

  /* Settings and its steps */
  const NOISE = { off: 'Off', standard: 'Standard', strong: 'Strong' }, TALK = { open: 'Open mic', ptt: 'Push to talk', voice: 'Voice activity' };
  const MICS = ['MacBook Pro Microphone', 'AirPods Pro', 'Blue Yeti'], OUTS = ['MacBook Pro Speakers', 'AirPods Pro', 'Sony WH-1000XM5'];
  C.steps.settings = () => {
    const S = C.S, el = wrap(); const st = html('<div class="stack"></div>');
    [['mic', 'Microphone', MICS[S.micDev].split(' ').slice(0, 2).join(' '), 'settings.mic'], ['wave', 'Noise', NOISE[S.noise], 'settings.noise'], ['users', 'Talk with', TALK[S.talk], 'settings.talk'],
      ['headphones', 'Headphones', OUTS[S.outDev].split(' ')[0], 'settings.out'], ['bell', 'Notices', '', 'settings.notices'], ['monitor', 'Overlay', S.ov.talking ? 'On' : 'Off', 'settings.overlay'],
      ['keyboard', 'Shortcuts', '', 'settings.keys'], [S.theme === 'light' ? 'sun' : 'moonl', 'Appearance', S.theme[0].toUpperCase() + S.theme.slice(1), 'settings.look']].forEach(([i, l, v, s]) => st.appendChild(row(i, l, v || null, () => C.tray.go(s))));
    st.style.gap = '6px';
    el.appendChild(st); return { title: 'Settings', el };
  };
  C.steps['settings.mic'] = () => {
    const el = wrap(`<div class="meter" aria-label="Input level">${ic('mic')}<div class="bar"><i></i></div><span class="db num">-24 dB</span></div><div class="lbl mt">Device</div>`);
    el.appendChild(choice(MICS.map((m, i) => [i, m]), C.S.micDev, (i) => (C.S.micDev = i)));
    return { title: 'Microphone', el, onShow: () => (C.liveMeter = { bar: $('.bar i', el), db: $('.db', el) }), onHide: () => (C.liveMeter = null) };
  };
  C.steps['settings.noise'] = () => ({ title: 'Noise', el: choice([['off', 'Off', 'Everything your mic hears is sent.'], ['standard', 'Standard', 'Softens fans and keys, keeps your voice natural.'], ['strong', 'Strong', 'Keeps only your voice. Whispers can be cut.']], C.S.noise, (i) => (C.S.noise = i)) });
  C.steps['settings.talk'] = () => ({ title: 'Talk with', el: choice([['open', 'Open mic', 'Everyone hears you whenever you speak.'], ['voice', 'Voice activity', 'Opens only above a level you set.'], ['ptt', 'Push to talk', 'Hold V to speak.']], C.S.talk, (i) => (C.S.talk = i)) });
  C.steps['settings.out'] = () => {
    const el = wrap(); el.appendChild(C.slider({ label: 'Output volume', value: 80, onChange() {} }));
    el.appendChild(html('<div class="lbl mt24">Device</div>')); el.appendChild(choice(OUTS.map((m, i) => [i, m]), C.S.outDev, (i) => (C.S.outDev = i)));
    return { title: 'Headphones', el };
  };
  C.steps['settings.notices'] = () => {
    const el = html('<div class="stack"></div>'); const n = C.S.notices;
    el.append(toggleRow('Someone joined', n.joined, (v) => (n.joined = v)), toggleRow('Someone left', n.left, (v) => (n.left = v)), toggleRow('New message', n.message, (v) => (n.message = v)));
    return { title: 'Notices', el };
  };
  C.steps['settings.overlay'] = () => {
    const el = html('<div class="stack"></div>'); const o = C.S.ov;
    el.append(toggleRow('Show who is talking', o.talking, (v) => (o.talking = v)), toggleRow('Show notices', o.notices, (v) => (o.notices = v)));
    el.appendChild(row('monitor', 'Preview on a game', null, () => C.tray.close({ done: () => C.app.go('overlay') })));
    return { title: 'Overlay', el };
  };
  C.steps['settings.keys'] = () => {
    const el = html('<div class="stack"></div>');
    [['Mute', ['M']], ['Deafen', ['D']], ['Chat', ['C']], ['Play a sound', ['1', '8']], ['Close', ['Esc']]].forEach(([l, k]) => el.appendChild(html(`<div class="row" style="cursor:default"><span>${l}</span>${k.map((x) => `<span class="key">${x}</span>`).join('<span class="v" style="margin:0 4px;font-size:12px">to</span>').replace(/<span class="v"[^>]*>to<\/span>/, k.length > 1 ? '<span class="v" style="margin:0 4px 0 6px">to</span>' : '')}</div>`)));
    $$('.row', el).forEach((r) => (r.style.pointerEvents = 'none'));
    return { title: 'Shortcuts', el };
  };
  C.steps['settings.look'] = () => {
    const el = html('<div class="theme3" role="radiogroup"></div>');
    [['light', 'Light', '#fff', '#E3E3E7'], ['dark', 'Dark', '#000', '#2E2E2E'], ['system', 'System', 'linear-gradient(90deg,#fff 50%,#000 50%)', '#bbb']].forEach(([id, l, bg, bar]) => {
      const b = html(`<button class="th" role="radio" aria-checked="${C.S.theme === id}"><span class="sw" style="background:${bg};box-shadow:inset 0 0 0 1px rgba(128,128,128,.35)"><i style="top:12px;background:${bar}"></i><i style="top:24px;width:40%;right:auto;background:${bar}"></i></span>${l}</button>`);
      b.addEventListener('click', () => { $$('.th', el).forEach((x) => x.setAttribute('aria-checked', x === b)); C.app.setTheme(id); });
      el.appendChild(b);
    });
    return { title: 'Appearance', el };
  };
})();
