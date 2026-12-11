/* 演化 · 侧栏纵向布局
 * 世界信息 / 种群曲线 / 查看面板之间的 9px 分隔条可拖动，
 * 拖动时把三个模块临时改成固定像素高度，避免 flex 权重把位移吃掉。
 * 双击分隔条恢复默认比例；窗口高度变化时按可用高度重新收放。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const MIN = { info: 110, chart: 170, inspect: 170 };

  EV.UI = EV.UI || {};
  EV.UI.Layout = {
    init(state) {
      const sidebar = EV.UI.dom.qs('sidebar');
      const top = sidebar && sidebar.querySelector('.toprow');
      const mods = [
        EV.UI.dom.qs('mod-info'),
        EV.UI.dom.qs('mod-chart'),
        EV.UI.dom.qs('mod-inspect')
      ];
      const splits = Array.prototype.slice.call(document.querySelectorAll('.mod-split'));
      if (!sidebar || !top || mods.some(function (m) { return !m; }) || !splits.length) return;
      if (document.body.classList.contains('wallpaper-mode')) return;

      let frozen = null;

      function available() {
        let used = top.getBoundingClientRect().height;
        for (const s of splits) used += s.getBoundingClientRect().height;
        return Math.max(360, sidebar.clientHeight - used);
      }

      function apply(hs) {
        const avail = available();
        const out = hs.slice();
        let sum = out[0] + out[1] + out[2];
        if (sum > avail) {
          /* 窗口变矮：按各模块可压缩空间等比例收缩，仍保留最小高度。 */
          const mins = [MIN.info, MIN.chart, MIN.inspect];
          const flex = out.map(function (h, i) { return Math.max(0, h - mins[i]); });
          const totalFlex = flex[0] + flex[1] + flex[2];
          const over = sum - avail;
          if (totalFlex > 0) {
            for (let i = 0; i < 3; i++) out[i] = Math.max(mins[i], out[i] - over * flex[i] / totalFlex);
          }
          sum = out[0] + out[1] + out[2];
        }
        if (sum < avail - 1) out[2] += avail - sum;
        for (let i = 0; i < 3; i++) {
          mods[i].style.flex = '0 0 ' + Math.round(out[i]) + 'px';
        }
        frozen = out;
      }

      function freeze() {
        const hs = mods.map(function (m) { return m.getBoundingClientRect().height; });
        mods.forEach(function (m, i) {
          m.style.flex = '0 0 ' + Math.round(hs[i]) + 'px';
        });
        frozen = hs;
        return hs;
      }

      function reset() {
        frozen = null;
        mods.forEach(function (m) { m.style.flex = ''; });
        EV.UI.Chart.draw(state);
      }

      function begin(split, e) {
        if (e.button !== 0) return;
        e.preventDefault();
        const start = freeze();
        const pair = split.dataset.split;
        const startY = e.clientY;
        const pid = e.pointerId;
        split.classList.add('dragging');
        document.body.classList.add('resizing-v');
        if (split.setPointerCapture) split.setPointerCapture(pid);

        const move = function (ev) {
          if (ev.pointerId !== pid) return;
          const dy = ev.clientY - startY;
          let a = start[0], b = start[1], c = start[2];
          if (pair === 'info-chart') {
            const total = a + b;
            a = U.clamp(start[0] + dy, MIN.info, total - MIN.chart);
            b = total - a;
          } else {
            const total = b + c;
            b = U.clamp(start[1] + dy, MIN.chart, total - MIN.inspect);
            c = total - b;
          }
          apply([a, b, c]);
          if (EV.UI.Chart && (ev.buttons || 0)) EV.UI.Chart.draw(state);
        };

        const end = function (ev) {
          if (ev.pointerId !== pid) return;
          split.classList.remove('dragging');
          document.body.classList.remove('resizing-v');
          split.removeEventListener('pointermove', move);
          split.removeEventListener('pointerup', end);
          split.removeEventListener('pointercancel', end);
          if (split.releasePointerCapture && split.hasPointerCapture && split.hasPointerCapture(pid)) {
            split.releasePointerCapture(pid);
          }
          EV.UI.Chart.draw(state);
        };

        split.addEventListener('pointermove', move);
        split.addEventListener('pointerup', end);
        split.addEventListener('pointercancel', end);
      }

      splits.forEach(function (s) {
        s.addEventListener('pointerdown', function (e) { begin(s, e); });
        s.addEventListener('dblclick', function (e) {
          e.preventDefault();
          reset();
        });
      });

      window.addEventListener('resize', function () {
        if (frozen) apply(frozen);
      });

      this.reset = reset;
    }
  };
})();

