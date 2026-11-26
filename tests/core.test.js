'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const K = require('../js/core.js');

const ROOT = path.join(__dirname, '..');
const BANNED = /[«»—–…→’‘“”„]/;

function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(v => strings(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach(v => strings(v, out));
  return out;
}

test('cleanName: убирает разметку и мусор, режет длину', () => {
  assert.equal(K.cleanName('  Даня  '), 'Даня');
  assert.equal(K.cleanName('<b>Оля</b>'), 'bОляb');
  assert.equal(K.cleanName('Анна-Мария   Петрова'), 'Анна-Мария Петрова');
  assert.equal(K.cleanName('🔥🔥'), '');
  assert.equal(K.cleanName(null), '');
  assert.ok(K.cleanName('А'.repeat(80)).length <= 20);
});

test('subjectName: набранное важнее имени из Telegram', () => {
  assert.equal(K.subjectName({ typed: 'Ира', tgFirstName: 'Irina' }), 'Ира');
  assert.equal(K.subjectName({ typed: '  ', tgFirstName: 'Irina' }), 'Irina');
  assert.equal(K.subjectName({}), '');
});

test('parseDevice: узнаёт основные устройства', () => {
  const ua = {
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15',
    ipad: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36',
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36',
  };
  for (const [id, s] of Object.entries(ua)) assert.equal(K.parseDevice(s).id, id);
  assert.equal(K.parseDevice('').id, 'other');
  assert.equal(K.parseDevice(undefined).id, 'other');
  for (const s of [...Object.values(ua), '']) assert.ok(K.parseDevice(s).label.length > 2);
});

test('опросник: обе ветки вопроса про комнату доходят до конца', () => {
  const byId = Object.fromEntries(K.QUESTIONS.map(q => [q.id, q]));
  function walk(roomAnswer) {
    const seen = [];
    let id = K.QUESTIONS[0].id;
    let guard = 0;
    while (id && guard++ < 30) {
      const q = byId[id];
      assert.ok(q, 'нет вопроса ' + id);
      assert.ok(q.text.length > 5);
      assert.ok(q.options.length >= 2);
      seen.push(id);
      const answer = id === 'room' ? roomAnswer : q.options[q.options.length - 1].id;
      id = K.nextQuestion(id, answer);
    }
    return seen;
  }
  const no = walk('no');
  const yes = walk('yes');
  assert.ok(no.includes('roomSure') && !no.includes('roomReads'));
  assert.ok(yes.includes('roomReads') && !yes.includes('roomSure'));
  assert.equal(no[0], yes[0]);
  assert.ok(no.length >= 6);
  for (const q of ['roomSure', 'roomReads']) {
    for (const o of byId[q].options) assert.ok(K.marginNote(q, o.id), 'нет пометки для ' + q + '/' + o.id);
  }
  assert.equal(K.marginNote('q1', 'a1'), null);
});

test('Струп: 12 проб, цвет не совпадает со словом, посторонние слова идут по порядку', () => {
  const trials = K.buildStroop('Даня', K.rng(7));
  const inks = K.STROOP_COLORS.map(c => c.id);
  assert.equal(trials.length, 12);
  trials.forEach((t, i) => {
    assert.ok(inks.includes(t.ink));
    if (t.kind === 'color') {
      const own = K.STROOP_COLORS.find(c => c.word === t.word);
      assert.ok(own, 'слово не цвет: ' + t.word);
      assert.notEqual(own.id, t.ink);
    }
    if (i > 0) assert.notEqual(t.ink, trials[i - 1].ink);
  });
  assert.ok(trials.slice(0, 5).every(t => t.kind === 'color'));
  const intruders = trials.filter(t => t.kind === 'intruder').map(t => t.word);
  assert.deepEqual(intruders, ['ТИХО', 'НЕ', 'ОБОРАЧИВАЙСЯ', 'ДАНЯ']);
  assert.equal(trials[trials.length - 1].kind, 'intruder');
  assert.deepEqual(K.buildStroop('Даня', K.rng(7)), trials);
  const anon = K.buildStroop('', K.rng(7)).filter(t => t.kind === 'intruder').map(t => t.word);
  assert.equal(anon[anon.length - 1], 'ТЫ');
});

test('Струп: подсчёт', () => {
  const s = K.scoreStroop([
    { correct: true, ms: 500 }, { correct: true, ms: 700 },
    { correct: false, ms: 400 }, { correct: false, ms: null },
  ]);
  assert.deepEqual(s, { n: 4, errors: 1, misses: 1, avgMs: 600 });
  assert.equal(K.scoreStroop([{ correct: false, ms: null }]).avgMs, null);
  assert.equal(K.scoreStroop([]).avgMs, null);
  for (const sc of [s, K.scoreStroop([]), { n: 12, errors: 0, misses: 0, avgMs: 350 }, { n: 12, errors: 6, misses: 3, avgMs: 1400 }]) {
    assert.ok(K.stroopVerdict(sc).length > 10);
  }
});

test('Милгрэм: четыре понукания, на пятое отпускает', () => {
  const texts = new Set();
  for (let n = 1; n <= 4; n++) {
    const m = K.milgram(n);
    assert.equal(m.release, false);
    texts.add(m.text);
  }
  assert.equal(texts.size, 4);
  assert.equal(K.milgram(5).release, true);
  assert.equal(K.milgram(9).release, true);
  assert.ok(K.milgram(5).text.length > 10);
});

test('защиты и пятна: у каждого варианта есть вердикт', () => {
  assert.equal(K.DEFENSE_OPTIONS.length, 4);
  for (const o of K.DEFENSE_OPTIONS) {
    const d = K.defense(o.id);
    assert.ok(d.name && d.note && d.stamp);
  }
  assert.ok(K.DEFENSE_OPTIONS.some(o => o.quit));
  assert.equal(K.BLOT1_OPTIONS.length, 4);
  for (const o of K.BLOT1_OPTIONS) assert.ok(K.blotVerdict(o.id).length > 10);
  assert.equal(K.BLOT2_OPTIONS.length, 4);
});

test('пятно: повторяемо, симметрично, в границах, глаза закрыты чернилами', () => {
  const a = K.inkblot(11, { eyes: true });
  assert.deepEqual(K.inkblot(11, { eyes: true }), a);
  assert.notDeepEqual(K.inkblot(12, { eyes: true }).blobs, a.blobs);
  assert.ok(a.blobs.length >= 30);
  for (const b of a.blobs) {
    assert.ok(b.x - b.r >= -0.001 && b.x + b.r <= 1.001, 'x вне границ');
    assert.ok(b.y - b.r >= -0.001 && b.y + b.r <= 1.001, 'y вне границ');
    assert.ok(a.blobs.some(m => Math.abs(m.x - (1 - b.x)) < 1e-9 && m.y === b.y && m.r === b.r), 'нет зеркальной кляксы');
  }
  assert.equal(a.eyes.length, 2);
  assert.ok(Math.abs(a.eyes[0].x + a.eyes[1].x - 1) < 1e-9);
  for (const e of a.eyes) {
    assert.ok(a.blobs.some(b => Math.hypot(b.x - e.x, b.y - e.y) + e.r * 1.6 <= b.r), 'глаз не окружён чернилами');
  }
  assert.equal(K.inkblot(11, {}).eyes.length, 0);
});

test('рисунок: статистика и вердикт', () => {
  const empty = K.drawingStats([], 300, 300, 5000);
  assert.equal(empty.empty, true);
  assert.equal(empty.lines, 0);
  const strokes = [
    [{ x: 30, y: 30 }, { x: 150, y: 30 }, { x: 150, y: 120 }],
    [{ x: 60, y: 60 }, { x: 61, y: 61 }],
    [{ x: 10, y: 10 }],
  ];
  const s = K.drawingStats(strokes, 300, 300, 12400);
  assert.equal(s.empty, false);
  assert.equal(s.lines, 2, 'штрих из одной точки не считается линией');
  assert.equal(s.seconds, 12);
  assert.deepEqual(s.bbox, { x: 30, y: 30, w: 120, h: 90 });
  assert.equal(s.areaPct, 12);
  const eyes = K.eyeAnchors(s);
  assert.equal(eyes.length, 2);
  for (const e of eyes) {
    assert.ok(e.x >= 30 && e.x <= 150 && e.y >= 30 && e.y <= 120);
  }
  assert.ok(eyes[0].x < eyes[1].x);
  for (const [st, auto] of [[s, false], [empty, true], [K.drawingStats([[{ x: 0, y: 200 }, { x: 299, y: 299 }]], 300, 300, 900), false]]) {
    const v = K.drawingVerdict(st, auto);
    assert.ok(v.length >= 2);
    v.forEach(line => assert.ok(!/NaN|undefined|null/.test(line), line));
  }
});

test('автоматическое животное: есть что рисовать', () => {
  const strokes = K.autoCreature(K.rng(3));
  assert.ok(strokes.length >= 3);
  for (const st of strokes) {
    assert.ok(st.length >= 2);
    for (const p of st) assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
  }
});

test('время реакции: вердикт на все случаи', () => {
  const cases = [K.reactionVerdict(180), K.reactionVerdict(420), K.reactionVerdict(1900), K.reactionVerdict(null)];
  cases.forEach(c => assert.ok(c.length > 10));
  assert.notEqual(cases[0], cases[3]);
});

test('время: форматы', () => {
  const d = new Date(2026, 10, 26, 3, 7, 9);
  assert.equal(K.formatTime(d), '03:07');
  assert.equal(K.formatDate(d), '26.11.2026');
  assert.equal(K.formatTimer(0), '00:00');
  assert.equal(K.formatTimer(75.9), '01:15');
});

test('заключение: при любых ответах нет дыр в тексте', () => {
  const now = new Date(2026, 10, 26, 23, 41);
  const drawn = K.drawingStats([[{ x: 30, y: 30 }, { x: 150, y: 120 }]], 300, 300, 9000);
  const empty = K.drawingStats([], 300, 300, 30000);
  let count = 0;
  for (const name of ['Даня', '']) {
    for (const defense of [...K.DEFENSE_OPTIONS.map(o => o.id), null]) {
      for (const blot1 of [...K.BLOT1_OPTIONS.map(o => o.id), null]) {
        for (const room of ['yes', 'no', null]) {
          for (const quit of [false, true]) {
            const session = {
              name, device: K.parseDevice(''), battery: quit ? null : 43,
              room, roomFollow: room ? 'a' : null,
              stroop: quit ? [] : [{ correct: true, ms: 512 }, { correct: false, ms: null }],
              noticed: room === 'yes', blot1, blot2: blot1 ? K.BLOT2_OPTIONS[0].id : null, defense,
              quitPresses: quit ? 5 : (room === 'no' ? 2 : 0), quit,
              drawing: quit ? null : (room === 'yes' ? drawn : empty), drawingAuto: room !== 'yes',
              rt: room === 'no' ? null : 287, sound: room !== 'no',
            };
            const r = K.buildReport(session, now);
            count++;
            assert.ok(r.subject.length > 0);
            assert.equal(r.date, '26.11.2026');
            assert.ok(r.rows.length >= (quit ? 2 : 6), 'мало строк: ' + r.rows.length);
            assert.ok(/^F\d\d/.test(r.diagnosis));
            assert.ok(r.barnum.length > 60);
            assert.ok(r.recs.length >= 3);
            assert.ok(r.honest.length > 40);
            for (const s of strings(r)) {
              assert.ok(!/undefined|NaN|null|\[object/.test(s), 'дыра в тексте: ' + s);
              assert.ok(!BANNED.test(s), 'запрещённый символ: ' + s);
            }
            for (const row of r.rows) assert.ok(row.label && row.value && row.note);
          }
        }
      }
    }
  }
  assert.ok(count > 100);
  assert.equal(K.buildReport({ name: '', device: K.parseDevice(''), stroop: [], quit: true, quitPresses: 5 }, now).subject, 'не назвался');
});

test('ведомость: предметы и статусы преподавателей', () => {
  assert.ok(K.LEDGER.length >= 5);
  for (const row of K.LEDGER) {
    assert.ok(row.subject && row.status);
    assert.ok(row.was >= 2 && row.was <= 3);
  }
});

test('ссылка для пересылки кодируется', () => {
  const u = K.shareUrl('https://example.org/a b/', 'КОРД-7: 3 минуты & звук');
  assert.ok(u.startsWith('https://t.me/share/url?url='));
  assert.ok(!u.includes(' '));
  assert.ok(u.includes(encodeURIComponent('КОРД-7: 3 минуты & звук')));
});

test('во всём тексте только символы с клавиатуры', () => {
  for (const s of strings([K.QUESTIONS, K.COPY, K.LEDGER, K.DEFENSE_OPTIONS, K.BLOT1_OPTIONS, K.BLOT2_OPTIONS, K.STROOP_COLORS])) {
    assert.ok(!BANNED.test(s), 'запрещённый символ: ' + s);
  }
  for (const f of ['index.html', 'styles.css', 'js/core.js', 'js/fx.js', 'js/app.js']) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const m = text.match(BANNED);
    assert.ok(!m, f + ': запрещённый символ ' + (m && JSON.stringify(m[0])));
  }
});

test('страница не тянет старую версию и подключает скрипты по порядку', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const order = ['js/core.js', 'js/fx.js', 'js/app.js'].map(f => html.indexOf(f));
  assert.ok(order.every(i => i > 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(!/шутка|розыгрыш/i.test(html), 'первый экран не должен выдавать розыгрыш');
  assert.ok(/lang="ru"/.test(html));
});

test('сценарий ссылается только на существующий текст и существующие функции', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const refs = new Set(app.match(/\bC(?:\.[A-Za-z0-9_]+)+/g));
  assert.ok(refs.size > 30);
  for (const ref of refs) {
    let node = K.COPY;
    for (const key of ref.split('.').slice(1)) {
      if (typeof node === 'string' || Array.isArray(node)) break;
      assert.ok(node && key in node, 'нет текста ' + ref);
      node = node[key];
    }
  }
  for (const ref of new Set(app.match(/\bK\.[A-Za-z0-9_]+/g))) {
    assert.ok(ref.slice(2) in K, 'нет в core.js: ' + ref);
  }
  const fx = fs.readFileSync(path.join(ROOT, 'js/fx.js'), 'utf8');
  for (const ref of new Set(app.match(/\bFx\.(audio|beast|mould|lamp)\.[A-Za-z0-9_]+/g))) {
    const name = ref.split('.')[2];
    assert.ok(new RegExp('\\b' + name + '\\b\\s*[(:,]').test(fx), 'нет в fx.js: ' + ref);
  }
});

/* ---------- поведение веток: каждая проверка ломается, если перепутать условие ---------- */
const NOW = new Date(2026, 10, 26, 23, 41);
const DRAWN = K.drawingStats([[{ x: 30, y: 30 }, { x: 150, y: 120 }]], 300, 300, 9000);
function session(over) {
  return Object.assign({
    name: 'А', device: K.parseDevice(''), stroop: [{ correct: true, ms: 500 }], noticed: true,
    quitPresses: 0, quit: false, drawing: DRAWN, drawingAuto: false, rt: 300, sound: true,
    room: 'yes', blot1: 'bat', blot2: 'face', defense: 'deny',
  }, over);
}
function row(over, label) {
  return K.buildReport(session(over), NOW).rows.find(r => r.label === label);
}

test('заключение: отказ, попытки уйти и полное подчинение различаются', () => {
  assert.equal(row({ quit: true, quitPresses: 5 }, 'Время реакции'), undefined);
  assert.equal(row({ quit: true, quitPresses: 5 }, 'Подчинение авторитету').value, 'отказ на 5-й попытке');
  assert.equal(row({ quitPresses: 0 }, 'Подчинение авторитету').value, 'полное');
  assert.equal(row({ quitPresses: 1 }, 'Подчинение авторитету').value, '1 попытка уйти');
  assert.equal(row({ quitPresses: 2 }, 'Подчинение авторитету').value, '2 попытки уйти');
  assert.ok(row({}, 'Время реакции'));
});

test('заключение: звук, посторонние слова, комната, пятно 2, рисунок', () => {
  assert.equal(row({ sound: true }, 'Внушаемость').value, '100%');
  assert.equal(row({ sound: false }, 'Внушаемость').value, 'ниже средней');
  assert.ok(/выключили/.test(row({ sound: false }, 'Внушаемость').note));
  assert.ok(!/включили звук, потому что/.test(row({ sound: true }, 'Внушаемость').note), 'звук включён по умолчанию, человек его не включал');
  assert.equal(row({ noticed: true }, 'Посторонние слова').value, 'заметили');
  assert.equal(row({ noticed: false }, 'Посторонние слова').value, 'не заметили');
  assert.equal(row({ room: 'yes' }, 'Посторонние в помещении').value, 'есть');
  assert.equal(row({ room: 'no' }, 'Посторонние в помещении').value, 'нет');
  assert.equal(row({ blot2: 'nothing' }, 'Пятно 2').value, 'ничего');
  assert.equal(row({ blot2: 'face' }, 'Пятно 2').value, 'лицо');
  assert.notEqual(row({ blot2: 'nothing' }, 'Пятно 2').note, row({ blot2: 'face' }, 'Пятно 2').note);
  assert.equal(row({ drawingAuto: true }, 'Несуществующее животное').value, 'не нарисовано');
  assert.ok(/лин\./.test(row({ drawingAuto: false }, 'Несуществующее животное').value));
});

test('рисунок: положение, размер и число линий толкуются в нужную сторону', () => {
  const st = over => Object.assign({ empty: false, lines: 5, seconds: 9, areaPct: 30, relY: 0.5 }, over);
  const text = over => K.drawingVerdict(st(over), false).join(' ');
  assert.ok(/выше середины/.test(text({ relY: 0.2 })));
  assert.ok(/ниже середины/.test(text({ relY: 0.8 })));
  assert.ok(!/середины/.test(text({ relY: 0.5 })));
  assert.ok(/мелкий/.test(text({ areaPct: 5 })));
  assert.ok(/весь лист/.test(text({ areaPct: 60 })));
  assert.ok(/мало/.test(text({ lines: 1 })));
  assert.ok(/много/.test(text({ lines: 15 })));
  assert.ok(/^1 линия /.test(text({ lines: 1 })));
  assert.ok(/^2 линии /.test(text({ lines: 2 })));
  assert.ok(/^5 линий /.test(text({ lines: 5 })));
  assert.ok(/^11 линий /.test(text({ lines: 11 })));
  assert.ok(/^21 линия /.test(text({ lines: 21 })));
  assert.ok(/^22 линии /.test(text({ lines: 22 })));
});

test('пороги Струпа и времени реакции', () => {
  const sv = (avgMs, errors, misses) => K.stroopVerdict({ n: 12, errors, misses, avgMs });
  assert.ok(/Ни одного/.test(sv(null, 0, 12)));
  assert.ok(/Много ошибок/.test(sv(500, 2, 2)));
  assert.ok(!/Много ошибок/.test(sv(500, 2, 1)));
  assert.ok(/Быстро/.test(sv(749, 0, 0)));
  assert.ok(/неторопливый/.test(sv(750, 0, 0)));
  assert.ok(/Быстрее/.test(K.reactionVerdict(249)));
  assert.ok(/Норма/.test(K.reactionVerdict(250)));
  assert.ok(/Норма/.test(K.reactionVerdict(649)));
  assert.ok(/Медленно/.test(K.reactionVerdict(650)));
  const frozen = K.reactionVerdict(null);
  assert.ok(/замри/.test(frozen));
  assert.ok(!/три реакции/.test(frozen), 'Кеннон описал две реакции, "замри" добавили позже');
});

test('защита про телефон не называется проекцией', () => {
  const names = K.DEFENSE_OPTIONS.map(o => K.defense(o.id).name);
  assert.ok(!names.includes('Проекция'));
  assert.equal(new Set(names).size, 4);
});

test('таймер: обратный отсчёт и заморозка идут от того, что на экране', () => {
  const s0 = K.timerSwitch(null, 'normal', 0);
  assert.equal(K.timerValue(s0, 42), 42);
  const s1 = K.timerSwitch(s0, 'reverse', 40);
  assert.equal(K.timerValue(s1, 40), 40);
  assert.equal(K.timerValue(s1, 44), 30);
  assert.equal(K.timerValue(s1, 500), 0);
  const s2 = K.timerSwitch(s1, 'frozen', 44);
  assert.equal(K.timerValue(s2, 44), 30);
  assert.equal(K.timerValue(s2, 900), 30, 'замороженный таймер не прыгает на реальное время');
});

test('"Прервать тест" не работает на титуле, в заключении и после выпуска', () => {
  assert.equal(K.canQuit({ phase: 'intro', quit: false }), false);
  assert.equal(K.canQuit({ phase: 'report', quit: false }), false);
  assert.equal(K.canQuit({ phase: 't1', quit: false }), true);
  assert.equal(K.canQuit({ phase: 't5', quit: false }), true);
  assert.equal(K.canQuit({ phase: 't5', quit: true }), false);
  assert.equal(K.canQuit(null), false);
});

test('сценарий ждёт только через прерываемые ожидания', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  // promise: это сам until(), он ждёт переданное обещание и потом проверяет, жив ли прогон
  const allowed = new Set(['sleep', 'until', 'typeOn', 'swap', 'say', 'plainWait', 'report', 'intro', 'STEPS', 'awake', 'promise']);
  const found = [...app.matchAll(/\bawait\s+([A-Za-z_$][\w$]*)/g)].map(m => m[1]);
  assert.ok(found.length > 40);
  for (const name of found) assert.ok(allowed.has(name), 'голое ожидание: await ' + name);
});

