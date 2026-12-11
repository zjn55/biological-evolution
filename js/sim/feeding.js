/* 演化 · 可食判定与口（§6.5 / §8.1 / §8.2）
 * 判定顺序：类别门槛（硬） -> 可达性（高度带/地形）。
 * 口味画像已移除：能不能吃只看食性类别与消化能力，不再用五维余弦门槛。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  function sigOf(w, ai) {
    return EV.Species.sigAt(w, 1, ai);
  }

  function classGate(sig, cls) {
    return cls === 0 ? (sig & 1) !== 0 : (sig & 2) !== 0;
  }

  EV.Feeding = {
    sigOf: sigOf,
    classGate: classGate,

    /* 尸体大类：植物类 = 0，动物类 = 1 */
    corpseClass(role) { return role === 0 ? 0 : 1; },

    /* 活体植物的可达性：高度必须 ≤ 1.05 × 体型；越靠近偏好高度权重越高 */
    plantReach(w, ai, pi) {
      const p = w.plants;
      if (p.h[pi] > w.animals.hCap[ai]) return -1;
      const pref = w.animals.hPref[ai];
      const sigma = C.PLANT_PREF_SIGMA || 0.5;
      return 1 / (1 + Math.pow((p.h[pi] - pref) / sigma, 2));
    },

    /* 同类尸体取食概率：只有“很饿 + 食物不够”才触发。
     * 活体同类不再走这里；活体同类在 canEatAnimal 里直接为 0。
     * 肉食动物额外乘 CANNIBAL_CARN_SCALE：同类尸体不能成为捕食者维持
     * 高基数的稳定补贴，否则食草动物会被长期压制。 */
    cannibalProb(g, satRatio, edibleCount, role) {
      const hunger = U.clamp((C.CANNIBAL_SAT_GATE - satRatio) / C.CANNIBAL_SAT_GATE, 0, 1);
      const scarce = U.clamp((C.CANNIBAL_FOOD_GATE - edibleCount) / C.CANNIBAL_FOOD_GATE, 0, 1);
      const roleScale = role === 2 ? C.CANNIBAL_CARN_SCALE : 1;
      return g.cannibalism * C.CANNIBALISM_SCALE * roleScale * hunger * scarce;
    },

    /* 咬一口活体植物：只吃树冠结构；树根能量不因啃食减少。
     * 树冠被啃不会直接杀死植株，植株消耗树根能量重新长树冠。 */
    bitePlant(w, ai, pi) {
      const a = w.animals, p = w.plants;
      if (!p.alive[pi]) return false;
      /* 刚被这株刺过：短期拒绝再咬，哪怕决策层还没刷新。 */
      if (a.avoidPlant[ai] === pi + 1 && w.time < a.avoidUntil[ai]) return false;
      if (a.digestPlant[ai] < C.PLANT_DIET_MIN) return false;  // 肉食动物吃不了植物
      if (a.sat[ai] >= a.satMax[ai] - 1) return false;   // 已经吃饱，留下的植物/尸体不被继续啃
      if (p.crown[pi] <= 0.5) return false;              // 树冠已被啃光，只剩树干和树根
      /* 啃食不应答：一口之后短时间内所有食草动物都不再啃同一株。
       * 没有这个窗口时，一小群食草能在几秒内把单株树冠啃穿，
       * 局部植株成片倒下，而别处还有大片空地。 */
      if (p.grazeUntil && w.time < p.grazeUntil[pi]) return false;
      const atk = EV.Aging.attack(w, ai);
      const eff = U.clamp(a.digestPlant[ai], 0.03, 1);
      const before = p.crown[pi];
      let take = Math.min(atk * C.TRANSFER_PLANT, C.BITE_CAP, before);
      if (take <= 0) return false;
      p.crown[pi] = Math.max(0, p.crown[pi] - take);
      if (p.grazeUntil) p.grazeUntil[pi] = w.time + C.PLANT_GRAZE_REFUGE;
      /* 树冠是结构组织，动物吃它并不会扣走树根里的储能。 */
      /* 只有“从健康树冠第一次跌破恢复阈值”才启动计时；
       * 动物围着反复啃不会每口重置，小树因此不会永远长不回来。 */
      const trigger = C.CROWN_RECOVER_TRIGGER * Math.max(1, p.crownMax[pi]);
      if (before > trigger && p.crown[pi] <= trigger) {
        p.regrowCd[pi] = p.regrowDelay[pi];
      }
      a.sat[ai] = Math.min(a.satMax[ai], a.sat[ai] + take * eff * C.PLANT_ENERGY_MULT);
      a.water[ai] = Math.min(a.wMax[ai], a.water[ai] + take * C.FOOD_WATER_PLANT);
      a.sat[ai] -= a.biteCost[ai];
      EV.EnergyStats.addMetab(w, a.biteCost[ai], 'animal');
      a.actMode[ai] = 2;
      a.eatT[ai] = C.EAT_DWELL; a.eatMax[ai] = C.EAT_DWELL;

      /* 刺伤：只有有效刺强超过伤害阈值才生效；小刺完全无害。
       * 皮毛继续按原来的减伤比例减免。 */
      const sharp = p.thornSharp[pi] || 0;
      if (sharp > 0) {
        const cut = a.damageReduction[ai] || 0;
        const dmg = C.THORN_DAMAGE_MAX * sharp * (1 - cut);
        a.hp[ai] -= dmg;
        a.hurt[ai] = Math.max(a.hurt[ai], 1.2);
        a.avoidPlant[ai] = pi + 1;
        a.avoidUntil[ai] = w.time + C.THORN_AVOID_TIME;
        const hpR = U.clamp(a.hp[ai] / Math.max(1, a.hpMax[ai]), 0, 1);
        const stopP = U.clamp(C.THORN_STOP_BASE + C.THORN_STOP_SCALE * sharp +
          0.15 * (1 - hpR), 0.10, 0.97);
        if (w.rng.next() < stopP) {
          a.intent[ai] = EV.Behavior.I.WANDER;
          a.tType[ai] = 0; a.tIdx[ai] = -1;
          a.eatT[ai] = 0; a.actMode[ai] = 0;
        }
        if (a.hp[ai] <= 0) {
          EV.World.killAnimal(w, ai, 'thorns');
          return true;
        }
      }
      return true;
    },

    /* 被咬时的反击概率：性格 + 双方综合战力。
     * 综合战力 = 攻击 × 体型；攻击本身已经乘健康，受伤后力量自然下降。 */
    counterChance(w, ai, j) {
      const a = w.animals;
      const g = EV.Genome.get(w.gstore, a.genome[j]);
      if (!g) return 0.20;
      const base = U.clamp((g.aggression / 100) * 0.6 + g.boldness / 200, 0, 0.85);
      const hpRj = a.hp[j] / Math.max(1, a.hpMax[j]);
      const defPower = EV.Aging.attack(w, j) * a.size[j];
      const atkPower = EV.Aging.attack(w, ai) * a.size[ai];
      const sizeRel = a.size[j] / Math.max(0.2, a.size[ai]);
      const sizeTerm = Math.pow(sizeRel, C.COUNTER_SIZE_POW) / Math.max(0.2, sizeRel);
      const rel = defPower / Math.max(1, atkPower) * sizeTerm;
      return U.clamp(base + C.COUNTER_POWER_GAIN * (rel - 1) +
        C.COUNTER_SIZE_GAIN * (Math.pow(sizeRel, C.COUNTER_SIZE_POW) - 1) +
        0.15 * (hpRj - 0.5), 0.02, 0.95);
    },

    /* 咬一口活体动物；对方可能反击。
     * 第一次接触不再做“是否被咬住”的额外判定：牙已经咬到，就直接进入
     * 咬合扣血、能量转移和反击。只要猎物还活着，捕食者会继续追着同一只
     * 猎物撕咬，直到咬死、自己死亡或吃饱。 */
    biteAnimal(w, ai, j) {
      const a = w.animals;
      if (!a.alive[j]) return false;
      if (a.sat[ai] >= a.satMax[ai] - 1) return false;
      let huntMult = 1;
      if (EV.Behavior) {
        if (EV.Behavior.pairHuntMult) huntMult *= EV.Behavior.pairHuntMult(w, ai, j);
        if (EV.Behavior.packHuntMult) huntMult *= EV.Behavior.packHuntMult(w, ai, j);
      }
      const atk = EV.Aging.attack(w, ai) * huntMult;
      const eff = U.clamp(a.digestMeat[ai], 0.03, 1);
      const isCounter = !!(EV.Behavior && EV.Behavior.I && a.intent[ai] === EV.Behavior.I.COUNTER);
      let take = Math.min(atk * C.TRANSFER_LIVE, C.BITE_CAP_ANIMAL, Math.max(0, a.bodyMass[j]));
      if (take <= 0) return false;
      /* 这一口已经咬中：把目标锁进“追咬”状态，行为层不再换目标/放弃。 */
      a.chaseHit[ai] = 1;
      a.bodyMass[j] = Math.max(0, a.bodyMass[j] - take);
      const dmgCut = a.damageReduction && a.damageReduction[j] != null ? a.damageReduction[j] : 0;
      /* 食草主动“顶/踢”回来时，捕食者同样只承受有限伤害：
       * 一次反击可以踢伤、踢退捕食者，但不应该一脚把整只狮子踢死。
       * 这既保留大型食草的自卫能力，也给捕食者留下撤退和恢复的窗口。 */
      let biteDmg = atk * C.ANIMAL_DAMAGE_MULT * (1 - dmgCut);
      const victimRole = EV.Species.roleAt(w, 1, j);
      if (isCounter && (victimRole === 2 || victimRole === 3)) {
        biteDmg *= (C.CARN_COUNTER_TAKEN_MULT || 1);
        if (C.COUNTER_CARN_MAX_FRAC > 0) {
          biteDmg = Math.min(biteDmg, a.hpMax[j] * C.COUNTER_CARN_MAX_FRAC);
        }
      }
      a.hp[j] -= biteDmg;
      const preyRole = EV.Species.roleAt(w, 1, j);
      const energyMul = preyRole === 1 ? (C.HERB_PREY_ENERGY_MULT || 1) : 1;
      /* 反击是防御伤害，不是进食：食草动物咬捕食者时不获得肉类饱腹/补水。 */
      if (!isCounter) {
        a.sat[ai] = Math.min(a.satMax[ai], a.sat[ai] + take * eff * C.ANIMAL_ENERGY_MULT *
          C.PREDATOR_MEAL_MULT * energyMul);
        a.water[ai] = Math.min(a.wMax[ai], a.water[ai] + take * C.FOOD_WATER_MEAT);
      }
      a.sat[ai] -= a.biteCost[ai];
      EV.EnergyStats.addMetab(w, a.biteCost[ai], 'animal');
      a.actMode[ai] = 2;
      a.eatT[ai] = C.EAT_DWELL; a.eatMax[ai] = C.EAT_DWELL;
      a.hurt[j] = 1.0;
      a.hurtBy[j] = ai;

      /* 反击（一次性；概率由性格 + 综合战力决定，不是硬编码"食草必反击"） */
      if (a.hp[j] > 0 && w.rng.next() < EV.Feeding.counterChance(w, ai, j)) {
        const cutAi = a.damageReduction && a.damageReduction[ai] != null ? a.damageReduction[ai] : 0;
        const sexGuard = (a.sex[ai] === 2 && EV.Species.roleAt(w, 1, ai) === 2)
          ? (C.CARN_FEMALE_COUNTER_TAKEN_MULT || 1) : 1;
        /* 肉食/杂食在正面扑咬时会被蹄/角顶到，但不会像站着不动一样吃满伤害；
         * 真实狮群靠侧翼包抄和消耗来降低被踢中的概率，这里折算成伤害减免。 */
        const attackerRole = EV.Species.roleAt(w, 1, ai);
        const isPredator = attackerRole === 2 || attackerRole === 3;
        const predatorGuard = isPredator ? (C.CARN_COUNTER_TAKEN_MULT || 1) : 1;
        let counterDmg = EV.Aging.attack(w, j) * C.DAMAGE_MULT * 0.5 * (1 - cutAi) * sexGuard * predatorGuard;
        if (isPredator && C.COUNTER_CARN_MAX_FRAC > 0) {
          counterDmg = Math.min(counterDmg, a.hpMax[ai] * C.COUNTER_CARN_MAX_FRAC);
        }
        a.hp[ai] -= counterDmg;
      }
      if (a.hp[j] <= 0) {
        const dx = a.x[j], dy = a.y[j];
        EV.World.killAnimal(w, j, 'killed');
        /* 捕杀成功后呼叫同类来分食；反击击杀不呼叫“来吃饭”。 */
        if (!isCounter && a.alive[ai] && EV.Communication && a.commRange[ai] > 0) {
          EV.Communication.emit(w, ai, EV.Communication.FOOD, dx, dy);
        }
      }
      if (a.hp[ai] <= 0) EV.World.killAnimal(w, ai, 'counter');
      return true;
    },

    /* 吃一口尸体 */
    biteCorpse(w, ai, ci) {
      const a = w.animals, c = w.corpses;
      if (!c.alive[ci]) return false;
      if (a.sat[ai] >= a.satMax[ai] - 1) return false;
      const take = Math.min(C.BITE_CAP, c.nutrition[ci]);
      if (take <= 0.01) return false;
      if (c.role[ci] === 0 && a.digestPlant[ai] < C.PLANT_DIET_MIN) return false;
      const eff = U.clamp(c.role[ci] === 0 ? a.digestPlant[ai] : a.digestMeat[ai], 0.03, 1);
      c.nutrition[ci] -= take;
      a.sat[ai] = Math.min(a.satMax[ai], a.sat[ai] + take * eff);
      a.water[ai] = Math.min(a.wMax[ai], a.water[ai] + take *
        (c.role[ci] === 0 ? C.FOOD_WATER_PLANT : C.FOOD_WATER_MEAT));
      if (c.nutrition[ci] <= 0.01) {
        EV.Pools.release(c, ci);
        w.counts.corpses--;
      }
      a.actMode[ai] = 2;
      a.eatT[ai] = C.EAT_DWELL; a.eatMax[ai] = C.EAT_DWELL;
      return true;
    },

    /* 给行为层用：某个活体动物作为猎物的“基础吸引力”0~1。
     * 只看食性类别、猎物角色与当前战斗力；不再比较口味画像。
     * 活体同种永远不是猎物；不同种里，食肉猎物会被大幅压低，
     * 当前战斗力越高的猎物越不划算（欺软怕硬）。 */
    canEatAnimal(w, ai, j, edibleCount) {
      const a = w.animals;
      if (j === ai || !a.alive[j] || a.frozen[j]) return 0;
      const sig = sigOf(w, ai);
      if (!classGate(sig, 1)) return 0;
      if (EV.Species.same(w, 1, ai, j)) return 0; // 活体同类不捕食（基因余弦判定）

      const preyRole = EV.Species.roleAt(w, 1, j);
      let prey = 1.0;
      if (preyRole === 2) prey *= C.PREY_ROLE_CARN_PENALTY;       // 肉食猎物：很难抓、也可能反杀
      else if (preyRole === 3) prey *= C.PREY_ROLE_OMNI_PENALTY; // 杂食猎物：中等难度
      const selfRole0 = EV.Species.roleAt(w, 1, ai);
      /* 肉食偶尔捕食杂食：保留入口，但压低到“偶尔”；杂食小种群再额外收敛，避免被清空。 */
      if (selfRole0 === 2 && preyRole === 3) {
        prey *= C.CARN_OMNI_PREY_MULT;
        const spj = w.speciesMap.get(a.speciesId[j]);
        if (spj && spj.count > 0 && spj.count <= 6) prey *= 0.35;
      }
      /* 杂食在植物紧张时会更偏向捕食，但具体倍率由行为层的
       * omniCategoryShare 统一计算；这里只负责“能不能吃”。 */

      /* 欺软怕硬改用统一战斗力指数：当前生命 × 当前攻击 × 攻击频率。
       * 不读 hpMax/attackMax，所以受伤、饥饿、衰老都会立刻反映到捕食意愿；
       * 目标战斗力相对自己越高，基础吸引力越低。 */
      const defPower = EV.Aging.combatPower(w, j);
      const atkPower = EV.Aging.combatPower(w, ai);
      const rel = defPower / Math.max(1, atkPower);
      /* 超过硬性回避线就不再考虑：宁可去找更弱、更老的猎物，也不去硬碰
       * 健康成年大型食草。真实草原上的狮群同样会先挑幼体、老弱或落单个体；
       * 这避免捕食者为了“一口大的”被反击打死，导致小种群直接团灭。 */
      if (rel > C.PREY_POWER_REFUSE) return 0;
      prey *= U.clamp(1.15 - C.PREY_POWER_PENALTY * rel, 0.15, 1.05);

      /* 捕食活猎物是“饿了才想干”的高风险行为：
       * 肉食不饿时几乎不碰活猎物，越饿越愿意冒险；杂食同理但没那么极端。 */
      const selfRole = EV.Species.roleAt(w, 1, ai);
      const satR = a.sat[ai] / Math.max(1, a.satMax[ai]);
      const hunger = U.clamp((C.HUNGER_SAT - satR) / Math.max(0.01, C.HUNGER_SAT), 0, 1);
      if (selfRole === 2) prey *= C.CARN_HUNGER_MIN + C.CARN_HUNGER_GAIN * hunger;
      else if (selfRole === 3) prey *= C.OMNI_HUNGER_MIN + C.OMNI_HUNGER_GAIN * hunger;
      return U.clamp(prey, 0, 1);
    },

    canEatPlant(w, ai, pi) {
      const a0 = w.animals;
      if (a0.digestPlant[ai] < C.PLANT_DIET_MIN) return 0;
      const sig = sigOf(w, ai);
      if (!classGate(sig, 0)) return 0;
      const a = w.animals, p = w.plants;
      if (!p.alive[pi]) return 0;
      if (a.avoidPlant[ai] === pi + 1 && w.time < a.avoidUntil[ai]) return 0;
      if (p.crown[pi] < 1) return 0;      // 树冠被啃光后不再作为目标，等它自己恢复
      const reach = EV.Feeding.plantReach(w, ai, pi);
      if (reach < 0) return 0;
      /* 刺越锋利，动物越不愿意吃；小刺（sharp=0）完全不惩罚。 */
      const thornWeight = 1 - C.THORN_WEIGHT_PENALTY * (p.thornSharp[pi] || 0);
      return reach * thornWeight;
    },

    canEatSeed(w, ai, si) {
      const a = w.animals;
      if (!w.seeds || !w.seeds.alive[si] || !w.seeds.landed[si]) return 0;
      if (a.digestPlant[ai] < C.PLANT_DIET_MIN) return 0;
      const sig = sigOf(w, ai);
      if (!classGate(sig, 0)) return 0;
      return 1;
    },

    /* 咬一口种子：种子能量直接进饱腹，不再乘植物结构倍率；
     * 吃完则从种子池移除，吃一半则留下残余能量继续等待发芽。 */
    biteSeed(w, ai, si) {
      const a = w.animals, s = w.seeds;
      if (!s || !s.alive[si] || !s.landed[si]) return false;
      if (a.sat[ai] >= a.satMax[ai] - 1) return false;
      const eff = U.clamp(a.digestPlant[ai], 0.03, 1);
      const take = Math.min(C.BITE_CAP, s.energy[si]);
      if (take <= 0.01) return false;
      a.sat[ai] = Math.min(a.satMax[ai], a.sat[ai] + take * eff);
      a.water[ai] = Math.min(a.wMax[ai], a.water[ai] + take * C.FOOD_WATER_PLANT);
      s.energy[si] -= take;
      if (s.energy[si] <= 0.01) EV.World.killSeed(w, si, 'eaten');
      a.sat[ai] -= a.biteCost[ai];
      EV.EnergyStats.addMetab(w, a.biteCost[ai], 'animal');
      a.actMode[ai] = 2;
      a.eatT[ai] = C.EAT_DWELL; a.eatMax[ai] = C.EAT_DWELL;
      return true;
    },

    canEatCorpse(w, ai, ci, edibleCount) {
      const a = w.animals, c = w.corpses;
      if (!c.alive[ci]) return 0;
      if (c.role[ci] === 0 && a.digestPlant[ai] < C.PLANT_DIET_MIN) return 0;
      const sig = sigOf(w, ai);
      const cls = EV.Feeding.corpseClass(c.role[ci]);
      if (!classGate(sig, cls)) return 0;
      if (c.speciesId[ci] === a.speciesId[ai] && c.role[ci] === EV.Species.roleAt(w, 1, ai)) {
        const g = EV.Genome.get(w.gstore, a.genome[ai]);
        return g ? EV.Feeding.cannibalProb(g, a.sat[ai] / a.satMax[ai], edibleCount,
          EV.Species.roleAt(w, 1, ai)) : 0;
      }
      const g = EV.Genome.get(w.gstore, a.genome[ai]);
      if (!g) return 0;
      /* 尸体不再按口味画像挑：只要消化能力覆盖该大类，就作为食物。
       * 具体权重由行为层的消化效率与食腐加成决定。 */
      return 1;
    }
  };
})();
