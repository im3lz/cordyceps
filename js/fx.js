/* КОРД-7: звук, вибрация и всё, что рисуется на canvas. Наружу ничего не отправляет. */
(function (root) {
  'use strict';

  const Fx = {};
  const mq = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
  Fx.reduce = !!(mq && mq.matches);
  if (mq && mq.addEventListener) mq.addEventListener('change', e => { Fx.reduce = e.matches; });
  // сценарий сообщает, скрыта ли страница (в том числе свёрнутое мини-приложение Telegram)
  let hiddenNow = () => false;
  Fx.setHidden = fn => { hiddenNow = fn; };
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const dprNow = () => Math.min(root.devicePixelRatio || 1, 2);

  /* ================= звук: всё синтезируется, файлов нет ================= */
  Fx.audio = (function () {
    let ctx = null;
    let out = null;
    let noiseBuf = null;
    let muted = false;
    const beds = {};
    let tickOn = false;
    let tickGap = 1000;
    let tickFlip = false;
    let tickTimer = 0;
    let heartOn = false;
    let heartBpm = 60;
    let heartTimer = 0;
    let onBeat = null;

    function init() {
      try {
        if (!ctx) {
          const AC = root.AudioContext || root.webkitAudioContext;
          if (!AC) return false;
          const made = new AC();
          const comp = made.createDynamicsCompressor();
          comp.threshold.value = -18;
          comp.knee.value = 8;
          comp.ratio.value = 12;
          comp.attack.value = 0.002;
          comp.release.value = 0.2;
          // потолок после компрессора: он сам добавляет усиление, а в наушниках рывок не должен бить по ушам
          const ceiling = made.createGain();
          ceiling.gain.value = 0.34;
          out = made.createGain();
          out.gain.value = muted ? 0 : 0.9;
          out.connect(comp);
          comp.connect(ceiling);
          ceiling.connect(made.destination);
          const len = made.sampleRate * 2;
          noiseBuf = made.createBuffer(1, len, made.sampleRate);
          const d = noiseBuf.getChannelData(0);
          for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
          ctx = made;
        }
        // после звонка или сворачивания iOS оставляет контекст остановленным
        if (ctx.state !== 'running') {
          const p = ctx.resume();
          if (p && p.catch) p.catch(() => {});
        }
        return true;
      } catch (e) {
        return false;
      }
    }

    function panned(node, p) {
      if (!p || !ctx.createStereoPanner) { node.connect(out); return; }
      const pn = ctx.createStereoPanner();
      pn.pan.value = clamp(p, -1, 1);
      node.connect(pn);
      pn.connect(out);
    }

    function env(g, t, gain, attack, dur) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    }

    function noise(o) {
      if (!ctx) return;
      const t = ctx.currentTime + (o.delay || 0);
      const dur = o.dur || 0.05;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const fl = ctx.createBiquadFilter();
      fl.type = o.type || 'bandpass';
      fl.frequency.setValueAtTime(o.f || 2000, t);
      if (o.f1) fl.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
      fl.Q.value = o.q || 1;
      const g = ctx.createGain();
      env(g, t, o.gain || 0.1, o.attack || 0.003, dur);
      src.connect(fl);
      fl.connect(g);
      panned(g, o.pan);
      src.start(t, Math.random() * 1.5);
      src.stop(t + dur + 0.05);
    }

    function tone(o) {
      if (!ctx) return;
      const t = ctx.currentTime + (o.delay || 0);
      const dur = o.dur || 0.2;
      const osc = ctx.createOscillator();
      osc.type = o.type || 'sine';
      osc.frequency.setValueAtTime(o.f || 440, t);
      if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide || dur));
      const g = ctx.createGain();
      env(g, t, o.gain || 0.1, o.attack || 0.005, dur);
      osc.connect(g);
      panned(g, o.pan);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    }

    /* --- постоянные слои: гул лампы и дрон --- */
    function bed(name) {
      if (!ctx) return null;
      if (beds[name]) return beds[name];
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(out);
      const add = (type, f, gain, dest) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = f;
        const og = ctx.createGain();
        og.gain.value = gain;
        o.connect(og);
        og.connect(dest || g);
        o.start();
        return o;
      };
      if (name === 'hum') {
        add('sine', 100, 1);
        add('sine', 200, 0.5);
        add('triangle', 400, 0.18);
      } else if (name === 'drone') {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 420;
        lp.Q.value = 3;
        lp.connect(g);
        add('sawtooth', 55, 0.5, lp);
        add('sawtooth', 55.7, 0.5, lp);
        add('sawtooth', 110.4, 0.28, lp);
        add('sawtooth', 164.2, 0.16, lp);
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.07;
        const lg = ctx.createGain();
        lg.gain.value = 190;
        lfo.connect(lg);
        lg.connect(lp.frequency);
        lfo.start();
        // малая секунда наверху: её слышно даже из динамика телефона
        const hi = ctx.createGain();
        hi.gain.value = 0.05;
        hi.connect(g);
        add('sine', 1244.5, 1, hi);
        add('sine', 1318.5, 0.8, hi);
        const trem = ctx.createOscillator();
        trem.frequency.value = 0.31;
        const tg = ctx.createGain();
        tg.gain.value = 0.035;
        trem.connect(tg);
        tg.connect(hi.gain);
        trem.start();
      }
      beds[name] = g;
      return g;
    }

    function level(name, v, tc) {
      const g = bed(name);
      if (g) g.gain.setTargetAtTime(v, ctx.currentTime, tc === undefined ? 0.6 : tc);
    }

    /* --- часы --- */
    function tickLoop() {
      if (!tickOn) return;
      tickFlip = !tickFlip;
      noise({ dur: 0.02, f: tickFlip ? 3300 : 2500, q: 7, gain: 0.06 });
      tone({ type: 'square', f: tickFlip ? 1900 : 1500, dur: 0.012, gain: 0.012 });
      tickTimer = setTimeout(tickLoop, tickGap);
    }
    function tickStart(gap) {
      if (gap) tickGap = gap;
      if (tickOn) return;
      tickOn = true;
      clearTimeout(tickTimer);
      tickTimer = setTimeout(tickLoop, 300);
    }
    function tickStop() {
      tickOn = false;
      clearTimeout(tickTimer);
    }

    /* --- сердце --- */
    function thump(gain, delay) {
      tone({ f: 72, f1: 38, dur: 0.17, gain, delay });
      tone({ type: 'triangle', f: 150, f1: 70, dur: 0.12, gain: gain * 0.55, delay });
      noise({ type: 'lowpass', f: 300, dur: 0.07, gain: gain * 0.5, delay });
      // динамик телефона ниже 250 Гц почти молчит: глухой стук в середине спектра слышно и без наушников
      noise({ f: 520, q: 1.6, dur: 0.07, gain: gain * 0.5, delay });
      tone({ type: 'triangle', f: 330, f1: 190, dur: 0.08, gain: gain * 0.3, delay });
    }
    function heartLoop() {
      if (!heartOn) return;
      thump(0.5, 0);
      thump(0.34, 0.17);
      if (onBeat) onBeat();
      heartTimer = setTimeout(heartLoop, 60000 / heartBpm);
    }
    function heart(bpm) {
      heartBpm = bpm;
      if (heartOn) return;
      heartOn = true;
      heartLoop();
    }
    function heartStop() {
      heartOn = false;
      clearTimeout(heartTimer);
    }

    /* --- одиночные звуки --- */
    const sfx = {
      key() {
        noise({ dur: 0.022, f: 1700 + Math.random() * 900, q: 3, gain: 0.05 });
        tone({ f: 190, dur: 0.02, gain: 0.03 });
      },
      pen() {
        noise({ dur: 0.15, f: 2400, f1: 4600, q: 2.5, gain: 0.06, attack: 0.02 });
      },
      paper() {
        noise({ type: 'lowpass', dur: 0.4, f: 700, f1: 3200, q: 0.7, gain: 0.09, attack: 0.09 });
      },
      stamp() {
        tone({ f: 130, f1: 44, dur: 0.2, gain: 0.6 });
        tone({ type: 'triangle', f: 260, f1: 90, dur: 0.1, gain: 0.25 });
        noise({ type: 'lowpass', f: 900, dur: 0.07, gain: 0.3 });
      },
      flick() {
        tone({ type: 'square', f: 120, dur: 0.1, gain: 0.03 });
        noise({ dur: 0.09, f: 5200, q: 5, gain: 0.03 });
      },
      // сухое щёлканье в горле: короткие резонансные щелчки, которые замедляются
      clicks(pan) {
        const n = 6 + Math.floor(Math.random() * 5);
        let at = 0;
        tone({ type: 'sawtooth', f: 78, f1: 52, dur: 0.3, gain: 0.05, pan });
        for (let i = 0; i < n; i++) {
          noise({ dur: 0.016, f: 1300 + Math.random() * 1500, q: 11, gain: 0.2, delay: at, pan });
          at += 0.045 + i * 0.011 + Math.random() * 0.02;
        }
      },
      whisper(pan) {
        for (let i = 0; i < 4; i++) {
          noise({ dur: 0.16, f: 1500 + Math.random() * 1400, q: 2.2, gain: 0.05, attack: 0.05, delay: i * 0.17, pan });
        }
      },
      // нарастающий шорох, пока существо летит к экрану
      rush(dur) {
        noise({ f: 500, f1: 3400, q: 1.4, dur: Math.max(0.12, dur), gain: 0.22, attack: Math.max(0.1, dur * 0.9) });
      },
      // удар в момент прилёта: короткий и резкий, без долгого шипения; при "меньше движения" вдвое тише
      sting() {
        if (!ctx) return;
        const k = Fx.reduce ? 0.5 : 1;
        noise({ type: 'lowpass', f: 6000, dur: 0.26, gain: 0.6 * k, attack: 0.004 });
        noise({ f: 900, f1: 2600, q: 4, dur: 0.6, gain: 0.4 * k, attack: 0.01 });
        tone({ f: 85, f1: 30, dur: 0.6, gain: 0.8 * k, attack: 0.004 });
        tone({ type: 'triangle', f: 170, f1: 60, dur: 0.4, gain: 0.4 * k, attack: 0.004 });
        tone({ type: 'square', f: 420, f1: 150, dur: 0.3, gain: 0.16 * k, attack: 0.003 });
        for (const f of [311, 329, 466, 622, 932]) {
          tone({ type: 'sawtooth', f, f1: f * 1.7, glide: 0.09, dur: 0.85, gain: 0.1 * k, attack: 0.004 });
        }
      },
      // проверка звука на титуле: обычный звонок
      check() { sfx.ding(); },
      ding() {
        tone({ f: 1318.5, dur: 1.5, gain: 0.12, attack: 0.002 });
        tone({ f: 2637, dur: 0.9, gain: 0.04, attack: 0.002 });
        tone({ type: 'triangle', f: 1975.5, dur: 1.1, gain: 0.03, attack: 0.002, delay: 0.09 });
      },
    };

    function silence(tc) {
      tickStop();
      heartStop();
      if (!ctx) return;
      for (const name of Object.keys(beds)) beds[name].gain.setTargetAtTime(0, ctx.currentTime, tc === undefined ? 0.3 : tc);
    }

    function setMuted(m) {
      muted = !!m;
      if (out) out.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.03);
    }

    // звук зовут из обработчиков нажатий: сбой звука не должен останавливать сценарий
    for (const name of Object.keys(sfx)) {
      const play = sfx[name];
      sfx[name] = function () {
        try { return play.apply(sfx, arguments); } catch (e) { return undefined; }
      };
    }

    return Object.assign({
      init, level, tickStart, tickStop, heart, heartStop, silence, setMuted,
      tickGap(g) { tickGap = g; },
      heartRate(b) { heartBpm = b; },
      onBeat(fn) { onBeat = fn; },
      muted() { return muted; },
      ready() { return !!ctx && ctx.state === 'running'; },
    }, sfx);
  })();

  /* ================= вибрация ================= */
  Fx.haptic = function (kind) {
    try {
      if (kind === 'beat' && Fx.reduce) return;
      const tg = root.Telegram && root.Telegram.WebApp;
      if (tg && tg.HapticFeedback && tg.platform && tg.platform !== 'unknown') {
        tg.HapticFeedback.impactOccurred(kind === 'beat' ? 'soft' : kind);
        return;
      }
      if (navigator.vibrate) {
        navigator.vibrate({ light: 8, medium: 20, heavy: [50, 30, 110], beat: [14, 150, 10] }[kind] || 10);
      }
    } catch (e) { /* вибрации может не быть, это не ошибка */ }
  };

  /* ================= свет ================= */
  Fx.lamp = (function () {
    let lampEl = null;
    let flickEl = null;
    return {
      init(l, f) { lampEl = l; flickEl = f; },
      // cx, cy, rx, ry в пикселях; без аргументов возвращает пятно на место по умолчанию
      aim(cx, cy, rx, ry) {
        if (!lampEl) return;
        const st = lampEl.style;
        if (cx === undefined) {
          for (const k of ['--lx', '--ly', '--lw', '--lh']) st.removeProperty(k);
          return;
        }
        st.setProperty('--lx', Math.round(cx) + 'px');
        st.setProperty('--ly', Math.round(cy) + 'px');
        st.setProperty('--lw', Math.round(rx) + 'px');
        st.setProperty('--lh', Math.round(ry) + 'px');
      },
      set(v, ms) {
        if (!lampEl) return;
        lampEl.style.transitionDuration = (ms === undefined ? 1200 : ms) + 'ms';
        lampEl.style.opacity = String(v);
      },
      flick() {
        Fx.audio.flick();
        if (!flickEl || Fx.reduce || !flickEl.animate) return;
        flickEl.animate(
          [{ opacity: 0 }, { opacity: 0.4 }, { opacity: 0.05 }, { opacity: 0.28 }, { opacity: 0 }],
          { duration: 420, easing: 'steps(5, end)' }
        );
      },
    };
  })();

  /* ================= плесень: гифы ползут от краёв экрана ================= */
  Fx.mould = (function () {
    let cv = null;
    let c = null;
    let W = 0;
    let H = 0;
    let tips = [];
    let rate = 0;
    let raf = 0;
    let total = 0;
    let dark = false;
    let acc = 0;
    let resizeTimer = 0;
    const MAX_TIPS = 240;
    const MAX_SEG = 24000;
    // на бумаге плесень тёмная, в темноте сразу рисуется светлой: без фильтров на весь экран
    const ink = a => (dark ? 'rgba(196,232,208,' : 'rgba(16,40,26,') + a + ')';

    function fit() {
      const d = dprNow();
      W = root.innerWidth;
      H = root.innerHeight;
      cv.width = Math.round(W * d);
      cv.height = Math.round(H * d);
      c.setTransform(d, 0, 0, d, 0, 0);
      c.lineCap = 'round';
    }

    // поворот экрана и клавиатура не должны стирать то, что уже наросло
    function resize() {
      if (!cv) return;
      const nw = root.innerWidth;
      const nh = root.innerHeight;
      if (nw === W && Math.abs(nh - H) < 150) return;
      let keep = null;
      if (cv.width > 0 && cv.height > 0 && total > 0) {
        keep = document.createElement('canvas');
        keep.width = cv.width;
        keep.height = cv.height;
        keep.getContext('2d').drawImage(cv, 0, 0);
      }
      const ow = W;
      const oh = H;
      fit();
      if (keep) c.drawImage(keep, 0, 0, W, H);
      for (const t of tips) { t.x *= W / (ow || W); t.y *= H / (oh || H); }
    }

    function tip(x, y, a, lifeScale) {
      if (tips.length >= MAX_TIPS) return;
      if (cv) cv.style.visibility = '';
      tips.push({ x, y, a, w: 0.6 + Math.random() * 0.9, life: (50 + Math.random() * 150) * (lifeScale || 1) });
    }

    function seedEdge(n, lifeScale) {
      for (let i = 0; i < n; i++) {
        const side = Math.floor(Math.random() * 4);
        const x = side === 0 ? 0 : side === 1 ? W : Math.random() * W;
        const y = side === 2 ? 0 : side === 3 ? H : Math.random() * H;
        const a = Math.atan2(H / 2 - y, W / 2 - x) + (Math.random() - 0.5) * 1.3;
        tip(x, y, a, lifeScale);
        tip(x, y, a + (Math.random() - 0.5), lifeScale);
      }
    }

    function seedCorner(n, lifeScale) {
      const x = Math.random() < 0.5 ? 0 : W;
      const y = Math.random() < 0.5 ? 0 : H;
      for (let i = 0; i < n; i++) {
        tip(x, y, Math.atan2(H / 2 - y, W / 2 - x) + (Math.random() - 0.5) * 1.5, lifeScale);
      }
    }

    // плодовое тело: шляпка на конце гифы и россыпь спор вокруг
    function fruit(x, y) {
      const r = (dark ? 1.5 : 1.1) + Math.random() * (dark ? 2 : 1.9);
      c.fillStyle = ink(dark ? 0.8 : 0.62);
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
      const n = 3 + Math.floor(Math.random() * 5);
      c.fillStyle = ink(0.42);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU;
        const d = r + 2 + Math.random() * 9;
        c.beginPath();
        c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, 0.5 + Math.random() * 0.8, 0, TAU);
        c.fill();
      }
    }

    const BUCKETS = [0.7, 1.0, 1.4];
    function advance() {
      const n = tips.length;
      const paths = [[], [], []];
      const fruits = [];
      for (let i = n - 1; i >= 0; i--) {
        const t = tips[i];
        const nx = t.x + Math.cos(t.a) * 2.3;
        const ny = t.y + Math.sin(t.a) * 2.3;
        paths[t.w < 0.85 ? 0 : t.w < 1.2 ? 1 : 2].push(t.x, t.y, nx, ny);
        total++;
        t.x = nx;
        t.y = ny;
        t.a += (Math.random() - 0.5) * 0.52;
        t.w *= 0.998;
        t.life--;
        if (Math.random() < 0.034 && tips.length < MAX_TIPS) {
          tips.push({ x: nx, y: ny, a: t.a + (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.6), w: t.w * 0.82, life: t.life * 0.72 });
        }
        if (t.life <= 0 || nx < -12 || ny < -12 || nx > W + 12 || ny > H + 12) {
          if (Math.random() < 0.4) fruits.push(nx, ny);
          tips.splice(i, 1);
        }
      }
      c.strokeStyle = ink((0.38 + Math.random() * 0.18).toFixed(2));
      for (let b = 0; b < 3; b++) {
        const seg = paths[b];
        if (!seg.length) continue;
        c.lineWidth = BUCKETS[b];
        c.beginPath();
        for (let k = 0; k < seg.length; k += 4) {
          c.moveTo(seg[k], seg[k + 1]);
          c.lineTo(seg[k + 2], seg[k + 3]);
        }
        c.stroke();
      }
      for (let k = 0; k < fruits.length; k += 2) fruit(fruits[k], fruits[k + 1]);
    }

    function frame() {
      raf = 0;
      if (rate <= 0 || total > MAX_SEG) return;
      // скорость дробная: 0.25 значит один шаг роста раз в четыре кадра, плесень ползёт, а не летит
      acc += rate;
      while (acc >= 1) {
        if (!tips.length) seedEdge(2, 0.6);
        advance();
        acc -= 1;
      }
      raf = root.requestAnimationFrame(frame);
    }

    function clear() {
      if (!c) return;
      c.clearRect(0, 0, W, H);
      tips = [];
      total = 0;
      cv.style.visibility = 'hidden';
    }

    return {
      init(canvas) {
        cv = canvas;
        c = cv.getContext('2d');
        fit();
        root.addEventListener('resize', () => {
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(resize, 160);
        });
      },
      seedEdge, seedCorner, clear,
      setRate(r) {
        rate = Fx.reduce ? Math.min(r, 0.15) : r;
        if (rate > 0 && !raf) raf = root.requestAnimationFrame(frame);
      },
      // смена мира: начинаем с чистого холста в нужном цвете
      setDark(on) {
        if (dark === !!on) return;
        dark = !!on;
        clear();
      },
      // пока экран залит чернилами, плесень успевает прорасти
      burst(steps) {
        if (!c) return;
        for (let i = 0; i < steps && total < MAX_SEG; i++) {
          if (!tips.length) seedEdge(2, 0.6);
          advance();
        }
      },
    };
  })();

  /* ================= чернильное пятно ================= */
  Fx.blot = function (canvas, data) {
    const c = canvas.getContext('2d');
    let open = 0;
    let openFrom = 0;
    let openTo = 0;
    let openT0 = -1;
    let grow = 1;
    let growFrom = 1;
    let growTo = 1;
    let growT0 = 0;
    let growMs = 1;
    let blinkT0 = -1;
    let look = 0;
    let alive = true;
    let raf = 0;
    let n = 0;
    const t0 = performance.now();

    const d = dprNow();
    const side = Math.max(60, canvas.offsetWidth) * d;
    canvas.width = side;
    canvas.height = side;

    function paint(now) {
      const w = canvas.width;
      const t = (now - t0) / 1000;
      c.fillStyle = '#fff';
      c.fillRect(0, 0, w, w);
      const m = w * 0.08;
      const s = w - m * 2;
      c.fillStyle = '#000';
      for (const b of data.blobs) {
        const breathe = Fx.reduce ? 1 : 1 + 0.035 * Math.sin(t * 1.25 + b.x * 9 + b.y * 7);
        c.beginPath();
        c.arc(w / 2 + (b.x - 0.5) * s * (1 + (grow - 1) * 0.35), m + b.y * s, b.r * s * breathe * grow, 0, TAU);
        c.fill();
      }
      if (open > 0.02) {
        // раскосые щели, а не кружки: внешние углы подняты
        c.fillStyle = '#fff';
        for (const e of data.eyes) {
          const tilt = e.x < 0.5 ? 0.3 : -0.3;
          c.beginPath();
          c.ellipse(m + e.x * s, m + e.y * s, e.r * s * 1.45, e.r * s * 0.74 * open, tilt, 0, TAU);
          c.fill();
        }
        // вертикальный зрачок: без него щель читается как просвет в кляксе
        if (open > 0.5) {
          c.fillStyle = '#000';
          for (const e of data.eyes) {
            c.beginPath();
            c.ellipse(m + (e.x + look) * s, m + e.y * s, e.r * s * 0.16, e.r * s * 0.5 * open, 0, 0, TAU);
            c.fill();
          }
        }
      }
    }

    function draw(now) {
      if (!alive) return;
      let moving = false;
      if (grow !== growTo) {
        const p = clamp((now - growT0) / growMs, 0, 1);
        grow = growFrom + (growTo - growFrom) * (p * p);
        moving = true;
      }
      if (openT0 >= 0) {
        const p = clamp((now - openT0) / 520, 0, 1);
        open = openFrom + (openTo - openFrom) * p;
        if (p >= 1) openT0 = -1;
        moving = true;
      }
      if (blinkT0 >= 0) {
        const p = (now - blinkT0) / 300;
        open = p >= 1 ? 1 : Math.abs(p * 2 - 1);
        if (p >= 1) blinkT0 = -1;
        moving = true;
      }
      // "дыхание" пятна хватает обновлять через кадр: фильтр размытия на холсте дорогой
      n++;
      if (moving || n === 1 || (!Fx.reduce && n % 2 === 0)) paint(now);
      raf = root.requestAnimationFrame(draw);
    }
    raf = root.requestAnimationFrame(draw);

    return {
      openEyes() { openFrom = open; openTo = 1; openT0 = performance.now(); },
      blink() { if (open > 0.9) blinkT0 = performance.now(); },
      eyesOpen() { return open > 0.9; },
      // зрачки сдвигаются: -1 влево, 1 вправо
      lookAt(dir) { look = clamp(dir, -1, 1) * 0.02; },
      growTo(g, ms) { growFrom = grow; growTo = g; growT0 = performance.now(); growMs = ms || 1; },
      stop() { alive = false; root.cancelAnimationFrame(raf); },
    };
  };

  /* ================= поле для рисунка ================= */
  Fx.pad = function (canvas) {
    const c = canvas.getContext('2d');
    const strokes = [];
    let d = 1;
    let W = 1;
    let H = 1;
    let cur = null;
    let curId = null;
    let enabled = true;
    let change = null;

    function style() {
      c.setTransform(d, 0, 0, d, 0, 0);
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.strokeStyle = '#1f3fa8';
      c.lineWidth = 2.6;
    }
    function seg(a, b) {
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }
    function redraw() {
      style();
      c.clearRect(0, 0, W, H);
      for (const s of strokes) for (let i = 1; i < s.length; i++) seg(s[i - 1], s[i]);
    }
    function size() {
      d = dprNow();
      W = Math.max(1, canvas.offsetWidth);
      H = Math.max(1, canvas.offsetHeight);
      canvas.width = Math.round(W * d);
      canvas.height = Math.round(H * d);
      redraw();
      return { w: W, h: H };
    }
    function pos(e) {
      const r = canvas.getBoundingClientRect();
      return {
        x: clamp((e.clientX - r.left) * (W / r.width), 0, W),
        y: clamp((e.clientY - r.top) * (H / r.height), 0, H),
      };
    }

    canvas.addEventListener('pointerdown', e => {
      if (!enabled || cur) return;
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
      curId = e.pointerId;
      cur = [pos(e)];
      strokes.push(cur);
      if (change) change('start');
    });
    canvas.addEventListener('pointermove', e => {
      if (!cur || !enabled || e.pointerId !== curId) return;
      const p = pos(e);
      const last = cur[cur.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 1.6) return;
      cur.push(p);
      seg(last, p);
    });
    const end = e => {
      if (!cur || (e && e.pointerId !== curId)) return;
      cur = null;
      if (change) change('end');
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);

    return {
      strokes,
      size,
      dims() { return { w: W, h: H }; },
      rect() { return canvas.getBoundingClientRect(); },
      clear() { strokes.length = 0; cur = null; redraw(); },
      enable(b) { enabled = b; if (!b) cur = null; },
      onChange(fn) { change = fn; },
      hide() { canvas.style.opacity = '0'; },
      // рисует готовые штрихи (координаты 0..1) как будто кто-то ведёт ручкой
      auto(norm, ms) {
        return new Promise(resolve => {
          const all = norm.map(s => s.map(p => ({ x: p.x * W, y: p.y * H })));
          const count = all.reduce((n, s) => n + s.length, 0);
          const t0 = performance.now();
          let drawn = 0;
          let si = 0;
          let pi = 0;
          style();
          function step(now) {
            const want = Math.min(count, Math.floor(((now - t0) / ms) * count) + 1);
            while (drawn < want && si < all.length) {
              const s = all[si];
              if (pi === 0) strokes.push([s[0]]);
              else {
                strokes[strokes.length - 1].push(s[pi]);
                seg(s[pi - 1], s[pi]);
              }
              pi++;
              drawn++;
              if (pi >= s.length) { si++; pi = 0; }
            }
            if (drawn < count) root.requestAnimationFrame(step);
            else resolve();
          }
          root.requestAnimationFrame(step);
        });
      },
    };
  };

  /* ================= существо: рисунок испытуемого, который ожил ================= */
  Fx.beast = (function () {
    let cv = null;
    let c = null;
    let W = 0;
    let H = 0;
    let raf = 0;
    let model = null;
    let st = { mode: 'off' };
    let motes = [];
    const INK = '207,233,220';

    function resize() {
      if (!cv) return;
      const d = dprNow();
      W = root.innerWidth;
      H = root.innerHeight;
      cv.width = Math.round(W * d);
      cv.height = Math.round(H * d);
      c.setTransform(d, 0, 0, d, 0, 0);
    }

    function setModel(strokes, stats, anchors) {
      const b = stats.bbox;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      const lines = strokes.filter(s => s.length >= 2).map(s => s.map(p => ({ x: p.x - cx, y: p.y - cy })));
      const bristles = [];
      for (const line of lines) {
        let acc = 0;
        for (let i = 1; i < line.length; i++) {
          const a = line[i - 1];
          const p = line[i];
          const dist = Math.hypot(p.x - a.x, p.y - a.y);
          acc += dist;
          if (acc >= 9 && dist > 0) {
            acc = 0;
            const side = Math.random() < 0.5 ? -1 : 1;
            bristles.push({
              x: p.x, y: p.y,
              a: Math.atan2(p.y - a.y, p.x - a.x) + side * (Math.PI / 2) + (Math.random() - 0.5) * 0.7,
              len: 5 + Math.random() * 17, ph: Math.random() * TAU,
            });
          }
        }
      }
      while (bristles.length > 380) bristles.splice(Math.floor(Math.random() * bristles.length), 1);
      const size = Math.max(b.w, b.h, 48);
      let eyes = anchors.map(e => ({ x: e.x - cx, y: e.y - cy }));
      if (eyes[1].x - eyes[0].x < 16) {
        eyes = [{ x: -8, y: eyes[0].y }, { x: 8, y: eyes[1].y }];
      }
      model = {
        lines, bristles, eyes, size, er: clamp(size * 0.045, 3.2, 9),
        mid: { x: (eyes[0].x + eyes[1].x) / 2, y: (eyes[0].y + eyes[1].y) / 2 },
        gap: eyes[1].x - eyes[0].x,
      };
    }

    function trace(t, jit) {
      let li = 0;
      c.beginPath();
      for (const line of model.lines) {
        for (let i = 0; i < line.length; i++) {
          const p = line[i];
          const px = p.x + Math.sin(t * 7.1 + i * 1.7 + li) * jit;
          const py = p.y + Math.cos(t * 6.3 + i * 2.3 + li * 2) * jit;
          if (i === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        li++;
      }
    }

    // свечение без shadowBlur: широкий полупрозрачный проход под основным штрихом
    function drawModel(x, y, scale, t, o) {
      if (!model) return;
      c.save();
      c.translate(x, y);
      c.scale(scale, scale);
      c.lineCap = 'round';
      c.lineJoin = 'round';
      const thin = 1 / Math.pow(scale, 0.35);
      if (o.glow > 0) {
        c.globalAlpha = o.alpha * 0.11 * o.glow;
        c.strokeStyle = 'rgb(170,255,205)';
        c.lineWidth = 8 * thin;
        trace(t, o.jit);
        c.stroke();
      }
      c.globalAlpha = o.alpha;
      c.strokeStyle = 'rgb(' + INK + ')';
      c.lineWidth = 2.6 * thin;
      trace(t, o.jit);
      c.stroke();
      if (o.growth > 0.01) {
        c.lineWidth = 0.9 * thin;
        c.beginPath();
        for (const br of model.bristles) {
          const a = br.a + Math.sin(t * 2.1 + br.ph) * 0.35;
          const len = br.len * o.growth;
          c.moveTo(br.x, br.y);
          c.lineTo(br.x + Math.cos(a) * len, br.y + Math.sin(a) * len);
        }
        c.stroke();
        if (o.growth > 0.6 && !o.bare) {
          c.fillStyle = 'rgb(' + INK + ')';
          c.beginPath();
          for (const br of model.bristles) {
            const a = br.a + Math.sin(t * 2.1 + br.ph) * 0.35;
            const len = br.len * o.growth;
            const bx = br.x + Math.cos(a) * len;
            const by = br.y + Math.sin(a) * len;
            c.moveTo(bx + 0.9, by);
            c.arc(bx, by, 0.9, 0, TAU);
          }
          c.fill();
        }
      }
      if (o.maw > 0.02) {
        // пасть: рваная дуга с зубцами под глазами, раскрывается, пока морда держится на экране
        const w = model.gap * 1.9;
        const my = model.mid.y + model.gap * (0.62 + 0.1 * o.maw);
        const teeth = 11;
        c.globalAlpha = o.alpha;
        c.lineWidth = 1.5 * thin;
        c.beginPath();
        for (let i = 0; i <= teeth; i++) {
          const k = i / teeth;
          const sag = Math.sin(k * Math.PI) * model.gap * 0.22;
          const bite = (i % 2 ? 1 : -1) * model.gap * 0.13 * o.maw;
          const px = model.mid.x - w / 2 + w * k + Math.sin(t * 9 + i) * o.jit * 0.2;
          const py = my + sag + bite;
          if (i === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        }
        c.stroke();
      }
      if (o.eyes > 0.02) {
        const blink = !o.stare && (t % 3.7) < 0.13 ? 0.12 : 1;
        const r = model.er * (0.55 + 0.45 * o.eyes);
        for (const e of model.eyes) {
          if (!o.stare) {
            c.globalAlpha = o.alpha * 0.13;
            c.fillStyle = 'rgb(170,255,205)';
            c.beginPath();
            c.arc(e.x, e.y, r * 1.7, 0, TAU);
            c.fill();
          }
          c.globalAlpha = o.alpha;
          c.fillStyle = o.stare ? '#ffe9e2' : '#f1fff6';
          c.beginPath();
          c.ellipse(e.x, e.y, r, r * o.eyes * blink, 0, 0, TAU);
          c.fill();
          c.fillStyle = '#020403';
          c.beginPath();
          c.ellipse(e.x, e.y, r * (o.pupil || 0.24), r * 0.82 * o.eyes * blink, 0, 0, TAU);
          c.fill();
        }
      }
      c.restore();
    }

    function drawMotes(t) {
      c.save();
      c.fillStyle = 'rgb(' + INK + ')';
      for (const m of motes) {
        m.x += m.vx + Math.sin(t * 0.6 + m.ph) * 0.08;
        m.y += m.vy;
        if (m.y < -6) { m.y = H + 6; m.x = Math.random() * W; }
        if (m.x < -6) m.x = W + 6;
        if (m.x > W + 6) m.x = -6;
        c.globalAlpha = m.a * (0.6 + 0.4 * Math.sin(t * 1.3 + m.ph));
        c.beginPath();
        c.arc(m.x, m.y, m.r, 0, TAU);
        c.fill();
      }
      c.restore();
    }

    function frame(now) {
      raf = 0;
      if (st.mode === 'off') { c.clearRect(0, 0, W, H); return; }
      const t = now / 1000;
      c.clearRect(0, 0, W, H);
      if (st.mode === 'wake') {
        const p = clamp((now - st.t0) / 2400, 0, 1);
        drawModel(st.x, st.y, st.scale, t, { alpha: 1, glow: p, jit: Fx.reduce ? 0 : 0.5 + p * 0.5, growth: p * 0.6, eyes: clamp((p - 0.35) * 2.5, 0, 1) });
      } else if (st.mode === 'lurk') {
        drawMotes(t);
        const k = clamp((now - st.t0) / 1800, 0, 1);
        const dx = st.tx - st.x;
        const dy = st.ty - st.y;
        st.x += dx * 0.012;
        st.y += dy * 0.012;
        if (Math.hypot(dx, dy) < 6 && now > st.hold) pickSpot(now);
        // показывается урывками: проступает на пару секунд и снова гаснет, чтобы к нему не привыкали
        const gate = Math.max(0, Math.sin(t * 0.55 + st.ph));
        const a = st.alpha * k * gate * gate;
        drawModel(st.x, st.y, st.scale, t, { alpha: a, glow: 0.8, jit: Fx.reduce ? 0 : 0.8, growth: 0.8, eyes: 1 });
      } else if (st.mode === 'lunge') {
        // время броска копится по кадрам с потолком на кадр: если страницу свернули посреди броска,
        // после возврата он продолжается с того же места, а не "пролетает" в фоне.
        // Свёрнутый Telegram может продолжать присылать кадры: тогда бросок просто стоит.
        if (hiddenNow()) {
          st.last = 0;
          raf = root.requestAnimationFrame(frame);
          return;
        }
        if (!st.last) st.last = now;
        st.el += Math.min(now - st.last, 50);
        st.last = now;
        const el = st.el;
        if (Fx.reduce) {
          // без рывка: морда просто проявляется и остаётся на месте
          const s = st.big * 0.45;
          if (!st.hit) { st.hit = true; if (st.impact) st.impact(); }
          drawModel(W / 2 - model.mid.x * s, H * 0.44 - model.mid.y * s, s, t,
            { alpha: clamp(el / 500, 0, 1), glow: 1, jit: 0, growth: 1, eyes: 1, bare: true, stare: true });
        } else {
          // короткий бросок к лицу, удар в момент прилёта, потом морда держится на весь экран
          const p = clamp(el / st.rush, 0, 1);
          const e = p * p;
          const hold = clamp((el - st.rush) / st.hold, 0, 1);
          if (p >= 1 && !st.hit) { st.hit = true; if (st.impact) st.impact(); }
          const s = (st.scale + (st.big - st.scale) * e) * (1 + hold * 0.08);
          const tx = W / 2 - model.mid.x * s;
          const ty = H * 0.44 - model.mid.y * s;
          const x = st.x + (tx - st.x) * e + (p >= 1 ? Math.sin(now * 0.09) * 5 : 0);
          const y = st.y + (ty - st.y) * e + (p >= 1 ? Math.cos(now * 0.11) * 4 : 0);
          // фон почти чёрный, красное только по краям
          const vg = c.createRadialGradient(W / 2, H * 0.44, Math.min(W, H) * 0.25, W / 2, H * 0.44, Math.max(W, H) * 0.75);
          vg.addColorStop(0, 'rgba(6,1,1,' + (0.9 * e).toFixed(3) + ')');
          vg.addColorStop(1, 'rgba(96,8,3,' + (0.8 * e).toFixed(3) + ')');
          c.fillStyle = vg;
          c.fillRect(0, 0, W, H);
          // зрачки сужаются и пасть раскрывается, пока морда смотрит в упор
          drawModel(x, y, s, t, { alpha: 1, glow: 0.7, jit: 1.2 + p * 3.5, growth: 1, eyes: 1, bare: true, stare: true, pupil: 0.24 - hold * 0.15, maw: clamp((p - 0.6) * 2.5, 0, 1) * (0.7 + hold * 0.3) });
        }
        if (el >= st.rush + st.hold) {
          const done = st.done;
          st = { mode: 'off' };
          c.clearRect(0, 0, W, H);
          if (done) done();
          return;
        }
      }
      raf = root.requestAnimationFrame(frame);
    }

    function pickSpot(now) {
      const edge = Math.floor(Math.random() * 4);
      const m = Math.min(W, H) * 0.16;
      st.tx = edge === 0 ? m : edge === 1 ? W - m : m + Math.random() * (W - 2 * m);
      st.ty = edge === 2 ? m * 1.2 : edge === 3 ? H - m : m + Math.random() * (H - 2 * m);
      st.hold = now + 900 + Math.random() * 1600;
    }

    function run() {
      if (!raf) raf = root.requestAnimationFrame(frame);
    }

    return {
      init(canvas) {
        cv = canvas;
        c = cv.getContext('2d');
        resize();
        root.addEventListener('resize', resize);
      },
      setModel,
      ready() { return !!model; },
      // существо просыпается прямо на месте рисунка
      wake(rect, padW, stats) {
        const k = rect.width / padW;
        st = {
          mode: 'wake', t0: performance.now(), scale: k,
          x: rect.left + (stats.bbox.x + stats.bbox.w / 2) * k,
          y: rect.top + (stats.bbox.y + stats.bbox.h / 2) * k,
        };
        run();
      },
      lurk() {
        if (!model) return;
        const now = performance.now();
        const scale = (Math.min(W, H) * 0.2) / model.size;
        motes = [];
        for (let i = 0; i < 34; i++) {
          motes.push({
            x: Math.random() * W, y: Math.random() * H, r: 0.6 + Math.random() * 1.3,
            vx: (Math.random() - 0.5) * 0.12, vy: -0.04 - Math.random() * 0.14,
            a: 0.06 + Math.random() * 0.18, ph: Math.random() * TAU,
          });
        }
        st = { mode: 'lurk', t0: now, scale, alpha: 0.34, ph: -0.4, x: W * 0.12, y: H * 0.85, tx: 0, ty: 0, hold: 0 };
        pickSpot(now);
        run();
      },
      near() {
        if (st.mode !== 'lurk') return;
        st.scale *= 1.45;
        st.alpha = Math.min(0.75, st.alpha + 0.2);
        // после раннего нажатия оно сразу проступает: ближе, чем было
        st.ph = Math.PI / 2 - (performance.now() / 1000) * 0.55;
        st.tx = W / 2 + (Math.random() < 0.5 ? -1 : 1) * W * 0.24;
        st.ty = H * 0.56;
        st.hold = performance.now() + 2500;
      },
      // rush: сколько длится бросок, hold: сколько морда держится на экране,
      // impact: вызывается в момент прилёта (звук удара, вспышка, вибрация)
      lunge(rush, hold, impact) {
        return new Promise(resolve => {
          if (!model) { if (impact) impact(); resolve(); return; }
          const from = st.mode === 'lurk' ? st : { x: W / 2, y: H / 2, scale: 0.4 };
          // глаза в конце занимают около 60% ширины экрана и остаются в кадре
          const big = Math.min((Math.max(W, H) * 2.2) / model.size, (W * 0.6) / model.gap);
          st = {
            mode: 'lunge', last: 0, el: 0, rush, hold, impact, hit: false,
            x: from.x, y: from.y, scale: from.scale, big, done: resolve,
          };
          run();
        });
      },
      off() {
        st = { mode: 'off' };
        if (c) c.clearRect(0, 0, W, H);
      },
    };
  })();

  root.Fx = Fx;
})(window);