test('эффекты: всё, что зовёт сценарий, в fx.js действительно есть', () => {
  const vm = require('node:vm');
  const noop = () => {};
  const win = {
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    addEventListener: noop, requestAnimationFrame: noop, cancelAnimationFrame: noop,
    devicePixelRatio: 2, innerWidth: 375, innerHeight: 812,
  };
  const ctx = { window: win, navigator: {}, performance: { now: () => 0 }, setTimeout, clearTimeout, document: { hidden: false, createElement: () => ({}) } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/fx.js'), 'utf8'), ctx);
  const Fx = win.Fx;
  assert.ok(Fx && Fx.audio && Fx.beast && Fx.mould && Fx.lamp);
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const refs = new Set(app.match(/\bFx\.(?:audio|beast|mould|lamp)\.[A-Za-z0-9_]+/g));
  assert.ok(refs.size > 25);
  for (const ref of refs) {
    const [, ns, name] = ref.split('.');
    assert.equal(typeof Fx[ns][name], 'function', 'нет функции ' + ref);
  }
  for (const name of ['haptic', 'blot', 'pad']) assert.equal(typeof Fx[name], 'function');
  // без звукового контекста ничего не падает: звук просто молчит
  assert.equal(Fx.audio.init(), false);
  for (const fn of ['key', 'pen', 'paper', 'stamp', 'sting', 'ding', 'clicks', 'whisper', 'flick', 'check']) Fx.audio[fn]();
  Fx.audio.level('drone', 0.2);
  Fx.audio.silence();
  assert.equal(Fx.audio.ready(), false);
});

test('звук не обходит беззвучный режим телефона и не ломает запуск', () => {
  const fx = fs.readFileSync(path.join(ROOT, 'js/fx.js'), 'utf8');
  assert.ok(!/audioSession/.test(fx), 'беззвучный режим телефона не обходим');
  const vm = require('node:vm');
  const noop = () => {};
  const win = {
    matchMedia: () => ({ matches: false, addEventListener: noop }), addEventListener: noop,
    requestAnimationFrame: noop, cancelAnimationFrame: noop,
    AudioContext: function () { throw new Error('звук запрещён'); },
  };
  vm.runInNewContext(fx, { window: win, navigator: {}, performance: { now: () => 0 }, setTimeout, clearTimeout, document: { hidden: false } });
  assert.equal(win.Fx.audio.init(), false, 'ошибка создания звука не должна вылетать наружу');
});

/* ---------- третий заход: то, что пережило мутации у второго аудитора ---------- */
test('Милгрэм: понукания идут в том же порядке, что в опыте', () => {
  assert.equal(K.milgram(1).text, 'Пожалуйста, продолжайте.');
  assert.equal(K.milgram(2).text, 'Эксперимент требует, чтобы вы продолжали.');
  assert.ok(K.milgram(3).text.startsWith('Абсолютно необходимо'));
  assert.ok(K.milgram(4).text.startsWith('У вас нет другого выбора'));
});

test('Струп: цвет не повторяется подряд и не совпадает со словом при любом зерне', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const trials = K.buildStroop('Оля', K.rng(seed));
    for (let i = 0; i < trials.length; i++) {
      if (i > 0) assert.notEqual(trials[i].ink, trials[i - 1].ink, 'повтор цвета, зерно ' + seed);
      if (trials[i].kind === 'color') {
        assert.notEqual(K.STROOP_COLORS.find(c => c.word === trials[i].word).id, trials[i].ink);
      }
    }
  }
});

