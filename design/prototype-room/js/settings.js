/* Callout room v2 prototype: settings, invite, sounds, a person, channels, the mic check step, and the small UI kit.
   Settings: a search field, "Check my mic", then 7 groups. Every setting sits on its group's page: 2 levels, no "More".
   Exposes UI, Screens and Settings, and fills Steps (js/tray.js). */
(function () {
  const { $, $$, el, esc, icon, glyph, person, clamp, Spring, RESIZE, FLICK } = C;
  const chev = `<span class="chev">${icon('chevr', 18)}</span>`;
  const pct = (v) => Math.round(v * 100) + '%';

  /* ================================================================ the kit */
  const UI = (window.UI = {});
  const fmts = {};
  UI.seg = (key, opts, val, label) =>
    `<div class="seg" data-seg="${key}" role="group" aria-label="${esc(label || key)}"><span class="thumb" aria-hidden="true"></span>${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${String(v) === String(val)}">${l}</button>`).join('')}</div>`;
  UI.wireSeg = (root, cb) => {
    $$('.seg', root).forEach((s) => {
      if (s._place) return;
      const th = $('.thumb', s);
      s._place = (anim) => {
        const b = $('button[aria-pressed=true]', s);
        if (!b) return (th.style.opacity = '0');
        th.style.opacity = '';
        const jump = !anim || C.still();
        if (jump) th.style.transition = 'none';
        th.style.width = b.offsetWidth + 'px';
        th.style.transform = `translateX(${b.offsetLeft}px)`;
        if (jump) { void th.offsetWidth; th.style.transition = ''; }
      };
      s._place(false);
      new ResizeObserver(() => s._place(false)).observe(s);
      s.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]');
        if (!b || b.getAttribute('aria-pressed') === 'true') return;
        $$('button[data-v]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        s._place(true);
        cb && cb(s.dataset.seg, b.dataset.v, b);
      });
    });
  };
  /** A whole row is the switch: tap anywhere on it. */
  UI.swRow = (id, label, hint, on, lead = '') =>
    `<button type="button" class="row" role="switch" aria-checked="${!!on}" data-sw="${id}" data-id="${id}">${lead}<span class="lbl">${label}${hint ? `<small>${hint}</small>` : ''}</span><span class="sw" aria-hidden="true"></span></button>`;
  /** A pill slider. It follows the finger from where it is (no jump on touch), like iOS. */
  UI.slider = (id, v, label, fmt) => {
    fmts[id] = fmt;
    return `<div class="slider" data-sl="${id}" data-id="${id}" role="slider" tabindex="0" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(v * 100)}"><span class="fill" style="width:${(v * 100).toFixed(1)}%"></span><span>${label}</span><span class="v num">${fmt(v)}</span></div>`;
  };
  UI.wireSliders = (root, cb) => {
    $$('.slider', root).forEach((s) => {
      if (s._w) return;
      s._w = true;
      const get = () => parseFloat($('.fill', s).style.width) / 100;
      const set = (v) => {
        v = clamp(v, 0, 1);
        $('.fill', s).style.width = (v * 100).toFixed(2) + '%';
        $('.v', s).textContent = fmts[s.dataset.sl](v);
        s.setAttribute('aria-valuenow', Math.round(v * 100));
        cb && cb(s.dataset.sl, v);
      };
      s.addEventListener('pointerdown', (e) => {
        s.setPointerCapture(e.pointerId);
        const w = s.getBoundingClientRect().width, x0 = e.clientX, v0 = get();
        const move = (ev) => set(v0 + (ev.clientX - x0) / w);
        const up = () => { s.removeEventListener('pointermove', move); s.removeEventListener('pointerup', up); s.removeEventListener('pointercancel', up); };
        s.addEventListener('pointermove', move);
        s.addEventListener('pointerup', up);
        s.addEventListener('pointercancel', up);
      });
      s.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); set(get() + 0.05); }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); set(get() - 0.05); }
      });
    });
  };
  /** Rows that only show when a setting has a value: data-when="key", "!key" or "key=value". */
  UI.refreshWhen = (root) => {
    let changed = false;
    $$('[data-when]', root).forEach((n) => {
      const w = n.dataset.when;
      let on;
      if (w.includes('=')) { const [k, v] = w.split('='); on = String(App.settings[k]) === v; }
      else if (w[0] === '!') on = !App.settings[w.slice(1)];
      else on = !!App.settings[w];
      if (n.hidden === !on) return;
      n.hidden = !on;
      changed = true;
      if (on && !C.RM() && !C.still()) n.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.23,1,.32,1)' });
    });
    if (changed) T.resize();
  };
  /** Bring every control in `root` back in line with App.settings, with their own motion. */
  UI.sync = (root) => {
    $$('[data-sw]', root).forEach((r) => r.dataset.sw in App.settings && r.setAttribute('aria-checked', String(!!App.settings[r.dataset.sw])));
    $$('.seg[data-seg]', root).forEach((s) => {
      if (!(s.dataset.seg in App.settings)) return;
      const b = $(`button[data-v="${App.settings[s.dataset.seg]}"]`, s);
      if (!b || b.getAttribute('aria-pressed') === 'true') return;
      $$('button[data-v]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      s._place && s._place(true);
    });
    $$('.slider[data-sl]', root).forEach((s) => {
      const v = App.settings[s.dataset.sl];
      if (typeof v !== 'number') return;
      $('.fill', s).style.width = v * 100 + '%';
      $('.v', s).textContent = fmts[s.dataset.sl](v);
    });
    $$('[data-place]', root).forEach((p) => p.setAttribute('aria-pressed', String(p.dataset.place === App.settings.place)));
    UI.refreshWhen(root);
  };

  /* ================================================================ settings: values, places, delay */
  const Settings = (window.Settings = {});
  Settings.defaults = () => ({
    place: 'loud', talk: 'voice', pttKey: 'V', mic: 0, out: 0,
    gate: 0.58, noise: 'gtcrn', onlyme: true, micAuto: true, micvol: 0.4, focus: true, echo: true,
    positions: true, soundvol: 0.5, instant: false, buffer: true,
    cues: true, cueVol: 0.5, assistant: false, aLang: 'uz', aVol: 0.7, haptics: true, offline: false,
    theme: 'dark', lang: 'en', overlay: false,
    recordAlways: false, deathPhone: true, gameSound: true, voiceFx: 'normal',
    events: { joined: true, left: true, lost: true, back: true, moved: true, muted: false, unmuted: false, deafened: false, chat: false },
  });
  const PLACES = (Settings.PLACES = {
    quiet: { label: 'Quiet room', hint: 'AI filter', icon: 'moonl', tint: 'var(--indigo)', noise: 'rnnoise', onlyme: false, gate: 0.42, instant: false },
    loud: { label: 'Loud club', hint: 'Max filter, Only my voice', icon: 'users', tint: 'var(--orange)', noise: 'gtcrn', onlyme: true, gate: 0.58, instant: false },
    fast: { label: 'Least delay', hint: 'Browser filter, instant gate', icon: 'gauge', tint: 'var(--green)', noise: 'browser', onlyme: false, gate: 0.5, instant: true },
  });
  const NOISE_MS = { off: 0, browser: 0, rnnoise: 19, gtcrn: 32 };
  const NOISE_TEXT = {
    off: 'Nothing is removed. Fastest, but keys and fans get through.',
    browser: 'Your browser’s own filter. Light, and adds no delay.',
    rnnoise: 'Removes keys, fans and hiss. A good start.',
    gtcrn: 'Also hides voices behind you. Made for loud clubs.',
  };
  const MICS = ['Headset mic (HyperX Cloud II)', 'Microphone Array (Realtek)', 'Default'];
  const OUTS = ['Headphones (HyperX Cloud II)', 'Speakers (Realtek)', 'Default'];
  const dB = (v) => `${-70 + Math.round(v * 50)} dB`.replace('-', '−');
  Settings.delay = () => {
    const s = App.settings;
    const fx = D.voices.find((v) => v.id === s.voiceFx)?.ms || 0;
    const d = { noise: NOISE_MS[s.noise], gate: s.talk === 'voice' && !s.instant ? 5 : 0, pos: s.positions && S.n >= 2 ? 15 : 0, fx, out: s.buffer ? 10 : 25 };
    d.total = d.noise + d.gate + d.pos + d.fx + d.out;
    return d;
  };
  const DESC = {
    voice: 'Place, filter, push to talk, mic',
    hear: 'Voice positions, headphones',
    delay: 'What adds delay, how to cut it',
    alerts: 'Cues, voice assistant, vibration',
    account: 'Name, friends, devices, password',
    app: 'Light or dark, language, keys',
    tools: 'Recording, Moments, Plans, CS2',
  };

  /* ================================================================ settings: the first level */
  function groupRow(g) {
    const lead = g.id === 'account' ? person(D.you, 30) : `<span class="sq" style="--c:${g.tint}">${icon(g.icon, 18, 2)}</span>`;
    return `<button type="button" class="row" data-go="group" data-g="${g.id}">${lead}<span class="lbl">${g.label}<small>${DESC[g.id]}</small></span>${chev}</button>`;
  }
  function checkRow() {
    return `<button type="button" class="row big" data-go="check" data-id="check"><span class="sq lg" style="--c:var(--green)">${icon('wave', 20, 2)}</span><span class="lbl">Check my mic<small>Tunes you in 5 seconds</small></span>${chev}</button>`;
  }
  function groupsHTML() {
    return `${checkRow()}<div class="stack">${D.groups.slice(0, 4).map(groupRow).join('')}</div><div class="stack">${D.groups.slice(4).map(groupRow).join('')}</div>`;
  }
  function resultsHTML(q) {
    const list = D.search(q);
    if (!list.length) return `<p class="empty">Nothing called “${esc(q)}”.<br>Try mic, loud or delay.</p>`;
    return `<div class="stack">${list.slice(0, 12).map((it) => {
      const g = D.groupOf(it.group);
      const where = it.group === 'top' ? 'Settings' : g.label;
      return `<button type="button" class="row" data-go="${it.id === 'check' ? 'check' : 'group'}" data-g="${it.group}" data-hl="${it.id}"><span class="lbl">${esc(it.label)}<small>In ${esc(where)}</small></span>${chev}</button>`;
    }).join('')}</div>`;
  }
  const searchField = (cls = '') =>
    `<label class="search ${cls}" ${S.q ? 'data-has' : ''}>${icon('search', 18)}<input type="search" enterkeyhint="search" placeholder="Search settings" aria-label="Search settings" autocomplete="off" spellcheck="false" value="${esc(S.q || '')}"><button type="button" class="clear" aria-label="Clear search">${icon('x', 14, 2.4)}</button></label>`;
  function wireSearch(label, onQuery) {
    const input = $('input', label);
    input.addEventListener('input', () => {
      if (!T.isOpen()) return; // the tray is on its way out
      S.q = input.value; label.toggleAttribute('data-has', !!input.value); onQuery(input.value.trim()); });
    $('.clear', label).onclick = () => { input.value = ''; S.q = ''; label.removeAttribute('data-has'); onQuery(''); input.focus(); };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { const first = label.closest('.tray').querySelector('.tray-pane:not(.out) [data-go][data-hl]'); first && first.click(); }
    });
  }
  function goFrom(btn) {
    const g = btn.dataset.g, hl = btn.dataset.hl;
    if (btn.dataset.go === 'check') return T.go('check', {});
    T.go('group', { g: g === 'top' ? 'voice' : g, hl });
  }

  /* ================================================================ settings: the second level, every control inline */
  const sec = (title, body, aside = '', id = '') => `<section class="sec" ${id ? `data-id="${id}"` : ''}>${title ? `<div class="sec-h"><h3>${title}</h3>${aside ? `<span class="aside">${aside}</span>` : ''}</div>` : ''}${body}</section>`;
  const devRow = (key, list) => `<button type="button" class="row" data-act="dev" data-dev="${key}" data-id="${key}" aria-expanded="false"><span class="lbl">${list[App.settings[key]]}</span><span class="chev turn">${icon('chevd', 18)}</span></button>
    <div class="devlist stack" data-devlist="${key}" hidden>${list.map((d, i) => `<button type="button" class="row sub" data-pick="${key}" data-i="${i}" aria-pressed="${i === App.settings[key]}"><span class="lbl">${d}</span>${i === App.settings[key] ? icon('check', 18, 2.2) : ''}</button>`).join('')}</div>`;
  function delayRows() {
    const d = Settings.delay();
    const line = (k, v) => `<div class="kv"><span>${k}</span><span class="num">${v} ms</span></div>`;
    return `${line(`Noise filter, ${{ off: 'off', browser: 'Browser', rnnoise: 'AI', gtcrn: 'Max' }[App.settings.noise]}`, d.noise)}${line('Gate', d.gate)}${d.pos ? line('Voice positions', d.pos) : ''}${d.fx ? line('Voice changer', d.fx) : ''}${line('Speakers', '~' + d.out)}<div class="kv strong"><span>Total</span><span class="num">~${d.total} ms</span></div>`;
  }
  const KEYS = [['M', 'Mute or unmute'], ['D', 'Deafen'], ['V', 'Hold to talk, when it is on'], ['C', 'Chat'], ['T', 'Write in the chat'], ['S', 'Sounds'], ['R', 'Replay the last thing said'], ['K', 'Clip the last 30 seconds'], ['1–9', 'Jump to a channel'], ['?', 'This list'], ['Esc', 'Close']];
  const EVENTS = [['joined', 'Joined'], ['left', 'Left'], ['lost', 'Lost connection'], ['back', 'Back'], ['moved', 'Moved'], ['muted', 'Muted'], ['unmuted', 'Unmuted'], ['deafened', 'Deafened'], ['chat', 'New message']];

  const PAGES = {
    voice: () => `
      ${sec('Sound place', `<div class="places">${Object.entries(PLACES).map(([k, p]) => `<button type="button" class="place" data-place="${k}" aria-pressed="${App.settings.place === k}"><span class="sq" style="--c:${p.tint}">${icon(p.icon, 18, 2)}</span><span><b>${p.label}</b><small>${p.hint}</small></span></button>`).join('')}<button type="button" class="place add" data-act="saveplace">${icon('plus', 20, 2)}<span>Save this place</span></button></div><p class="note">Saved for this network. One tap sets the filter, the gate and Only my voice.</p>`, '', 'place')}
      ${sec('Talk with', `<div data-id="talk">${UI.seg('talk', [['voice', 'Voice'], ['ptt', 'Push to talk'], ['open', 'Open mic']], App.settings.talk, 'Talk with')}</div>
        <div class="stack" data-when="talk=ptt" ${App.settings.talk === 'ptt' ? '' : 'hidden'}>
          <button type="button" class="row" data-act="rebind" data-id="ptt"><span class="lbl">Hold key<small>Tap, then press the key you want</small></span><kbd class="val keycap">${App.settings.pttKey}</kbd></button>
          <div class="row" data-id="helper"><span class="lbl">Helper for Windows<small>Lets the key work while CS2 is in front</small></span><span class="val">Running</span></div>
        </div>
        <div class="card gate" data-when="talk=voice" data-id="gate" ${App.settings.talk === 'voice' ? '' : 'hidden'}>
          <div class="gate-h"><b>How loud you must be</b><span class="v num">${dB(App.settings.gate)}</span></div>
          <div class="meter" aria-hidden="true"><i></i><b style="left:${App.settings.gate * 100}%"></b></div>
          ${UI.slider('gate', App.settings.gate, 'Quieter', () => 'Louder')}
          <p class="note">The mic check sets this. The mark goes above the room and below your voice.</p>
        </div>`)}
      ${sec('Noise filter', `<div data-id="noise">${UI.seg('noise', [['off', 'Off'], ['browser', 'Browser'], ['rnnoise', 'AI'], ['gtcrn', 'Max']], App.settings.noise, 'Noise filter')}</div>
        <p class="note" data-noise-text>${NOISE_TEXT[App.settings.noise]}</p>
        ${UI.swRow('onlyme', 'Only my voice', 'Voices quieter than yours don’t open your mic. On in Loud club', App.settings.onlyme)}`, `<span data-noise-ms>${NOISE_MS[App.settings.noise] ? `Adds ${NOISE_MS[App.settings.noise]} ms` : 'Adds no delay'}</span>`)}
      ${sec('Microphone', `${devRow('mic', MICS)}
        ${UI.swRow('micAuto', 'Automatic mic volume', 'Keeps you at the same loudness', App.settings.micAuto)}
        <div data-when="!micAuto" ${App.settings.micAuto ? 'hidden' : ''}>${UI.slider('micvol', App.settings.micvol, 'Boost', (v) => `+${(v * 12).toFixed(1)} dB`)}</div>
        ${UI.swRow('focus', 'Voice focus', 'Cuts rumble and hiss under your voice', App.settings.focus)}
        ${UI.swRow('echo', 'Stop echo', 'For speakers instead of headphones', App.settings.echo)}
        <button type="button" class="row" data-act="lab" data-id="lab"><span class="lbl">Hear myself<small>Record 5 seconds, then compare the filters</small></span><span class="pill-soon">Record</span></button>`, '', 'mic')}`,

    hear: () => `
      ${sec('', `${UI.swRow('positions', 'Voice positions', 'Friends sound a little left or right, like where they sit. Adds about 15 ms', App.settings.positions)}
        <div class="stack" data-when="positions" ${App.settings.positions ? '' : 'hidden'}>${seatsHTML()}</div>`, '', 'positions')}
      ${sec('Volumes', `${UI.slider('soundvol', App.settings.soundvol, 'Soundboard', pct)}
        <button type="button" class="row" data-act="tapperson" data-id="people"><span class="lbl">A friend is too loud or quiet<small>Tap their circle in the room</small></span>${chev}</button>`)}
      ${sec('Headphones', devRow('out', OUTS), '', 'out')}`,

    delay: () => `
      <div class="card delay-box" data-id="total">${delayRows()}</div>
      <p class="note">Your voice reaches friends this much later, plus the network.</p>
      ${sec('Make it faster', `${UI.swRow('instant', 'Instant gate, 5 ms faster', 'Opens the mic at once. The first sound of a word can be clipped', App.settings.instant)}
        ${UI.swRow('buffer', 'Smallest audio buffer', 'About 15 ms faster. Applies the next time you join', App.settings.buffer)}
        <button type="button" class="row" data-act="place-fast"><span class="sq" style="--c:var(--green)">${icon('gauge', 18, 2)}</span><span class="lbl">Use Least delay<small>Browser filter and the instant gate</small></span>${chev}</button>`)}`,

    alerts: () => `
      ${sec('', `${UI.swRow('cues', 'Sound cues', 'A short tone when someone joins, leaves or mutes', App.settings.cues)}
        <div class="stack" data-when="cues" ${App.settings.cues ? '' : 'hidden'}>${UI.slider('cueVol', App.settings.cueVol, 'Cue volume', pct)}
          <div class="btnrow"><button type="button" class="btn quiet small" data-act="cue" data-cue="Join">Join</button><button type="button" class="btn quiet small" data-act="cue" data-cue="Leave">Leave</button><button type="button" class="btn quiet small" data-act="cue" data-cue="Mute">Mute</button></div></div>`, '', 'cues')}
      ${sec('', `${UI.swRow('assistant', 'Voice assistant', 'Says out loud who joined, left or lost connection', App.settings.assistant)}
        <div class="stack" data-when="assistant" ${App.settings.assistant ? '' : 'hidden'}>
          ${UI.seg('aLang', [['uz', 'Oʻzbek'], ['ru', 'Русский'], ['en', 'English']], App.settings.aLang, 'Assistant language')}
          ${UI.slider('aVol', App.settings.aVol, 'Volume', pct)}
          <div class="chips" role="group" aria-label="What it says">${EVENTS.map(([k, l]) => `<button type="button" data-ev="${k}" aria-pressed="${!!App.settings.events[k]}">${l}</button>`).join('')}</div>
          <button type="button" class="btn quiet small" data-act="hearit">${icon('volume', 18)}Hear it</button>
        </div>`, '', 'assistant')}
      ${sec('', UI.swRow('haptics', 'Vibration', 'On phones: a tap when you mute or someone joins', App.settings.haptics), '', 'haptics')}`,

    account: () => `
      <div class="who-head">${person(D.you, 56)}<div><h3>Jalol</h3><p>@jalol</p></div></div>
      <div class="stack">
        <button type="button" class="row" data-act="task" data-task="Name and look" data-id="look"><span class="lbl">Name and look</span><span class="val">Wave, blue</span>${chev}</button>
        <button type="button" class="row" data-act="task" data-task="Friends" data-id="friends"><span class="lbl">Friends</span><span class="val">3 online</span>${chev}</button>
        <button type="button" class="row" data-act="task" data-task="Devices" data-id="devices"><span class="lbl">Devices</span><span class="val">This PC, iPhone</span>${chev}</button>
        <button type="button" class="row" data-act="task" data-task="Change password" data-id="password"><span class="lbl">Change password</span>${chev}</button>
        ${UI.swRow('offline', 'Appear offline', 'Friends see you as away', App.settings.offline)}
      </div>
      <div class="stack"><button type="button" class="btn danger" data-act="task" data-task="Sign out" data-id="signout">Sign out</button><button type="button" class="tbtn dim center" data-act="task" data-task="Sign out everywhere">Sign out everywhere</button></div>`,

    app: () => `
      ${sec('Appearance', UI.seg('theme', [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Auto']], App.settings.theme, 'Appearance'), '', 'theme')}
      ${sec('Language', UI.seg('lang', [['uz', 'Oʻzbek'], ['ru', 'Русский'], ['en', 'English']], App.settings.lang, 'Language'), '', 'lang')}
      ${sec('Shortcuts', `<div class="card keys">${KEYS.map(([k, a]) => `<kbd>${k}</kbd><span>${a}</span>`).join('')}</div>`, 'With a keyboard', 'keys')}
      ${sec('More ways to use Callout', `
        <button type="button" class="row" data-act="task" data-task="Phone remote" data-id="phone"><span class="sq" style="--c:var(--blue)">${icon('phone', 18, 2)}</span><span class="lbl">Phone remote<small>Mute and play sounds from your phone</small></span>${chev}</button>
        <button type="button" class="row" data-act="task" data-task="Overlay" data-id="overlay"><span class="sq" style="--c:var(--violet)">${icon('monitor', 18, 2)}</span><span class="lbl">Overlay<small>Who talks, over the game. Desktop app</small></span>${chev}</button>
        <button type="button" class="row" data-act="task" data-task="Desktop app" data-id="desktop"><span class="sq" style="--c:var(--graphite)">${icon('download', 18, 2)}</span><span class="lbl">Desktop app<small>For Windows. Push to talk inside the game</small></span>${chev}</button>`)}`,

    tools: () => `
      ${sec('Open', `
        <button type="button" class="row big" data-act="task" data-task="Moments" data-id="moments"><span class="sq lg" style="--c:var(--pink)">${icon('film', 20, 2)}</span><span class="lbl">Moments<small>Your clips, deaths and best rounds</small></span>${chev}</button>
        <button type="button" class="row big" data-act="task" data-task="Plans" data-id="plans"><span class="sq lg" style="--c:var(--teal)">${icon('plan', 20, 2)}</span><span class="lbl">Plans<small>Smokes and tactics on the map</small></span>${chev}</button>
        <button type="button" class="row big" data-act="task" data-task="Counter-Strike 2" data-id="cs2"><span class="sq lg" style="--c:var(--orange)">${icon('game', 20, 2)}</span><span class="lbl">Counter-Strike 2<small>Not connected. Shows the live round</small></span>${chev}</button>
        <div class="row big soon" data-id="highlights"><span class="sq lg graphite" style="--c:var(--graphite)">${icon('trophy', 20, 2)}</span><span class="lbl">Highlights<small>From your Steam or Faceit matches</small></span><span class="pill-soon">Soon</span></div>`)}
      ${sec('Recording', `
        ${UI.swRow('recordAlways', 'Record every time', 'Keeps the last 30 seconds. Chrome, Edge or the desktop app', App.settings.recordAlways)}
        ${UI.swRow('deathPhone', 'Show my death on the phone', 'Full screen at half speed, once', App.settings.deathPhone)}
        ${UI.swRow('gameSound', 'With game sound', '', App.settings.gameSound)}
        <div class="row"><span class="lbl">Old clips go</span><span class="val">When the next match starts</span></div>`, 'On a computer', 'recording')}`,
  };

  function pageHTML(g) {
    return `<div class="st-page" data-g="${g}">${PAGES[g]()}</div>`;
  }
  function wirePage(pane, g) {
    UI.wireSeg(pane, (k, v) => change(pane, k, v));
    UI.wireSliders(pane, (k, v) => change(pane, k, v));
    if (g === 'hear') wireSeats(pane);
    if (g === 'voice') meter(pane);
    pane.onclick = (e) => {
      const t = e.target;
      const sw = t.closest('[data-sw]');
      if (sw) {
        const on = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', String(on));
        return change(pane, sw.dataset.sw, on);
      }
      const pl = t.closest('[data-place]');
      if (pl) { App.applyPlace(pl.dataset.place); return UI.sync(pane), refreshVoice(pane); }
      const pick = t.closest('[data-pick]');
      if (pick) {
        const key = pick.dataset.pick;
        App.settings[key] = +pick.dataset.i;
        const list = key === 'mic' ? MICS : OUTS;
        $(`[data-dev="${key}"] .lbl`, pane).textContent = list[App.settings[key]];
        $$(`[data-pick="${key}"]`, pane).forEach((r) => { const on = +r.dataset.i === App.settings[key]; r.setAttribute('aria-pressed', String(on)); r.innerHTML = `<span class="lbl">${list[r.dataset.i]}</span>${on ? icon('check', 18, 2.2) : ''}`; });
        return toggleDev(pane, key, false);
      }
      const ev = t.closest('[data-ev]');
      if (ev) { const on = ev.getAttribute('aria-pressed') !== 'true'; ev.setAttribute('aria-pressed', String(on)); App.settings.events[ev.dataset.ev] = on; return; }
      const a = t.closest('[data-act]');
      if (!a) return;
      const act = a.dataset.act;
      if (act === 'dev') return toggleDev(pane, a.dataset.dev, a.getAttribute('aria-expanded') !== 'true');
      if (act === 'rebind') return rebind(a);
      if (act === 'place-fast') { App.applyPlace('fast'); UI.sync(pane); return refreshDelay(pane); }
      if (act === 'tapperson') { T.close(); return C.notice('Tap a circle to change their volume'); }
      if (act === 'cue') return C.notice(`${a.dataset.cue} tone`);
      if (act === 'hearit') return C.notice({ uz: 'Gʻayrat qoʻshildi', ru: 'Гайрат зашёл', en: 'Gʻayrat joined' }[App.settings.aLang], D.byId('gayrat'));
      if (act === 'lab') return C.notice('Recording 5 seconds. Say something');
      if (act === 'saveplace') return C.notice('Names this place, same as today');
      if (act === 'task') return C.notice(`${a.dataset.task}: the same screen as today`);
      if (act === 'flip' || act === 'autoseats' || act === 'seatsundo') return seatsAct(pane, act);
    };
  }
  function change(pane, k, v) {
    if (k in App.settings) App.settings[k] = v;
    if (k === 'theme') App.setTheme(v);
    if (k === 'talk') { S.ptt = v === 'ptt'; R.refreshDock(); }
    if (k === 'gate') { $('.gate-h .v', pane).textContent = dB(v); $('.meter b', pane).style.left = v * 100 + '%'; }
    if (k === 'noise') refreshVoice(pane);
    if (k === 'positions' && v) requestAnimationFrame(() => wireSeats(pane));
    if (['instant', 'buffer', 'noise', 'positions'].includes(k)) refreshDelay(pane);
    if (['noise', 'onlyme', 'gate', 'instant'].includes(k)) markPlace(pane);
    UI.refreshWhen(pane);
  }
  function markPlace(pane) {
    const p = PLACES[App.settings.place];
    if (p && (p.noise !== App.settings.noise || p.onlyme !== App.settings.onlyme)) {
      App.settings.place = 'custom';
      $$('[data-place]', pane).forEach((x) => x.setAttribute('aria-pressed', 'false'));
    }
  }
  function refreshVoice(pane) {
    const t = $('[data-noise-text]', pane), m = $('[data-noise-ms]', pane);
    if (t) t.textContent = NOISE_TEXT[App.settings.noise];
    if (m) m.textContent = NOISE_MS[App.settings.noise] ? `Adds ${NOISE_MS[App.settings.noise]} ms` : 'Adds no delay';
    const gv = $('.gate-h .v', pane);
    if (gv) { gv.textContent = dB(App.settings.gate); $('.meter b', pane).style.left = App.settings.gate * 100 + '%'; }
  }
  function refreshDelay(pane) {
    const box = $('.delay-box', pane);
    if (box) box.innerHTML = delayRows();
  }
  function toggleDev(pane, key, open) {
    const row = $(`[data-dev="${key}"]`, pane), list = $(`[data-devlist="${key}"]`, pane);
    row.setAttribute('aria-expanded', String(open));
    list.hidden = !open;
    if (open && !C.RM() && !C.still()) list.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)' });
    T.resize();
  }
  function rebind(row) {
    const k = $('.keycap', row);
    k.textContent = 'Press a key';
    row.setAttribute('data-wait', '');
    const on = (e) => {
      e.preventDefault();
      e.stopPropagation();
      App.settings.pttKey = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      k.textContent = App.settings.pttKey;
      row.removeAttribute('data-wait');
      R.refreshDock();
    };
    addEventListener('keydown', on, { once: true, capture: true });
  }
  /* A live mic level under the gate mark, so you can see where the mark should go. */
  function meter(pane) {
    const bar = $('.meter i', pane);
    if (!bar) return;
    if (C.still()) return (bar.style.width = '72%');
    const tick = (now) => {
      if (!bar.isConnected) return;
      const talk = Math.sin(now / 1700) > -0.2;
      const lvl = talk ? 0.66 + 0.16 * Math.abs(Math.sin(now / 110)) : 0.22 + 0.06 * Math.abs(Math.sin(now / 230));
      bar.style.width = (lvl * 100).toFixed(1) + '%';
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* ================================================================ voice positions: a row of seats */
  Settings.order = null;
  let orderFor = 0;
  function autoSeats() {
    const friends = R.people().filter((p) => p.id !== 'you').map((p) => p.id);
    const left = friends.filter((_, i) => i % 2 === 0).reverse(), right = friends.filter((_, i) => i % 2 === 1);
    const o = [...left, 'you', ...right];
    return o.length === 2 ? [...o, null] : o;
  }
  function seatOrder() {
    if (!Settings.order || orderFor !== S.n) {
      Settings.order = S.seats === 'found' && S.n === 5 ? D.seats.found5.slice() : autoSeats();
      orderFor = S.n;
    }
    return Settings.order;
  }
  Settings.seatOf = (id) => {
    const o = seatOrder(), i = o.indexOf(id), k = o.indexOf('you');
    if (!App.settings.positions) return 'Voice positions are off';
    if (i < 0) return '';
    return `${i < k ? 'On your left' : 'On your right'}${Math.abs(i - k) === 1 ? ', next to you' : ''}`;
  };
  function seatLine(o) {
    const k = o.indexOf('you');
    const names = (a) => a.filter(Boolean).map((id) => D.byId(id).name);
    const join = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
    const L = names(o.slice(0, k)), Rr = names(o.slice(k + 1));
    return [L.length ? `${join(L)} on your left.` : '', Rr.length ? `${join(Rr)} on your right.` : ''].filter(Boolean).join(' ');
  }
  function seatsHTML() {
    const o = seatOrder();
    const found = S.seats === 'found' && S.n === 5;
    return `${found ? `<div class="found" role="status"><span class="sq" style="--c:var(--good)">${icon('check', 16, 2.4)}</span><span>Seats found in this club<small>Saved from your last game on this network</small></span><button type="button" class="tbtn" data-act="seatsundo">Undo</button></div>` : ''}
      <div class="seats-wrap">
        <div class="seats" role="list" aria-label="Seats, left to right">
          ${o.map((_, i) => `<span class="seat" data-i="${i}" aria-hidden="true"></span>`).join('')}
          ${o.map((id, i) => (id ? `<div class="sitter" role="listitem" tabindex="0" data-p="${id}" ${id === 'you' ? 'data-you' : ''} aria-label="${id === 'you' ? 'You' : esc(D.byId(id).name)}, seat ${i + 1} of ${o.length}. Arrow keys move.">${person(D.byId(id), 44)}<span class="nm">${id === 'you' ? 'You' : esc(D.byId(id).name)}</span></div>` : '')).join('')}
        </div>
        <div class="ears" aria-hidden="true"><span>Left ear</span><i></i><span>Right ear</span></div>
      </div>
      <p class="note seat-line">${seatLine(o)} ${S.n === 2 ? 'Works with two people too.' : 'Drag anyone, you too.'}</p>
      <div class="btnrow"><button type="button" class="btn quiet small" data-act="flip">${icon('flip', 18, 2)}Flip sides</button><button type="button" class="btn quiet small" data-act="autoseats">Spread out again</button></div>`;
  }
  const rubber = (d, dim = 60) => (d * dim * 0.55) / (dim + 0.55 * d);
  function wireSeats(root) {
    const box = $('.seats', root);
    if (!box || box._w) return;
    box._w = true;
    const o = seatOrder();
    const N = o.length;
    const sp = {};
    const geo = () => { const w = box.clientWidth; const sw = Math.min(60, (w - (N - 1) * 6) / N); return { w, sw, step: N > 1 ? (w - sw) / (N - 1) : 0 }; };
    const mk = (n, x) => { const s = new Spring(x, { ...RESIZE, eps: 0.05 }); s.on = (v) => (n.style.transform = `translateX(${v}px)`); s.on(x); return s; };
    function layout(jump, except) {
      const g = geo();
      $$('.seat', box).forEach((s, i) => { s.style.width = g.sw + 'px'; s.style.left = i * g.step + 'px'; });
      Settings.order.forEach((id, i) => {
        if (!id) return;
        const n = $(`.sitter[data-p="${id}"]`, box);
        n.style.width = g.sw + 'px';
        n.setAttribute('aria-label', `${id === 'you' ? 'You' : D.byId(id).name}, seat ${i + 1} of ${N}. Arrow keys move.`);
        if (id === except) return;
        if (!sp[id]) sp[id] = mk(n, i * g.step);
        else if (jump) sp[id].set(i * g.step);
        else sp[id].to(i * g.step, { ...RESIZE });
      });
      const line = $('.seat-line', root);
      if (line) line.textContent = `${seatLine(Settings.order)} ${S.n === 2 ? 'Works with two people too.' : 'Drag anyone, you too.'}`;
    }
    box._layout = layout;
    layout(true);
    new ResizeObserver(() => layout(true)).observe(box);
    const swap = (id, to) => {
      const from = Settings.order.indexOf(id);
      if (to === from) return false;
      const other = Settings.order[to];
      Settings.order[to] = id;
      Settings.order[from] = other;
      return true;
    };
    box.addEventListener('pointerdown', (e) => {
      const n = e.target.closest('.sitter');
      if (!n || box._drag) return; // one finger at a time
      e.preventDefault();
      const id = n.dataset.p, s = sp[id], g = geo();
      box._drag = id;
      n.setPointerCapture(e.pointerId);
      s.set(s.x);
      const grab = e.clientX - s.x; // keep the spot where it was grabbed under the finger
      const hist = [[performance.now(), s.x]];
      n.setAttribute('data-drag', '');
      const move = (ev) => {
        let x = ev.clientX - grab;
        const hi = g.w - g.sw;
        if (x < 0) x = -rubber(-x); else if (x > hi) x = hi + rubber(x - hi);
        s.set(x);
        hist.push([performance.now(), x]);
        if (hist.length > 6) hist.shift();
        if (swap(id, clamp(Math.round(x / g.step), 0, N - 1))) layout(false, id);
      };
      const up = () => {
        n.removeEventListener('pointermove', move);
        n.removeEventListener('pointerup', up);
        n.removeEventListener('pointercancel', up);
        n.removeAttribute('data-drag');
        box._drag = null;
        const [t0, x0] = hist[0], [t1, x1] = hist[hist.length - 1];
        const v = ((x1 - x0) / Math.max(1, t1 - t0)) * 1000; // px per second
        const proj = x1 + ((v / 1000) * 0.99) / (1 - 0.99); // where a flick would come to rest
        swap(id, clamp(Math.round(proj / g.step), 0, N - 1));
        s.v = v;
        s.to(Settings.order.indexOf(id) * g.step, { ...FLICK });
        layout(false, id);
        if (S.seats === 'found') { S.seats = 'mine'; const f = $('.found', root); f && f.remove(); T.resize(); }
      };
      n.addEventListener('pointermove', move);
      n.addEventListener('pointerup', up);
      n.addEventListener('pointercancel', up);
    });
    box.addEventListener('keydown', (e) => {
      const n = e.target.closest('.sitter');
      if (!n || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const i = Settings.order.indexOf(n.dataset.p);
      const to = clamp(i + (e.key === 'ArrowLeft' ? -1 : 1), 0, N - 1);
      if (swap(n.dataset.p, to)) layout(false);
    });
  }
  function seatsAct(pane, act) {
    const box = $('.seats', pane);
    if (act === 'flip') Settings.order.reverse();
    if (act === 'autoseats') Settings.order = autoSeats();
    if (act === 'seatsundo') {
      S.seats = null;
      Settings.order = autoSeats();
      const f = $('.found', pane);
      f && f.remove();
      T.resize();
    }
    box && box._layout && box._layout(false);
  }

  /* ================================================================ the settings window side (mouse) */
  Settings.renderSide = function (side, p = {}, step = 'settings') {
    if (!side.dataset.built) {
      side.dataset.built = '1';
      const nav = (g) => `<button type="button" class="navrow" data-g="${g.id}">${g.id === 'account' ? person(D.you, 26) : `<span class="sq" style="--c:${g.tint}">${icon(g.icon, 16, 2)}</span>`}${g.label}</button>`;
      side.innerHTML = `${searchField('sm')}
        <button type="button" class="navrow" data-g="check"><span class="sq" style="--c:var(--green)">${icon('wave', 16, 2)}</span>Check my mic</button>
        <div class="gap"></div>${D.groups.slice(0, 4).map(nav).join('')}<div class="gap"></div>${D.groups.slice(4).map(nav).join('')}`;
      side.onclick = (e) => {
        const b = e.target.closest('.navrow');
        if (!b) return;
        S.q = '';
        const s = $('.search', side);
        $('input', s).value = '';
        s.removeAttribute('data-has');
        if (b.dataset.g === 'check') T.go('check', {});
        else T.go('group', { g: b.dataset.g });
      };
      wireSearch($('.search', side), (q) => {
        const top = T.current();
        if (q && top.step === 'results') return Steps.results.update(q);
        if (q) return T.go('results', { q });
        T.go('group', { g: 'voice' });
      });
    }
    const cur = step === 'results' || (step === 'settings' && S.q) ? '' : step === 'check' ? 'check' : p.g || 'voice';
    $$('.navrow', side).forEach((n) => n.setAttribute('aria-current', String(n.dataset.g === cur)));
  };

  /* ================================================================ Steps */
  const label = (g) => D.groupOf(g)?.label || 'Settings';
  Steps.settings = {
    kind: 'settings',
    title: () => (T.mode() === 'window' ? (S.q ? 'Search' : 'My voice') : 'Settings'),
    render(pane) {
      if (T.mode() === 'window') {
        if (S.q) { pane.innerHTML = `<div class="st-res">${resultsHTML(S.q)}</div>`; pane.onclick = (e) => { const b = e.target.closest('[data-go]'); b && goFrom(b); }; return; }
        pane.innerHTML = pageHTML('voice');
        return wirePage(pane, 'voice');
      }
      pane.innerHTML = `<div class="st-home"><div class="st-sticky">${searchField()}</div><div class="st-body">${S.q ? resultsHTML(S.q) : groupsHTML()}</div></div>`;
      wireSearch($('.search', pane), (q) => {
        const body = $('.st-body', pane);
        body.innerHTML = q ? resultsHTML(q) : groupsHTML();
        if (!C.RM() && !C.still()) body.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 160 });
        T.resize();
      });
      pane.onclick = (e) => { const b = e.target.closest('[data-go]'); b && goFrom(b); };
    },
  };
  Steps.results = {
    kind: 'settings',
    title: 'Search',
    render(pane, p) {
      pane.innerHTML = `<div class="st-res">${resultsHTML(p.q || S.q || '')}</div>`;
      pane.onclick = (e) => { const b = e.target.closest('[data-go]'); b && goFrom(b); };
    },
    update(q) {
      const pane = $('.tray-pane:not(.out)');
      if (pane) $('.st-res', pane).innerHTML = resultsHTML(q);
    },
  };
  Steps.group = {
    kind: 'settings',
    title: (p) => label(p.g),
    render(pane, p) {
      pane.innerHTML = pageHTML(p.g);
      wirePage(pane, p.g);
    },
    after(pane, p) {
      if (!p.hl) return;
      const t = $(`[data-id="${p.hl}"]`, pane);
      if (!t) return;
      const go = () => {
        pane.scrollTop = Math.max(0, t.offsetTop - 72);
        t.setAttribute('data-lit', '');
        if (!C.still()) setTimeout(() => t.removeAttribute('data-lit'), 1600);
      };
      C.still() ? go() : setTimeout(go, 240);
    },
  };

  /* ---------- the mic check, as a settings step: one ring, five seconds, one line of result ---------- */
  let before = null;
  Steps.check = {
    kind: 'settings',
    title: 'Check my mic',
    render(pane, p) {
      const L = 2 * Math.PI * 56;
      const done = p.done || S.checkStep === 'done';
      const prog = S.still && !done ? 0.42 : 0;
      pane.innerHTML = `<div class="mcheck" ${done ? 'data-done' : ''} aria-live="polite">
        <div class="ring big"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="trk" cx="60" cy="60" r="56"/><circle class="prg" cx="60" cy="60" r="56" stroke-dasharray="${L}" stroke-dashoffset="${L * (1 - prog)}"/></svg>${person(D.you, 72)}</div>
        <div class="ask"><p class="k">Talk like in a match</p><p class="q">“Rush B, flash long”</p><p class="note"><span class="secs num">${S.still ? '3 s' : '5 s'}</span>. It listens to you and to the room.</p></div>
        <div class="res"><span class="sq lg" style="--c:var(--good)">${icon('check', 20, 2.4)}</span><p class="t">Tuned for a loud room<small>Max filter, Only my voice on, the gate at ${dB(PLACES.loud.gate)}</small></p>
          <div class="btnrow"><button type="button" class="btn quiet small" data-act="undo">Undo</button><button type="button" class="btn small" data-act="done">Done</button></div></div>
      </div>`;
      pane.onclick = (e) => {
        const a = e.target.closest('[data-act]');
        if (!a) return;
        if (a.dataset.act === 'undo') { if (before) Object.assign(App.settings, before); C.notice(`Back to ${PLACES[App.settings.place]?.label || 'your settings'}`); }
        T.mode() === 'window' ? T.go('group', { g: 'voice' }) : T.back();
      };
    },
    after(pane) {
      const box = $('.mcheck', pane);
      if (!box || box.hasAttribute('data-done') || C.still()) return;
      const prg = $('.prg', box), pc = $('.ring .pc', box), secs = $('.secs', box);
      const L = 2 * Math.PI * 56, t0 = performance.now() + 600;
      const tick = (now) => {
        if (!box.isConnected) return;
        const p = clamp((now - t0) / 5000, 0, 1);
        prg.style.strokeDashoffset = String(L * (1 - p));
        const lvl = p > 0 && Math.sin(now / 260) > -0.5 ? 0.45 + 0.55 * Math.abs(Math.sin(now / 95)) : 0;
        prg.style.strokeWidth = (3.5 + lvl * 3).toFixed(2); // the ring is the level: it fills with time, thickens with your voice
        secs.textContent = p > 0 ? `${Math.max(1, Math.ceil(5 - p * 5))} s` : '5 s';
        if (p < 1) return requestAnimationFrame(tick);
        before = { ...App.settings };
        App.applyPlace('loud');
        prg.style.strokeWidth = '';
        box.setAttribute('data-done', '');
        if (!C.RM()) $$('.res > *', box).forEach((x, i) => x.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 40 + i * 50, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' }));
        T.resize();
      };
      requestAnimationFrame(tick);
    },
  };

  /* ---------- invite: the word is the hero ---------- */
  function qrSVG(text) {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" aria-hidden="true"><path d="${d}" fill="currentColor"/></svg>`;
  }
  Steps.invite = {
    title: 'Invite',
    render(pane) {
      const url = `https://${D.host}/r/${D.room.word}`;
      pane.innerHTML = `<div class="invite">
        <p class="host">${D.host}/r/</p>
        <div class="inv-word"><span class="w">${D.room.word}</span><span class="say">Say it out loud. Friends type it on Callout.</span></div>
        <div class="inv-acts"><button type="button" class="btn" data-act="copylink"><span class="lab"><span>${icon('copy', 20)}Copy link</span><span>${icon('check', 20, 2.4)}Copied</span></span></button><button type="button" class="btn quiet" data-act="share" aria-label="Share">${icon('share', 20)}</button></div>
        <button type="button" class="qr" style="color:color-mix(in srgb, ${D.room.color} 62%, #000)" aria-label="QR code for ${url}" data-act="qrbig">${qrSVG(url)}</button>
        <button type="button" class="tbtn dim" data-act="changeword">Change the word</button>
      </div>`;
      pane.onclick = (e) => {
        const a = e.target.closest('[data-act]');
        if (!a) return;
        if (a.dataset.act === 'copylink') {
          navigator.clipboard?.writeText(url).catch(() => {});
          a.setAttribute('data-done', '');
          clearTimeout(a._t);
          a._t = setTimeout(() => a.removeAttribute('data-done'), 1600);
        }
        if (a.dataset.act === 'share') navigator.share ? navigator.share({ title: 'Callout', url }).catch(() => {}) : C.notice('Share opens the phone’s share sheet');
        if (a.dataset.act === 'changeword') C.notice('Pick another word, like squad-of-tash');
      };
    },
  };

  /* ---------- a person: quick words, their volume, mute for me, their seat ---------- */
  Steps.person = {
    title: () => '',
    render(pane, p) {
      const id = p.id, you = id === 'you', who = D.byId(id);
      const pr = (App.peerPrefs[id] ||= { vol: 0.5, mute: false, sounds: false, prio: false });
      const live = you ? S.youTalk && !S.muted : R.talking(id);
      const status = you ? (S.deaf ? 'Deafened' : S.muted ? 'Muted' : 'In Billz') : id === S.mutedPeer ? 'Muted' : live ? 'Talking' : 'In Billz';
      const head = `<div class="who-head">${person(who, 56, { live })}<div><h3>${you ? 'You' : esc(who.name)}</h3><p>${status}</p></div></div>`;
      if (you) {
        pane.innerHTML = `<div class="st-page">${head}
          <div class="stack">${UI.swRow('away', 'Away', 'Mutes you and tells the others you stepped out', S.away)}
          <button type="button" class="row" data-act="gs" data-g="voice"><span class="sq" style="--c:var(--blue)">${icon('mic', 18, 2)}</span><span class="lbl">My voice<small>${PLACES[App.settings.place]?.label || 'Your own settings'}</small></span>${chev}</button>
          <button type="button" class="row" data-act="gcheck"><span class="sq" style="--c:var(--green)">${icon('wave', 18, 2)}</span><span class="lbl">Check my mic<small>5 seconds</small></span>${chev}</button></div></div>`;
      } else {
        pane.innerHTML = `<div class="st-page">${head}
          ${sec('Quick words', `<div class="wordrow">${D.words.map((w) => `<button type="button" data-w="${w}">${w}</button>`).join('')}</div>`, 'Everyone sees it')}
          <div class="stack">${UI.slider('pvol', pr.vol, 'Volume', (v) => Math.round(v * 200) + '%')}
            ${UI.swRow('pmute', 'Mute for me', 'Only you stop hearing them', pr.mute)}
            ${UI.swRow('psounds', 'Mute their sounds', 'Their soundboard and voice changer', pr.sounds)}
            ${UI.swRow('prio', 'Priority', 'Others get quieter while they talk', pr.prio)}</div>
          <div class="stack">
            <button type="button" class="row" data-act="gs" data-g="hear" data-hl="positions"><span class="lbl">Seat<small>${Settings.seatOf(id)}</small></span>${chev}</button>
            <button type="button" class="row" data-act="conn" aria-expanded="false"><span class="lbl">Connection</span><span class="val">Good, 28 ms</span><span class="chev turn">${icon('chevd', 18)}</span></button>
            <div class="card" data-conn hidden><div class="kv"><span>Round trip</span><span class="num">28 ms</span></div><div class="kv"><span>Lost</span><span class="num">0.2%</span></div><div class="kv"><span>Their filter</span><span>Max</span></div></div>
          </div></div>`;
      }
      UI.wireSliders(pane, (k, v) => (pr.vol = v));
      pane.onclick = (e) => {
        const w = e.target.closest('[data-w]');
        if (w) {
          T.close();
          setTimeout(() => R.react(id, w.dataset.w, 'you'), C.still() ? 0 : 140);
          return Chat.push({ kind: 'word', from: 'you', to: id, word: w.dataset.w });
        }
        const sw = e.target.closest('[data-sw]');
        if (sw) {
          const on = sw.getAttribute('aria-checked') !== 'true';
          sw.setAttribute('aria-checked', String(on));
          if (sw.dataset.sw === 'pmute') { pr.mute = on; S.mutedPeer = on ? id : S.mutedPeer === id ? null : S.mutedPeer; R.layout(); }
          if (sw.dataset.sw === 'psounds') pr.sounds = on;
          if (sw.dataset.sw === 'prio') pr.prio = on;
          if (sw.dataset.sw === 'away') { S.away = on; S.muted = on; R.refreshDock(); R.layout(); }
          return;
        }
        const a = e.target.closest('[data-act]');
        if (!a) return;
        if (a.dataset.act === 'gs') return App.openSettings(a.dataset.g, a.dataset.hl);
        if (a.dataset.act === 'gcheck') return App.openSettings('check');
        if (a.dataset.act === 'conn') {
          const open = a.getAttribute('aria-expanded') !== 'true';
          a.setAttribute('aria-expanded', String(open));
          $('[data-conn]', pane).hidden = !open;
          T.resize();
        }
      };
    },
  };

  /* ---------- channels: where everyone is ---------- */
  Steps.channels = {
    title: 'Channels',
    render(pane) {
      const faces = R.people().slice(0, 5).map((p) => person(p, 22)).join('');
      pane.innerHTML = `<div class="stack">
        <button type="button" class="row big" aria-current="true"><span class="sq lg" style="--c:${D.room.color}">${glyph(D.room.glyph, 20)}</span><span class="lbl">${D.room.channel}<small>${S.n === 1 ? 'Just you' : S.n + ' here'}</small></span><span class="faces">${faces}</span></button>
        <button type="button" class="row big"><span class="sq lg graphite" style="--c:var(--graphite)">${glyph('ghost', 20)}</span><span class="lbl">Retake practice<small>Empty</small></span></button>
        <button type="button" class="row"><span class="lbl dim">${icon('plus', 18, 2)} New channel</span></button>
      </div>`;
      pane.onclick = (e) => e.target.closest('.row:not([aria-current])') && C.notice('Moves you, same as today');
    },
  };

  /* ---------- sounds: Replay, the board, your voice ---------- */
  const Screens = (window.Screens = {});
  const fxAside = () => { const v = D.voices.find((x) => x.id === App.settings.voiceFx); return v.ms ? `${v.label} adds ${v.ms} ms` : 'Adds no delay'; };
  Screens.soundsHTML = () => `
    <div class="tiles">
      <button type="button" class="tile replay" data-snd="replay"><span class="sq lg" style="--c:var(--indigo)">${icon('replay', 20, 2)}</span><span>Replay<small>The last 8 seconds of talk, for everyone</small></span><kbd class="k">R</kbd></button>
      ${D.sounds.map((s) => `<button type="button" class="tile" data-snd="${s.id}" style="--c:${s.color}"><span class="sq${s.color.includes('graphite') ? ' graphite' : ''}" style="--c:${s.color}">${icon(s.id, 18, 2)}</span>${s.label}</button>`).join('')}
    </div>
    ${sec('Your voice', `<div class="voices" role="radiogroup" aria-label="Voice changer">${D.voices.map((v) => `<button type="button" class="voice" role="radio" data-fx="${v.id}" aria-checked="${App.settings.voiceFx === v.id}"><span class="vc">${C.voice(v.id, 24)}</span>${v.label}</button>`).join('')}</div>`, `<span data-fx-aside>${fxAside()}</span>`)}
    ${UI.slider('soundvol', App.settings.soundvol, 'Sound volume', pct)}`;
  Screens.wireSounds = (root) => {
    UI.wireSliders(root, (k, v) => (App.settings[k] = v));
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-snd]');
      if (t) {
        if (t.dataset.snd === 'replay') return App.replay();
        ripple(t, e);
        if (W.wide()) R.react('you', D.sounds.find((s) => s.id === t.dataset.snd).label, 'you');
        return;
      }
      const v = e.target.closest('[data-fx]');
      if (v) {
        App.settings.voiceFx = v.dataset.fx;
        $$('[data-fx]', root).forEach((x) => x.setAttribute('aria-checked', String(x === v)));
        const a = $('[data-fx-aside]', root);
        if (a) a.textContent = fxAside();
      }
    });
  };
  function ripple(t, e) {
    if (C.RM() || C.still()) return;
    const r = t.getBoundingClientRect();
    const d = Math.hypot(r.width, r.height) * 2;
    const x = (e.clientX || r.left + r.width / 2) - r.left, y = (e.clientY || r.top + r.height / 2) - r.top;
    const n = el(`<span class="ripple" style="left:${x}px;top:${y}px;width:${d}px;height:${d}px;color:${t.style.getPropertyValue('--c')}"></span>`);
    t.append(n);
    n.animate([{ transform: 'scale(.05)', opacity: 0.32 }, { transform: 'scale(1)', opacity: 0 }], { duration: 650, easing: 'cubic-bezier(.23,1,.32,1)' }).onfinish = () => n.remove();
  }
  Steps.sounds = {
    title: 'Sounds',
    render(pane) {
      pane.innerHTML = `<div class="sounds">${Screens.soundsHTML()}</div>`;
      Screens.wireSounds(pane);
    },
  };

  /* ---------- chat: a tall sheet that leaves the room's top in view ---------- */
  Steps.chat = {
    title: 'Chat',
    fill: true,
    fillH: () => Math.max(300, innerHeight * 0.74 - 64),
    render(pane) { Chat.mount(pane); },
    leave() { Chat.unmount(); },
  };
})();
