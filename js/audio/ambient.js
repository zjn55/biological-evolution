/* 演化 · 环境音
 * 背景层用音频文件（森林/流水）打底，WebAudio 再叠鸟鸣、动物叫声、
 * 雨天噪声与寒风。全部按需生成，不额外依赖音频素材。
 * M 键由 input.js 切换；音量由 settings 滑块或 M + ↑↓ 调整。
 */
(function () {
  'use strict';
  const EV = window.EV;

  const A = {
    ctx: null,
    master: null,
    water: null,
    rain: null,
    wind: null,
    enabled: false,
    volume: 0.70,
    state: null,
    birdTimer: null,
    callTimer: null,
    lastRain: -1,
    lastWind: -1,
    weather: 'clear',
    ready: false
  };

  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function noiseBuffer(ctx) {
    if (A._noise && A._noise.ctx === ctx) return A._noise.buf;
    const len = Math.floor(ctx.sampleRate * 2.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    A._noise = { ctx: ctx, buf: buf };
    return buf;
  }

  function noiseSource(ctx) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    src.start();
    return src;
  }

  function layer(ctx, src, type, freq, q, gain) {
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    if (q != null) filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(filter);
    filter.connect(g);
    g.connect(A.master);
    return { src: src, filter: filter, gain: g };
  }

  function ensure() {
    if (A.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      A.ctx = new AC();
    } catch (e) { return false; }
    const ctx = A.ctx;
    A.master = ctx.createGain();
    A.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 16;
    comp.ratio.value = 4;
    comp.attack.value = 0.02;
    comp.release.value = 0.25;
    A.master.connect(comp);
    comp.connect(ctx.destination);

    /* 流动水：低频水声 + 高压细流，低频加一个极慢的滤波器摆动。 */
    A.water = layer(ctx, noiseSource(ctx), 'lowpass', 720, 0.6, 0.16);
    const flowLfo = ctx.createOscillator();
    const flowDepth = ctx.createGain();
    flowLfo.frequency.value = 0.07;
    flowDepth.gain.value = 110;
    flowLfo.connect(flowDepth);
    flowDepth.connect(A.water.filter.frequency);
    flowLfo.start();
    A.water2 = layer(ctx, noiseSource(ctx), 'bandpass', 1500, 0.8, 0.035);

    /* 雨：宽频噪声 + 低频雨幕；无雨时增益为 0。 */
    A.rain = layer(ctx, noiseSource(ctx), 'highpass', 1000, 0.5, 0);
    A.rain2 = layer(ctx, noiseSource(ctx), 'lowpass', 260, 0.4, 0);
    A.wind = layer(ctx, noiseSource(ctx), 'lowpass', 320, 0.7, 0.025);
    A.ready = true;
    return true;
  }

  function chirp() {
    if (!A.enabled || !A.ctx) return;
    const ctx = A.ctx;
    const now = ctx.currentTime + 0.02;
    const pan = ctx.createStereoPanner();
    pan.pan.value = rand(-0.75, 0.75);
    pan.connect(A.master);
    const base = rand(1300, 3100);
    const notes = 2 + Math.floor(rand(0, 3));
    for (let i = 0; i < notes; i++) {
      const t = now + i * rand(0.045, 0.095);
      const dur = rand(0.055, 0.13);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i % 2 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(base * rand(0.92, 1.08), t);
      osc.frequency.exponentialRampToValueAtTime(base * rand(1.25, 1.75), t + dur * 0.55);
      osc.frequency.exponentialRampToValueAtTime(base * rand(0.78, 0.95), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(rand(0.008, 0.018), t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g);
      g.connect(pan);
      osc.start(t);
      osc.stop(t + dur + 0.03);
    }
  }

  /* 动物叫声：低沉短鸣 / 远距离长嚎 / 短促咕噜，随机挑一种。 */
  function animalCall() {
    if (!A.enabled || !A.ctx) return;
    const ctx = A.ctx;
    const now = ctx.currentTime + 0.03;
    const kind = Math.floor(rand(0, 3));
    const pan = ctx.createStereoPanner();
    pan.pan.value = rand(-0.9, 0.9);
    pan.connect(A.master);
    const dur = kind === 1 ? rand(1.2, 2.2) : rand(0.35, 0.9);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = kind === 1 ? 900 : 480;
    filt.Q.value = 0.8;
    if (kind === 0) {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(rand(150, 240), now);
      osc.frequency.exponentialRampToValueAtTime(rand(105, 155), now + dur);
    } else if (kind === 1) {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(rand(120, 170), now);
      osc.frequency.exponentialRampToValueAtTime(rand(260, 360), now + dur * 0.38);
      osc.frequency.exponentialRampToValueAtTime(rand(110, 160), now + dur);
    } else {
      osc.type = 'square';
      osc.frequency.setValueAtTime(rand(70, 105), now);
    }
    const amp = kind === 1 ? 0.010 : 0.016;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(amp, now + 0.06);
    g.gain.setValueAtTime(amp, now + dur * 0.72);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(filt);
    filt.connect(g);
    g.connect(pan);
    osc.start(now);
    osc.stop(now + dur + 0.05);
  }

  function scheduleBirds() {
    if (!A.enabled) return;
    const delay = A.weather === 'rain' ? rand(6500, 14000) : rand(2600, 7200);
    A.birdTimer = setTimeout(function () {
      A.birdTimer = null;
      if (!A.enabled) return;
      chirp();
      scheduleBirds();
    }, delay);
  }

  function scheduleCalls() {
    if (!A.enabled) return;
    A.callTimer = setTimeout(function () {
      A.callTimer = null;
      if (!A.enabled) return;
      animalCall();
      scheduleCalls();
    }, rand(6000, 16000));
  }

  function stopSchedules() {
    if (A.birdTimer) { clearTimeout(A.birdTimer); A.birdTimer = null; }
    if (A.callTimer) { clearTimeout(A.callTimer); A.callTimer = null; }
  }

  function applyGain() {
    if (!A.ctx) return;
    A.master.gain.setTargetAtTime(A.enabled ? A.volume * 0.55 : 0, A.ctx.currentTime, 0.25);
  }

  EV.AudioAmbient = {
    init(state) {
      A.state = state;
      try {
        const saved = parseFloat(localStorage.getItem('ev.audioVolume'));
        if (Number.isFinite(saved)) state.volume = clamp(saved, 0, 1);
      } catch (e) { /* 隐私模式忽略 */ }
      A.volume = state.volume;
    },

    setEnabled(on) {
      if (!ensure()) return;
      const was = A.enabled;
      A.enabled = !!on;
      if (A.enabled && !was) {
        A.ctx.resume().catch(function () {});
        stopSchedules();
        scheduleBirds();
        scheduleCalls();
      } else if (!A.enabled && was) {
        stopSchedules();
      }
      applyGain();
    },

    setVolume(v) {
      A.volume = clamp(Number(v) || 0, 0, 1);
      try { localStorage.setItem('ev.audioVolume', String(A.volume)); } catch (e) { /* ignore */ }
      applyGain();
    },

    update(world) {
      if (!A.ctx || !A.enabled || !world || !world.climate) return;
      const key = world.climate.weather || 'clear';
      if (key !== A.weather) {
        A.weather = key;
        if (key === 'rain') {
          stopSchedules();
          scheduleBirds();
          scheduleCalls();
        }
      }
      const rain = key === 'rain' ? 0.20 : 0;
      const wind = (key === 'cold' || key === 'rain') ? 0.10 : 0.025;
      const now = A.ctx.currentTime;
      if (Math.abs(rain - A.lastRain) > 0.01) {
        A.lastRain = rain;
        A.rain.gain.gain.setTargetAtTime(rain, now, 0.8);
        A.rain2.gain.gain.setTargetAtTime(rain * 0.45, now, 1.0);
      }
      if (Math.abs(wind - A.lastWind) > 0.01) {
        A.lastWind = wind;
        A.wind.gain.gain.setTargetAtTime(wind, now, 1.2);
      }
    },

    debug() {
      return {
        ready: A.ready,
        ctx: A.ctx ? A.ctx.state : 'none',
        enabled: A.enabled,
        volume: A.volume,
        weather: A.weather
      };
    }
  };
})();