test('рисунок: положение считается по центру, границы "мало" и "много" линий', () => {
  const s = K.drawingStats([[{ x: 30, y: 30 }, { x: 150, y: 120 }]], 300, 300, 1000);
  assert.equal(s.relY, 0.25);
  const st = lines => K.drawingVerdict({ empty: false, lines, seconds: 5, areaPct: 30, relY: 0.5 }, false).join(' ');
  assert.ok(/мало/.test(st(2)));
  assert.ok(!/мало/.test(st(3)));
  assert.ok(!/много/.test(st(11)));
  assert.ok(/много/.test(st(12)));
});

test('заключение: пустой рисунок, заметка без повтора цифр, номер отказа из счётчика', () => {
  const empty = K.drawingStats([], 300, 300, 30000);
  assert.equal(row({ drawing: empty, drawingAuto: false }, 'Несуществующее животное').value, 'не нарисовано');
  assert.ok(!/занято/.test(row({}, 'Несуществующее животное').note), 'заметка не повторяет значение');
  assert.equal(row({ quit: true, quitPresses: 6 }, 'Подчинение авторитету').value, 'отказ на 6-й попытке');
  assert.equal(row({ quit: true, quitPresses: 3 }, 'Подчинение авторитету').value, 'отказ на 3-й попытке');
});

