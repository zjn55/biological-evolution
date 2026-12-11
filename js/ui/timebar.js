/* 演化 · 时间模块（与设置按钮同一行）
 * 从左到右：▶/⏸ -> 速度框 -> 弹簧空隙 -> 齿轮。
 * 速度框：点击可输入 1~127；全局 Tab 循环 1→2→…→127→1。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;

  EV.UI.TimeBar = {
    init(state) {
      const btnPlay = EV.UI.dom.qs('btn-play');
      const box = EV.UI.dom.qs('speed-box');

      btnPlay.addEventListener('click', () => {
        state.paused = !state.paused;
        EV.UI.TimeBar.refresh(state);
      });

      box.addEventListener('focus', () => {
        box.value = String(EV.CFG.SPEEDS[state.speedIdx]);
        box.select();
      });
      box.addEventListener('blur', () => {
        EV.UI.TimeBar.applyInput(state, box.value);
        EV.UI.TimeBar.refresh(state);
      });
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') box.blur();
      });
      box.addEventListener('wheel', (e) => {
        e.preventDefault();
        EV.UI.TimeBar.cycle(state, e.deltaY > 0 ? -1 : 1);
      }, { passive: false });

      EV.UI.TimeBar.refresh(state);
    },

    applyInput(state, raw) {
      const v = parseInt(raw, 10);
      if (!isFinite(v) || v <= 0) return;
      const speeds = EV.CFG.SPEEDS;
      const idx = U.clamp(Math.round(v) - 1, 0, speeds.length - 1);
      state.speedIdx = Math.min(idx, EV.P.maxSpeedIndex);
    },

    cycle(state, dir) {
      const max = Math.min(EV.P.maxSpeedIndex, EV.CFG.SPEEDS.length - 1);
      if (max <= 0) { state.speedIdx = 0; EV.UI.TimeBar.refresh(state); return; }
      let idx = state.speedIdx;
      idx = (idx + dir) % (max + 1);
      if (idx < 0) idx += max + 1;
      state.speedIdx = idx;
      EV.UI.TimeBar.refresh(state);
    },

    refresh(state) {
      const btn = EV.UI.dom.qs('btn-play');
      const box = EV.UI.dom.qs('speed-box');
      if (btn) btn.textContent = state.paused ? '▶' : '⏸';
      if (box) box.value = EV.CFG.SPEEDS[state.speedIdx] + '×';
      EV.UI.Panel.badge(state);
    }
  };
})();
