/* 演化 · 行为系统（§9）
 * 决策管线（1 秒一次）：紧急闸门 -> 感知 -> 候选(≤6) -> 效用打分 -> 加权抽样 + 迟滞。
 * 没有 switch(intent) 的硬编码行为树；食性、体型、性格只提供权重。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  const I = { FEED: 0, DRINK: 1, CHASE: 2, FLEE: 3, GUARD: 4, WANDER: 5, REST: 6, COURT: 7, MATE: 8, COUNTER: 9 };
  const PRI = [3.0, 4.0, 3.0, 5.4, 2.5, 1.0, 0.5, 3.6, 5.0, 5.2];   // 行为重要度：只做效用倍率，不再允许无条件打断
  const INAME = ['摄食', '饮水', '追击', '逃逸', '守食', '游荡', '休息', '求偶', '交配', '反击'];
  /* 新意图的最短承诺时间（决策次数）。行为不是不能改，而是不能在
   * 一两秒内来回跳：紧急逃生只保 1 次，求偶/摄食多保 2~3 次。 */
  function holdForIntent(intent) {
    if (intent === I.FLEE || intent === I.COUNTER || intent === I.MATE) return 1;
    if (intent === I.COURT) return 3;
    if (intent === I.WANDER || intent === I.REST) return 2;
    return 2;
  }
  /* 目标类型：和 intent 分开，因为“游荡”可以是为了舒适、群居、探索或
   * 去听来的食物点，执行器/查看面板需要知道这个目的地为什么被承诺。 */
  const GK = {
    NONE: 0, FOOD: 1, DRINK: 2, MATE: 3, FLEE: 4, GUARD: 5,
    COMFORT: 6, HERD: 7, EXPLORE: 8, HUNT: 9, REST: 10, COUNTER: 11
  };
  const GKNAME = ['无', '食物', '饮水点', '配偶', '逃离威胁', '守食点',
    '舒适地形', '同种群中心', '探索方向', '攻击目标', '休息点', '反击目标'];
  const GKPRI = [0, 3.0, 3.8, 3.4, 4.6, 2.4, 1.9, 1.5, 1.1, 3.2, 0.5, 4.9];

  const CAP = 8;
  const cIntent = new Uint8Array(CAP);
  const cGoalKind = new Uint8Array(CAP);
  const cTType = new Uint8Array(CAP);
  const cTIdx = new Int32Array(CAP);
  const cTX = new Float32Array(CAP);
  const cTY = new Float32Array(CAP);
  const SHORE_OUT = { x: 0, y: 0 };
  const cU = new Float32Array(CAP);
  const cEff = new Float32Array(CAP);
  const weights = new Float32Array(CAP);
  /* wanderFoodDir 只算方向；navPoint 把它落成一个具体目标点。
   * 这个临时标记告诉 navPoint：这次方向来自食物、群居还是普通探索。 */
  let wanderKind = GK.EXPLORE;

  const FOOD = { ok: false, tType: 0, tIdx: -1, value: 0, match: 0, dist: 0, success: 0 };
  const MATE = { ok: false, idx: -1, dist: 0, range: 0 };
  /* 当前决策者附近是否有同种同伴。只在饥饿时计算一次，
   * animalWeight 用它判断“这只强猎物是否值得先叫同伴再打”。 */
  let packMateNow = false;

  function visionOf(w, i) {
    const a = w.animals;
    const hpR = a.hp[i] / a.hpMax[i];
    /* 年龄曲线本身已包含幼体低感知、壮年峰值、老年衰退，不再重复乘幼体倍率。 */
    let v = EV.Aging.vision(w, i) * (1 - 0.75 * (1 - hpR));
    const role = EV.Species.roleAt(w, 1, i);
    if (role === 2 || role === 3) v *= EV.P.predatorVision;
    return v;
  }

  function distWeight(d, radius) {
    return 1 / (1 + Math.pow(d / radius / 0.45, 1.6));
  }

  function killChance(atk, hp) {
    const biteDmg = atk * C.DAMAGE_MULT;
    const bites = Math.max(1, hp / Math.max(0.5, biteDmg));
    return U.clamp(1 / (1 + bites * 0.35), 0.05, 0.95);
  }

  function digestOf(a, i, meat) {
    return U.clamp(meat ? a.digestMeat[i] : a.digestPlant[i], 0.03, 1);
  }

  /* 杂食的类别偏好：先比消化能力，再看视野内该类别是否真的“够吃”。
   * 强项类别在场时给弱项很低的类别份额；强项类别只剩 0~1 个目标时，
   * 弱项恢复等权，让动物先吃到东西，而不是守着一个空类别饿死。 */
  const OMNI_SHARE = { p: 0, m: 0 };
  function omniCategoryShare(dp, dm, plantCount, meatCount) {
    const eps = C.OMNI_DIET_EPS != null ? C.OMNI_DIET_EPS : 0.02;
    const weak = C.OMNI_WEAK_CAT != null ? C.OMNI_WEAK_CAT : 0.28;
    const need = C.OMNI_CAT_MIN_ITEMS != null ? C.OMNI_CAT_MIN_ITEMS : 2;
    let pPref = 1, mPref = 1;
    if (dm - dp > eps) pPref = weak;
    else if (dp - dm > eps) mPref = weak;
    const pAvail = U.clamp(plantCount / need, 0, 1);
    const mAvail = U.clamp(meatCount / need, 0, 1);
    if (dm - dp > eps && meatCount < need) pPref = 1;
    if (dp - dm > eps && plantCount < need) mPref = 1;
    OMNI_SHARE.p = pPref * pAvail;
    OMNI_SHARE.m = mPref * mAvail;
    return OMNI_SHARE;
  }
  /* 追捕的大致能量开销：跑过去的时间 × 每秒代谢 + 一次咬合成本 */
  function huntCost(w, i, dist) {
    const a = w.animals;
    const sec = dist / Math.max(5, EV.Aging.speedNow(w, i));
    return (a.metab[i] / C.DAY) * sec * C.HUNT_COST_MULT + a.biteCost[i];
  }

  /* ---------- 感知与目标选择 ---------- */

  /* 食物在“非本栖息地”时降低摄食权重。
   * 水/沼专化个体在干地上找食会明显分心；陆生动物对水下食物的权重也下降。
   * 这里读目标对象出生/落地时缓存的地形编码，不再对每个候选扫描全部水坑。 */
  function foodHabFactor(w, i, hab) {
    const a = w.animals;
    const foot = U.clamp(a.footAquatic ? a.footAquatic[i] : 0, 0, 1);
    const swamp = U.clamp(a.swampAdapt ? a.swampAdapt[i] : 0, 0, 1);
    /* 只惩罚“不适应”的那部分，不惩罚所有普通陆生动物。
     * 水/沼专化越高，对异地食物的兴趣越低；反过来，陆生动物对水下食物
     * 也不是完全没有兴趣，只是权重被压到约六成。 */
    if (hab === 1) {
      const unfit = U.clamp((C.SWAMP_ADAPT_BASE + 0.10 - foot) / (C.SWAMP_ADAPT_BASE + 0.10), 0, 1);
      return 1 - C.HABITAT_FOOD_PENALTY * unfit;
    }
    if (hab === 2) {
      const unfit = U.clamp((C.SWAMP_ADAPT_BASE - swamp) / C.SWAMP_ADAPT_BASE, 0, 1);
      return 1 - C.HABITAT_FOOD_PENALTY * unfit;
    }
    /* 普通陆地/雪/岩：只有超过基础值的专化才会分心。 */
    const over = U.clamp((Math.max(foot, swamp) - C.SWAMP_ADAPT_BASE) / (1 - C.SWAMP_ADAPT_BASE), 0, 1);
    return 1 - C.HABITAT_FOOD_PENALTY * 0.72 * over;
  }

  function plantWeight(w, i, pi, out) {
    const a = w.animals, p = w.plants;
    if (!p.alive[pi]) return 0;
    const m = EV.Feeding.canEatPlant(w, i, pi);
    if (m <= 0) return 0;
    const d = U.dist(a.x[i], a.y[i], p.x[pi], p.y[pi]);
    if (d > out.vis) return 0;
    const eff = digestOf(a, i, false);
    const habF = foodHabFactor(w, i, p.hab ? p.hab[pi] : (p.waterCover[pi] > 0.5 ? 1 : 0));
    const wgt = p.crown[pi] * C.PLANT_ENERGY_MULT * eff * m * C.PLANT_FOOD_BONUS * habF * distWeight(d, out.vis);
    out.match = m; out.dist = d; out.value = p.crown[pi] * C.PLANT_ENERGY_MULT * eff * C.PLANT_FOOD_BONUS;
    return wgt;
  }

  function corpseWeight(w, i, ci, out) {
    const a = w.animals, c = w.corpses;
    if (!c.alive[ci]) return 0;
    const m = EV.Feeding.canEatCorpse(w, i, ci, out.edible);
    if (m <= 0) return 0;
    const d = U.dist(a.x[i], a.y[i], c.x[ci], c.y[ci]);
    if (d > out.vis) return 0;
    const eff = digestOf(a, i, c.role[ci] !== 0);
    /* 食腐加成：动物尸体对肉食/杂食的吸引力随消化肉能力上升。
     * 有尸体时，捡尸比追活猎物省掉追击与咬合成本，因此权重更高。 */
    const scav = c.role[ci] !== 0 ? 1 + C.SCAVENGE_MEAT_BONUS * eff : 1;
    const habF = foodHabFactor(w, i, c.hab ? c.hab[ci] : 0);
    const wgt = c.nutrition[ci] * eff * scav * C.CORPSE_BONUS * m * habF * distWeight(d, out.vis);
    out.match = m; out.dist = d; out.value = c.nutrition[ci] * eff * scav;
    return wgt;
  }

  /* 种子是地面上的高能小目标：飞散中的种子抓不到，落地后才能吃。 */
  function seedWeight(w, i, si, out) {
    const a = w.animals, s = w.seeds;
    if (!s || !s.alive[si] || !s.landed[si]) return 0;
    const m = EV.Feeding.canEatSeed(w, i, si);
    if (m <= 0) return 0;
    const d = U.dist(a.x[i], a.y[i], s.x[si], s.y[si]);
    if (d > out.vis) return 0;
    const eff = digestOf(a, i, false);
    const value = s.energy[si] * eff * C.SEED_FOOD_BONUS;
    const habF = foodHabFactor(w, i, s.hab ? s.hab[si] : 0);
    const wgt = value * m * habF * distWeight(d, out.vis);
    out.match = m; out.dist = d; out.value = value;
    return wgt;
  }

  function animalWeight(w, i, j, out) {
    const a = w.animals;
    if (!a.alive[j] || j === i) return 0;
    if (a.frozen[j]) return 0;
    const m = EV.Feeding.canEatAnimal(w, i, j, out.edible);
    if (m <= 0) return 0;
    const d = U.dist(a.x[i], a.y[i], a.x[j], a.y[j]);
    if (d > out.vis) return 0;
    const satR = a.sat[i] / Math.max(1, a.satMax[i]);
    /* 不同种的肉食动物互相捕食会在小种群阶段直接把同类清空；
     * 活体捕食者不作为常规猎物，只有尸体才进入食物竞争。 */
    const preyRole = EV.Species.roleAt(w, 1, j);
    if (preyRole === 2) return 0;
    const hunger = U.clamp(1 - satR, 0, 1);
    const desperate = satR < C.CHASE_DESPERATE_SAT;
    /* 单挑打不过、但附近有同种同伴：允许把这只强猎物放进食物候选，
     * 由行为层先发 PREY 叫声，再由群猎候选决定要不要一起上。
     * 如果没有同伴，仍然走原来的单挑风险闸门，不单独送死。 */
    const packMode = packMateNow && packNeedHelp(w, i, j);
    /* 先估算“这次出击大概能不能成”：连续咬合击杀概率。 */
    const success = huntSuccess(w, i, j);
    /* 受伤预期：还没打先算代价；饿极了才接受更高风险，但不会完全无视反击。 */
    const counterP = EV.Feeding.counterChance(w, i, j);
    const expect = EV.Aging.attack(w, j) * C.DAMAGE_MULT * 0.5 * counterP;
    const hp = a.hp[i];
    const hpR = hp / a.hpMax[i];
    const riskMul = 1 + (desperate ? 0.45 : 0.10) * hunger;
    const t25 = hp * (hpR < 0.5 ? 0.125 : 0.25) * riskMul;
    const t12 = hp * (hpR < 0.5 ? 0.06 : 0.12) * riskMul;
    if (!packMode && expect > t25) return 0;
    let factor = 1;
    if (expect > t12) factor = 0.5;
    const eff = digestOf(a, i, true);
    const meal = a.bodyMass[j] * eff * m * success * factor * C.ANIMAL_ENERGY_MULT;
    const net = meal - huntCost(w, i, d);
    /* 成功率太低时不主动开追；只有真正饿急了才允许“赌一把”。
     * 群猎模式下由 packNeedHelp 判定“单挑打不过”，允许先叫同伴。 */
    if (success < C.HUNT_MIN_SUCCESS && !desperate && !packMode) return 0;
    if (net <= 0 && !desperate && !packMode) return 0;
    /* 捕食者对猎物的选择不是“谁最近就吃谁”：食草动物是常规主食，
     * 杂食者也是食物，只是更容易反击、更难抓。 */
    const preyPref = preyRole === 3 ? U.clamp(C.OMNI_PREY_WEIGHT != null ? C.OMNI_PREY_WEIGHT : 0.38, 0.15, 1) : 1;
    /* 年龄偏好：老年体量大、反抗弱，优先；青壮年最难抓，降权；
     * 幼体好抓但肉少，权重略低于老年。 */
    const fr = EV.Aging.ratio(w, j);
    const agePref = fr > C.AGE_OLD_START ? (C.OLD_PREY_PREF || 1.35)
      : fr < C.AGE_YOUNG_END ? (C.JUV_PREY_PREF || 0.95)
      : (C.PRIME_PREY_PREF || 0.82);
    const value = (net > 0 ? net : Math.max(0.10, meal * 0.55)) * agePref;
    const wgt = value * distWeight(d, out.vis) * (1 + C.HUNGER_PREY_BOOST * hunger) * preyPref *
      (packMode ? 1.45 : 1);
    out.match = m; out.dist = d; out.value = value; out.success = success;
    return wgt;
  }

  function huntSuccess(w, i, j) {
    const a = w.animals;
    const kc = killChance(EV.Aging.attack(w, i), a.hp[j]);
    /* 跨栖息地追捕：同地正常；从沼泽出去、或从外面进沼泽都更难。
     * 身体结构越适应目标栖息地，惩罚越小。 */
    const prefs = {
      footAquatic: a.footAquatic ? a.footAquatic[i] : 0,
      swampAdapt: a.swampAdapt ? a.swampAdapt[i] : 0,
      snowAffinity: a.snowAffinity ? a.snowAffinity[i] : 0,
      rockAdapt: a.rockAdapt ? a.rockAdapt[i] : 0,
      fur: a.fur ? a.fur[i] : 0
    };
    const fromHab = EV.Terrain.habitatAt(w.terrain, a.x[i], a.y[i]);
    const toHab = EV.Terrain.habitatAt(w.terrain, a.x[j], a.y[j]);
    const cross = EV.Terrain.crossHuntFactor(prefs, fromHab, toHab);
    const role = EV.Species.roleAt(w, 1, i);
    const roleMul = role === 2 ? (C.CARN_HUNT_SUCCESS_MULT || 1) : 1;
    /* 捕猎成功率只由咬合能力、猎物当前生命、跨栖息地追击决定；
     * 不再用肉食密度/每只肉食摊到的猎物数直接乘成功率。
     * 竞争留给实际追捕、猎物争夺、空追耗能和饥饿去产生。 */
    return U.clamp(kc * cross * roleMul, 0, 1);
  }

  /* 配偶协同狩猎：雌性交配后跟着雄性走，雄性锁定活猎物时，
   * 同一物种、仍在世的配偶在联动距离内就改咬同一只猎物。 */
  function pairTargetPrey(w, i, vis) {
    const a = w.animals;
    if (a.sex[i] !== 2) return -1;
    const mi = a.spouse[i];
    if (mi < 0 || !a.alive[mi] || a.sex[mi] !== 1) return -1;
    if (!EV.Species.same(w, 1, i, mi)) return -1;
    if (a.intent[mi] !== I.CHASE || a.tType[mi] !== 2) return -1;
    const j = a.tIdx[mi];
    if (j < 0 || !a.alive[j]) return -1;
    if (U.dist(a.x[i], a.y[i], a.x[mi], a.y[mi]) > C.PAIR_HUNT_LINK_DIST) return -1;
    if (U.dist(a.x[i], a.y[i], a.x[j], a.y[j]) > vis * 1.35) return -1;
    if (EV.Feeding.canEatAnimal(w, i, j, 0) <= 0) return -1;
    if (w.stats) w.stats.pairTargetFollows = (w.stats.pairTargetFollows || 0) + 1;
    return j;
  }

  /* 两口咬同一只猎物、且配偶就在附近时的攻击倍率。不是只给雌性，
   * 雄性先咬、雌性跟上也算协同，避免把它写成单向 buff。 */
  function pairHuntMult(w, i, j) {
    const a = w.animals;
    const mi = a.spouse[i];
    if (mi < 0 || !a.alive[mi] || !EV.Species.same(w, 1, i, mi)) return 1;
    if (a.sex[i] === a.sex[mi] || a.sex[i] === 0 || a.sex[mi] === 0) return 1;
    if (U.dist(a.x[i], a.y[i], a.x[mi], a.y[mi]) > C.PAIR_HUNT_LINK_DIST) return 1;
    if (a.intent[mi] === I.CHASE && a.tType[mi] === 2 && a.tIdx[mi] === j) {
      if (w.stats) w.stats.pairBites = (w.stats.pairBites || 0) + 1;
      return 1 + (C.PAIR_HUNT_ATTACK_BONUS || 0);
    }
    return 1;
  }

  /* 同一物种、正在追同一只猎物的同伴数量。
   * excludeSpouse=true 时把配偶留给 pairHuntMult，避免同一对配偶既吃
   * “配偶加成”又吃一次“群猎加成”。 */
  function packAllyCount(w, i, j, excludeSpouse) {
    const a = w.animals;
    if (!w.grids || !w.grids.animals) return 0;
    const row = w.grids.animals;
    const n = EV.Grid.query(row, a.x[i], a.y[i], C.PACK_HUNT_LINK_DIST);
    const buf = row.buf;
    const mi = excludeSpouse ? a.spouse[i] : -1;
    let count = 0;
    for (let k = 0; k < n; k++) {
      const q = buf[k];
      if (q === i || q === mi || !a.alive[q]) continue;
      if (!EV.Species.same(w, 1, q, i)) continue;
      if (a.intent[q] !== I.CHASE || a.tType[q] !== 2 || a.tIdx[q] !== j) continue;
      if (U.dist(a.x[i], a.y[i], a.x[q], a.y[q]) > C.PACK_HUNT_LINK_DIST) continue;
      count++;
    }
    return count;
  }

  /* 附近是否有同种同伴（不要求已经在追）。用于判断“叫了有没有人可能来”，
   * 避免一只完全落单的肉食为了打不过的猎物单独送死。 */
  function packMateCount(w, i) {
    const a = w.animals;
    if (!w.grids || !w.grids.animals) return 0;
    const row = w.grids.animals;
    const n = EV.Grid.query(row, a.x[i], a.y[i], C.PACK_HUNT_JOIN_DIST);
    const buf = row.buf;
    let count = 0;
    for (let k = 0; k < n; k++) {
      const q = buf[k];
      if (q === i || !a.alive[q] || a.frozen[q]) continue;
      if (!EV.Species.same(w, 1, q, i)) continue;
      if (U.dist(a.x[i], a.y[i], a.x[q], a.y[q]) > C.PACK_HUNT_JOIN_DIST) continue;
      /* 只有同样饥饿的同伴才可能响应；饱腹同伴不会加入群猎，
       * 不能算作“叫了有人来”的依据。 */
      const qsat = a.sat[q] / Math.max(1, a.satMax[q]);
      if (qsat >= C.PACK_HUNT_HUNGER) continue;
      count++;
    }
    return count;
  }

  /* 单挑能不能赢：严格按“目标战斗力 < 自身战斗力”判胜。
   * 目标战斗力 >= 自身时，才允许发起/加入群体狩猎。 */
  function packNeedHelp(w, i, j) {
    const a = w.animals;
    if (!a.alive[i] || !a.alive[j]) return false;
    const selfPower = EV.Aging.combatPower(w, i);
    const preyPower = EV.Aging.combatPower(w, j);
    return preyPower >= selfPower * (C.PACK_HUNT_POWER_GATE || 1);
  }

  /* 听到同种“发现活猎物”的叫声后，判断自己要不要加入同一目标。
   * 返回猎物索引 -1 表示不加入。真正的移动目标用猎物的当前坐标，
   * 而不是信号里那个已经过时的坐标。 */
  function packTargetPrey(w, i, heard, satR) {
    const a = w.animals;
    if (!heard || heard.prey == null || heard.prey < 0) return -1;
    /* 事件队列的生存时间：信号已经过期就不要在处理阶段“补做”。 */
    if (heard.until != null && w.time > heard.until) return -1;
    const j = heard.prey;
    if (j === i || !a.alive[j]) return -1;
    if (EV.Species.same(w, 1, j, i)) return -1;
    if (satR >= C.PACK_HUNT_HUNGER) return -1;
    if (EV.Feeding.canEatAnimal(w, i, j, 0) <= 0) return -1;
    if (!packNeedHelp(w, i, j)) return -1;
    if (U.dist(a.x[i], a.y[i], a.x[j], a.y[j]) > C.PACK_HUNT_JOIN_DIST) return -1;
    return j;
  }

  /* 非配偶的同种群猎加成：每多一只同咬目标 +12%，最多 +36%。 */
  function packHuntMult(w, i, j) {
    const n = packAllyCount(w, i, j, true);
    if (n <= 0) return 1;
    if (w.stats) w.stats.packBites = (w.stats.packBites || 0) + 1;
    return 1 + Math.min(C.PACK_HUNT_BONUS_CAP || 0,
      n * (C.PACK_HUNT_ATTACK_BONUS || 0));
  }

  /* 视野内选一个最优食物目标（加权抽样，不是 argmax）。
   * 每个池只查一次网格、只算一次权重：用蓄水池抽样替代“先累计、再重扫抽样”，
   * 避免同一批目标被 canEat/权重函数重复计算三四遍。 */
  const pickIdx = new Int32Array(4);
  const pickVal = new Float32Array(4);
  const pickMatch = new Float32Array(4);
  const pickDist = new Float32Array(4);
  const pickSuccess = new Float32Array(4);
  const pickTot = new Float64Array(4);

  function pickFood(w, i, vis) {
    const a = w.animals, rng = w.rng;
    FOOD.ok = false; FOOD.tIdx = -1; FOOD.success = 0;
    const out = { vis: vis, edible: 0, match: 0, dist: 0, value: 0, success: 0 };
    let n, buf;
    let TP = 0, TC = 0, TA = 0, TS = 0;
    let NP = 0, NC = 0, NA = 0, NS = 0;
    let NCP = 0, NCA = 0, TCP = 0, TCA = 0;
    pickIdx[0] = pickIdx[1] = pickIdx[2] = pickIdx[3] = -1;

    /* 植物与种子先扫：尸体同类相食的稀缺度需要先知道非尸体食物数量。 */
    n = EV.Grid.query(w.grids.plants, a.x[i], a.y[i], vis);
    buf = w.grids.plants.buf;
    for (let k = 0; k < n; k++) {
      const pi = buf[k];
      const wgt = plantWeight(w, i, pi, out);
      if (wgt <= 0) continue;
      out.edible++;
      NP++;
      TP += wgt;
      if (rng.next() * TP < wgt) {
        pickIdx[0] = pi; pickVal[0] = out.value; pickMatch[0] = out.match;
        pickDist[0] = out.dist; pickSuccess[0] = 0;
      }
    }
    if (w.grids.seeds) {
      n = EV.Grid.query(w.grids.seeds, a.x[i], a.y[i], vis);
      buf = w.grids.seeds.buf;
      for (let k = 0; k < n; k++) {
        const si = buf[k];
        const wgt = seedWeight(w, i, si, out);
        if (wgt <= 0) continue;
        out.edible++;
        NS++;
        TS += wgt;
        if (rng.next() * TS < wgt) {
          pickIdx[3] = si; pickVal[3] = out.value; pickMatch[3] = out.match;
          pickDist[3] = out.dist; pickSuccess[3] = 0;
        }
      }
    }
    n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], vis);
    buf = w.grids.animals.buf;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      const wgt = animalWeight(w, i, j, out);
      if (wgt <= 0) continue;
      NA++;
      TA += wgt;
      if (rng.next() * TA < wgt) {
        pickIdx[1] = j; pickVal[1] = out.value; pickMatch[1] = out.match;
        pickDist[1] = out.dist; pickSuccess[1] = out.success;
      }
    }
    n = EV.Grid.query(w.grids.corpses, a.x[i], a.y[i], vis);
    buf = w.grids.corpses.buf;
    for (let k = 0; k < n; k++) {
      const ci = buf[k];
      const wgt = corpseWeight(w, i, ci, out);
      if (wgt <= 0) continue;
      out.edible++;
      NC++;
      TC += wgt;
      if (w.corpses.role[ci] !== 0) { NCA++; TCA += wgt; }
      else { NCP++; TCP += wgt; }
      if (rng.next() * TC < wgt) {
        pickIdx[2] = ci; pickVal[2] = out.value; pickMatch[2] = out.match;
        pickDist[2] = out.dist; pickSuccess[2] = 0;
      }
    }

    /* 有配偶的雌性优先咬雄性已经锁定的那只猎物；权重仍走同一套
     * canEat/收益/风险判定，不吃不动或打不过的猎物不会被硬追。 */
    const pairJ = EV.Species.roleAt(w, 1, i) === 3 ? -1 : pairTargetPrey(w, i, vis);
    if (pairJ >= 0) {
      const pOut = { vis: vis, edible: 0, match: 0, dist: 0, value: 0, success: 0 };
      const pw = animalWeight(w, i, pairJ, pOut);
      if (pw > 0) {
        const d = U.dist(a.x[i], a.y[i], a.x[pairJ], a.y[pairJ]);
        FOOD.ok = true; FOOD.tType = 2; FOOD.tIdx = pairJ;
        FOOD.value = pOut.value; FOOD.match = pOut.match;
        FOOD.dist = d; FOOD.success = pOut.success;
        return FOOD;
      }
    }

    const pTotal = TP + TS, mTotal = TA + TC;
    if (pTotal <= 0 && mTotal <= 0) return FOOD;
    const fr = EV.Species.roleAt(w, 1, i);
    const omniStrong = fr === 3 &&
      Math.abs(a.digestPlant[i] - a.digestMeat[i]) > C.OMNI_DIET_EPS;
    let slot, type;
    if (fr !== 3 || !omniStrong) {
      /* 非杂食沿用原来的四类合并抽样，不额外消耗随机数，避免改变已调好的
       * 食草/肉食轨迹。类别偏好只属于杂食。 */
      const total = pTotal + mTotal;
      let r = rng.next() * total;
      if (r < TP) { slot = 0; type = 1; }
      else if ((r -= TP) < TC) { slot = 2; type = 3; }
      else if ((r -= TC) < TA) { slot = 1; type = 2; }
      else { slot = 3; type = 5; }
    } else {
      const pCat = TP + TS + TCP;
      const mCat = TCA;
      const share = omniCategoryShare(a.digestPlant[i], a.digestMeat[i], NP + NS + NCP, NCA);
      let ps = share.p, ms = share.m;
      if (pCat <= 0) ps = 0;
      if (mCat <= 0) ms = 0;
      if (ps <= 0 && ms <= 0) {
        if (pCat > 0) ps = 1;
        else if (mCat > 0) ms = 1;
        else return FOOD;
      }
      let r = rng.next() * (ps + ms);
      let plantCat = r < ps;
      if (plantCat && pCat <= 0) plantCat = false;
      if (!plantCat && mCat <= 0) plantCat = true;
      if (plantCat) {
        /* 植物类内部按植物、种子、植物尸体各自的总权重定类别；植物尸体
         * 对杂食仍算植物类，不能因为“尸体”两个字就当成肉。 */
        let rr = rng.next() * pCat;
        if (rr < TP) { slot = 0; type = 1; }
        else if ((rr -= TP) < TS) { slot = 3; type = 5; }
        else { slot = 2; type = 3; }
      } else {
        slot = 2; type = 3;
      }
    }
    if (pickIdx[slot] < 0) return FOOD;
    FOOD.ok = true; FOOD.tType = type; FOOD.tIdx = pickIdx[slot];
    FOOD.value = pickVal[slot]; FOOD.match = pickMatch[slot];
    FOOD.dist = pickDist[slot]; FOOD.success = pickSuccess[slot];
    return FOOD;
  }

  function findMate(w, i, vis) {
    const a = w.animals;
    MATE.ok = false; MATE.idx = -1; MATE.range = 0;
    if (!EV.Aging.canBreed(w, i)) return MATE;
    const range = Math.min(C.HERD_RANGE_MAX, Math.max(vis, EV.Aging.scent(w, i) || 0));
    MATE.range = range;
    const n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], range);
    const buf = w.grids.animals.buf;
    let best = -1, bd = Infinity;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j === i || !a.alive[j]) continue;
      if (!EV.Species.canMate(w, 1, i, j)) continue;
      if (a.repro[j] !== 0) continue;
      if (a.sex[i] === 2 && a.sex[j] !== 1) continue;
      if (a.sex[i] === 1 && a.sex[j] !== 2) continue;
      if (a.sex[j] === 0 || a.sex[i] === 0) continue;
      if (a.pregDays[j] > 0) continue;
      const satRj = a.sat[j] / Math.max(1, a.satMax[j]);
      /* 目标也必须真的可交配：冷却中、发情关闭或缺饱腹的个体不再被追着绕。 */
      if (!courtReady(w, j, satRj)) continue;
      const gate = EV.Repro.breedGate(w, j);
      if (a.sat[j] < gate) continue;
      const d = U.dist(a.x[i], a.y[i], a.x[j], a.y[j]);
      if (d < bd) { bd = d; best = j; }
    }
    if (best >= 0) { MATE.ok = true; MATE.idx = best; MATE.dist = bd; }
    return MATE;
  }

  /* 同类被攻击时，按自身战力和群居倾向决定是否去帮忙。
   * 只有“最近的同类正在被异种攻击、攻击者还活着”才成为候选；
   * 自身战力明显不够时直接放弃，不做无收益送死。 */
  function findAllyThreat(w, i, vis, hpR) {
    const a = w.animals;
    const g = EV.Genome.get(w.gstore, a.genome[i]);
    if (!g || g.herding < 0.15) return { idx: -1, score: 0 };
    const range = Math.min(C.ALLY_DEFEND_RANGE, Math.max(vis || 0, EV.Aging.scent(w, i) || 0));
    const n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], range);
    const buf = w.grids.animals.buf;
    let best = -1, bestScore = 0, bx = 0, by = 0;
    for (let k = 0; k < n; k++) {
      const victim = buf[k];
      if (victim === i || !a.alive[victim]) continue;
      if (!EV.Species.same(w, 1, victim, i)) continue;
      if (a.hurt[victim] <= 0) continue;
      const attacker = a.hurtBy[victim];
      if (attacker < 0 || attacker === i || !a.alive[attacker]) continue;
      if (EV.Species.same(w, 1, attacker, i)) continue;
      const d = U.dist(a.x[i], a.y[i], a.x[victim], a.y[victim]);
      if (d > range) continue;
      const attPower = EV.Aging.attack(w, attacker) * a.size[attacker];
      const ownPower = EV.Aging.attack(w, i) * a.size[i];
      const ratio = ownPower / Math.max(1, attPower);
      if (ratio < C.ALLY_DEFEND_MIN_RATIO) continue;
      const score = U.clamp(g.herding, 0, 1) * C.ALLY_DEFEND_SCALE *
        (0.25 + 0.75 * hpR) * Math.min(2, ratio) * (1 - d / Math.max(1, range));
      if (score > bestScore) { bestScore = score; best = attacker; bx = a.x[attacker]; by = a.y[attacker]; }
    }
    return { idx: best, score: bestScore, x: bx, y: by };
  }

  /* 自己是否处于可求偶状态（与“附近有没有配偶”分开判断）。 */
  function courtReady(w, i, satR) {
    const a = w.animals;
    if (!EV.Aging.canBreed(w, i)) return false;
    if (a.repro[i] !== 0 || a.sex[i] === 0) return false;
    if (a.pregDays[i] > 0 || a.heatOff[i] !== 0) return false;
    if (a.reproCd[i] > 0 || a.courtCd[i] > 0) return false;
    if (satR < C.COURT_MIN_SAT) return false;
    /* 必须达到真正的交配饱腹门槛，不能只到 20% 就追着配偶跑：
     * 低于 breedGate 时 tryMate 一定失败，旧逻辑会让它一直绕圈。 */
    const gate = EV.Repro.breedGate(w, i);
    if (a.sat[i] < gate) return false;
    return satR < 0.98;
  }

  /* 求偶信号的目标是否仍然有效：发声者必须还活着、食性相容且当前真的可交配。
   * 物种标签只用于观察，不再作为能否听见/追求的门槛。 */
  function callTargetValid(w, i, call) {
    const a = w.animals;
    const j = call ? call.src : -1;
    if (j < 0 || j === i || !a.alive[j]) return false;
    if (!EV.Species.canMate(w, 1, j, i)) return false;
    const satR = a.sat[j] / Math.max(1, a.satMax[j]);
    return courtReady(w, j, satR);
  }

  /* ---------- 记忆与导航 ---------- */

  function writeFoodMem(w, i, x, y, value) {
    const a = w.animals;
    if (!a.memFoodOk[i] || value > a.memFoodV[i] * 1.05 || w.time - a.memFoodT[i] > 1) {
      a.memFoodX[i] = x; a.memFoodY[i] = y;
      a.memFoodT[i] = w.time; a.memFoodV[i] = value;
      a.memFoodOk[i] = 1;
    }
  }

  /* 食物记忆是否还值得追：只记坐标会出问题——树被啃空、尸体被吃光、
   * 猎物走掉以后，动物仍会反复回到那块空地“守资源”。这里在追随记忆前
   * 用一个小半径复核，四类可吃对象任意一种还在，记忆才算有效。
   * 参数：w 世界；i 个体索引。返回 true 表示记忆点附近仍有可吃的东西。 */
  function memoryFoodAlive(w, i) {
    const a = w.animals;
    const r = C.FOOD_MEM_RECHECK_RADIUS || 120;
    const mx = a.memFoodX[i], my = a.memFoodY[i];
    let n = EV.Grid.query(w.grids.plants, mx, my, r);
    let buf = w.grids.plants.buf;
    for (let k = 0; k < n; k++) {
      if (EV.Feeding.canEatPlant(w, i, buf[k]) > 0) return true;
    }
    n = EV.Grid.query(w.grids.corpses, mx, my, r);
    buf = w.grids.corpses.buf;
    for (let k = 0; k < n; k++) {
      if (EV.Feeding.canEatCorpse(w, i, buf[k], 0) > 0) return true;
    }
    if (w.grids.seeds) {
      n = EV.Grid.query(w.grids.seeds, mx, my, r);
      buf = w.grids.seeds.buf;
      for (let k = 0; k < n; k++) {
        if (EV.Feeding.canEatSeed(w, i, buf[k]) > 0) return true;
      }
    }
    n = EV.Grid.query(w.grids.animals, mx, my, r);
    buf = w.grids.animals.buf;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j !== i && EV.Feeding.canEatAnimal(w, i, j, 0) > 0) return true;
    }
    return false;
  }

  function writeWaterMem(w, i, x, y) {
    const a = w.animals;
    a.memWaterX[i] = x; a.memWaterY[i] = y; a.memWaterT[i] = w.time; a.memWaterOk[i] = 1;
  }

  function writeThreatMem(w, i, x, y) {
    const a = w.animals;
    a.memThreatX[i] = x; a.memThreatY[i] = y; a.memThreatT[i] = w.time; a.memThreatOk[i] = 1;
  }

  /* 同类方向：只吸引同物种个体，不把猎物/捕食者混进来。
   * 返回单位向量和邻居数；没有邻居时返回零向量，由游荡逻辑决定。 */
  function herdingDir(w, i, range) {
    const a = w.animals;
    let vx = 0, vy = 0, count = 0;
    const n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], range);
    const buf = w.grids.animals.buf;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j === i || !a.alive[j]) continue;
      if (!EV.Species.same(w, 1, j, i)) continue;
      const dx = a.x[j] - a.x[i], dy = a.y[j] - a.y[i];
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-3 || d > range) continue;
      const wgt = 1 / (d + 40);
      vx += dx / d * wgt;
      vy += dy / d * wgt;
      count++;
    }
    const len = Math.sqrt(vx * vx + vy * vy);
    if (len < 1e-6) return { x: 0, y: 0, count: 0 };
    return { x: vx / len, y: vy / len, count: count };
  }

  /* 鸟群式群居采样：一次查询同种邻居，同时算出三股力。
   * cohesion：向群体中心靠拢；alignment：与邻居平均朝向一致；
   * separation：进入“个体气泡”后向外推开，避免贴脸。
   * 三力只由 herding 基因放大，不按物种写死；个体随机噪声在调用方叠加。
   * 参数：w 世界；i 个体索引；range 感知/群居半径（像素）。
   * 返回：{x,y} 为质心，{flockX,flockY} 为三力合成方向，count/near/sepCount。 */
  function herdInfo(w, i, range) {
    const a = w.animals;
    let x = 0, y = 0, count = 0, near = 0, sepCount = 0;
    let ax = 0, ay = 0, sx = 0, sy = 0;
    const n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], range);
    const buf = w.grids.animals.buf;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j === i || !a.alive[j]) continue;
      if (!EV.Species.same(w, 1, j, i)) continue;
      const dx = a.x[j] - a.x[i], dy = a.y[j] - a.y[i];
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > range || d < 1e-3) continue;
      x += a.x[j]; y += a.y[j]; count++;
      if (d <= C.HERD_LOCAL_RADIUS) near++;
      /* alignment：邻居当前朝向。朝向是单位向量，直接累加后归一化。 */
      ax += Math.cos(a.dir[j] || 0);
      ay += Math.sin(a.dir[j] || 0);
      /* separation：身体气泡内按“越近越强”的反向推力。 */
      const sepR = (a.r[i] + a.r[j]) * C.FLOCK_SEPARATION_MULT;
      if (d < sepR) {
        const push = (sepR - d) / Math.max(1, sepR);
        sx -= dx / d * push;
        sy -= dy / d * push;
        sepCount++;
      }
    }
    if (!count) return { x: 0, y: 0, count: 0, dist: 0, near: 0, sepCount: 0, flockX: 0, flockY: 0 };
    x /= count; y /= count;
    const dx0 = x - a.x[i], dy0 = y - a.y[i];
    const dist = Math.sqrt(dx0 * dx0 + dy0 * dy0);
    const cohX = dist > 1e-4 ? dx0 / dist : 0;
    const cohY = dist > 1e-4 ? dy0 / dist : 0;
    const alLen = Math.sqrt(ax * ax + ay * ay);
    const alX = alLen > 1e-6 ? ax / alLen : 0;
    const alY = alLen > 1e-6 ? ay / alLen : 0;
    const spLen = Math.sqrt(sx * sx + sy * sy);
    const spX = spLen > 1e-6 ? sx / spLen : 0;
    const spY = spLen > 1e-6 ? sy / spLen : 0;
    /* 拥挤时降低聚合权重，但保留分离：群体因此“聚得近但散得开”。 */
    const crowd = U.clamp((near - C.HERD_LOCAL_MAX) / Math.max(1, C.HERD_LOCAL_MAX), 0, 1);
    const cohW = C.FLOCK_COHESION_WEIGHT * (1 - crowd * 0.65) * (0.55 + 0.45 * U.clamp(dist / Math.max(1, range), 0, 1));
    let fx = cohX * cohW + alX * C.FLOCK_ALIGN_WEIGHT + spX * C.FLOCK_SEPARATION_WEIGHT;
    let fy = cohY * cohW + alY * C.FLOCK_ALIGN_WEIGHT + spY * C.FLOCK_SEPARATION_WEIGHT;
    const fl = Math.sqrt(fx * fx + fy * fy);
    if (fl > 1e-6) { fx /= fl; fy /= fl; }
    return {
      x: x, y: y, count: count, dist: dist, near: near, sepCount: sepCount,
      flockX: fx, flockY: fy, crowd: crowd
    };
  }

  /* 局部拥挤压力：只数“身边有多少只动物”，不区分同类/异类。
   * 食物点会被不同物种一起围住，所以拥挤感按物理密度算，而不是只看同种。
   * 参数：w 世界；i 个体索引；x,y 要评估的位置；radius 统计半径（缺省用配置）。
   * 返回 0~COMFORT_CROWD_WEIGHT：半径内数量未超过 SOFT_MAX 时为 0，
   * 超过后按超出比例线性增加，最高封顶。这个值会加进 comfortStressAt，
   * 再参与 findComfort 的选点，从而让个体从拥挤的资源点迁走。 */
  function crowdStressAt(w, i, x, y, radius) {
    const a = w.animals;
    if (!w.grids || !w.grids.animals) return 0;
    const r = radius || C.COMFORT_CROWD_RADIUS || 110;
    const soft = C.COMFORT_CROWD_SOFT_MAX || 10;
    const n = EV.Grid.query(w.grids.animals, x, y, r);
    const buf = w.grids.animals.buf;
    let count = 0;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j === i || !a.alive[j]) continue;
      const dx = a.x[j] - x, dy = a.y[j] - y;
      if (dx * dx + dy * dy <= r * r) count++;
    }
    if (count <= soft) return 0;
    return (C.COMFORT_CROWD_WEIGHT || 0) *
      U.clamp((count - soft) / Math.max(1, soft), 0, 1);
  }

  /* 某点附近有多少“可吃的东西”，用来判断一片地方是不是食物多。
   * 参数：w 世界；i 个体索引；x,y 评估点；radius 统计半径（数字，px）；
   * role 角色（1 食草 / 2 肉食 / 3 杂食，数字；不传则按个体基因现算）。
   * 返回可吃对象数量（数字）。只做粗粒度计数，不逐项算捕猎成功率；
   * 真正的“能不能吃/值不值得”仍交给 pickFood 的权重函数。 */
  function foodPatchCountAt(w, i, x, y, radius, role) {
    const a = w.animals;
    const roleNow = role == null ? EV.Species.roleAt(w, 1, i) : role;
    const r = radius || C.FOOD_PATCH_RADIUS || 150;
    let count = 0, n, buf;
    if (roleNow === 1 || roleNow === 3) {
      n = EV.Grid.query(w.grids.plants, x, y, r);
      buf = w.grids.plants.buf;
      for (let k = 0; k < n; k++) {
        const pi = buf[k];
        if (w.plants.alive[pi] && w.plants.crown[pi] >= 1) count++;
      }
      if (w.grids.seeds) {
        n = EV.Grid.query(w.grids.seeds, x, y, r);
        buf = w.grids.seeds.buf;
        for (let k = 0; k < n; k++) {
          const si = buf[k];
          if (w.seeds.alive[si] && w.seeds.landed[si]) count++;
        }
      }
    }
    if (roleNow === 2 || roleNow === 3) {
      n = EV.Grid.query(w.grids.animals, x, y, r);
      buf = w.grids.animals.buf;
      for (let k = 0; k < n; k++) {
        const j = buf[k];
        if (j === i || !a.alive[j] || a.frozen[j]) continue;
        if (EV.Species.same(w, 1, i, j)) continue;
        if (EV.Species.roleAt(w, 1, j) === 2) continue;
        count++;
      }
      n = EV.Grid.query(w.grids.corpses, x, y, r);
      buf = w.grids.corpses.buf;
      for (let k = 0; k < n; k++) {
        if (w.corpses.alive[buf[k]]) count++;
      }
    }
    return count;
  }

  /* 某点附近“可食树冠营养”的总量，用来比较草场肥瘦。
   * 参数：w 世界；i 个体；x,y 评估点；radius 统计半径（px，数字）。
   * 返回：可食树冠结构 × 植物能量密度（近似饱腹单位，数字）。
   * 只统计可被该个体取食高度覆盖的植株，不把高不可及的大树算进草场。 */
  /* 统计一片圆形草场：参数 w 世界；i 个体（用于取消化能力和可食高度上限）；
   * x/y 圆心；radius 半径。返回 {sum,cap}：
   * - sum = 半径内当前可食树冠 × 单位树冠能量，即“现在能吃到多少”；
   * - cap = 半径内这些植物长满时的树冠 × 单位树冠能量，即“这片地本来多肥”。
   * 只看 sum 会让一棵大树就抵掉整群一天的口粮，永远不会迁走；
   * 所以要同时看“剩余/潜力”的填充率。 */
  function patchCrownAt(w, i, x, y, radius) {
    const a = w.animals, p = w.plants;
    if (a.digestPlant[i] < C.PLANT_DIET_MIN) return { sum: 0, cap: 0 };
    const r = radius || C.PATCH_SCAN_LOCAL_R || 240;
    const hCap = (a.hCap[i] || 1) * 1.05;
    const n = EV.Grid.query(w.grids.plants, x, y, r);
    const buf = w.grids.plants.buf;
    let sum = 0, cap = 0;
    for (let k = 0; k < n; k++) {
      const pi = buf[k];
      if (!p.alive[pi] || p.h[pi] > hCap) continue;
      cap += (p.crownMax[pi] || 0) * C.PLANT_ENERGY_MULT;
      if (p.crown[pi] >= 1) sum += p.crown[pi] * C.PLANT_ENERGY_MULT;
    }
    return { sum, cap };
  }

  /* 附近草场被啃薄时，向更肥的扇区迁移。
   * 参数：w 世界；i 个体；satR 饱腹比例[0,1]；vis 感知半径（px）。
   * 返回 boolean：true 表示已经把 sweepDir 改成远处肥草场方向，navPoint 直接采用。
   * 不是随机游荡：它只比较 12 个方向的树冠总营养，选“够吃且更近”的那片。 */
  function foragePatchDir(w, i, satR, vis) {
    const a = w.animals;
    if (!a.alive[i]) return false;
    if (w.stats) w.stats.patchChecks = (w.stats.patchChecks || 0) + 1;
    if (satR >= C.PATCH_SCAN_SAT_CEIL) return false;
    if (EV.Species.roleAt(w, 1, i) !== 1) return false;
    if (a.digestPlant[i] < C.PLANT_DIET_MIN) return false;
    if (w.stats) w.stats.patchHungry = (w.stats.patchHungry || 0) + 1;
    /* 一次迁移要扫几百株植物，不能每秒都做；先让普通游荡方向走完一小段。 */
    if (w.time < a.sweepEnd[i] && a.sweepEnd[i] - w.time > 1.2) return false;
    const localR = C.PATCH_SCAN_LOCAL_R || 240;
    const local = patchCrownAt(w, i, a.x[i], a.y[i], localR);
    const need = Math.max(0, a.satMax[i] * C.SATIETY_STOP / 100 - a.sat[i]) /
      Math.max(0.05, a.digestPlant[i]);
    /* 两层判断：
     * 1) 脚下剩余树冠连“一顿的三分之一”都不够 -> 必须走；
     * 2) 剩余/潜力填充率低于阈值 -> 这片草场已经被啃薄，即使还剩几口也换地方。
     * 单看绝对能量会被一棵大树骗住：一株树的树冠够吃很多顿，但整片地其实已经秃了。 */
    const fill = local.cap > 0 ? local.sum / local.cap : 0;
    if (local.sum > 0 && local.sum >= need * 0.35 && fill >= (C.PATCH_LOCAL_FILL_MIN || 0.40)) {
      if (w.stats) w.stats.patchStay = (w.stats.patchStay || 0) + 1;
      return false;
    }
    const scanR = Math.max(440, Math.min(C.PATCH_SCAN_RANGE || 720,
      Math.max((vis || 0) * 2.2, 520)));
    const sectors = Math.max(4, C.PATCH_SCAN_SECTORS || 12);
    const scores = new Array(sectors).fill(0);
    const count = new Array(sectors).fill(0);
    const n = EV.Grid.query(w.grids.plants, a.x[i], a.y[i], scanR);
    const buf = w.grids.plants.buf;
    const p = w.plants;
    if (w.stats) w.stats.patchScans = (w.stats.patchScans || 0) + 1;
    const hCap = (a.hCap[i] || 1) * 1.05;
    for (let k = 0; k < n; k++) {
      const pi = buf[k];
      if (!p.alive[pi] || p.crown[pi] < 1 || p.h[pi] > hCap) continue;
      const dx = p.x[pi] - a.x[i], dy = p.y[pi] - a.y[i];
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-3) continue;
      const sec = Math.min(sectors - 1, Math.floor((U.normAngle(Math.atan2(dy, dx)) / U.TAU) * sectors));
      const wgt = 1 / (1 + d / Math.max(60, C.PATCH_DIST_WEIGHT || 420));
      scores[sec] += p.crown[pi] * C.PLANT_ENERGY_MULT * wgt;
      count[sec]++;
    }
    let best = -1, bestScore = 0;
    for (let k = 0; k < sectors; k++) {
      if (count[k] < 2) continue;
      if (scores[k] > bestScore) { bestScore = scores[k]; best = k; }
    }
    if (best < 0) return false;
    /* 远处斑块要明显更肥才值得走；否则先吃脚下剩下的，避免来回折返。 */
    if (local.sum > 0 && bestScore < local.sum * (C.PATCH_SCAN_GAIN || 1.35)) return false;
    a.sweepDir[i] = U.normAngle((best + 0.5) / sectors * U.TAU);
    a.sweepEnd[i] = w.time + 2.8;
    wanderKind = GK.EXPLORE;
    if (w.stats) w.stats.patchMoves = (w.stats.patchMoves || 0) + 1;
    return true;
  }

  /* 地形舒适度：分数越高越难受。温度只是其中一项；
   * 水坑、沼泽、岩地、雪地即使有适应基因也有基础不适，避免所有生物
   * 因为“这里有食物”永久挤在同一种地形里。 */
  function comfortStressAt(w, i, x, y, crowdOverride) {
    const a = w.animals;
    const fur = U.clamp(a.fur ? a.fur[i] : 0, 0, 1);
    const foot = U.clamp(a.footAquatic ? a.footAquatic[i] : 0, 0, 1);
    const swampAdapt = U.clamp(a.swampAdapt ? a.swampAdapt[i] : 0, 0, 1);
    const rockAdapt = U.clamp(a.rockAdapt ? a.rockAdapt[i] : 0, 0, 1);
    const snowAdapt = Math.max(U.clamp(a.snowAffinity ? a.snowAffinity[i] : 0, 0, 1), fur * 0.85);
    const waterAff = U.clamp(a.waterAffinity ? a.waterAffinity[i] : 0, 0, 1);

    const t = EV.World.temperatureAt(w, x, y);
    const cold = U.clamp((C.TEMP_COLD_START - t) / C.TEMP_COLD_RANGE, 0, 1) *
      (1 - C.FUR_COLD_REDUCE * fur);
    const heat = U.clamp((t - C.TEMP_HEAT_START) / C.TEMP_HEAT_RANGE, 0, 1);
    let stress = cold * 1.35 + heat * 1.10;

    const surf = EV.Terrain.surfaceAt(w.terrain, x, y);
    stress += surf.water * Math.max(0, (C.COMFORT_WATER_BASE * (1 - C.COMFORT_WATER_RELIEF * foot) +
      C.COMFORT_WATER_UNFIT * (1 - foot)) - C.COMFORT_WATER_AFF * waterAff);
    stress += surf.swamp * (C.COMFORT_SWAMP_BASE * (1 - C.COMFORT_SWAMP_RELIEF * swampAdapt) +
      C.COMFORT_SWAMP_UNFIT * (1 - swampAdapt));
    stress += surf.rock * (C.COMFORT_ROCK_BASE + C.COMFORT_ROCK_UNFIT * (1 - rockAdapt));
    stress += surf.snow * (C.COMFORT_SNOW_BASE + C.COMFORT_SNOW_UNFIT * (1 - snowAdapt));
    /* 当前危险感是即时负面状态；不把它当作“去哪里”的长期目标，只压低原地舒适。 */
    stress += U.clamp(a.danger ? a.danger[i] : 0, 0, 1) * C.COMFORT_DANGER_WEIGHT;
    /* 周围动物太多也会难受：拥挤点即使食物充足，也不会被一直守死。
     * 该压力同时作用于当前点和 findComfort 的候选点，所以动物会主动
     * 比较“哪里没那么挤”，而不是只在原地小幅绕圈。
     * crowdOverride 用于当前点已经算过一次拥挤压力时避免重复查询网格。 */
    stress += crowdOverride === undefined ? crowdStressAt(w, i, x, y) : crowdOverride;
    return stress;
  }

  /* 在当前点附近找更舒适的地形/温度。只做局部探测，不跨全图迁徙；
   * 返回 null 表示原地已经够舒服，或者附近没有明显更好的点。
   * 关键：不能只探 1000px 外圈。湖心到岸往往只有一两百像素，只探外圈会
   * 全部落在水里，动物就会一直“知道不舒服但不往岸边走”。这里按近到远
   * 分圈采样，先找最近的可改善点。 */
  function findComfort(w, i) {
    const a = w.animals;
    const here = comfortStressAt(w, i, a.x[i], a.y[i]);
    if (here <= C.COMFORT_SEEK_ONSET) return null;
    const hereSurf = EV.Terrain.surfaceAt(w.terrain, a.x[i], a.y[i]);
    /* 陆生脚形已经泡在水里：目标必须是真正离开水面。否则“水面上稍微
     * 凉一点”的点会被判成更舒适，个体就会从北岸掉头游回湖心。 */
    const needDry = hereSurf.water > 0.4 && (a.footAquatic ? a.footAquatic[i] : 0) < 0.55;
    let bx = a.x[i], by = a.y[i], best = here, bestScore = here;
    /* 已经选定舒适目标时保留原方向：湖心到四面岸线等距，若每秒重算，
     * 候选会在“北上/南下”之间反复翻转，个体就原地打转。只有新目标
     * 明显更近或更舒服时才替换。 */
    if (a.goalKind[i] === GK.COMFORT) {
      const kx = a.tx[i], ky = a.ty[i];
      const keepDry = !needDry || EV.Terrain.surfaceAt(w.terrain, kx, ky).water <= 0.2;
      if (keepDry && kx > 2 && ky > 2 && kx < w.width - 2 && ky < w.height - 2) {
        const d = U.dist(a.x[i], a.y[i], kx, ky);
        const score = comfortStressAt(w, i, kx, ky) + d * C.COMFORT_DIST_COST;
        if (score < bestScore) {
          bestScore = score; best = score - d * C.COMFORT_DIST_COST;
          bx = kx; by = ky;
        }
      }
    }
    /* 在水里时先算最近岸线。大湖半径可能超过 1000px，只靠环形采样会
     * 找不到陆地，个体就会一直在水里“游荡”。岸线点仍参与舒适度评分，
     * 冷/热/岩石岸不如另一侧时不会被硬选中。 */
    const shore = EV.Terrain.shorePoint(w.terrain, a.x[i], a.y[i], a.r[i], SHORE_OUT);
    if (shore && !EV.Terrain.blockedAt(w.terrain, shore.x, shore.y, a.r[i] + 2)) {
      const d = U.dist(a.x[i], a.y[i], shore.x, shore.y);
      const score = comfortStressAt(w, i, shore.x, shore.y) + d * C.COMFORT_DIST_COST;
      if (score < bestScore) {
        bestScore = score; best = score - d * C.COMFORT_DIST_COST;
        bx = shore.x; by = shore.y;
      }
    }
    const radii = [0.10, 0.22, 0.38, 0.58, 0.80, 1.0];
    for (let r = 0; r < radii.length; r++) {
      const dist = C.COMFORT_PROBE * radii[r];
      for (let k = 0; k < 8; k++) {
        const ang = k / 8 * Math.PI * 2 + (i % 9) * 0.13;
        const x = U.clamp(a.x[i] + Math.cos(ang) * dist, a.r[i] + 2, w.width - a.r[i] - 2);
        const y = U.clamp(a.y[i] + Math.sin(ang) * dist, a.r[i] + 2, w.height - a.r[i] - 2);
        if (EV.Terrain.blockedAt(w.terrain, x, y, a.r[i] + 2)) continue;
        if (needDry && EV.Terrain.surfaceAt(w.terrain, x, y).water > 0.2) continue;
        const score = comfortStressAt(w, i, x, y) + dist * C.COMFORT_DIST_COST;
        if (score < bestScore) { bestScore = score; best = score - dist * C.COMFORT_DIST_COST; bx = x; by = y; }
      }
      /* 找到足够舒服的近点就停，不必把 6 圈全部扫完。 */
      if (here - best >= C.COMFORT_GAIN_MIN * 1.5 && best <= C.COMFORT_SEEK_ONSET) break;
    }
    const gain = here - best;
    if (gain < C.COMFORT_GAIN_MIN) return null;
    return { x: bx, y: by, dist: U.dist(a.x[i], a.y[i], bx, by), gain: gain,
      here: here, there: best };
  }


  function isParentIdx(w, i, j) {
    if (j < 0) return false;
    const a = w.animals;
    return a.parentA[i] === j || a.parentB[i] === j;
  }

  /* 群居跟随的锚点：幼体优先跟随仍在世的真父母；成年有配偶时优先跟随配偶
   * （默认雌性跟雄性）。过了幼体窗口、也没有配偶，就自己活动。 */
  function socialAnchor(w, i) {
    const a = w.animals;
    const juv = a.age[i] < (a.juvDays[i] || 0) * (C.FAMILY_FOLLOW_AGE_MULT || 1.25);
    if (juv) {
      const pA0 = a.parentA[i], pB0 = a.parentB[i];
      const kin = [];
      if (pA0 >= 0 && a.alive[pA0]) kin.push(pA0);
      if (pB0 >= 0 && a.alive[pB0]) kin.push(pB0);
      if (kin.length) {
        let kx = 0, ky = 0;
        for (const j of kin) { kx += a.x[j]; ky += a.y[j]; }
        kx /= kin.length; ky /= kin.length;
        return { idx: kin.length === 1 ? kin[0] : -1, kind: 'parent',
          x: kx, y: ky, parents: kin.length };
      }
      return null;
    }
    const spouse = a.spouse[i];
    if (spouse >= 0 && a.alive[spouse] && EV.Species.same(w, 1, spouse, i)) {
      if (a.sex[i] === 2 && a.sex[spouse] === 1) {
        return { idx: spouse, kind: 'spouse', x: a.x[spouse], y: a.y[spouse] };
      }
    }
    return null;
  }

  /* 鸟群式跟随方向：靠近到舒适距离就停，太近则反向分离，不会贴死。
   * 返回单位向量、锚点距离与锚点类型。 */
  function socialAnchorDir(w, i, range) {
    const a = w.animals;
    const anchor = socialAnchor(w, i);
    if (!anchor) return { x: 0, y: 0, count: 0, dist: 0, kind: '' };
    const dx = anchor.x - a.x[i], dy = anchor.y - a.y[i];
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < 1e-4 || d > range) return { x: 0, y: 0, count: 0, dist: d, kind: anchor.kind };
    const minD = C.FOLLOW_MIN_DIST;
    const sign = d < minD ? -1 : 1;
    return { x: dx / d * sign, y: dy / d * sign, count: 1, dist: d, kind: anchor.kind };
  }

  /* 吃饱后的游荡：不设固定目标，按周围可食目标的密度给一个短时方向。
   * 有食物时以食物为方向；附近没食物时先去记住的食物点，再找不到才跟随
   * 父母/配偶或随机游荡。食物目标始终优先于群居跟随。 */
  function wanderFoodDir(w, i, vis) {
    const a = w.animals, rng = w.rng;
    const g = EV.Genome.get(w.gstore, a.genome[i]);
    const satR = a.sat[i] / Math.max(1, a.satMax[i]);
    wanderKind = GK.EXPLORE;
    /* 幼体先跟住父母：离得太远时，食物吸引力暂时让位；
     * 靠近到 FAMILY_FOLLOW_FAR 以内后，允许自己找食、自己追小猎物。 */
    if (a.age[i] < (a.juvDays[i] || 0) * (C.FAMILY_FOLLOW_AGE_MULT || 1.25)) {
      const kin = socialAnchor(w, i);
      if (kin) {
        const kdx = kin.x - a.x[i], kdy = kin.y - a.y[i];
        const kd = Math.sqrt(kdx * kdx + kdy * kdy);
        if (kd > C.FAMILY_FOLLOW_FAR) {
          a.sweepDir[i] = U.normAngle(Math.atan2(kdy, kdx) + rng.gauss() * 0.08);
          a.sweepEnd[i] = w.time + rng.range(0.8, 1.6);
          wanderKind = GK.HERD;
          return true;
        }
      }
    }
    const herd = herdInfo(w, i, Math.min(C.HERD_ATTRACT_RANGE, Math.max(120, vis || 0)));
    /* 脚下草场已经被啃薄：先按树冠营养找下一片，再考虑群居/随机游荡。
     * 这一步只改方向，不直接提交食物目标，避免长途迁移时绕过危险检查。 */
    if (foragePatchDir(w, i, satR, vis)) return true;
    const R = Math.max(80, Math.min(240, vis || 0));
    let vx = 0, vy = 0, total = 0;
    let bestScore = 0, bestX = 0, bestY = 0;
    const add = (x, y, val) => {
      const dx = x - a.x[i], dy = y - a.y[i];
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-3) return;
      const score = Math.max(0.01, val) / (d + 30);
      const wgt = score;
      vx += dx / d * wgt;
      vy += dy / d * wgt;
      total += wgt;
      if (score > bestScore) { bestScore = score; bestX = x; bestY = y; }
    };

    let n = EV.Grid.query(w.grids.plants, a.x[i], a.y[i], R);
    let buf = w.grids.plants.buf;
    for (let k = 0; k < n; k++) {
      const pi = buf[k];
      if (EV.Feeding.canEatPlant(w, i, pi) > 0) add(w.plants.x[pi], w.plants.y[pi], w.plants.crown[pi] * C.PLANT_ENERGY_MULT);
    }
    n = EV.Grid.query(w.grids.corpses, a.x[i], a.y[i], R);
    buf = w.grids.corpses.buf;
    for (let k = 0; k < n; k++) {
      const ci = buf[k];
      if (EV.Feeding.canEatCorpse(w, i, ci, 0) > 0) add(w.corpses.x[ci], w.corpses.y[ci], w.corpses.nutrition[ci]);
    }
    n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], R);
    buf = w.grids.animals.buf;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j === i) continue;
      if (EV.Feeding.canEatAnimal(w, i, j, 0) > 0) add(a.x[j], a.y[j], Math.min(60, a.bodyMass[j]));
    }
    if (w.grids.seeds) {
      n = EV.Grid.query(w.grids.seeds, a.x[i], a.y[i], R);
      buf = w.grids.seeds.buf;
      for (let k = 0; k < n; k++) {
        const si = buf[k];
        if (EV.Feeding.canEatSeed(w, i, si) > 0) add(w.seeds.x[si], w.seeds.y[si], w.seeds.energy[si]);
      }
    }

    a.tType[i] = 0; a.tIdx[i] = -1;

    /* 群居吸引：饱腹尚可时，鸟群式三力（聚合/同向/分离）会压过零散食物方向；
     * 很饿时仍以食物优先，避免为了跟队而饿死。近处过密不再整体关闭群居，
     * 而是靠 separation 把个体推出气泡，让群体保持“靠近但不贴脸”。 */
    const herdGene = g ? U.clamp(g.herding, 0, 1) : 0;
    if (herd.count >= C.HERD_MIN_COUNT && herdGene > C.FLOCK_MIN_GENE) {
      const hx = herd.flockX, hy = herd.flockY;
      if (hx !== 0 || hy !== 0) {
        const hungry = satR < C.HUNGER_SAT;
        const strength = herdGene * C.HERD_WEIGHT * (satR >= C.HERD_SAT_GATE ? 2.2 : 1.0);
        if (!hungry || total <= 0.01) {
          const blend = total > 0.01 ? U.clamp(0.30 + strength * 0.42, 0.30, 0.90) : 1;
          if (total > 0.01) {
            const fl = Math.sqrt(vx * vx + vy * vy) || 1;
            vx = (vx / fl) * (1 - blend) + hx * blend;
            vy = (vy / fl) * (1 - blend) + hy * blend;
          } else { vx = hx; vy = hy; total = 1; }
          total = Math.max(total, 1);
        }
      }
    }

    if (total > 0.01) {
      const fl = Math.sqrt(vx * vx + vy * vy);
      if (fl > 1e-6) { vx /= fl; vy /= fl; }
      /* 发现食物后记住位置，并通知可听见的同类。 */
      if (bestScore > 0) {
        writeFoodMem(w, i, bestX, bestY, bestScore);
        if (EV.Communication) EV.Communication.emit(w, i, EV.Communication.FOOD, bestX, bestY);
      }
    } else {
      /* 附近没食物：先去记得的食物点；没有记忆才进入社交跟随。
       * 追随前复核记忆点是否还有食物，避免动物被旧记忆拉回被啃空的树。 */
      const memAge = a.memFoodOk[i] ? w.time - a.memFoodT[i] : Infinity;
      if (a.memFoodOk[i] && memAge < C.FOOD_MEMORY_DAYS * C.DAY) {
        if (memoryFoodAlive(w, i)) {
          const dx = a.memFoodX[i] - a.x[i], dy = a.memFoodY[i] - a.y[i];
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d > 1e-3) { vx = dx / d; vy = dy / d; total = 1; }
        } else {
          /* 记忆点已经空了：清掉，后续走社交/随机探索，而不是原地守旧点。 */
          a.memFoodOk[i] = 0;
        }
      } else if (a.memFoodOk[i]) {
        a.memFoodOk[i] = 0;
      }
      if (total <= 0.01) {
        const range = Math.min(C.HERD_RANGE_MAX, Math.max(vis || 0, EV.Aging.scent(w, i) || 0));
        const anchor = socialAnchorDir(w, i, range);
        const followP = g ? U.clamp(g.herding * C.FOLLOW_PROB_MAX, 0, 1) : 0;
        if (anchor.count > 0 && (anchor.dist < C.FOLLOW_MIN_DIST * 0.8 || rng.next() < followP)) {
          vx = anchor.x; vy = anchor.y; total = 1; wanderKind = GK.HERD;
        }
      }
    }

    if (total > 0.01 && (vx !== 0 || vy !== 0)) {
      a.sweepDir[i] = U.normAngle(Math.atan2(vy, vx) + rng.gauss() * 0.12);
    } else {
      a.sweepDir[i] = rng.range(0, U.TAU);
    }
    a.sweepEnd[i] = w.time + rng.range(1.0, 2.4);
    return total > 0.01;
  }

  /* 把“想往哪边走”落成一个具体目的地。游荡不再只保存 sweepDir 向量：
   * 选点后提交 GOAL_WANDER_MIN~MAX 距离处的一个点，执行器沿这个点走，
   * 下一次决策只在到达/超时/卡住/出现明显更好目标时才换点。 */
  function navPoint(w, i, vis) {
    const a = w.animals;
    if (a.goalKind[i] && goalUsable(w, i)) return true;
    const wtrR = a.water[i] / Math.max(1, a.wMax[i]);
    if (wtrR < C.WATER_SEEK) {
      const p = EV.Terrain.nearestPuddle(w.terrain, a.x[i], a.y[i]);
      if (p) {
        setPointGoal(w, i, GK.DRINK, p.x, p.y, 0.4);
        return true;
      }
    }
    wanderFoodDir(w, i, vis);
    const foot = U.clamp(a.footAquatic ? a.footAquatic[i] : 0, 0, 1);
    let dir = a.sweepDir[i];
    let x = a.x[i], y = a.y[i];
    const dist = w.rng.range(C.GOAL_WANDER_MIN, C.GOAL_WANDER_MAX);
    let found = false;
    for (let k = 0; k < 8; k++) {
      const px = U.clamp(a.x[i] + Math.cos(dir) * dist, a.r[i] + 2, w.width - a.r[i] - 2);
      const py = U.clamp(a.y[i] + Math.sin(dir) * dist, a.r[i] + 2, w.height - a.r[i] - 2);
      if (!EV.Terrain.blockedAt(w.terrain, px, py, a.r[i] + 2)) {
        const surf = EV.Terrain.surfaceAt(w.terrain, px, py);
        /* 陆生个体不要把“探索点”选进深水；喜欢水的个体不受此限制。 */
        if (!(surf.water > 0.55 && foot < 0.35)) { x = px; y = py; found = true; break; }
      }
      dir = U.normAngle(dir + (k % 2 ? -1 : 1) * (0.55 + k * 0.08));
      a.sweepDir[i] = dir;
    }
    if (!found) {
      x = a.x[i] + Math.cos(a.dir[i]) * 32;
      y = a.y[i] + Math.sin(a.dir[i]) * 32;
    }
    setPointGoal(w, i, wanderKind, x, y, 0.4);
    return true;
  }

  /* ---------- 决策 ---------- */

  /* 当前摄食目标还有没有可吃的东西。植物看树冠是否还在门槛以上，
   * 尸体看营养，种子看是否落地且还有储能。用于清掉“对着空壳做进食动作”。 */
  function feedTargetOk(w, i) {
    const a = w.animals;
    const t = a.tType[i], idx = a.tIdx[i];
    if (t === 1) {
      const p = w.plants;
      return idx >= 0 && p.alive[idx] &&
        !(a.avoidPlant[i] === idx + 1 && w.time < a.avoidUntil[i]) &&
        p.crown[idx] >= Math.max(C.FEED_SWITCH_MIN, p.crownMax[idx] * C.FEED_SWITCH_CROWN);
    }
    if (t === 3) {
      const c = w.corpses;
      return idx >= 0 && c.alive[idx] && c.nutrition[idx] > 0;
    }
    if (t === 5) {
      const s = w.seeds;
      return !!s && idx >= 0 && s.alive[idx] && s.landed[idx] && s.energy[idx] > 0;
    }
    return false;
  }

  /* 目标承诺时长：不同需求给不同的“耐心”。
   * 舒适迁徙/探索需要走一段距离，允许 10~22 秒；逃跑/饮水/捕食则
   * 以需求是否解除为准，时间只用于兜底，避免旧目标永久不失效。 */
  function goalTTL(kind) {
    if (kind === GK.COMFORT) return C.GOAL_TTL_COMFORT;
    if (kind === GK.EXPLORE) return C.GOAL_TTL_EXPLORE;
    if (kind === GK.HERD) return C.GOAL_TTL_HERD;
    if (kind === GK.FOOD) return C.GOAL_TTL_FOOD;
    if (kind === GK.HUNT) return C.GOAL_TTL_HUNT;
    if (kind === GK.DRINK) return C.GOAL_TTL_DRINK;
    if (kind === GK.FLEE) return C.GOAL_TTL_FLEE;
    if (kind === GK.MATE) return C.GOAL_TTL_MATE;
    return C.GOAL_TTL_DEFAULT;
  }

  function defaultGoalKind(intent, tt) {
    if (intent === I.FEED) return GK.FOOD;
    if (intent === I.DRINK) return GK.DRINK;
    if (intent === I.CHASE) return GK.HUNT;
    if (intent === I.COUNTER) return GK.COUNTER;
    if (intent === I.FLEE) return GK.FLEE;
    if (intent === I.COURT || intent === I.MATE) return GK.MATE;
    if (intent === I.GUARD) return GK.GUARD;
    if (intent === I.REST) return GK.REST;
    if (intent === I.WANDER && tt === 4) return GK.EXPLORE;
    return GK.NONE;
  }

  /* 登记/刷新一个承诺目标。目的地统一写在 tx/ty；tType/tIdx 只负责
   * “目标是不是一个活物/物体”。执行器只读这份承诺，不再自己随机改向。 */
  function commitGoal(w, i, kind, score) {
    const a = w.animals;
    a.goalKind[i] = kind;
    a.goalT[i] = w.time;
    a.goalUntil[i] = w.time + goalTTL(kind);
    a.goalScore[i] = Math.max(0, score || 0);
    a.goalStuck[i] = 0;
    a.goalFail[i] = 0;
    a.goalDone[i] = 0;
    a.goalSide[i] = 1;
  }

  function clearGoal(w, i) {
    const a = w.animals;
    a.goalKind[i] = GK.NONE;
    a.goalT[i] = w.time;
    a.goalUntil[i] = 0;
    a.goalScore[i] = 0;
    a.goalStuck[i] = 0;
    a.goalDone[i] = 0;
    a.goalFail[i] = 0;
    a.tType[i] = 0; a.tIdx[i] = -1;
  }

  /* 纯坐标目的地：游荡、舒适、群居、听来的食物方向都走这里。
   * 会先做边界/障碍校验；落点被岩石/水外挡住时退化为当前位置，
   * 下一次决策会重新选点，不会把动物顶在墙上。 */
  function setPointGoal(w, i, kind, x, y, score) {
    const a = w.animals;
    const px = U.clamp(x, a.r[i] + 2, w.width - a.r[i] - 2);
    const py = U.clamp(y, a.r[i] + 2, w.height - a.r[i] - 2);
    a.tType[i] = 4; a.tIdx[i] = -1;
    a.tx[i] = px; a.ty[i] = py;
    commitGoal(w, i, kind, score);
    return { x: px, y: py };
  }

  /* 当前目标是否仍然有效：对象目标看存活/可食，坐标目标看是否到达、
   * 是否超时。返回 false 时允许行为层在下一次决策换目标。 */
  function goalUsable(w, i) {
    const a = w.animals;
    const k = a.goalKind[i];
    if (!k || a.goalDone[i]) return false;
    /* 所有承诺都受 TTL 约束：逃跑/饮水也不例外。到期后允许下一次决策
     * 重新评估同一种需求；如果危险/口渴还在，会马上重新提交新的目标，
     * 而不是让旧目标永久挂在队列里。 */
    if (a.goalUntil[i] > 0 && w.time > a.goalUntil[i]) return false;
    const t = a.tType[i], idx = a.tIdx[i];
    if (t === 1) return idx >= 0 && w.plants.alive[idx] && w.plants.crown[idx] > 0;
    if (t === 2) return idx >= 0 && w.animals.alive[idx] && idx !== i;
    if (t === 3) return idx >= 0 && w.corpses.alive[idx] && w.corpses.nutrition[idx] > 0;
    if (t === 5) return !!w.seeds && idx >= 0 && w.seeds.alive[idx] && w.seeds.landed[idx];
    if (t === 4) return a.tx[i] >= 0 && a.ty[i] >= 0;
    return true;
  }

  /* 放弃当前目标。只清空承诺，不随机改朝向；执行器会在下一次决策前
   * 保持原方向短暂滑行，避免“目标一放弃就原地掉头”。 */
  function abandonGoal(w, i) {
    const a = w.animals;
    a.goalFail[i] = Math.min(255, a.goalFail[i] + 1);
    clearGoal(w, i);
  }

  /* 执行器会写入 goalStuck，但“要不要放弃”必须由行为层判断。
   * 这样随机掉头不再发生在移动层：目标仍然值得去时只换绕障方向；
   * 真正失效、超时或连续多次无法靠近时才清空承诺。 */
  function handleGoalStatus(w, i) {
    const a = w.animals;
    if (a.goalDone[i] && a.intent[i] === I.WANDER) {
      clearGoal(w, i);
      return;
    }
    if (a.goalKind[i] && a.intent[i] === I.WANDER && !goalUsable(w, i)) {
      clearGoal(w, i);
      return;
    }
    if (!a.goalStuck[i] || a.goalStuck[i] < C.GOAL_STUCK_LIMIT) return;
    const kind = a.goalKind[i];
    if (!kind || !goalUsable(w, i)) {
      abandonGoal(w, i);
      return;
    }
    if (kind === GK.COMFORT) {
      const here = comfortStressAt(w, i, a.x[i], a.y[i]);
      const there = comfortStressAt(w, i, a.tx[i], a.ty[i]);
      /* 岸/舒适点确实还能明显改善压力：保留目标，换一侧绕障。 */
      if (here - there >= C.GOAL_COMFORT_KEEP) {
        a.goalStuck[i] = 0;
        a.goalSide[i] = -a.goalSide[i] || 1;
        a.detourT[i] = 0;
        return;
      }
      abandonGoal(w, i);
      return;
    }
    /* 保命、饮水、已经锁定的猎物/配偶：只要目标还有效就继续绕路，
     * 不因为一时被石头/水草挡住就丢掉目标。 */
    if (kind === GK.FLEE || kind === GK.DRINK || kind === GK.HUNT ||
      kind === GK.FOOD || kind === GK.MATE || kind === GK.COUNTER) {
      a.goalStuck[i] = 0;
      a.goalSide[i] = -a.goalSide[i] || 1;
      a.detourT[i] = 0;
      return;
    }
    abandonGoal(w, i);
  }

  /* 同一次抽样里出现新候选时，判断旧目标是否值得放弃。
   * 这是“随机动作不能随便覆盖目的地”的核心：同类型目标必须明显更好，
   * 跨类型目标则要求需求优先级有明显提升，或效用高出一大截。 */
  function goalReplaceAllowed(w, i, nextKind, nx, ny, nextU) {
    const a = w.animals;
    const oldKind = a.goalKind[i];
    if (!oldKind || a.goalDone[i] || w.time > a.goalUntil[i]) return true;
    const oldD = U.dist(a.x[i], a.y[i], a.tx[i], a.ty[i]);
    const newD = U.dist(a.x[i], a.y[i], nx, ny);
    /* 新旧点几乎重合：视为同一个目的地，保留原承诺，避免坐标抖动。 */
    if (U.dist(a.tx[i], a.ty[i], nx, ny) < C.GOAL_SWITCH_DIST &&
      nextU <= a.goalScore[i] + C.GOAL_SWITCH_GAIN) return false;
    if (nextKind === oldKind) {
      /* 同类型且新点并不更近，效用又没明显更高 -> 继续去原目标。 */
      if (newD >= oldD * 0.92 &&
        nextU <= a.goalScore[i] * (1 + C.GOAL_SWITCH_GAIN) + C.GOAL_SWITCH_MIN) return false;
      return nextU > a.goalScore[i] * (1 + C.GOAL_SWITCH_GAIN) + C.GOAL_SWITCH_MIN;
    }
    const priJump = (GKPRI[nextKind] || 0) - (GKPRI[oldKind] || 0);
    if (priJump >= 1.0 && nextU >= a.goalScore[i] - C.GOAL_SWITCH_MIN) return true;
    return nextU > a.goalScore[i] * (1 + C.GOAL_SWITCH_GAIN) + C.GOAL_SWITCH_MIN;
  }

  function setIntent(w, i, intent, tType, tIdx, tx, ty, u, goalKind) {
    const a = w.animals;
    const wasFlee = a.intent[i] === I.FLEE;
    const prevTType = a.tType[i], prevTIdx = a.tIdx[i];
    const sameFeedTarget = intent === I.FEED && a.intent[i] === I.FEED &&
      tType === prevTType && tIdx === prevTIdx;
    /* 换到一棵新树/新尸体时，进食倒计时要从 0 开始；
     * 不继承上一口的剩余时间，否则刚接触新目标圆环就显示一大截。 */
    if (intent === I.FEED && !sameFeedTarget) {
      a.eatT[i] = 0; a.eatMax[i] = 0; a.biteCd[i] = 0;
    }
    a.prevIntent[i] = a.intent[i];
    if (a.intent[i] !== intent) a.holdDecs[i] = Math.max(a.holdDecs[i], holdForIntent(intent));
    a.intent[i] = intent;
    a.tType[i] = tType; a.tIdx[i] = tIdx;
    a.tx[i] = tx; a.ty[i] = ty;
    a.uCur[i] = u;
    a.residence[i] = 0;
    /* 所有意图都登记承诺目标；纯 WANDER 先不登记，等 navPoint/候选
     * 生成具体点后再登记，避免留下 (0,0) 的假目的地。 */
    const kind = goalKind == null ? defaultGoalKind(intent, tType) : goalKind;
    if (kind === GK.NONE) {
      a.goalKind[i] = GK.NONE;
      a.goalUntil[i] = 0;
      a.goalScore[i] = 0;
      a.goalStuck[i] = 0;
      a.goalDone[i] = 0;
    } else {
      commitGoal(w, i, kind, u);
    }
    if (intent === I.FLEE && !wasFlee) {
      /* 每次逃跑记录起点与开始时间：逃脱判定用“跑离起点多远 + 跑了多久”，
       * 不再依赖一个永不失效的旧目标点。 */
      a.fleeStart[i] = w.time;
      a.fleeX[i] = a.x[i];
      a.fleeY[i] = a.y[i];
    } else if (intent !== I.FLEE && wasFlee) {
      a.fleeStart[i] = 0;
    }
    if ((intent === I.CHASE || intent === I.COUNTER) && tType === 2 && tIdx >= 0) {
      if (a.chaseIdx[i] !== tIdx || intent === I.COUNTER) {
        a.chaseIdx[i] = tIdx;
        a.chaseStart[i] = w.time;
        a.chaseLastD[i] = U.dist(a.x[i], a.y[i], a.tx[i], a.ty[i]);
        a.chaseHit[i] = 0;       // 新目标/反击：追咬锁定标记清零
      }
    } else if (intent !== I.CHASE && intent !== I.COUNTER) {
      a.chaseIdx[i] = -1;
    }
    if (intent !== I.FEED && intent !== I.CHASE) {
      a.biteCd[i] = 0;
      a.eatT[i] = 0;
    }
  }

  /* ---------- 主任务槽 ---------- */
  /* 当前阶段最重要的一件事先放在 major 槽里；饮水、捕食、逃逸、反击等
   * 临时任务可以插队，但任务完成/中断后回到这里。这样“求偶路上渴了先喝水，
   * 喝完继续求偶”不会因为执行了一次饮水就丢掉原来的求偶目标。 */
  function clearMajor(w, i) {
    const a = w.animals;
    a.majorOn[i] = 0;
    a.majorIntent[i] = I.WANDER;
    a.majorTType[i] = 0;
    a.majorTIdx[i] = -1;
    a.majorX[i] = 0; a.majorY[i] = 0;
    a.majorUntil[i] = 0;
    a.majorScore[i] = 0;
  }

  function setMajor(w, i, intent, tType, tIdx, x, y, score, until) {
    const a = w.animals;
    a.majorOn[i] = 1;
    a.majorIntent[i] = intent;
    a.majorTType[i] = tType;
    a.majorTIdx[i] = tIdx;
    a.majorX[i] = x || 0; a.majorY[i] = y || 0;
    a.majorUntil[i] = until || 0;
    a.majorScore[i] = score || 1;
  }

  function majorTargetOk(w, i) {
    const a = w.animals;
    const tt = a.majorTType[i], ti = a.majorTIdx[i];
    if (tt === 0) return a.majorIntent[i] === I.MATE; // 求偶主任务允许暂时没有目标，先搜索/发声
    if (tt === 1) return ti >= 0 && w.plants.alive[ti] && w.plants.crown[ti] > 0;
    if (tt === 2) {
      if (ti < 0 || !a.alive[ti] || ti === i) return false;
      if (a.majorIntent[i] === I.MATE) {
        const satR = a.sat[ti] / Math.max(1, a.satMax[ti]);
        return courtReady(w, ti, satR);
      }
      return true;
    }
    if (tt === 3) return ti >= 0 && w.corpses.alive[ti] && w.corpses.nutrition[ti] > 0;
    if (tt === 5) return !!w.seeds && ti >= 0 && w.seeds.alive[ti] && w.seeds.landed[ti];
    if (tt === 4) return w.time <= a.majorUntil[i] && Number.isFinite(a.majorX[i]) && Number.isFinite(a.majorY[i]);
    return false;
  }

  function senseRangeOf(w, i) {
    const vis = visionOf(w, i);
    return Math.min(C.HERD_RANGE_MAX, Math.max(vis, EV.Aging.scent(w, i) || 0));
  }

  /* 把主任务重新变成当前意图。求偶主任务允许没有目标：先发声/搜索，
   * 听到有效回应后再把移动目标切到回应者附近。 */
  function resumeMajor(w, i) {
    const a = w.animals;
    if (!a.majorOn[i]) {
      setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.4);
      navPoint(w, i, senseRangeOf(w, i));
      return false;
    }
    const mi = a.majorIntent[i];
    const satR = a.sat[i] / Math.max(1, a.satMax[i]);
    if (mi === I.MATE) {
      if (!courtReady(w, i, satR)) { clearMajor(w, i); return false; }
      const vis = visionOf(w, i);
      const mate = findMate(w, i, vis);
      let call = null;
      if (!mate.ok && EV.Communication) {
        const opposite = a.sex[i] === 1 ? 2 : (a.sex[i] === 2 ? 1 : 0);
        call = EV.Communication.hear(w, i, EV.Communication.MATE, opposite);
        if (call && !callTargetValid(w, i, call)) call = null;
      }
      if (mate.ok) {
        setMajor(w, i, I.MATE, 2, mate.idx, a.x[mate.idx], a.y[mate.idx], a.majorScore[i], 0);
        setIntent(w, i, I.COURT, 2, mate.idx, a.x[mate.idx], a.y[mate.idx],
          Math.max(1.2, a.majorScore[i]));
        return true;
      }
      if (call) {
        setMajor(w, i, I.MATE, 4, -1, call.x, call.y, a.majorScore[i], w.time + C.SIGNAL_LIFE);
        setIntent(w, i, I.COURT, 4, -1, call.x, call.y, Math.max(1.1, a.majorScore[i]));
        return true;
      }
      setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.5);
      navPoint(w, i, senseRangeOf(w, i));
      return true;
    }
    if (mi === I.FEED || mi === I.CHASE) {
      if (!majorTargetOk(w, i)) { clearMajor(w, i); return false; }
      setIntent(w, i, mi, a.majorTType[i], a.majorTIdx[i], a.majorX[i], a.majorY[i],
        Math.max(0.8, a.majorScore[i]));
      return true;
    }
    clearMajor(w, i);
    return false;
  }

  /* 当前阶段主任务：繁殖期优先求偶；否则饥饿时把找到的食物记成主任务。
   * 这里不直接写 intent，只更新主任务槽，让下面的临时任务闸门先执行。 */
  function syncMajor(w, i, courtOk, mate, mateCall, foodVis, satR) {
    const a = w.animals;
    if (courtOk) {
      if (!a.majorOn[i] || a.majorIntent[i] !== I.MATE) {
        if (mate.ok) {
          setMajor(w, i, I.MATE, 2, mate.idx, a.x[mate.idx], a.y[mate.idx], 1.0, 0);
        } else if (mateCall) {
          setMajor(w, i, I.MATE, 4, -1, mateCall.x, mateCall.y, 1.0, w.time + C.SIGNAL_LIFE);
        } else {
          setMajor(w, i, I.MATE, 0, -1, 0, 0, 1.0, 0);
        }
      } else if (mate.ok) {
        setMajor(w, i, I.MATE, 2, mate.idx, a.x[mate.idx], a.y[mate.idx], 1.0, 0);
      } else if (mateCall) {
        setMajor(w, i, I.MATE, 4, -1, mateCall.x, mateCall.y, 1.0, w.time + C.SIGNAL_LIFE);
      }
      return;
    }
    if (a.majorOn[i] && a.majorIntent[i] === I.MATE) clearMajor(w, i);
    if (satR < C.HUNGER_SAT && foodVis.ok) {
      const mi = foodVis.tType === 2 ? I.CHASE : I.FEED;
      const fx = foodVis.tType === 1 ? w.plants.x[foodVis.tIdx]
        : foodVis.tType === 2 ? a.x[foodVis.tIdx]
        : foodVis.tType === 5 ? w.seeds.x[foodVis.tIdx] : w.corpses.x[foodVis.tIdx];
      const fy = foodVis.tType === 1 ? w.plants.y[foodVis.tIdx]
        : foodVis.tType === 2 ? a.y[foodVis.tIdx]
        : foodVis.tType === 5 ? w.seeds.y[foodVis.tIdx] : w.corpses.y[foodVis.tIdx];
      if (!a.majorOn[i] || a.majorIntent[i] !== mi) {
        setMajor(w, i, mi, foodVis.tType, foodVis.tIdx, fx, fy, 1.0, 0);
      } else {
        setMajor(w, i, mi, foodVis.tType, foodVis.tIdx, fx, fy, 1.0, 0);
      }
    } else if (a.majorOn[i] && (a.majorIntent[i] === I.FEED || a.majorIntent[i] === I.CHASE) &&
      (satR >= C.SATIETY_STOP / 100 || !majorTargetOk(w, i))) {
      clearMajor(w, i);
    }
  }

  /* 主任务槽的“强制执行”只发生在当前没有正在完成的临时任务时。
   * 正在吃、正在喝、正在追或正在逃时，先让当前任务按自己的结束条件结束。 */
  function tryMainTask(w, i, mate, mateCall, satR) {
    const a = w.animals;
    if (!a.majorOn[i]) return false;
    const cur = a.intent[i];
    if (cur !== I.WANDER && cur !== I.REST && cur !== I.COURT) return false;
    if (a.majorIntent[i] === I.MATE) {
      if (!courtReady(w, i, satR)) return false;
      if (mate.ok) {
        setIntent(w, i, I.COURT, 2, mate.idx, a.x[mate.idx], a.y[mate.idx],
          Math.max(1.2, a.majorScore[i]));
        return true;
      }
      if (mateCall) {
        setIntent(w, i, I.COURT, 4, -1, mateCall.x, mateCall.y,
          Math.max(1.1, a.majorScore[i]));
        return true;
      }
      /* 主任务槽里的求偶目标仍然有效时，即使这一轮没有重新听到信号，
       * 也继续朝这个目标走；不要把“当前意图”退回游荡而只剩主任务文字。 */
      if (a.majorTType[i] === 4 && a.majorUntil[i] > w.time) {
        setIntent(w, i, I.COURT, 4, -1, a.majorX[i], a.majorY[i],
          Math.max(1.1, a.majorScore[i]));
        return true;
      }
      if (a.majorTType[i] === 2 && a.majorTIdx[i] >= 0 && majorTargetOk(w, i)) {
        setIntent(w, i, I.COURT, 2, a.majorTIdx[i], a.majorX[i], a.majorY[i],
          Math.max(1.2, a.majorScore[i]));
        return true;
      }
      /* 已经到繁殖期但暂时没有目标：继续朝声音/搜索方向走，不回到吃草，
       * 否则求偶主任务会被“附近有食物”的普通效用抽走。若已经有一个
       * 可用的游荡目标点，就沿用到底，不每次决策都重新抽一个新方向。 */
      if (cur === I.WANDER && a.goalKind[i] && goalUsable(w, i)) return true;
      if (satR >= C.HUNGER_SAT) {
        setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.5);
        navPoint(w, i, senseRangeOf(w, i));
        return true;
      }
      return false;
    }
    if ((a.majorIntent[i] === I.FEED || a.majorIntent[i] === I.CHASE) && satR < C.SATIETY_STOP / 100) {
      if (!majorTargetOk(w, i)) return false;
      setIntent(w, i, a.majorIntent[i], a.majorTType[i], a.majorTIdx[i], a.majorX[i], a.majorY[i],
        Math.max(0.8, a.majorScore[i]));
      return true;
    }
    return false;
  }

  /* 大型食草“跑不掉了”时的反击判定。只在捕食者已经贴近、自己体型够大、
   * 自身战力相对对方不落下风、血量和冷却都允许时，才把反击作为独立任务。
   * 返回值是攻击者下标，-1 表示不反击。 */
  function counterTargetFor(w, i, g, attacker, thr, predHunting, hpR) {
    const a = w.animals;
    if (EV.Species.roleAt(w, 1, i) !== 1) return -1;          // 只给食草
    if (a.size[i] < C.COUNTER_MIN_SIZE) return -1;
    if (hpR < C.COUNTER_HP_MIN || w.time < a.counterCd[i]) return -1;
    const ti = attacker >= 0 ? attacker : (thr ? thr.idx : -1);
    if (ti < 0 || ti === i || !a.alive[ti]) return -1;
    const roleT = EV.Species.roleAt(w, 1, ti);
    if (roleT !== 2 && roleT !== 3) return -1;                // 只反击捕食者，不参与同类争偶
    const d = U.dist(a.x[i], a.y[i], a.x[ti], a.y[ti]);
    const pressed = attacker >= 0 || predHunting || (thr && thr.idx === ti);
    if (!pressed) return -1;
    if (d > C.COUNTER_TRIGGER_DIST) return -1;                // 还跑得掉/够不着，不转身
    const ownPower = EV.Aging.attack(w, i) * a.size[i];
    const theirPower = EV.Aging.attack(w, ti) * a.size[ti];
    if (ownPower < theirPower * C.COUNTER_POWER_RATIO) return -1;
    const chance = U.clamp(C.COUNTER_CHANCE + (g ? (g.boldness || 0) / 400 : 0), 0, 0.95);
    if (w.rng.next() >= chance) return -1;
    return ti;
  }

  /* 解除逃跑：给一个冷却，避免远处捕食者仍在视野里就每秒重新触发。
   * 被咬时的逃跑不看这个冷却，真实攻击始终可以打断。 */
  function releaseFlee(w, i) {
    const a = w.animals;
    a.fleeCd[i] = w.time + C.FLEE_COOLDOWN;
    if (a.majorOn[i]) {
      resumeMajor(w, i);
      return;
    }
    setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.4);
    navPoint(w, i, visionOf(w, i));
  }

  function decide(w, i) {
    const a = w.animals, rng = w.rng;
    if (!a.alive[i] || a.frozen[i]) return;
    a.decisionT[i] = w.time;
    a.residence[i] += 1;

    const satR = a.sat[i] / a.satMax[i];
    const wtrR = a.water[i] / Math.max(1, a.wMax[i]);
    const hpR = a.hp[i] / a.hpMax[i];
    const roleNow = EV.Species.roleAt(w, 1, i);
    const g = EV.Genome.get(w.gstore, a.genome[i]);
    if (!g) return;

    /* 先处理承诺目标的到达/超时/连续卡住，再进入本轮需求评估。
     * 这一步只读执行器标记，不在这里随机改向。 */
    handleGoalStatus(w, i);

    /* 当前摄食目标已经空了：先清成游荡，不要对着没有树冠的树/空尸体
     * 继续播放进食动作。清完后仍允许本秒继续走饮水、危险和觅食流程。 */
    if (a.intent[i] === I.FEED && !feedTargetOk(w, i)) {
      setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.4);
    }
    /* 求偶目标死了/信号点过期：不要继续站在旧坐标前，立刻重新找/发声。 */
    if (a.intent[i] === I.COURT && !goalUsable(w, i)) {
      if (a.majorOn[i]) resumeMajor(w, i);
      else {
        setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.4);
        navPoint(w, i, visionOf(w, i));
      }
      return;
    }

    /* TTL 到了就丢弃旧承诺：这是“轮到这件事处理”时的第一道闸门。
     * 不依赖当前 intent 是不是 WANDER；否则吃/追/逃的旧目标会一直
     * 卡在队列里，只在目标死亡时才被清掉。丢弃后本秒继续走完整需求
     * 评估，饥饿/危险还在就会重新生成新目标。 */
    if (a.goalKind[i] && !goalUsable(w, i)) {
      if (w.stats) w.stats.goalExpired = (w.stats.goalExpired || 0) + 1;
      clearGoal(w, i);
      a.intent[i] = I.WANDER;
      a.tType[i] = 0; a.tIdx[i] = -1;
      a.uCur[i] = 0;
      a.holdDecs[i] = 0;
      a.switchStreak[i] = 0;
      a.residence[i] = 1;
    }

    /* 先扫描危险，再做饮水/饱食闸门。否则“口渴 24%”会压过贴脸的捕食者，
     * 动物在逃跑途中停下来喝水。危险感足够高时，保命是第一优先级。 */
    const vis = visionOf(w, i);
    /* 觅食与配偶用“视觉 + 嗅觉”的较大者；危险扫描仍只靠视觉。 */
    const senseRange = Math.min(C.HERD_RANGE_MAX, Math.max(vis, EV.Aging.scent(w, i) || 0));
    const thr = EV.Threat.scan(w, i, vis);
    a.danger[i] = thr.level;
    a.threatDist[i] = thr.dist;
    a.threatIdx[i] = thr.idx;

    const attacker = (a.hurt[i] > 0 && a.hurtBy[i] >= 0 && a.alive[a.hurtBy[i]] && a.hurtBy[i] !== i)
      ? a.hurtBy[i] : -1;
    const predHunting = thr.idx >= 0 && a.alive[thr.idx] &&
      a.intent[thr.idx] === I.CHASE && a.tType[thr.idx] === 2 && a.tIdx[thr.idx] === i;
    /* 只有“它正在追我”或贴得非常近，才按捕食者触发逃跑；
     * 远处一只只是路过/吃草的肉食不再让整群乱逃。 */
    const triggerDist = predHunting ? C.FLEE_TRIGGER_DIST : C.FLEE_TRIGGER_DIST * 0.60;
    const predTrigger = thr.idx >= 0 && a.alive[thr.idx] && thr.dist <= triggerDist;
    const predClose = thr.idx >= 0 && a.alive[thr.idx] && thr.dist <= C.FLEE_STOP_DIST;
    const attackerClose = attacker >= 0 &&
      U.dist(a.x[i], a.y[i], a.x[attacker], a.y[attacker]) <= C.FLEE_STOP_DIST;
    /* 已经咬中猎物：进入追咬锁定。此后不再被普通危险、口渴、舒适或
     * 另一个候选猎物打断，直到猎物死亡、自己死亡或吃饱。 */
    const biteLocked = a.chaseHit[i] && a.intent[i] === I.CHASE &&
      a.tType[i] === 2 && a.tIdx[i] >= 0 && a.alive[a.tIdx[i]];

    /* 反击是独立任务，优先级高于求偶，也高于普通逃逸冲动。
     * 一旦进入反击，先按“目标死亡、追不上、健康太低”结束；
     * 结束条件满足后才允许回到主任务或逃跑。 */
    if (a.intent[i] === I.COUNTER) {
      const ci = a.tIdx[i];
      const d = (ci >= 0 && a.alive[ci]) ? U.dist(a.x[i], a.y[i], a.x[ci], a.y[ci]) : Infinity;
      if (ci < 0 || !a.alive[ci] || d > C.COUNTER_RELEASE_DIST || hpR < C.COUNTER_HP_MIN) {
        a.counterCd[i] = w.time + C.COUNTER_COOLDOWN;
        if (ci >= 0 && a.alive[ci] && hpR < C.COUNTER_HP_MIN) {
          setIntent(w, i, I.FLEE, 0, -1, a.x[ci], a.y[ci], 1.6);
          writeThreatMem(w, i, a.x[ci], a.y[ci]);
        } else if (!resumeMajor(w, i)) {
          setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.35);
          navPoint(w, i, senseRange);
        }
        return;
      }
      a.tx[i] = a.x[ci]; a.ty[i] = a.y[ci];
      return;
    }
    /* 大型食草被贴近时，有条件就立刻转成反击任务，不让后面的求偶/
     * 饮水/舒适闸门把它压掉。 */
    const counterIdx = biteLocked ? -1 : counterTargetFor(w, i, g, attacker, thr, predHunting, hpR);
    if (counterIdx >= 0) {
      setIntent(w, i, I.COUNTER, 2, counterIdx, a.x[counterIdx], a.y[counterIdx],
        Math.max(1.6, thr.level * 2.0));
      return;
    }

    /* 保命硬闸门：危险感达到阈值、捕食者正在追我、或者刚被咬，
     * 直接进入逃逸，不再和摄食/求偶/饮水一起做加权抽样。
     * 这里的“硬”只覆盖真实威胁：远处路过的捕食者仍走普通候选逻辑。 */
    const panicDanger = predTrigger && thr.level >= C.FLEE_PANIC_DANGER &&
      (predHunting || thr.dist <= C.FLEE_PANIC_DIST);
    /* 只有“能把我当猎物、而且就在身边”的攻击者才触发保命逃逸。
     * 食草反击、同类争偶也会写 hurtBy，但那不是捕食；杂食被猎物反咬后
     * 不能因此丢下快到嘴的肉逃跑，否则会被自己的猎物“打跑”而饿死。 */
    const attackerThreat = attacker >= 0 && attackerClose && EV.Threat.potential(w, attacker, i) > 0;
    const panicAttacked = attackerThreat;
    if ((panicAttacked || panicDanger) && !biteLocked) {
      /* 已经处于 FLEE 时不再每秒强制刷新：让下面的 FLEE_MAX_DIST / FLEE_MAX_TIME
       * 复核有机会解除，否则捕食者一直吊在触发距离外，动物会永远逃跑、
       * 不回来吃草，最后不是被咬死而是累死/饿死。 */
      const canPanic = panicAttacked || (a.intent[i] !== I.FLEE && w.time >= a.fleeCd[i]);
      if (canPanic) {
        const px = panicAttacked ? a.x[attacker] : thr.x;
        const py = panicAttacked ? a.y[attacker] : thr.y;
        const dangerU = panicAttacked ? Math.max(0.85, thr.level) : thr.level;
        setIntent(w, i, I.FLEE, 0, -1, px, py, Math.max(1.2, dangerU * 2.2));
        writeThreatMem(w, i, px, py);
        return;
      }
    }

    /* 危险感 0.50 起：在真正威胁靠近时，先按逃跑冲动抽一次。
     * 这不是硬逃，而是把“口渴先去喝水/饿了先吃一口”的闸门往后放：
     * 0.50 约 40% 概率掉头，0.65 约 70%，0.80 以后基本必逃。
     * 远处路过的捕食者不触发，避免全图一有肉食就集体炸营。 */
    if (!panicAttacked && !biteLocked && predTrigger && thr.level >= C.FLEE_URGE_ONSET &&
        (predHunting || thr.dist <= C.FLEE_PANIC_DIST) &&
        a.intent[i] !== I.FLEE && w.time >= a.fleeCd[i]) {
      const hurtNow = a.hurt[i] > 0;
      const urgeP = EV.Threat.fleeChance(thr.level, g, hpR, hurtNow);
      if (rng.next() < urgeP) {
        setIntent(w, i, I.FLEE, 0, -1, thr.x, thr.y,
          Math.max(0.9, thr.level * 2.0));
        writeThreatMem(w, i, thr.x, thr.y);
        return;
      }
    }

    /* 舒适感 = 1 - 当前地形/温度/危险压力；面板直接读这个值。
     * 必须在所有行为之前先算：极低舒适度要能压过求偶/游荡/进食。 */
    const crowdNow = crowdStressAt(w, i, a.x[i], a.y[i]);
    a.comfort[i] = U.clamp(1 - comfortStressAt(w, i, a.x[i], a.y[i], crowdNow), 0, 1);

    /* 舒适硬闸门：舒适感接近 0（典型是陆生动物泡在深水、或极寒无毛）
     * 时不再做加权抽样，直接迁往最近的可改善点。危险与口渴仍优先。 */
    if (a.comfort[i] < C.COMFORT_CRITICAL && hpR > 0.15 && !biteLocked &&
        wtrR > C.WATER_GATE && a.intent[i] !== I.FLEE &&
        !predClose && !attackerClose) {
      if (a.intent[i] === I.WANDER && a.goalKind[i] === GK.COMFORT &&
          !a.goalDone[i] && w.time <= a.goalUntil[i]) {
        return;
      }
      const back = findComfort(w, i);
      if (back) {
        setIntent(w, i, I.WANDER, 4, -1, back.x, back.y,
          C.COMFORT_CRITICAL_UTIL, GK.COMFORT);
        a.holdDecs[i] = Math.max(a.holdDecs[i], C.COMFORT_CRITICAL_HOLD);
        return;
      }
    }

    /* 1. 紧急闸门 */
    if (wtrR < C.WATER_GATE && !biteLocked) {
      const p = EV.Terrain.nearestPuddle(w.terrain, a.x[i], a.y[i]);
      if (p) setIntent(w, i, I.DRINK, 4, -1, p.x, p.y, 0);
      return;
    }
    /* 已经开始喝水就喝到接近满水，别刚过 30% 就急着回去求偶。 */
    if (a.intent[i] === I.DRINK && wtrR < C.ANIMAL_WATER_FULL && !biteLocked) {
      return;
    }
    /* 已经喝到接近满水：立刻退出饮水；如果还有主任务，回到主任务。 */
    if (a.intent[i] === I.DRINK && wtrR >= C.ANIMAL_WATER_FULL) {
      if (a.majorOn[i]) resumeMajor(w, i);
      else {
        setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.4);
        navPoint(w, i, senseRange);
      }
      return;
    }
    /* 已经达到饱食线：结束当前摄食，不继续把树冠/尸体啃到 99%。
     * 追击是例外，已经开追的目标仍由下方续追逻辑决定，避免临门放弃。 */
    if (a.intent[i] === I.FEED && satR >= EV.P.satietyStop / 100) {
      if (a.majorOn[i] && (a.majorIntent[i] === I.FEED || a.majorIntent[i] === I.CHASE)) {
        clearMajor(w, i);
      }
      if (a.majorOn[i]) resumeMajor(w, i);
      else {
        setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.4);
        navPoint(w, i, senseRange);
      }
      return;
    }

    /* 逃跑状态复核：跑够距离/甩掉危险就解除；贴着地图边还在往外顶时也尽早解除。
     * 旧版没有这段，FLEE 的优先级又最高，恐惧目标点一旦写入就不会失效，会一直跑到边界。 */
    if (a.intent[i] === I.FLEE) {
      const elapsed = Math.max(0, w.time - a.fleeStart[i]);
      const ran = U.dist(a.fleeX[i], a.fleeY[i], a.x[i], a.y[i]);
      const lost = !predClose && !attackerClose;
      const stuckOut = elapsed > 1.2 && ran < 30;
      if (ran >= C.FLEE_MAX_DIST || elapsed >= C.FLEE_MAX_TIME || stuckOut ||
        (lost && ran >= C.FLEE_MIN_DIST && elapsed >= C.FLEE_LOST_GRACE)) {
        releaseFlee(w, i);
        return;
      }
      /* 还在危险范围内：把逃跑目标点更新成捕食者当前位置，
       * 而不是沿着“第一次被看到的位置”机械地往反方向跑。 */
      if (predClose) {
        a.tType[i] = 0;
        a.tx[i] = a.x[thr.idx]; a.ty[i] = a.y[thr.idx];
        writeThreatMem(w, i, a.tx[i], a.ty[i]);
      } else if (attackerClose) {
        a.tType[i] = 0;
        a.tx[i] = a.x[attacker]; a.ty[i] = a.y[attacker];
        writeThreatMem(w, i, a.tx[i], a.ty[i]);
      }
    }

    /* 视觉确认的捕食者只在中近距离广播警报；远处的同类警报仅做提示，
     * 不再单独把同群个体拉进逃跑状态。 */
    if (predClose && thr.level > 0.32 && EV.Communication) {
      EV.Communication.emit(w, i, EV.Communication.DANGER, thr.x, thr.y);
    }
    const fleeP = predTrigger
      ? EV.Threat.fleeChance(thr.level, g, hpR, a.hurt[i] > 0) : 0;

    /* 正在被咬：只有刚被真实攻击者咬过才允许触发逃跑 */
    if (attacker >= 0 && !biteLocked) {
      const fear = U.clamp((1 - hpR) * 1.15 + g.flight / 250, 0, 0.95);
      if (rng.next() < fear) {
        setIntent(w, i, I.FLEE, 0, -1, a.x[attacker], a.y[attacker], fear * 2.0);
        writeThreatMem(w, i, a.x[attacker], a.y[attacker]);
        return;
      }
    }

    if (hpR < C.HP_GATE && predTrigger && !biteLocked) {
      setIntent(w, i, I.FLEE, 0, -1, thr.x, thr.y, thr.level * 2.0);
      writeThreatMem(w, i, thr.x, thr.y);
      return;
    }

    /* 捕食者已经进入触发距离：按危险感概率立刻逃，不再先算觅食收益 */
    if (predTrigger && !biteLocked && w.time >= a.fleeCd[i] && thr.level > 0.45 && fleeP > 0.45) {
      const contact = (a.r[i] + a.r[thr.idx]) * C.CONTACT_MULT;
      if (thr.dist <= Math.min(C.FLEE_TRIGGER_DIST, contact * 3.5) && rng.next() < fleeP) {
        setIntent(w, i, I.FLEE, 0, -1, thr.x, thr.y, thr.level * 2.2);
        writeThreatMem(w, i, thr.x, thr.y);
        return;
      }
    }

    /* 追捕续追判定：距离在缩短 -> 概率大增；越饿越不肯放弃。
     * 追击消耗大，但饿极了的捕食者会把“追到”当成唯一出路；
     * 因此基础概率提高、放弃惩罚降低，并在极饿时设一个较高的续追下限。 */
    if (a.intent[i] === I.CHASE && a.tType[i] === 2) {
      const ti = a.tIdx[i];
      if (a.alive[ti]) {
        const d = U.dist(a.x[i], a.y[i], a.x[ti], a.y[ti]);
        if (a.chaseIdx[i] !== ti) {
          a.chaseIdx[i] = ti; a.chaseStart[i] = w.time; a.chaseLastD[i] = d;
          a.chaseHit[i] = 0;
        }
        const elapsed = Math.max(0, w.time - a.chaseStart[i]);
        const lastD = Math.max(1, a.chaseLastD[i]);
        const closing = (a.chaseLastD[i] - d) / lastD;   // >0 表示正在逼近
        const near = 1 - U.clamp(d / Math.max(1, vis), 0, 1);
        const hunger = U.clamp(1 - satR, 0, 1);
        const success = huntSuccess(w, i, ti);

        /* 结束标志一：被猎物/其他动物反击后健康太低，继续咬会先死。 */
        if (hpR < C.HUNT_ABORT_HP && a.hurt[i] > 0) {
          a.chaseHit[i] = 0;
          if (a.majorOn[i] && a.majorIntent[i] === I.CHASE) clearMajor(w, i);
          setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.3);
          navPoint(w, i, senseRange);
          return;
        }
        /* 结束标志二：估算已经追不上（成功率低于下限且还没贴近到锁定距离），
         * 不再靠随机续追把体力耗光。 */
        if (!a.chaseHit[i] && success < C.HUNT_MIN_SUCCESS && d > C.CHASE_LOCK_DIST &&
            elapsed > C.CHASE_MIN_COMMIT) {
          if (a.majorOn[i] && a.majorIntent[i] === I.CHASE) clearMajor(w, i);
          setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.3);
          navPoint(w, i, senseRange);
          return;
        }

        /* 追击中发现明显更好的猎物：距离更近、预计收益更高，才换目标；
         * 不因为旁边有棵树就放弃已经快追到的猎物。前 2.5 秒先锁定当前
         * 目标，避免刚起步就因为视野里另一只猎物而改追。
         * 已经咬中过一口的目标不再换：牙已经见血，追咬到底。 */
        if (!a.chaseHit[i] && d > C.CHASE_LOCK_DIST * 0.55 && elapsed > C.CHASE_MIN_COMMIT) {
          const alt = pickFood(w, i, senseRange);
          if (alt.ok && alt.tType === 2 && alt.tIdx !== ti) {
            const curOut = { vis: senseRange, edible: 0, match: 0, dist: 0, value: 0, success: 0 };
            const curW = animalWeight(w, i, ti, curOut);
            if ((curW <= 0 || alt.value > curOut.value * (1 + C.CHASE_BETTER_GAIN)) &&
              alt.dist <= d * C.HUNT_SWITCH_MIN_DIST) {
              setIntent(w, i, I.CHASE, 2, alt.tIdx,
                a.x[alt.tIdx], a.y[alt.tIdx], Math.max(0.5, alt.value));
              return;
            }
          }
        }

        let p = C.CHASE_BASE_P + C.CHASE_CLOSING_GAIN * closing +
          C.CHASE_NEAR_GAIN * near - C.CHASE_ELAPSED_PENALTY * elapsed +
          C.CHASE_HUNGER_GAIN * hunger + (hpR - 0.5) * C.CHASE_HP_GAIN;
        if (a.hurt[i] > 0) p -= 0.15;
        const wound = Math.max(0, C.CHASE_WOUNDED_HP - hpR);
        p -= C.CHASE_WOUNDED_PENALTY * (wound / Math.max(0.01, C.CHASE_WOUNDED_HP));
        /* 猎物已经近在咬合距离附近，或距离正在稳定缩短：不允许突然“抽风”去游荡。 */
        if (d <= C.CHASE_LOCK_DIST) p = Math.max(p, C.CHASE_LOCK_P);
        if (closing > 0.015 && d <= Math.max(C.CHASE_LOCK_DIST, vis * 1.1)) p = Math.max(p, 0.95);
        if (satR < C.CHASE_DESPERATE_SAT) p = Math.max(p, 0.94);
        /* 成功率太低且并不特别饿，才允许放弃难缠的猎物。 */
        if (success < C.HUNT_MIN_SUCCESS && satR >= C.HUNGER_SAT) p = Math.min(p, 0.35);
        /* 刚起步的追击先给一个承诺期：至少追 2.5 秒，不能一秒掉头。 */
        if (elapsed < C.CHASE_MIN_COMMIT) p = Math.max(p, 0.985);
        p = U.clamp(p, C.CHASE_MIN_P, 0.995);
        /* 咬中过一口：进入“追着撕咬”状态，不换目标、不主动放弃；
         * 只有猎物死亡、捕食者死亡或吃饱才会结束。 */
        if (a.chaseHit[i]) {
          a.chaseLastD[i] = d;
          if (a.sat[i] < a.satMax[i] - 1) return;
          /* 已经吃饱：结束追咬，不再白咬。 */
          a.chaseHit[i] = 0;
          setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.35);
          navPoint(w, i, senseRange);
          return;
        }
        a.chaseLastD[i] = d;
        if (rng.next() > p) {
          setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.35);
          navPoint(w, i, senseRange);
          return;
        }
        return;                                           // 继续追，不再重抽
      }
    }

    /* 2. 感知 */
    /* 饥饿、能发声、附近有同种，才允许把“单挑打不过”的猎物放进候选；
     * 饱腹或没有声音交流能力时不走这一步，避免每天全图扫同种。 */
    packMateNow = satR < C.PACK_HUNT_HUNGER && a.commRange[i] > 0 &&
      packMateCount(w, i) > 0;
    /* 肉食脚下的食物（活猎物/尸体）太少时，即使附近只有 3~5 只同类、
     * 还没达到拥挤阈值，也允许把这次觅食的搜索半径放大。否则一群肉食
     * 守着一具吃空的尸体时，普通感知范围里看不到别处的猎物，会一直
     * 在原地等；这不是“拥挤”单独能覆盖的情况。 */
    const localFoodR = Math.max(60, Math.min(C.CARN_LOCAL_FOOD_RADIUS || 120, senseRange * 0.5));
    const localFood = roleNow === 2
      ? foodPatchCountAt(w, i, a.x[i], a.y[i], localFoodR, 2)
      : 1;
    const forageWide = crowdNow > C.COMFORT_CROWD_FORAGE_ONSET ||
      (roleNow === 2 && localFood <= 1);
    /* 放大倍数基于个体当前的视觉/嗅觉范围，而不是写死 620px；
     * 视野小的个体也只能多看近处一点，避免所有动物共享同一张大地图。 */
    const foodRange = forageWide ?
      senseRange * (C.COMFORT_CROWD_FORAGE_MULT || 1.45) : senseRange;
    const foodVis = pickFood(w, i, foodRange);
    /* 杂食的强项食物就在眼前时，允许直接换口。否则它会因为当前那棵树
     * “还能继续啃”而一直不重选，类别偏好只停留在权重里，实际一生都在吃植物。 */
    if (foodVis.ok && (a.intent[i] === I.FEED || a.intent[i] === I.CHASE)) {
      const orole = EV.Species.roleAt(w, 1, i);
      if (orole === 3) {
        const dp = a.digestPlant[i], dm = a.digestMeat[i];
        const newPlant = foodVis.tType === 1 || foodVis.tType === 5;
        const curMeat = a.tType[i] === 2 || a.tType[i] === 3;
        const curPlant = a.tType[i] === 1 || a.tType[i] === 5;
        const preferMeat = dm - dp > C.OMNI_DIET_EPS && foodVis.tType === 3 && curPlant;
        const preferPlant = dp - dm > C.OMNI_DIET_EPS && newPlant && curMeat;
        if (preferMeat || preferPlant) {
          const ni = foodVis.tType === 2 ? I.CHASE : I.FEED;
          let fx = 0, fy = 0;
          if (foodVis.tType === 1) { fx = w.plants.x[foodVis.tIdx]; fy = w.plants.y[foodVis.tIdx]; }
          else if (foodVis.tType === 2) { fx = a.x[foodVis.tIdx]; fy = a.y[foodVis.tIdx]; }
          else if (foodVis.tType === 5) { fx = w.seeds.x[foodVis.tIdx]; fy = w.seeds.y[foodVis.tIdx]; }
          else { fx = w.corpses.x[foodVis.tIdx]; fy = w.corpses.y[foodVis.tIdx]; }
          setIntent(w, i, ni, foodVis.tType, foodVis.tIdx, fx, fy,
            Math.max(4.5, foodVis.value * foodVis.match));
          return;
        }
      }
    }
    /* 吃饱后如果还待在难受的地形（典型是沼泽），主动结束进食/守食，
     * 往附近压力更小的点回迁。饥饿、口渴、逃命时不会触发。 */    const curI = a.intent[i];
    if (satR > C.COMFORT_RETURN_SAT && a.comfort[i] < C.COMFORT_LOW &&
      hpR > 0.20 && wtrR > C.WATER_GATE && (a.danger[i] || 0) < 0.35 &&
      (curI === I.FEED || curI === I.GUARD || curI === I.WANDER) &&
      rng.next() < C.COMFORT_RETURN_CHANCE) {
      const back = findComfort(w, i);
      if (back) {
        setIntent(w, i, I.WANDER, 4, -1, back.x, back.y, 0.7, GK.COMFORT);
        return;
      }
    }
    if (foodVis.ok && EV.Communication) {
      const fx = foodVis.tType === 1 ? w.plants.x[foodVis.tIdx]
        : foodVis.tType === 2 ? a.x[foodVis.tIdx]
        : foodVis.tType === 5 ? w.seeds.x[foodVis.tIdx] : w.corpses.x[foodVis.tIdx];
      const fy = foodVis.tType === 1 ? w.plants.y[foodVis.tIdx]
        : foodVis.tType === 2 ? a.y[foodVis.tIdx]
        : foodVis.tType === 5 ? w.seeds.y[foodVis.tIdx] : w.corpses.y[foodVis.tIdx];
      /* 看见活猎物时发“猎物叫声”，而不是普通“这里有食物”。
       * 同伴听到后锁同一只猎物；植物/尸体仍然只发 FOOD，由食腐/幼体跟随。 */
      if (foodVis.tType === 2 && satR < C.PACK_HUNT_HUNGER &&
        EV.Feeding.canEatAnimal(w, i, foodVis.tIdx, 0) > 0 &&
        packNeedHelp(w, i, foodVis.tIdx)) {
        const preyRole = EV.Species.roleAt(w, 1, foodVis.tIdx);
        EV.Communication.emit(w, i, EV.Communication.PREY, fx, fy, {
          prey: foodVis.tIdx,
          preyRole: preyRole,
          preySize: a.size[foodVis.tIdx]
        });
      } else {
        EV.Communication.emit(w, i, EV.Communication.FOOD, fx, fy);
      }
    }
    /* 视野里没有食物时，才把同类广播当成方向补充；有食物时仍然以亲眼所见为准。 */
    const heardFood = (!foodVis.ok && EV.Communication) ? EV.Communication.hear(w, i, EV.Communication.FOOD) : null;
    /* 群猎呼叫：不管视野里有没有别的食物，只要自己饥饿，就听同种
     * “发现活猎物”的叫声；候选阶段再判断是否值得加入同一目标。 */
    const heardPrey = (EV.Communication && satR < C.PACK_HUNT_HUNGER)
      ? EV.Communication.hear(w, i, EV.Communication.PREY) : null;
    const packPrey = packTargetPrey(w, i, heardPrey, satR);
    /* 幼体听到真父母的“这里有猎物/尸体”呼叫：直接赶过去，不和普通同类广播抢。
     * 父母打猎后由 biteAnimal 发出 FOOD 信号，幼体到场后吃同一具尸体。 */
    const juvFollow = a.age[i] < (a.juvDays[i] || 0) * (C.FAMILY_FOLLOW_AGE_MULT || 1.25);
    if (juvFollow && heardFood && isParentIdx(w, i, heardFood.src) &&
      satR < EV.P.satietyStop / 100) {
      setIntent(w, i, I.WANDER, 4, -1, heardFood.x, heardFood.y,
        0.95 - heardFood.dist / Math.max(1, senseRange) * 0.24, GK.EXPLORE);
      return;
    }
    if (thr.level > 0.4) writeThreatMem(w, i, thr.x, thr.y);
    const mate = findMate(w, i, senseRange);
    const ally = findAllyThreat(w, i, senseRange, hpR);
    const courtOk = courtReady(w, i, satR);
    /* 求偶探测：视觉/嗅觉先找附近可交配的异性；附近没有时，
     * 有发声能力的个体才发同种求偶叫声，并收听异性的回应。
     * 发声基因为 0 的个体不叫，只靠视觉/嗅觉；两者都没有目标就照常生活，
     * 不再朝随机罗盘方向进行长距离扫荡。 */
    let mateCall = null;
    /* 求偶叫声是双向的：即使已经看见配偶，也发一次响应，让只听到叫声的
     * 另一方知道自己的大致位置；双方都朝对方/信号点移动，才不是单方面追。
     * 发声受 commCd 冷却限制，不会每帧刷屏。 */
    if (courtOk && EV.Communication && a.commRange[i] > 0) {
      EV.Communication.emit(w, i, EV.Communication.MATE, a.x[i], a.y[i]);
    }
    if (courtOk && !mate.ok && EV.Communication) {
      /* 求偶叫声只收异性：传自己的性别会把同性叫声也收进来，
       * 导致对面明明是同性和自己一起转圈，却始终凑不成一对。 */
      const opposite = a.sex[i] === 1 ? 2 : (a.sex[i] === 2 ? 1 : 0);
      mateCall = EV.Communication.hear(w, i, EV.Communication.MATE, opposite);
      if (mateCall && !callTargetValid(w, i, mateCall)) mateCall = null;
    }

    /* 拥挤疏散：压力很高时，即使眼前有食物、也还不到吃饱，仍给一次
     * 主动离开的机会。它只按概率发生，不会让整群同时掉头；目标由
     * findComfort 在较大范围里找更空的位置，而不是原地小步挪动。
     * 极端饥饿（satR 低于 CROWD_SAT）、危险近身、口渴优先时不做疏散。 */
    if (crowdNow >= C.COMFORT_CROWD_ONSET && satR > C.COMFORT_CROWD_SAT &&
        hpR > 0.20 && wtrR > C.WATER_GATE &&
        !predClose && !attackerClose && (a.danger[i] || 0) < 0.35 &&
        a.intent[i] !== I.FLEE &&
        rng.next() < C.COMFORT_CROWD_CHANCE) {
      if (w.stats) w.stats.crowdGate = (w.stats.crowdGate || 0) + 1;
      const leave = findComfort(w, i);
      if (leave) {
        if (w.stats) w.stats.crowdLeave = (w.stats.crowdLeave || 0) + 1;
        setIntent(w, i, I.WANDER, 4, -1, leave.x, leave.y,
          C.COMFORT_CROWD_UTIL, GK.COMFORT);
        a.holdDecs[i] = Math.max(a.holdDecs[i], 2);
        return;
      }
    }

    /* 更新主任务槽。求偶/交配优先；若当前饥饿且视野里有食物，
     * 则把食物记成主任务，等吃完再回到求偶。 */
    syncMajor(w, i, courtOk, mate, mateCall, foodVis, satR);
    /* 当前没有正在完成的吃/喝/追/逃时，主任务可以直接接管意图。 */
    if (tryMainTask(w, i, mate, mateCall, satR)) return;

    /* 3. 候选（上限 6） */
    let n = 0;
    const push = (intent, tt, ti, tx, ty, u, goalKind) => {
      if (n >= CAP) return;
      cIntent[n] = intent; cTType[n] = tt; cTIdx[n] = ti;
      cTX[n] = tx; cTY[n] = ty; cU[n] = u;
      cGoalKind[n] = goalKind == null ? defaultGoalKind(intent, tt) : goalKind;
      n++;
    };

    const riskAvoid = 1 - U.clamp(g.boldness / 150, 0, 0.9);
    /* 危险感不再只是“扣一点分”：越接近恐慌阈值，摄食/求偶/聚群的效用被压得越狠。
     * 这样 0.3~0.5 的“中高危险”也不会出现“旁边有草就继续吃”的随机决策。 */
    const risk = predTrigger ? thr.level * riskAvoid * C.DANGER_RISK_WEIGHT : 0;
    const distCost = (d, range) => d / Math.max(1, range || vis) * 0.8;

    if (foodVis.ok && satR < EV.P.satietyStop / 100) {
      let u = foodVis.value * foodVis.match - distCost(foodVis.dist, foodRange) - risk;
      if (foodVis.tType === 2) {
        /* 猎物比草更难遇，追到就是收益；越饿越愿意把动物列入追击目标。 */
        const success = foodVis.success || 0;
        u += C.CHASE_TARGET_BONUS + C.CHASE_TARGET_HUNGER_BONUS * U.clamp(1 - satR, 0, 1);
        u += success * 1.6;
        if (satR < C.HUNGER_SAT) u += 1.25;
        /* 饱腹充足时，捕食活猎物是低收益高风险行为：肉食基本不碰，杂食更偏捡漏。 */
        const predRole = EV.Species.roleAt(w, 1, i);
        if (predRole === 2 && satR >= C.HUNGER_SAT) u *= 0.14;
        else if (predRole === 3 && satR >= C.HUNGER_SAT) u *= 0.38;
        /* 刚被猎物反咬过：即使打赢，继续追着打也几乎没有收益。 */
        if (a.hurt[i] > 0) u *= C.COUNTER_WIN_CHASE_SUPPRESS;
      }
      const intent = foodVis.tType === 2 ? I.CHASE : I.FEED;
      let fx = 0, fy = 0;
      if (foodVis.tType === 1) { fx = w.plants.x[foodVis.tIdx]; fy = w.plants.y[foodVis.tIdx]; }
      else if (foodVis.tType === 2) { fx = a.x[foodVis.tIdx]; fy = a.y[foodVis.tIdx]; }
      else if (foodVis.tType === 5) { fx = w.seeds.x[foodVis.tIdx]; fy = w.seeds.y[foodVis.tIdx]; }
      else { fx = w.corpses.x[foodVis.tIdx]; fy = w.corpses.y[foodVis.tIdx]; }
      /* 目标食物点本身太挤时，这一口的吸引力下降；远一点但更空的食物
       * 反而更值得去。这样“别处也有食物”的信息不会被眼前的拥挤点压掉。 */
      const targetCrowd = crowdStressAt(w, i, fx, fy);
      u -= targetCrowd * (C.COMFORT_CROWD_FOOD_TARGET_PENALTY || 0);
      /* 肉食不只看“哪一只最近”，也看“这一片有没有更多吃的”：目标点
       * 150px 内还有别的猎物/尸体时，同样的追逐更值得去。这样它们会
       * 往猎物成片的地方迁移，而不是守着一具吃空的尸体或一只孤零零的
       * 猎物。计数只用于肉食，避免改变食草/杂食已经调好的食物权重。 */
      if (roleNow === 2) {
        const patchR = Math.max(70, Math.min(C.FOOD_PATCH_RADIUS || 150, senseRange * 0.55));
        const patch = foodPatchCountAt(w, i, fx, fy, patchR, 2);
        const others = Math.max(0, patch - 1);
        if (others > 0) u += others * (C.FOOD_PATCH_WEIGHT || 0);
      }
      push(intent, foodVis.tType, foodVis.tIdx, fx, fy, u);
      writeFoodMem(w, i, fx, fy, foodVis.value);

      /* 饿急了且猎物成功率不是零：不再抽签，直接把“追这一只”当成唯一出路。 */
      if (foodVis.tType === 2 && satR < C.CHASE_DESPERATE_SAT &&
        (foodVis.success || 0) >= C.HUNT_MIN_SUCCESS && hpR > 0.20 &&
        !predTrigger && attacker < 0) {
        setIntent(w, i, I.CHASE, 2, foodVis.tIdx, fx, fy, Math.max(0.6, u));
        return;
      }
    }

    /* 听到同类发出的“发现食物/猎物”信号：只能作为额外搜索方向，
     * 不直接强行改变生命活动；是否去仍由效用抽样决定。 */
    if (heardFood && satR < EV.P.satietyStop / 100) {
      const u = 0.75 - distCost(heardFood.dist, senseRange) - risk * 0.25;
      push(I.WANDER, 4, -1, heardFood.x, heardFood.y, u, GK.EXPLORE);
    }

    /* 闻到/听到同种在追某只活猎物：饥饿时生成一个“加入同一目标”的
     * 追击候选。它不是无条件硬切，仍然要和其他候选比效用；但目标索引
     * 和同伴数量会明显抬高它，饿得越狠越容易跟上去。 */
    if (packPrey >= 0) {
      const j = packPrey;
      const d = U.dist(a.x[i], a.y[i], a.x[j], a.y[j]);
      const packN = packAllyCount(w, i, j, false);
      /* 饥饿度归一化到“响应阈值以内”：越接近饿死，群猎候选越压过
       * 自己单独找食/闲逛；刚好卡在 55% 饱腹时只有基础权重。 */
      const packHunger = U.clamp((C.PACK_HUNT_HUNGER - satR) /
        Math.max(0.01, C.PACK_HUNT_HUNGER), 0, 1);
      const u = C.PACK_HUNT_BASE_UTILITY +
        C.PACK_HUNT_HUNGER_BOOST * packHunger +
        C.PACK_HUNT_ALLY_UTILITY * Math.min(3, packN) -
        distCost(d, C.PACK_HUNT_JOIN_DIST) * 0.65 - risk * 0.20;
      push(I.CHASE, 2, j, a.x[j], a.y[j], u, GK.HUNT);
      if (w.stats) w.stats.packHuntHeard = (w.stats.packHuntHeard || 0) + 1;
    }

    if (wtrR < C.WATER_SEEK) {
      const p = EV.Terrain.nearestPuddle(w.terrain, a.x[i], a.y[i]);
      if (p) {
        const u = (C.WATER_SEEK - wtrR) * 4.0 + 1.6 - distCost(p.dist, senseRange) * 0.55 - risk * 0.3;
        push(I.DRINK, 4, -1, p.x, p.y, u);
      }
    }

    /* 群居候选：同种邻居的质心。非饥饿时给一个稳定、可观察的聚群方向；
     * 饥饿时权重自动降低，避免为了“合群”而集体饿死。 */
    let herdNow = null;
    if (g.herding > C.FLOCK_MIN_GENE && satR >= Math.min(C.HERD_SAT_GATE, 0.30)) {
      herdNow = herdInfo(w, i, Math.min(C.HERD_ATTRACT_RANGE, Math.max(senseRange, 260)));
      if (herdNow.count >= C.HERD_MIN_COUNT && (herdNow.flockX || herdNow.flockY)) {
        /* 把三力方向缓存给执行器：即使当前目标是食物/水，移动途中也会带一点
         * 群居偏向，群体才能在觅食时保持队形，而不是只有“闲逛”才聚。
         * 强度始终由 herding 基因决定；局部太挤时额外削减，避免越挤越抱团。 */
        a.flockX[i] = herdNow.flockX;
        a.flockY[i] = herdNow.flockY;
        a.flockW[i] = U.clamp(g.herding, 0, 1) * C.FLOCK_MOVE_BIAS *
          (1 - crowdNow * C.COMFORT_CROWD_HERD_CUT);
      } else {
        a.flockX[i] = 0; a.flockY[i] = 0; a.flockW[i] = 0;
      }
      if (herdNow.count >= C.HERD_MIN_COUNT && (herdNow.flockX || herdNow.flockY)) {
        /* 目标点不是“所有人的共同质心”，而是沿三力合成方向前方的一段点：
         * 每个个体略有不同的方位与间距，群体整体同向前进，又不会汇聚成一点。 */
        const step = U.clamp(herdNow.dist || C.HERD_ATTRACT_RANGE * 0.55, 90, C.HERD_ATTRACT_RANGE * 0.85);
        const px = U.clamp(a.x[i] + herdNow.flockX * step, a.r[i] + 2, w.width - a.r[i] - 2);
        const py = U.clamp(a.y[i] + herdNow.flockY * step, a.r[i] + 2, w.height - a.r[i] - 2);
        const u = (C.HERD_WEIGHT + Math.min(0.8, herdNow.count * 0.12) +
          Math.min(0.35, herdNow.sepCount * 0.10)) *
          (1 - distCost(herdNow.dist, C.HERD_ATTRACT_RANGE) * 0.55) - risk * 0.4;
        push(I.WANDER, 4, -1, px, py,
          u * (1 - crowdNow * C.COMFORT_CROWD_HERD_CUT), GK.HERD);
      }
    } else if (a.flockW) {
      a.flockX[i] = 0; a.flockY[i] = 0; a.flockW[i] = 0;
    }

    /* 舒适感低时主动往压力更小的地形/温度走。它不是硬闸门：
     * 口渴、饥饿、危险的优先级仍更高；吃饱后食物候选消失，这个候选
     * 才会把个体带回更舒服的地方，不会永久挤在沼泽。 */
    if (a.comfort[i] < 1 - C.COMFORT_SEEK_ONSET && satR > 0.18 && hpR > 0.20) {
      const comfort = findComfort(w, i);
      if (comfort) {
        /* 吃饱后更愿意回舒适地；饥饿时把这份权重压低，优先觅食。 */
        const fullGain = satR > C.HUNGER_SAT ? (satR - C.HUNGER_SAT) * 0.75 : 0;
        const u = 0.92 + comfort.gain * 3.2 + fullGain + crowdNow * C.COMFORT_CROWD_BOOST -
          distCost(comfort.dist, C.COMFORT_PROBE * 1.6) * 0.52 - risk * 0.35;
        push(I.WANDER, 4, -1, comfort.x, comfort.y, u, GK.COMFORT);
      }
    }

    const canFlee = (predTrigger && w.time >= a.fleeCd[i]) || attacker >= 0;
    if (canFlee) {
      const threatX = predTrigger ? thr.x : (attacker >= 0 ? a.x[attacker] : a.x[i]);
      const threatY = predTrigger ? thr.y : (attacker >= 0 ? a.y[attacker] : a.y[i]);
      const dangerU = predTrigger ? thr.level : 0.45;
      const fleeW = g.flight * (1 - g.boldness / 200) * dangerU;      /* 掷一次“这次会不会被危险感推着跑”：命中给逃跑加权，没命中压低但不删候选 */
      const panic = rng.next() < fleeP;
      let u = dangerU * 1.8 + fleeP * 2.2 + (panic ? 1.6 : -0.6);
      if (attacker >= 0) u += 0.8;
      if (fleeW > 0.02) u += fleeW / 200;
      push(I.FLEE, 0, -1, threatX, threatY, Math.max(0.02, u));
      /* 打：只在"值得"或"退无可退"时出现；血量越高越敢追着打 */
      if (predTrigger && thr.idx >= 0 && !(hpR < C.HUNT_ABORT_HP && a.hurt[i] > 0)) {
        const courage = 0.25 + 0.75 * hpR;
        const fightW = g.boldness * g.aggression / 100 * (1 - thr.level / 2) * courage;
        if (fightW > 25) {
          push(I.CHASE, 2, thr.idx, a.x[thr.idx], a.y[thr.idx],
            fightW / 100 * (0.55 + 0.9 * hpR));
        }
      }
      if (g.ambush > 40) {
        push(I.REST, 0, -1, 0, 0, g.ambush / 100 * dangerU * 0.9);
      }
    }

    if (courtOk) {
      /* 越饿，求偶权重越低：繁殖不能压过“先活下来”。
       * 饱腹 30% 以下开始扣分；低于 20% 不再进入求偶候选（见 courtReady）。 */
      const courtHunger = U.clamp((C.COURT_HUNGER_GATE - satR) / C.COURT_HUNGER_GATE, 0, 1);
      const courtBoost = satR >= C.COURT_BOOST_GATE ? C.COURT_BOOST : 0;
      if (mate.ok) {
        const courtU = 2.0 + (g.fecundity / 100) * 4.0 + (satR - 0.4) * 3.0 + courtBoost -
          distCost(mate.dist, MATE.range) * 0.6 - courtHunger * C.COURT_HUNGER_PENALTY;
        push(I.COURT, 2, mate.idx, a.x[mate.idx], a.y[mate.idx], courtU);
      } else if (mateCall) {
        /* 只追当前仍可交配的异性叫声；双向靠近，接触后由 Repro 立即判定交配。 */
        const target = { x: mateCall.x, y: mateCall.y,
          dist: U.dist(a.x[i], a.y[i], mateCall.x, mateCall.y) };
        const courtU = 1.8 + (g.fecundity / 100) * 3.0 + (satR - 0.4) * 2.0 + courtBoost * 0.75 -
          distCost(target.dist, C.HERD_RANGE_MAX) * 0.45 - courtHunger * C.COURT_HUNGER_PENALTY;
        push(I.COURT, 4, -1, target.x, target.y, courtU);
      }
      /* 附近没有可交配目标、也没有听到有效回应：不生成求偶候选，
       * 继续按觅食/饮水/逃逸/游荡的正常效用抽样。 */
    }

    if (ally.idx >= 0 && ally.score > 0.12) {
      push(I.CHASE, 2, ally.idx, ally.x, ally.y, ally.score * 1.8);
    }

    /* 记忆中的食物点只作为游荡方向使用（见 wanderFoodDir），
     * 不再生成“守食”候选：动物不会站在已经吃空的地点发呆。 */

    /* 游荡不再是默认动作：只有“需要找食物/配偶但眼前没有目标”，
     * 或所有候选都不成立时，才生成普通探索/搜索候选。 */
    const searchFood = !foodVis.ok && satR < EV.P.satietyStop / 100;
    const searchMate = courtOk && !mate.ok && !mateCall;
    if (n === 0 || searchFood || searchMate) {
      const urgentFood = foodVis.ok && satR < C.HUNGER_SAT;
      const urgentScale = urgentFood ? (foodVis.dist < 260 ? 0.015 : 0.06) : 1;
      let wanderU = 0.18 + g.explore / 600;
      if (searchFood) wanderU = 0.55 + g.explore / 400;
      if (searchMate) wanderU = Math.max(wanderU, 0.50 + g.explore / 400);
      push(I.WANDER, 0, -1, 0, 0, wanderU * urgentScale);
    }
    if (n < CAP) {
      let restU = 0.30 + (hpR < 0.5 ? 0.3 : 0);
      if (foodVis.ok && satR < C.HUNGER_SAT) restU *= 0.02;
      push(I.REST, 0, -1, 0, 0, restU);
    }

    /* 正在吃，但当前目标已经基本吃空：只要旁边有更值得吃的东西，立刻换目标，
     * 不再守着剩下的空壳。 */
    if (a.intent[i] === I.FEED && foodVis.ok) {
      const ct = a.tType[i], ci = a.tIdx[i];
      let curLow = true;
      if (ct === 1) curLow = !w.plants.alive[ci] || w.plants.crown[ci] < w.plants.crownMax[ci] * C.FEED_SWITCH_CROWN ||
        w.plants.crown[ci] < C.FEED_SWITCH_MIN;
      else if (ct === 5) curLow = w.seeds.energy[ci] <= 0;
      else if (ct === 0) curLow = w.corpses.nutrition[ci] <= 0;
      else curLow = false;
      const same = (foodVis.tType === ct && foodVis.tIdx === ci);
      if (curLow && !same && foodVis.value >= C.FEED_SWITCH_MIN) {
        const ni = foodVis.tType === 2 ? I.CHASE : I.FEED;
        const nx = foodVis.tType === 2 ? a.x[foodVis.tIdx]
          : foodVis.tType === 1 ? w.plants.x[foodVis.tIdx]
          : foodVis.tType === 5 ? w.seeds.x[foodVis.tIdx] : w.corpses.x[foodVis.tIdx];
        const ny = foodVis.tType === 2 ? a.y[foodVis.tIdx]
          : foodVis.tType === 1 ? w.plants.y[foodVis.tIdx]
          : foodVis.tType === 5 ? w.seeds.y[foodVis.tIdx] : w.corpses.y[foodVis.tIdx];
        setIntent(w, i, ni, foodVis.tType, foodVis.tIdx, nx, ny, 0.9);
        return;
      }
    }

    /* 4. 惯性 + 重要度倍率 + 抽样 */
    for (let k = 0; k < n; k++) {
      let u = cU[k];
      if (cIntent[k] === a.intent[i]) u += C.INERTIA_CURRENT;
      else if ((cIntent[k] === I.FEED && a.intent[i] === I.GUARD) ||
        (cIntent[k] === I.GUARD && a.intent[i] === I.FEED) ||
        (cIntent[k] === I.CHASE && a.intent[i] === I.FEED) ||
        (cIntent[k] === I.FEED && a.intent[i] === I.CHASE)) u += C.INERTIA_FAMILY;
      const priMul = 1 + (PRI[cIntent[k]] - 1) * C.PRIORITY_WEIGHT;
      const eff = Math.max(0, u) * priMul;
      cU[k] = u;
      cEff[k] = eff;
      weights[k] = Math.pow(eff, C.UTILITY_EXP);
    }
    const pick = U.sampleWeights(weights, rng);

    /* 全部负 -> 休息或游荡 */
    let idx = pick;
    if (idx < 0) {
      idx = n - 1;
      for (let k = 0; k < n; k++) if (cIntent[k] === I.WANDER) { idx = k; break; }
    }

    const cur = a.intent[i];
    const nextI = cIntent[idx];

    /* 5. 迟滞：用“效用 × 重要度”比较，不再让静态优先级无条件打断。
     * 重要行为（逃逸/饮水/追击/求偶）天然更容易被抽中，但仍要有实际收益；
     * 低收益的求偶不能仅凭优先级把正在摄食/迁移的个体拉走。 */
    if (nextI !== cur) {
      if (a.holdDecs[i] > 0) { a.holdDecs[i]--; return; }
      const curEff = Math.max(0, a.uCur[i]) *
        (1 + (PRI[cur] - 1) * C.PRIORITY_WEIGHT);
      const betterU = cEff[idx] > curEff * (1 + C.INTERRUPT_GAIN) + 0.02;
      if (!betterU) return;

      if (a.residence[i] <= 1) a.switchStreak[i]++; else a.switchStreak[i] = 0;
      if (a.switchStreak[i] >= 2) { a.holdDecs[i] = 2; a.switchStreak[i] = 0; }

      setIntent(w, i, nextI, cTType[idx], cTIdx[idx], cTX[idx], cTY[idx], cU[idx], cGoalKind[idx]);
      if (nextI === I.WANDER && cTType[idx] !== 4) {
        a.tType[i] = 0;
        navPoint(w, i, senseRange);
      }
      return;
    }

    /* 维持当前意图，但更新目标（目标死了 / 空了就立刻换） */
    if (nextI === I.WANDER) {
      /* 抽中的是有明确方向的游荡（舒适点/群居锚点/听觉食物方向）。
       * 只有新目标通过 goalReplaceAllowed 才覆盖旧承诺；随机游荡
       * 不会每秒把舒适迁徙/群居目标重算掉。 */
      if (cTType[idx] === 4) {
        if (goalReplaceAllowed(w, i, cGoalKind[idx], cTX[idx], cTY[idx], cU[idx])) {
          setPointGoal(w, i, cGoalKind[idx], cTX[idx], cTY[idx], cU[idx]);
          a.uCur[i] = cU[idx];
        }
      } else if (!a.goalKind[i] || a.goalDone[i]) {
        /* 没有承诺目标时才生成新的普通游荡点。 */
        a.tType[i] = 0;
        navPoint(w, i, senseRange);
      }
    } else {
      a.uCur[i] = cU[idx];
    }
    if (nextI === I.FEED || nextI === I.CHASE) {
      const ti = a.tIdx[i];
      const dead = ti < 0 || (a.tType[i] === 1 && (!w.plants.alive[ti] ||
        w.plants.crown[ti] < w.plants.crownMax[ti] * C.FEED_SWITCH_CROWN ||
        w.plants.crown[ti] < C.FEED_SWITCH_MIN)) ||
        (a.tType[i] === 2 && !w.animals.alive[ti]) ||
        (a.tType[i] === 3 && (!w.corpses.alive[ti] || w.corpses.nutrition[ti] <= 0)) ||
        (a.tType[i] === 5 && (!w.seeds || !w.seeds.alive[ti] || !w.seeds.landed[ti] || w.seeds.energy[ti] <= 0));
      if (dead) {
        /* 旧目标没了：换成这次决策抽到的同类目标，抽不到就先游荡。
         * 若抽到的还是同一个已吃空目标，不再原地啃空壳。 */
        const sameLow = cTType[idx] === a.tType[i] && cTIdx[idx] === ti;
        if (cTIdx[idx] >= 0 && !sameLow &&
          (cTType[idx] === 1 || cTType[idx] === 2 || cTType[idx] === 3 || cTType[idx] === 5)) {
          setIntent(w, i, nextI, cTType[idx], cTIdx[idx], cTX[idx], cTY[idx], cU[idx]);
        } else {
          setIntent(w, i, I.WANDER, 0, -1, 0, 0, 0.4);
          navPoint(w, i, senseRange);
        }
        return;
      }
      /* 锁定保持：目标还活着就绝不换（§8.3），否则会一秒换一株、永远追不到 */
    } else if (nextI === I.COURT) {
      if (!w.animals.alive[a.tIdx[i]]) {
        if (cTIdx[idx] >= 0) a.tIdx[i] = cTIdx[idx];
        return;
      }
    }
  }

  function targetLabel(w, tType, tIdx) {
    if (tType === 1) return '树冠 #' + tIdx;
    if (tType === 2) {
      const a = w.animals;
      if (tIdx < 0 || !a.alive[tIdx]) return '目标动物 #' + tIdx;
      const sp = w.speciesMap.get(a.speciesId[tIdx]);
      return 'S' + a.speciesId[tIdx] + ' ' +
        (sp ? (EV.Species.displayName(sp) || '未知') : '未知') + ' #' + tIdx;
    }
    if (tType === 3) return '尸体 #' + tIdx;
    if (tType === 5) return '种子 #' + tIdx;
    if (tType === 4) return '坐标点';
    return '—';
  }

  /* 查看面板/画布共用的目标快照。只读，不改变决策。
   * 移动目的和攻击目标分开返回：追击猎物时两者可能相同，但逃跑时
   * tx/ty 是威胁位置，不能当成“要去的地方”画成前进箭头。 */
  function goalInfo(w, i) {
    const a = w.animals;
    const kind = a.goalKind[i];
    const t = a.tType[i], ti = a.tIdx[i];
    let tx = a.tx[i], ty = a.ty[i];
    if (t === 1 && ti >= 0 && w.plants.alive[ti]) { tx = w.plants.x[ti]; ty = w.plants.y[ti]; }
    else if (t === 2 && ti >= 0 && a.alive[ti]) { tx = a.x[ti]; ty = a.y[ti]; }
    else if (t === 3 && ti >= 0 && w.corpses.alive[ti]) { tx = w.corpses.x[ti]; ty = w.corpses.y[ti]; }
    else if (t === 5 && ti >= 0 && w.seeds && w.seeds.alive[ti]) { tx = w.seeds.x[ti]; ty = w.seeds.y[ti]; }
    const dist = U.dist(a.x[i], a.y[i], tx, ty);
    let attack = '';
    let attackIdx = -1;
    if ((a.intent[i] === I.CHASE || a.intent[i] === I.COUNTER) && t === 2 && ti >= 0 && a.alive[ti]) {
      attackIdx = ti;
      attack = (a.intent[i] === I.COUNTER ? '反击 ' : '') +
        targetLabel(w, 2, ti) + '，距离 ' + Math.round(dist) + 'px' +
        (a.intent[i] === I.COUNTER ? '' : '，估算成功率 ' +
          Math.round(huntSuccess(w, i, ti) * 100) + '%');
    }
    let status = '锁定';
    if (a.goalDone[i]) status = '已到达';
    else if (a.goalStuck[i] >= C.GOAL_STUCK_LIMIT) status = '重寻路';
    else if (a.goalStuck[i] > 0) status = '绕障中';
    let move = '无';
    if (kind === GK.FLEE) {
      move = '远离威胁 ' + targetLabel(w, t, ti) + '，当前航向 ' +
        Math.round(a.dir[i] * 180 / Math.PI) + '°';
    } else if (kind === GK.REST) {
      move = '原地休息';
    } else if (kind === GK.NONE) {
      move = '无明确目的地（局部游荡）';
    } else {
      const what = (kind === GK.FOOD && t !== 4) ? '前往食物 ' + targetLabel(w, t, ti)
        : (kind === GK.HUNT && t === 2) ? '追击猎物 ' + targetLabel(w, 2, ti)
          : '前往' + GKNAME[kind] + (t === 4 ? '' : ' ' + targetLabel(w, t, ti));
      move = what + ' · 目的地 (' + Math.round(tx) + ', ' + Math.round(ty) + ') · 距离 ' +
        Math.round(dist) + 'px · ' + status;
    }
    return { kind: kind, kindName: GKNAME[kind] || '无', move: move, attack: attack,
      x: tx, y: ty, dist: dist, targetType: t, targetIdx: ti, attackIdx: attackIdx,
      status: status, score: a.goalScore[i], until: a.goalUntil[i], stuck: a.goalStuck[i] };
  }

  /* 查看面板用的主任务名称；没有主任务时显示“无”。 */
  function mainTaskName(w, i) {
    const a = w.animals;
    if (!a.majorOn[i]) return '无';
    const name = INAME[a.majorIntent[i]] || '任务';
    if (a.majorTType[i] === 2 && a.majorTIdx[i] >= 0) {
      return name + '：' + targetLabel(w, 2, a.majorTIdx[i]);
    }
    if (a.majorTType[i] === 1 && a.majorTIdx[i] >= 0) return name + '：树冠';
    if (a.majorTType[i] === 3 && a.majorTIdx[i] >= 0) return name + '：尸体';
    if (a.majorTType[i] === 5 && a.majorTIdx[i] >= 0) return name + '：种子';
    if (a.majorTType[i] === 4) return name + '：听到的信号点';
    return name + '（搜索目标中）';
  }

  /* 把“为什么做这件事”翻译成人能读懂的一句话，供查看面板显示。
   * 只读取当前状态，不参与决策，因此不会反过来影响行为。 */
  function describe(w, i) {
    const a = w.animals;
    if (!a.alive[i]) return '已死亡';
    const satR = a.sat[i] / Math.max(1, a.satMax[i]);
    const wtrR = a.water[i] / Math.max(1, a.wMax[i]);
    const hpR = a.hp[i] / Math.max(1, a.hpMax[i]);
    const it = a.intent[i];
    const pct = (x) => (x * 100).toFixed(0) + '%';
    const tt = a.tType[i], ti = a.tIdx[i];
    let target = '目标';
    if (tt === 1 && ti >= 0) target = '树冠';
    else if (tt === 2 && ti >= 0) {
      const sp = w.speciesMap.get(w.animals.speciesId[ti]);
      target = sp ? (EV.Species.displayName(sp) || '猎物') : '猎物';
    } else if (tt === 3 && ti >= 0) target = '尸体';
    else if (tt === 5 && ti >= 0) target = '种子';
    else if (tt === 4) target = (GKNAME[a.goalKind[i]] || '路径点');
    const eatTail = a.eatT[i] > 0 ? '，进食倒计时 ' + a.eatT[i].toFixed(1) + ' 秒' : '';

    if (it === I.DRINK) {
      if (wtrR < C.WATER_GATE) return '因为严重缺水（水分 ' + pct(wtrR) + '），决定立即去最近的 ' + target + ' 补水';
      return '因为水分偏低（水分 ' + pct(wtrR) + '），决定去 ' + target + ' 补水';
    }
    if (it === I.FEED) {
      const why = satR < C.HUNGER_SAT ? '因为饥饿（饱腹 ' + pct(satR) + '）' : '因为需要补充能量（饱腹 ' + pct(satR) + '）';
      return why + '，决定吃' + target + eatTail;
    }
    if (it === I.CHASE) {
      let chance = '未知';
      if (tt === 2 && ti >= 0 && w.animals.alive[ti]) {
        chance = pct(huntSuccess(w, i, ti));
      }
      return '因为饥饿（饱腹 ' + pct(satR) + '），估算捕猎成功率约 ' + chance + '，决定追击 ' + target;
    }
    if (it === I.FLEE) {
      const panic = (a.danger[i] || 0) >= C.FLEE_PANIC_DANGER ? '（超过恐慌阈值，保命优先）' : '';
      return '因为附近有捕食者（危险感 ' + pct(a.danger[i] || 0) + '）' + panic + '，决定逃逸';
    }
    if (it === I.COUNTER) {
      return '因为被大型捕食者贴近、判断跑不掉（HP ' + pct(hpR) + '，体型 ' +
        a.size[i].toFixed(2) + '），决定反击 ' + target;
    }
    if (it === I.COURT) return '因为已到繁殖期且饱腹 ' + pct(satR) + '，决定求偶';
    if (it === I.MATE) return '因为求偶成功，决定交配';
    if (it === I.GUARD) return '因为记得附近有食物，决定守在食物点';
    if (it === I.REST) return '因为体力/健康偏低（HP ' + pct(hpR) + '），决定休息恢复';
    if (it === I.WANDER) {
      if (a.goalKind[i] === GK.COMFORT) {
        const here = comfortStressAt(w, i, a.x[i], a.y[i]);
        const there = comfortStressAt(w, i, a.tx[i], a.ty[i]);
        const hot = (a.heatStress[i] || 0) > (a.coldStress[i] || 0);
        const crowd = crowdStressAt(w, i, a.x[i], a.y[i]);
        const terrain = EV.Terrain.habitatAt(w.terrain, a.x[i], a.y[i]);
        const tail = a.goalStuck[i] > 0 ? '；路上受阻，正在换一侧绕行' : '';
        return '因为当前舒适感偏低（' + pct(a.comfort[i]) + '；' +
          (crowd > 0.20 ? '周围拥挤 ' + pct(crowd) : (hot ? '偏热' : '温度/地形压力')) +
          '，主导地形 ' + terrain + '），决定迁往压力更小的地点（预计降低 ' +
          pct(Math.max(0, here - there)) + '）' + tail;
      }
      if (a.goalKind[i] === GK.HERD) {
        return '因为饱腹尚可（' + pct(satR) + '），决定前往同种群中心，保持群体联系';
      }
      if (satR < C.HUNGER_SAT) return '因为暂时没找到高把握食物，决定沿当前探索目标游荡搜索（饱腹 ' + pct(satR) + '）';
      return '因为当前没有更紧急的需求，决定前往附近的探索点';
    }
    return '当前意图：' + (INAME[it] || '—');
  }

  EV.Behavior = {
    I: I,
    PRI: PRI,
    INAME: INAME,
    GK: GK,
    GKNAME: GKNAME,
    describe: describe,
    goalInfo: goalInfo,
    goalUsable: goalUsable,
    mainTaskName: mainTaskName,
    resumeTask: resumeMajor,
    crowdStressAt: crowdStressAt,

    decideBatch(w, batch, batchCount) {
      const a = w.animals;
      const n = Math.max(1, batchCount || 10);
      if (EV.Communication) EV.Communication.step(w);
      for (let i = 0; i < a.cap; i++) {
        if (!a.alive[i]) continue;
        if ((i % n) !== batch) continue;
        decide(w, i);
      }
    },

    setIntent: setIntent,
    decide: decide,
    courtReady: courtReady,
    pairHuntMult: pairHuntMult,
    packHuntMult: packHuntMult,
    findComfort: findComfort,

    intentName(i) { return INAME[i] || '—'; }
  };
})();