test('заключение: кто ушёл через "закрываю вкладку", тому не пишут "не ушли"', () => {
  const stayed = row({ defense: 'avoid', quit: false, quitPresses: 1 }, 'Ведущая защита').note;
  const left = row({ defense: 'avoid', quit: true, quitPresses: 5 }, 'Ведущая защита').note;
  assert.ok(/не ушли/.test(stayed));
  assert.ok(!/не ушли/.test(left));
  assert.ok(/ушли/.test(left));
});

test('заключение: первая строка о свежем испуге, звук различает "выключил" и "не было"', () => {
  assert.equal(K.buildReport(session({}), NOW).rows[0].label, 'Время реакции');
  assert.notEqual(K.buildReport(session({ quit: true, quitPresses: 5 }), NOW).rows[0].label, 'Время реакции');
  const none = row({ sound: false, soundFailed: true }, 'Внушаемость');
  assert.ok(!/выключили/.test(none.note), 'если звук не завёлся, человек его не выключал');
  assert.notEqual(none.value, row({ sound: false }, 'Внушаемость').value);
  assert.notEqual(none.value, '100%');
});

test('титул: пустую графу "Испытуемый" просят заполнить один раз', () => {
  assert.equal(K.startDecision('', false), 'nudge');
  assert.equal(K.startDecision('   ', false), 'nudge');
  assert.equal(K.startDecision('', true), 'go');
  assert.equal(K.startDecision('Оля', false), 'go');
  assert.ok(K.COPY.nameNudge.length > 20);
});

