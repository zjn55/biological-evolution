/* 演化 · 表达层（§4.5 / §5.4）
 * 基因值 -> 表达值 -> 机制使用。构造时算一次并冻结；
 * 幼体系数、伤势系数在行为步里再乘（它们每步都会变）。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  const ZERO_ANIMAL = { sizeB: 0, speedB: 0, attackB: 0, visionB: 0, fecB: 0, hpB: 0, metabB: 0 };
  const ZERO_PLANT = { heightB: 0, solarB: 0, absorbB: 0, fecB: 0, capB: 0, metabB: 0 };

  /* 繁衍周期只由“有效繁衍力”决定：
   * 50 -> 基准 10 天；100 -> 5 天；25 -> 20 天；10 -> 50 天；5 以下触顶 100 天。
   * 这里刻意不叠消化成本、寿命、体型，避免同一个基因在几处各算一套。 */
  function reproPeriodFromFec(fec, base) {
    const ref = C.REPRO_FEC_REF || 50;
    const raw = base * ref / Math.max(0.01, fec);
    return U.clamp(raw, C.REPRO_PERIOD_MIN || 1, C.REPRO_PERIOD_MAX || 100);
  }

  function abilityCost(values, weights) {
    const free = EV.P.abilityFree;
    const exp = EV.P.abilityExp;
    let sum = 0;
    for (const k in weights) {
      const v = values[k];
      const over = Math.max(0, v - free);
      if (over > 0) sum += weights[k] * Math.pow(over / (100 - free), exp);
    }
    return sum;
  }

  EV.Expr = {
    abilityCost: abilityCost,
    reproPeriodFromFec: reproPeriodFromFec,

    animalAbilityValues(g) {
      return {
        legs: (g.legs - 20) / 110 * 100,
        eyes: g.eyes,
        nose: g.nose,
        attack: g.attack,
        fecundity: g.fecundity,
        footAquatic: U.clamp(g.footAquatic || 0, 0, 1) * 100,
        rockAdapt: U.clamp(g.rockAdapt || 0, 0, 1) * 100
      };
    },

    plantAbilityValues(g) {
      return {
        height: Math.min(100, (g.height / 3.0) * 100),
        crownSolar: g.crownSolar,
        rootAbsorb: g.rootAbsorb,
        rootStore: g.rootStore,
        crownRecover: g.crownRecover == null ? 50 : g.crownRecover,
        crownEvap: g.crownEvap,
        fecundity: g.fecundity,
        aquatic: U.clamp(g.aquatic || 0, 0, 1) * 100
      };
    },

    /* 消化能力的代谢代价：
     * 只有“最强的那一种”决定基础成本，专精时成本低；
     * 两种能力都强时，再叠一层快速上升的均衡惩罚。
     * 返回相对基础代谢的加成比例。 */
    digestCost(g) {
      const p = U.clamp(g.digestPlant || 0, 0, 1);
      const m = U.clamp(g.digestMeat || 0, 0, 1);
      const top = Math.max(p, m);
      const both = Math.min(p, m);
      if (top <= 0) return 0;
      const base = C.DIGEST_METAB_BASE * Math.pow(top, C.DIGEST_STRENGTH_EXP);
      return base * (1 + C.DIGEST_BOTH_PENALTY * Math.pow(both, 3));
    },

    /* 植物寿命基因影响繁殖率：寿命越短，一次播下的种子越多。
     * 真正的周期由 plant() 里的 reproPeriod 负责；这里只给“每胎数量”。 */
    plantSeedYield(g) {
      const lifeNorm = U.clamp((g.longevity || 0) / C.PLANT_LIFE_REF, 0, 1);
      return U.clamp(g.birthCount * (1 + C.PLANT_SHORTLIFE_SEED_BONUS * (1 - lifeNorm)), 1, 6);
    },

    /* 动物：一次算完全部上限与下游（用有效体型） */
    animal(g, sex) {
      const b = sex === 1 ? g.sbM : (sex === 2 ? g.sbF : null);
      const sb = b || ZERO_ANIMAL;
      const f = (k) => 1 + (b ? b[k] : 0);

      const cost = abilityCost(EV.Expr.animalAbilityValues(g), C.WEIGHTS_ANIMAL);
      const digestCost = EV.Expr.digestCost(g);
      const size = U.clamp(g.size * f('sizeB'), 0.3, 8.0);      // 有效体型
      const speedBase = g.legs * f('speedB');
      const visionBase = (C.VISION_MIN + C.VISION_K * g.eyes) * f('visionB');
      const scentBase = (C.SCENT_MIN + C.SCENT_K * g.nose) * (b ? (1 + b.visionB * 0.5) : 1);
      const attack = (C.ATTACK_MIN + C.ATTACK_K * g.attack) * f('attackB');
      const fec = g.fecundity * f('fecB');
      const fur = U.clamp(g.fur == null ? 0.5 : g.fur, 0, 1);
      const swampAdapt = U.clamp(g.swampAdapt == null ? 0 : g.swampAdapt, 0, 1);
      const footAquatic = U.clamp(g.footAquatic == null ? 0 : g.footAquatic, 0, 1);
      const waterAffinity = U.clamp(g.waterAffinity == null ? 0 : g.waterAffinity, 0, 1);
      const rockAdapt = U.clamp(g.rockAdapt == null ? 0 : g.rockAdapt, 0, 1);
      const snowAffinity = U.clamp(g.snowAffinity == null ? 0 : g.snowAffinity, 0, 1);
      const hpMax = C.HP_PER_SIZE * size * f('hpB');
      const sizeMetab = Math.pow(size, C.SIZE_METAB_POW == null ? 1 : C.SIZE_METAB_POW);
      const metab = EV.P.metabBase * C.ANIMAL_METAB_MULT * sizeMetab * (1 + cost + digestCost) *
        (1 + C.FOOT_METAB_COST * footAquatic + C.ROCK_METAB_COST * rockAdapt) * f('metabB');
      /* 小体型额外限速：size<1 时乘 size^SMALL_SPEED_POW。
       * 小型食草仍靠更高的腿部基因略快于肉食，但不再靠小体型拿到夸张倍速。 */
      const smallScale = size < 1 ? Math.pow(size, C.SMALL_SPEED_POW) : 1;
      const speed = speedBase / Math.pow(size, C.SPEED_SIZE_POW) * smallScale;

      return {
        size: size,
        radius: C.RADIUS_ANIMAL * size,
        hpMax: hpMax,
        satMax: U.clamp(g.satiety == null ? C.SAT_MAX : g.satiety, 40, 300),
        wMax: C.WATER_PER_SIZE * size * C.WATER_SCALE,
        bodyMass: C.BODY_PER_SIZE * size,
        speed: speed,
        speedBase: speedBase,
        vision: visionBase,
        scent: scentBase,
        attack: attack,
        fur: fur,
        swampAdapt: swampAdapt,
        footAquatic: footAquatic,
        waterAffinity: waterAffinity,
        rockAdapt: rockAdapt,
        snowAffinity: snowAffinity,
        coldResist: C.FUR_COLD_REDUCE * fur,
        damageReduction: C.FUR_DAMAGE_REDUCE * fur,
        fecundity: fec,
        abilityCost: cost,
        digestCost: digestCost,
        dailyMetab: metab,
        biteCost: C.BITE_COST_BASE + C.BITE_COST_SIZE * size,
        heightCap: C.FEED_CAP_MULT * size,
        heightPref: Math.min(C.FEED_PREF_MAX == null ? Infinity : C.FEED_PREF_MAX,
          C.FEED_PREF_MULT * size),
        commRange: g.communication > 0 ? C.COMM_MIN + C.COMM_RANGE * U.clamp(g.communication, 0, 1) : 0,
        reproPeriod: reproPeriodFromFec(
          fec,
          C.REPRO_BASE_ANIMAL * (
            EV.Genome.roleOfGene(g) === 1 ? (C.HERB_REPRO_MULT || 1) :
            EV.Genome.roleOfGene(g) === 2 ? (C.CARN_REPRO_MULT || 1) :
            EV.Genome.roleOfGene(g) === 3 ? (C.OMNI_REPRO_MULT || 1) : 1
          )
        ),
      };
    },

    /* 种子自带的储能、躯体量与母体为此支付的能量。全部从母体能量支出，
     * 不在播种时凭空给幼苗塞一份满额储能。
     * 种子储能、体型、发芽水量、代谢、飞散距离和发芽时间都由独立基因座控制。 */
    seedTraits(g, sex) {
      const d = EV.Expr.plant(g, sex == null ? 0 : sex);
      const energy = d.rootCap * (C.SEED_ENERGY_BASE +
        C.SEED_ENERGY_RANGE * U.clamp(g.seedEnergy || 0, 0, 100) / 100);
      const mass = C.SEED_MASS_BASE +
        C.SEED_MASS_RANGE * U.clamp(g.seedMass || 0, 0, 100) / 100;
      return {
        energy: energy,
        mass: mass,
        cost: energy + mass,
        waterNeed: C.SEED_WATER_BASE +
          C.SEED_WATER_RANGE * U.clamp(g.seedWater || 0, 0, 100) / 100,
        metab: C.SEED_METAB_BASE +
          C.SEED_METAB_RANGE * U.clamp(g.seedMetab || 0, 0, 100) / 100,
        dispersal: C.SEED_DISPERSAL_BASE +
          C.SEED_DISPERSAL_RANGE * U.clamp(g.seedDispersal || 0, 0, 100) / 100,
        germDays: C.SEED_GERM_BASE +
          C.SEED_GERM_RANGE * U.clamp(g.seedGermTime || 0, 0, 100) / 100,
        aquatic: d.aquatic || 0
      };
    },

    plantSeedEndowment(g, sex) {
      const t = EV.Expr.seedTraits(g, sex);
      return { energy: t.energy, mass: t.mass, cost: t.cost };
    },

    /* 植物：高度承担全部体型下游；能力成本里的高度折算永远用基因高度 */
    plant(g, sex) {
      const b = sex === 1 ? g.sbM : (sex === 2 ? g.sbF : null);
      const sb = b || ZERO_PLANT;
      const f = (k) => 1 + (b ? b[k] : 0);

      const cost = abilityCost(EV.Expr.plantAbilityValues(g), C.WEIGHTS_PLANT);
      const shape = U.clamp(Math.round(g.crownShape || 0), 0, 3);
      const geneH = U.clamp(g.height * f('heightB'), 0.15, 4.0);      // 有效树干高度
      const h = shape === 3 ? Math.min(geneH, C.CROWN_SHRUB_MAX_H) : geneH;
      const solar = g.crownSolar * f('solarB');
      const rootAbsorb = g.rootAbsorb * f('absorbB');
      const rootStore = U.clamp(g.rootStore || 0, 0, 100);
      const crownRecoverGene = U.clamp(g.crownRecover == null ? 50 : g.crownRecover, 0, 100);
      const crownEvapGene = U.clamp(g.crownEvap == null ? 35 : g.crownEvap, 0, 100);
      const fec = g.fecundity * f('fecB');
      const cap = f('capB');
      const wBase = 0.55 * Math.pow(h, C.PLANT_STRUCT_POW);
      const hpBonus = 1 + C.PLANT_HP_H_BONUS * h;
      const bodyBonus = 1 + C.PLANT_BODY_H_BONUS * h;
      const lifeNorm = U.clamp((g.longevity || 0) / C.PLANT_LIFE_REF, 0, 1);
      const lifePeriod = C.PLANT_LIFE_PERIOD_MIN + C.PLANT_LIFE_PERIOD_K * Math.sqrt(lifeNorm);
      /* 体型越大的树，单次繁殖的准备时间越长；小体型植物用 <1 的 base 再加速。 */
      const sizePeriod = C.PLANT_SIZE_PERIOD_BASE +
        C.PLANT_SIZE_PERIOD_K * Math.pow(
          U.clamp(h / C.PLANT_SIZE_PERIOD_REF, 0, 1.4),
          C.PLANT_SIZE_PERIOD_POW
        );
      const nutritionMax = C.ROOT_CAP_BASE *
        (C.ROOT_CAP_GENE_MIN + C.ROOT_CAP_GENE_RANGE * rootStore / 100);
      const rootCap = nutritionMax;
      /* 树冠是独立的光合结构，不再和树根抢“营养上限”。
       * 基础 220 × wBase × capB，再由 spawnPlant 按 PLANT_CROWN_CAP_MULT 扩容。 */
      const crownMax = Math.max(1, C.CROWN_STRUCT_BASE * wBase * cap);
      const hardiness = shape === 2 ? C.PLANT_COLD_HARDY_TIER
        : (shape === 3 ? C.PLANT_COLD_HARDY_SHRUB
          : (shape === 1 ? C.PLANT_COLD_HARDY_TRI : C.PLANT_COLD_HARDY_ROUND));
      const shapeSolar = shape === 2 ? C.CROWN_SHAPE_TIER_SOLAR
        : (shape === 3 ? C.CROWN_SHAPE_SHRUB_SOLAR
          : (shape === 1 ? C.CROWN_SHAPE_SOLAR_TRI : 1.0));
      const shapeEvap = shape === 2 ? C.CROWN_SHAPE_TIER_EVAP
        : (shape === 3 ? C.CROWN_SHAPE_SHRUB_EVAP
          : (shape === 1 ? C.CROWN_SHAPE_EVAP_TRI : 1.0));
      const shadeTol = shape === 3 ? C.CROWN_SHADE_TOL : 0;
      const lowLightTol = shape === 3 ? C.CROWN_LOWLIGHT_SHRUB : 0;
      const thornGene = U.clamp(g.thorn || 0, 0, 100);
      const tall = U.clamp((h - C.THORN_TALL_START) / C.THORN_TALL_RANGE, 0, 1);
      const thornEff = U.clamp((thornGene / 100) * (1 - C.THORN_TALL_SUPPRESS * tall), 0, 1);
      const thornSharp = U.clamp((thornEff - C.THORN_HARMFUL) / (1 - C.THORN_HARMFUL), 0, 1);
      const swampTol = U.clamp(g.swampTol == null ? 0 : g.swampTol, 0, 1);
      const aquatic = U.clamp(g.aquatic == null ? 0 : g.aquatic, 0, 1);

      return {
        h: h,
        radius: C.RADIUS_PLANT * h,
        hpMax: C.HP_PER_SIZE * wBase * cap * hpBonus,
        nutritionMax: nutritionMax,
        eMax: nutritionMax,
        rootCap: rootCap,
        crownMax: crownMax,
        wMax: 0.55 * 0.55 * h * (0.45 + 0.55 * rootAbsorb / 100) * C.WATER_SCALE,
        bodyMass: C.BODY_PER_SIZE * wBase * bodyBonus,
        solar: solar,
        rootAbsorb: rootAbsorb,
        rootStore: rootStore,
        crownRecover: crownRecoverGene,
        crownEvap: crownEvapGene,
        regrowDelay: Math.pow(10, (50 - crownRecoverGene) / 50),
        regrowRate: C.ROOT_REGROW_RATE * (0.6 + 0.8 * crownRecoverGene / 100),
        crownShape: shape,
        leafShape: shape,
        coldHardiness: hardiness,
        fecundity: fec,
        sunBonus: 1 + C.SUN_MAX * Math.pow(h / 3.0, C.SUN_POW),
        crownSolarEff: 0.25 + 0.75 * U.clamp(solar / 100, 0, 1),
        crownEvapEff: C.CROWN_EVAP_BASE * (0.25 + 1.50 * crownEvapGene / 100),
        crownShapeSolar: shapeSolar,
        crownShapeEvap: shapeEvap,
        shadeTol: shadeTol,
        lowLightTol: lowLightTol,
        thornGene: thornGene,
        thornEff: thornEff,
        thornSharp: thornSharp,
        swampTol: swampTol,
        aquatic: aquatic,
        trunkEvapBase: C.EVAP_BASE * 0.22 * Math.pow(h, 1.35),
        abilityCost: cost,
        dailyMetab: EV.P.metabBase * 0.5 * wBase * (1 + cost) * f('metabB') *
          C.PLANT_METAB_MULT * (rootCap / C.ROOT_CAP_BASE) * (1 + C.AQUATIC_METAB_COST * aquatic),
        reproPeriod: reproPeriodFromFec(fec, C.REPRO_BASE_PLANT),
        seedYield: EV.Expr.plantSeedYield(g)
      };
    },

    /* 有效视野（含伤势、幼体、捕食者加成与昼夜无关） */
    effectiveVision(a, hpRatio, juvenile) {
      let v = a.vision * (juvenile ? EV.P.juvenileAbility : 1) * (1 - 0.75 * (1 - hpRatio));
      return v;
    },

    /* 体型 / 高度：只要"有效值"用于下游，能力成本与判种永远用基因原值 */
    juvenile: function (age, larvalDays) { return age < larvalDays; }
  };
})();
