/* 演化 · 基因组（A 层）
 * 基因组是"终生冻结的档案"，只有"亲代 -> 子代"这一步会复制/重组/变异。
 * 对象只在出生、变异、面板读取时被碰到；热循环只读构造时算好的 TypedArray。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const L = EV.Loci;

  /* 各基因座的归一化区间（判种向量按它压到 0~1） */
  const RANGE = {};
  function reg(Ls) { for (const l of Ls) { if (l.min !== undefined) RANGE[l.k] = [l.min, l.max]; } }
  reg(L.COMMON); reg(L.ANIMAL); reg(L.PLANT);
  RANGE.reproMode = [0, 1];

  const BONUS_KEYS_ANIMAL = L.SEX_ANIMAL.map(o => o.k);
  const BONUS_KEYS_PLANT = L.SEX_PLANT.map(o => o.k);

  function clampLocus(l, v) {
    if (l.k === 'reproMode') return v ? 1 : 0;
    v = U.clamp(v, l.min, l.max);
    return l.int ? Math.round(v) : v;
  }

  function makeBonusSet(keys, rng, init) {
    const s = {};
    const metabKey = 'metabB';
    for (const k of keys) {
      if (init) {
        s[k] = (k === metabKey) ? rng.range(init.metabMin, init.metabMax) : rng.range(init.min, init.max);
      } else s[k] = 0;
    }
    return s;
  }

  function initGenome(kind, roleKey) {
    const d = L.DEF[roleKey];
    const g = {
      kind: kind,
      role: L.ROLE_KEY.indexOf(roleKey),
      fecundity: d.fecundity,
      birthCount: d.birthCount,
      longevity: d.longevity,
      larvalDays: d.larvalDays,
      reproMode: 0,
      mutationRate: d.mutationRate,
      size: 0, legs: 0, eyes: 0, nose: 0, attack: 0, cannibalism: 0, herding: 0,
      communication: 0, satiety: 0, fur: 0,
      digestPlant: 0, digestMeat: 0, birthEnergy: 0.45,
      height: 0, rootAbsorb: 0, rootStore: 0, crownRecover: 0, crownSolar: 0, crownEvap: 0,
      seedEnergy: 0, seedMass: 0, seedWater: 0, seedMetab: 0, seedDispersal: 0, seedGermTime: 0,
      thorn: 0, crownShape: 0, leafShape: 0,
      swampTol: 0, swampAdapt: 0,
      aquatic: 0, footAquatic: 0, waterAffinity: 0, rockAdapt: 0, snowAffinity: 0,
      boldness: 0, aggression: 0, flight: 0, ambush: 0, sociability: 0, explore: 0,
      flavor: new Float32Array(5),
      sbM: null, sbF: null,
      overflow: false,
      _vec: null
    };
    const t = L.TEMPER_DEF[roleKey];
    for (const k in t) g[k] = t[k];
    const fl = L.FLAVOR_DEF[roleKey];
    for (let i = 0; i < 5; i++) g.flavor[i] = fl[i];
    const dg = L.DIGEST_DEF[roleKey];
    g.digestPlant = dg[0]; g.digestMeat = dg[1];
    return g;
  }

  EV.Genome = {
    LOCI: L,
    RANGE: RANGE,

    /* 开局/投放用：按角色生成一份随机初始基因组 */
    create(kind, roleKey, rng) {
      const g = initGenome(kind, roleKey);
      if (kind === 1) {
        g.size = L.SIZE_DEF[roleKey];
        g.legs = L.LEG_DEF[roleKey];
        g.eyes = L.EYE_DEF[roleKey];
        g.nose = L.NOSE_DEF[roleKey];
        g.satiety = L.SATIETY_DEF[roleKey];
        g.attack = L.ATTACK_DEF[roleKey];
        g.cannibalism = L.CANNIBAL_DEF[roleKey];
        g.herding = L.HERDING_DEF[roleKey];
        g.communication = L.COMM_DEF[roleKey];
        g.fur = L.FUR_DEF[roleKey];
        g.swampAdapt = rng.range(0.02, 0.20);
        g.footAquatic = rng.range(0.03, 0.28);
        g.waterAffinity = rng.range(0.04, 0.34);
        g.rockAdapt = rng.range(0.04, 0.26);
        g.snowAffinity = rng.range(0.04, 0.26);
        g.sbM = makeBonusSet(BONUS_KEYS_ANIMAL, rng, L.BONUS_INIT);
        g.sbF = makeBonusSet(BONUS_KEYS_ANIMAL, rng, L.BONUS_INIT);
      } else {
        g.height = rng.range(0.55, 1.05);
        g.rootAbsorb = 33; g.rootStore = 33;
        g.crownRecover = L.ROOT_RECOVER_DEF.plant;
        g.crownSolar = 33; g.crownEvap = 33; g.crownShape = 0;
        g.seedEnergy = rng.range(22, 40);
        g.seedMass = rng.range(25, 45);
        g.seedWater = rng.range(22, 40);
        g.seedMetab = rng.range(18, 34);
        g.seedDispersal = rng.range(35, 55);
        g.seedGermTime = rng.range(30, 50);
        g.thorn = 0;                    // 开局所有植物都无刺
        g.swampTol = rng.range(0.02, 0.18);
        g.aquatic = rng.range(0.01, 0.12);
        g.sbM = makeBonusSet(BONUS_KEYS_PLANT, rng, L.BONUS_INIT);
        g.sbF = makeBonusSet(BONUS_KEYS_PLANT, rng, L.BONUS_INIT);
      }
      g.sig = EV.Genome.signatureOf(g);
      return g;
    },

    /* 初始植物专用：同一物种共用一套基因、不带随机性别加成。
     * 传入 spec 时用于生成“初始物种模板”，例如无性/高树/矮树。 */
    createInitialPlant(spec) {
      const g = initGenome(0, 'plant');
      spec = spec || {};
      g.height = spec.height != null ? spec.height : L.HEIGHT_DEF.plant;
      g.rootAbsorb = spec.rootAbsorb != null ? spec.rootAbsorb : (spec.absorption != null ? spec.absorption : L.ROOT_ABSORB_DEF.plant);
      g.rootStore = spec.rootStore != null ? spec.rootStore : L.ROOT_STORE_DEF.plant;
      g.crownRecover = spec.crownRecover != null ? spec.crownRecover : L.ROOT_RECOVER_DEF.plant;
      g.crownSolar = spec.crownSolar != null ? spec.crownSolar : (spec.solar != null ? spec.solar : L.CROWN_SOLAR_DEF.plant);
      g.crownEvap = spec.crownEvap != null ? spec.crownEvap : L.CROWN_EVAP_DEF.plant;
      const shapeRaw = spec.crownShape != null ? spec.crownShape : spec.leafShape;
      g.crownShape = shapeRaw == null ? 0 : U.clamp(Math.round(Number(shapeRaw) || 0), 0, 3);
      g.leafShape = g.crownShape;
      g.thorn = spec.thorn != null ? U.clamp(spec.thorn, 0, 100) : 0;
      g.swampTol = spec.swampTol != null ? U.clamp(spec.swampTol, 0, 1) : 0.05;
      g.aquatic = spec.aquatic != null ? U.clamp(spec.aquatic, 0, 1) : (spec.water ? 0.85 : 0.03);
      g.seedEnergy = spec.seedEnergy != null ? U.clamp(spec.seedEnergy, 0, 100) : L.SEED_ENERGY_DEF.plant;
      g.seedMass = spec.seedMass != null ? U.clamp(spec.seedMass, 0, 100) : L.SEED_MASS_DEF.plant;
      g.seedWater = spec.seedWater != null ? U.clamp(spec.seedWater, 0, 100) : L.SEED_WATER_DEF.plant;
      g.seedMetab = spec.seedMetab != null ? U.clamp(spec.seedMetab, 0, 100) : L.SEED_METAB_DEF.plant;
      g.seedDispersal = spec.seedDispersal != null ? U.clamp(spec.seedDispersal, 0, 100) : L.SEED_DISPERSAL_DEF.plant;
      g.seedGermTime = spec.seedGermTime != null ? U.clamp(spec.seedGermTime, 0, 100) : L.SEED_GERM_DEF.plant;
      if (spec.fecundity != null) g.fecundity = spec.fecundity;
      if (spec.birthCount != null) g.birthCount = U.clamp(Math.round(spec.birthCount), 1, 4);
      if (spec.longevity != null) g.longevity = U.clamp(spec.longevity, 8, 600);
      if (spec.larvalDays != null) g.larvalDays = spec.larvalDays;
      if (spec.reproMode != null) g.reproMode = spec.reproMode ? 1 : 0;
      if (spec.name) g.speciesName = spec.name;
      const zero = {};
      for (const k of BONUS_KEYS_PLANT) zero[k] = 0;
      g.sbM = Object.assign({}, zero);
      g.sbF = Object.assign({}, zero);
      g.sig = EV.Genome.signatureOf(g);
      return g;
    },

    /* 自定义投放：先按角色建，再覆盖用户给出的项 */
    createCustom(kind, roleKey, rng, spec, temper) {
      spec = spec || {};
      const g = initGenome(kind, roleKey);
      if (kind === 1) {
        g.size = spec.size != null ? spec.size : L.SIZE_DEF[roleKey];
        g.legs = spec.legs != null ? spec.legs : (spec.speed != null ? spec.speed : L.LEG_DEF[roleKey]);
        g.eyes = spec.eyes != null ? spec.eyes : (spec.vision != null ? spec.vision : L.EYE_DEF[roleKey]);
        g.nose = spec.nose != null ? spec.nose : (spec.olfaction != null ? spec.olfaction : L.NOSE_DEF[roleKey]);
        g.satiety = spec.satiety != null ? spec.satiety : L.SATIETY_DEF[roleKey];
        g.attack = spec.attack != null ? spec.attack : L.ATTACK_DEF[roleKey];
        g.cannibalism = spec.cannibalism != null ? U.clamp(spec.cannibalism, 0, 1) : L.CANNIBAL_DEF[roleKey];
        g.herding = spec.herding != null ? U.clamp(spec.herding, 0, 1) : L.HERDING_DEF[roleKey];
        g.communication = spec.communication != null ? U.clamp(spec.communication, 0, 1) : L.COMM_DEF[roleKey];
        g.fur = spec.fur != null ? U.clamp(spec.fur, 0, 1) : L.FUR_DEF[roleKey];
        g.swampAdapt = spec.swampAdapt != null ? U.clamp(spec.swampAdapt, 0, 1) : 0.08;
        g.footAquatic = spec.footAquatic != null ? U.clamp(spec.footAquatic, 0, 1) : 0.10;
        g.waterAffinity = spec.waterAffinity != null ? U.clamp(spec.waterAffinity, 0, 1) : 0.12;
        g.rockAdapt = spec.rockAdapt != null ? U.clamp(spec.rockAdapt, 0, 1) : 0.10;
        g.snowAffinity = spec.snowAffinity != null ? U.clamp(spec.snowAffinity, 0, 1) : 0.10;
        if (spec.digestPlant != null) g.digestPlant = U.clamp(spec.digestPlant, 0, 1);
        if (spec.digestMeat != null) g.digestMeat = U.clamp(spec.digestMeat, 0, 1);
        if (spec.birthEnergy != null) g.birthEnergy = U.clamp(spec.birthEnergy, 0.10, 0.90);
        if (spec.flavor) for (let i = 0; i < 5; i++) g.flavor[i] = U.clamp(spec.flavor[i], 0, 1);
        else { const fl = L.FLAVOR_DEF[roleKey]; for (let i = 0; i < 5; i++) g.flavor[i] = fl[i]; }
        g.sbM = makeBonusSet(BONUS_KEYS_ANIMAL, rng, L.BONUS_INIT);
        g.sbF = makeBonusSet(BONUS_KEYS_ANIMAL, rng, L.BONUS_INIT);
      } else {
        g.height = spec.height != null ? spec.height : 1.0;
        g.rootAbsorb = spec.rootAbsorb != null ? spec.rootAbsorb : (spec.absorption != null ? spec.absorption : L.ROOT_ABSORB_DEF.plant);
        g.rootStore = spec.rootStore != null ? spec.rootStore : L.ROOT_STORE_DEF.plant;
        g.crownRecover = spec.crownRecover != null ? spec.crownRecover : L.ROOT_RECOVER_DEF.plant;
        g.crownSolar = spec.crownSolar != null ? spec.crownSolar : (spec.solar != null ? spec.solar : L.CROWN_SOLAR_DEF.plant);
        g.crownEvap = spec.crownEvap != null ? spec.crownEvap : L.CROWN_EVAP_DEF.plant;
        const shapeRaw = spec.crownShape != null ? spec.crownShape : spec.leafShape;
        g.crownShape = shapeRaw == null ? 0 : U.clamp(Math.round(Number(shapeRaw) || 0), 0, 3);
        g.leafShape = g.crownShape;
        g.thorn = spec.thorn != null ? U.clamp(spec.thorn, 0, 100) : 0;
        g.swampTol = spec.swampTol != null ? U.clamp(spec.swampTol, 0, 1) : 0.05;
      g.aquatic = spec.aquatic != null ? U.clamp(spec.aquatic, 0, 1) : (spec.water ? 0.85 : 0.03);
        g.seedEnergy = spec.seedEnergy != null ? U.clamp(spec.seedEnergy, 0, 100) : L.SEED_ENERGY_DEF.plant;
        g.seedMass = spec.seedMass != null ? U.clamp(spec.seedMass, 0, 100) : L.SEED_MASS_DEF.plant;
        g.seedWater = spec.seedWater != null ? U.clamp(spec.seedWater, 0, 100) : L.SEED_WATER_DEF.plant;
        g.seedMetab = spec.seedMetab != null ? U.clamp(spec.seedMetab, 0, 100) : L.SEED_METAB_DEF.plant;
        g.seedDispersal = spec.seedDispersal != null ? U.clamp(spec.seedDispersal, 0, 100) : L.SEED_DISPERSAL_DEF.plant;
        g.seedGermTime = spec.seedGermTime != null ? U.clamp(spec.seedGermTime, 0, 100) : L.SEED_GERM_DEF.plant;
        g.sbM = makeBonusSet(BONUS_KEYS_PLANT, rng, L.BONUS_INIT);
        g.sbF = makeBonusSet(BONUS_KEYS_PLANT, rng, L.BONUS_INIT);
      }
      if (spec.fecundity != null) g.fecundity = spec.fecundity;
      if (spec.birthCount != null) g.birthCount = U.clamp(Math.round(spec.birthCount), 1, 4);
      if (spec.longevity != null) g.longevity = U.clamp(spec.longevity, 8, 600);
      if (spec.larvalDays != null) g.larvalDays = spec.larvalDays;
      if (spec.reproMode != null) g.reproMode = spec.reproMode ? 1 : 0;
      if (spec.name) g.speciesName = spec.name;
      if (temper) Object.assign(g, temper);
      else if (spec.temper) Object.assign(g, spec.temper);   // 性格是扁平键，不是嵌套对象
      g.sig = EV.Genome.signatureOf(g);
      return g;
    },

    clone(g) {
      const c = {};
      for (const k in g) {
        if (k === 'flavor') { c.flavor = new Float32Array(g.flavor); continue; }
        if (k === 'sbM' || k === 'sbF') { c[k] = Object.assign({}, g[k]); continue; }
        if (k === '_vec') { c._vec = null; continue; }
        c[k] = g[k];
      }
      return c;
    },

    /* 唯一变异入口。
     * 每个可变异基因座先掷“是否变异”，再从正态分布抽幅度：
     *   Δ = gauss() × step × amplitudeScale × mutationSigma
     * 68% 的变异落在 ±0.55 个基础 step 内，约 5% 超过 ±1.1 step，
     * 约 0.3% 超过 ±1.65 step。这样小步仍占多数，但极端跳变有非零概率，
     * 不再像旧版均匀分布那样天然封顶在一个 step。
     *
     * 另外每个已变异基因座还有极低概率触发“断崖跳变”：直接跨越大半个基因范围，
     * 因此高能力可以一步掉到低能力，也可以一步冲高；幅度越大越稀有。 */
    mutate(parent, rng) {
      const g = EV.Genome.clone(parent);
      const rate = U.clamp(g.mutationRate * EV.P.mutationScale, 0, 1);
      const sigma = Math.max(0, Number(EV.P.mutationSigma) || 0) *
        Math.max(0, Number(EV.P.amplitudeScale) || 0);
      const jumpRate = U.clamp(Number(EV.P.mutationJumpRate) || 0, 0, 1);
      const jumpMin = U.clamp(Number(EV.P.mutationJumpMin) || 0, 0, 1);
      const jumpMax = U.clamp(Number(EV.P.mutationJumpMax) || 0, jumpMin, 1);
      const jumpPow = Math.max(0.1, Number(EV.P.mutationJumpPow) || 1);
      const draw = (step, min, max) => {
        let d = rng.gauss() * step * sigma;
        if (jumpRate > 0 && min != null && max != null && rng.next() < jumpRate) {
          const q = rng.next();
          const mag = (max - min) * (jumpMin + (jumpMax - jumpMin) * Math.pow(q, jumpPow));
          d = (rng.next() < 0.5 ? -1 : 1) * mag;
        }
        return d;
      };
      const step = (l) => {
        const r = rng.next();
        if (l.switchProb) { if (r < l.switchProb) g[l.k] = g[l.k] ? 0 : 1; return; }
        if (r >= rate) return;
        const v = EV.Genome._clamp(l, g[l.k] + draw(l.step, l.min, l.max));
        g[l.k] = v;
      };

      const common = L.COMMON;
      for (let i = 0; i < common.length; i++) {
        const l = common[i];
        if (l.switchProb) {
          if (rng.next() < l.switchProb) g.reproMode = g.reproMode ? 0 : 1;
        } else {
          if (rng.next() < rate) {
            g[l.k] = EV.Genome._clamp(l, g[l.k] + draw(l.step, l.min, l.max));
          }
        }
      }

      const own = g.kind === 1 ? L.ANIMAL : L.PLANT;
      for (let i = 0; i < own.length; i++) step(own[i]);

      /* 性格：植物只保留探索性与群居性 */
      const tk = g.kind === 1 ? ['boldness', 'aggression', 'flight', 'ambush', 'sociability', 'explore']
        : ['sociability', 'explore'];
      for (let i = 0; i < tk.length; i++) {
        if (rng.next() < rate) g[tk[i]] = U.clamp(g[tk[i]] + draw(3.0, 0, 100), 0, 100);
      }

      /* 口味五分量：每个分量独立 */
      for (let i = 0; i < 5; i++) {
        if (rng.next() < rate) g.flavor[i] = U.clamp(g.flavor[i] + draw(0.03, 0, 1), 0, 1);
      }

      /* 两套性别加成：不管该性别是否表达，都固定消耗随机数 */
      const sets = g.kind === 1 ? L.SEX_ANIMAL : L.SEX_PLANT;
      for (let i = 0; i < sets.length; i++) {
        const l = sets[i];
        if (rng.next() < rate) g.sbM[l.k] = U.clamp(g.sbM[l.k] + draw(l.step, l.min, l.max), l.min, l.max);
        if (rng.next() < rate) g.sbF[l.k] = U.clamp(g.sbF[l.k] + draw(l.step, l.min, l.max), l.min, l.max);
      }

      g._vec = null;
      g.sig = EV.Genome.signatureOf(g);
      return g;
    },

    _clamp(l, v) {
      if (l.k === 'reproMode') return v ? 1 : 0;
      v = U.clamp(v, l.min, l.max);
      return l.int ? Math.round(v) : v;
    },

    /* 有性重组：逐基因座掷一次"取父 / 取母"，然后变异 */
    recombine(a, b, rng) {
      const child = EV.Genome.clone(a);
      const pick = k => {
        const r = rng.next();
        child[k] = r < 0.5 ? a[k] : b[k];
      };
      for (const l of L.COMMON) pick(l.k);
      const own = a.kind === 1 ? L.ANIMAL : L.PLANT;
      for (const l of own) pick(l.k);
      const tk = a.kind === 1 ? ['boldness', 'aggression', 'flight', 'ambush', 'sociability', 'explore']
        : ['sociability', 'explore'];
      for (const k of tk) pick(k);
      for (let i = 0; i < 5; i++) {
        const r = rng.next();
        child.flavor[i] = r < 0.5 ? a.flavor[i] : b.flavor[i];
      }
      const sets = a.kind === 1 ? L.SEX_ANIMAL : L.SEX_PLANT;
      if (!child.sbM) child.sbM = {};
      if (!child.sbF) child.sbF = {};
      for (const l of sets) {
        const r1 = rng.next();
        child.sbM[l.k] = r1 < 0.5 ? a.sbM[l.k] : b.sbM[l.k];
        const r2 = rng.next();
        child.sbF[l.k] = r2 < 0.5 ? a.sbF[l.k] : b.sbF[l.k];
      }
      return EV.Genome.mutate(child, rng);
    },

    /* 无性克隆 + 变异 */
    cloneAndMutate(g, rng) {
      return EV.Genome.mutate(g, rng);
    },

    /* 判种向量：动物 23 维 / 植物 19 维（性格与性别加成一律不进） */
    vectorOf(g) {
      if (g._vec) return g._vec;
      const nz = (k) => {
        const r = RANGE[k];
        if (!r) return 0;
        return (g[k] - r[0]) / (r[1] - r[0]);
      };
      let v;
      if (g.kind === 1) {
        v = new Float32Array(23);
        v[0] = nz('size'); v[1] = nz('legs'); v[2] = nz('eyes');
        v[3] = nz('nose'); v[4] = nz('attack'); v[5] = nz('fecundity');
        v[6] = nz('cannibalism');
        for (let i = 0; i < 5; i++) v[7 + i] = g.flavor[i];
        v[12] = nz('longevity'); v[13] = nz('larvalDays'); v[14] = g.reproMode;
        v[15] = nz('birthCount'); v[16] = nz('mutationRate');
        v[17] = g.digestPlant; v[18] = g.digestMeat; v[19] = nz('birthEnergy');
        v[20] = nz('herding'); v[21] = nz('communication'); v[22] = nz('satiety');
      } else {
        v = new Float32Array(19);
        v[0] = nz('height'); v[1] = nz('rootAbsorb'); v[2] = nz('rootStore');
        v[3] = nz('crownRecover');
        v[4] = nz('crownSolar'); v[5] = nz('crownEvap');
        v[6] = U.clamp01((g.crownShape || 0) / 2);
        v[7] = nz('fecundity'); v[8] = nz('longevity'); v[9] = nz('larvalDays');
        v[10] = g.reproMode; v[11] = nz('mutationRate'); v[12] = nz('birthCount');
        v[13] = nz('seedEnergy'); v[14] = nz('seedMass'); v[15] = nz('seedWater');
        v[16] = nz('seedMetab'); v[17] = nz('seedDispersal'); v[18] = nz('seedGermTime');
      }
      g._vec = v;
      return v;
    },

    /* 可食画像：五维 0~1（活体与尸体共用） */
    imageOf(g, out) {
      /* 可食画像在行为判定里是超热路径：允许调用方传复用缓冲，
       * 不传时才新建数组，保持旧调用方语义不变。 */
      const img = out || new Float32Array(5);
      if (!g) return img;
      if (g.kind === 1) {
        img[0] = g.size / 6.0;
        img[1] = (g.legs - 20) / 110;
        img[2] = g.attack / 100;
        img[3] = g.eyes / 100;
        img[4] = g.nose / 100;
      } else {
        img[0] = g.height / 3.0;
        /* 植物只有“高度”一个可食维度。复用缓冲时其余四维必须显式清零：
         * 否则上一次算过的动物画像会残留，把植物口味余弦算成完全不同的值，
         * 导致食草动物几乎判定所有植物不可食。 */
        img[1] = 0; img[2] = 0; img[3] = 0; img[4] = 0;
      }
      return img;
    },

    /* 食性签名两位：bit0 能消化植物类，bit1 能消化动物类（由消化能力推导） */
    signatureOf(g) {
      if (!g || g.kind !== 1) return 0;
      const gate = EV.CFG.DIGEST_GATE;
      let sig = 0;
      if (g.digestPlant >= gate) sig |= 1;
      if (g.digestMeat >= gate) sig |= 2;
      return sig;
    },

    /* 由两种真实消化能力派生角色：
     * 差值小于 DIET_ROLE_BALANCE（20 个百分点）视为杂食；
     * 否则吃草能力更高为食草、吃肉能力更高为肉食。
     * 角色不随出生标签固定，后代按自己的基因重新判定。 */
    roleOfDiet(digestPlant, digestMeat, kind) {
      if (kind === 0) return 0;
      const dp = U.clamp(digestPlant || 0, 0, 1);
      const dm = U.clamp(digestMeat || 0, 0, 1);
      const tol = EV.CFG.DIET_ROLE_BALANCE == null ? 0.20 : EV.CFG.DIET_ROLE_BALANCE;
      /* 用 1e-9 的边界余量：0.60 - 0.40 在浮点里是 0.199999…，
       * 不能因此把“正好 20 个百分点”误判成杂食。 */
      if (Math.abs(dp - dm) < tol - 1e-9) return 3;
      return dp > dm ? 1 : 2;
    },

    roleOfGene(g) {
      if (!g || g.kind === 0) return 0;
      return this.roleOfDiet(g.digestPlant, g.digestMeat, g.kind);
    },

    /* 旧签名派生接口保留给旧存档/外部脚本兼容；
     * 运行时角色一律用 roleOfGene，避免“两种都能吃就一定是杂食”的旧分类。 */
    roleOfSig(sig, kind) {
      if (kind === 0) return 0;
      if (sig === 1) return 1;
      if (sig === 2) return 2;
      if (sig === 3) return 3;
      return 1; // 异常个体：暂按食草处理，等待重归类纠正
    },

    /* 基因组仓库：个体按索引持有，死亡时回收 */
    makeStore() { return { list: [], free: [] }; },

    alloc(store, g) {
      if (store.free.length) {
        const i = store.free.pop();
        store.list[i] = g;
        return i;
      }
      store.list.push(g);
      return store.list.length - 1;
    },

    release(store, i) {
      if (i < 0 || !store.list[i]) return;
      store.list[i] = null;
      store.free.push(i);
    },

    get(store, i) { return store.list[i]; }
  };
})();