test('прогон: ожидания прерываются при новом запуске и ждут возврата во вкладку', async () => {
  let hidden = false;
  let wake = null;
  const timers = [];
  const run = K.makeRunner({
    wait: () => new Promise(r => timers.push(r)),
    hidden: () => hidden,
    whenVisible: () => new Promise(r => { wake = r; }),
  });
  const tick = () => new Promise(r => setImmediate(r));
  const state = p => { const s = { v: 'pending' }; p.then(() => { s.v = 'done'; }, e => { s.v = e === run.ABORT ? 'abort' : 'error'; }); return s; };

  run.start();
  const a = state(run.sleep(100));
  await tick();
  assert.equal(a.v, 'pending');
  timers.shift()();
  await tick();
  assert.equal(a.v, 'done');

  const b = state(run.sleep(100));
  run.start();
  timers.shift()();
  await tick();
  assert.equal(b.v, 'abort', 'старый прогон обязан оборваться');

  hidden = true;
  const c = state(run.sleep(100));
  timers.shift()();
  await tick();
  assert.equal(c.v, 'pending', 'пока вкладка в фоне, сценарий стоит');
  hidden = false;
  wake();
  await tick();
  assert.equal(c.v, 'done');

  assert.equal(await run.until(Promise.resolve(7)), 7);
  hidden = true;
  const d = state(run.until(Promise.resolve(1)));
  await tick();
  assert.equal(d.v, 'pending', 'ответ, пришедший в фоне, ждёт возврата: испуг не должен отыграть в пустоту');
  hidden = false;
  wake();
  await tick();
  assert.equal(d.v, 'done');

  const e = state(run.until(new Promise(r => setImmediate(r))));
  run.start();
  await tick();
  await tick();
  assert.equal(e.v, 'abort');
  const mine = run.current();
  run.alive(mine);
  run.start();
  assert.throws(() => run.alive(mine));
});

