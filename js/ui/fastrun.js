/* 演化 · 快速运行
 * 点击“第 N 天”输入更大的目标天数，进入无渲染快进：只推进模拟与时钟，
 * 到达目标后自动恢复渲染；推进中也可点击“中止推进”，直接停在当前天数。
 * 目标不大于当前天数时直接取消，世界留在原时间。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const C = EV.CFG;

  /* 快进步长跟高倍速共用同一个上限；0.4 比旧版 127× 的 2.1 秒细 5 倍，
   * 不再出现“不渲染但每 tick 跨 2 秒”的粗推进。 */
  const FAST_STEP = C.MAX_SIM_DT || 0.4;
  const FRAME_BUDGET_MS = 90;  // 每帧最多跑 90ms 模拟，剩余时间给时钟和文字刷新

  function qs(id) { return document.getElementById(id); }

  function makeMarks() {
    const g = qs('fast-marks');
    if (!g || g.childNodes.length) return;
    const NS = 'http://www.w3.org/2000/svg';
    for (let i = 0; i < 60; i++) {
      const a = i * Math.PI / 30;
      const major = i % 5 === 0;
      const r0 = major ? 40 : 44;
      const r1 = 47;
      const x0 = 60 + Math.sin(a) * r0;
      const y0 = 60 - Math.cos(a) * r0;
      const x1 = 60 + Math.sin(a) * r1;
      const y1 = 60 - Math.cos(a) * r1;
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', x0.toFixed(2));
      line.setAttribute('y1', y0.toFixed(2));
      line.setAttribute('x2', x1.toFixed(2));
      line.setAttribute('y2', y1.toFixed(2));
      if (major) line.setAttribute('class', 'major');
      g.appendChild(line);
    }
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      const r = 31;
      const text = document.createElementNS(NS, 'text');
      text.setAttribute('x', (60 + Math.sin(a) * r).toFixed(2));
      text.setAttribute('y', (60 - Math.cos(a) * r).toFixed(2));
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'middle');
      text.textContent = String(i === 0 ? 12 : i);
      g.appendChild(text);
    }
  }

  function closeInput(state) {
    const input = qs('fast-day-input');
    const day = qs('info-day');
    if (input) { input.classList.add('hidden'); input.value = ''; }
    if (day) day.style.display = '';
    if (state) state.fastDayOpen = false;
  }

  function renderAfterFast(state) {
    state.skipDraw = false;
    try {
      EV.Renderer.draw(state.renderer, state.world, state.camera, state);
      EV.UI.WorldInfo.refresh(state);
      EV.UI.Chart.refresh(state, true);
    } catch (e) { /* 恢复绘制失败不应吞掉世界状态 */ }
    if (EV.UI.Panel && EV.UI.Panel.badge) EV.UI.Panel.badge(state);
  }

  function commit(state, input) {
    const w = state.world;
    if (!w) { closeInput(state); return; }
    const target = Number(input.value);
    if (!Number.isFinite(target) || target <= w.day + 0.001) {
      const now = Math.floor(w.day);
      if (EV.UI.Panel && EV.UI.Panel.toast) {
        EV.UI.Panel.toast(state, '目标天数必须大于当前第 ' + now + ' 天', 2200);
      }
      closeInput(state);
      return;
    }
    if (target > 100000) {
      if (EV.UI.Panel && EV.UI.Panel.toast) EV.UI.Panel.toast(state, '目标天数过大，最多 100000 天', 2200);
      closeInput(state);
      return;
    }
    closeInput(state);
    EV.Fast.start(state, Math.floor(target));
  }

  EV.Fast = {
    active(state) { return !!(state && state.fastRun && state.fastRun.active); },

    init(state) {
      makeMarks();
      const day = qs('info-day');
      const input = qs('fast-day-input');
      if (!day || !input) return;

      day.addEventListener('click', (e) => {
        e.preventDefault();
        if (EV.Fast.active(state)) return;
        const w = state.world;
        if (!w) return;
        input.value = String(Math.floor(w.day) + 1);
        input.classList.remove('hidden');
        day.style.display = 'none';
        state.fastDayOpen = true;
        input.focus();
        input.select();
      });

      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(state, input);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeInput(state);
        }
      });
      input.addEventListener('blur', () => {
        if (state.fastDayOpen) closeInput(state);
      });
      input.addEventListener('click', (e) => e.stopPropagation());

      const abortBtn = qs('fast-abort');
      if (abortBtn) {
        abortBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          EV.Fast.stop(state);
        });
      }
    },

    start(state, target) {
      const w = state.world;
      if (!w) return;
      if (EV.Fast.active(state)) EV.Fast.abort(state);
      const clock0 = 6 + (w.time / C.DAY) * 24;
      const fr = {
        active: true,
        target: target,
        from: w.day,
        wasPaused: !!state.paused,
        startedAt: performance.now(),
        clockT0: w.time,
        clockMin0: (((clock0 % 1) + 1) % 1) * 360,
        clockHour0: (((clock0 % 12) + 12) % 12) * 30
      };
      state.fastRun = fr;
      state.skipDraw = true;
      state.selection = null;
      state.paused = false;
      const overlay = qs('fast-overlay');
      if (overlay) overlay.classList.remove('hidden');
      EV.Fast.update(state);
      if (EV.UI.Panel && EV.UI.Panel.badge) EV.UI.Panel.badge(state);
    },

    update(state) {
      const w = state.world, fr = state.fastRun;
      if (!w || !fr || !fr.active) return;
      const span = Math.max(0.001, fr.target - fr.from);
      const progress = Math.max(0, Math.min(1, (w.day - fr.from) / span));
      /* 表盘直接跟随世界时间：快进时世界每帧推进很多游戏分钟，分针自然高速旋转；
       * 数字读数用同一套 clockText，保证指针和下方 HH:MM 不互相矛盾。
       * 指针角度从快进起点连续累加，跨小时、跨天不取模回头；
       * 表盘上的落点仍由当前时刻决定，只是视觉上始终顺时针走。 */
      const elapsedClock = ((w.time - fr.clockT0) / C.DAY) * 24;
      const hourAngle = fr.clockHour0 + elapsedClock * 30;
      const minuteAngle = fr.clockMin0 + elapsedClock * 360;
      const hour = qs('fast-hour'), minute = qs('fast-minute');
      if (hour) hour.style.transform = 'translateX(-50%) rotate(' + hourAngle.toFixed(2) + 'deg)';
      if (minute) minute.style.transform = 'translateX(-50%) rotate(' + minuteAngle.toFixed(2) + 'deg)';
      const sub = qs('fast-sub'), pct = qs('fast-pct'), time = qs('fast-time');
      if (sub) sub.textContent = '第 ' + Math.floor(w.day) + ' 天 → 第 ' + fr.target + ' 天';
      if (time) time.textContent = EV.World.clockText(w);
      if (pct) pct.textContent = Math.round(progress * 100) + '%';
    },

    /* 由主循环调用：在时间预算内连续 tick，不绘制世界。 */
    step(state) {
      const w = state.world, fr = state.fastRun;
      if (!w || !fr || !fr.active) return;
      const t0 = performance.now();
      let n = 0;
      while (w.day < fr.target - 1e-6 && performance.now() - t0 < FRAME_BUDGET_MS && n < 300) {
        EV.Sim.tick(w, FAST_STEP);
        n++;
      }
      EV.Fast.update(state);
      if (w.day >= fr.target - 1e-6) EV.Fast.finish(state);
    },

    abort(state) {
      const fr = state.fastRun;
      if (!fr || !fr.active) return;
      fr.active = false;
      state.fastRun = null;
      state.skipDraw = false;
      state.paused = fr.wasPaused;
      const overlay = qs('fast-overlay');
      if (overlay) overlay.classList.add('hidden');
    },

    /* 用户主动中止：停在已经推进到的天数，恢复画面和侧栏，不继续追目标天数。 */
    stop(state) {
      const fr = state.fastRun;
      if (!fr || !fr.active) return;
      const day = Math.floor(state.world.day);
      fr.active = false;
      state.fastRun = null;
      state.paused = fr.wasPaused;
      const overlay = qs('fast-overlay');
      if (overlay) overlay.classList.add('hidden');
      renderAfterFast(state);
      if (EV.UI.Panel && EV.UI.Panel.toast) {
        EV.UI.Panel.toast(state, '快速运行已中止：第 ' + day + ' 天', 2400);
      }
    },

    finish(state) {
      const fr = state.fastRun;
      if (!fr) return;
      fr.active = false;
      state.fastRun = null;
      state.paused = fr.wasPaused;
      const overlay = qs('fast-overlay');
      if (overlay) overlay.classList.add('hidden');
      renderAfterFast(state);
      if (EV.UI.Panel && EV.UI.Panel.toast) {
        EV.UI.Panel.toast(state, '快速运行完成：第 ' + Math.floor(state.world.day) + ' 天', 2200);
      }
    }
  };
})();
