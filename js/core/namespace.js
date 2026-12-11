/* 演化 · 全局命名空间与通用工具
 * 所有模块统一挂到 window.EV 下；使用传统 script 标签按顺序加载，
 * 不用 ES Module —— 这样 file:// 双击打开也能正常运行。
 */
(function (global) {
  'use strict';
  const EV = global.EV || (global.EV = {});
  const TAU = Math.PI * 2;

  EV.util = {
    TAU: TAU,
    clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); },
    clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); },
    lerp(a, b, t) { return a + (b - a) * t; },

    dist2(x1, y1, x2, y2) {
      const dx = x1 - x2, dy = y1 - y2;
      return dx * dx + dy * dy;
    },
    dist(x1, y1, x2, y2) {
      const dx = x1 - x2, dy = y1 - y2;
      return Math.sqrt(dx * dx + dy * dy);
    },

    /* n 维余弦相似度（Float32Array / 普通数组均可） */
    cosN(a, b, n) {
      let dot = 0, na = 0, nb = 0;
      for (let i = 0; i < n; i++) {
        const x = a[i], y = b[i];
        dot += x * y; na += x * x; nb += y * y;
      }
      if (na < 1e-9 || nb < 1e-9) return 0;
      return dot / Math.sqrt(na * nb);
    },

    angleDelta(from, to) {
      let d = (to - from) % TAU;
      if (d > Math.PI) d -= TAU;
      if (d < -Math.PI) d += TAU;
      return d;
    },
    normAngle(a) {
      a %= TAU;
      return a < 0 ? a + TAU : a;
    },

    fmtPct(v) { return (Math.round(v * 1000) / 10).toFixed(1) + '%'; },
    fmtNum(v) { return String(Math.round(v)); },

    /* 加权抽样：只消耗 1 次随机数 */
    sampleWeights(weights, rng) {
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += weights[i];
      if (sum <= 0) return -1;
      let r = rng.next() * sum;
      for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) return i;
      }
      return weights.length - 1;
    }
  };
})(window);