test('страница стартует без внешних скриптов', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(!/<script[^>]+src="https?:/.test(html), 'внешний скрипт в разметке задержит или сорвёт запуск');
});

test('тихий режим: ?mute в адресе запускает страницу без звука', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.ok(/let userMuted = [^;]*\.has\('mute'\)/.test(app), 'userMuted должен читаться из адреса');
  const fx = fs.readFileSync(path.join(ROOT, 'js/fx.js'), 'utf8');
  const m = fx.match(/ceiling\.gain\.value = ([0-9.]+)/);
  assert.ok(m && Number(m[1]) <= 0.35, 'потолок громкости не выше 0.35: в наушниках рывок не должен бить по ушам');
});

/* ---------- четвёртый заход: пробелы, найденные третьим аудитором ---------- */
test('опросник заканчивается на вопросе про комнату и не зацикливается', () => {
  for (const [room, last] of [['no', 'roomSure'], ['yes', 'roomReads']]) {
    let id = K.QUESTIONS[0].id;
    const seen = [];
    while (id && seen.length < 30) {
      seen.push(id);
      id = K.nextQuestion(id, id === 'room' ? room : 'a1');
    }
    assert.ok(seen.length < 30, 'опросник зациклился');
    assert.equal(seen[seen.length - 1], last);
    assert.equal(new Set(seen).size, seen.length, 'вопрос повторился');
  }
  assert.equal(K.nextQuestion('roomSure', 'sure'), null);
  assert.equal(K.nextQuestion('roomReads', 'no'), null);
});

