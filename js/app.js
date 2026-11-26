/* КОРД-7: сценарий. Вся логика и тексты в core.js, эффекты в fx.js. */
(function () {
  'use strict';

  const K = window.Kord;
  const Fx = window.Fx;
  const C = K.COPY;
  const $ = s => document.querySelector(s);

  const pile = $('#pile');
  const stack = $('#stack');
  const bar = $('#bar');
  const brand = $('#brand');
  const timerEl = $('#timer');
  const soundBtn = $('#soundBtn');
  const quitBtn = $('#quitBtn');
  const slip = $('#slip');
  const voidEl = $('#void');
  const vlines = voidEl.querySelector('.vlines');
  const dot = voidEl.querySelector('.dot');
  const flood = $('#flood');
  const flash = $('#flash');

  const TOTAL_SHEETS = 6;
  let S = null;

  /* Telegram. Его скрипт грузим сами и только когда страницу открыли как мини-приложение:
     обычная ссылка из чата стартует без единого внешнего запроса за скриптами. */
  let tgInactive = false;
  function tgApp() {
    const t = window.Telegram && window.Telegram.WebApp;
    return t && t.platform && t.platform !== 'unknown' ? t : null;
  }
  function telegramName() {
    try {
      const t = tgApp();
      return (t && t.initDataUnsafe && t.initDataUnsafe.user && t.initDataUnsafe.user.first_name) || '';
    } catch (e) { return ''; }
  }
  function setupTelegram() {
    const t = tgApp();
    if (!t) return;
    // каждый вызов отдельно: старые клиенты Telegram бросают исключение на части из них
    const calls = [
      () => t.ready(),
      () => t.expand(),
      () => t.setHeaderColor && t.setHeaderColor('#121815'),
      () => t.setBackgroundColor && t.setBackgroundColor('#121815'),
      () => t.disableVerticalSwipes && t.disableVerticalSwipes(),
      // свёрнутое мини-приложение не всегда меняет document.hidden
      () => t.onEvent && t.onEvent('deactivated', () => { tgInactive = true; visibilityChanged(); }),
      () => t.onEvent && t.onEvent('activated', () => { tgInactive = false; visibilityChanged(); }),
    ];
    for (const call of calls) {
      try { call(); } catch (e) { /* этого метода в клиенте нет */ }
    }
    const field = document.getElementById('subject');
    if (field && !field.value) field.value = K.cleanName(telegramName());
  }
  if (/tgWebApp/.test(location.hash)) {
    const sc = document.createElement('script');
    sc.src = 'https://telegram.org/js/telegram-web-app.js';
    sc.async = true;
    sc.onload = setupTelegram;
    document.head.append(sc);
  }

  /* ---------- мелкие помощники ---------- */
  function h(tag, props, ...kids) {
    const n = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'style') n.style.cssText = v;
        else n.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return n;
  }

  const plainWait = ms => new Promise(r => setTimeout(r, ms));

  /* Прогон сценария (логика в core.js, там же тесты): новый запуск обрывает старый,
     а пока вкладка в фоне или мини-приложение свёрнуто, ожидания не завершаются. */
  const isHidden = () => document.hidden || tgInactive;
  const wakers = new Set();
  function wake() {
    if (isHidden()) return;
    for (const resolve of [...wakers]) resolve();
    wakers.clear();
  }
  const run = K.makeRunner({
    wait: plainWait,
    hidden: isHidden,
    whenVisible: () => new Promise(resolve => { wakers.add(resolve); }),
  });
  const ABORT = run.ABORT;
  const sleep = run.sleep;
  const until = run.until;

  // часы, которые стоят в фоне: время ответа, реакции и рисунка не включает свёрнутую страницу
  const vclock = K.makeVisibleClock(() => performance.now(), isHidden);
  // полоски сроков (Струп, рисунок) встают на паузу вместе со страницей
  const bars = new Set();
  function dropBars() {
    for (const a of bars) {
      try { a.cancel(); } catch (e) { /* уже завершена */ }
    }
    bars.clear();
  }
  function visibilityChanged() {
    vclock.sync();
    for (const a of bars) {
      try { if (isHidden()) a.pause(); else a.play(); } catch (e) { /* анимация уже завершена */ }
    }
    syncMute();
    if (!isHidden() && audioStarted) Fx.audio.init();
    wake();
  }

  // текст, который печатается по букве или пишется ручкой, скринридеру отдаём сразу целиком
  const srEl = $('#sr');
  function announce(text) {
    srEl.textContent = '';
    setTimeout(() => { srEl.textContent = text; }, 40);
  }
  const clicked = btn => new Promise(r => btn.addEventListener('click', () => r(), { once: true }));

  async function typeOn(node, text, speed) {
    const sp = speed || 26;
    announce(text);
    node.setAttribute('aria-hidden', 'true');
    try {
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        node.textContent += ch;
        if (ch !== ' ' && i % 2 === 0) Fx.audio.key();
        await sleep(sp + Math.random() * sp * 0.8 + (/[.,:?]/.test(ch) ? 150 : 0));
      }
    } finally {
      node.removeAttribute('aria-hidden');
    }
  }

  function scrawl(parent, text, css) {
    const n = h('span', {
      class: 'scrawl',
      style: (css || '') + ';--dur:' + Math.max(650, text.length * 58) + 'ms',
      text,
    });
    parent.append(n);
    announce(text);
    Fx.audio.pen();
    setTimeout(() => Fx.audio.pen(), 240);
    return n;
  }

  /* ---------- листы ---------- */
  function sheet(page, cls) {
    return h('article', { class: 'sheet' + (cls ? ' ' + cls : '') },
      h('header', { class: 'sheet-top' },
        h('span', { class: 'furn', text: C.form }),
        h('span', { class: 'furn', text: C.sheet + ' ' + page + ' ' + C.of + ' ' + TOTAL_SHEETS })));
  }

  async function swap(node) {
    const old = pile.querySelector('.sheet:not(.leave)');
    node.classList.add('enter');
    pile.classList.toggle('long', node.classList.contains('report'));
    pile.append(node);
    Fx.audio.paper();
    if (old) {
      old.classList.add('leave');
      setTimeout(() => old.remove(), 650);
    }
    stack.scrollTop = 0;
    void node.offsetWidth;
    node.classList.remove('enter');
    const head = node.querySelector('h1, h2');
    if (head) {
      head.setAttribute('tabindex', '-1');
      head.focus({ preventScroll: true });
    }
    await sleep(old ? 560 : 420);
  }

  const TICK = '<svg class="tick" viewBox="0 0 34 34" aria-hidden="true"><path d="M5 17c3 3 6 7 8 11C17 18 23 9 31 3"/></svg>';
  const CROSS = '<svg class="tick" viewBox="0 0 34 34" aria-hidden="true"><path d="M6 6l22 22M28 6L6 28"/></svg>';

  function options(list, cls, label) {
    let done;
    const picked = new Promise(r => { done = r; });
    const wrap = h('div', { class: 'opts' + (cls ? ' ' + cls : ''), role: 'group', 'aria-label': label });
    for (const o of list) {
      const box = h('span', { class: 'box' });
      box.innerHTML = TICK;
      const b = h('button', { class: 'opt', type: 'button' }, box, h('span', { text: o.label }));
      b.addEventListener('click', () => {
        if (wrap.classList.contains('done')) return;
        wrap.classList.add('done');
        b.classList.add('picked');
        for (const other of wrap.querySelectorAll('.opt')) other.disabled = true;
        Fx.audio.pen();
        Fx.haptic('light');
        setTimeout(() => done(o.id), 440);
      });
      wrap.append(b);
    }
    return { node: wrap, picked };
  }

  /* ---------- полоса сверху: звук, таймер, "Прервать тест" ---------- */
  const timer = { t0: 0, state: null, id: 0 };
  const timerElapsed = () => (performance.now() - timer.t0) / 1000;
  function timerTick() {
    timerEl.textContent = K.formatTimer(K.timerValue(timer.state, timerElapsed()));
  }
  function timerStart() {
    timer.t0 = performance.now();
    timer.state = K.timerSwitch(null, 'normal', 0);
    clearInterval(timer.id);
    timer.id = setInterval(timerTick, 250);
    timerTick();
  }
  function timerSet(mode) {
    timer.state = K.timerSwitch(timer.state, mode, timerElapsed());
  }

  // выбор пользователя храним отдельно: при уходе со вкладки звук глушится сам, но кнопку это не трогает
  // ?mute в адресе открывает страницу сразу без звука (для показа и проверок)
  let userMuted = new URLSearchParams(location.search).has('mute');
  function syncMute() {
    Fx.audio.setMuted(userMuted || isHidden());
  }
  function syncSound() {
    const on = !userMuted;
    soundBtn.setAttribute('aria-pressed', String(on));
    soundBtn.setAttribute('aria-label', C.sound);
  }
  soundBtn.addEventListener('click', () => {
    startAudio();
    userMuted = !userMuted;
    syncMute();
    syncSound();
  });

  let brandToken = 0;
  async function morphBrand(target) {
    const tk = ++brandToken;
    let common = 0;
    while (common < brand.textContent.length && brand.textContent[common] === target[common]) common++;
    while (brand.textContent.length > common) {
      if (tk !== brandToken) return;
      brand.textContent = brand.textContent.slice(0, -1);
      await plainWait(110);
    }
    for (let i = common; i < target.length; i++) {
      if (tk !== brandToken) return;
      brand.textContent += target[i];
      await plainWait(150);
    }
  }

  let slipToken = 0;
  async function showSlip(text, hold) {
    const tk = ++slipToken;
    slip.textContent = '';
    slip.classList.add('on');
    announce(text);
    Fx.audio.paper();
    await plainWait(260);
    for (const ch of text) {
      if (tk !== slipToken) return;
      slip.textContent += ch;
      if (ch !== ' ') Fx.audio.key();
      await plainWait(24);
    }
    await plainWait(hold || 2400);
    if (tk === slipToken) slip.classList.remove('on');
  }

  function pressQuit() {
    if (!K.canQuit(S)) return;
    S.quitPresses++;
    const m = K.milgram(S.quitPresses);
    Fx.haptic('medium');
    if (!m.release) {
      showSlip(m.text);
      return;
    }
    S.quit = true;
    run.start();
    // отпустили значит отпустили: существо и звук гаснут сразу, даже если бросок уже начался
    stopEffects();
    release(m.text);
  }
  quitBtn.addEventListener('click', pressQuit);

  function stopEffects() {
    Fx.beast.off();
    Fx.audio.silence(0.15);
    document.body.classList.remove('shake');
    if (voidCleanup) voidCleanup();
  }

  async function release(text) {
    const id = run.current();
    Fx.audio.silence(0.2);
    showSlip(text, 5200);
    await plainWait(1100);
    if (id !== run.current()) return;
    try { await report(); } catch (e) { if (e !== ABORT) console.error(e); }
  }

  /* ---------- свет и мир ---------- */
  function setDark(on) {
    document.body.classList.toggle('dark', on);
    Fx.mould.setDark(on);
  }

  let voidCleanup = null;
  let lampCleanup = null;

  const blots = [];
  function newBlot(cv, data) {
    const b = Fx.blot(cv, data);
    blots.push(b);
    return b;
  }

  function restoreLight() {
    while (blots.length) blots.pop().stop();
    dropBars();
    if (voidCleanup) voidCleanup();
    if (lampCleanup) lampCleanup();
    voidEl.classList.remove('on');
    vlines.replaceChildren();
    dot.classList.remove('on', 'cut');
    for (const n of voidEl.querySelectorAll('.scrawl')) n.remove();
    flood.classList.remove('on', 'lift');
    document.body.classList.remove('shake');
    setDark(false);
    Fx.lamp.set(0, 900);
    Fx.lamp.aim();
    Fx.beast.off();
    Fx.mould.setRate(0);
    Fx.mould.clear();
    Fx.audio.silence(0.3);
    bar.classList.remove('dim');
    pile.classList.remove('long');
  }

  let audioStarted = false;
  function startAudio() {
    audioStarted = true;
    return Fx.audio.init();
  }

  /* ================= лист 1: титул ================= */
  async function intro() {
    S.phase = 'intro';
    bar.classList.remove('on');
    quitBtn.hidden = false;
    brand.textContent = C.title;
    timerEl.textContent = '';
    const now = new Date();
    const input = h('input', {
      type: 'text', id: 'subject', maxlength: '20', autocomplete: 'off', autocapitalize: 'words',
      spellcheck: 'false', placeholder: C.namePlaceholder, enterkeyhint: 'go',
    });
    input.value = K.cleanName(telegramName());
    const startBtn = h('button', { class: 'btn', type: 'button', text: C.start });
    const testNote = h('p', { class: 'fine', 'aria-live': 'polite', text: C.privacy });
    const testBtn = h('button', { class: 'btn ghost', type: 'button', text: C.soundTest });
    testBtn.addEventListener('click', () => {
      startAudio();
      Fx.audio.check();
      testNote.textContent = C.soundTestDone;
    });
    const sh = sheet(1);
    sh.append(
      h('h1', { class: 'title', text: C.title }),
      h('p', { class: 'subtitle', text: C.subtitle }),
      h('p', { class: 'audience', text: C.audience }),
      h('dl', { class: 'fields' },
        h('dt', { class: 'furn' }, h('label', { for: 'subject', text: C.nameLabel })), h('dd', null, input),
        h('dt', { class: 'furn', text: C.dateLabel }), h('dd', { text: K.formatDate(now) }),
        h('dt', { class: 'furn', text: C.timeLabel }), h('dd', { text: K.formatTime(now) })),
      h('ol', { class: 'rules' }, C.rules.map(r => h('li', { text: r }))),
      h('div', { class: 'start-foot' }, h('div', { class: 'actions' }, testBtn, startBtn), testNote));
    await swap(sh);

    // звук заводим прямо в обработчике нажатия: iOS иначе его не разрешит.
    // Сначала resolve: даже если звук не завёлся, методика должна начаться.
    let nudged = false;
    const go = new Promise(resolve => {
      const attempt = () => {
        startAudio();
        if (K.startDecision(input.value, nudged) === 'nudge') {
          // имя потом понадобится сценарию: один раз просим вписать, второе нажатие пропускает
          nudged = true;
          testNote.textContent = C.nameNudge;
          input.closest('dd').classList.add('ask');
          input.focus({ preventScroll: true });
          Fx.audio.pen();
          return;
        }
        resolve();
      };
      startBtn.addEventListener('click', attempt);
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { nudged = true; input.blur(); attempt(); }
      });
    });
    await until(go);

    S.name = K.subjectName({ typed: input.value, tgFirstName: telegramName() });
    S.startedAt = new Date();
    try {
      if (navigator.getBattery) {
        navigator.getBattery().then(b => { if (S) S.battery = Math.round(b.level * 100); }).catch(() => {});
      }
    } catch (e) { /* заряд узнать нельзя, обойдёмся */ }
    Fx.haptic('light');
    Fx.audio.tickStart(1000);
    Fx.audio.level('hum', 0.016, 2);
    syncSound();
    bar.classList.add('on');
    timerStart();
  }

  /* ================= лист 2: опросник ================= */
  async function task1() {
    S.phase = 't1';
    const byId = Object.fromEntries(K.QUESTIONS.map(q => [q.id, q]));
    const qnum = h('span', { class: 'qnum' });
    const qtext = h('p', { class: 'qtext' });
    qtext.setAttribute('tabindex', '-1');
    const q = h('div', { class: 'q' }, qnum, qtext);
    const slot = h('div', { class: 'slot' });
    const sh = sheet(2);
    sh.append(h('h2', { text: C.t1.head }), h('p', { class: 'hint', text: C.t1.hint }), q, slot);
    await swap(sh);

    let id = K.QUESTIONS[0].id;
    let first = true;
    let note = null;
    while (id) {
      const item = byId[id];
      if (!first) {
        q.classList.add('out');
        await sleep(190);
      }
      first = false;
      if (note) { note.remove(); note = null; }
      qnum.textContent = item.num + '.';
      qtext.textContent = '';
      slot.replaceChildren();
      q.classList.remove('out');
      if (item.odd || id === 'room') {
        // с этого места бланк печатает вопросы сам, а часы сбиваются
        if (id === 'q5') Fx.audio.tickGap(1500);
        else Fx.audio.tickStop();
        await sleep(350);
        await typeOn(qtext, item.text, 36);
      } else {
        qtext.textContent = item.text;
        announce(item.text);
      }
      const o = options(item.options, item.options.length === 2 ? 'two' : '', item.text);
      slot.replaceChildren(o.node);
      // с клавиатуры после ответа фокус остаётся у вопроса, а не улетает в начало страницы
      if (document.activeElement === document.body) qtext.focus({ preventScroll: true });
      const a = await until(o.picked);
      S.answers[id] = a;
      if (id === 'room') S.room = a;
      const margin = K.marginNote(id, a);
      if (margin) {
        await sleep(300);
        Fx.lamp.flick();
        note = scrawl(sh, margin, 'right:14px;top:38%;--rot:-5deg');
        await sleep(2300);
      }
      id = K.nextQuestion(id, a);
    }
  }

  /* ================= лист 3: цветовая проба ================= */
  async function task2() {
    S.phase = 't2';
    Fx.audio.tickGap(1000);
    Fx.audio.tickStart();
    const LIMIT = 2800;
    const hint = h('p', { class: 'hint', text: C.t2.hint });
    const tally = h('div', { class: 'tally', 'aria-hidden': 'true' });
    const cells = [];
    for (let i = 0; i < 12; i++) { const c = h('i'); cells.push(c); tally.append(c); }
    const startBtn = h('button', { class: 'btn', type: 'button', text: C.t2.ready });
    const stage = h('div', { class: 'stroop' }, startBtn);
    const sh = sheet(3);
    sh.append(h('h2', { text: C.t2.head }), hint, tally, stage);
    await swap(sh);
    await until(clicked(startBtn));

    hint.classList.add('gone');
    const word = h('div', { class: 'word', 'aria-live': 'assertive' });
    const deadline = h('div', { class: 'deadline' });
    const rt = h('div', { class: 'rt' });
    const swatches = h('div', { class: 'swatches' });
    let answer = null;
    for (const col of K.STROOP_COLORS) {
      const b = h('button', { class: 'sw', type: 'button', 'data-c': col.id, text: col.label });
      b.addEventListener('click', () => { if (answer) { Fx.haptic('light'); answer(col.id); } });
      swatches.append(b);
    }
    stage.replaceChildren(h('div', { class: 'stim' }, word), deadline, rt, swatches);

    const trials = K.buildStroop(S.name, K.rng(Date.now()));
    for (let i = 0; i < trials.length; i++) {
      const t = trials[i];
      await sleep(i ? 430 : 700);
      word.className = 'word' + (t.word.length > 9 ? ' long' : '');
      word.dataset.c = t.ink;
      word.textContent = t.word;
      void word.offsetWidth;
      word.classList.add('show');
      if (t.kind === 'intruder') {
        Fx.audio.tickStop();
        if (t.word.length > 9) Fx.lamp.flick();
        if (i === trials.length - 1) { Fx.audio.whisper(-0.8); Fx.haptic('medium'); }
      } else if (i > 5) {
        Fx.audio.tickStart();
      }
      const t0 = vclock.now();
      const anim = deadline.animate
        ? deadline.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: LIMIT, fill: 'forwards' })
        : null;
      if (anim) bars.add(anim);
      const picked = await until(Promise.race([
        new Promise(r => { answer = r; }),
        run.visibleWait(LIMIT).then(() => null),
      ]));
      answer = null;
      if (anim) { bars.delete(anim); anim.cancel(); }
      const ms = picked ? vclock.now() - t0 : null;
      const correct = picked === t.ink;
      S.stroop.push({ correct, ms });
      cells[i].className = correct ? 'ok' : 'bad';
      cells[i].innerHTML = correct ? TICK : CROSS;
      rt.textContent = picked ? Math.round(ms) + ' ' + C.ms : C.t2.miss;
      if (!correct) Fx.audio.flick(); else Fx.audio.pen();
      word.classList.remove('show');
    }

    await sleep(500);
    Fx.audio.tickStart();
    const sc = K.scoreStroop(S.stroop);
    const line = h('p', { class: 'typed' });
    const line2 = h('p', { class: 'typed' });
    const ask = h('p', { class: 'qline' });
    const slot = h('div', { class: 'slot' });
    const results = h('div', { class: 'results' }, h('div', null, line, line2), ask);
    stage.replaceChildren(results, slot);
    await typeOn(line, C.t2.resultAvg + ': ' + (sc.avgMs === null ? '0' : sc.avgMs) + ' ' + C.ms + '.');
    await typeOn(line2, C.t2.resultErr + ': ' + (sc.errors + sc.misses) + '.');
    await sleep(500);
    ask.textContent = C.t2.noticedQ;
    announce(C.t2.noticedQ);
    const o = options([{ id: 'yes', label: C.t2.yes }, { id: 'no', label: C.t2.no }], 'two', C.t2.noticedQ);
    slot.replaceChildren(o.node);
    S.noticed = (await until(o.picked)) === 'yes';
    const reply = h('p', { class: 'typed' });
    results.append(reply);
    await sleep(300);
    await typeOn(reply, S.noticed ? C.t2.noticedYes : C.t2.noticedNo);
    Fx.mould.seedCorner(3, 0.5);
    Fx.mould.setRate(0.4);
    setTimeout(() => { if (S && S.phase === 't2') Fx.mould.setRate(0); }, 3200);
    const next = h('button', { class: 'btn', type: 'button', text: C.t2.next });
    slot.replaceChildren(next);
    await until(clicked(next));
  }

  /* ================= лист 4: пятна ================= */
  async function task3() {
    S.phase = 't3';
    const cv = h('canvas');
    const blotBox = h('div', { class: 'blot' }, cv);
    const cap = h('figcaption', { class: 'furn', text: C.t3.plate1 });
    const plate = h('figure', { class: 'plate' }, h('div', { class: 'frame' }), blotBox, cap);
    const ask = h('p', { class: 'qline', text: C.t3.q1 });
    const slot = h('div', { class: 'slot' });
    const sh = sheet(4);
    sh.append(h('h2', { text: C.t3.head }), plate, ask, slot);
    await swap(sh);

    const seed = (Math.random() * 1e9) | 0;
    let blot = newBlot(cv, K.inkblot(seed, {}));
    let o = options(K.BLOT1_OPTIONS, 'two', C.t3.q1);
    slot.replaceChildren(o.node);
    announce(C.t3.q1);
    S.blot1 = await until(o.picked);

    blotBox.classList.add('fade');
    await sleep(330);
    blot.stop();
    blot = newBlot(cv, K.inkblot(seed + 17, { eyes: true }));
    cap.textContent = C.t3.plate2;
    ask.textContent = C.t3.q2;
    announce(C.t3.q2);
    Fx.audio.paper();
    blotBox.classList.remove('fade');
    o = options(K.BLOT2_OPTIONS, 'two', C.t3.q2);
    slot.replaceChildren(o.node);
    // сначала это обычное пятно. Глаза оно открывает, пока испытуемый выбирает ответ
    const eyeBlot = blot;
    const opening = setTimeout(() => eyeBlot.openEyes(), 2400);
    S.blot2 = await until(o.picked);
    clearTimeout(opening);

    await sleep(300);
    if (blot.eyesOpen()) blot.blink();
    else blot.openEyes();
    Fx.audio.tickStop();
    await sleep(900);
    Fx.lamp.flick();
    Fx.audio.whisper(0.7);
    const note = scrawl(plate, C.t3.note2, 'left:8%;bottom:-3.6rem;max-width:none;white-space:nowrap;--rot:-5deg');
    // надпись возвращает взгляд к пятну: тут оно и моргает ещё раз, уже на глазах
    await sleep(800);
    blot.blink();
    await sleep(700);
    blot.lookAt(1);
    await sleep(900);

    // пятно расползается, бланк спрашивает, что происходит
    slot.replaceChildren();
    ask.textContent = '';
    plate.classList.add('small');
    blot.growTo(1.22, 12000);
    Fx.mould.seedEdge(9, 0.7);
    Fx.mould.setRate(0.35);
    Fx.lamp.set(0.5, 7000);
    Fx.audio.level('drone', 0.05, 3);
    await typeOn(ask, C.t3.q3, 44);
    note.remove();
    o = options(K.DEFENSE_OPTIONS, '', C.t3.q3);
    slot.replaceChildren(o.node);
    const dId = await until(o.picked);
    S.defense = dId;
    const d = K.defense(dId);
    sh.append(h('div', { class: 'stamp', text: d.stamp }));
    Fx.audio.stamp();
    Fx.haptic('heavy');
    if (K.DEFENSE_OPTIONS.find(x => x.id === dId).quit) {
      await sleep(500);
      const id = run.current();
      pressQuit();
      run.alive(id);
    }
    await sleep(1500);

    // чернила заливают экран
    const r = cv.getBoundingClientRect();
    flood.style.setProperty('--fx', (r.left + r.width / 2) + 'px');
    flood.style.setProperty('--fy', (r.top + r.height / 2) + 'px');
    flood.classList.remove('lift');
    flood.classList.add('on');
    blot.growTo(3, 900);
    Fx.audio.level('drone', 0.16, 0.8);
    Fx.audio.clicks(-0.5);
    await sleep(Fx.reduce ? 300 : 1050);
    blot.stop();
    setDark(true);
    // пока экран чёрный, плесень успевает прорасти от краёв
    Fx.mould.seedEdge(8, 0.6);
    Fx.mould.burst(Fx.reduce ? 25 : 55);
    Fx.lamp.set(0.9, 0);
    timerSet('reverse');
    morphBrand(C.titleInfected);
  }

  /* ================= лист 5: рисунок ================= */
  async function task4() {
    S.phase = 't4';
    const LIMIT = 30000;
    const cv = h('canvas', { class: 'pad', role: 'img', 'aria-label': C.t4.head });
    const wrap = h('div', { class: 'padwrap' }, cv);
    const clockFill = h('i');
    const clearBtn = h('button', { class: 'btn ghost', type: 'button', text: C.t4.clear });
    const doneBtn = h('button', { class: 'btn', type: 'button', text: C.t4.done, disabled: true });
    const actions = h('div', { class: 'actions' }, clearBtn, doneBtn);
    const sh = sheet(5);
    sh.append(h('h2', { text: C.t4.head }), h('p', { class: 'hint', text: C.t4.hint }), wrap,
      h('div', { class: 'clockbar' }, clockFill), actions);
    await swap(sh);
    // свет лампы наводим на то, с чем человек работает: заголовок, поле, кнопки
    const aimLamp = () => {
      const top = sh.querySelector('h2').getBoundingClientRect().top;
      const bottom = actions.getBoundingClientRect().bottom;
      const box = sh.getBoundingClientRect();
      const half = (bottom - top) / 2;
      Fx.lamp.aim(box.left + box.width / 2, top + half, Math.max(box.width * 0.95, 320), half * 2.1);
    };
    aimLamp();
    let aimQueued = false;
    const reAim = () => {
      if (aimQueued) return;
      aimQueued = true;
      requestAnimationFrame(() => { aimQueued = false; if (S && S.phase === 't4' && sh.isConnected) aimLamp(); });
    };
    stack.addEventListener('scroll', reAim, { passive: true });
    window.addEventListener('resize', reAim);
    lampCleanup = () => {
      stack.removeEventListener('scroll', reAim);
      window.removeEventListener('resize', reAim);
      lampCleanup = null;
    };
    Fx.lamp.set(0.8, 600);
    flood.classList.add('lift');
    Fx.audio.heart(54);
    Fx.mould.setRate(0.22);

    const pad = Fx.pad(cv);
    let dims = pad.size();
    const t0 = vclock.now();
    const clockAnim = clockFill.animate
      ? clockFill.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: LIMIT, fill: 'forwards' })
      : null;
    if (clockAnim) bars.add(clockAnim);
    let finish;
    const finished = new Promise(r => { finish = r; });
    let nudgeNote = null;
    pad.onChange(kind => {
      if (nudgeNote) { nudgeNote.remove(); nudgeNote = null; }
      if (kind !== 'end') return;
      doneBtn.disabled = K.drawingStats(pad.strokes, dims.w, dims.h, 0).empty;
    });
    clearBtn.addEventListener('click', () => { pad.clear(); doneBtn.disabled = true; });
    doneBtn.addEventListener('click', () => finish('done'));
    // сроки считаем по времени, когда страница на экране: в фоне 30 секунд не сгорают
    let over = false;
    run.visibleWait(8000).then(ok => {
      if (ok && !over && !pad.strokes.length && S && S.phase === 't4') {
        nudgeNote = scrawl(wrap, C.t4.nudge, '--rot:-3deg');
        Fx.audio.clicks(-0.6);
      }
    });
    run.visibleWait(LIMIT).then(ok => { if (ok) finish('time'); });
    try {
      await until(finished);
    } finally {
      over = true;
      if (clockAnim) bars.delete(clockAnim);
    }
    if (clockAnim) clockAnim.pause();
    pad.enable(false);
    clearBtn.disabled = true;
    doneBtn.disabled = true;
    const ms = vclock.now() - t0;

    let stats = K.drawingStats(pad.strokes, dims.w, dims.h, ms);
    if (stats.empty) {
      S.drawingAuto = true;
      pad.clear();
      if (nudgeNote) nudgeNote.remove();
      const selfNote = scrawl(wrap, C.t4.self, '--rot:-4deg');
      await sleep(1300);
      selfNote.remove();
      await until(pad.auto(K.autoCreature(K.rng(Date.now())), 1800));
      dims = pad.dims();
      stats = K.drawingStats(pad.strokes, dims.w, dims.h, ms);
    }
    S.drawing = stats;

    const line = h('p', { class: 'typed', style: 'margin-top:14px' });
    actions.replaceWith(line);
    await typeOn(line, C.t4.thanks, 40);
    Fx.beast.setModel(pad.strokes, stats, K.eyeAnchors(stats));
    pad.hide();
    Fx.beast.wake(pad.rect(), dims.w, stats);
    Fx.audio.clicks(0.3);
    Fx.haptic('medium');
    Fx.audio.level('drone', 0.2, 2);
    await sleep(3400);
  }

  /* ================= темнота: проба на внимание ================= */
  async function task5() {
    S.phase = 't5';
    vlines.replaceChildren();
    voidEl.classList.add('on');
    bar.classList.add('dim');
    timerSet('frozen');
    await sleep(1300);
    pile.replaceChildren();
    if (lampCleanup) lampCleanup();
    Fx.mould.setRate(0);

    async function say(text) {
      const p = h('p');
      vlines.append(p);
      await typeOn(p, text, 36);
    }
    await say(S.room === 'no' ? C.t5.roomNo : S.room === 'yes' ? C.t5.roomYes : C.t5.roomNone);
    await sleep(1400);
    if (typeof S.battery === 'number') {
      await say(C.t5.battery.replace('{n}', S.battery));
      await sleep(1200);
    }
    await say(C.t5.hint);
    dot.classList.remove('cut');
    dot.classList.add('on');
    // существо выходит только сейчас, когда взгляд привязан к точке
    Fx.beast.lurk();
    Fx.audio.heartRate(74);

    let dotOut = false;
    let tOut = 0;
    let early = 0;
    let tapDone = null;
    const tapped = new Promise(r => { tapDone = r; });
    const earlyLine = h('p');
    function onTap(e) {
      if (e.type === 'keydown' && e.key !== ' ' && e.key !== 'Enter') return;
      if (e.target && e.target.closest && e.target.closest('#bar')) return;
      if (dotOut) { tapDone(vclock.now() - tOut); return; }
      early++;
      if (early > 3) return;
      if (!earlyLine.isConnected) vlines.append(earlyLine);
      earlyLine.textContent = C.t5.early;
      Fx.beast.near();
      Fx.audio.clicks(Math.random() < 0.5 ? -0.8 : 0.8);
      Fx.haptic('light');
    }
    voidEl.addEventListener('pointerdown', onTap);
    document.addEventListener('keydown', onTap);
    const cleanup = () => {
      voidEl.removeEventListener('pointerdown', onTap);
      document.removeEventListener('keydown', onTap);
      if (voidCleanup === cleanup) voidCleanup = null;
    };
    voidCleanup = cleanup;

    try {
      const wait = 6800 + Math.random() * 2400;
      await sleep(2300);
      Fx.audio.whisper(-0.85);
      scrawl(voidEl, C.t5.scrawl[0], 'left:7%;top:70%;--rot:-7deg');
      await sleep(2200);
      Fx.audio.heartRate(98);
      Fx.audio.whisper(0.85);
      const me = S.name ? S.name.split(' ')[0].toLowerCase() + ', ' : '';
      scrawl(voidEl, me + C.t5.scrawl[1], 'right:6%;top:84%;--rot:5deg');
      await sleep(Math.max(600, wait - 4500 - 1300));
      // перед самым концом всё стихает
      Fx.audio.silence(0.15);
      await sleep(1300);
      dot.classList.add('cut');
      dot.classList.remove('on');
      dotOut = true;
      tOut = vclock.now();
      const rt = await until(Promise.race([tapped, run.visibleWait(2600).then(() => null)]));
      S.rt = rt;
    } finally {
      cleanup();
    }

    // рывок
    vlines.replaceChildren();
    for (const n of voidEl.querySelectorAll('.scrawl')) n.remove();
    // короткий бросок под нарастающий шорох; удар, вспышка и вибрация приходят вместе с мордой
    const rush = Fx.reduce ? 600 : 280;
    const mine = run.current();
    Fx.audio.rush(rush / 1000);
    await until(Fx.beast.lunge(rush, Fx.reduce ? 600 : 560, () => {
      // если человека за это время отпустили, удара уже не будет
      if (mine !== run.current()) return;
      Fx.audio.sting();
      Fx.haptic('heavy');
      if (Fx.reduce) return;
      if (flash.animate) flash.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: 140 });
      document.body.classList.add('shake');
    }));
    document.body.classList.remove('shake');
    Fx.beast.off();
    await sleep(1700);

    const rtText = typeof S.rt === 'number' ? Math.round(S.rt) + ' ' + C.ms : C.t5.noTap;
    await say(C.t5.after[0].replace('{rt}', rtText));
    await sleep(1000);
    await say(C.t5.after[1]);
    await sleep(1200);
    await say(C.t5.after[2]);
    await sleep(1700);
  }

  /* ================= лист 6: заключение ================= */
  function seal() {
    const wrap = h('div', { class: 'seal', 'aria-hidden': 'true' });
    wrap.innerHTML =
      '<svg viewBox="0 0 140 140" width="100%" height="100%">' +
      '<defs><path id="sealArc" d="M70 70m-52 0a52 52 0 1 1 104 0a52 52 0 1 1 -104 0"/></defs>' +
      '<circle cx="70" cy="70" r="66" stroke-width="3"/><circle cx="70" cy="70" r="38" stroke-width="1.6"/>' +
      '<text><textPath href="#sealArc" startOffset="0"></textPath></text>' +
      '<text class="mid" x="70" y="80" text-anchor="middle"></text></svg>';
    wrap.querySelector('textPath').textContent = C.report.stampOuter;
    wrap.querySelector('.mid').textContent = C.report.stampInner;
    return wrap;
  }

  async function report() {
    S.phase = 'report';
    restoreLight();
    quitBtn.hidden = true;
    timerSet('frozen');
    S.sound = !userMuted;
    S.soundFailed = !Fx.audio.ready();
    // в шапке остаётся настоящее время прохождения, часы больше не тикают
    clearInterval(timer.id);
    timerEl.textContent = S.startedAt ? K.formatTimer((Date.now() - S.startedAt.getTime()) / 1000) : '';
    const R = K.buildReport(S, new Date());

    const rows = h('div', { class: 'rows' });
    const rowEls = R.rows.map(r => h('div', { class: 'row' },
      h('span', { class: 'furn', text: r.label }), h('span', { class: 'v', text: r.value }), h('p', { class: 'n', text: r.note })));
    rows.append(...rowEls);

    const stamp = seal();
    const diag = h('div', { class: 'diag' },
      h('span', { class: 'furn', text: C.report.diagnosis }),
      h('p', { class: 'diag-text', text: R.diagnosis }),
      h('p', { class: 'diag-note', text: R.diagnosisNote }),
      stamp);

    const yesBtn = h('button', { class: 'btn ghost', type: 'button', text: C.report.barnumYesBtn });
    const noBtn = h('button', { class: 'btn ghost', type: 'button', text: C.report.barnumNoBtn });
    const barnumActions = h('div', { class: 'actions' }, yesBtn, noBtn);
    const barnum = h('div', { class: 'barnum' },
      h('p', { text: R.barnum }), h('p', { class: 'ask', text: C.report.barnumQ }), barnumActions);
    function answerBarnum(text) {
      const p = h('p', { class: 'answer', 'aria-live': 'polite', text });
      barnumActions.replaceWith(p);
      Fx.audio.pen();
    }
    yesBtn.addEventListener('click', () => answerBarnum(R.barnumYes));
    noBtn.addEventListener('click', () => answerBarnum(R.barnumNo));

    let left = K.LEDGER.length;
    const ledgerDone = h('p', { class: 'typed ledger-done', 'aria-live': 'polite' });
    const ledger = h('div', { class: 'ledger' },
      h('div', { class: 'lhead' },
        h('span', { class: 'furn', text: C.ledger.colSubject }),
        h('span', { class: 'furn', text: C.ledger.colWas }),
        h('span', { class: 'furn', text: C.ledger.colNow })),
      K.LEDGER.map(row => {
        const b = h('button', { class: 'lrow', type: 'button' },
          h('span', { class: 'subj' }, row.subject, h('span', { class: 'status', 'aria-hidden': 'true', text: row.status })),
          h('span', { class: 'was', text: String(row.was) }),
          h('span', { class: 'now', text: C.ledger.grade }));
        b.addEventListener('click', () => {
          if (b.classList.contains('done')) return;
          b.classList.add('done');
          b.disabled = true;
          b.querySelector('.status').removeAttribute('aria-hidden');
          announce(row.subject + ': ' + C.ledger.grade + ' ' + row.status);
          Fx.audio.stamp();
          Fx.haptic('medium');
          left--;
          if (left === 0) {
            ledgerDone.textContent = C.ledger.done;
            Fx.audio.ding();
            Fx.mould.seedEdge(6, 0.22);
            Fx.mould.setRate(1);
            setTimeout(() => Fx.mould.setRate(0), 1500);
          }
        });
        return b;
      }));

    const shareBtn = h('button', { class: 'btn', type: 'button', text: C.report.share });
    shareBtn.addEventListener('click', () => {
      const link = K.shareUrl(location.origin + location.pathname, C.report.shareText);
      const t = tgApp();
      try {
        if (t && t.openTelegramLink) { t.openTelegramLink(link); return; }
      } catch (e) { /* старый клиент: откроем обычной ссылкой */ }
      window.open(link, '_blank', 'noopener');
    });
    const againBtn = h('button', { class: 'btn ghost', type: 'button', text: C.report.again });
    againBtn.addEventListener('click', () => { main(); });

    const method = h('span', { class: 'method', text: C.title });
    const sh = sheet(6, 'report');
    sh.append(
      h('h1', { class: 'rep-head', text: C.report.head }),
      h('p', { class: 'rep-sub' }, C.report.sub + ' ', method),
      h('dl', { class: 'fields' },
        h('dt', { class: 'furn', text: C.nameLabel }), h('dd', { class: 'hand', text: R.subject }),
        h('dt', { class: 'furn', text: C.dateLabel }), h('dd', { text: R.date + ', ' + R.time }),
        h('dt', { class: 'furn', text: C.report.device }),
        h('dd', { text: R.device + (R.battery ? ', ' + C.report.battery + ' ' + R.battery : '') })),
      diag, rows,
      h('h2', { text: C.report.barnumHead }), barnum,
      h('h2', { text: C.report.recsHead }), h('ol', { class: 'recs' }, R.recs.map(r => h('li', { text: r }))),
      h('h2', { text: C.ledger.head }), h('p', { class: 'hint', text: C.ledger.hint }), ledger, ledgerDone,
      h('p', { class: 'honest', text: R.honest }),
      h('div', { class: 'actions stack' }, shareBtn, againBtn));
    await swap(sh);

    Fx.audio.ding();
    Fx.audio.tickGap(1000);
    Fx.audio.tickStart();
    Fx.audio.level('hum', 0.014, 2);
    await sleep(500);
    stamp.classList.add('in');
    Fx.audio.stamp();
    Fx.haptic('heavy');
    await sleep(650);
    scrawl(diag, C.report.pen, '').classList.add('penmark');
    await sleep(700);
    // красная ручка исправляет название методики
    method.classList.add('struck');
    scrawl(method, C.report.reveal, '').classList.add('reveal');
    // тиканье смешно первые секунды после испуга, дальше оно только мешает читать
    setTimeout(() => { if (S && S.phase === 'report') Fx.audio.silence(2.5); }, 9000);
    await sleep(500);
    for (const el of rowEls) {
      el.classList.add('in');
      await sleep(110);
    }
  }

  /* ================= запуск ================= */
  function newSession() {
    return {
      phase: 'intro', name: '', device: K.parseDevice(navigator.userAgent), battery: null,
      answers: {}, room: null, stroop: [], noticed: null, blot1: null, blot2: null, defense: null,
      quitPresses: 0, quit: false, drawing: null, drawingAuto: false, rt: null, sound: false, startedAt: null,
    };
  }

  // ?at=t3 в адресе открывает сразу нужный этап (для проверки и показа), один раз за загрузку
  let jump = new URLSearchParams(location.search).get('at');
  const STEPS = [['t1', task1], ['t2', task2], ['t3', task3], ['t4', task4], ['t5', task5], ['report', report]];

  function stubDrawing() {
    const strokes = K.autoCreature(K.rng(5)).map(s => s.map(p => ({ x: p.x * 300, y: p.y * 300 })));
    const stats = K.drawingStats(strokes, 300, 300, 9000);
    S.drawing = stats;
    S.drawingAuto = true;
    Fx.beast.setModel(strokes, stats, K.eyeAnchors(stats));
  }

  async function main() {
    run.start();
    slipToken++;
    slip.classList.remove('on');
    S = newSession();
    restoreLight();
    try {
      await intro();
      let from = Math.max(0, STEPS.findIndex(s => s[0] === jump));
      jump = null;
      if (from >= 3) {
        setDark(true);
        Fx.lamp.set(0.8, 0);
        Fx.audio.tickStop();
        Fx.audio.level('drone', 0.16, 1);
        Fx.mould.seedEdge(8, 0.6);
        Fx.mould.burst(55);
      }
      if (from >= 4) stubDrawing();
      for (let i = from; i < STEPS.length; i++) await STEPS[i][1]();
    } catch (e) {
      if (e === ABORT) return;
      // что бы ни сломалось, человек не должен остаться посреди теста в темноте
      console.error(e);
      run.start();
      try { await report(); } catch (e2) { if (e2 !== ABORT) console.error(e2); }
    }
  }

  quitBtn.textContent = C.quit;
  syncMute();
  syncSound();
  Fx.setHidden(isHidden);
  Fx.lamp.init($('#lamp'), $('#flick'));
  Fx.mould.init($('#mould'));
  Fx.beast.init($('#beast'));
  Fx.audio.onBeat(() => {
    // в фоне и в свёрнутом мини-приложении телефон не должен вибрировать в чужом чате
    if (S && (S.phase === 't4' || S.phase === 't5') && !isHidden()) Fx.haptic('beat');
  });
  document.addEventListener('visibilitychange', () => {
    visibilityChanged();
  });
  // iOS после звонка или сворачивания оставляет звук остановленным: будим его касанием.
  // Разрешают это только "завершающие" события, поэтому слушаем touchend и click, а не одно касание.
  for (const type of ['pointerup', 'touchend', 'click']) {
    document.addEventListener(type, () => { if (audioStarted) Fx.audio.init(); }, { passive: true });
  }
  // высоту экрана запоминаем классом и не трогаем, пока человек печатает имя:
  // иначе клавиатура телефона сожмёт окно и титул перестроится под пальцами
  function sizeClass() {
    const el = document.activeElement;
    if (el && el.tagName === 'INPUT') return;
    const hgt = window.innerHeight;
    document.documentElement.classList.toggle('h-short', hgt <= 740);
    document.documentElement.classList.toggle('h-tiny', hgt <= 640);
  }
  window.addEventListener('resize', sizeClass);
  sizeClass();
  setupTelegram();
  main();
})();
