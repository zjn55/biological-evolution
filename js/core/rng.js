/* 演化 · 随机数入口
 * 全项目统一随机源。任何机制新增随机行为都必须从 world.rng 取数，
 * 这样同一种子可以复现同一条演化路径。纯装饰性的地形附加物若要避免
 * 改变动物出生序列，可用 `EV.RNG.create(seed ^ 固定盐)` 派生确定性
 * 子流；禁止使用未播种的 Math.random。
 */
(function () {
  'use strict';
  const EV = window.EV;

  function mulberry32(seed) {
    let a = seed >>> 0;
    function next() {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    next.state = function () { return a >>> 0; };
    next.setState = function (v) { a = (Number(v) || 0) >>> 0; };
    return next;
  }

  EV.RNG = {
    create(seed) {
      const raw = mulberry32(seed == null ? 20261120 : seed);
      const rng = {
        seed: seed,
        next() { return raw(); },
        state() { return raw.state(); },
        setState(v) { raw.setState(v); },
        range(a, b) { return a + (b - a) * raw(); },
        int(n) { return Math.floor(raw() * n); },
        chance(p) { return raw() < p; },
        /* 高斯：固定消耗 2 次随机数 */
        gauss() {
          const u = 1 - raw(), v = raw();
          return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * v);
        },
        /* 圆内均匀散点：固定消耗 2 次随机数 */
        inCircle(cx, cy, r) {
          const rr = r * Math.sqrt(raw());
          const th = 6.283185307 * raw();
          return { x: cx + rr * Math.cos(th), y: cy + rr * Math.sin(th) };
        }
      };
      return rng;
    }
  };
})();