test('заключение: "ушли" пишут только тому, кто выбрал "закрываю вкладку"', () => {
  const deny = row({ defense: 'deny', quit: true, quitPresses: 5 }, 'Ведущая защита').note;
  assert.equal(deny, K.defense('deny').note);
});

test('глаза существа стоят в верхней половине рисунка', () => {
  const s = K.drawingStats([[{ x: 30, y: 30 }, { x: 150, y: 230 }]], 300, 300, 1000);
  for (const e of K.eyeAnchors(s)) assert.ok(e.y < s.bbox.y + s.bbox.h / 2);
});

test('честное раскрытие говорит про заряд только когда страница его знала', () => {
  assert.ok(/заряд/.test(K.buildReport(session({ battery: 43 }), NOW).honest));
  assert.ok(!/заряд/.test(K.buildReport(session({ battery: null }), NOW).honest));
  assert.ok(/розыгрыш/.test(K.buildReport(session({ battery: null }), NOW).honest));
});

test('звук в обработчиках не может уронить сценарий', () => {
  const vm = require('node:vm');
  const noop = () => {};
  const boom = () => { throw new Error('узел звука сломан'); };
  const param = { value: 0, setValueAtTime: noop, exponentialRampToValueAtTime: noop, setTargetAtTime: noop };
  const node = () => ({ connect: noop, start: noop, stop: noop, gain: param, frequency: param, Q: param, pan: param,
    threshold: param, knee: param, ratio: param, attack: param, release: param, buffer: null, loop: false, type: '' });
  function AC() {
    this.state = 'running';
    this.currentTime = 0;
    this.sampleRate = 100;
    this.destination = {};
    this.createDynamicsCompressor = node;
    this.createGain = node;
    this.createBuffer = () => ({ getChannelData: () => new Float32Array(200) });
    this.createBufferSource = boom;
    this.createOscillator = boom;
    this.createBiquadFilter = node;
    this.resume = () => Promise.resolve();
  }
  const win = { matchMedia: () => ({ matches: false, addEventListener: noop }), addEventListener: noop,
    requestAnimationFrame: noop, cancelAnimationFrame: noop, AudioContext: AC };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/fx.js'), 'utf8'),
    { window: win, navigator: {}, performance: { now: () => 0 }, setTimeout, clearTimeout, document: { hidden: false } });
  assert.equal(win.Fx.audio.init(), true);
  for (const fn of ['key', 'pen', 'paper', 'stamp', 'sting', 'ding', 'clicks', 'whisper', 'flick', 'check', 'rush']) {
    assert.doesNotThrow(() => win.Fx.audio[fn](0.3), 'звук ' + fn + ' бросил исключение');
  }
});

/* ---------- пятый заход: замечания ворот Sol ---------- */
test('прогон: отсчёт времени идёт только пока страница на экране', async () => {
  let hidden = false;
  const pending = [];
  const run = K.makeRunner({
    wait: () => new Promise(r => pending.push(r)),
    hidden: () => hidden,
    whenVisible: () => new Promise(() => {}),
  });
  const tick = () => new Promise(r => setImmediate(r));
  const step = async () => { pending.shift()(); await tick(); };
  run.start();
  let result = 'pending';
  run.visibleWait(300, 100).then(v => { result = v; });
  await tick();
  await step();                 // 100 мс на экране
  hidden = true;
  for (let i = 0; i < 20; i++) await step();   // 2 секунды в фоне не считаются
  assert.equal(result, 'pending', 'время в фоне не должно расходовать срок задания');
  hidden = false;
  await step();
  assert.equal(result, 'pending');
  await step();
  assert.equal(result, true);

  // новый прогон тихо гасит старый отсчёт: без исключения и без срабатывания
  let old = 'pending';
  run.visibleWait(200, 100).then(v => { old = v; });
  await tick();
  run.start();
  await step();
  assert.equal(old, false);
});

