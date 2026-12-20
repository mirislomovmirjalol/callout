/* Callout room v2 prototype: chat and the side panel. Sending is optimistic: the message is drawn in its final place
   at once, and only its opacity and a small mark change when the (simulated) server answers. Exposes Chat and Panel. */
(function () {
  const { $, $$, el, esc, icon, person } = C;
  const Chat = (window.Chat = {});
  let host = null; // the .chat element on screen (side panel or tray)
  let nextId = 100;
  const now = () => new Date().toTimeString().slice(0, 5);

  Chat.mount = function (container) {
    container.innerHTML = `<div class="chat">
      <div class="msgs" role="log" aria-live="polite" aria-label="Messages" tabindex="0"></div>
      <form class="composer" autocomplete="off">
        <div class="menu" role="menu" aria-label="Play in the chat">
          <button type="button" role="menuitem" data-m="poll"><span class="sq" style="--c:var(--blue)">${icon('poll', 18, 2)}</span>Poll: eco or force?</button>
          <button type="button" role="menuitem" data-m="pick"><span class="sq" style="--c:var(--orange)">${icon('pick', 18, 2)}</span>Pick a player</button>
          <button type="button" role="menuitem" data-m="coin"><span class="sq" style="--c:var(--gold)">${icon('coin', 18, 2)}</span>Flip a coin</button>
        </div>
        <button type="button" class="ibtn plus" aria-label="Poll, pick a player, flip a coin" aria-haspopup="menu">${icon('plus', 22, 2)}</button>
        <label class="field"><input enterkeyhint="send" maxlength="500" placeholder="Message" aria-label="Message"><button type="submit" class="send" aria-label="Send">${icon('send', 18, 2.2)}</button></label>
      </form>
    </div>`;
    host = $('.chat', container);
    S.unread = 0;
    R.refreshDock();
    render();
    wire();
  };
  Chat.unmount = () => (host = null);
  Chat.visible = () => !!(host && host.isConnected);

  function wire() {
    const form = $('.composer', host), input = $('input', form), field = $('.field', form), menu = $('.menu', form);
    input.value = S.draft || '';
    field.toggleAttribute('data-has', !!input.value.trim());
    input.oninput = () => { S.draft = input.value; field.toggleAttribute('data-has', !!input.value.trim()); };
    form.onsubmit = (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      S.draft = '';
      field.removeAttribute('data-has');
      Chat.send(text);
      input.focus();
    };
    $('.plus', form).onclick = () => menu.classList.toggle('show');
    menu.onclick = (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      menu.classList.remove('show');
      if (b.dataset.m === 'poll') Chat.push({ kind: 'poll', from: 'you', q: 'Eco or force?', left: 15, total: 15, options: [{ label: 'Eco', votes: [] }, { label: 'Force', votes: [] }] });
      if (b.dataset.m === 'coin') Chat.push({ kind: 'coin', from: 'you', side: Math.random() < 0.5 ? 'CT' : 'T' });
      if (b.dataset.m === 'pick') { App.closeTrayIfSheet(); setTimeout(() => R.pick(), 260); }
    };
    host.onclick = (e) => {
      const opt = e.target.closest('.opt');
      if (opt) return vote(+opt.closest('.poll').dataset.id, +opt.dataset.i);
      const bad = e.target.closest('[data-state=failed], .retry');
      if (bad) return retry(+bad.closest('[data-id]').dataset.id);
    };
  }

  /* ---------- drawing ---------- */
  function render() {
    if (!host) return;
    const box = $('.msgs', host);
    box.innerHTML = '';
    let group = null;
    for (const m of S.msgs) {
      const kind = m.kind || (m.from === 'you' ? 'mine' : 'text');
      if (group && group.kind === kind && group.from === m.from && (kind === 'text' || kind === 'mine')) {
        group.node.append(line(m));
        continue;
      }
      const node = block(m, kind);
      box.append(node);
      group = { kind, from: m.from, node: kind === 'text' ? node : kind === 'mine' ? node : null };
    }
    box.scrollTop = box.scrollHeight;
  }
  function line(m) {
    if (m.from === 'you') return bubble(m);
    return el(`<p class="tx">${esc(m.text)}</p>`);
  }
  function bubble(m) {
    const mark = m.state === 'failed' ? icon('info', 16, 2) : icon('crickets', 14, 2);
    return el(`<div class="bub" data-id="${m.id}" data-state="${m.state || 'sent'}"><span class="st" aria-hidden="true">${mark}</span>${esc(m.text)}${m.state === 'sending' ? '<span class="sr">Sending</span>' : ''}</div>`);
  }
  function block(m, kind) {
    const p = D.byId(m.from);
    if (kind === 'text') {
      const n = el(`<div class="mg">${person(p, 28)}<p class="who">${esc(p.name)}<time>${m.at}</time></p></div>`);
      n.append(line(m));
      return n;
    }
    if (kind === 'mine') {
      const n = el(`<div class="mine"></div>`);
      n.append(bubble(m));
      if (m.state === 'failed') n.append(el(`<button class="retry" data-id="${m.id}">Not sent. Tap to retry</button>`));
      return n;
    }
    if (kind === 'word') {
      const to = D.byId(m.to);
      return el(`<p class="sys">${person(p, 18)}<b>${m.from === 'you' ? 'You' : esc(p.name)}</b> to <b>${m.to === 'you' ? 'you' : esc(to.name)}</b><span class="w">${esc(m.word)}</span></p>`);
    }
    if (kind === 'pick') {
      const who = D.byId(m.picked);
      return el(`<p class="sys">${icon('pick', 16, 2)}${esc(m.q)} ${person(who, 18)}<b>${m.picked === 'you' ? 'You' : esc(who.name)}</b></p>`);
    }
    if (kind === 'coin') return el(`<p class="sys">${icon('coin', 16, 2)}Coin flip: <b>${m.side === 'CT' ? 'CT side' : 'T side'}</b></p>`);
    if (kind === 'replay') {
      return el(`<div class="moment"><span class="sq lg" style="--c:var(--indigo)">${icon('replay', 20, 2)}</span><p>${esc(p.name)} replayed that <span>${m.secs} s, for everyone</span></p>
        <svg class="wv" viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true"><path d="M0 10 C20 10 24 10 30 9 S40 3 46 10 S56 17 62 10 S70 5 76 10 S88 14 94 10 S104 2 112 10 S124 16 132 10 S142 7 150 10 S170 10 200 10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></div>`);
    }
    if (kind === 'poll') return poll(m);
    return el('<p></p>');
  }
  function poll(m) {
    const closed = m.left <= 0;
    const max = Math.max(...m.options.map((o) => o.votes.length));
    const L = 2 * Math.PI * 11;
    const p = D.byId(m.from);
    return el(`<div class="poll" data-id="${m.id}" role="group" aria-label="Poll: ${esc(m.q)}">
      <div class="poll-h">${person(p, 22)}<span class="by">${m.from === 'you' ? 'You ask' : esc(p.name) + ' asks'}</span>
        <span class="tmr num" aria-label="${closed ? 'Closed' : m.left + ' seconds left'}"><svg viewBox="0 0 28 28"><circle cx="14" cy="14" r="11" stroke="var(--tile-3)"/><circle class="t" cx="14" cy="14" r="11" stroke="var(--fg)" stroke-linecap="round" stroke-dasharray="${L}" stroke-dashoffset="${L * (1 - m.left / m.total)}"/></svg>${closed ? icon('check', 14, 2.4) : m.left}</span></div>
      <p class="poll-q">${esc(m.q)}</p>
      ${m.options.map((o, i) => {
        const on = closed ? o.votes.length === max && max > 0 : o.votes.includes('you');
        return `<button class="opt" data-i="${i}" aria-pressed="${on}" ${closed ? 'disabled' : ''}><span class="lb">${esc(o.label)}</span><span class="vs">${o.votes.map((v) => person(D.byId(v), 20)).join('')}</span><span class="n num">${o.votes.length}</span></button>`;
      }).join('')}
    </div>`);
  }

  /* ---------- sending: optimistic ---------- */
  Chat.send = function (text) {
    const m = { id: nextId++, from: 'you', text, at: now(), state: 'sending' };
    S.msgs.push(m);
    appendLive(m, true);
    confirm(m);
  };
  function confirm(m) {
    const fail = /fail/i.test(m.text) || Math.random() < 0.06;
    setTimeout(() => {
      m.state = fail ? 'failed' : 'sent';
      const b = host && $(`.bub[data-id="${m.id}"]`, host);
      if (!b) return;
      b.dataset.state = m.state;
      $('.st', b).innerHTML = fail ? icon('info', 16, 2) : icon('crickets', 14, 2);
      $('.sr', b)?.remove();
      if (fail) b.parentElement.append(el(`<button class="retry" data-id="${m.id}">Not sent. Tap to retry</button>`));
      if (!fail && Math.random() < 0.5) setTimeout(() => Chat.incoming(), 1400 + Math.random() * 1600);
    }, 280 + Math.random() * 700);
  }
  function retry(id) {
    const m = S.msgs.find((x) => x.id === id);
    if (!m || m.state !== 'failed') return;
    m.state = 'sending';
    m.text = m.text.replace(/fail/gi, '').trim() || m.text;
    const b = $(`.bub[data-id="${id}"]`, host);
    if (b) {
      b.dataset.state = 'sending';
      $('.st', b).innerHTML = icon('crickets', 14, 2);
      b.parentElement.querySelector(`.retry[data-id="${id}"]`)?.remove();
    }
    confirm(m);
  }
  /** Append without redrawing the list, so nothing else moves. */
  function appendLive(m, mine) {
    if (!host) return;
    const box = $('.msgs', host);
    const lastBlock = box.lastElementChild;
    let node;
    if (mine && lastBlock?.classList.contains('mine')) {
      node = bubble(m);
      const retryBtn = lastBlock.querySelector('.retry:last-child');
      if (retryBtn && retryBtn === lastBlock.lastElementChild) {
        const fresh = el('<div class="mine"></div>');
        fresh.append(node);
        box.append(fresh);
      } else lastBlock.append(node);
    } else if (!mine && !m.kind && lastBlock?.classList.contains('mg') && lastBlock.dataset.from === m.from) {
      node = line(m);
      lastBlock.append(node);
    } else {
      node = block(m, m.kind || (mine ? 'mine' : 'text'));
      if (!m.kind && !mine) node.dataset.from = m.from;
      box.append(node);
    }
    if (!C.still()) {
      const target = node.classList.contains('mine') ? node.firstElementChild : node;
      target.classList.add(mine ? 'new' : 'new');
      if (!mine && !node.classList.contains('mg')) node.classList.add('mg-new');
    }
    box.scrollTo({ top: box.scrollHeight, behavior: C.RM() || C.still() ? 'auto' : 'smooth' });
  }

  /** Anything new in the chat: a reply, a poll, a quick word, a pick. */
  Chat.push = function (m) {
    m.id = m.id || nextId++;
    m.at = m.at || now();
    S.msgs.push(m);
    if (Chat.visible()) appendLive(m, m.from === 'you' && !m.kind);
    else if (!m.kind && m.from !== 'you') { S.unread = (S.unread || 0) + 1; R.refreshDock(); R.peek(m); }
    if (m.kind === 'poll' && !S.still) runPoll(m);
  };
  Chat.incoming = function () {
    const who = R.people().filter((p) => p.id !== 'you');
    if (!who.length) return;
    const p = who[Math.floor(Math.random() * who.length)];
    Chat.push({ from: p.id, text: D.replies[Math.floor(Math.random() * D.replies.length)] });
    if (Math.random() < 0.3) setTimeout(() => R.react('you', D.words[Math.floor(Math.random() * 4)], p.id), 600);
  };

  /* ---------- the poll: your vote shows at once; the others' come in; it closes by itself ---------- */
  function vote(id, i) {
    const m = S.msgs.find((x) => x.id === id);
    if (!m || m.left <= 0) return;
    m.options.forEach((o) => (o.votes = o.votes.filter((v) => v !== 'you')));
    m.options[i].votes.push('you');
    redrawPoll(m, true);
  }
  function redrawPoll(m, popYou) {
    const old = host && $(`.poll[data-id="${m.id}"]`, host);
    if (!old) return;
    const nu = poll(m);
    old.replaceWith(nu);
    if (popYou && !C.RM()) {
      const mine = $$('.opt[aria-pressed=true] .vs .pc', nu).pop();
      mine && mine.animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: 'linear(0, 0.05 2.4%, 0.179 4.9%, 0.335 7.3%, 0.512 9.8%, 0.669 12.2%, 0.805 14.6%, 0.921 17.1%, 1.002 19.5%, 1.06 22%, 1.09 24.4%, 1.103 26.8%, 1.103 29.3%, 1.093 31.7%, 1.078 34.1%, 1.026 41.5%, 1.013 43.9%, 1.003 46.3%, 0.996 48.8%, 0.992 51.2%, 0.989 56.1%, 1)' });
    }
  }
  function runPoll(m) {
    const voters = R.people().map((p) => p.id).filter((v) => v !== 'you' && v !== m.from);
    if (m.from !== 'you') voters.unshift(m.from);
    const timer = setInterval(() => {
      m.left -= 1;
      if (voters.length && Math.random() < 0.45) {
        const v = voters.shift();
        m.options[Math.random() < 0.6 ? 0 : 1].votes.push(v);
      }
      redrawPoll(m);
      if (m.left <= 0) clearInterval(timer);
    }, 1000);
  }

  /* ---------- the side panel (wide): Chat and Sounds, and it can always be closed ---------- */
  const Panel = (window.Panel = {});
  Panel.render = function () {
    const p = $('.panel');
    if (!p) return;
    const tab = S.panel || 'chat';
    p.innerHTML = `<div class="panel-head">${UI.seg('ptab', [['chat', 'Chat'], ['sounds', 'Sounds']], tab)}<span style="flex:1"></span><button class="ibtn" data-act="closepanel" aria-label="Close panel">${icon('x', 18, 2)}</button></div><div class="panel-body"></div>`;
    const body = $('.panel-body', p);
    if (tab === 'chat') Chat.mount(body);
    else { Chat.unmount(); body.innerHTML = `<div class="sounds">${Screens.soundsHTML()}</div>`; Screens.wireSounds(body); }
    UI.wireSeg(p, (k, v) => { S.panel = v; Panel.render(); R.refreshDock(); });
    p.onclick = (e) => { const b = e.target.closest('[data-act=closepanel]'); if (b) App.act('closepanel'); };
  };
})();
