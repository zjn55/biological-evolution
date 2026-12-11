/* 演化 · 动物繁殖（§6.2 / §6.3 / §9.10 / §9.11 ④）
 * 有性要配偶，无性自动；两者都不在 birth() 里二次扣饱腹，
 * 而是孕期把母体饱腹逐点转入 pregEnergy，累计到 pregNeed 才生产。
 * 交配后到产仔完成之间"发情关闭"，绝不接受第二次交配。
 */
(function () {
  'use strict';
  const EV = window.EV;
  /* 繁殖饱腹门槛：参数 w 世界、i 个体。返回 absolute 饱腹值。
   * 不再用固定 55/60：个体 satMax 被基因放大后，固定值会让“吃得很少”也算发情；
   * 改成 satMax × 角色比例（食草 58%、肉食 65%、杂食 60%），
   * 大胃口的个体必须真正存够能量才繁殖，符合“饱腹容量变大但代谢不变”的设定。 */
  function breedGate(w, i) {
    const a = w.animals;
    const role = EV.Species.roleAt(w, 1, i);
    const ratio = role === 2 ? EV.CFG.BREED_SAT_RATIO_CARN
      : role === 3 ? EV.CFG.BREED_SAT_RATIO_OMNI
        : EV.CFG.BREED_SAT_RATIO_HERB;
    const cap = Math.max(1, a.satMax[i] || EV.CFG.SAT_MAX || 100);
    return cap * (ratio != null ? ratio : 0.55);
  }
  const U = EV.util;
  const C = EV.CFG;

  /* 一胎需要多少“可食用能量”：
   * 每胎总共只收“母体每日代谢 × REPRO_BIRTH_METAB_RATIO”，
   * 不再按幼体出生躯体量或幼体数量累加，避免多胎直接翻倍。 */
  /* 动物孕期：正常 3 天，但周期被高繁衍力压得很短时不能长于周期本身。
   * 取周期的 60% 作上限，剩下 40% 留给产后恢复，保证“出生到再怀孕”的总节奏
   * 仍贴近 reproPeriod，而不是固定 3+8=11 天。 */
  function gestDaysFor(w, i) {
    const a = w.animals;
    const period = a.reproPeriod[i] || C.REPRO_BASE_ANIMAL;
    return Math.min(C.GESTATION, Math.max(0.5, period * 0.6));
  }

  function birthNeedFor(w, i) {
    const motherMetab = Math.max(0.1, w.animals.metab[i] || 0.1);
    return Math.max(1, motherMetab * C.REPRO_BIRTH_METAB_RATIO);
  }

  EV.Repro = {
    breedGate,
    /* 食物密度闸门：不是有饱腹就能无限生。
     * 食草要求“植物数/食草数”达到 PLANT_PER_HERB_BREED；
     * 杂食也吃尸体/种子/猎物，植物竞争只算“杂食自身 + 一半食草”；
     * 肉食要求“可猎动物数/肉食数”达到 PREY_PER_CARN_BREED。
     * 这样植物被吃低时繁殖会自动停下，等植物恢复；捕食者也不会在猎物稀少时继续生。 */
    foodGate(w, i) {
      const a = w.animals;
      const role = EV.Species.roleAt(w, 1, i);
      if (role === 1) {
        const eaters = Math.max(1, w.counts.herb);
        return w.counts.plants >= C.PLANT_PER_HERB_BREED * eaters;
      }
      /* 杂食不是“半个食草”：它同时能吃动物尸体、种子和猎物，算植物竞争时
       * 只把一半食草算进来，否则植物稍低就被食草大队一起卡住繁殖。 */
      if (role === 3) {
        const competitors = Math.max(1, w.counts.omni + w.counts.herb * C.OMNI_HERB_COMPETITION);
        const plantOk = w.counts.plants >= C.PLANT_PER_HERB_BREED * competitors;
        /* 杂食还有第二条食物线：植物不足时，猎物密度足够也能继续繁殖；
         * 两条都低时才停，避免把“杂食 = 半个食草”写成唯一闸门。 */
        const preyOk = (w.counts.herb + w.counts.carn) >=
          C.PREY_PER_OMNI_BREED * Math.max(1, w.counts.omni);
        /* 杂食不限制食物类型：植物够或猎物够，任一条食物线满足即可繁殖。
         * 不再要求“必须有动物蛋白”，避免只吃草的杂食被全群蛋白池卡死。 */
        return plantOk || preyOk;
      }
      if (role === 2) {
        const prey = Math.max(1, w.counts.herb + w.counts.omni);
        return prey >= C.PREY_PER_CARN_BREED * Math.max(1, w.counts.carn);
      }
      return true;
    },

    fertile(w, i) {
      const a = w.animals;
      if (!a.alive[i]) return false;
      if (!EV.Aging.canBreed(w, i)) return false;
      if (a.pregDays[i] > 0) return false;
      if (a.pregNeed[i] > 0) return false;
      if (a.heatOff[i] !== 0) return false;
      if (a.reproCd[i] > 0) return false;
      if (a.sat[i] < breedGate(w, i)) return false;
      if (!EV.Repro.foodGate(w, i)) return false;
      return true;
    },

    stepAnimal(w, i, dt) {
      const a = w.animals;
      const days = dt / C.DAY;
      if (a.reproCd[i] > 0) a.reproCd[i] -= days;
      if (a.courtCd[i] > 0) a.courtCd[i] -= days;

      /* 孕期能量账：母体把饱腹能量逐日转给胎儿，只有累计到了“一胎所需能量”
       * 才允许出生。饱腹跌破 PREGNANCY_RESERVE 时停止转移，先保母体；
       * 因此饿着的母体可以把孕期拖长，但绝不会凭空产仔。 */
      if (a.pregNeed[i] > 0) {
        const need = a.pregNeed[i];
        const reserve = C.PREGNANCY_RESERVE * a.satMax[i];
        const room = Math.max(0, a.sat[i] - reserve);
        const rate = Math.max(0.1, a.metab[i]) * C.GESTATION_BUILD * days;
        const add = Math.min(need - a.pregEnergy[i], room, rate);
        if (add > 0) {
          a.sat[i] -= add;
          a.pregEnergy[i] += add;
        }
        a.pregDays[i] = Math.max(0, a.pregDays[i] - days);
        if (a.pregDays[i] <= 0 && a.pregEnergy[i] >= need - 1e-4) {
          EV.Repro.birth(w, i);
          if (!a.alive[i]) return;
        }
      }
      if (a.pregDays[i] <= 0 && a.pregNeed[i] <= 0 && a.reproCd[i] <= 0) a.heatOff[i] = 0;

      /* 无性：不需要配偶，直接克隆 + 变异；进入衰老后期后停止。 */
      if (a.repro[i] === 1 && a.pregDays[i] <= 0 && a.reproCd[i] <= 0 &&
        EV.Aging.canBreed(w, i) && a.sat[i] >= breedGate(w, i) && EV.Repro.foodGate(w, i)) {
        const g = EV.Genome.get(w.gstore, a.genome[i]);
        if (g) {
          a.pregDays[i] = gestDaysFor(w, i);
          a.pregGenome[i] = EV.Genome.alloc(w.gstore, EV.Genome.clone(g));
          a.pregEnergy[i] = 0;
          a.pregNeed[i] = birthNeedFor(w, i);
          a.heatOff[i] = 1;
        }
      }
    },

    birth(w, i) {
      const a = w.animals;
      const mother = EV.Genome.get(w.gstore, a.genome[i]);
      const base = a.pregGenome[i] >= 0 ? EV.Genome.get(w.gstore, a.pregGenome[i]) : null;
      const rng = w.rng;
      const count = mother ? mother.birthCount : 1;
      const kids = [];
      const actualNeed = Math.max(1, a.metab[i] * C.REPRO_BIRTH_METAB_RATIO);

      /* 先生成这一胎的所有基因组；整胎能量只按母体代谢的固定比例收一次，
       * 不随幼体数量翻倍。低于需求就不生，把差额记回 pregNeed，继续吃。 */
      for (let k = 0; k < count; k++) {
        const child = base ? EV.Genome.mutate(base, rng) : EV.Genome.mutate(mother, rng);
        kids.push({ g: child, x: U.clamp(a.x[i] + rng.range(-3, 3), 8, w.width - 8),
          y: U.clamp(a.y[i] + rng.range(-3, 3), 8, w.height - 8) });
      }
      if (a.pregEnergy[i] < actualNeed - 0.01) {
        a.pregNeed[i] = actualNeed;
        a.pregDays[i] = 0;
        return;
      }

      const father = a.pregFather[i] >= 0 && a.alive[a.pregFather[i]] ? a.pregFather[i] : -1;
      for (let k = 0; k < kids.length; k++) {
        EV.World.spawnAnimal(w, kids[k].x, kids[k].y, kids[k].g, false, null, null, i, father);
      }
      if (a.pregGenome[i] >= 0) {
        EV.Genome.release(w.gstore, a.pregGenome[i]);
        a.pregGenome[i] = -1;
      }
      a.pregFather[i] = -1;
      a.pregEnergy[i] = 0;
      a.pregNeed[i] = 0;
      a.pregDays[i] = 0;
      /* 出生能量已经在孕期里逐点转走，这里不再二次扣饱腹。
       * 产后冷却按有效繁衍周期扣除本次孕期，使下一胎的总间隔接近周期。 */
      a.reproCd[i] = Math.max(0, (a.reproPeriod[i] || C.REPRO_BASE_ANIMAL) - gestDaysFor(w, i));
      a.heatOff[i] = 1;
    },

    /* 搜索途中的接触判定：COURT 没有具体 tIdx 时，走到配偶身边也能立即交配。 */
    contactMate(w, i) {
      const a = w.animals;
      const limit = (a.r[i] + 42) * C.CONTACT_MULT;
      const n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], limit);
      const buf = w.grids.animals.buf;
      for (let k = 0; k < n; k++) {
        const j = buf[k];
        if (j === i || !a.alive[j]) continue;
        if (a.repro[i] !== 0 || a.repro[j] !== 0) continue;
        if (a.sex[i] === 0 || a.sex[j] === 0 || a.sex[i] === a.sex[j]) continue;
        if (!EV.Species.canMate(w, 1, i, j)) continue;
        if (!EV.Repro.fertile(w, j)) continue;
        if (a.courtCd[j] > 0) continue;
        if (!EV.Actuator.contact(w, i, j)) continue;
        return j;
      }
      return -1;
    },

    /* 接触后的接受判定 + 交配。
     * 不在接触时再抽“求偶成功”概率：只要双方都发情、饱腹和繁殖冷却满足，就立即交配。 */
    tryMate(w, i, j) {
      const a = w.animals;
      if (!a.alive[i] || !a.alive[j]) return false;
      if (!EV.Species.canMate(w, 1, i, j)) return false;
      if (!EV.Aging.canBreed(w, i) || !EV.Aging.canBreed(w, j)) return false;
      if (a.repro[i] !== 0 || a.repro[j] !== 0) return false;
      const fi = a.sex[i] === 2 ? i : (a.sex[j] === 2 ? j : -1);
      const mi = a.sex[i] === 1 ? i : (a.sex[j] === 1 ? j : -1);
      if (fi < 0 || mi < 0) return false;
      if (a.pregDays[fi] > 0) return false;                  // 孕育中绝不接受第二次
      if (a.pregNeed[fi] > 0) return false;
      if (a.sat[i] < breedGate(w, i) || a.sat[j] < breedGate(w, j)) return false;
      if (!EV.Repro.foodGate(w, fi) || !EV.Repro.foodGate(w, mi)) return false;
      if (a.reproCd[fi] > 0) return false;
      if (a.courtCd[fi] > 0 || a.courtCd[mi] > 0) return false;

      const gi = EV.Genome.get(w.gstore, a.genome[i]);
      const gj = EV.Genome.get(w.gstore, a.genome[j]);
      if (!gi || !gj) return false;

      const mother = a.genome[fi], father = a.genome[mi];
      const gm = EV.Genome.get(w.gstore, mother);
      const gf = EV.Genome.get(w.gstore, father);
      if (!gm || !gf) return false;

      /* 先重组，后变异（顺序写死） */
      const childBase = EV.Genome.recombine(gm, gf, w.rng);
      if (a.pregGenome[fi] >= 0) EV.Genome.release(w.gstore, a.pregGenome[fi]);
      a.pregGenome[fi] = EV.Genome.alloc(w.gstore, childBase);
      a.pregDays[fi] = gestDaysFor(w, fi);
      a.pregEnergy[fi] = 0;
      a.pregNeed[fi] = birthNeedFor(w, fi);
      a.heatOff[fi] = 1;
      a.pregFather[fi] = mi;
      a.spouse[fi] = mi;
      a.spouse[mi] = fi;
      /* 雄性不设交配冷却，可以在下一次求偶决策里继续寻找其他可受孕雌性；
       * 雌性由 pregDays / heatOff / reproCd 三重状态拦住，一胎只受孕一次。 */
      a.tIdx[mi] = -1;
      return true;
    }
  };
})();


