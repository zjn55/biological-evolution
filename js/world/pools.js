/* 演化 · 对象池（SoA + TypedArray）
 * 植物池 / 动物池 / 尸体池各自独立；全部字段并列成数组，不放"每个体一个对象"。
 */
(function () {
  'use strict';
  const EV = window.EV;

  function makeFree(cap) {
    const free = new Int32Array(cap);
    for (let i = 0; i < cap; i++) free[i] = cap - 1 - i;
    return { arr: free, top: cap };
  }

  EV.Pools = {
    plants(cap) {
      const f = () => new Float32Array(cap);
      const u = () => new Uint8Array(cap);
      const i32 = () => new Int32Array(cap);
      const p = {
        cap: cap,
        alive: u(), frozen: u(),
        x: f(), y: f(), r: f(),
        hp: f(), hpMax: f(), water: f(), wMax: f(),
        nutrition: f(), nutritionMax: f(), eMax: f(), age: f(),
        rootStore: f(), rootCap: f(), crown: f(), crownBase: f(), crownMax: f(), regrowCd: f(),
        grazeUntil: f(),
        speciesId: i32(), sex: u(), repro: u(), genome: i32(),
        h: f(), rootAbsorb: f(), rootStoreGene: f(), crownRecoverGene: f(), crownSolar: f(), crownEvap: f(),
        metab: f(), bodyMass: f(), massMax: f(),
        crownShape: u(), leafShape: u(),
        thornGene: f(), thornEff: f(), thornSharp: f(),
        shadeTol: f(), lowLightTol: f(),
        crownSolarEff: f(), crownEvapEff: f(), crownShapeSolar: f(), crownShapeEvap: f(),
        coldHardiness: f(), temp: f(), coldFactor: f(), heatStress: f(), metabCold: f(),
        swampTol: f(), aquatic: f(), waterCover: f(),
        snowCov: f(), swampCov: f(), rockCov: f(), surfCached: u(),
        habFit: f(), fitReady: u(),
        longevity: f(), hab: u(),
        trunkEvapBase: f(), regrowDelay: f(), regrowRate: f(),
        juvDays: f(), fertCd: f(), reproPeriod: f(), prodAccum: f(),
        share: f(), intake: f(), evap: f(), quota: f(), sunBonus: f(),
        shareS: f(), shareM: f(), shareD: f(), rootDepth: f(),
        nSame: i32(), nDiff: i32(), nEff: f()
      };
      p.free = makeFree(cap);
      return p;
    },

    animals(cap) {
      const f = () => new Float32Array(cap);
      const u = () => new Uint8Array(cap);
      const i32 = () => new Int32Array(cap);
      const a = {
        cap: cap,
        alive: u(), frozen: u(),
        x: f(), y: f(), dir: f(), r: f(),
        hp: f(), hpMax: f(), sat: f(), satMax: f(), water: f(), wMax: f(),
        age: f(), speciesId: i32(), sex: u(), repro: u(), genome: i32(),
        size: f(), speedBase: f(), vision: f(), scent: f(), attack: f(),
        fecundity: f(), metab: f(), bodyMass: f(), biteCost: f(),
        massAdult: f(), massGrow: f(), rAdult: f(),
        digestPlant: f(), digestMeat: f(),
        fur: f(), damageReduction: f(), swampAdapt: f(), temp: f(), coldStress: f(), heatStress: f(),
        footAquatic: f(), waterAffinity: f(), rockAdapt: f(), snowAffinity: f(),
        hCap: f(), hPref: f(), juvDays: f(), reproPeriod: f(),
        commRange: f(), commCd: f(), mateCd: f(),

        intent: u(), tType: u(), tIdx: i32(), tx: f(), ty: f(),
        flockX: f(), flockY: f(), flockW: f(),
        /* 目标提交层：tx/ty 始终是“当前承诺的目的地”，tType/tIdx 指向
         * 具体对象（树冠/动物/尸体/种子）或 4 表示纯坐标点。goalKind 说明
         * 为什么去，goalUntil 是承诺截止时间，goalStuck 由执行器写入，
         * goalDone 表示已到达；随机游荡不再只保存一个 sweepDir 向量。 */
        goalKind: u(), goalT: f(), goalUntil: f(), goalScore: f(),
        goalStuck: u(), goalDone: u(), goalFail: u(), goalSide: i32(),
        navX: f(), navY: f(),
        decisionT: f(), uCur: f(), prevIntent: u(), switchStreak: u(),
        holdDecs: u(), residence: f(),
        biteCd: f(), actMode: u(),
        eatT: f(), eatMax: f(),
        chaseStart: f(), chaseLastD: f(), chaseIdx: i32(),
        counterCd: f(),
        /* 主任务槽：当前阶段最重要的一件事（典型是求偶/交配）。
         * 饮水、捕食、逃逸、反击等临时任务可以插队，但完成后回到主任务；
         * majorOn=0 表示没有主任务，行为退回普通效用决策。 */
        majorOn: u(), majorIntent: u(), majorTType: u(), majorTIdx: i32(),
        majorX: f(), majorY: f(), majorUntil: f(), majorScore: f(),

        memFoodX: f(), memFoodY: f(), memFoodT: f(), memFoodV: f(), memFoodOk: u(),
        memWaterX: f(), memWaterY: f(), memWaterT: f(), memWaterOk: u(),
        memThreatX: f(), memThreatY: f(), memThreatT: f(), memThreatOk: u(),
        avoidPlant: i32(), avoidUntil: f(),
        danger: f(), threatDist: f(), threatIdx: i32(),
        fleeStart: f(), fleeX: f(), fleeY: f(), fleeCd: f(),
        sweepDir: f(), sweepEnd: f(),
        detourT: f(), detourDir: f(),
        blockT: f(), stuckT: f(), stuckX: f(), stuckY: f(),

        pregDays: f(), pregGenome: i32(), pregFather: i32(), pregEnergy: f(), pregNeed: f(), reproCd: f(), courtCd: f(), heatOff: u(),
        parentA: i32(), parentB: i32(), spouse: i32(),
        hurt: f(), hurtBy: i32(), chaseHit: u(), // chaseHit=1：已咬中，进入追咬锁定
        moveFrac: f(), speedNow: f(),
        comfort: f()
      };
      a.free = makeFree(cap);
      return a;
    },

    corpses(cap) {
      const f = () => new Float32Array(cap);
      const u = () => new Uint8Array(cap);
      const i32 = () => new Int32Array(cap);
      const c = {
        cap: cap,
        alive: u(),
        x: f(), y: f(), r: f(),
        nutrition: f(), init: f(), bornDay: f(),
        speciesId: i32(), role: u(), cause: u(),
        i0: f(), i1: f(), i2: f(), i3: f(), i4: f(), hab: u()
      };
      c.free = makeFree(cap);
      return c;
    },

    seeds(cap) {
      const f = () => new Float32Array(cap);
      const u = () => new Uint8Array(cap);
      const i32 = () => new Int32Array(cap);
      const s = {
        cap: cap,
        alive: u(),
        x: f(), y: f(), r: f(),
        vx: f(), vy: f(), flyT: f(),
        energy: f(), energyMax: f(), water: f(), waterMax: f(), waterNeed: f(),
        age: f(), germDays: f(), metab: f(), dispersal: f(), aquatic: f(),
        speciesId: i32(), sex: u(), genome: i32(),
        landed: u(), hab: u()
      };
      s.free = makeFree(cap);
      return s;
    },

    alloc(pool) {
      if (pool.free.top <= 0) return -1;
      const i = pool.free.arr[--pool.free.top];
      pool.alive[i] = 1;
      return i;
    },

    release(pool, i) {
      if (!pool.alive[i]) return;
      pool.alive[i] = 0;
      pool.free.arr[pool.free.top++] = i;
    }
  };
})();

