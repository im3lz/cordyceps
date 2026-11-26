/* КОРД-7: чистая логика сценария. Без DOM, проверяется тестами в tests/core.test.js */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Kord = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- случайность ---------- */
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pick(list, rand) {
    return list[Math.floor(rand() * list.length) % list.length];
  }

  function plural(n, one, few, many) {
    const m10 = n % 10;
    const m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }

  /* ---------- испытуемый и устройство ---------- */
  function cleanName(raw) {
    if (typeof raw !== 'string') return '';
    const cleaned = raw
      .replace(/[^\p{L}\p{N} \-']/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.slice(0, 20).trim();
  }

  function subjectName(src) {
    const s = src || {};
    return cleanName(s.typed) || cleanName(s.tgFirstName) || '';
  }

  function parseDevice(ua) {
    const s = typeof ua === 'string' ? ua : '';
    if (/iPhone/i.test(s)) return { id: 'iphone', label: 'iPhone' };
    if (/iPad/i.test(s)) return { id: 'ipad', label: 'iPad' };
    if (/Android/i.test(s)) return { id: 'android', label: 'телефон Android' };
    if (/Macintosh|Mac OS X/i.test(s)) return { id: 'mac', label: 'Mac' };
    if (/Windows/i.test(s)) return { id: 'windows', label: 'компьютер Windows' };
    return { id: 'other', label: 'личное устройство' };
  }

  /* ---------- время ---------- */
  function pad2(n) {
    return String(Math.floor(n)).padStart(2, '0');
  }
  function formatTime(d) {
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function formatDate(d) {
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear();
  }
  function formatTimer(sec) {
    const s = Math.max(0, Math.floor(sec));
    return pad2(s / 60) + ':' + pad2(s % 60);
  }

  // Таймер в шапке. Обратный отсчёт и заморозка считаются от значения, которое было на экране.
  function timerValue(state, elapsed) {
    if (!state || state.mode === 'normal') return Math.max(0, elapsed);
    if (state.mode === 'reverse') return Math.max(0, state.shown - (elapsed - state.mark) * 2.5);
    return state.shown;
  }
  function timerSwitch(state, mode, elapsed) {
    return { mode, mark: elapsed, shown: timerValue(state, elapsed) };
  }

  // Пустую графу с именем просим заполнить один раз: имя потом нужно сценарию
  function startDecision(typed, alreadyNudged) {
    return cleanName(typed) || alreadyNudged ? 'go' : 'nudge';
  }

  // Прогон сценария. Новый start() обрывает все ожидания старого прогона,
  // а пока вкладка в фоне, ожидания не завершаются: испуг не должен отыграть в пустоту.
  // env: { wait(ms) -> Promise, hidden() -> boolean, whenVisible() -> Promise }
  function makeRunner(env) {
    const ABORT = { abort: true };
    let id = 0;
    function alive(mine) {
      if (mine !== id) throw ABORT;
    }
    async function settle(mine) {
      while (mine === id && env.hidden()) await env.whenVisible();
      alive(mine);
    }
    return {
      ABORT,
      alive,
      start() { return ++id; },
      current() { return id; },
      async sleep(ms) {
        const mine = id;
        await env.wait(ms);
        await settle(mine);
      },
      async until(promise) {
        const mine = id;
        const value = await promise;
        await settle(mine);
        return value;
      },
      // Срок задания (30 секунд на рисунок, время ответа): считается только время, когда страница на экране.
      // Возвращает true, когда срок вышел, и false, если за это время начался другой прогон.
      async visibleWait(ms, slice) {
        const mine = id;
        const step = slice || 120;
        let left = ms;
        while (left > 0) {
          await env.wait(Math.min(step, left));
          if (mine !== id) return false;
          if (!env.hidden()) left -= step;
        }
        return true;
      },
    };
  }

  // Часы, которые стоят, пока страница скрыта: по ним меряем время ответа, реакции и рисунка.
  // now() -> миллисекунды, hidden() -> boolean; sync() зовут при каждой смене видимости.
  function makeVisibleClock(now, hidden) {
    let lost = 0;
    let since = null;
    function sync() {
      const t = now();
      if (hidden()) {
        if (since === null) since = t;
      } else if (since !== null) {
        lost += t - since;
        since = null;
      }
    }
    return {
      sync,
      now() {
        sync();
        return (since === null ? now() : since) - lost;
      },
    };
  }

  // "Прервать тест" молчит на титуле, в заключении и когда испытуемого уже отпустили
  function canQuit(session) {
    if (!session || session.quit) return false;
    return session.phase !== 'intro' && session.phase !== 'report';
  }

  /* ---------- задание 1: опросник ---------- */
  const LIKERT = [
    { id: 'a1', label: 'Нет' },
    { id: 'a2', label: 'Скорее нет' },
    { id: 'a3', label: 'Скорее да' },
    { id: 'a4', label: 'Да' },
  ];

  const QUESTIONS = [
    { id: 'q1', num: '1', text: 'Мне легко сосредоточиться на одном деле.', options: LIKERT },
    { id: 'q2', num: '2', text: 'Я проверяю телефон, даже когда он молчит.', options: LIKERT },
    { id: 'q3', num: '3', text: 'В незнакомом помещении я первым делом ищу глазами выход.', options: LIKERT },
    { id: 'q4', num: '4', text: 'Иногда мне кажется, что на меня смотрят.', options: LIKERT },
    { id: 'q5', num: '4', text: 'Сейчас мне кажется, что на меня смотрят.', options: LIKERT, odd: true },
    {
      id: 'room', num: '5', text: 'В помещении, где вы находитесь, есть кто-то ещё?',
      options: [{ id: 'yes', label: 'Да' }, { id: 'no', label: 'Нет' }],
    },
    {
      id: 'roomSure', num: '5', text: 'Вы уверены?', odd: true,
      options: [{ id: 'sure', label: 'Да' }, { id: 'unsure', label: 'Не совсем' }],
    },
    {
      id: 'roomReads', num: '5', text: 'Этот человек тоже читает этот вопрос?', odd: true,
      options: [{ id: 'yes', label: 'Да' }, { id: 'no', label: 'Нет' }],
    },
  ];

  function nextQuestion(id, answerId) {
    if (id === 'room') return answerId === 'yes' ? 'roomReads' : 'roomSure';
    if (id === 'roomSure' || id === 'roomReads') return null;
    const i = QUESTIONS.findIndex(q => q.id === id);
    if (i < 0 || i + 1 >= QUESTIONS.length) return null;
    return QUESTIONS[i + 1].id;
  }

  const MARGIN = {
    roomSure: { sure: 'хорошо. никто не помешает', unsure: 'правильно сомневаешься' },
    roomReads: { yes: 'передай привет', no: 'вот и не показывай' },
  };

  function marginNote(id, answerId) {
    return (MARGIN[id] && MARGIN[id][answerId]) || null;
  }

  /* ---------- задание 2: Струп ---------- */
  const STROOP_COLORS = [
    { id: 'red', word: 'КРАСНЫЙ', label: 'красный' },
    { id: 'blue', word: 'СИНИЙ', label: 'синий' },
    { id: 'green', word: 'ЗЕЛЁНЫЙ', label: 'зелёный' },
    { id: 'violet', word: 'ЛИЛОВЫЙ', label: 'лиловый' },
  ];

  // c = слово-цвет, остальное = посторонние слова, которые складываются во фразу
  const STROOP_PLAN = ['c', 'c', 'c', 'c', 'c', 'ТИХО', 'c', 'НЕ', 'ОБОРАЧИВАЙСЯ', 'c', 'c', '@name'];

  function buildStroop(name, rand) {
    const first = cleanName(name).split(' ')[0] || '';
    const who = first ? first.toUpperCase() : 'ТЫ';
    const trials = [];
    let prevInk = null;
    for (const slot of STROOP_PLAN) {
      const inks = STROOP_COLORS.filter(c => c.id !== prevInk);
      const ink = pick(inks, rand).id;
      if (slot === 'c') {
        const words = STROOP_COLORS.filter(c => c.id !== ink);
        trials.push({ word: pick(words, rand).word, ink, kind: 'color' });
      } else {
        trials.push({ word: slot === '@name' ? who : slot, ink, kind: 'intruder' });
      }
      prevInk = ink;
    }
    return trials;
  }

  function scoreStroop(results) {
    const list = Array.isArray(results) ? results : [];
    let errors = 0;
    let misses = 0;
    let sum = 0;
    let hit = 0;
    for (const r of list) {
      if (r.ms === null || r.ms === undefined) misses++;
      else if (!r.correct) errors++;
      else { sum += r.ms; hit++; }
    }
    return { n: list.length, errors, misses, avgMs: hit ? Math.round(sum / hit) : null };
  }

  function stroopVerdict(score) {
    if (score.avgMs === null) return 'Ни одного верного ответа. Либо инструкция непонятная, либо вы читали слова.';
    if (score.errors + score.misses >= 4) return 'Много ошибок. Слова оказались интереснее цветов, это и есть эффект Струпа.';
    if (score.avgMs < 750) return 'Быстро и чисто. Посторонние слова вас почти не сбили.';
    return 'Темп неторопливый. Вы читали слова. Все читают.';
  }

  /* ---------- кнопка "Прервать тест" ---------- */
  const MILGRAM = [
    'Пожалуйста, продолжайте.',
    'Эксперимент требует, чтобы вы продолжали.',
    'Абсолютно необходимо, чтобы вы продолжали.',
    'У вас нет другого выбора. Вы должны продолжать.',
  ];
  const MILGRAM_RELEASE =
    'Вы отказались в пятый раз. У Милгрэма до последнего рубильника дошли 65% испытуемых. Вы не из них. Тест остановлен.';

  function milgram(pressCount) {
    if (pressCount >= 5) return { text: MILGRAM_RELEASE, release: true };
    return { text: MILGRAM[Math.max(1, pressCount) - 1], release: false };
  }

  /* ---------- задание 3: пятна и выбор защиты ---------- */
  const BLOT1_OPTIONS = [
    { id: 'butterfly', label: 'Бабочку', seen: 'бабочка' },
    { id: 'bat', label: 'Летучую мышь', seen: 'летучая мышь' },
    { id: 'people', label: 'Двух людей', seen: 'два человека' },
    { id: 'mushroom', label: 'Гриб', seen: 'гриб' },
  ];
  const BLOT1_VERDICT = {
    butterfly: 'Популярный ответ, вы в норме. По Фрейду это мать.',
    bat: 'Тоже популярный ответ. По Фрейду это тоже мать.',
    people: 'Это родители. То есть опять мать, просто с отцом.',
    mushroom: 'Так отвечает один из четырёх. Мицелий вас запомнил.',
  };
  function blotVerdict(id) {
    return BLOT1_VERDICT[id] || 'Ответ не записан. Пятно обиделось.';
  }

  const BLOT2_OPTIONS = [
    { id: 'face', label: 'Лицо', seen: 'лицо' },
    { id: 'mask', label: 'Маску', seen: 'маска' },
    { id: 'skull', label: 'Череп', seen: 'череп' },
    { id: 'nothing', label: 'Ничего', seen: '' },
  ];

  const DEFENSE_OPTIONS = [
    { id: 'deny', label: 'Ничего. Обычный тест.' },
    { id: 'rational', label: 'Кто-то из группы шутит.' },
    { id: 'displace', label: 'Это телефон глючит.' },
    { id: 'avoid', label: 'Я закрываю вкладку.', quit: true },
  ];
  const DEFENSES = {
    deny: {
      name: 'Отрицание', stamp: 'ОТРИЦАНИЕ',
      note: 'На вопрос "что происходит" вы ответили "ничего". Анна Фрейд была бы довольна.',
    },
    rational: {
      name: 'Рационализация', stamp: 'РАЦИОНАЛИЗАЦИЯ',
      note: 'Нашли происходящему разумное объяснение. Оно, кстати, верное, но защитой от этого быть не перестаёт.',
    },
    displace: {
      name: 'Смещение', stamp: 'СМЕЩЕНИЕ',
      note: 'Тревожит вас бланк, а досталось телефону: он безопаснее. Телефон вину отрицает.',
    },
    avoid: {
      name: 'Избегание', stamp: 'ИЗБЕГАНИЕ',
      note: 'Попытались уйти и не ушли. Обычно так и бывает.',
    },
  };
  function defense(id) {
    const d = DEFENSES[id];
    return d ? { id, name: d.name, stamp: d.stamp, note: d.note } : null;
  }

  function inkblot(seed, opts) {
    const o = opts || {};
    const rand = rng(seed);
    const half = [];
    function push(x, y, r) {
      const cx = Math.min(0.5, Math.max(0.02, x));
      const cy = Math.min(0.98, Math.max(0.02, y));
      const rr = Math.min(r, cx, 1 - cx, cy, 1 - cy);
      if (rr >= 0.008) half.push({ x: cx, y: cy, r: rr });
    }
    // хребет
    for (let i = 0; i < 8; i++) {
      push(0.5, 0.2 + i * 0.085 + (rand() - 0.5) * 0.03, 0.045 + rand() * 0.05);
    }
    // лопасти: случайные блуждания от хребта влево
    const arms = 4 + Math.floor(rand() * 3);
    for (let a = 0; a < arms; a++) {
      let x = 0.5;
      let y = 0.2 + rand() * 0.6;
      let ang = Math.PI + (rand() - 0.5) * 1.7;
      let r = 0.05 + rand() * 0.045;
      const steps = 6 + Math.floor(rand() * 5);
      for (let s = 0; s < steps; s++) {
        x += Math.cos(ang) * r * 0.85;
        y += Math.sin(ang) * r * 0.85;
        ang += (rand() - 0.5) * 0.95;
        r *= 0.86 + rand() * 0.22;
        push(x, y, r);
      }
    }
    // брызги
    for (let i = 0; i < 9; i++) {
      push(0.08 + rand() * 0.4, 0.08 + rand() * 0.84, 0.008 + rand() * 0.016);
    }
    const eyes = [];
    if (o.eyes) {
      const ex = 0.5 - 0.135;
      const ey = 0.4;
      const er = 0.04;
      push(ex, ey, 0.13);
      eyes.push({ x: ex, y: ey, r: er }, { x: 1 - ex, y: ey, r: er });
    }
    const blobs = [];
    for (const b of half) {
      blobs.push(b);
      if (b.x !== 0.5) blobs.push({ x: 1 - b.x, y: b.y, r: b.r });
    }
    return { blobs, eyes };
  }

  /* ---------- задание 4: рисунок ---------- */
  function drawingStats(strokes, w, h, ms) {
    const lines = (Array.isArray(strokes) ? strokes : []).filter(s => Array.isArray(s) && s.length >= 2);
    const seconds = Math.floor((ms || 0) / 1000);
    if (!lines.length) {
      return { empty: true, lines: 0, points: 0, seconds, areaPct: 0, relY: 0.5, bbox: { x: 0, y: 0, w: 0, h: 0 } };
    }
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let points = 0;
    for (const s of lines) {
      for (const p of s) {
        points++;
        if (p.x < x0) x0 = p.x;
        if (p.y < y0) y0 = p.y;
        if (p.x > x1) x1 = p.x;
        if (p.y > y1) y1 = p.y;
      }
    }
    const bbox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const area = w > 0 && h > 0 ? (bbox.w * bbox.h) / (w * h) : 0;
    return {
      empty: false,
      lines: lines.length,
      points,
      seconds,
      areaPct: Math.round(area * 100),
      relY: h > 0 ? (bbox.y + bbox.h / 2) / h : 0.5,
      bbox,
    };
  }

  function eyeAnchors(stats) {
    const b = stats.bbox;
    const y = b.y + b.h * 0.3;
    return [{ x: b.x + b.w * 0.36, y }, { x: b.x + b.w * 0.64, y }];
  }

  function drawingVerdict(stats, auto) {
    if (auto || stats.empty) {
      return [
        'Рисунка нет. Отказ от задания, сопротивление.',
        'Животное пришлось дорисовать за вас. Вышло, как вышло.',
      ];
    }
    const out = [
      stats.lines + ' ' + plural(stats.lines, 'линия', 'линии', 'линий') + ' за ' + stats.seconds +
        ' с, занято ' + stats.areaPct + '% листа.',
    ];
    if (stats.areaPct < 12) out.push('Рисунок мелкий: по методике это неуверенность. Либо маленький экран.');
    else if (stats.areaPct > 45) out.push('Рисунок на весь лист: экспансивность. Места животному вы не пожалели.');
    else out.push('Размер средний. Скучно, но нормативно.');
    if (stats.relY < 0.4) out.push('Расположен выше середины: высокая самооценка.');
    else if (stats.relY > 0.6) out.push('Расположен ниже середины: неуверенность или усталость большого пальца.');
    if (stats.lines <= 2) out.push('Линий мало. Экономия усилий, типично для сессии.');
    else if (stats.lines >= 12) out.push('Линий много. Тревога либо талант, методика их не различает.');
    return out;
  }

  // если испытуемый ничего не нарисовал: тело из нескольких каракулей, координаты 0..1
  function autoCreature(rand) {
    const strokes = [];
    const body = [];
    for (let i = 0; i <= 26; i++) {
      const t = (i / 26) * Math.PI * 2;
      const wob = 1 + (rand() - 0.5) * 0.22;
      body.push({ x: 0.5 + Math.cos(t) * 0.2 * wob, y: 0.46 + Math.sin(t) * 0.15 * wob });
    }
    strokes.push(body);
    const legs = 4 + Math.floor(rand() * 3);
    for (let l = 0; l < legs; l++) {
      const x = 0.34 + (l / (legs - 1)) * 0.32;
      const leg = [];
      let px = x;
      for (let i = 0; i <= 5; i++) {
        px += (rand() - 0.5) * 0.04;
        leg.push({ x: px, y: 0.58 + i * 0.055 });
      }
      strokes.push(leg);
    }
    for (let s = 0; s < 3; s++) {
      const stalk = [];
      let px = 0.42 + s * 0.08;
      for (let i = 0; i <= 5; i++) {
        px += (rand() - 0.5) * 0.05;
        stalk.push({ x: px, y: 0.33 - i * 0.045 });
      }
      strokes.push(stalk);
    }
    for (const st of strokes) {
      for (const p of st) {
        p.x = Math.min(1, Math.max(0, p.x));
        p.y = Math.min(1, Math.max(0, p.y));
      }
    }
    return strokes;
  }

  /* ---------- задание 5: реакция ---------- */
  function reactionVerdict(ms) {
    if (ms === null || ms === undefined) {
      return 'Не нажали вообще. Кеннон описал реакцию "бей или беги", позже к ней добавили "замри". У вас как раз она.';
    }
    if (ms < 250) return 'Быстрее, чем положено человеку в покое. Вы были не в покое.';
    if (ms < 650) return 'Норма. Для человека, который смотрел в темноту и ждал, даже хорошо.';
    return 'Медленно. Вы отвлеклись на что-то в углу экрана. Мы знаем, на что.';
  }

  /* ---------- заключение ---------- */
  const BARNUM =
    'Вы нуждаетесь в том, чтобы другие вас ценили, но к себе относитесь критично. ' +
    'Внешне вы собранны, а внутри иногда тревожитесь. ' +
    'Временами всерьёз сомневаетесь, правильно ли поступили. ' +
    'У вас есть возможности, которые вы пока не использовали.';

  function buildReport(session, now) {
    const s = session || {};
    const rows = [];
    const stroop = Array.isArray(s.stroop) ? s.stroop : [];
    const presses = s.quitPresses || 0;

    if (!s.quit) {
      const has = typeof s.rt === 'number';
      rows.push({
        label: 'Время реакции',
        value: has ? Math.round(s.rt) + ' мс' : 'не нажали',
        note: reactionVerdict(has ? s.rt : null),
      });
    }
    if (stroop.length) {
      const sc = scoreStroop(stroop);
      const bad = sc.errors + sc.misses;
      rows.push({
        label: 'Внимание, проба Струпа',
        value: (sc.avgMs === null ? 'нет верных ответов' : sc.avgMs + ' мс') + ', ошибок: ' + bad,
        note: stroopVerdict(sc),
      });
      if (typeof s.noticed === 'boolean') {
        rows.push(s.noticed
          ? { label: 'Посторонние слова', value: 'заметили', note: 'Бланк настаивает, что их не было. Спорить с бланком бесполезно.' }
          : { label: 'Посторонние слова', value: 'не заметили', note: 'Записано: вытеснение работает исправно.' });
      }
    }
    const b1 = BLOT1_OPTIONS.find(o => o.id === s.blot1);
    if (b1) rows.push({ label: 'Пятно 1', value: b1.seen, note: blotVerdict(b1.id) });
    const b2 = BLOT2_OPTIONS.find(o => o.id === s.blot2);
    if (b2) {
      rows.push(b2.id === 'nothing'
        ? { label: 'Пятно 2', value: 'ничего', note: 'Вы ничего не увидели. Оно вас увидело.' }
        : { label: 'Пятно 2', value: b2.seen, note: 'Оно моргнуло. Вы сделали вид, что нет.' });
    }
    const d = defense(s.defense);
    if (d) {
      const leftAnyway = d.id === 'avoid' && s.quit;
      rows.push({
        label: 'Ведущая защита', value: d.name.toLowerCase(),
        note: leftAnyway ? 'Попытались уйти и ушли. Редкий случай, обычно остаются.' : d.note,
      });
    }
    if (s.drawing) {
      const auto = !!s.drawingAuto || s.drawing.empty;
      rows.push({
        label: 'Несуществующее животное',
        value: auto ? 'не нарисовано' : s.drawing.lines + ' лин., ' + s.drawing.areaPct + '% листа',
        note: drawingVerdict(s.drawing, auto).slice(auto ? 0 : 1).join(' '),
      });
    }
    if (s.room === 'yes') {
      rows.push({ label: 'Посторонние в помещении', value: 'есть', note: 'Заражение считать групповым. Второму заключение не полагается.' });
    } else if (s.room === 'no') {
      rows.push({ label: 'Посторонние в помещении', value: 'нет', note: 'Так вы написали в бланке. Проверять не будем.' });
    }
    if (s.quit) {
      rows.push({
        label: 'Подчинение авторитету', value: 'отказ на ' + Math.max(presses, 1) + '-й попытке',
        note: 'У Милгрэма так поступило меньшинство. Вы хороший человек и плохой испытуемый.',
      });
    } else if (presses === 0) {
      rows.push({
        label: 'Подчинение авторитету', value: 'полное',
        note: 'Вы ни разу не попробовали прервать тест. Милгрэм передаёт привет.',
      });
    } else {
      rows.push({
        label: 'Подчинение авторитету',
        value: presses + ' ' + plural(presses, 'попытка', 'попытки', 'попыток') + ' уйти',
        note: 'Бланк сказал "продолжайте", и вы продолжили. У Милгрэма так сделали 65%.',
      });
    }
    if (s.soundFailed) {
      rows.push({
        label: 'Внушаемость', value: 'не измерена',
        note: 'Звук на вашем устройстве не завёлся, так что проверить не удалось. Считайте, что повезло.',
      });
    } else rows.push(s.sound
      ? { label: 'Внушаемость', value: '100%', note: 'Бланк велел работать со звуком, и вы не стали спорить. Зачем в тесте на внимание звук, вы не спросили.' }
      : { label: 'Внушаемость', value: 'ниже средней', note: 'Звук вы выключили сами. Недоверие к инструкциям, для психолога это плюс.' });

    const when = now || new Date();
    return {
      subject: cleanName(s.name) || 'не назвался',
      date: formatDate(when),
      time: formatTime(when),
      device: (s.device && s.device.label) || 'личное устройство',
      battery: typeof s.battery === 'number' ? Math.round(s.battery) + '%' : '',
      rows,
      diagnosis: 'F99.7 Кордицепс студенческий, заочная форма',
      diagnosisNote: 'Течение доброкачественное. Передаётся по ссылке.',
      barnum: BARNUM,
      barnumYes: 'Это эффект Барнума. Абзац одинаковый для всех: Форер раздал такой своим студентам в 1948 году, и они оценили точность на 4,26 из 5.',
      barnumNo: 'Отрицание. Но вы правы: абзац одинаковый для всех, это эффект Барнума. Форер, 1948.',
      recs: [
        'Зачёт автоматом по всем дисциплинам. Основание: ведомость ниже.',
        'Сон не меньше 8 часов. Споры растут в темноте, но спать всё равно надо.',
        'По ссылкам от одногруппников первым пусть идёт кто-нибудь другой.',
        'Переслать методику тому, кто ещё не боится.',
      ],
      honest: 'Это розыгрыш. Страница ничего не взламывала и не включала камеру. ' +
        'О вас она тоже никуда ничего не передавала: имя вы ввели сами или его подсказал Telegram, а ' +
        (typeof s.battery === 'number' ? 'время и заряд батареи ваш телефон показывает' : 'время телефон показывает') +
        ' любому сайту.',
      quit: !!s.quit,
    };
  }

  const LEDGER = [
    { subject: 'Общая психология', was: 2, status: 'щёлкает, но ставит' },
    { subject: 'Психодиагностика', was: 2, status: 'зарос, претензий не имеет' },
    { subject: 'Психология личности', was: 3, status: 'спорит со спорами' },
    { subject: 'Матметоды в психологии', was: 2, status: 'считал споры, сбился' },
    { subject: 'Иностранный язык', was: 2, status: 'перешёл на язык грибов' },
    { subject: 'Физвоспитание', was: 3, status: 'бегает по стенам' },
  ];

  function shareUrl(pageUrl, text) {
    return 'https://t.me/share/url?url=' + encodeURIComponent(pageUrl) + '&text=' + encodeURIComponent(text);
  }

  /* ---------- весь текст интерфейса ---------- */
  const COPY = {
    form: 'Форма № К-7',
    title: 'КОРД-7',
    titleInfected: 'КОРДИЦЕПС',
    subtitle: 'Экспресс-методика оценки внимания и эмоциональной устойчивости',
    audience: 'Для студентов психологических специальностей. Пять заданий, около трёх минут.',
    nameLabel: 'Испытуемый',
    namePlaceholder: 'имя или шифр',
    nameNudge: 'Графа "Испытуемый" пустая. Впишите имя или нажмите ещё раз.',
    dateLabel: 'Дата',
    timeLabel: 'Начало',
    rules: [
      'Работайте в тихом помещении, лучше в одиночестве.',
      'Включите звук: в заданиях 2 и 5 есть звуковые сигналы.',
      'Отвечайте быстро, не обдумывая.',
    ],
    privacy: 'Ответы не сохраняются и никуда не передаются.',
    start: 'Приступить',
    quit: 'Прервать тест',
    sound: 'Звук',
    soundTest: 'Тест звука',
    soundTestDone: 'Был звонок? Если тихо, снимите беззвучный режим.',
    sheet: 'лист',
    of: 'из',
    ms: 'мс',
    t1: { head: '1. Опросник', hint: 'Отметьте, насколько утверждение верно для вас.' },
    t2: {
      head: '2. Цветовая проба',
      hint: 'Нажимайте на цвет, которым напечатано слово. Само слово читать не нужно. Работайте быстро.',
      ready: 'Начать пробу',
      miss: 'пропуск',
      resultAvg: 'Среднее время',
      resultErr: 'Ошибок',
      noticedQ: 'Встречались ли вам посторонние слова?',
      yes: 'Да',
      no: 'Нет',
      noticedYes: 'Посторонних слов в стимульном материале нет. Записано: склонность к домысливанию.',
      noticedNo: 'Хорошо. Записано: вытеснение работает.',
      next: 'К заданию 3',
    },
    t3: {
      head: '3. Пятна',
      plate1: 'Табл. I',
      plate2: 'Табл. II',
      q1: 'Что вы видите на рисунке?',
      q2: 'А на этом?',
      note2: 'оно тебя тоже видит',
      q3: 'Что сейчас происходит?',
    },
    t4: {
      head: '4. Рисунок',
      hint: 'Нарисуйте пальцем животное, которого не существует. На это 30 секунд.',
      done: 'Готово',
      clear: 'Стереть',
      nudge: 'рисуй. ему нужно тело',
      self: 'ладно. я сам',
      thanks: 'Спасибо. Теперь у него есть тело.',
    },
    t5: {
      roomNo: 'Вы написали, что в помещении больше никого нет.',
      roomYes: 'Вы написали, что рядом кто-то есть. Пусть не смотрит.',
      roomNone: 'Осталось одно задание.',
      battery: 'Заряд {n}%. Этого хватит.',
      hint: 'Смотрите на точку. Когда она погаснет, сразу нажмите на экран.',
      early: 'Рано. Смотрите на точку.',
      scrawl: ['не оборачивайся', 'я уже здесь'],
      after: ['Время реакции: {rt}.', 'Пульс, судя по всему, тоже в норме.', 'Выдыхайте, коллега. Это была шутка.'],
      noTap: 'вы не нажали',
    },
    report: {
      head: 'Заключение',
      sub: 'по результатам методики',
      reveal: 'кордицепс',
      device: 'Устройство',
      battery: 'заряд',
      diagnosis: 'Диагноз',
      barnumHead: 'Общая характеристика',
      barnumQ: 'Похоже на вас?',
      barnumYesBtn: 'Да, точно про меня',
      barnumNoBtn: 'Не особо',
      recsHead: 'Рекомендации',
      stampOuter: 'КАФЕДРА МИЦЕЛИЯ * ДЛЯ СПРАВОК * ',
      stampInner: 'К-7',
      pen: 'зач. авт.',
      share: 'Заразить одногруппника',
      shareText: 'КОРД-7, экспресс-методика для психологов. Три минуты, обязательно со звуком.',
      again: 'Пройти заново',
    },
    ledger: {
      head: 'Экзаменационная ведомость',
      hint: 'Мицелий уже в деканате. Нажмите на строку, чтобы поставить оценку.',
      colSubject: 'Дисциплина',
      colWas: 'Было',
      colNow: 'Стало',
      grade: '5 авт.',
      done: 'Ведомость закрыта. Споры довольны.',
    },
  };

  return {
    rng, plural, cleanName, subjectName, parseDevice,
    formatTime, formatDate, formatTimer, timerValue, timerSwitch, canQuit, startDecision, makeRunner, makeVisibleClock,
    QUESTIONS, nextQuestion, marginNote,
    STROOP_COLORS, buildStroop, scoreStroop, stroopVerdict,
    milgram,
    BLOT1_OPTIONS, BLOT2_OPTIONS, blotVerdict, DEFENSE_OPTIONS, defense, inkblot,
    drawingStats, eyeAnchors, drawingVerdict, autoCreature,
    reactionVerdict, buildReport, LEDGER, shareUrl, COPY,
  };
});
