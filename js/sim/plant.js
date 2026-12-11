/* 演化 · 植物躯体与竞争（§8.4 / §8.5 / §6.1）
 * 植物没有行为、没有移动、没有感知、没有决策档。
 * 它每 0.1 秒只做：取水、光合、营养收支、树冠恢复、年龄、播种、死亡判定。
 *
 * 三部分模型：
 *   树干 h      决定高度与结构量；高度也是动物能否吃到树冠的门槛。
 *   树冠 crown  光合结构，也是动物唯一能吃的部分；树冠大小决定接光量，
 *               生长要消耗树根能量；被啃不会直接杀死植株。
 *   树根 root   吸水能力 rootAbsorb + 唯一能量库 rootStore。
 * 植物营养 nutrition = 树根储能；营养归零或到寿命才死亡。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  /* 慢档复用同一个覆盖对象：每株只改写四个字段，不再分配临时对象。 */
  const SURF_PLANT = { water: 0, rock: 0, snow: 0, swamp: 0 };

  /* 树高决定根系深度：小树浅根、大树深根。
   * 这里不做成新基因，避免改变判种向量维度；现有“树干高”基因已经足够表达。 */
  function rootDepthFor(h) {
    return U.clamp(C.ROOT_DEPTH_BASE + C.ROOT_DEPTH_RANGE *
      Math.pow(U.clamp(h / C.ROOT_DEPTH_REF, 0, 1.4), 0.75), 0, 1);
  }

  /* 根系在浅/中/深三层中的分配比例，三者归一化到 1。 */
  function rootLayers(depth) {
    const d = U.clamp(depth, 0, 1);
    const s = 1 - C.ROOT_SHALLOW_KEEP * d;
    const m = C.ROOT_MID_GAIN * d;
    const dp = C.ROOT_DEEP_GAIN * U.clamp((d - C.ROOT_DEEP_START) / (1 - C.ROOT_DEEP_START), 0, 1);
    const sum = Math.max(1e-6, s + m + dp);
    return { s: s / sum, m: m / sum, d: dp / sum };
  }

  /* 竞争圈半径随树高增大；小树不会因为“和树共享一个固定圈”被大树压死。 */
  function compRingRadius(h) {
    const baseRing = EV.P && EV.P.ringRadius != null ? EV.P.ringRadius : C.RING_RADIUS;
    const scale = C.COMP_RING_MIN + C.COMP_RING_GAIN *
      Math.pow(U.clamp(h / C.COMP_RING_REF, 0, 1.6), 0.55);
    return baseRing * scale;
  }

  /* 从树根能量库支付一笔成本；树冠是结构，不再是能量。 */
  function spendNutrition(p, i, amount) {
    const used = Math.min(p.rootStore[i], amount);
    p.rootStore[i] -= used;
    p.nutrition[i] = p.rootStore[i];
    return used;
  }

  EV.SimPlant = {
    spendNutrition: spendNutrition,
    rootDepthFor: rootDepthFor,
    rootLayers: rootLayers,
    compRingRadius: compRingRadius,

    stepAll(w, dt) {
      const p = w.plants;
      /* 昼夜与蒸发系数整批只算一次：它们只随世界时间变化，跟具体植株无关。 */
      const light = EV.World.daylight(w);
      const evapC = EV.World.evapCoef(w);
      for (let i = 0; i < p.cap; i++) {
        if (!p.alive[i]) continue;
        if (p.frozen[i]) continue;
        EV.SimPlant.step(w, i, dt, light, evapC);
      }
    },

    step(w, i, dt, light, evapC) {
      const p = w.plants;
      const days = dt / C.DAY;
      const juv = p.age[i] < p.juvDays[i];
      const fit = p.fitReady && p.fitReady[i] ? U.clamp(p.habFit[i], 0.02, 1) : 0.65;
      const lowLight = p.lowLightTol[i] > 0
        ? light + (1 - light) * p.lowLightTol[i]
        : light;

      /* 水账：取水 - 蒸发 - 光合耗水。光合固定 1 点营养恰好消耗 1 份水。 */
      const photoPotential = p.quota[i] * lowLight * days;
      const waterIn = (p.intake[i] - p.evap[i] * evapC) * days;
      const waterNeeded = photoPotential * C.PLANT_WATER_PER_ENERGY;
      const realPhoto = Math.max(0, Math.min(photoPotential,
        (p.water[i] + waterIn) / Math.max(1e-6, C.PLANT_WATER_PER_ENERGY)));
      p.water[i] += waterIn - realPhoto * C.PLANT_WATER_PER_ENERGY;
      if (p.water[i] < 0) p.water[i] = 0;
      /* 竞争份额不只决定“能吸多少”，也决定能维持的体内水量：
       * 4% 份额的植株不该长期保持 100% 水分。低份额时储水上限同步下降，
       * 让“抢不到水”真的表现为植株缺水，而不是只看面板数字。 */
      const waterCap = p.wMax[i] * (C.PLANT_WATER_CAP_FLOOR +
        (1 - C.PLANT_WATER_CAP_FLOOR) * U.clamp(p.share[i], 0, 1));
      if (p.water[i] > p.wMax[i]) p.water[i] = p.wMax[i];
      if (p.water[i] > waterCap) p.water[i] = waterCap;

      /* 根系水适应：泡在水里且没有水生适应，吸水率被阻断；
       * 光靠“吸不到水”不够，体内原有储水也要按阻断程度持续流失，
       * 否则陆生苗只要落水时带一点水就能永久泡着。
       * 水耗尽后根系开始受损，几天后死亡；中途水退还能慢慢恢复。 */
      const waterHere = p.waterCover ? p.waterCover[i] : 0;
      const aquaticHere = U.clamp(p.aquatic ? p.aquatic[i] : 0, 0, 1);
      const rootBlock = waterHere > 0.35
        ? C.WATER_ROOT_BLOCK * waterHere * Math.max(0, 1 - aquaticHere)
        : 0;
      if (rootBlock > 0) {
        p.water[i] -= p.wMax[i] * C.WATER_ROOT_DRY * rootBlock * days;
        if (p.water[i] < 0) p.water[i] = 0;
      }
      const rootStress = waterHere > 0.35
        ? U.clamp(1 - aquaticHere / C.WATER_STRESS_AQUATIC_GATE, 0, 1)
        : 0;
      if (rootStress > 0.0001) {
        p.hp[i] -= p.hpMax[i] * C.WATER_ROOT_HP_LOSS * rootStress * days;
        if (p.hp[i] <= 0) {
          EV.World.killPlant(w, i, 'thirst');
          return;
        }
      } else if (p.hp[i] < p.hpMax[i] && p.water[i] > p.wMax[i] * 0.25) {
        p.hp[i] = Math.min(p.hpMax[i], p.hp[i] + p.hpMax[i] * C.WATER_ROOT_HP_RECOVER * days);
      }

      /* 生境不适：不是瞬间判死，而是持续衰竭。适宜度越低掉血越快；
       * 环境合适（fit ≥ 0.55）时缓慢恢复。这样“种错地方”会死，
       * 但动物迁移/水位变化后仍有救回来的窗口。 */
      if (fit < C.PLANT_FIT_DIE) {
        const severity = (C.PLANT_FIT_DIE - fit) / C.PLANT_FIT_DIE;
        p.hp[i] -= p.hpMax[i] * C.PLANT_FIT_HP_LOSS * severity * days;
        if (p.hp[i] <= 0) {
          EV.World.killPlant(w, i, 'habitat');
          return;
        }
      } else if (fit > 0.55 && p.hp[i] < p.hpMax[i]) {
        p.hp[i] = Math.min(p.hpMax[i], p.hp[i] + p.hpMax[i] * 0.02 * days);
      }

      /* 光合产物全部进树根能量库；树冠不再存营养。
       * 树冠有自己的结构容量，长树冠要花树根能量。 */
      if (p.crown[i] > p.crownMax[i]) p.crown[i] = p.crownMax[i];
      if (p.rootStore[i] > p.rootCap[i]) p.rootStore[i] = p.rootCap[i];
      if (realPhoto > 0) {
        EV.EnergyStats.addPhoto(w, realPhoto);
        p.rootStore[i] = Math.min(p.rootCap[i], p.rootStore[i] + realPhoto);
      }

      if (p.crown[i] < 0) p.crown[i] = 0;
      if (p.rootStore[i] < 0) p.rootStore[i] = 0;

      /* 树冠生长：从树根能量里扣建造费，每天最多长 CROWN_GROW_RATE × 冠上限。
       * 至少要保留 CROWN_GROW_RESERVE 比例的根容量，不能把救命的储能全拿去长叶子。 */
      if (p.regrowCd[i] > 0) p.regrowCd[i] -= days;
      if (p.regrowCd[i] <= 0 && p.crown[i] < p.crownMax[i]) {
        const reserve = p.rootCap[i] * C.CROWN_GROW_RESERVE;
        const spare = Math.max(0, p.rootStore[i] - reserve);
        const maxGrow = C.CROWN_GROW_RATE * p.crownMax[i] * days;
        const grow = Math.max(0, Math.min(p.crownMax[i] - p.crown[i], maxGrow,
          spare / Math.max(1e-6, C.CROWN_GROW_COST)));
        if (grow > 0) {
          p.crown[i] += grow;
          const cost = grow * C.CROWN_GROW_COST;
          p.rootStore[i] -= cost;
          EV.EnergyStats.addGrowth(w, cost);
        }
      }

      p.nutrition[i] = p.rootStore[i];

      /* 代谢：只烧树根能量；速率由根容量决定，和当前存了多少无关。
       * 低温会增加维持成本；耐寒树冠的低温代谢惩罚更小。 */
      const metabScale = (juv ? C.PLANT_JUV_METAB : 1) *
        (1 + C.PLANT_FIT_METAB * (1 - fit));
      const coldMetab = p.metabCold[i] > 0 ? p.metabCold[i] : 1;
      const metabCost = Math.min(p.nutrition[i], p.metab[i] * metabScale * coldMetab * days);
      spendNutrition(p, i, metabCost);
      EV.EnergyStats.addMetab(w, metabCost, 'plant');

      p.nutrition[i] = p.rootStore[i];

      p.age[i] += days;

      /* 繁殖不再是“到点直接生孩子”，而是一个持续结种的过程：
       * 周期内逐粒把树根能量转成种子，周期末把种子一起抛出去。
       * 雄株只提供花粉，不产种；幼体不产种。 */
      if (juv) {
        if (p.fertCd[i] <= 0) p.fertCd[i] = p.reproPeriod[i];
      } else if (p.fertCd[i] > 0) {
        p.fertCd[i] -= days;
        /* 结种是极重操作（找父本、基因重组、分配基因组槽）。
         * 按 0.5 模拟秒批量结算，累计天数不变，但高倍速下少做数倍。 */
        p.prodAccum[i] += dt;
        if (p.prodAccum[i] >= 0.5) {
          EV.SimPlant.produceSeeds(w, i, p.prodAccum[i] / C.DAY);
          p.prodAccum[i] = 0;
        }
      } else {
        EV.SimSeed.release(w, i);
        p.fertCd[i] = p.reproPeriod[i];
        p.seedAccum[i] = 0;
      }

      if (!p.alive[i]) return;
      /* 根储能归零立即枯死：不再给“夜间宽限”或“树冠还在就硬撑”的例外，
       * 否则查看面板会出现“根能量 0、健康值仍大于 0”的存活个体。 */
      if (p.nutrition[i] <= 0) {
        EV.World.killPlant(w, i, 'starve');
        return;
      }
      /* 寿命在出生时已写进池里，避免每 0.2 秒为每株植物做一次基因组查找。 */
      if (p.longevity[i] > 0 && p.age[i] >= p.longevity[i]) { EV.World.killPlant(w, i, 'age'); return; }
    },

    /* 周期内持续结种：每天按“目标粒数 / 繁衍周期”往体内种子队列里加。
     * 每加一粒立刻从树根能量扣掉“种子储能 + 种子结构量”，
     * 所以种子是母株用储能造出来的实体，而不是到点凭空生成幼苗。 */
    produceSeeds(w, i, days) {
      const p = w.plants, rng = w.rng;
      const g = EV.Genome.get(w.gstore, p.genome[i]);
      if (!g) return;
      if (p.sex[i] === 1) return; // 雄株只提供花粉
      if (!p.seedBuf[i]) p.seedBuf[i] = [];

      const target = Math.max(1, Math.round(EV.Expr.plantSeedYield(g)));
      if (p.seedBuf[i].length >= target) return;

      /* 结种门槛：树冠至少恢复到原本冠幅的 50%，水分和水分份额不能太低。 */
      const crownBase = p.crownBase[i] > 0 ? p.crownBase[i] : p.crownMax[i];
      if (p.crown[i] < C.SEED_CROWN_GATE * crownBase ||
        p.water[i] < 0.35 * p.wMax[i] || p.share[i] < C.SEED_MIN_SHARE) return;

      /* 有性繁殖：每粒种子都要重新找父本；没有父本就不偷偷自体克隆。 */
      let mateIdx = -1;
      if (p.repro[i] === 0) {
        const radius = EV.P.ringRadius * C.SEED_RADIUS_MULT;
        let bd = Infinity;
        const n = EV.Grid.query(w.grids.plants, p.x[i], p.y[i], radius);
        const buf = w.grids.plants.buf;
        for (let k = 0; k < n; k++) {
          const j = buf[k];
          if (j === i || !p.alive[j]) continue;
          if (!EV.Species.same(w, 0, j, i) && !EV.Species.canMate(w, 0, i, j)) continue;
          if (p.sex[j] !== 1) continue;
          if (p.age[j] < p.juvDays[j]) continue;
          if (p.nutrition[j] < 0.4 * p.nutritionMax[j]) continue;
          const d = U.dist(p.x[i], p.y[i], p.x[j], p.y[j]);
          if (d <= radius && d < bd) { bd = d; mateIdx = j; }
        }
        if (mateIdx < 0) return;
      }

      const mateG = mateIdx >= 0 ? EV.Genome.get(w.gstore, p.genome[mateIdx]) : null;
      p.seedAccum[i] += (target / Math.max(0.1, p.reproPeriod[i])) * days;

      while (p.seedAccum[i] >= 1 && p.seedBuf[i].length < target) {
        const child = mateG
          ? EV.Genome.recombine(g, mateG, rng)
          : EV.Genome.cloneAndMutate(g, rng);
        const childSex = child.reproMode === 1 ? 0 : (rng.next() < 0.5 ? 1 : 2);
        const end = EV.Expr.plantSeedEndowment(child, childSex);
        const traits = EV.Expr.seedTraits(child, childSex);
        /* 母株安全储备：不能把根储能全用来造种子。旧版只判断“够不够付这粒”，
         * 一粒种子可能花掉 50%~90% 的根容量，母株当天就饿死，整个种群
         * 在 10 天内从千余株掉到几百株。至少留下 SEED_MATERNAL_RESERVE。 */
        const reserve = p.rootCap[i] * C.SEED_MATERNAL_RESERVE;
        if (p.rootStore[i] - end.cost < reserve) {
          /* 树根能量不够完成这一粒：不预支、不扣半粒，等以后有能量再继续。 */
          p.seedAccum[i] = 0;
          break;
        }
        spendNutrition(p, i, end.cost);
        EV.EnergyStats.addGrowth(w, end.mass);
        const gi = EV.Genome.alloc(w.gstore, child);
        p.seedBuf[i].push({
          genome: gi, sex: childSex,
          energy: end.energy,
          dispersal: traits.dispersal
        });
        p.seedAccum[i] -= 1;
      }
      if (p.seedAccum[i] < 0) p.seedAccum[i] = 0;
    },

    /* 慢档（0.5 秒）：三层土壤水分竞争 + 遮阴。
     * 浅层主要受降雨/表层湿度影响，中层混合土壤水，深层更依赖地下水。
     * 同一株植物的根按浅/中/深分配；邻居只在对应层里产生竞争。 */
    slowAll(w) {
      const p = w.plants;
      const grid = w.grids.plants;
      for (let i = 0; i < p.cap; i++) {
        if (!p.alive[i]) continue;
        /* 水不是土壤：但水面不再“一票溺死”。种子可以先发芽，
         * 幼苗能否活下去由根系的水生适应和实际吸水率决定。
         * 地表覆盖在出生/地形编辑时已缓存，这里直接复用；只有老存档或
         * 缺少缓存字段的个体才回退到精确扫描一次。 */
        let surf;
        if (p.surfCached && p.surfCached[i]) {
          surf = SURF_PLANT;
          SURF_PLANT.water = p.waterCover[i];
          SURF_PLANT.snow = p.snowCov[i];
          SURF_PLANT.swamp = p.swampCov[i];
          SURF_PLANT.rock = p.rockCov[i];
        } else {
          surf = EV.Terrain.surfaceCovers(w.terrain, p.x[i], p.y[i]);
          p.waterCover[i] = surf.water;
          p.snowCov[i] = surf.snow; p.swampCov[i] = surf.swamp;
          p.rockCov[i] = surf.rock; p.surfCached[i] = 1;
        }
        const waterHere = surf.water;
        const aquaticHere = U.clamp(p.aquatic ? p.aquatic[i] : 0, 0, 1);
        p.waterCover[i] = waterHere;
        /* 沼泽覆盖与耐涝基因要参与生境适宜度计算，必须先于 fit 块取值。 */
        const swamp = surf.swamp;
        const swampTol = U.clamp(p.swampTol ? p.swampTol[i] : 0, 0, 1);

        /* 根深和竞争圈都以树高为准；老存档没有 rootDepth 时补算一次。 */
        let depth = p.rootDepth ? p.rootDepth[i] : 0;
        if (!(depth > 0)) {
          depth = rootDepthFor(p.h[i]);
          if (p.rootDepth) p.rootDepth[i] = depth;
        }
        const own = rootLayers(depth);
        const ring = compRingRadius(p.h[i]);

        const n = EV.Grid.query(grid, p.x[i], p.y[i], ring);
        const buf = grid.buf;
        let same = 0, diff = 0, sumW = 0, shade = 1;
        let sumS = 0, sumM = 0, sumD = 0;
        const crownI = p.r[i] * C.PLANT_CROWN *
          Math.sqrt(Math.max(0, p.crown[i] / Math.max(1, p.crownMax[i])));
        for (let k = 0; k < n; k++) {
          const j = buf[k];
          if (j === i || !p.alive[j]) continue;
          const d2 = U.dist2(p.x[i], p.y[i], p.x[j], p.y[j]);
          if (d2 > ring * ring) continue;
          const isSame = EV.Species.same(w, 0, j, i);
          if (isSame) same++; else diff++;
          const base = isSame ? 0.75 : 1.0;
          const wgt = base * (1 + C.RING_EDGE * (p.rootAbsorb[j] / 100));
          sumW += wgt;
          /* 邻居的根也按自己的树高分层；浅根小树不会在深层“凭空压制”大树。 */
          let nd = p.rootDepth ? p.rootDepth[j] : 0;
          if (!(nd > 0)) {
            nd = rootDepthFor(p.h[j]);
            if (p.rootDepth) p.rootDepth[j] = nd;
          }
          const nl = rootLayers(nd);
          sumS += wgt * nl.s;
          sumM += wgt * nl.m;
          sumD += wgt * nl.d;
          /* 树冠重叠遮阴：只有更矮的一方拿 50% 阳光，高的那一方不损失。 */
          if (shade > C.CROWN_SHADE && p.h[j] > p.h[i]) {
            const crownJ = p.r[j] * C.PLANT_CROWN *
              Math.sqrt(Math.max(0, p.crown[j] / Math.max(1, p.crownMax[j])));
            const crownSum = crownI + crownJ;
            if (d2 < crownSum * crownSum) shade = C.CROWN_SHADE;
          }
        }
        p.nSame[i] = same; p.nDiff[i] = diff;
        const nEff = 1 + sumW;
        p.nEff[i] = nEff;
        const e = 1 - C.RING_SUPPRESS * (p.rootAbsorb[i] / 100);
        const shareS = 1 / (1 + EV.P.shareCoef * sumS * e);
        const shareM = 1 / (1 + EV.P.shareCoef * sumM * e);
        const shareD = 1 / (1 + EV.P.shareCoef * sumD * e);
        p.shareS[i] = shareS; p.shareM[i] = shareM; p.shareD[i] = shareD;
        /* 面板和结种门槛用“按自身根层比例加权后的综合份额”。 */
        p.share[i] = own.s * shareS + own.m * shareM + own.d * shareD;

        const gw0 = EV.Terrain.groundwaterAt(w.terrain, p.x[i], p.y[i], surf);
        const hum = gw0;
        /* 天气：降雨提高土壤有效水，干旱降低取水。 */
        const climateWater = EV.Climate ? EV.Climate.plantWaterMul(w) : 1;
        /* 温度：纬度 + 冰雪 + 昼夜 + 季候/天气。低温压低光合、抬高维持代谢；
         * 塔形/雪松冠的 coldHardiness 最高，损失最小。高温则放大蒸发。 */
        const temp = EV.World.temperatureAt(w, p.x[i], p.y[i], surf.snow);
        const cold = U.clamp((C.PLANT_COLD_START - temp) / C.PLANT_COLD_RANGE, 0, 1);
        const hard = p.coldHardiness[i] > 0 ? p.coldHardiness[i] : 0;
        const heat = U.clamp((temp - C.TEMP_HEAT_START) / C.TEMP_HEAT_RANGE, 0, 1);
        const coldPhoto = 1 - C.PLANT_COLD_PHOTO * cold * (1 - hard);
        const coldMetab = 1 + C.PLANT_COLD_METAB * cold * (1 - 0.8 * hard);
        const heatEvap = 1 + C.PLANT_HEAT_EVAP * heat;
        p.temp[i] = temp;
        p.coldFactor[i] = coldPhoto;
        p.heatStress[i] = heat;
        p.metabCold[i] = coldMetab;

        /* ---------- 生境适宜度 ----------
         * 同一株植物在不同覆盖度下得到 0~1 的适宜度：
         * 水生型在水里接近 1、旱生型在陆地上接近 1；
         * 高山薄土用“低蒸腾 + 低矮”推断旱生/高山结构，不新增物种专属字段。
         * 适宜度直接调制光合效率与维持代谢，低到阈值以下还会持续衰竭。 */
        const evapGene = U.clamp((p.crownEvapEff[i] / C.CROWN_EVAP_BASE - 0.25) / 1.50 * 100, 0, 100);
        const alpine = U.clamp(0.55 + 0.45 * (C.PLANT_ALPINE_EVAP - evapGene) / Math.max(1, C.PLANT_ALPINE_EVAP) -
          0.30 * (p.h[i] - C.PLANT_ALPINE_HEIGHT) / 1.5, 0, 1);
        const fitWater = 0.08 + 0.92 * aquaticHere;
        const fitSwamp = 0.25 + 0.75 * swampTol;
        const fitSnow = 0.30 + 0.70 * U.clamp(hard, 0, 1);
        const fitMountain = 0.28 + 0.72 * alpine;
        /* 普通陆地：过度水生/沼泽专化的根系在干地效率下降，但不会归零。 */
        const fitLand = 1 - 1.10 * Math.max(0, aquaticHere - 0.20) -
          0.45 * Math.max(0, swampTol - 0.55) + 0.10 * alpine;
        let fit = U.clamp(fitLand, 0.05, 1);
        fit += (fitWater - fit) * waterHere * 0.94;
        fit += (fitSwamp - fit) * swamp * 0.86;
        fit += (fitSnow - fit) * surf.snow * 0.80;
        fit += (fitMountain - fit) * surf.rock * 0.92;
        fit = U.clamp(fit, 0.02, 1);
        p.habFit[i] = fit;
        p.fitReady[i] = 1;
        /* 树根结构：矮树根浅，吸水基数小，但也少蒸发；避免“高树一根通吃”。 */
        const rootBase = 0.55 * Math.pow(p.h[i], 1.20);
        /* 水生适应是连续权衡：水里吸水更强，陆地上根系效率下降。
         * 非水生根系泡在深水里会被“阻断吸水”，而不是当场判死；
         * 吸水率不足会先耗尽体内水，再靠根系损伤逐步死亡。
         * 这样 0.45~0.6 的中间型能在浅水/水缘勉强活，真正的水生突变才能长期没入水中。 */
        const waterRoot = (1 - C.AQUATIC_LAND_ROOT * aquaticHere * (1 - waterHere)) *
          (1 - C.WATER_ROOT_BLOCK * waterHere * (1 - aquaticHere)) +
          C.AQUATIC_WATER_INTAKE * waterHere * aquaticHere;
        /* 三层有效水：浅层随天气波动最大，中层混合，深层主要靠地下水。
         * 浅根小树主要吃浅层；深根大树才能稳定利用中深层。 */
        const gw = gw0;
        const wS = hum * climateWater;
        const wM = 0.70 * hum * climateWater + 0.30 * gw;
        const wD = 0.28 * hum * climateWater + 0.72 * gw;
        const layerIntake = own.s * shareS * wS +
          own.m * shareM * wM + own.d * shareD * wD;
        const intake = C.INTAKE_BASE * (p.rootAbsorb[i] / 100) * rootBase *
          waterRoot * layerIntake;
        /* 沼泽：高湿降低蒸发；但根系缺氧会压低光合，耐涝基因可以抵消并拿到少量加成。 */
        const swampPhoto = 1 - C.SWAMP_ROOT_PENALTY * swamp * (1 - swampTol) +
          C.SWAMP_PLANT_BONUS * swamp * swampTol;
        const swampEvap = 1 - C.SWAMP_EVAP_REDUCE * swamp;
        const waterPhoto = 1 - C.WATER_PLANT_PHOTO * waterHere * (1 - aquaticHere);
        const waterEvap = 1 - C.WATER_PLANT_EVAP * waterHere;
        const trunkEvap = p.trunkEvapBase[i];
        const crownEvap = p.crownEvapEff[i] *
          Math.sqrt(Math.max(0, p.crown[i]) * Math.max(1, p.crownMax[i])) *
          p.crownShapeEvap[i];
        const evap = (trunkEvap + crownEvap) * heatEvap * swampEvap * waterEvap;
        /* 灌冠在弱光/遮阴下会补偿：50% 遮阴对普通冠仍是 50% 光，
         * 对林下灌冠可恢复到约 94%；这样它能在高树夹缝里维持正向光合。 */
        const shadeLight = p.shadeTol[i] > 0
          ? shade + (1 - shade) * p.shadeTol[i]
          : shade;
        const fitPhoto = C.PLANT_FIT_PHOTO_MIN + C.PLANT_FIT_PHOTO_GAIN * fit;
        const theory = p.crown[i] * p.crownSolarEff[i] *
          p.crownShapeSolar[i] * (EV.P.photoCoef * Math.max(0, (EV.P.photoCoef - C.PHOTO_EFF_MIN) / (1 - C.PHOTO_EFF_MIN))) * p.sunBonus[i] * shadeLight * C.CROWN_PHOTO_RATE *
          coldPhoto * swampPhoto * waterPhoto * fitPhoto;

        p.intake[i] = intake;
        p.evap[i] = evap;
        /* 可用水 = 体内储水 + 当天净进水 - 蒸发；储水本来就是给光合用的，
         * 不能只拿 intake-evap 当上限，否则水箱满了也永远不会参与光合。
         * 再按“每份营养需要多少水”折算成营养配额。 */
        const waterBudget = Math.max(0, p.water[i] + intake - evap);
        p.quota[i] = Math.max(0, Math.min(theory, waterBudget / Math.max(1e-6, C.PLANT_WATER_PER_ENERGY)));
      }
    }
  };
})();

