/* 演化 · 动物躯体（B 层）
 * 饱腹值只出不进：代谢 / 移动 / 咬合从这里扣，吃东西进；归零即饿死。
 * 这里不写任何意图选择逻辑——意图由行为模块写，这里只执行与结算。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  EV.SimAnimal = {
    stepAll(w, dt) {
      const a = w.animals;
      for (let i = 0; i < a.cap; i++) {
        if (!a.alive[i]) continue;
        if (a.frozen[i]) continue;
        EV.SimAnimal.step(w, i, dt);
      }
    },

    step(w, i, dt) {
      const a = w.animals;
      const IB = EV.Behavior.I;

      if (a.biteCd[i] > 0) a.biteCd[i] -= dt;
      if (a.eatT[i] > 0) a.eatT[i] = Math.max(0, a.eatT[i] - dt);
      if (a.hurt[i] > 0) a.hurt[i] -= dt;

      /* 猎物已经死亡：立即停止追击，改吃它留下的尸体；找不到就回游荡。 */
      if (a.intent[i] === IB.CHASE && a.tType[i] === 2 && a.tIdx[i] >= 0 && !a.alive[a.tIdx[i]]) {
        /* 死亡槽位可能已被 release 清零，不能再用旧 tIdx 的坐标；
         * 捕食者通常就在尸体旁边，直接在自身周围找最近的新尸体。 */
        const dx = a.x[i], dy = a.y[i];
        let ci = -1, cd = 1e9;
        const c = w.corpses;
        for (let k = 0; k < c.cap; k++) {
          if (!c.alive[k]) continue;
          const d = U.dist(dx, dy, c.x[k], c.y[k]);
          if (d < cd && d <= 120) { cd = d; ci = k; }
        }
        if (ci >= 0) {
          a.intent[i] = IB.FEED;
          a.tType[i] = 3; a.tIdx[i] = ci;
          a.chaseHit[i] = 0;
        } else {
          a.intent[i] = IB.WANDER;
          a.tType[i] = 0; a.tIdx[i] = -1; a.chaseIdx[i] = -1;
          a.chaseHit[i] = 0;
        }
      }

      /* 反击目标已经死亡：结束反击并进入冷却；如果还有主任务，
       * 下一次决策会回到主任务（求偶/进食等）。 */
      if (a.intent[i] === IB.COUNTER && a.tType[i] === 2 && a.tIdx[i] >= 0 && !a.alive[a.tIdx[i]]) {
        a.counterCd[i] = w.time + C.COUNTER_COOLDOWN;
        a.intent[i] = IB.WANDER;
        a.tType[i] = 0; a.tIdx[i] = -1; a.chaseIdx[i] = -1;
        a.chaseHit[i] = 0;
        if (EV.Behavior.resumeTask) EV.Behavior.resumeTask(w, i);
      }

      EV.Repro.stepAnimal(w, i, dt);

      /* 求偶接触 -> 交配（一次性；搜索模式没有 tIdx 时也会检测身边配偶） */
      if (a.intent[i] === IB.COURT) {
        const t = a.tIdx[i] >= 0 ? a.tIdx[i] : EV.Repro.contactMate(w, i);
        if (t >= 0 && a.alive[t] && EV.Actuator.contact(w, i, t)) {
          if (EV.Repro.tryMate(w, i, t)) {
            a.intent[i] = IB.WANDER; a.tType[i] = 0; a.tIdx[i] = -1;
          } else {
            /* 接触了但条件不满足：立即退出追踪，并短暂拒绝求偶，避免反复贴上去。 */
            a.intent[i] = IB.WANDER; a.tType[i] = 0; a.tIdx[i] = -1;
            a.courtCd[i] = Math.max(a.courtCd[i], C.REJECT_COOLDOWN);
          }
          if (EV.Behavior.resumeTask) EV.Behavior.resumeTask(w, i);
        }
      }

      EV.Actuator.step(w, i, dt);

      /* 饮水：必须回到岸边；水里游着不算“在岸边喝”。 */
      if (a.intent[i] === IB.DRINK && EV.Terrain.nearWater(w.terrain, a.x[i], a.y[i], a.r[i] + 16) &&
        EV.Terrain.waterCover(w.terrain, a.x[i], a.y[i]) < 0.45) {
        a.water[i] = Math.min(a.wMax[i], a.water[i] + a.wMax[i] * C.ANIMAL_DRINK_RATE * (dt / C.DAY));
        a.memWaterX[i] = a.x[i]; a.memWaterY[i] = a.y[i];
        a.memWaterT[i] = w.time; a.memWaterOk[i] = 1;
        if (a.water[i] >= a.wMax[i] * C.ANIMAL_WATER_FULL) {
          a.water[i] = a.wMax[i];
          a.intent[i] = IB.WANDER;
          a.tType[i] = 0; a.tIdx[i] = -1;
          a.sweepEnd[i] = 0;
          a.eatT[i] = 0; a.actMode[i] = 0;
          /* 喝完水立刻回到主任务（例如继续去求偶），不要喝完就重新抽签。 */
          if (EV.Behavior.resumeTask) EV.Behavior.resumeTask(w, i);
        }
      }

      /* 摄食 / 追击 / 反击：接触即咬（节拍 0.2 秒 / 口） */
      if ((a.intent[i] === IB.FEED || a.intent[i] === IB.CHASE || a.intent[i] === IB.COUNTER) &&
        a.biteCd[i] <= 0) {
        const tt = a.tType[i], ti = a.tIdx[i];
        if (tt === 1) {
          const p = w.plants;
          if (p.alive[ti] && U.dist(a.x[i], a.y[i], p.x[ti], p.y[ti]) <= (a.r[i] + p.r[ti]) * C.CONTACT_MULT + 2.0) {
            if (EV.Feeding.bitePlant(w, i, ti)) a.biteCd[i] = C.BITE_INTERVAL;
          }
        } else if (tt === 2) {
          if (a.alive[ti] && EV.Actuator.contact(w, i, ti)) {
            if (EV.Feeding.biteAnimal(w, i, ti)) {
              /* 攻击频率按角色分开：肉食咬得更快，食草转身反击更慢。
               * 这样捕食者靠缩短猎杀时间减少挨踢回合，不靠额外的锁血保命。 */
              let mult = 1.0;
              if (a.intent[i] === IB.COUNTER) {
                mult = C.COUNTER_BITE_INTERVAL_MULT;
              } else {
                const role = EV.Species.roleAt(w, 1, i);
                mult = role === 2 ? C.BITE_INTERVAL_MULT_CARN
                  : role === 3 ? C.BITE_INTERVAL_MULT_OMNI
                    : C.BITE_INTERVAL_MULT_HERB;
              }
              a.biteCd[i] = C.BITE_INTERVAL * (mult || 1);
            }
          }
        } else if (tt === 3) {
          const c = w.corpses;
          if (c.alive[ti] && U.dist(a.x[i], a.y[i], c.x[ti], c.y[ti]) <= (a.r[i] + c.r[ti]) * C.CONTACT_MULT + 2.0) {
            if (EV.Feeding.biteCorpse(w, i, ti)) a.biteCd[i] = C.BITE_INTERVAL;
          }
        } else if (tt === 5) {
          const s = w.seeds;
          if (s && s.alive[ti] && s.landed[ti] &&
            U.dist(a.x[i], a.y[i], s.x[ti], s.y[ti]) <= (a.r[i] + s.r[ti]) * C.CONTACT_MULT + 2.0) {
            if (EV.Feeding.biteSeed(w, i, ti)) a.biteCd[i] = C.BITE_INTERVAL;
          }
        }
      }

      if (!a.alive[i]) return;

      /* 代谢：移动速度越慢越省。
       * 静止 0.5；半速 1.0；满速 2.0（0→0.5 和 0.5→1 两段线性）。 */
      const days = dt / C.DAY;
      const juv = a.age[i] < a.juvDays[i];
      const f = U.clamp(a.moveFrac[i], 0, 1);
      const act = f <= 0 ? 0.5 : (f <= 0.5 ? 0.5 + f : 1 + (f - 0.5) * 2);
      const preg = (a.pregDays[i] > 0 || a.pregNeed[i] > 0) ? C.GESTATION_METAB : 1.0;
      const roleMetab = EV.Species.roleAt(w, 1, i) === 2 ? C.CARNIVORE_METAB_MULT : 1.0;

      /* 温度：同一位置只算一次，再拆成冷应激/热应激。
       * 皮毛降低冷应激，但热区会让失水进一步放大。 */
      const temp = EV.World.temperatureAt(w, a.x[i], a.y[i]);
      const fur = U.clamp(a.fur ? a.fur[i] : 0, 0, 1);
      const rawCold = U.clamp((C.TEMP_COLD_START - temp) / C.TEMP_COLD_RANGE, 0, 1);
      const cold = rawCold * (1 - C.FUR_COLD_REDUCE * fur);
      const heat = U.clamp((temp - C.TEMP_HEAT_START) / C.TEMP_HEAT_RANGE, 0, 1);
      a.temp[i] = temp;
      a.coldStress[i] = cold;
      a.heatStress[i] = heat;

      /* 薄毛不只是“更冷”：为了维持体温，冷环境里还要额外燃烧代谢。
       * 这一项按未抵消的 rawCold 计算，厚毛几乎不受影响，薄毛在冰原则明显更耗能。 */
      const furColdMetab = C.TEMP_COLD_FUR_METAB * rawCold * (1 - fur);
      const tempMetab = 1 + C.TEMP_COLD_METAB * cold + C.TEMP_HEAT_METAB * heat + furColdMetab;
      const metabCost = a.metab[i] * act * (juv ? EV.P.juvenileMetab : 1.0) * preg *
        roleMetab * tempMetab * days;
      a.sat[i] -= metabCost;
      EV.EnergyStats.addMetab(w, metabCost, 'animal');
      const heatWater = 1 + C.TEMP_HEAT_WATER * heat * (1 + C.FUR_HEAT_WATER * fur);
      const climateWater = EV.Climate ? EV.Climate.animalWaterMul(w) : 1;
      /* 沼泽湿度高：基础失水就低；沼泽适应基因进一步降低失水。 */
      const swamp = EV.Terrain.swampCover(w.terrain, a.x[i], a.y[i]);
      const swampAdapt = U.clamp(a.swampAdapt ? a.swampAdapt[i] : 0, 0, 1);
      const swampWaterMul = swamp > 0
        ? 1 - C.SWAMP_WATER_DRAIN * swamp * (0.35 + 0.65 * swampAdapt)
        : 1;
      a.water[i] -= a.wMax[i] * C.ANIMAL_WATER_DRAIN * heatWater * climateWater * swampWaterMul * days;
      /* 降雨时直接补水：不是只有走到水坑才喝得到。雨越大，
       * 体表和食物带入的水越多，这里按每天补充水分上限的比例结算。 */
      if (w.climate && w.climate.weather === 'rain') {
        a.water[i] += a.wMax[i] * C.RAIN_WATER_GAIN * days;
        if (a.water[i] > a.wMax[i]) a.water[i] = a.wMax[i];
      }

      /* 极端低温且保温不足：先扣一点生命，逼迫厚毛/耐寒策略在寒区才有优势。
       * 冻死要在这一步就记录，否则后面的通用 HP 判定只能写成“不明外伤”。 */
      if (temp < 0 && cold > 0) {
        a.hp[i] -= a.hpMax[i] * C.TEMP_COLD_HP * cold * days;
        if (a.hp[i] <= 0) { EV.World.killAnimal(w, i, 'cold'); return; }
      }

      /* 幼体成长：躯体量不是白长的。每长 1 点 bodyMass 按 ANIMAL_ENERGY_MULT 扣饱腹，
       * 饱腹低于 ANIMAL_GROW_RESERVE 就停止生长；成年后也不再“到龄自动补满”。 */
      if (a.bodyMass[i] < a.massAdult[i]) {
        const want = Math.min(a.massAdult[i] - a.bodyMass[i], a.massGrow[i] * days);
        const room = Math.max(0, a.sat[i] - C.ANIMAL_GROW_RESERVE * a.satMax[i]);
        const grow = Math.min(want, room / C.ANIMAL_ENERGY_MULT);
        if (grow > 0) {
          a.bodyMass[i] += grow;
          a.sat[i] -= grow * C.ANIMAL_ENERGY_MULT;
          const ratio = U.clamp(a.bodyMass[i] / Math.max(1e-6, a.massAdult[i]), 0.02, 1);
          a.r[i] = a.rAdult[i] * Math.cbrt(ratio);
        }
      }

      a.age[i] += days;

      /* 饱腹不为零时缓慢回血：受伤不是永久残废，但恢复速度远低于战斗伤害。
       * 越接近满饱腹恢复略快；饱腹归零后停止回血，先处理饥饿。 */
      if (a.hp[i] > 0 && a.hp[i] < a.hpMax[i] && a.sat[i] > 0) {
        const satR = a.sat[i] / Math.max(1, a.satMax[i]);
        const regen = a.hpMax[i] * C.ANIMAL_HP_REGEN * days * (0.55 + 0.45 * U.clamp(satR, 0, 1));
        a.hp[i] = Math.min(a.hpMax[i], a.hp[i] + regen);
      }

      /* 饱腹归零不再直接饿死：缺口转成 HP 伤害；HP 归零才死亡。
       * 这里单独记“饿死”，不要再落到通用 hp。 */
      if (a.sat[i] < 0) {
        const deficit = -a.sat[i];
        a.sat[i] = 0;
        a.hp[i] -= deficit * C.STARVE_HP_PER_SAT;
        if (a.hp[i] <= 0) { EV.World.killAnimal(w, i, 'starve'); return; }
      }
      /* 水分归零不再直接判死：先扣生命，HP 归零才死亡。
       * 这样一只动物还有机会走到水边；找不到水才会逐渐脱水而死。 */
      if (a.water[i] <= 0) {
        a.water[i] = 0;
        a.hp[i] -= a.hpMax[i] * C.THIRST_HP_RATE * days;
        if (a.hp[i] <= 0) { EV.World.killAnimal(w, i, 'thirst'); return; }
      }

      /* 死亡：HP 归零 / 老死；饱腹和水都先扣血，不立即死亡 */
      if (a.hp[i] <= 0) { EV.World.killAnimal(w, i, 'hp'); return; }
      const g = EV.Genome.get(w.gstore, a.genome[i]);
      if (g && a.age[i] >= g.longevity) { EV.World.killAnimal(w, i, 'age'); return; }
    }
  };
})();
