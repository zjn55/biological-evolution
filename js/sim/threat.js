/* 演化 · 捕食者识别与危险感
 * 生物只根据“视野内、且真的有能力吃我”的个体判断捕食者：
 *   1) 对方食性签名必须能覆盖动物类（硬门槛）；
 *   2) 活体同种永远不是捕食者：同类只可能被当成尸体，不会被当成猎物；
 *   3) 对方有效战力至少比自己高 30%（肉食对肉食/杂食要求高 60%），才算捕食者；
 *      同量级的肉食/杂食是竞争者，不会触发“天敌危险感”；
 *   4) 具体危险程度再由 scan 里的体型、攻击、血量、距离和饥饿度决定。
 * 危险感与“它想不想吃我”无关，避免口味偏好改变后猎物认不出捕食者。
 * 行为层拿 danger 与 fleeChance 决定“逃跑”候选的权重与触发概率。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  const RESULT = { level: 0, idx: -1, x: 0, y: 0, dist: 0 };

  EV.Threat = {
    /* 捕食潜力 0~1：先看“它有没有能力吃动物”，再比较双方有效战力。
     * 只有明显强于自己的个体才算捕食者；同量级的另一只肉食/杂食只是
     * 竞争者或抢食者，不会让顶级捕食者掉头逃跑。 */
    potential(w, pred, prey) {
      const a = w.animals;
      if (EV.Species.same(w, 1, pred, prey)) return 0; // 活体同类不相食（基因余弦判定）
      const sig = EV.Feeding.sigOf(w, pred);
      if (!EV.Feeding.classGate(sig, 1)) return 0;
      const predPower = Math.pow(a.size[pred], 1.1) * EV.Aging.attack(w, pred);
      const preyPower = Math.pow(a.size[prey], 1.1) * EV.Aging.attack(w, prey);
      /* 肉食动物对同行的容忍度更高：只有体型/战力明显压过它的一只，
       * 才像真正的捕食者；同量级对手只是来抢食的竞争者。 */
      const margin = EV.Species.roleAt(w, 1, prey) === 2
        ? C.THREAT_POWER_MIN_CARN : C.THREAT_POWER_MIN;
      if (preyPower > 0 && predPower < preyPower * margin) return 0;
      return 1;
    },

    /* 视线内扫描：返回危险感最大的捕食者。level = 0 表示没发现捕食者。 */
    scan(w, i, vis) {
      const a = w.animals;
      RESULT.level = 0; RESULT.idx = -1; RESULT.x = 0; RESULT.y = 0; RESULT.dist = 0;

      const n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], vis);
      const buf = w.grids.animals.buf;
      const defense = Math.max(1, a.hp[i] * (0.55 + 0.45 * Math.min(2, EV.Aging.attack(w, i) / 20)));

      for (let k = 0; k < n; k++) {
        const j = buf[k];
        if (j === i || !a.alive[j] || a.frozen[j]) continue;

        const pot = EV.Threat.potential(w, j, i);
        if (pot <= 0) continue;

        const d = U.dist(a.x[i], a.y[i], a.x[j], a.y[j]);
        if (d > vis) continue;
        /* 岩石背后看不见：躲进石头阴影里确实能甩掉捕食者。 */
        if (EV.Terrain.segmentBlocked(w.terrain, a.x[i], a.y[i], a.x[j], a.y[j], EV.CFG.THREAT_LOS_PAD)) continue;

        /* 攻击力与体型决定“它有多能伤我”，离得越近越危险，饿的捕食者更危险。
         * prox 主导危险感：贴到眼前时 danger 接近 1；到视野边缘时接近 0。
         * power 只做修正，避免一只很小的捕食者也被当成满级威胁。 */
        const power = Math.pow(a.size[j], 1.1) * EV.Aging.attack(w, j) / defense;
        const prox = U.clamp(1 - d / Math.max(1, vis), 0, 1);
        const powerW = 0.55 + 0.45 * Math.min(1.5, power);
        const hunger = 0.65 + 0.35 * U.clamp(1 - a.sat[j] / Math.max(1, a.satMax[j]), 0, 1);
        const raw = Math.pow(prox, 1.2) * (0.35 + 0.65 * pot) * hunger * powerW * 1.9;
        const level = U.clamp(raw, 0, 1);

        if (level > RESULT.level) {
          RESULT.level = level;
          RESULT.idx = j;
          RESULT.x = a.x[j];
          RESULT.y = a.y[j];
          RESULT.dist = d;
        }
      }

      /* 声音是视觉的补充：听到同物种的警报时，只知道“那边有捕食者”，
       * 仍按信号坐标的距离产生危险感；idx 保持 -1，表示不是亲眼所见。 */
      if (EV.Communication) {
        const heard = EV.Communication.hear(w, i, EV.Communication.DANGER);
        if (heard && heard.level > RESULT.level) {
          RESULT.level = heard.level;
          RESULT.idx = -1;
          RESULT.x = heard.x;
          RESULT.y = heard.y;
          RESULT.dist = heard.dist;
        }
      }
      return RESULT;
    },

    /* 危险感 -> 本次决策逃跑的概率。0.50 之前仍按胆小/大胆/伤势算；
     * 从 0.50 起叠加“逃跑冲动”曲线：0.50 约 40%，0.65 约 70%，
     * 0.80 以后接近 98%。不再是 0.50 一刀切，也不会让大胆基因在
     * 捕食者贴脸时把逃跑概率压回中低区间。 */
    fleeChance(danger, g, hpRatio, hurt) {
      const flight = g ? U.clamp(g.flight / 100, 0, 1) : 0.4;
      const bold = g ? U.clamp(g.boldness / 100, 0, 1) : 0.4;
      const hpFear = 0.85 + 0.90 * (1 - U.clamp(hpRatio, 0, 1)); // 满血 0.85，濒死 1.75
      let p = danger * (0.35 + 0.90 * flight) * (1 - 0.55 * bold) * hpFear;
      if (hpRatio < 0.5) p *= 1.15;
      if (hurt) p += 0.10;
      const onset = EV.CFG.FLEE_URGE_ONSET;
      if (danger >= onset) {
        const urge = U.clamp((danger - onset) /
          Math.max(0.01, EV.CFG.FLEE_URGE_FULL - onset), 0, 1);
        p = Math.max(p, EV.CFG.FLEE_URGE_MIN +
          (EV.CFG.FLEE_URGE_MAX - EV.CFG.FLEE_URGE_MIN) * urge);
      }
      return U.clamp(p, 0, 1);
    }
  };
})();
