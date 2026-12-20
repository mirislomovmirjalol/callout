/* Callout room v2 prototype: the room. Header card, people (fitted like lib/people-fit.ts), the dock, the mic check,
   quick words over a person, pick a player, simulated voices and the voice line. Exposes window.R. */
(function () {
  const { $, $$, el, esc, icon, glyph, person, clamp, Spring, RESIZE } = C;
  const R = (window.R = {});

  /* ---------- who is here ---------- */
  R.people = () => [...D.peers.slice(0, Math.max(0, S.n - 1)), D.you];

  /* ---------- people fit: lib/people-fit.ts, unchanged ---------- */
  const MIN = 56, LABEL = 52, MIN_CELL = 72;
  const MAX = { compact: 132, side: 150, regular: 168, wide: 168 };
  const gapFor = (s) => Math.min(48, Math.max(16, Math.round(s / 3)));
  const balanced = (n, rows) => Array.from({ length: rows }, (_, i) => Math.floor(n / rows) + (i < n % rows ? 1 : 0));
  function build(size, rows, scroll) {
    const gap = gapFor(size), cell = Math.max(size, MIN_CELL), widest = Math.max(...rows);
    const width = widest * cell + (widest - 1) * gap;
    const height = rows.length * (size + LABEL) + (rows.length - 1) * gap;
    const items = [];
    rows.forEach((count, r) => {
      const x0 = (width - (count * cell + (count - 1) * gap)) / 2;
      for (let i = 0; i < count; i++) items.push({ x: x0 + i * (cell + gap), y: r * (size + LABEL + gap) });
    });
    return { size, cell, gap, rows, width, height, items, scroll };
  }
  R.fit = function (n, w, h, max) {
    for (let size = max; size >= MIN; size--) {
      const gap = gapFor(size), cell = Math.max(size, MIN_CELL);
      for (let rows = 1; rows <= n; rows++) {
        const widest = Math.ceil(n / rows);
        if (widest * cell + (widest - 1) * gap <= w && rows * (size + LABEL) + (rows - 1) * gap <= h) return build(size, balanced(n, rows), false);
      }
    }
    const gap = gapFor(MIN), cell = Math.max(MIN, MIN_CELL);
    const cols = Math.max(1, Math.min(n, Math.floor((w + gap) / (cell + gap))));
    return build(MIN, balanced(n, Math.ceil(n / cols)), true);
  };

  /* ---------- render ---------- */
  const ALONE_H = 132;
  R.render = function () {
    const root = $('#room');
    const n = S.n;
    root.dataset.panel = S.panel ? 'open' : 'closed';
    root.innerHTML = `
      <div class="room-main">
        ${header()}
        <section class="stage" aria-label="People">
          <div class="people-area"><div class="people" role="group" aria-label="People in this room"></div><div class="fx"></div>${n === 1 ? alone() : ''}</div>
          ${checkCard()}
        </section>
        ${dock()}
      </div>
      <aside class="panel" aria-label="Chat and sounds"></aside>`;
    R.layout(true);
    R.wire();
    if (S.panel && W.wide()) Panel.render();
  };

  function header() {
    const here = S.n === 1 ? 'Just you' : `${S.n} here`;
    const m = S.peek;
    return `<header class="hdr" ${m ? 'data-msg' : ''} style="--room:${D.room.color}">
      <svg class="vline" viewBox="0 0 400 44" preserveAspectRatio="none" aria-hidden="true"><path class="live" d=""/><path class="echo" d=""/></svg>
      <button class="peek" data-act="chat" aria-label="New message. Open chat">${m ? peekHTML(m) : ''}</button>
      <div class="hdr-top">
        <span class="hdr-gl">${glyph(D.room.glyph, 28)}</span>
        <div class="hdr-id">
          <h1 class="hdr-name">${esc(D.room.name)}</h1>
          <div class="hdr-sub">
            <button class="here" data-act="channels" aria-label="${here}, channels">${here}</button>
          </div>
        </div>
        <div class="hdr-acts">
          <button class="glass" data-act="invite">${icon('plus', 16, 2.2)}Invite</button>
          <button class="glass round" data-act="settings" aria-label="Settings">${icon('sliders', 18, 2)}</button>
        </div>
      </div>
    </header>`;
  }

  /** The "just you" invite under your circle comes and goes as people arrive and leave. */
  R.setAlone = function (on) {
    const area = $('.people-area');
    const cur = $('.alone', area);
    if (on && !cur) {
      const n = el(alone());
      area.append(n);
      if (!C.RM() && !C.still()) n.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 120, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' });
    }
    if (!on && cur) {
      if (C.RM() || C.still()) return cur.remove();
      cur.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).onfinish = () => cur.remove();
    }
  };
  const peekHTML = (m) => `${person(D.byId(m.from), 22)}<b>${esc(D.byId(m.from).name)}</b><span>${esc(m.text)}</span>`;
  function alone() {
    return `<div class="alone" aria-live="polite">
      <p>Just you for now. Tell your friends the word:</p>
      <button class="wordchip" data-act="copyword" aria-label="Copy the link for ${D.room.word}">${D.room.word}<span class="cp">${icon('copy', 18)}</span></button>
      <button class="qbtn" data-act="invite">${icon('qr', 18)}Show QR code</button>
    </div>`;
  }

  function checkCard() {
    if (!S.check) return `<div class="check" hidden></div>`;
    const done = S.check === 'done';
    const C2 = 2 * Math.PI * 28;
    return `<div class="check" ${done ? 'data-done' : ''} role="status" aria-live="polite">
      <div class="ring"><svg viewBox="0 0 60 60"><circle class="trk" cx="30" cy="30" r="28"/><circle class="prg" cx="30" cy="30" r="28" stroke-dasharray="${C2}" stroke-dashoffset="${C2 * (1 - (S.still ? 0.42 : 0))}"/></svg>${person(D.you, document.documentElement.dataset.short !== undefined ? 30 : 36)}</div>
      <div class="say"><p class="k">Mic check. Talk like in a match:</p><p class="q">“Rush B, flash long”</p></div>
      <button class="tbtn dim" data-act="skipcheck">Skip</button>
      <div class="res"><span class="sq" style="--c:var(--good)">${icon('check', 18, 2.2)}</span><p class="t">Tuned for a loud room<small>Max filter, Only my voice on</small></p><button class="tbtn" data-act="undocheck">Undo</button></div>
    </div>`;
  }

  function dock() {
    const wide = W.wide();
    const tab = S.panel;
    const off = S.muted || S.deaf;
    const mic = S.ptt
      ? `<button class="db mic ptt" data-act="hold" ${S.held ? 'data-held data-live' : ''} aria-label="Hold to talk (V)"><span class="rng"></span>${S.held ? 'Talking' : `${icon('hand', 20)}<span>Hold</span><kbd>V</kbd>`}<span class="tip">Hold to talk<kbd>V</kbd></span></button>`
      : `<button class="db mic ${off ? 'off' : ''}" data-act="mute" aria-pressed="${S.muted}" aria-label="${S.muted ? 'Unmute' : 'Mute'}" ${S.youTalk && !off ? 'data-live' : ''}><span class="rng"></span>${icon(off ? 'micoff' : 'mic', 26, 2)}<span class="tip">${S.muted ? 'Unmute' : 'Mute'}<kbd>M</kbd></span></button>`;
    return `<nav class="dock" role="toolbar" aria-label="Call">
      <button class="db ${S.deaf ? 'off' : ''}" data-act="deafen" aria-pressed="${S.deaf}" aria-label="${S.deaf ? 'Undeafen' : 'Deafen'}">${icon(S.deaf ? 'headphonesoff' : 'headphones', 22)}<span class="tip">${S.deaf ? 'Undeafen' : 'Deafen'}<kbd>D</kbd></span></button>
      <button class="db" data-act="chat" aria-label="Chat" ${wide ? `aria-pressed="${tab === 'chat'}"` : ''}>${icon('chat', 22)}${S.unread ? `<span class="count num">${S.unread}</span>` : ''}<span class="tip">Chat<kbd>C</kbd></span></button>
      ${mic}
      <button class="db" data-act="sounds" aria-label="Sounds" ${wide ? `aria-pressed="${tab === 'sounds'}"` : ''}>${icon('sound', 22)}<span class="tip">Sounds<kbd>S</kbd></span></button>
      <button class="db leave" data-act="leave" aria-label="Leave">${icon('leave', 22)}<span class="tip">Leave</span></button>
    </nav>`;
  }
  R.refreshDock = function () {
    const old = $('.dock');
    if (!old) return;
    const nu = el(dock());
    old.replaceWith(nu);
  };
  R.refreshHeader = function () {
    const b = $('.hdr .here');
    if (!b) return;
    const here = S.n === 1 ? 'Just you' : `${S.n} here`;
    b.textContent = here;
    b.setAttribute('aria-label', `${here}, channels`);
  };


  /* ---------- people placement; others glide when someone arrives or a card takes room ---------- */
  let lastRects = new Map();
  let resizing = 0;
  window.addEventListener('resize', () => (resizing = Date.now()));
  R.layout = function (first) {
    const area = $('.people-area');
    const box = $('.people');
    if (!area || !box) return;
    const list = R.people();
    const w = area.clientWidth, h = area.clientHeight - (S.n === 1 ? ALONE_H : 0);
    const f = R.fit(list.length, w, Math.max(0, h), MAX[W.layout()]);
    R.lastFit = f;
    const known = new Map($$('.person:not([data-leaving])', box).map((p) => [p.dataset.p, p]));
    box.style.width = f.width + 'px';
    box.style.height = f.height + 'px';
    box.toggleAttribute('data-small', f.size < 84);
    if (S.n === 1) box.style.translate = `-50% calc(-50% - ${ALONE_H / 2}px)`;
    else box.style.translate = '';
    const seen = new Set();
    list.forEach((p, i) => {
      seen.add(p.id);
      const you = p.id === 'you';
      const live = you ? S.youTalk && !S.muted && !S.deaf : R.talking(p.id);
      const badge = you ? (S.deaf ? 'deaf' : S.muted ? 'muted' : null) : p.id === S.mutedPeer ? 'muted' : null;
      const sub = you ? (S.deaf ? 'Deafened' : S.muted ? 'Muted' : '') : p.id === S.mutedPeer ? 'Muted' : '';
      let node = known.get(p.id);
      const html = `${person(p, f.size, { live, badge })}<span class="nm">${you ? 'You' : esc(p.name)}</span>${sub ? `<span class="sub">${sub}</span>` : ''}`;
      if (!node) {
        node = el(`<button class="person" data-p="${p.id}" aria-label="${you ? 'You' : esc(p.name)}${sub ? ', ' + sub : ''}"></button>`);
        node.innerHTML = html;
        box.append(node);
      } else if (node.dataset.size !== String(f.size) || node.dataset.sub !== sub || node.dataset.badge !== String(badge)) {
        node.innerHTML = html;
      }
      node.dataset.size = f.size;
      node.dataset.sub = sub;
      node.dataset.badge = String(badge);
      node.style.left = f.items[i].x + 'px';
      node.style.top = f.items[i].y + 'px';
      node.style.width = f.cell + 'px';
    });
    // Someone left: they fade where they sat while the others glide together.
    known.forEach((node, id) => {
      if (seen.has(id)) return;
      if (first || C.RM() || C.still()) return node.remove();
      node.setAttribute('data-leaving', '');
      node.style.pointerEvents = 'none';
      node.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.9)' }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'forwards' }).onfinish = () => node.remove();
    });
    // FLIP: glide from where they were, unless the window itself is changing size.
    const calm = Date.now() - resizing > 400;
    const now = new Map($$('.person:not([data-leaving])', box).map((p) => [p.dataset.p, p.getBoundingClientRect()]));
    if (!first && calm && !C.RM() && !C.still() && !C.kb()) {
      now.forEach((r, id) => {
        const a = lastRects.get(id);
        const node = $(`.person[data-p="${id}"]`, box);
        if (!a) {
          const sp = new Spring(1, { ...RESIZE, eps: 0.001 });
          sp.on = (v) => { node.style.opacity = String(1 - v); node.style.transform = v ? `translateY(${14 * v}px) scale(${1 - 0.08 * v})` : ''; };
          sp.on(1);
          sp.to(0);
          return;
        }
        const dx = a.left - r.left, dy = a.top - r.top, ds = a.width / r.width;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(ds - 1) < 0.01) return;
        const sp = new Spring(1, { ...RESIZE, eps: 0.001 });
        node.style.transformOrigin = '0 0';
        sp.on = (v) => (node.style.transform = v ? `translate(${dx * v}px,${dy * v}px) scale(${1 + (ds - 1) * v})` : '');
        sp.on(1);
        sp.to(0);
      });
    }
    lastRects = now;
    const al = $('.alone');
    if (al) {
      const top = area.clientHeight / 2 - ALONE_H / 2 + f.height / 2 + 4;
      al.style.top = top + 'px';
    }
    placeFx();
  };

  /* ---------- events ---------- */
  R.wire = function () {
    const root = $('#room');
    root.onclick = (e) => {
      const b = e.target.closest('[data-act], .person');
      if (!b) return;
      if (b.classList.contains('person')) {
        if (R.justHeld) return (R.justHeld = false);
        return App.openPerson(b.dataset.p, b.querySelector('.pc'));
      }
      App.act(b.dataset.act, b);
    };
    // Hold a teammate (touch) or right-click (mouse): quick words above their circle.
    let timer = 0;
    root.onpointerdown = (e) => {
      const p = e.target.closest('.person');
      const hold = e.target.closest('[data-act=hold]');
      if (hold) return holdTalk(true, hold, e);
      if (!p || p.dataset.p === 'you' || e.pointerType === 'mouse') return;
      timer = setTimeout(() => { R.justHeld = true; R.openWords(p.dataset.p); }, 420);
    };
    root.onpointerup = root.onpointercancel = (e) => {
      clearTimeout(timer);
      if (S.ptt && S.held) holdTalk(false);
    };
    root.oncontextmenu = (e) => {
      const p = e.target.closest('.person');
      if (!p || p.dataset.p === 'you') return;
      e.preventDefault();
      R.openWords(p.dataset.p);
    };
    const d = $('.dock');
    root.addEventListener('pointerover', (e) => {
      if (e.target.closest('.db')) setTimeout(() => $('.dock')?.setAttribute('data-warm', ''), 450);
    });
    root.addEventListener('pointerleave', () => $('.dock')?.removeAttribute('data-warm'));
    void d;
  };

  function holdTalk(down) {
    S.held = down;
    S.youTalk = down;
    R.refreshDock();
    R.layout();
  }

  /* ---------- quick words: a small row above the circle; the chosen word pops over the person for everyone ---------- */
  R.openWords = function (id) {
    R.closeWords();
    const node = $(`.person[data-p="${id}"] .pc`);
    const fx = $('.fx');
    if (!node || !fx) return;
    const a = fx.getBoundingClientRect(), r = node.getBoundingClientRect();
    const w = el(`<div class="words" role="menu" aria-label="Quick words for ${esc(D.byId(id).name)}">${D.words.map((x) => `<button role="menuitem" data-w="${x}">${x}</button>`).join('')}</div>`);
    fx.append(w);
    const half = w.offsetWidth / 2;
    const cx = clamp(r.left + r.width / 2 - a.left, half + 4 - (a.left - 8), a.width - half - 4 + 8);
    w.style.left = cx + 'px';
    w.style.top = r.top - a.top - 10 + 'px';
    if (!C.RM() && !C.still()) w.animate([{ opacity: 0, transform: 'scale(.94) translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.23,1,.32,1)' });
    w.onclick = (e) => {
      const b = e.target.closest('[data-w]');
      if (!b) return;
      R.closeWords();
      R.react(id, b.dataset.w, 'you');
      Chat.push({ kind: 'word', from: 'you', to: id, word: b.dataset.w });
    };
    setTimeout(() => document.addEventListener('pointerdown', R.closeWordsOutside, { once: true }), 0);
  };
  R.closeWordsOutside = (e) => { if (!e.target.closest('.words')) R.closeWords(); };
  R.closeWords = () => $$('.words').forEach((w) => w.remove());

  const SPRING_POP = 'linear(0, 0.05 2.4%, 0.179 4.9%, 0.335 7.3%, 0.512 9.8%, 0.669 12.2%, 0.805 14.6%, 0.921 17.1%, 1.002 19.5%, 1.06 22%, 1.09 24.4%, 1.103 26.8%, 1.103 29.3%, 1.093 31.7%, 1.078 34.1%, 1.026 41.5%, 1.013 43.9%, 1.003 46.3%, 0.996 48.8%, 0.992 51.2%, 0.989 56.1%, 1)';
  const reacts = [];
  R.react = function (to, word, from) {
    const fx = $('.fx');
    if (!fx) return;
    const n = el(`<div class="react" data-to="${to}">${person(D.byId(from), 26)}<span>${esc(word)}</span></div>`);
    fx.append(n);
    const item = { n, to, stack: reacts.filter((r) => r.to === to).length };
    reacts.push(item);
    placeFx();
    if (C.still()) return;
    const done = () => { n.remove(); reacts.splice(reacts.indexOf(item), 1); };
    if (C.RM()) {
      n.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 2200 }).onfinish = done;
      return;
    }
    n.animate([{ opacity: 0, transform: 'translateY(10px) scale(.7)' }, { opacity: 1, transform: 'none' }], { duration: 620, easing: SPRING_POP, fill: 'backwards' });
    setTimeout(() => {
      n.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-10px) scale(.96)' }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'forwards' }).onfinish = done;
    }, 1900);
  };

  /* ---------- pick a player: a ring hops between circles, slows down and lands ---------- */
  R.pick = async function (q = 'Who entries?') {
    const fx = $('.fx');
    const ids = R.people().map((p) => p.id);
    if (!fx || ids.length < 2) return;
    $$('.pickring, .pickchip', fx).forEach((x) => x.remove());
    const ring = el('<div class="pickring" aria-hidden="true"></div>');
    fx.append(ring);
    const final = S.still ? 'sardor' : ids[Math.floor(Math.random() * ids.length)];
    const hops = [];
    if (!C.still() && !C.RM()) {
      let at = Math.floor(Math.random() * ids.length);
      for (let i = 0; i < 9; i++) hops.push(ids[(at = (at + 1) % ids.length)]);
      while (hops[hops.length - 1] !== final) hops.push(ids[(at = (at + 1) % ids.length)]);
    }
    hops.push(final);
    ring.classList.add('show');
    for (let i = 0; i < hops.length; i++) {
      const pos = ringPos(hops[i]);
      if (!pos) continue;
      const last = i === hops.length - 1;
      const dur = C.still() ? 0 : 60 + Math.pow(i / hops.length, 2.2) * 260;
      ring.style.transition = i ? `left ${dur}ms cubic-bezier(.23,1,.32,1), top ${dur}ms cubic-bezier(.23,1,.32,1)` : 'none';
      Object.assign(ring.style, { left: pos.x + 'px', top: pos.y + 'px', width: pos.s + 'px', height: pos.s + 'px' });
      if (!C.still()) await C.sleep(dur + (last ? 40 : 0));
    }
    ring.dataset.on = final;
    const chip = el(`<div class="pickchip" data-on="${final}">${final === 'you' ? 'You go first' : 'Goes first'}</div>`);
    fx.append(chip);
    placeFx();
    if (!C.still() && !C.RM()) chip.animate([{ opacity: 0, transform: 'translateY(6px) scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: 520, easing: SPRING_POP });
    if (!C.still()) {
      Chat.push({ kind: 'pick', from: 'you', picked: final, q });
      setTimeout(() => { ring.classList.remove('show'); chip.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' }).onfinish = () => { chip.remove(); ring.remove(); }; }, 2600);
    }
  };
  function ringPos(id) {
    const fx = $('.fx'), pc = $(`.person[data-p="${id}"] .pc`);
    if (!fx || !pc) return null;
    const a = fx.getBoundingClientRect(), r = pc.getBoundingClientRect();
    const pad = 7;
    return { x: r.left - a.left - pad, y: r.top - a.top - pad, s: r.width + pad * 2 };
  }
  function placeFx() {
    const fx = $('.fx');
    if (!fx) return;
    const a = fx.getBoundingClientRect();
    $$('.react', fx).forEach((n) => {
      const pc = $(`.person[data-p="${n.dataset.to}"] .pc`);
      if (!pc) return;
      const r = pc.getBoundingClientRect();
      const stack = reacts.find((x) => x.n === n)?.stack || 0;
      n.style.left = r.left - a.left + r.width / 2 + stack * 18 + 'px';
      n.style.top = r.top - a.top - 6 - stack * 6 + 'px';
    });
    $$('.pickring', fx).forEach((ring) => {
      const p = ring.dataset.on && ringPos(ring.dataset.on);
      if (p) Object.assign(ring.style, { transition: 'none', left: p.x + 'px', top: p.y + 'px', width: p.s + 'px', height: p.s + 'px' });
    });
    $$('.pickchip', fx).forEach((c) => {
      const p = ringPos(c.dataset.on);
      if (p) Object.assign(c.style, { left: p.x + p.s / 2 + 'px', top: p.y - 6 + 'px' });
    });
  }

  /* ---------- the join: the card arrives, people follow it in, the dock comes up last ---------- */
  R.join = function () {
    const root = $('#room');
    if (!root || C.still()) return;
    const hdr = $('.hdr'), dockEl = $('.dock'), people = $$('.person'), panel = $('.panel'), check = $('.check:not([hidden])');
    if (C.RM()) {
      [hdr, dockEl, panel, check, ...people].forEach((n) => n && n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240 }));
      return;
    }
    root.classList.add('joining');
    // The header comes from where the card sat on Home (lower and smaller), on the resize spring.
    const sp = new Spring(1, { ...RESIZE });
    const dy = Math.min(260, innerHeight * 0.32);
    sp.on = (v) => (hdr.style.transform = v ? `translateY(${dy * v}px) scale(${1 - 0.1 * v})` : '');
    sp.on(1);
    sp.to(0);
    // People rise in, non-uniform stagger: quick at first, then closer together.
    const delays = [90, 130, 160, 185, 205, 222];
    people.forEach((p, i) => p.animate([{ opacity: 0, transform: 'translateY(18px) scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: delays[i] ?? 230, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' }));
    dockEl && dockEl.animate([{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 200, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' });
    panel && panel.animate([{ opacity: 0, transform: 'translateX(16px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: 160, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' });
    check && check.animate([{ opacity: 0, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: 520, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' });
    setTimeout(() => root.classList.remove('joining'), 900);
  };

  /* ---------- the mic check: starts when you talk, ends by itself within 5 s ---------- */
  R.runCheck = function () {
    const card = $('.check');
    if (!card || S.still || S.check !== 'listen') return;
    const prg = $('.prg', card);
    const L = 2 * Math.PI * 28;
    const t0 = performance.now() + 700; // it waits for the first word
    const tick = (now) => {
      if (S.check !== 'listen' || !card.isConnected) return;
      const p = clamp((now - t0) / 5000, 0, 1);
      prg.style.strokeDashoffset = String(L * (1 - p));
      const lvl = p > 0 && Math.sin(now / 260) > -0.5 ? 0.45 + 0.55 * Math.abs(Math.sin(now / 95)) : 0;
      prg.style.strokeWidth = (3 + lvl * 2.6).toFixed(2);
      if (p < 1) return requestAnimationFrame(tick);
      R.finishCheck();
    };
    requestAnimationFrame(tick);
  };
  R.finishCheck = function () {
    const card = $('.check');
    S.check = 'done';
    if (!card) return;
    const h0 = card.offsetHeight;
    card.setAttribute('data-done', '');
    const h1 = card.offsetHeight;
    if (!C.RM()) {
      card.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 380, easing: 'linear(0, 0.058 3.7%, 0.194 7.4%, 0.345 11.1%, 0.493 14.8%, 0.631 18.5%, 0.739 22.2%, 0.828 25.9%, 0.891 29.6%, 0.936 33.3%, 0.968 37%, 0.988 40.7%, 1 44.4%, 1.006 48.1%, 1)' });
      $('.res', card) && [...card.querySelectorAll('.res > *')].forEach((x) => x.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 80, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' }));
    }
    requestAnimationFrame(() => R.layout());
    App.settings.place = 'loud';
    setTimeout(() => S.check === 'done' && R.hideCheck(), 9000);
  };
  R.hideCheck = function () {
    const card = $('.check');
    S.check = null;
    if (!card) return;
    const done = () => { card.hidden = true; R.layout(); };
    if (C.RM() || C.still()) return done();
    card.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(8px) scale(.98)' }], { duration: 180, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'forwards' }).onfinish = done;
  };

  /* ---------- simulated voices: real speech rhythm, turns, sometimes overlapping ---------- */
  const voice = {};
  R.talking = (id) => (S.still ? S.talk === id : !!voice[id]?.on) && !S.deaf && id !== S.mutedPeer;
  let raf = 0, lastT = 0;
  const samples = Array.from({ length: 56 }, () => ({ l: 0, w: 0 }));
  let walk = 0;
  R.startVoices = function () {
    cancelAnimationFrame(raf);
    D.peers.forEach((p, i) => (voice[p.id] = { on: false, until: performance.now() + 600 + i * 900, level: 0 }));
    if (S.still) return drawLine(true);
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const present = R.people().filter((p) => p.id !== 'you');
      for (const p of present) {
        const v = voice[p.id];
        if (now > v.until) {
          v.on = !v.on && Math.random() < (S.talk === p.id ? 0.9 : 0.55);
          v.until = now + (v.on ? 600 + Math.random() * 2000 : 900 + Math.random() * 4200);
        }
        v.level = v.on ? 0.35 + 0.45 * Math.abs(Math.sin(now / 90 + p.color)) * (0.6 + 0.4 * Math.sin(now / 410 + p.color * 2)) : 0;
        const pc = $(`.person[data-p="${p.id}"] .pc`);
        if (pc) {
          const live = R.talking(p.id);
          pc.classList.toggle('on', live);
          if (live) pc.style.setProperty('--gap', (3 + v.level * 2).toFixed(2) + 'px');
        }
      }
      if (now - lastT > 1000 / 24) {
        lastT = now;
        const lvl = Math.max(0, ...present.map((p) => (R.talking(p.id) ? voice[p.id].level : 0)), S.youTalk && !S.muted ? 0.5 : 0);
        walk = clamp(walk * 0.7 + (Math.random() * 2 - 1) * 0.9, -1, 1);
        samples.shift();
        samples.push({ l: lvl, w: walk });
        drawLine();
      }
    };
    raf = requestAnimationFrame(loop);
  };
  function pathFor(list, W, H) {
    const mid = H * 0.62, amp = H * 0.55;
    const pts = list.map((s, i) => [(i / (list.length - 1)) * W, mid - s.w * s.l * amp]);
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  }
  function drawLine(still) {
    const path = $('.vline .live');
    if (!path) return;
    if (still) {
      // A fixed, natural-looking line for still frames: quiet, a phrase, quiet, a louder phrase.
      const env = (i) => (i > 14 && i < 26 ? 0.45 : i > 33 && i < 50 ? 0.85 : 0.04);
      C.rand(); // keep the seeded stream moving
      let w = 0;
      for (let i = 0; i < samples.length; i++) {
        w = clamp(w * 0.6 + Math.sin(i * 1.7) * 0.8, -1, 1);
        samples[i] = { l: S.talk ? env(i) : 0.03, w };
      }
    }
    path.setAttribute('d', pathFor(samples, 400, 44));
  }
  R.replayLine = function () {
    const hdr = $('.hdr'), echo = $('.vline .echo');
    if (!hdr || !echo) return;
    echo.setAttribute('d', pathFor(samples.map((s, i) => ({ l: Math.max(s.l, i > 8 ? 0.55 : 0), w: Math.sin(i * 1.3) })), 400, 44));
    hdr.setAttribute('data-replay', '');
    if (!C.RM()) echo.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 3000, easing: 'linear', fill: 'forwards' });
    setTimeout(() => hdr.removeAttribute('data-replay'), 3300);
  };

  /* ---------- a message in the header's line while the chat is closed (no overlap with anyone) ---------- */
  let peekT = 0;
  R.peek = function (m) {
    S.peek = m;
    const hdr = $('.hdr');
    if (!hdr) return;
    $('.peek', hdr).innerHTML = peekHTML(m);
    hdr.setAttribute('data-msg', '');
    clearTimeout(peekT);
    if (!S.still) peekT = setTimeout(() => { hdr.removeAttribute('data-msg'); S.peek = null; }, 4200);
  };
})();
