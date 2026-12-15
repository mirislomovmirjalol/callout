/* Callout prototype: core helpers (spring, icons, glyphs, data, label morph, number roll, slider) */
(function () {
  const C = (window.C = {});
  const qs = new URLSearchParams(location.search);
  C.still = qs.get('still') === '1';
  C.RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  C.ts = 1; // time scale, for debugging only
  C.$ = (s, r = document) => r.querySelector(s);
  C.$$ = (s, r = document) => [...r.querySelectorAll(s)];
  C.html = (s) => {
    const t = document.createElement('template');
    t.innerHTML = s.trim();
    return t.content.firstElementChild;
  };
  C.ps = () => (innerWidth <= 640 ? 84 : innerWidth >= 900 ? 112 : 96);
  C.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  C.lerp = (a, b, t) => a + (b - a) * t;
  C.OUT = 'cubic-bezier(.23,1,.32,1)';

  /* ---------- spring on rAF, retargets with current position and velocity ---------- */
  class Spring {
    constructor(v = 0, o = {}) {
      this.x = v; this.v = 0; this.t = v;
      this.k = o.k ?? 380; this.c = o.c ?? 39; this.m = o.m ?? 1; this.eps = o.eps ?? 0.02;
      this.on = null; this.raf = 0; this.res = [];
      this.step = this.step.bind(this);
    }
    set(v) { this.x = v; this.t = v; this.v = 0; this.stop(); this.on && this.on(v); }
    stop() { cancelAnimationFrame(this.raf); this.raf = 0; const r = this.res; this.res = []; r.forEach((f) => f()); }
    to(t, o) {
      if (o) Object.assign(this, o);
      this.t = t;
      if (C.RM || C.still) { this.x = t; this.v = 0; this.on && this.on(t); this.stop(); return Promise.resolve(); }
      return new Promise((res) => {
        this.res.push(res);
        if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.step); }
      });
    }
    step(now) {
      let dt = Math.min((now - this.last) / 1000, 1 / 30) * C.ts; this.last = now;
      const h = 1 / 480; let n = Math.max(1, Math.round(dt / h)); const hh = dt / n;
      for (let i = 0; i < n; i++) {
        const a = (-this.k * (this.x - this.t) - this.c * this.v) / this.m;
        this.v += a * hh; this.x += this.v * hh;
      }
      if (Math.abs(this.x - this.t) < this.eps && Math.abs(this.v) < this.eps * 4) {
        this.x = this.t; this.v = 0; this.raf = 0; this.on && this.on(this.x);
        const r = this.res; this.res = []; r.forEach((f) => f()); return;
      }
      this.on && this.on(this.x);
      this.raf = requestAnimationFrame(this.step);
    }
  }
  C.Spring = Spring;
  C.RESIZE = { k: 380, c: 39, m: 1 };
  C.OPEN = { k: 1300, c: 72, m: 1 };

  /* ---------- icons: 1.75 stroke outline for rows and dock ---------- */
  const P = {
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
    micoff: '<path d="M15 9.3V6a3 3 0 0 0-5.6-1.5M9 9v2a3 3 0 0 0 4.5 2.6"/><path d="M5.5 11.5a6.5 6.5 0 0 0 10.2 5.3M18.5 11.5a6.4 6.4 0 0 1-.3 1.9M12 18v3M4 4l16 16"/>',
    headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4" height="6" rx="1.8"/><rect x="16.5" y="14" width="4" height="6" rx="1.8"/>',
    headphonesoff: '<path d="M4 15v-3a8 8 0 0 1 13.2-6M20 12v3"/><rect x="3.5" y="14" width="4" height="6" rx="1.8"/><rect x="16.5" y="14" width="4" height="6" rx="1.8"/><path d="M4 4l16 16"/>',
    sound: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/>',
    chat: '<path d="M6 4.5h12A2.5 2.5 0 0 1 20.5 7v8a2.5 2.5 0 0 1-2.5 2.5h-6L7.5 21v-3.5H6A2.5 2.5 0 0 1 3.5 15V7A2.5 2.5 0 0 1 6 4.5z"/>',
    leave: '<path d="M9.5 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20h3M15.5 8l4 4-4 4M19.5 12H9.5"/>',
    sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    chevd: '<path d="M7 10l5 5 5-5"/>',
    chevr: '<path d="M9.5 6l6 6-6 6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="3"/><path d="M15.5 8.5V7A2.5 2.5 0 0 0 13 4.5H7A2.5 2.5 0 0 0 4.5 7v6A2.5 2.5 0 0 0 7 15.5h1.5"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5a2.2 2.2 0 0 0 4 0"/>',
    keyboard: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 10h.01M11 10h.01M15 10h.01M7.5 14h9"/>',
    monitor: '<rect x="3" y="4.5" width="18" height="12" rx="3"/><path d="M9 20h6M12 16.5V20"/>',
    sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6L18 18M18 6l-1.4 1.4M7.4 16.6L6 18"/>',
    moonl: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
    send: '<path d="M12 19V5.5M6 11.5l6-6 6 6"/>',
    users: '<circle cx="9.5" cy="8.5" r="3.5"/><path d="M3.5 19.5a6 6 0 0 1 12 0M16 5.3a3.5 3.5 0 0 1 0 6.4M17.5 14a6 6 0 0 1 3 5.5"/>',
    wave: '<path d="M3 12h2.5l2-6 3 12 3-9 2 3H21"/>',
    volume: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    hash: '<path d="M9 4L7 20M17 4l-2 18M4 9h16M3.5 15h16"/>',
    user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
    x: '<path d="M7 7l10 10M17 7L7 17"/>',
    // soundboard
    s_nice: '<path d="M5 12.5l4.5 4.5L19 7"/>',
    s_horn: '<path d="M4 10v4h3l7 4V6L7 10H4zM17.5 9a4 4 0 0 1 0 6"/>',
    s_drum: '<path d="M4 9c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 9v6c0 1.7 3.6 3 8 3s8-1.3 8-3V9"/>',
    s_ace: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
    s_sad: '<path d="M12 5v13M6.5 13l5.5 5.5 5.5-5.5"/>',
    s_clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
    s_cheer: '<circle cx="12" cy="12" r="8"/><path d="M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
    s_nope: '<path d="M7 7l10 10M17 7L7 17"/>',
  };
  C.ic = (n, size = 20, sw = 1.75) =>
    `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]}</svg>`;

  /* ---------- filled, rounded glyph family for circles and cards ---------- */
  const G = {
    bolt: '<path d="M13.6 3.2L5.8 13.4h5.2l-.7 7.4 7.9-10.2h-5.2z"/>',
    moon: '<path d="M19.6 14.2A8.2 8.2 0 0 1 9.8 4.4a8.2 8.2 0 1 0 9.8 9.8z"/>',
    flame: '<path d="M12.6 3C13 6 18 8.4 18 13.4a6 6 0 0 1-12 0c0-2.1 1-3.8 2.3-5 .1 1.6.8 2.6 1.8 3C9.6 8.2 10.4 5 12.6 3z"/><path d="M12 19.4a2.5 2.5 0 0 1-2.5-2.5c0-1.4 1-2.3 2.5-3.7 1.5 1.4 2.5 2.3 2.5 3.7a2.5 2.5 0 0 1-2.5 2.5z" fill="var(--obj,#000)" stroke="none"/>',
    leaf: '<path d="M5.2 18.8C5 10.6 10 5.2 19 5c.1 9-5 13.9-13.8 13.8z"/><path d="M5 19.2c1.8-4.2 4.5-7 8-8.6" fill="none" stroke="var(--obj,#000)" stroke-opacity=".45" stroke-width="1.5"/>',
    star: '<path d="M12 3.6l2.5 5.4 5.9.7-4.4 4 1.2 5.8L12 16.6l-5.2 2.9L8 13.7l-4.4-4 5.9-.7z"/>',
    crown: '<path d="M4.4 8.6l4.3 3.6L12 5.8l3.3 6.4 4.3-3.6-1.3 9.4H5.7z"/>',
    ghost: '<path d="M5.6 20.2v-8.7a6.4 6.4 0 0 1 12.8 0v8.7l-2.1-1.7-2.1 1.7-2.2-1.7-2.2 1.7-2.1-1.7z"/><circle cx="9.6" cy="11" r="1.2" fill="var(--obj,#000)" stroke="none"/><circle cx="14.4" cy="11" r="1.2" fill="var(--obj,#000)" stroke="none"/>',
    wave: '<path d="M4.5 10v4M8.5 6.5v11M12.5 3.5v17M16.5 7.5v9M20 10.5v3" fill="none" stroke-width="2.8"/>',
  };
  C.GLYPHS = Object.keys(G);
  C.gl = (n, size = 24) =>
    `<svg class="gl" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${G[n]}</svg>`;

  C.COL = { blue: '#1E9BFF', green: '#14B86A', orange: '#FF8A1F', red: '#FF3B47', violet: '#8B4DFF', teal: '#10B5C4', pink: '#F03FA8', gold: '#E9A90C', graphite: '#2B2B2E' };
  C.COLNAMES = ['blue', 'green', 'orange', 'red', 'violet', 'teal', 'pink', 'gold', 'graphite'];

  /* ---------- data ---------- */
  const P0 = [
    { id: 'g', name: 'Gʻayrat', col: 'orange', gl: 'bolt', ms: 38 },
    { id: 'd', name: 'Дмитрий', col: 'blue', gl: 'moon', ms: 41, weak: true },
    { id: 'o', name: 'Oʻtkir', col: 'teal', gl: 'leaf', ms: 52, muted: true },
    { id: 's', name: 'Sanjar', col: 'gold', gl: 'crown', ms: 47 },
    { id: 'm', name: 'Malika', col: 'pink', gl: 'star', ms: 44 },
    { id: 'me', name: 'You', col: 'green', gl: 'wave', ms: 12, me: true },
  ];
  C.people = P0.map((p) => ({ ...p, level: 0, speaking: false }));
  C.person = (id) => C.people.find((p) => p.id === id);
  C.ME = 'Jasur';
  C.rooms = [
    { id: 'evening', name: 'Evening squad', col: 'violet', gl: 'moon', members: ['g', 'd', 'o'], slug: 'evening-squad', host: false },
    { id: 'duo', name: 'Duo', col: 'graphite', gl: 'wave', members: [], slug: 'duo', host: true },
    { id: 'friday', name: 'Friday five', col: 'orange', gl: 'flame', members: [], slug: 'friday-five', host: true },
  ];

  /* ---------- people circle ---------- */
  C.circle = (p, size, extra = '') => {
    const gs = Math.round(size * 0.5);
    return `<span class="pc ${extra}" style="--c:${C.COL[p.col]};--obj:${C.COL[p.col]};width:${size}px;height:${size}px" data-p="${p.id}"><span class="ring"></span><span class="disc">${C.gl(p.gl, gs)}</span></span>`;
  };

  /* ---------- button label morph: shared letters stay and slide, the rest fade ---------- */
  const spans = (t) => [...t].map((ch) => `<span class="ch">${ch === ' ' ? '&nbsp;' : ch.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`).join('');
  C.setLabel = (btn, text) => { const l = btn.querySelector('.lab'); l.innerHTML = spans(text); l.dataset.t = text; btn.setAttribute('aria-label', text); };
  C.morph = (btn, text) => {
    const lab = btn.querySelector('.lab'); const old = lab.dataset.t ?? lab.textContent;
    if (old === text) return;
    if (C.RM || C.still || !lab.children.length) { C.setLabel(btn, text); return; }
    const br = btn.getBoundingClientRect();
    const oldSp = [...lab.children]; const oldR = oldSp.map((s) => s.getBoundingClientRect());
    let p = 0; while (p < old.length && p < text.length && old[p] === text[p]) p++;
    let s = 0; while (s < old.length - p && s < text.length - p && old[old.length - 1 - s] === text[text.length - 1 - s]) s++;
    C.setLabel(btn, text);
    const nw = [...lab.children]; const nr = nw.map((x) => x.getBoundingClientRect());
    const oldKeep = new Set();
    const slide = (oi, ni) => {
      oldKeep.add(oi);
      const dx = oldR[oi].left - nr[ni].left;
      if (Math.abs(dx) > 0.5) nw[ni].animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 280, easing: C.OUT });
    };
    for (let i = 0; i < p; i++) slide(i, i);
    for (let j = 0; j < s; j++) slide(old.length - 1 - j, text.length - 1 - j);
    nw.forEach((el, i) => { if (!(i < p || i >= text.length - s)) el.animate([{ opacity: 0 }, { opacity: 0, offset: .3 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' }); });
    oldSp.forEach((o, i) => {
      if (oldKeep.has(i)) return;
      const g = o.cloneNode(true); g.style.cssText = `position:absolute;left:${oldR[i].left - br.left}px;top:${oldR[i].top - br.top}px;pointer-events:none`;
      btn.appendChild(g);
      g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' }).onfinish = () => g.remove();
    });
  };

  /* ---------- rolling numbers ---------- */
  C.rollHTML = (n) => `<span class="roll" data-n="${n}">${[...String(n)].map((d) => `<span class="dg"><span class="strip" style="transform:translateY(${-d * 10}%)">${'0123456789'.split('').map((x) => `<i>${x}</i>`).join('')}</span></span>`).join('')}</span>`;
  C.roll = (el, n) => {
    const s = String(n);
    if (el.dataset.n === s) return;
    const cols = [...el.children];
    if (cols.length !== s.length) { el.outerHTML = C.rollHTML(n); return; }
    [...s].forEach((d, i) => { cols[i].firstChild.style.transform = `translateY(${-d * 10}%)`; });
    el.dataset.n = s;
  };

  /* ---------- 44px pill slider with two-layer label ---------- */
  C.slider = ({ label, value = 100, onChange, id }) => {
    const el = C.html(`<div class="slider" role="slider" tabindex="0" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}" data-nodrag>
      <div class="s-base"><span>${label}</span><span class="pct">${C.rollHTML(value)}<b>%</b></span></div>
      <div class="s-fill"><div class="s-in"><span>${label}</span><span class="pct">${C.rollHTML(value)}<b>%</b></span></div></div></div>`);
    const fill = C.$('.s-fill', el);
    let v = value;
    const set = (nv, emit = true) => {
      v = C.clamp(Math.round(nv), 0, 100);
      fill.style.width = v + '%'; el.setAttribute('aria-valuenow', v);
      C.$$('.roll', el).forEach((r) => C.roll(r, v));
      emit && onChange && onChange(v);
    };
    set(value, false);
    const at = (e) => { const r = el.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * 100; };
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); el.classList.add('drag'); set(at(e)); });
    el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) set(at(e)); });
    const up = (e) => { el.classList.remove('drag'); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 10, PageDown: -10 }[e.key];
      if (d) { e.preventDefault(); set(v + d); } else if (e.key === 'Home') set(0); else if (e.key === 'End') set(100);
    });
    return el;
  };

  /* ---------- notices: small pills dropping from the top ---------- */
  C.notice = (person, text) => {
    const host = C.$('#notices');
    const n = C.html(`<div class="notice" role="status">${person ? C.circle(person, 20) : ''}<span>${text}</span></div>`);
    host.appendChild(n);
    if (C.still) return n;
    const inn = n.animate([{ transform: 'translateY(-140%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: C.OUT });
    setTimeout(() => {
      n.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-140%)', opacity: 0 }], { duration: 220, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }).onfinish = () => n.remove();
    }, 3000);
    return n;
  };
})();
