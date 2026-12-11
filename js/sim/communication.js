/* 演化 · 声音交流（§8.6 扩展）
 * 动物可以发出“危险”或“发现食物/猎物”的短时信号。
 * 信号只保留坐标，不携带持续追踪；同类在发声者的传播半径内能听到，
 * 具体要不要逃、要不要追，仍然由 Threat / Behavior 的效用决定。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  const DANGER = 1;
  const FOOD = 2;
  const MATE = 3;
  /* 活体猎物呼叫：和 FOOD 分开，因为接收者不是去捡尸体，
   * 而是锁定同一个活体目标索引，跟着一起追。 */
  const PREY = 4;

  function arr(w) {
    if (!w.signals) w.signals = [];
    return w.signals;
  }

  function prune(w) {
    const list = arr(w);
    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (w.time <= s.until) list[write++] = s;
      else if (s.type === PREY && w.stats) {
        /* 群猎呼叫过期后在这里真正出队；hear 也会再挡一次，避免同一帧
         * 还没 step 的旧信号被处理。 */
        w.stats.packCallExpired = (w.stats.packCallExpired || 0) + 1;
      }
    }
    list.length = write;
  }

  EV.Communication = {
    DANGER: DANGER,
    FOOD: FOOD,
    MATE: MATE,
    PREY: PREY,

    reset(w) { w.signals = []; },

    emit(w, i, type, x, y, extra) {
      const a = w.animals;
      if (!a.alive[i] || !(a.commRange[i] > 0)) return false;
      /* 求偶叫声单独走 mateCd：同一只动物刚发过“这里有食物”不该把求偶响应
       * 一起吃掉，否则双方都刚吃过东西时就永远听不到对方的求偶声。 */
      if (type === MATE) {
        if (w.time < (a.mateCd[i] || 0)) return false;
      } else if (w.time < a.commCd[i]) return false;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      const list = arr(w);
      if (list.length >= C.SIGNAL_CAP) list.splice(0, list.length - C.SIGNAL_CAP + 1);
      const sig = {
        type: type,
        x: x, y: y,
        sx: a.x[i], sy: a.y[i],
        r: a.commRange[i],
        sid: a.speciesId[i],
        sex: a.sex[i],
        src: i,
        t: w.time,
        until: w.time + C.SIGNAL_LIFE
      };
      /* 只允许附加数值字段，避免调用方把临时对象/函数塞进存档和信号表。 */
      if (extra) {
        if (Number.isInteger(extra.prey)) sig.prey = extra.prey;
        if (Number.isInteger(extra.preyRole)) sig.preyRole = extra.preyRole;
        if (Number.isFinite(extra.preySize)) sig.preySize = extra.preySize;
      }
      list.push(sig);
      if (type === PREY && w.stats) w.stats.packCallSent = (w.stats.packCallSent || 0) + 1;
      if (type === MATE) a.mateCd[i] = w.time + C.CALL_COOLDOWN;
      else a.commCd[i] = w.time + C.CALL_COOLDOWN;
      return true;
    },

    /* 听取同一物种的最近信号；range 是发声者的传播半径，不是听者的感知半径。
     * sexFilter 可选：求偶信号只收异性。 */
    hear(w, i, type, sexFilter) {
      const a = w.animals;
      if (!a.alive[i]) return null;
      const list = arr(w);
      let best = null, bd = Infinity;
      for (let k = 0; k < list.length; k++) {
        const s = list[k];
        if (type && s.type !== type) continue;
        if (sexFilter && s.sex !== sexFilter) continue;
        if (s.src < 0 || s.src === i || !a.alive[s.src]) continue;
        /* 普通信号默认只收同种；求偶信号例外：只要食性相近，
         * 不同物种标签也能听见并靠近（物种视图不再代表生殖隔离）。 */
        if (a.speciesId[i] !== s.sid && !EV.Species.same(w, 1, s.src, i)) {
          if (type !== MATE || !EV.Species.canMate(w, 1, i, s.src)) continue;
        }
        if (w.time > s.until) continue;
        const dSelf = U.dist(a.x[i], a.y[i], s.sx, s.sy);
        if (dSelf > s.r) continue;
        const d = U.dist(a.x[i], a.y[i], s.x, s.y);
        if (d < bd) {
          bd = d;
          const prox = U.clamp(1 - d / Math.max(1, s.r), 0, 1);
          best = {
            x: s.x, y: s.y, dist: d, range: s.r,
            level: U.clamp((0.45 + 0.47 * prox) * Math.min(1, 1.15 - dSelf / Math.max(1, s.r) * 0.35), 0, 0.92),
            type: s.type, src: s.src, sex: s.sex,
            until: s.until,
            prey: s.prey == null ? -1 : s.prey,
            preyRole: s.preyRole == null ? -1 : s.preyRole,
            preySize: s.preySize == null ? 0 : s.preySize
          };
        }
      }
      return best;
    },

    /* 在决策批次开始前清理过期信号，避免数组无限增长。 */
    step(w) { prune(w); }
  };
})();
