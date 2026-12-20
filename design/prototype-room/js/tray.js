/* Callout room v2 prototype: the one tray (SPEC.md principle 2). Every step morphs inside it: the height moves on the
   resize spring, the old content fades up and out while the new one rises in. Shapes by screen:
     sheet  touch: floats 8 px from the edges, drag down to close        side  phone on its side: from the trailing edge
     card   mouse: a small dialog in the middle                          window  mouse, settings: groups left, page right
     pop    mouse, a person: grows out of their circle
   Exposes window.T and the step registry window.Steps. */
(function () {
  const { $, el, esc, icon, Spring, RESIZE, OPEN, clamp } = C;
  const T = (window.T = {});
  window.Steps = {};
  let tray, stage, scrim, titleEl, side;
  const stack = []; // [{step, params}]
  let mode = 'sheet', opener = null, hSpring = null, ySpring = null;

  T.init = function () {
    tray = $('.tray'); stage = $('.tray-stage', tray); scrim = $('.scrim'); titleEl = $('.tray-head h2', tray); side = $('.win-side', tray);
    $('.tray-close', tray).onclick = () => T.close();
    $('.tray-back', tray).onclick = () => T.back();
    scrim.onclick = () => T.close();
    tray.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        const q = e.target.closest?.('.search input');
        if (q && q.value) { e.preventDefault(); q.value = ''; q.dispatchEvent(new Event('input')); return; } // first Esc clears the search
        C.instant(); // a key: the tray steps back or closes with no motion
        stack.length > 1 && mode !== 'window' ? T.back() : T.close();
      }
      if (e.key === 'Tab') trapFocus(e);
    });
    hSpring = new Spring(0, { ...RESIZE, eps: 0.3 });
    hSpring.on = (v) => (stage.style.height = v + 'px');
    ySpring = new Spring(0, { ...OPEN, eps: 0.3 });
    ySpring.on = (v) => (tray.style.transform = axis() === 'x' ? `translateX(${v}px)` : `translateY(${v}px)`);
    dragToClose();
    window.addEventListener('resize', () => T.isOpen() && T.refit());
  };
  let closing = false;
  T.isOpen = () => tray.classList.contains('show') && !closing;
  T.current = () => stack[stack.length - 1];
  T.mode = () => mode;
  const axis = () => (mode === 'side' ? 'x' : 'y');

  function modeFor(step) {
    const s = Steps[step];
    if (W.input() === 'mouse') return s.kind === 'settings' ? 'window' : step === 'person' ? 'pop' : 'card';
    return W.layout() === 'side' ? 'side' : 'sheet';
  }

  T.open = function (step, params = {}, opts = {}) {
    if (closing) hardClose(); // opened again while it was leaving: start clean
    const was = T.isOpen();
    const m = modeFor(step);
    if (was && m === mode && !opts.fresh) return T.go(step, params, true);
    if (was) hardClose();
    opener = opts.anchor || document.activeElement;
    mode = m;
    stack.length = 0;
    stack.push({ step, params });
    tray.dataset.mode = mode;
    tray.dataset.depth = '1';
    tray.style.left = tray.style.top = tray.style.transformOrigin = ''; // a popover's place must not follow the next shape
    tray.toggleAttribute('data-edge', mode === 'sheet' && !!opts.edge);
    tray.classList.add('show');
    tray.style.transform = '';
    tray.style.opacity = '';
    side.hidden = mode !== 'window';
    if (mode === 'window') Settings.renderSide(side, params, step);
    show(step, params, false);
    scrim.classList.toggle('show', mode !== 'pop');
    if (mode === 'pop') place(opts.anchor);
    // Arrive.
    if (C.still() || C.kb()) { ySpring.set(0); return focusIn(); }
    if (C.RM()) { tray.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 }); return focusIn(); }
    if (mode === 'sheet' || mode === 'side') {
      const off = (mode === 'side' ? tray.offsetWidth + 16 : tray.offsetHeight + 16);
      ySpring.set(off);
      ySpring.to(0, { ...OPEN });
    } else {
      tray.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.23,1,.32,1)' });
    }
    focusIn();
  };

  /** The next step inside the same tray. `replace` keeps the depth (opening something else while it is open). */
  T.go = function (step, params = {}, replace) {
    if (!T.isOpen()) return T.open(step, params);
    if (mode === 'window' && Steps[step].kind === 'settings') {
      stack[stack.length - 1] = { step, params };
      Settings.renderSide(side, params, step);
      return show(step, params, true);
    }
    if (replace) stack[stack.length - 1] = { step, params };
    else stack.push({ step, params });
    tray.dataset.depth = String(Math.min(2, stack.length));
    show(step, params, true);
  };
  T.back = function () {
    if (stack.length < 2) return T.close();
    stack.pop();
    tray.dataset.depth = String(Math.min(2, stack.length));
    const top = stack[stack.length - 1];
    show(top.step, top.params, true, true);
  };

  T.close = function () {
    if (!T.isOpen()) return;
    const leaving = stack[stack.length - 1];
    closing = true;
    scrim.classList.remove('show');
    const done = () => { hardClose(); Steps[leaving?.step]?.leave?.(); opener && opener.focus?.({ preventScroll: true }); };
    if (C.still() || C.RM() || C.kb()) return done();
    if (mode === 'sheet' || mode === 'side') {
      const from = ySpring.x;
      const to = mode === 'side' ? tray.offsetWidth + 24 : tray.offsetHeight + 24;
      tray.animate([{ transform: `${axis() === 'x' ? 'translateX' : 'translateY'}(${from}px)` }, { transform: `${axis() === 'x' ? 'translateX' : 'translateY'}(${to}px)` }], { duration: 240, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'forwards' }).onfinish = done;
    } else {
      tray.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.98)' }], { duration: 140, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'forwards' }).onfinish = done;
    }
  };
  /** Gone at once, no motion: a new address, or leaving the room. */
  T.reset = function () {
    scrim.classList.remove('show');
    if (tray.classList.contains('show')) hardClose();
  };
  function hardClose() {
    closing = false;
    tray.getAnimations().forEach((a) => a.cancel());
    tray.classList.remove('show');
    tray.style.transform = '';
    stage.innerHTML = '';
    stage.style.height = '';
    stack.length = 0;
    side.innerHTML = '';
    delete side.dataset.built;
    Chat.unmount();
  }

  /* ---------- content: crossfade over each other while the height moves ---------- */
  function show(step, params, morph, back) {
    const s = Steps[step];
    const title = typeof s.title === 'function' ? s.title(params) : s.title;
    setTitle(title, morph);
    tray.setAttribute('aria-label', title || 'Panel');
    const old = stage.querySelector('.tray-pane:not(.out)');
    const pane = el(`<div class="tray-pane${s.fill ? ' fill' : ''}" data-step="${step}"></div>`);
    stage.append(pane);
    if (old && old.dataset.step === 'chat' && step !== 'chat') Chat.unmount();
    s.render(pane, params);
    pane.addEventListener('scroll', () => pane.toggleAttribute('data-scrolled', pane.scrollTop > 2), { passive: true });
    const target = targetHeight(pane, s);
    if (!old || !morph || C.still() || C.RM() || C.kb()) {
      old && old.remove();
      if (mode === 'side' || mode === 'window') stage.style.height = '';
      else hSpring.set(target);
      if (old && C.RM() && morph) pane.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
      s.after?.(pane, params);
      return;
    }
    old.classList.add('out');
    old.style.pointerEvents = 'none';
    old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `scale(${back ? 0.98 : 1.02})` }], { duration: 160, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'forwards' }).onfinish = () => old.remove();
    pane.animate([{ opacity: 0, transform: `scale(${back ? 1.02 : 0.96})` }, { opacity: 1, transform: 'none' }], { duration: 220, delay: 40, easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' });
    pane.style.transformOrigin = '50% 0';
    if (mode !== 'side' && mode !== 'window') hSpring.to(target);
    s.after?.(pane, params);
  }
  function setTitle(t, morph) {
    const old = titleEl.firstElementChild;
    if (old && old.textContent === t) return;
    titleEl.innerHTML = `<span>${esc(t || '')}</span>`;
    if (morph && old && !C.still() && !C.kb()) titleEl.firstElementChild.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  }
  function maxStage() {
    const head = $('.tray-head', tray).offsetHeight;
    const cs = getComputedStyle(tray);
    let max = parseFloat(cs.maxHeight);
    if (!isFinite(max)) max = tray.parentElement.clientHeight - 32;
    return Math.max(120, max - head);
  }
  function targetHeight(pane, s) {
    if (mode === 'side' || mode === 'window') return 0;
    const max = maxStage();
    if (s.fill) return Math.min(max, typeof s.fillH === 'function' ? s.fillH() : s.fillH || 620);
    return Math.min(max, pane.scrollHeight);
  }
  T.refit = function () {
    const pane = stage.querySelector('.tray-pane:not(.out)');
    const top = T.current();
    if (!pane || !top) return;
    const nextMode = modeFor(top.step);
    if (nextMode !== mode) {
      // Opening or closing the Duo is just a resize: keep the step, change the shape, no motion.
      const keep = [...stack];
      hardClose();
      T.open(keep[0].step, keep[0].params);
      keep.slice(1).forEach((x) => T.go(x.step, x.params));
      return;
    }
    if (mode !== 'side' && mode !== 'window') hSpring.set(targetHeight(pane, Steps[top.step]));
    if (mode === 'pop') place(opener);
  };
  /** Content changed size inside the same step (a switch revealed more rows). */
  T.resize = function () {
    const pane = stage.querySelector('.tray-pane:not(.out)');
    const top = T.current();
    if (!pane || !top || mode === 'side' || mode === 'window') return;
    hSpring.to(targetHeight(pane, Steps[top.step]));
  };

  /* ---------- a popover beside its circle, always fully on screen ---------- */
  function place(anchor) {
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const W0 = innerWidth, H0 = innerHeight, w = tray.offsetWidth, h = tray.offsetHeight;
    let x = r.right + 16, y = r.top + r.height / 2 - h / 2, ox = '0%';
    if (x + w > W0 - 16) { x = r.left - 16 - w; ox = '100%'; }
    if (x < 16) { x = clamp(r.left + r.width / 2 - w / 2, 16, W0 - w - 16); y = r.bottom + 12; ox = '50%'; }
    y = clamp(y, 16, H0 - h - 16);
    tray.style.left = x + 'px';
    tray.style.top = y + 'px';
    tray.style.transformOrigin = `${ox} ${clamp(r.top + r.height / 2 - y, 0, h)}px`;
  }

  /* ---------- drag down to close (sheet), with the finger's speed; rubber band upward ---------- */
  function dragToClose() {
    let y0 = 0, t0 = 0, last = [], dragging = false;
    const startOk = (e) => mode === 'sheet' && e.pointerType !== 'mouse' && (e.target.closest('.tray-head, .tray-grip') || (e.target.closest('.tray-pane') && !e.target.closest('input, .slider, .seats, .seg, .voices') && e.target.closest('.tray-pane').scrollTop <= 0));
    tray.addEventListener('pointerdown', (e) => {
      if (!startOk(e)) return;
      y0 = e.clientY; t0 = performance.now(); last = [[t0, 0]]; dragging = false;
      const move = (ev) => {
        const dy = ev.clientY - y0;
        if (!dragging && Math.abs(dy) < 8) return;
        if (!dragging && dy < 0 && !ev.target.closest('.tray-head, .tray-grip')) return cleanup();
        dragging = true;
        ySpring.stop?.();
        const y = dy > 0 ? dy : -Math.pow(-dy, 0.7);
        ySpring.set(y);
        last.push([performance.now(), dy]);
        if (last.length > 5) last.shift();
      };
      const up = () => {
        cleanup();
        if (!dragging) return;
        const [ta, ya] = last[0], [tb, yb] = last[last.length - 1];
        const v = (yb - ya) / Math.max(1, tb - ta); // px per ms
        if (yb > tray.offsetHeight / 3 || v > 0.5) T.close();
        else ySpring.to(0, { ...OPEN });
      };
      const cleanup = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    });
  }

  /* ---------- focus stays in the tray while it is open ---------- */
  function focusIn() {
    requestAnimationFrame(() => {
      if (W.input() === 'mouse' || !C.still()) tray.focus({ preventScroll: true });
    });
  }
  function trapFocus(e) {
    const f = [...tray.querySelectorAll('button, input, [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
})();
