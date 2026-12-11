/* 演化 · 世界
 * 持有两套池（植物 / 动物）+ 尸体池、地形、物种表、空间哈希、时间轴；
 * 负责调度四档节拍（行为步 0.1s / 决策 1s / 慢档 0.5s / 极慢档 1 天）。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  const SUN_SCALE = 0.94;

  /* 尸体死因：只记录“为什么死”，不记录是谁杀的。
   * 0 未知 / 1 饥饿 / 2 寒冷 / 3 失水 / 4 衰老 / 5 外伤 / 6 人为移除 / 7 溺水 / 8 生境不适 */
  const DEATH_CAUSE = { UNKNOWN: 0, STARVE: 1, COLD: 2, THIRST: 3, AGE: 4, INJURY: 5, MANUAL: 6, DROWN: 7, HABITAT: 8 };
  const DEATH_CAUSE_NAME = ['未知', '饿死', '冷死', '失水死', '老死', '外伤死', '人为移除', '溺水', '生境不适'];

  function causeCode(reason) {
    switch (reason) {
      case 'starve': return DEATH_CAUSE.STARVE;
      case 'cold': return DEATH_CAUSE.COLD;
      case 'thirst': return DEATH_CAUSE.THIRST;
      case 'age': return DEATH_CAUSE.AGE;
      case 'killed':
      case 'counter':
      case 'thorns':
      case 'hp': return DEATH_CAUSE.INJURY;
      case 'manual': return DEATH_CAUSE.MANUAL;
      case 'drown': return DEATH_CAUSE.DROWN;
      case 'habitat': return DEATH_CAUSE.HABITAT;
      default: return DEATH_CAUSE.UNKNOWN;
    }
  }

  function deathCauseName(code, role) {
    if (code === DEATH_CAUSE.STARVE && role === 0) return '营养耗尽';
    return DEATH_CAUSE_NAME[code] || DEATH_CAUSE_NAME[0];
  }

  function clearSlot(pool, i) {
    for (const k in pool) {
      if (k === 'alive' || k === 'frozen') continue;   // 存活位由 alloc 置 1，不能被清零
      const f = pool[k];
      if (f && f.length === pool.cap) f[i] = 0;
    }
  }

  EV.World = {
    DEATH_CAUSE: DEATH_CAUSE,
    causeCode: causeCode,
    deathCauseName: deathCauseName,
    create(opts) {
      const w = {
        width: 0, height: 0,
        time: 0, stepIndex: 0, day: 1,
        rng: null, terrain: null,
        plants: null, animals: null, corpses: null, seeds: null,
        gstore: null,
        speciesMap: new Map(), speciesList: [], nextSpeciesId: 1,
        grids: null,
        counts: { plants: 0, animals: 0, corpses: 0, seeds: 0, herb: 0, carn: 0, omni: 0 },
        stats: { births: 0, deaths: 0, overflow: 0 },
        energy: { photo: 0, metab: 0, decay: 0 },
        climate: null,
        events: [], eventSeq: 0,
        history: [],
        init: { plants: C.INIT.plants, herb: C.INIT.herb, carn: C.INIT.carn, omni: C.INIT.omni },
        preset: 'mid'
      };
      EV.World.reset(w, opts || {});
      return w;
    },

    reset(w, opts) {
      const preset = opts.preset || w.preset || 'mid';
      const sized = C.WORLD_PRESETS[preset] || [opts.width || w.width || 3000, opts.height || w.height || 2000];
      w.preset = preset;
      w.width = Math.round(U.clamp(opts.width || sized[0], C.WORLD_MIN_W, C.WORLD_MAX_W));
      w.height = Math.round(U.clamp(opts.height || sized[1], C.WORLD_MIN_H, C.WORLD_MAX_H));
      w.time = 0; w.stepIndex = 0; w.day = 1;
      w.rng = EV.RNG.create(opts.seed != null ? opts.seed : 20261120);
      w.terrain = EV.Terrain.create(w.width, w.height, w.rng);
      w.plants = EV.Pools.plants(C.CAP_PLANTS);
      /* 体内待飞种子是普通数组队列，不放进 TypedArray 池；每株一条。 */
      w.plants.seedBuf = new Array(w.plants.cap);
      w.plants.seedAccum = new Float32Array(w.plants.cap);
      for (let i = 0; i < w.plants.cap; i++) w.plants.seedBuf[i] = [];
      w.animals = EV.Pools.animals(C.CAP_ANIMALS);
      w.corpses = EV.Pools.corpses(C.CAP_CORPSES);
      w.seeds = EV.Pools.seeds(C.CAP_SEEDS);
      w.gstore = EV.Genome.makeStore();
      w.signals = [];
      w.speciesMap = new Map();
      w.speciesList = [];
      w.nextSpeciesId = 1;
      w.counts = { plants: 0, animals: 0, corpses: 0, seeds: 0, herb: 0, carn: 0, omni: 0 };
      w.stats = { births: 0, deaths: 0, overflow: 0 };
      w.events = [];
      w.eventSeq = 0;
      w.climate = null;
      EV.Climate.init(w);
      EV.EnergyStats.reset(w);
      w.history = [];
      w.init = {
        plants: opts.plants != null ? opts.plants : C.INIT.plants,
        herb: opts.herb != null ? opts.herb : C.INIT.herb,
        carn: opts.carn != null ? opts.carn : C.INIT.carn,
        omni: opts.omni != null ? opts.omni : C.INIT.omni
      };
      w.grids = {
        plants: EV.Grid.make(C.SPATIAL_CELL, w.width, w.height, C.CAP_PLANTS),
        animals: EV.Grid.make(C.SPATIAL_CELL, w.width, w.height, C.CAP_ANIMALS),
        corpses: EV.Grid.make(C.SPATIAL_CELL, w.width, w.height, C.CAP_CORPSES),
        seeds: EV.Grid.make(C.SPATIAL_CELL, w.width, w.height, C.CAP_SEEDS)
      };
      EV.World.seedInitial(w);
      EV.World.rebuildAll(w);
      EV.World.recount(w);
      EV.World.sampleDay(w);
    },

    /* ---------- 时间 ---------- */
    daylight(w) {
      const phase = (w.time % C.DAY) / C.DAY;       // 0 = 06:00
      let hour = 6 + phase * 24;
      if (hour >= 24) hour -= 24;
      if (hour <= 6 || hour >= 18) return 0;
      const raw = Math.sin(Math.PI * (hour - 6) / 12) * SUN_SCALE;
      return raw * (EV.Climate ? EV.Climate.lightMul(w) : 1);
    },

    evapCoef(w) {
      const base = C.EVAP_NIGHT + (1 - C.EVAP_NIGHT) * (EV.World.daylight(w) / SUN_SCALE);
      return base * (EV.Climate ? EV.Climate.evapMul(w) : 1);
    },

    /* 当前某点的温度（°C）。world 层统一给动物/植物/UI 使用，避免各自算法漂移。 */
    temperatureAt(w, x, y, snowCov) {
      const base = EV.Terrain.temperatureAt(w.terrain, x, y, EV.World.daylight(w) / SUN_SCALE, snowCov);
      return base + (EV.Climate ? EV.Climate.tempOffset(w) : 0);
    },

    /* 冷应激：0=舒适，1=满冷。皮毛越厚，实际冷应激越低。 */
    coldStress(w, x, y, fur) {
      const t = EV.World.temperatureAt(w, x, y);
      const cold = Math.max(0, C.TEMP_COLD_START - t) / C.TEMP_COLD_RANGE;
      return U.clamp(cold, 0, 1) * (1 - C.FUR_COLD_REDUCE * U.clamp01(fur || 0));
    },

    /* 热应激：0=舒适，1=满热。温度本身的热应激不因皮毛降低；
     * 皮毛对失水的额外惩罚由 animal.js 单独乘上。 */
    heatStress(w, x, y) {
      const t = EV.World.temperatureAt(w, x, y);
      return U.clamp((t - C.TEMP_HEAT_START) / C.TEMP_HEAT_RANGE, 0, 1);
    },

    clockText(w) {
      const phase = (w.time % C.DAY) / C.DAY;
      let hour = 6 + phase * 24;
      if (hour >= 24) hour -= 24;
      const hh = Math.floor(hour);
      const mm = Math.floor((hour - hh) * 60);
      return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    },

    /* ---------- 生成 ---------- */
    clearSlot: clearSlot,

    /* 有性新种的最小创始群。
     * 单个突变个体一旦被判成新种，有性繁殖会因找不到配偶而直接灭绝。
     * 这里围绕它补足到 FOUNDER_POP_TARGET 个同批幼体，雌雄交替，
     * 保证无论原始个体是雄是雌，最终都至少有两隻能配对。
     * 只对 reproMode=0（有性）且尚未补足过的物种生效；无性种不需要。
     * 创始成员按幼体投放，不凭空给成体质量；植物则以种子幼苗投放。 */
    founderCohort(w, sp, g, x, y, kind, baseSex) {
      if (!sp || sp.founderPair || !g || g.reproMode !== 0) return 0;
      const target = Math.max(2, Math.round(C.FOUNDER_POP_TARGET || 6));
      if (sp.count >= target) { sp.founderPair = true; return 0; }
      sp.founderPair = true;
      const extra = target - sp.count;
      const radius = Math.max(8, C.FOUNDER_SPAWN_RADIUS || 26);
      const first = baseSex === 1 ? 2 : 1;
      let made = 0;
      for (let k = 0; k < extra; k++) {
        if (w.counts.plants + w.counts.animals >= EV.P.indCap - 1) break;
        const sex = (k % 2 === 0) ? first : (first === 1 ? 2 : 1);
        const nx = U.clamp(x + w.rng.range(-radius, radius), 10, w.width - 10);
        const ny = U.clamp(y + w.rng.range(-radius, radius), 10, w.height - 10);
        const sid = kind === 1
          ? EV.World.spawnAnimal(w, nx, ny, EV.Genome.clone(g), false, null, sex, null, null, sp.id)
          : EV.World.spawnPlant(w, nx, ny, EV.Genome.clone(g), false, null, sex, null, sp.id);
        if (sid >= 0) made++;
      }
      return made;
    },

    spawnPlant(w, x, y, g, adult, name, sexOverride, seedInit, speciesOverride) {
      /* 世界外不出生；调用方传错坐标时直接拒绝 */
      if (!(x >= 0 && x <= w.width && y >= 0 && y <= w.height)) return -1;
      if (w.counts.plants + w.counts.animals >= EV.P.indCap) return -1;
      /* 纯石面不扎根；水面允许落种并先发芽，幼苗能否活由根系吸水率和
       * 水生适应决定，不再在落水时直接判死。 */
      if (!EV.Terrain.plantHabitat(w.terrain, x, y, g.aquatic || 0)) return -1;
      const i = EV.Pools.alloc(w.plants);
      if (i < 0) return -1;
      const p = w.plants;
      clearSlot(p, i);
      p.frozen[i] = 0;
      p.seedBuf[i] = [];
      p.seedAccum[i] = 0;
      const sex = (g.reproMode === 1) ? 0 : (sexOverride != null ? sexOverride : (w.rng.next() < 0.5 ? 1 : 2));
      const d = EV.Expr.plant(g, sex);
      const seed = !adult ? (seedInit || EV.Expr.plantSeedEndowment(g, sex)) : null;
      p.x[i] = x; p.y[i] = y;
      p.r[i] = adult ? d.radius : Math.max(2.5, d.radius * Math.cbrt(seed.mass / Math.max(1, d.bodyMass)));
      p.hpMax[i] = d.hpMax; p.hp[i] = d.hpMax;
      p.wMax[i] = d.wMax; p.water[i] = adult ? d.wMax * 0.5 : Math.min(d.wMax, (seedInit && seedInit.water) || d.wMax * 0.10);
      const rootEnergy = adult ? d.rootCap * 0.85 : Math.min(d.rootCap, seed.energy);
      /* 树冠容量可长到基因原本 crownMax 的 2 倍；树冠是结构，不占营养上限。
       * 树根才是唯一能量库，成年树把 85% 根容量作为初始储能。 */
      const crownBase = d.crownMax;
      const crownMax = crownBase * C.PLANT_CROWN_CAP_MULT;
      p.nutritionMax[i] = d.rootCap;
      p.eMax[i] = d.rootCap;                // 兼容旧统计口径
      p.nutrition[i] = rootEnergy;
      p.rootCap[i] = d.rootCap;
      p.crownBase[i] = crownBase;
      p.crownMax[i] = crownMax;
      p.rootStore[i] = rootEnergy;
      p.crown[i] = adult ? crownMax * 0.55 : Math.min(crownMax, Math.max(1, seed.mass));
      p.nutrition[i] = p.rootStore[i];
      p.regrowCd[i] = 0;
      p.age[i] = adult ? g.larvalDays + 6 : 0;
      p.sex[i] = sex; p.repro[i] = g.reproMode;
      p.genome[i] = EV.Genome.alloc(w.gstore, g);
      p.h[i] = d.h;
      p.rootDepth[i] = EV.SimPlant.rootDepthFor(d.h);
      p.shareS[i] = 1; p.shareM[i] = 1; p.shareD[i] = 1;
      p.rootAbsorb[i] = d.rootAbsorb;
      p.rootStoreGene[i] = d.rootStore;
      p.crownRecoverGene[i] = d.crownRecover;
      p.crownSolar[i] = d.solar;
      p.crownEvap[i] = d.crownEvap;
      p.crownShape[i] = d.crownShape; p.leafShape[i] = d.crownShape;
      p.thornGene[i] = d.thornGene;
      p.thornEff[i] = d.thornEff;
      p.thornSharp[i] = d.thornSharp;
      p.swampTol[i] = d.swampTol;
      p.aquatic[i] = d.aquatic;
      /* 地表覆盖只扫一次：水/雪/沼/岩都缓存到个体上，慢档不必每株重扫全部地形。
       * 地形编辑后由 refreshHabitats 统一重算。 */
      const surf0 = EV.Terrain.surfaceCovers(w.terrain, x, y);
      p.waterCover[i] = surf0.water;
      p.snowCov[i] = surf0.snow;
      p.swampCov[i] = surf0.swamp;
      p.rockCov[i] = surf0.rock;
      p.surfCached[i] = 1;
      p.hab[i] = EV.Terrain.habitatCodeFromSurf(surf0);
      p.shadeTol[i] = d.shadeTol;
      p.lowLightTol[i] = d.lowLightTol;
      p.crownSolarEff[i] = d.crownSolarEff;
      p.crownEvapEff[i] = d.crownEvapEff;
      p.crownShapeSolar[i] = d.crownShapeSolar;
      p.crownShapeEvap[i] = d.crownShapeEvap;
      p.coldHardiness[i] = d.coldHardiness;
      p.temp[i] = EV.World.temperatureAt(w, x, y);
      p.coldFactor[i] = 1;
      p.heatStress[i] = 0;
      p.metabCold[i] = 1;
      p.trunkEvapBase[i] = d.trunkEvapBase;
      p.regrowDelay[i] = d.regrowDelay;
      p.regrowRate[i] = d.regrowRate;
      /* 幼苗按成体代谢的一小部分计；否则一粒种子刚发芽就按成年树烧储能，
       * 在低光环境下必然当天饿死。成年后恢复正常代谢。 */
      p.metab[i] = adult ? d.dailyMetab : d.dailyMetab * 0.10; p.bodyMass[i] = adult ? d.bodyMass : seed.mass; p.massMax[i] = d.bodyMass;
      p.juvDays[i] = g.larvalDays;
      p.longevity[i] = g.longevity || 0;
      p.reproPeriod[i] = d.reproPeriod;
      p.fertCd[i] = w.rng.range(0.2, d.reproPeriod);
      p.sunBonus[i] = d.sunBonus;
      p.share[i] = 1; p.nEff[i] = 1;
      let newSpecies = null;
      if (speciesOverride != null && speciesOverride > 0) {
        p.speciesId[i] = speciesOverride;
        const osp = w.speciesMap.get(speciesOverride);
        if (osp) EV.Species.addMember(w, osp, g, EV.Genome.vectorOf(g));
      } else {
        const speciesBefore = w.speciesList.length;
        p.speciesId[i] = EV.Species.assign(w, g, name);
        if (w.speciesList.length > speciesBefore) newSpecies = w.speciesMap.get(p.speciesId[i]);
      }
      const sp = w.speciesMap.get(p.speciesId[i]);
      if (!adult && sp) sp.births++;
      w.counts.plants++;
      if (!adult) w.stats.births++;
      if (newSpecies) EV.World.founderCohort(w, newSpecies, g, x, y, 0, sex);
      return i;
    },

    /* 种子：植物产出的独立个体。飞散、落地、吸水、代谢都由 SimSeed 推进；
     * 种子不参加植物的竞争圈，也不占用植物个体上限。 */
    spawnSeed(w, x, y, g, sex, speciesId, vx, vy, flyT, energy, water) {
      if (w.counts.seeds >= C.CAP_SEEDS) return -1;
      if (!(x >= 0 && x <= w.width && y >= 0 && y <= w.height)) return -1;
      const i = EV.Pools.alloc(w.seeds);
      if (i < 0) return -1;
      const s = w.seeds;
      clearSlot(s, i);
      const t = EV.Expr.seedTraits(g, sex);
      s.x[i] = x; s.y[i] = y;
      s.r[i] = Math.max(1.1, C.SEED_RADIUS * Math.cbrt(Math.max(1, t.mass) / 6));
      s.vx[i] = vx || 0; s.vy[i] = vy || 0;
      s.flyT[i] = Math.max(0, flyT || 0);
      s.hab[i] = EV.Terrain.habitatCodeAt(w.terrain, x, y);
      s.landed[i] = s.flyT[i] > 0 ? 0 : 1;
      s.energy[i] = energy != null ? Math.max(0, Math.min(t.energy, energy)) : t.energy;
      s.energyMax[i] = t.energy;
      s.waterMax[i] = Math.max(1, t.waterNeed * 1.25);
      s.water[i] = water != null ? Math.max(0, Math.min(s.waterMax[i], water)) : 0;
      s.waterNeed[i] = t.waterNeed;
      s.age[i] = 0;
      s.germDays[i] = t.germDays;
      s.metab[i] = t.metab;
      s.aquatic[i] = t.aquatic || 0;
      s.dispersal[i] = t.dispersal;
      s.speciesId[i] = speciesId;
      s.sex[i] = sex;
      s.genome[i] = EV.Genome.alloc(w.gstore, g);
      w.counts.seeds++;
      return i;
    },

    killSeed(w, i, reason) {
      const s = w.seeds;
      if (!s.alive[i]) return;
      if (reason === 'starve' || reason === 'decay' || reason === 'drown' || reason === 'barren') EV.EnergyStats.addDecay(w, s.energy[i]);
      EV.Genome.release(w.gstore, s.genome[i]);
      EV.Pools.release(s, i);
      w.counts.seeds--;
    },

    /* 种子吸够水且等够天数后发芽：把剩余种子能量、水分和躯体量交给幼苗。 */
    germinateSeed(w, i) {
      const s = w.seeds;
      if (!s.alive[i] || !s.landed[i]) return false;
      const g = EV.Genome.get(w.gstore, s.genome[i]);
      if (!g) return false;
      const t = EV.Expr.seedTraits(g, s.sex[i]);
      if (!EV.Terrain.plantHabitat(w.terrain, s.x[i], s.y[i], t.aquatic || 0)) {
        EV.World.killSeed(w, i, 'barren');
        return false;
      }
      const ci = EV.World.spawnPlant(w, s.x[i], s.y[i], g, false, null, s.sex[i], {
        energy: s.energy[i],
        mass: t.mass,
        water: s.water[i]
      });
      if (ci < 0) return false;
      const p = w.plants;
      p.rootStore[ci] = Math.min(p.rootCap[ci], s.energy[i]);
      p.nutrition[ci] = p.rootStore[ci];
      p.water[ci] = Math.min(p.wMax[ci], s.water[i]);
      EV.Genome.release(w.gstore, s.genome[i]);
      EV.Pools.release(s, i);
      w.counts.seeds--;
      return true;
    },

    spawnAnimal(w, x, y, g, adult, name, sexOverride, parentA, parentB, speciesOverride) {
      if (w.counts.plants + w.counts.animals >= EV.P.indCap) return -1;
      const i = EV.Pools.alloc(w.animals);
      if (i < 0) return -1;
      const a = w.animals;
      clearSlot(a, i);
      a.frozen[i] = 0;
      a.parentA[i] = parentA != null ? parentA : -1;
      a.parentB[i] = parentB != null ? parentB : -1;
      a.spouse[i] = -1;
      a.pregFather[i] = -1;
      a.moveFrac[i] = 0;
      a.speedNow[i] = 0;
      let sex = (g.reproMode === 1) ? 0 : (sexOverride != null ? sexOverride : (w.rng.next() < 0.5 ? 1 : 2));
      /* 肉食雌性在孕期捕猎更吃亏，长期会出现“雄多雌少”的性别比塌缩，
       * 最后不是被猎物饿死而是找不到雌性。出生时给肉食一个偏雌的小偏置，
       * 这是角色层面的繁殖策略，不按物种写死；无性个体和人工指定性别不受影响。 */
      if (sex !== 0 && sexOverride == null && g.reproMode !== 1 &&
        EV.Genome.roleOfGene(g) === 2) {
        sex = w.rng.next() < (C.CARN_FEMALE_BIRTH != null ? C.CARN_FEMALE_BIRTH : 0.60) ? 2 : 1;
      }
      const d = EV.Expr.animal(g, sex);
      const adultMass = d.bodyMass;
      const birthMass = U.clamp(adultMass * (g.birthEnergy || 0.45), adultMass * 0.10, adultMass * 0.90);
      const growDays = Math.max(0.2, Math.ceil((adultMass - birthMass) / Math.max(0.1, d.dailyMetab)));
      a.x[i] = x; a.y[i] = y;
      a.dir[i] = w.rng.range(0, U.TAU);
      /* 初始游荡方向也随机，不要所有个体都从 0 弧度（正东）一起挪；
       * 否则开局会像一整团被同一根线牵着走。 */
      a.sweepDir[i] = w.rng.range(0, U.TAU);
      a.sweepEnd[i] = 0;
      a.rAdult[i] = d.radius;
      a.massAdult[i] = adultMass;
      a.massGrow[i] = (adultMass - birthMass) / growDays;
      a.bodyMass[i] = adult ? adultMass : birthMass;
      a.r[i] = adult ? d.radius : d.radius * Math.cbrt(birthMass / adultMass);
      a.hpMax[i] = d.hpMax; a.hp[i] = d.hpMax;
      a.satMax[i] = d.satMax; a.sat[i] = adult ? d.satMax * w.rng.range(0.62, 0.82) : C.JUVENILE_SAT;
      a.wMax[i] = d.wMax; a.water[i] = d.wMax * 0.85;
      /* 初始成年个体不要全部同一天出生、同一天老死：
       * 在寿命 18%~62% 的壮年区间内随机分布，既接近能力峰值，
       * 又让衰老和死亡在时间上错开，避免整批捕食者同时退场。 */
      const adultFloor = Math.max(growDays + 2, (g.longevity || 100) * 0.18);
      const adultCeil = Math.max(adultFloor + 1, (g.longevity || 100) * 0.62);
      a.age[i] = adult ? w.rng.range(adultFloor, adultCeil) : 0;
      a.sex[i] = sex; a.repro[i] = g.reproMode;
      a.genome[i] = EV.Genome.alloc(w.gstore, g);
      a.size[i] = d.size;
      a.speedBase[i] = d.speed;
      a.vision[i] = d.vision;
      a.scent[i] = d.scent;
      a.attack[i] = d.attack;
      a.fur[i] = d.fur;
      a.damageReduction[i] = d.damageReduction;
      a.swampAdapt[i] = d.swampAdapt;
      a.footAquatic[i] = d.footAquatic;
      a.waterAffinity[i] = d.waterAffinity;
      a.rockAdapt[i] = d.rockAdapt;
      a.snowAffinity[i] = d.snowAffinity;
      a.temp[i] = EV.World.temperatureAt(w, x, y);
      a.coldStress[i] = 0;
      a.heatStress[i] = 0;
      a.fecundity[i] = d.fecundity;
      a.metab[i] = d.dailyMetab;
      a.biteCost[i] = d.biteCost;
      a.digestPlant[i] = g.digestPlant;
      a.digestMeat[i] = g.digestMeat;
      a.hCap[i] = d.heightCap;
      a.hPref[i] = d.heightPref;
      a.commRange[i] = d.commRange;
      a.commCd[i] = 0;
      a.mateCd[i] = 0;
      a.juvDays[i] = growDays;
      a.reproPeriod[i] = d.reproPeriod;
      a.intent[i] = EV.Behavior.I.WANDER;
      a.prevIntent[i] = a.intent[i];
      a.actMode[i] = 0;
      a.tIdx[i] = -1; a.tType[i] = 0;
      a.pregGenome[i] = -1;          // 未孕育：必须是 -1，否则会误当作 0 号基因组释放
      a.hurtBy[i] = -1;
      a.threatIdx[i] = -1;
      a.chaseIdx[i] = -1;
      a.counterCd[i] = 0;
      a.majorOn[i] = 0;
      a.majorIntent[i] = EV.Behavior.I.WANDER;
      a.majorTType[i] = 0;
      a.majorTIdx[i] = -1;
      a.majorX[i] = 0; a.majorY[i] = 0;
      a.majorUntil[i] = 0;
      a.majorScore[i] = 0;
      a.danger[i] = 0;
      a.comfort[i] = 0.55;           // 出生/读档先给中性舒适度，首次决策后用地形压力重算
      a.threatDist[i] = 0;
      a.avoidPlant[i] = 0;
      a.avoidUntil[i] = 0;
      a.decisionT[i] = -10;
      a.reproCd[i] = w.rng.range(0, d.reproPeriod);
      let newSpecies = null;
      if (speciesOverride != null && speciesOverride > 0) {
        a.speciesId[i] = speciesOverride;
        const osp = w.speciesMap.get(speciesOverride);
        if (osp) EV.Species.addMember(w, osp, g, EV.Genome.vectorOf(g));
      } else {
        const speciesBefore = w.speciesList.length;
        a.speciesId[i] = EV.Species.assign(w, g, name);
        if (w.speciesList.length > speciesBefore) newSpecies = w.speciesMap.get(a.speciesId[i]);
      }
      const sp = w.speciesMap.get(a.speciesId[i]);
      /* 新种第一次出现时，把亲本物种记在物种上，供“谱系”查看。 */
      if (sp && sp.parentSpecies < 0 && parentA != null && a.alive[parentA]) {
        const psp = w.speciesMap.get(a.speciesId[parentA]);
        if (psp && psp.id !== sp.id) sp.parentSpecies = psp.id;
      }
      if (!adult && sp) sp.births++;
      w.counts.animals++;
      if (!adult) w.stats.births++;
      if (newSpecies) EV.World.founderCohort(w, newSpecies, g, x, y, 1, sex);
      return i;
    },

    /* 尸体可食用能量：查看面板预估与真正掉落共用同一套公式，避免两处口径漂移。 */
    corpseNutrition(role, bodyMass, ratio, extraEnergy) {
      const base = Math.max(0.5, bodyMass * (C.CORPSE_MIN_RATIO + (1 - C.CORPSE_MIN_RATIO) * U.clamp01(ratio)));
      if (role === 0) return base * C.PLANT_ENERGY_MULT + Math.max(0, extraEnergy || 0);
      if (role === 1) return base * C.ANIMAL_ENERGY_MULT * (C.HERB_PREY_ENERGY_MULT || 1);
      return base * C.ANIMAL_ENERGY_MULT;
    },

    addCorpse(w, x, y, r, speciesId, role, bodyMass, ratio, img, extraEnergy, cause) {
      const i = EV.Pools.alloc(w.corpses);
      if (i < 0) return -1;
      const c = w.corpses;
      clearSlot(c, i);
      const nutrition = EV.World.corpseNutrition(role, bodyMass, ratio, extraEnergy);
      c.x[i] = x; c.y[i] = y; c.r[i] = Math.max(3, r * 0.8);
      c.hab[i] = EV.Terrain.habitatCodeAt(w.terrain, x, y);
      c.nutrition[i] = nutrition; c.init[i] = nutrition;
      c.bornDay[i] = w.day;
      c.speciesId[i] = speciesId;
      c.role[i] = role;
      c.cause[i] = U.clamp(cause || DEATH_CAUSE.UNKNOWN, 0, DEATH_CAUSE.HABITAT);
      const sp = w.speciesMap.get(speciesId);
      if (img) {
        c.i0[i] = img[0]; c.i1[i] = img[1]; c.i2[i] = img[2];
        c.i3[i] = img[3]; c.i4[i] = img[4];
      } else if (sp) {
        c.i0[i] = sp.image[0]; c.i1[i] = sp.image[1]; c.i2[i] = sp.image[2];
        c.i3[i] = sp.image[3]; c.i4[i] = sp.image[4];
      }
      w.counts.corpses++;
      return i;
    },

    /* ---------- 死亡 ---------- */
    killPlant(w, i, reason, noCorpse) {
      const p = w.plants;
      if (!p.alive[i]) return;
      const g = EV.Genome.get(w.gstore, p.genome[i]);
      const sp = w.speciesMap.get(p.speciesId[i]);
      const ratio = p.nutritionMax[i] > 0 ? p.nutrition[i] / p.nutritionMax[i] : 0;
      if (!noCorpse) {
        EV.World.addCorpse(w, p.x[i], p.y[i], p.r[i], p.speciesId[i], 0, p.bodyMass[i], ratio,
          null, p.nutrition[i], causeCode(reason));
      }
      if (sp && g) {
        sp.deaths++;
        EV.Species.removeMember(sp, g, EV.Genome.vectorOf(g));
      }
      /* 母株体内尚未飞出的种子随母株死亡一起消失，回收它们的基因组槽。
       * 这些种子储能已经从母株树根扣除，但没有进入世界实体，记入衰减账以免能量凭空消失。 */
      if (p.seedBuf && p.seedBuf[i]) {
        let lostEnergy = 0;
        for (const s of p.seedBuf[i]) {
          if (s && s.genome != null) EV.Genome.release(w.gstore, s.genome);
          if (s) lostEnergy += Math.max(0, s.energy || 0);
        }
        if (lostEnergy > 0) EV.EnergyStats.addDecay(w, lostEnergy);
        p.seedBuf[i] = [];
      }
      EV.Genome.release(w.gstore, p.genome[i]);
      EV.Pools.release(p, i);
      w.counts.plants--;
      w.stats.deaths++;
    },

    killAnimal(w, i, reason, noCorpse) {
      const a = w.animals;
      if (!a.alive[i]) return;
      const g = EV.Genome.get(w.gstore, a.genome[i]);
      const sp = w.speciesMap.get(a.speciesId[i]);
      const ratio = a.satMax[i] > 0 ? a.sat[i] / a.satMax[i] : 0;
      if (w.debugDeaths) {
        const role = EV.Species.roleAt(w, 1, i);
        const code = causeCode(reason);
        const key = 'r' + role + 's' + a.sex[i] + 'c' + code;
        if (!w.stats.deathRoleSex) w.stats.deathRoleSex = {};
        w.stats.deathRoleSex[key] = (w.stats.deathRoleSex[key] || 0) + 1;
      }
      if (!noCorpse) {
        EV.World.addCorpse(w, a.x[i], a.y[i], a.r[i], a.speciesId[i],
          EV.Species.roleAt(w, 1, i), a.bodyMass[i], ratio, null, 0, causeCode(reason));
      }
      if (sp && g) {
        sp.deaths++;
        EV.Species.removeMember(sp, g, EV.Genome.vectorOf(g));
      }
      EV.Genome.release(w.gstore, a.genome[i]);
      if (a.pregGenome[i] >= 0) EV.Genome.release(w.gstore, a.pregGenome[i]);
      EV.Pools.release(a, i);
      w.counts.animals--;
      w.stats.deaths++;
    },

    /* ---------- 初始世界（§11） ----------
     * 初始世界现在按“大量随机物种”生成：
     * 每个物种先建立独立物种身份，再放约 10 个个体；同物种个体先共享模板，
     * 再做小幅基因扰动，保留物种内形态差异，同时不会一出生就散成几十个基因群。
     * 植物：塔形物种优先落在南北冰雪带，其余随机。
     * 动物：食草随机，肉食靠近已有食草，杂食随机，保证开局有猎物。 */
    seedInitial(w) {
      const rng = w.rng;
      const P = EV.Initial;
      const plans = P.diversePlan(w, rng);
      const each = C.INIT_SPECIES_EACH || 10;
      const ice = w.terrain.biome && w.terrain.biome.ice;
      const iceSpot = (spread) => {
        const a = rng.range(0, U.TAU);
        const rr = Math.sqrt(rng.next()) * spread;
        return {
          x: U.clamp(ice.x + Math.cos(a) * ice.rx * rr, 20, w.width - 20),
          y: U.clamp(ice.y + Math.sin(a) * ice.ry * rr, 20, w.height - 20)
        };
      };
      /* 山地和雪原都是多瓣地形：先随机选一瓣，再在椭圆内按面积均匀取点，
       * 保证开局的高山/寒生植物落在对应地形，而不是只落在一整块“石头”上。 */
      const lobeSpot = (list, spread) => {
        if (!list || !list.length) return null;
        const s = list[rng.int(list.length)];
        const ang = rng.range(0, U.TAU);
        const rr = Math.sqrt(rng.next()) * (spread == null ? 0.85 : spread);
        return {
          x: U.clamp(s.x + Math.cos(ang) * (s.rx || s.r) * rr, 20, w.width - 20),
          y: U.clamp(s.y + Math.sin(ang) * (s.ry || s.r) * rr, 20, w.height - 20)
        };
      };
      const homeOf = (spec) => spec.home || (spec.water ? 'water' : (spec.ice ? 'snow' : (spec.swamp ? 'swamp' : 'land')));
      const homeOK = (x, y, home) => {
        const s = EV.Terrain.surfaceAt(w.terrain, x, y);
        if (home === 'water') return s.water > 0.25;
        if (home === 'swamp') return s.swamp > 0.18;
        if (home === 'snow') return s.snow > 0.18;
        if (home === 'mountain') return s.rock > 0.28;
        return s.water < 0.22 && s.swamp < 0.18 && s.rock < 0.32;
      };

      const plantCenters = [];
      for (const plan of plans.plants) {
        if (plan.count <= 0) continue;
        const base = EV.Genome.createInitialPlant(plan.spec.genes);
        const sp = EV.Species.create(w, base, EV.Genome.vectorOf(base), plan.spec.name);
        const cold = plan.spec.ice || plan.spec.genes.crownShape === 2;
        let rx, ry;
        const tallHosts = plan.spec.shade ? plantCenters.filter(c => c.tall && !c.ice) : [];
        if (plan.spec.water) {
          const lakes = w.terrain.puddles.filter(p => p.kind !== 'river');
          const swamps = w.terrain.swamps || [];
          if (lakes.length) {
            const lake = lakes[rng.int(lakes.length)];
            rx = lake.x + rng.range(-lake.r * 0.18, lake.r * 0.18);
            ry = lake.y + rng.range(-lake.r * 0.18, lake.r * 0.18);
          } else if (swamps.length) {
            const sw = swamps[rng.int(swamps.length)];
            rx = sw.x + rng.range(-sw.rx * 0.25, sw.rx * 0.25);
            ry = sw.y + rng.range(-sw.ry * 0.25, sw.ry * 0.25);
          } else {
            rx = rng.range(60, Math.max(61, w.width - 60));
            ry = rng.range(30, w.height - 30);
          }
        } else if (plan.spec.ice && ice) {
          const p = iceSpot(0.62);
          rx = p.x; ry = p.y;
        } else if (plan.spec.swamp && (w.terrain.swamps || []).length) {
          const sw = w.terrain.swamps[rng.int(w.terrain.swamps.length)];
          rx = U.clamp(sw.x + rng.range(-sw.rx * 0.55, sw.rx * 0.55), 30, w.width - 30);
          ry = U.clamp(sw.y + rng.range(-sw.ry * 0.55, sw.ry * 0.55), 30, w.height - 30);
        } else if (homeOf(plan.spec) === 'mountain' && (w.terrain.mountains || []).length) {
          const p = lobeSpot(w.terrain.mountains, 0.62);
          rx = p.x; ry = p.y;
        } else if (homeOf(plan.spec) === 'snow' && (w.terrain.snow || []).length) {
          const p = lobeSpot(w.terrain.snow, 0.62);
          rx = p.x; ry = p.y;
        } else if (tallHosts.length) {
          /* 林下灌生态位：不占空地，优先落在已有高树的树冠边缘/夹缝下。 */
          const host = tallHosts[rng.int(tallHosts.length)];
          const ang = rng.range(0, U.TAU);
          const rr = rng.range(36, 116);
          rx = U.clamp(host.x + Math.cos(ang) * rr, 30, w.width - 30);
          ry = U.clamp(host.y + Math.sin(ang) * rr, 30, w.height - 30);
        } else {
          rx = rng.range(60, Math.max(61, w.width - 60));
          ry = cold
            ? (rng.next() < 0.5 ? rng.range(30, w.height * 0.20) : rng.range(w.height * 0.80, w.height - 30))
            : rng.range(30, w.height - 30);
        }
        const center = { x: rx, y: ry };
        plantCenters.push({
          x: center.x, y: center.y, cold: cold, ice: !!plan.spec.ice,
          tall: !plan.spec.ice && plan.spec.genes.height >= 1.5
        });
        for (let k = 0; k < plan.count; k++) {
          const g = k === 0 ? EV.Genome.clone(base) : EV.Genome.mutate(base, rng);
          /* 开局所有植物都无刺；突变只允许在后续繁殖中把刺基因抬高。 */
          g.thorn = 0;
          let pt;
          if (plan.spec.water) {
            /* 水生建群种不能全挤在一个湖心：每株在不同湖/江瓣里随机落点，
             * 否则 20 株共享一个竞争圈，水分份额低于 SEED_MIN_SHARE 就永远不结种。 */
            const ponds = w.terrain.puddles;
            if (ponds.length) {
              const p = ponds[rng.int(ponds.length)];
              const ang = rng.range(0, U.TAU);
              const rr = Math.sqrt(rng.next()) * p.r * 0.72;
              pt = {
                x: U.clamp(p.x + Math.cos(ang) * rr, 20, w.width - 20),
                y: U.clamp(p.y + Math.sin(ang) * rr, 20, w.height - 20)
              };
            } else {
              pt = { x: center.x, y: center.y };
            }
          } else if (plan.spec.swamp && (w.terrain.swamps || []).length) {
            /* 沼泽莎草整丛落在沼泽内部；不随机散到周围裸地。 */
            const sw = w.terrain.swamps[rng.int(w.terrain.swamps.length)];
            const ang = rng.range(0, U.TAU);
            const rr = 0.10 + 0.42 * Math.sqrt(rng.next());
            pt = {
              x: U.clamp(sw.x + Math.cos(ang) * sw.rx * rr, 20, w.width - 20),
              y: U.clamp(sw.y + Math.sin(ang) * sw.ry * rr, 20, w.height - 20)
            };
          } else if (plan.spec.ice && ice) {
            pt = iceSpot(0.52);
          } else if (homeOf(plan.spec) === 'mountain' && (w.terrain.mountains || []).length) {
            pt = lobeSpot(w.terrain.mountains, 0.58) || center;
          } else if (homeOf(plan.spec) === 'snow' && (w.terrain.snow || []).length) {
            pt = lobeSpot(w.terrain.snow, 0.55) || center;
          } else {
            pt = k === 0 ? center : {
              x: U.clamp(center.x + rng.range(-120, 120), 20, w.width - 20),
              y: U.clamp(center.y + rng.range(-90, 90), 20, w.height - 20)
            };
          }
          /* 按生境找落点：普通陆地避开水面/沼泽/山脊；水生、沼泽、雪原、
           * 山地各自在对应覆盖内。找不到才退回中心，不再让 plantHabitat 一律放行。 */
          const home = homeOf(plan.spec);
          let px = pt.x, py = pt.y;
          for (let tries = 0; tries < 14; tries++) {
            if (homeOK(px, py, home)) break;
            if (home === 'water') {
              const ponds = w.terrain.puddles;
              if (ponds.length) {
                const p = ponds[rng.int(ponds.length)];
                const ang = rng.range(0, U.TAU);
                const rr = Math.sqrt(rng.next()) * p.r * 0.72;
                px = U.clamp(p.x + Math.cos(ang) * rr, 20, w.width - 20);
                py = U.clamp(p.y + Math.sin(ang) * rr, 20, w.height - 20);
              } else { px = pt.x; py = pt.y; }
            } else if (home === 'mountain') {
              const p = lobeSpot(w.terrain.mountains, 0.55);
              if (p) { px = p.x; py = p.y; } else break;
            } else if (home === 'snow') {
              const p = lobeSpot(w.terrain.snow, 0.58);
              if (p) { px = p.x; py = p.y; } else break;
            } else if (home === 'swamp') {
              const sws = w.terrain.swamps || [];
              if (sws.length) {
                const sw = sws[rng.int(sws.length)];
                const ang = rng.range(0, U.TAU);
                const rr = 0.10 + 0.50 * Math.sqrt(rng.next());
                px = U.clamp(sw.x + Math.cos(ang) * sw.rx * rr, 20, w.width - 20);
                py = U.clamp(sw.y + Math.sin(ang) * sw.ry * rr, 20, w.height - 20);
              } else { px = pt.x; py = pt.y; }
            } else {
              px = U.clamp(pt.x + rng.range(-260, 260), 20, w.width - 20);
              py = U.clamp(pt.y + rng.range(-220, 220), 20, w.height - 20);
            }
          }
          EV.World.spawnPlant(w, px, py, g, true, plan.spec.name,
            plan.spec.genes.reproMode === 1 ? 0 : (k % 2 === 0 ? 1 : 2),
            null, sp.id);
        }
      }

      const herbCenters = [];
      const iceHerbCenters = [];
      for (const plan of plans.animals) {
        if (plan.count <= 0) continue;
        const role = plan.spec.role;
        const base = EV.Genome.createCustom(1, role, rng, plan.spec.genes, plan.spec.temper);
        const sp = EV.Species.create(w, base, EV.Genome.vectorOf(base), plan.spec.name);
        let center;
        if (plan.spec.water) {
          const lakes = w.terrain.puddles.filter(p => p.kind !== 'river');
          const swamps = w.terrain.swamps || [];
          if (lakes.length) {
            const lake = lakes[rng.int(lakes.length)];
            const ang = rng.range(0, U.TAU);
            const rr = lake.r * rng.range(1.02, 1.22);
            center = {
              x: U.clamp(lake.x + Math.cos(ang) * rr, 30, w.width - 30),
              y: U.clamp(lake.y + Math.sin(ang) * rr, 30, w.height - 30)
            };
          } else if (swamps.length) {
            const sw = swamps[rng.int(swamps.length)];
            const ang = rng.range(0, U.TAU);
            center = {
              x: U.clamp(sw.x + Math.cos(ang) * sw.rx * 1.2, 30, w.width - 30),
              y: U.clamp(sw.y + Math.sin(ang) * sw.ry * 1.2, 30, w.height - 30)
            };
          } else {
            center = { x: rng.range(30, w.width - 30), y: rng.range(30, w.height - 30) };
          }
        } else if (plan.spec.ice && ice) {
          center = iceSpot(0.55);
        } else if (plan.spec.swamp && (w.terrain.swamps || []).length) {
          const sw = w.terrain.swamps[rng.int(w.terrain.swamps.length)];
          const ang = rng.range(0, U.TAU);
          const rr = rng.range(0.30, 0.92);
          center = {
            x: U.clamp(sw.x + Math.cos(ang) * sw.rx * rr, 30, w.width - 30),
            y: U.clamp(sw.y + Math.sin(ang) * sw.ry * rr, 30, w.height - 30)
          };
        } else if (role === 'carn' && herbCenters.length > 0) {
          const host = herbCenters[rng.int(herbCenters.length)];
          const ang = rng.range(0, U.TAU);
          center = {
            x: U.clamp(host.x + Math.cos(ang) * rng.range(180, 420), 30, w.width - 30),
            y: U.clamp(host.y + Math.sin(ang) * rng.range(180, 420), 30, w.height - 30)
          };
        } else {
          center = { x: rng.range(30, w.width - 30), y: rng.range(30, w.height - 30) };
        }
        if (role === 'herb') {
          herbCenters.push(center);
          if (plan.spec.ice) iceHerbCenters.push(center);
        }
        for (let k = 0; k < plan.count; k++) {
          const g = k === 0 ? EV.Genome.clone(base) : EV.Genome.mutate(base, rng);
          let pt;
          if (plan.spec.swamp && (w.terrain.swamps || []).length) {
            /* 沼泽特化种整群落在沼泽内部，而不是“中心在沼泽、个体被随机散布到岸上”。 */
            const sw = w.terrain.swamps[rng.int(w.terrain.swamps.length)];
            const ang = rng.range(0, U.TAU);
            const rr = 0.12 + 0.44 * Math.sqrt(rng.next());
            pt = {
              x: U.clamp(sw.x + Math.cos(ang) * sw.rx * rr, 20, w.width - 20),
              y: U.clamp(sw.y + Math.sin(ang) * sw.ry * rr, 20, w.height - 20)
            };
          } else if (plan.spec.ice && ice) {
            /* 冰原特化种落在主冰原核心，不随机散到裸地。 */
            pt = iceSpot(0.46);
          } else if (plan.spec.water) {
            /* 水生动物不能 10 只全挤在同一片湖：每只随机选一瓣水面，
             * 且落点取湖内半径而不是岸外半径，开局就能真正在水里活动。 */
            const ponds = w.terrain.puddles;
            if (ponds.length) {
              const p = ponds[rng.int(ponds.length)];
              const ang = rng.range(0, U.TAU);
              const rr = p.r * (0.12 + 0.52 * Math.sqrt(rng.next()));
              pt = {
                x: U.clamp(p.x + Math.cos(ang) * rr, 20, w.width - 20),
                y: U.clamp(p.y + Math.sin(ang) * rr, 20, w.height - 20)
              };
            } else {
              pt = {
                x: U.clamp(center.x + rng.range(-36, 36), 20, w.width - 20),
                y: U.clamp(center.y + rng.range(-28, 28), 20, w.height - 20)
              };
            }
          } else {
            pt = {
              x: U.clamp(center.x + rng.range(-150, 150), 20, w.width - 20),
              y: U.clamp(center.y + rng.range(-110, 110), 20, w.height - 20)
            };
          }
          const sex = k % 2 === 0 ? 1 : 2;
          EV.World.spawnAnimal(w, pt.x, pt.y, g, true, plan.spec.name, sex, null, null, sp.id);
        }
      }
    },

    spotNear(w, pool, minD, maxD) {
      const rng = w.rng;
      /* 找到至少一个存活个体，围着它放 */
      for (let tries = 0; tries < 60; tries++) {
        const i = rng.int(pool.cap);
        if (pool.alive[i]) {
          const r = rng.range(minD, maxD);
          const th = rng.range(0, U.TAU);
          const p = EV.Terrain.randomPoint(w.terrain, rng, 20);
          return {
            x: U.clamp(pool.x[i] + Math.cos(th) * r, 10, w.width - 10),
            y: U.clamp(pool.y[i] + Math.sin(th) * r, 10, w.height - 10)
          };
        }
      }
      return EV.Terrain.randomPoint(w.terrain, rng, 30);
    },

    /* ---------- 节拍 ---------- */
    /* 地形可能被编辑器改过：缓存的地形编码只在重算时更新。 */
    refreshHabitats(w) {
      const t = w.terrain;
      for (let i = 0; i < w.plants.cap; i++) {
        if (w.plants.alive[i]) {
          const c = EV.Terrain.surfaceCovers(t, w.plants.x[i], w.plants.y[i]);
          w.plants.waterCover[i] = c.water;
          w.plants.snowCov[i] = c.snow;
          w.plants.swampCov[i] = c.swamp;
          w.plants.rockCov[i] = c.rock;
          w.plants.surfCached[i] = 1;
          w.plants.hab[i] = EV.Terrain.habitatCodeFromSurf(c);
        }
      }
      for (let i = 0; i < w.corpses.cap; i++) {
        if (w.corpses.alive[i]) w.corpses.hab[i] = EV.Terrain.habitatCodeAt(t, w.corpses.x[i], w.corpses.y[i]);
      }
      if (w.seeds) {
        for (let i = 0; i < w.seeds.cap; i++) {
          if (w.seeds.alive[i] && w.seeds.landed[i]) w.seeds.hab[i] = EV.Terrain.habitatCodeAt(t, w.seeds.x[i], w.seeds.y[i]);
        }
      }
    },

    rebuildAll(w) {
      EV.World.refreshHabitats(w);
      EV.Grid.rebuild(w.grids.plants, w.plants.x, w.plants.y, w.plants.alive, w.plants.cap);
      EV.Grid.rebuild(w.grids.animals, w.animals.x, w.animals.y, w.animals.alive, w.animals.cap);
      EV.Grid.rebuild(w.grids.corpses, w.corpses.x, w.corpses.y, w.corpses.alive, w.corpses.cap);
      if (w.grids.seeds) EV.Grid.rebuild(w.grids.seeds, w.seeds.x, w.seeds.y, w.seeds.alive, w.seeds.cap);
    },

    /* 极慢档（1 天） */
    dayTick(w) {
      EV.Climate.dayTick(w);

      /* 尸体：第 0~1 天保鲜，第 1~6 天线性衰减，到 0 消失 */
      const c = w.corpses;
      for (let i = 0; i < c.cap; i++) {
        if (!c.alive[i]) continue;
        const age = w.day - c.bornDay[i];
        if (age >= C.CORPSE_LIFE || c.nutrition[i] <= 0.01) {
          EV.EnergyStats.addDecay(w, c.nutrition[i]);
          EV.Pools.release(c, i);
          w.counts.corpses--;
          continue;
        }
        if (age >= C.CORPSE_FRESH) {
          const loss = Math.min(c.nutrition[i], c.init[i] / C.CORPSE_DECAY_DAYS);
          c.nutrition[i] -= loss;
          EV.EnergyStats.addDecay(w, loss);
        }
      }

      EV.Species.reclassify(w);
      EV.Species.cleanup(w);
      EV.Species.reclaim(w);
      EV.World.recount(w);
      EV.World.sampleDay(w);
    },

    recount(w) {
      const p = w.plants, a = w.animals, c = w.corpses, s = w.seeds;
      let pc = 0, ac = 0, cc = 0, sc = 0, herb = 0, carn = 0, omni = 0, ovf = 0;
      for (let i = 0; i < p.cap; i++) if (p.alive[i]) pc++;
      for (let i = 0; i < c.cap; i++) if (c.alive[i]) cc++;
      if (s) for (let i = 0; i < s.cap; i++) if (s.alive[i]) sc++;
      for (let i = 0; i < a.cap; i++) {
        if (!a.alive[i]) continue;
        ac++;
        const role = EV.Species.roleAt(w, 1, i);
        if (role === 1) herb++;
        else if (role === 2) carn++;
        else if (role === 3) omni++;
        const g = EV.Genome.get(w.gstore, a.genome[i]);
        if (g && g.overflow) ovf++;
      }
      for (let i = 0; i < p.cap; i++) {
        if (!p.alive[i]) continue;
        const g = EV.Genome.get(w.gstore, p.genome[i]);
        if (g && g.overflow) ovf++;
      }
      w.counts.plants = pc; w.counts.animals = ac; w.counts.corpses = cc; w.counts.seeds = sc;
      w.counts.herb = herb; w.counts.carn = carn; w.counts.omni = omni;
      w.stats.overflow = ovf;
    },

    sampleDay(w) {
      const s = {
        day: w.day,
        plants: w.counts.plants,
        herb: w.counts.herb,
        carn: w.counts.carn,
        omni: w.counts.omni,
        corpses: w.counts.corpses,
        seeds: w.counts.seeds,
        season: w.climate ? w.climate.seasonIndex : 0,
        weather: w.climate ? w.climate.weather : 'clear',
        species: w.speciesList.map(sp => ({ id: sp.id, count: sp.count, color: sp.color.fill, name: EV.Species.displayName(sp) }))
      };
      w.history.push(s);
      while (w.history.length > C.HISTORY_CAP) w.history.shift();
    }
  };
})();

