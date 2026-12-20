/* Callout room v2 prototype: state from the address (app.html#s=room&n=5...), the layout attributes (same rules as
   web/src/lib/layout.ts), routing, actions and keys. Exposes S, W and App.
   Address keys: s (room chat sounds invite check checkstep positions settings search group tools person channels home),
   n (1 to 5 people), talk (who is talking in still frames; empty for nobody), muted deaf ptt held youtalk (1),
   check (listen|done: the card in the room), peek (1: a message in the header), unread, react (to:word:from),
   words (id: quick words open), pick (1), panel (chat|sounds|none on wide screens), seats (found), g hl q (settings),
   p (person), theme (light), input (touch|mouse), inset (iphone), still (1: no motion, for screenshots), rm (1), join (1). */
(function () {
  const { $, $$, glyph, person, icon, clamp } = C;
  const root = document.documentElement;
  const S = (window.S = {});
  const W = (window.W = {});
  const App = (window.App = {});

  /* ---------- state ---------- */
  function parse() {
    const q = new URLSearchParams(location.hash.slice(1));
    const b = (k) => q.get(k) === '1';
    for (const k of Object.keys(S)) delete S[k];
    const n = clamp(+(q.get('n') || 5), 1, 5);
    Object.assign(S, {
      s: q.get('s') || 'room',
      n,
      talk: q.has('talk') ? q.get('talk') : n >= 3 ? 'malika' : n === 2 ? 'gayrat' : '',
      muted: b('muted'), deaf: b('deaf'), ptt: b('ptt'), held: b('held'),
      youTalk: b('youtalk') || b('held'),
      check: q.get('check') || null,
      checkStep: q.get('checkstep') || null,
      peek: b('peek') ? { from: 'malika', text: 'Ha, 5 daqiqada' } : null,
      unread: +(q.get('unread') || 0),
      react: q.get('react'), words: q.get('words'), pick: b('pick'),
      panel: q.has('panel') ? (q.get('panel') === 'none' ? '' : q.get('panel')) : 'chat',
      seats: q.get('seats') || null,
      g: q.get('g') || 'voice', hl: q.get('hl') || '', q: q.get('q') || '',
      p: q.get('p') || 'gayrat',
      mutedPeer: q.get('mutedpeer') || null,
      theme: q.get('theme') || 'dark',
      input: q.get('input') || '',
      inset: q.get('inset') || '',
      still: b('still'), rm: b('rm'), join: b('join'),
      draft: q.get('draft') || '',
      msgs: D.chat(),
    });
  }

  /* ---------- layout: lib/layout.ts, plus "short" and "big" for this prototype ---------- */
  const INSETS = { iphone: [59, 0, 34, 0] };
  W.layout = () => root.dataset.layout;
  W.input = () => root.dataset.input;
  W.wide = () => root.dataset.layout === 'wide';
  W.apply = () => {
    const w = innerWidth, h = innerHeight;
    root.dataset.layout = h < 480 && w >= 480 ? 'side' : w < 600 ? 'compact' : w >= 900 ? 'wide' : 'regular';
    root.dataset.input = S.input || (matchMedia('(hover: hover) and (pointer: fine)').matches ? 'mouse' : 'touch');
    root.toggleAttribute('data-short', h < 620);
    root.toggleAttribute('data-big', root.dataset.layout === 'wide' && w >= 1100);
    const ins = INSETS[S.inset];
    ['t', 'r', 'b', 'l'].forEach((k, i) => (ins ? root.style.setProperty(`--safe-${k}`, ins[i] + 'px') : root.style.removeProperty(`--safe-${k}`)));
    if (S.inset) root.dataset.sim = S.inset;
    else delete root.dataset.sim;
  };

  App.setTheme = (v) => {
    const light = v === 'light' || (v === 'auto' && matchMedia('(prefers-color-scheme: light)').matches);
    root.classList.toggle('light', light);
    $('meta[name=theme-color]').content = light ? '#ffffff' : '#000000';
  };
  App.applyPlace = (k) => {
    const p = Settings.PLACES[k];
    if (!p) return;
    Object.assign(App.settings, { place: k, noise: p.noise, onlyme: p.onlyme, gate: p.gate, instant: p.instant });
  };

  /* ---------- start, and start again whenever the address changes ---------- */
  let lastHash = '';
  App.init = function () {
    lastHash = location.hash.slice(1);
    parse();
    App.settings = Settings.defaults();
    if (S.ptt) App.settings.talk = 'ptt';
    App.settings.theme = S.theme;
    App.peerPrefs = {};
    if (S.mutedPeer) App.peerPrefs[S.mutedPeer] = { vol: 0.5, mute: true, sounds: false, prio: false };
    Settings.order = null;
    root.toggleAttribute('data-still', S.still);
    root.toggleAttribute('data-rm', S.rm);
    App.setTheme(S.theme);
    W.apply();
    lastShape = W.layout() + W.input();
    T.reset();
    $$('#notices > *').forEach((n) => n.remove());
    if (W.wide() && (S.s === 'chat' || S.s === 'sounds')) S.panel = S.s;
    R.render();
    R.startVoices();
    if (S.peek) R.peek(S.peek);
    route();
    if (S.join) requestAnimationFrame(() => R.join());
    if (S.check === 'listen' && !S.still) setTimeout(R.runCheck, S.join ? 900 : 0);
    simulate();
    document.fonts.ready.then(() => requestAnimationFrame(() => { R.layout(true); root.setAttribute('data-ready', ''); }));
  };

  function route() {
    if (S.react) { const [to, word, from] = S.react.split(':'); R.react(to, word, from || 'malika'); }
    if (S.words) R.openWords(S.words);
    if (S.pick) R.pick();
    switch (S.s) {
      case 'chat': if (!W.wide()) T.open('chat'); break;
      case 'sounds': if (!W.wide()) T.open('sounds'); break;
      case 'invite': T.open('invite'); break;
      case 'checkstep': App.openSettings('check'); break;
      case 'positions': App.openSettings('hear'); break;
      case 'settings': case 'search': T.open('settings'); break;
      case 'group': App.openSettings(S.g, S.hl); break;
      case 'tools': App.openSettings('tools'); break;
      case 'person': App.openPerson(S.p, $(`.person[data-p="${S.p}"] .pc`)); break;
      case 'channels': T.open('channels'); break;
      case 'home': App.leave(true); break;
    }
  }

  /* ---------- actions from the room ---------- */
  App.act = function (a, b) {
    switch (a) {
      case 'mute':
        if (S.ptt) return;
        S.muted = !S.muted;
        if (!S.muted) S.deaf = false;
        R.refreshDock(); R.layout();
        break;
      case 'deafen':
        S.deaf = !S.deaf;
        R.refreshDock(); R.layout();
        break;
      case 'chat': W.wide() ? togglePanel('chat') : T.open('chat'); break;
      case 'sounds': W.wide() ? togglePanel('sounds') : T.open('sounds'); break;
      case 'invite': T.open('invite', {}, { anchor: b }); break;
      case 'settings': T.open('settings', {}, { anchor: b }); break;
      case 'channels': T.open('channels', {}, { anchor: b }); break;
      case 'leave': App.leave(); break;
      case 'copyword': {
        navigator.clipboard?.writeText(`https://${D.host}/r/${D.room.word}`).catch(() => {});
        const cp = b && $('.cp', b);
        if (cp) { cp.innerHTML = icon('check', 18, 2.4); setTimeout(() => (cp.innerHTML = icon('copy', 18)), 1600); }
        C.notice('Link copied');
        break;
      }
      case 'skipcheck': R.hideCheck(); break;
      case 'undocheck': App.applyPlace('quiet'); C.notice('Back to Quiet room'); R.hideCheck(); break;
      case 'closepanel': togglePanel(''); break;
    }
  };
  function togglePanel(tab) {
    S.panel = S.panel === tab ? '' : tab;
    const room = $('#room');
    room.dataset.panel = S.panel ? 'open' : 'closed';
    if (S.panel) Panel.render();
    else { Chat.unmount(); $('.panel').innerHTML = ''; }
    R.refreshDock();
    requestAnimationFrame(() => R.layout()); // people glide to their new places
  }
  App.closeTrayIfSheet = () => T.isOpen() && ['sheet', 'side'].includes(T.mode()) && T.close();
  App.openPerson = (id, anchor) => {
    const cur = T.current();
    if (T.isOpen() && cur?.step === 'person' && cur.params.id === id) return T.close();
    T.open('person', { id }, { anchor, fresh: true });
  };
  /** Settings at one group (or the mic check). Mouse: the settings window. Touch: one level under where you are. */
  App.openSettings = (g, hl) => {
    const step = g === 'check' ? 'check' : 'group';
    const params = g === 'check' ? {} : { g, hl };
    if (W.input() === 'mouse') return T.open(step, params, { fresh: true });
    if (T.isOpen()) return T.go(step, params);
    T.open('settings');
    T.go(step, params);
  };
  App.replay = () => {
    R.replayLine();
    Chat.push({ kind: 'replay', from: 'you', secs: 8 });
    App.closeTrayIfSheet();
  };

  /* ---------- leaving: the card goes back down to Home; a stand-in Home lets you join again ---------- */
  App.leave = function (instant) {
    T.reset();
    if (instant || C.still() || C.RM()) return home();
    const out = 'cubic-bezier(.23,1,.32,1)';
    const hdr = $('.hdr');
    $('.dock')?.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(16px)' }], { duration: 160, easing: out, fill: 'forwards' });
    $('.panel')?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: out, fill: 'forwards' });
    $$('.person, .check, .alone').forEach((p) => p.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], { duration: 160, easing: out, fill: 'forwards' }));
    hdr.animate([{ transform: 'none', opacity: 1 }, { transform: `translateY(${Math.min(180, innerHeight * 0.22)}px) scale(.92)`, opacity: 0 }], { duration: 240, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'forwards' }).onfinish = home;
  };
  function home() {
    const room = $('#room');
    room.dataset.panel = 'closed';
    const others = R.people().filter((p) => p.id !== 'you');
    room.innerHTML = `<div class="home">
      <h1>Rooms</h1>
      <button type="button" class="home-card" data-act="rejoin" style="--room:${D.room.color}"><span class="hdr-gl">${glyph(D.room.glyph, 26)}</span><span class="hc-id"><b>${D.room.name}</b><small>${others.length ? others.length + ' here' : 'Nobody here'}</small></span><span class="faces">${others.slice(0, 4).map((p) => person(p, 26)).join('')}</span><span class="glass">Join</span></button>
      <p class="note">A stand-in for Home, to show joining. Tap the card.</p>
    </div>`;
    room.onclick = (e) => {
      if (!e.target.closest('[data-act=rejoin]')) return;
      room.onclick = null;
      R.render();
      R.join();
    };
    if (!C.still() && !C.RM()) $('.home-card').animate([{ opacity: 0, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.23,1,.32,1)' });
  }

  /* ---------- a little life: friends write now and then while the chat is closed ---------- */
  let simT = 0;
  function simulate() {
    clearTimeout(simT);
    if (S.still) return;
    const next = () => (simT = setTimeout(() => {
      if (S.s === 'room' && S.n > 1 && !T.isOpen() && !$('.home')) Chat.incoming();
      next();
    }, 11000 + Math.random() * 9000));
    next();
  }

  /* ---------- keys: no motion on keyboard actions (Emil). M and D change at once. ---------- */
  const instant = () => { root.setAttribute('data-kb', ''); requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute('data-kb'))); };
  const isKey = (e, k) => e.key.toLowerCase() === String(k).toLowerCase();
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if ($('.words')) return R.closeWords();
      if (T.isOpen()) { e.preventDefault(); T.close(); }
      return;
    }
    if (e.target.closest?.('input, textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || $('.home')) return;
    if (S.ptt && isKey(e, App.settings.pttKey)) {
      if (!e.repeat && !S.held) { instant(); S.held = true; S.youTalk = true; R.refreshDock(); R.layout(); }
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'm') { instant(); App.act('mute'); }
    else if (k === 'd') { instant(); App.act('deafen'); }
    else if (k === 'c') App.act('chat');
    else if (k === 's') App.act('sounds');
    else if (k === 'r') App.replay();
    else if (k === 't' || (e.key === 'Enter' && document.activeElement === document.body)) {
      e.preventDefault();
      if (W.wide()) { if (S.panel !== 'chat') togglePanel('chat'); }
      else if (!T.isOpen() || T.current().step !== 'chat') T.open('chat');
      setTimeout(() => $('.chat .field input')?.focus(), 30);
    }
    else if (e.key === '?') App.openSettings('app', 'keys');
  });
  addEventListener('keyup', (e) => {
    if (S.ptt && S.held && isKey(e, App.settings.pttKey)) { instant(); S.held = false; S.youTalk = false; R.refreshDock(); R.layout(); }
  });
  // A popover closes when you press anywhere else.
  addEventListener('pointerdown', (e) => {
    if (T.isOpen() && T.mode() === 'pop' && !e.target.closest('.tray') && !e.target.closest('.person')) T.close();
  });

  /* ---------- resizing: opening or closing the Duo is just a resize ---------- */
  let lastShape = '';
  addEventListener('resize', () => {
    W.apply();
    const shape = W.layout() + W.input();
    if (shape !== lastShape) { lastShape = shape; if (!$('.home')) R.render(); }
    else R.layout();
  });
  addEventListener('hashchange', () => {
    const a = new URLSearchParams(lastHash), b = new URLSearchParams(location.hash.slice(1));
    const diff = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
    if (diff.length === 1 && diff[0] === 'n' && !$('.home')) { lastHash = location.hash.slice(1); return App.setN(+b.get('n')); }
    App.init();
  });
  /** Someone joins or leaves: the others glide to their new places, nobody starts over. */
  App.setN = function (n) {
    const was = S.n;
    S.n = clamp(n, 1, 5);
    if (S.n === was) return;
    Settings.order = null;
    const p = S.n > was ? R.people()[S.n - 2] : D.peers[S.n - 1];
    R.setAlone(S.n === 1);
    R.refreshHeader();
    R.layout();
    C.notice(S.n > was ? `${p.name} joined` : `${p.name} left`, p);
  };

  /* ---------- boot ---------- */
  App.boot = function () {
    $('.tray-back').innerHTML = icon('back', 20, 2);
    $('.tray-close').innerHTML = icon('x', 18, 2.2);
    T.init();
    App.init();
  };
  App.boot();
})();
