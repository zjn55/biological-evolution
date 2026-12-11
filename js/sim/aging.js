/* 演化 · 年龄与衰老
 * 动物不是“到寿命那天突然死”：能力随年龄走一条曲线。
 *   - 幼体：力量、速度、感知都低；
 *   - 青年到壮年：能力逐步到峰值，并在一段平台期保持；
 *   - 老年：力量、速度、感知一起下降，先跑不动，再咬不动，最后老死。
 * 捕食不再单独判定“第一次接触是否挣脱”；幼体/老年更难活下来，
 * 由力量、速度、生命和反击这些数值自然形成，而不是额外硬闸门。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  function at(points, t) {
    t = U.clamp(t, 0, 1);
    for (let i = 1; i < points.length; i++) {
      if (t <= points[i][0]) {
        const a = points[i - 1], b = points[i];
        const span = b[0] - a[0];
        return span <= 0 ? b[1] : a[1] + (b[1] - a[1]) * ((t - a[0]) / span);
      }
    }
    return points[points.length - 1][1];
  }

  /* 力量/攻击曲线：0 岁低，青年期升到 1，壮年平台，老年掉到 0.26。 */
  const POWER = [
    [0.00, 0.45], [0.05, 0.58], [0.14, 0.82], [0.24, 0.98],
    [0.32, 1.00], [0.62, 1.00], [0.74, 0.88], [0.84, 0.68],
    [0.93, 0.44], [1.00, 0.26]
  ];

  /* 速度曲线：年轻时先追上来，壮年峰值，老年明显慢下来。 */
  const SPEED = [
    [0.00, 0.68], [0.05, 0.82], [0.14, 0.95], [0.24, 1.03],
    [0.50, 1.05], [0.62, 1.00], [0.72, 0.88], [0.82, 0.68],
    [0.92, 0.46], [1.00, 0.30]
  ];

  /* 感知曲线：老年视力/嗅觉下降，捕食者更难锁定猎物。 */
  const SENSE = [
    [0.00, 0.72], [0.08, 0.86], [0.18, 0.96], [0.30, 1.00],
    [0.62, 1.00], [0.74, 0.90], [0.85, 0.68], [0.95, 0.46],
    [1.00, 0.30]
  ];

  EV.Aging = {
    POWER: POWER,
    SPEED: SPEED,
    SENSE: SENSE,

    longevity(w, i) {
      const a = w.animals;
      const g = EV.Genome.get(w.gstore, a.genome[i]);
      return g && g.longevity > 0 ? g.longevity : 100;
    },

    ratio(w, i) {
      const a = w.animals;
      return U.clamp(a.age[i] / Math.max(1, EV.Aging.longevity(w, i)), 0, 1);
    },

    /* 0~1 生命进度；UI 和测试直接用。 */
    fraction(w, i) {
      return EV.Aging.ratio(w, i);
    },

    power(w, i) {
      return at(POWER, EV.Aging.ratio(w, i));
    },

    speed(w, i) {
      return at(SPEED, EV.Aging.ratio(w, i));
    },

    sense(w, i) {
      return at(SENSE, EV.Aging.ratio(w, i));
    },

    /* 有效攻击/速度/视野：所有行为、战斗、追击都走这里，避免只改一处。
     * 攻击额外乘健康：低血量不是只影响逃跑，咬合和反击也跟着变弱。 */
    attack(w, i) {
      const a = w.animals;
      const hpR = U.clamp(a.hp[i] / Math.max(1, a.hpMax[i]), 0, 1);
      const min = C.COMBAT_HP_MIN == null ? 0.55 : C.COMBAT_HP_MIN;
      const healthMul = min + (1 - min) * hpR;
      const sexMul = a.sex && a.sex[i] === 1
        ? 1 + (EV.CFG.MALE_ATTACK_BONUS || 0) : 1;
      const roleMul = EV.Species.roleAt(w, 1, i) === 2
        ? (EV.CFG.CARN_ATTACK_MULT || 1) : 1;
      return a.attack[i] * EV.Aging.power(w, i) * sexMul * roleMul * healthMul;
    },

    /* 攻击频率：咬合间隔按角色区分。肉食更快、杂食居中、食草基础节拍；
     * 食草的“反击”由 animal.js 单独再放慢，避免同一套公式把反击也当成
     * 正常攻击频率。战斗力和群猎判定继续复用这里。 */
    attackRate(w, i) {
      const role = EV.Species.roleAt(w, 1, i);
      const mult = role === 2 ? C.BITE_INTERVAL_MULT_CARN
        : role === 3 ? C.BITE_INTERVAL_MULT_OMNI
          : C.BITE_INTERVAL_MULT_HERB;
      const dt = Math.max(0.02, (Number(C.BITE_INTERVAL) || 0.2) * (mult || 1));
      return 1 / dt;
    },

    /* 综合战斗力 = 当前生命 × 当前攻击 × 攻击频率。
     * 群猎判定用它，不看单独的攻击或体型，避免“攻击高但残血”被误判为强。 */
    combatPower(w, i) {
      const a = w.animals;
      if (!a.alive[i]) return 0;
      return Math.max(0, a.hp[i]) * EV.Aging.attack(w, i) * EV.Aging.attackRate(w, i);
    },

    /* 寒冷减速倍率：厚毛在同样低温下更迟缓。直接给 UI 和其他系统复用。 */
    coldSpeedMul(w, i) {
      const a = w.animals;
      const rawCold = U.clamp((EV.CFG.TEMP_COLD_START - (a.temp ? a.temp[i] : EV.CFG.TEMP_COLD_START)) /
        EV.CFG.TEMP_COLD_RANGE, 0, 1);
      const fur = U.clamp(a.fur ? a.fur[i] : 0, 0, 1);
      return 1 - U.clamp(rawCold * (EV.CFG.COLD_SLOW_BASE + EV.CFG.COLD_SLOW_FUR * fur), 0, 0.42);
    },

    speedNow(w, i) {
      const scale = EV.CFG.ANIMAL_SPEED_SCALE == null ? 1 : EV.CFG.ANIMAL_SPEED_SCALE;
      const sexMul = w.animals.sex && w.animals.sex[i] === 1
        ? 1 + (EV.CFG.MALE_SPEED_BONUS || 0) : 1;
      return w.animals.speedBase[i] * EV.Aging.speed(w, i) * scale *
        EV.Aging.coldSpeedMul(w, i) * sexMul;
    },

    vision(w, i) {
      return w.animals.vision[i] * EV.Aging.sense(w, i);
    },

    scent(w, i) {
      return w.animals.scent[i] * EV.Aging.sense(w, i);
    },

    /* 老年停止繁殖：超过 AGE_BREED_MAX 不再发情、不再受孕。
     * 已经怀上的胎儿不受影响，会按原孕期正常生产。 */
    canBreed(w, i) {
      const a = w.animals;
      if (!a.alive[i]) return false;
      if (a.age[i] < a.juvDays[i]) return false;
      return EV.Aging.ratio(w, i) < C.AGE_BREED_MAX;
    },

    stage(w, i) {
      const a = w.animals;
      if (a.age[i] < a.juvDays[i]) return '幼体';
      const f = EV.Aging.ratio(w, i);
      if (f < 0.45) return '青年';
      if (f < 0.66) return '壮年';
      if (f < 0.82) return '衰老';
      return '老年';
    },

    /* UI：年龄 + 阶段 + 当前力量/速度/感知百分比。 */
    describe(w, i) {
      const f = EV.Aging.ratio(w, i);
      const g = EV.Aging.longevity(w, i);
      return {
        age: w.animals.age[i],
        longevity: g,
        ratio: f,
        stage: EV.Aging.stage(w, i),
        power: EV.Aging.power(w, i),
        speed: EV.Aging.speed(w, i),
        sense: EV.Aging.sense(w, i)
      };
    }
  };
})();