function loadFx() {
  const vm = require('node:vm');
  const noop = () => {};
  const frames = [];
  const ctx2d = new Proxy({}, {
    get: (t, k) => (k === 'createRadialGradient' ? () => ({ addColorStop: noop }) : (k in t ? t[k] : noop)),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const win = {
    matchMedia: () => ({ matches: false, addEventListener: noop }), addEventListener: noop,
    requestAnimationFrame: fn => { frames.push(fn); return frames.length; }, cancelAnimationFrame: noop,
    devicePixelRatio: 2, innerWidth: 375, innerHeight: 812,
  };
  let now = 0;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/fx.js'), 'utf8'),
    { window: win, navigator: {}, performance: { now: () => now }, setTimeout, clearTimeout, document: { hidden: false } });
  const Fx = win.Fx;
  Fx.beast.init({ getContext: () => ctx2d, width: 0, height: 0 });
  const strokes = [[{ x: 30, y: 30 }, { x: 150, y: 30 }, { x: 150, y: 120 }, { x: 30, y: 120 }]];
  const stats = K.drawingStats(strokes, 300, 300, 1000);
  Fx.beast.setModel(strokes, stats, K.eyeAnchors(stats));
  return { Fx, frame: t => { now = t; const fn = frames.shift(); if (fn) fn(t); return !!fn; } };
}

test('бросок: сворачивание посреди броска не съедает испуг', async () => {
  const { Fx, frame } = loadFx();
  let hits = 0;
  let done = false;
  Fx.beast.lunge(280, 560, () => { hits++; }).then(() => { done = true; });
  frame(1000);
  frame(1016);
  frame(1032);
  frame(61032);                 // минута в фоне
  await new Promise(r => setImmediate(r));
  assert.equal(done, false, 'после возврата бросок продолжается с того же места');
  assert.equal(hits, 0, 'удар не должен отыграть в пустоту');
  let t = 61032;
  let guard = 0;
  while (!done && guard++ < 400) { t += 16; frame(t); await new Promise(r => setImmediate(r)); }
  assert.equal(hits, 1);
  assert.ok(done);
  assert.ok(guard > 30, 'после возврата бросок и удержание идут своё время, а не заканчиваются сразу');
});

test('бросок: остановленное существо уже не бьёт', async () => {
  const { Fx, frame } = loadFx();
  let hits = 0;
  Fx.beast.lunge(280, 560, () => { hits++; });
  frame(1000);
  frame(1100);
  Fx.beast.off();
  let t = 1100;
  for (let i = 0; i < 80; i++) { t += 16; frame(t); }
  assert.equal(hits, 0);
});

test('отказ на пятый раз сразу останавливает эффекты, а сроки заданий считаются по видимому времени', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const quit = app.slice(app.indexOf('function pressQuit()'), app.indexOf('async function release('));
  assert.ok(/stopEffects\(\)/.test(quit), 'при выпуске эффекты гасятся сразу, а не через секунду');
  const stop = app.slice(app.indexOf('function stopEffects()'), app.indexOf('function stopEffects()') + 600);
  assert.ok(/Fx\.beast\.off\(\)/.test(stop) && /Fx\.audio\.silence/.test(stop));
  assert.ok(!/setTimeout\(\(\) => finish\('time'\)/.test(app), 'срок рисунка не должен идти обычным таймером');
  assert.ok((app.match(/run\.visibleWait\(/g) || []).length >= 3, 'рисунок, Струп и ожидание нажатия считают видимое время');
});

test('смещение описано как перенос чувства на безопасный объект', () => {
  const d = K.defense('displace');
  assert.ok(/бланк/.test(d.note) && /телефон/.test(d.note));
});

test('заключение: увиденное в пятнах названо в именительном падеже', () => {
  assert.equal(row({ blot1: 'bat' }, 'Пятно 1').value, 'летучая мышь');
  assert.equal(row({ blot1: 'butterfly' }, 'Пятно 1').value, 'бабочка');
  assert.equal(row({ blot1: 'people' }, 'Пятно 1').value, 'два человека');
  assert.equal(row({ blot2: 'mask' }, 'Пятно 2').value, 'маска');
});

/* ---------- шестой заход: повторные ворота Sol ---------- */
test('бросок: пока приложение неактивно, кадры идут, а бросок стоит', async () => {
  const { Fx, frame } = loadFx();
  let hidden = false;
  Fx.setHidden(() => hidden);
  let hits = 0;
  let done = false;
  Fx.beast.lunge(280, 560, () => { hits++; }).then(() => { done = true; });
  frame(1000);
  frame(1016);
  hidden = true;
  let t = 1016;
  for (let i = 0; i < 300; i++) { t += 16; assert.ok(frame(t), 'цикл кадров не должен обрываться'); }
  await new Promise(r => setImmediate(r));
  assert.equal(hits, 0, 'в свёрнутом приложении удара быть не должно');
  assert.equal(done, false);
  hidden = false;
  let guard = 0;
  while (!done && guard++ < 400) { t += 16; frame(t); await new Promise(r => setImmediate(r)); }
  assert.equal(hits, 1);
  assert.ok(guard > 30, 'после возврата бросок идёт своё время целиком');
});

test('видимые часы: время в фоне не входит в измерения', () => {
  let now = 1000;
  let hidden = false;
  const clock = K.makeVisibleClock(() => now, () => hidden);
  const t0 = clock.now();
  now += 400;
  assert.equal(clock.now() - t0, 400);
  hidden = true; clock.sync();
  now += 60000;
  assert.equal(clock.now() - t0, 400, 'пока страница скрыта, часы стоят');
  hidden = false; clock.sync();
  now += 100;
  assert.equal(clock.now() - t0, 500);
  // повторные sync без смены состояния ничего не портят
  clock.sync(); clock.sync();
  now += 50;
  assert.equal(clock.now() - t0, 550);
});

test('сценарий меряет время ответа, реакции и рисунка видимыми часами', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const stages = app.slice(app.indexOf('async function task2()'), app.indexOf('function seal()'));
  assert.ok(!/performance\.now\(\)/.test(stages), 'в заданиях время берётся из vclock, а не из performance.now()');
  assert.ok((stages.match(/vclock\.now\(\)/g) || []).length >= 6);
  assert.ok(/Fx\.setHidden\(isHidden\)/.test(app));
});

test('при любом выходе из сценария полоски сроков отменяются и не копятся', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const restore = app.slice(app.indexOf('function restoreLight()'), app.indexOf('function restoreLight()') + 900);
  assert.ok(/dropBars\(\)/.test(restore));
  const drop = app.slice(app.indexOf('function dropBars()'), app.indexOf('function dropBars()') + 300);
  assert.ok(/\.cancel\(\)/.test(drop) && /bars\.clear\(\)/.test(drop));
});
