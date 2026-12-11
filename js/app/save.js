/* 演化 · 存档与自定义物种
 * - 世界档：完整保存世界池、基因组、物种、地形、历史、随机数状态。
 * - 物种档：保存自定义投放表单的参数，可命名、存入菜单、导入。
 * - 默认固定到项目 data 目录：<项目>/data/worlds 与 data/species，由本地 server.js 读写。
 * - 如果没有启动本地服务，则退回 File System Access API，由用户选择一个文件夹。
 * - 所有文件都带固定 format + version；格式不符或版本不符直接报错、不加载。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;

  const SAVE_FORMAT = 'evolution-world';
  const SPECIES_FORMAT = 'evolution-species';
  const SAVE_VERSION = 1;
  const SPECIES_VERSION = 1;
  const ROOT_DB = 'evolve-save-fs';
  const ROOT_STORE = 'handles';
  const ROOT_KEY = 'root';
  const LOCAL_SPECIES_KEY = 'evolve.custom-species.v1';
  const DATA_API = '/api/data';
  const POOL_NAMES = ['plants', 'animals', 'corpses', 'seeds'];
  const REQUIRED_POOL_NAMES = ['plants', 'animals', 'corpses'];
  const OPTIONAL_POOL_FIELDS = {
    plants: ['crownBase', 'coldHardiness', 'temp', 'coldFactor', 'heatStress', 'metabCold',
      'thornGene', 'thornEff', 'thornSharp', 'shadeTol', 'lowLightTol', 'swampTol', 'aquatic',
      'shareS', 'shareM', 'shareD', 'rootDepth', 'waterCover', 'longevity', 'hab',
      'snowCov', 'swampCov', 'rockCov', 'surfCached', 'grazeUntil', 'habFit', 'fitReady'],
    animals: ['eatT', 'eatMax', 'fur', 'damageReduction', 'temp', 'coldStress', 'heatStress',
      'avoidPlant', 'avoidUntil', 'swampAdapt', 'footAquatic', 'waterAffinity', 'rockAdapt', 'snowAffinity',
      'comfort', 'goalKind', 'goalT', 'goalUntil', 'goalScore', 'goalStuck', 'goalDone', 'goalFail',
      'goalSide', 'counterCd', 'mateCd', 'majorOn', 'majorIntent', 'majorTType', 'majorTIdx',
      'majorX', 'majorY', 'majorUntil', 'majorScore'],
    corpses: ['cause', 'hab'],
    seeds: ['aquatic', 'hab']
  };

  let rootHandle = null;
  let worldsHandle = null;
  let speciesHandle = null;
  let serverMode = false;
  let dataRoot = 'data';

  function fail(msg) { throw new Error(msg); }
  function need(ok, msg) { if (!ok) fail(msg); }
  function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
  function isInt(v, min, max) {
    return isNum(v) && Math.floor(v) === v && v >= min && v <= max;
  }
  function copyPlain(v) { return JSON.parse(JSON.stringify(v)); }

  /* ---------------- 世界参数快照 ---------------- */

  /* 存档里的参数只允许覆盖当前 EV.P 已存在的数值键，避免旧档或手改文件
   * 往全局对象里塞入任意字段。PMETA 没列出的运行参数（断崖变异等）单独给范围。 */
  const EXTRA_PARAM_BOUNDS = {
    mutationJumpRate: [0, 1],
    mutationJumpMin: [0, 1],
    mutationJumpMax: [0, 1],
    mutationJumpPow: [0.1, 10],
    maxSpeedIndex: [0, EV.CFG.SPEEDS.length - 1]
  };

  function paramBounds(k) {
    for (let i = 0; i < EV.PMETA.length; i++) {
      const m = EV.PMETA[i];
      if (m.k === k) return [m.min, m.max];
    }
    return EXTRA_PARAM_BOUNDS[k] || [0, 100000];
  }

  function snapshotParams() {
    const out = {};
    for (const k in EV.P) {
      if (typeof EV.P[k] === 'number' && Number.isFinite(EV.P[k])) out[k] = EV.P[k];
    }
    return out;
  }

  function validateParams(raw) {
    need(raw && typeof raw === 'object' && !Array.isArray(raw), '世界参数表非法');
    for (const k in raw) {
      if (!Object.prototype.hasOwnProperty.call(EV.P, k)) continue;
      const v = raw[k];
      need(isNum(v), '世界参数 ' + k + ' 不是有效数字');
      const b = paramBounds(k);
      need(v >= b[0] && v <= b[1], '世界参数 ' + k + ' 越界：' + v + '，应在 ' + b[0] + '~' + b[1]);
    }
  }

  /* 在 buildWorld 全部校验通过后才写 EV.P；坏档不会改当前参数。 */
  function applySavedParams(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
    let n = 0;
    for (const k in raw) {
      if (!Object.prototype.hasOwnProperty.call(EV.P, k)) continue;
      const b = paramBounds(k);
      EV.P[k] = U.clamp(raw[k], b[0], b[1]);
      n++;
    }
    return n;
  }

  /* ---------------- 序列化 ---------------- */

  function packGenome(g) {
    if (!g) return null;
    const out = {};
    for (const k in g) {
      if (k === '_vec') continue;
      const v = g[k];
      if (k === 'flavor') out.flavor = Array.from(v);
      else if (k === 'sbM' || k === 'sbF') out[k] = Object.assign({}, v);
      else out[k] = v;
    }
    return out;
  }

  function packSpecies(sp) {
    const out = {};
    for (const k in sp) {
      const v = sp[k];
      if (k === 'centroid' || k === 'image') out[k] = Array.from(v);
      else out[k] = copyPlain(v);
    }
    return out;
  }

  function packPool(pool) {
    const out = { cap: pool.cap, fields: {}, free: { top: pool.free.top, arr: Array.from(pool.free.arr) } };
    for (const k in pool) {
      if (k === 'cap' || k === 'free') continue;
      const v = pool[k];
      if (v && v.length === pool.cap) out.fields[k] = Array.from(v);
    }
    return out;
  }

  function packPendingSeeds(w) {
    if (!w.plants || !w.plants.seedBuf) return [];
    const out = [];
    for (let i = 0; i < w.plants.cap; i++) {
      if (!w.plants.alive[i]) continue;
      const buf = w.plants.seedBuf[i];
      const acc = w.plants.seedAccum ? w.plants.seedAccum[i] : 0;
      if ((!buf || !buf.length) && !(acc > 0)) continue;
      out.push({
        i: i,
        accum: acc || 0,
        items: (buf || []).map(s => ({ genome: s.genome, sex: s.sex, energy: s.energy, dispersal: s.dispersal }))
      });
    }
    return out;
  }

  function packWorld(w) {
    return {
      width: w.width, height: w.height,
      time: w.time, stepIndex: w.stepIndex, day: w.day,
      preset: w.preset,
      rng: { seed: w.rng.seed, state: w.rng.state() },
      params: snapshotParams(),
      terrain: {
        width: w.terrain.width, height: w.terrain.height,
        puddles: w.terrain.puddles.map(x => ({ x: x.x, y: x.y, r: x.r, group: x.group || '', kind: x.kind || 'lake' })),
        mountains: (w.terrain.mountains || w.terrain.rocks || []).map(x => ({
          x: x.x, y: x.y, r: x.r, rx: x.rx || x.r, ry: x.ry || x.r,
          group: x.group || '', mountain: 1
        })),
        snow: (w.terrain.snow || []).map(x => ({ x: x.x, y: x.y, rx: x.rx, ry: x.ry, ice: x.ice ? 1 : 0, group: x.group || '' })),
        swamps: (w.terrain.swamps || []).map(x => ({ x: x.x, y: x.y, rx: x.rx, ry: x.ry, group: x.group || '' }))
      },
      pools: {
        plants: packPool(w.plants),
        animals: packPool(w.animals),
        corpses: packPool(w.corpses),
        seeds: packPool(w.seeds)
      },
      pendingSeeds: packPendingSeeds(w),
      gstore: {
        list: w.gstore.list.map(packGenome),
        free: Array.from(w.gstore.free)
      },
      speciesList: w.speciesList.map(packSpecies),
      nextSpeciesId: w.nextSpeciesId,
      counts: Object.assign({}, w.counts),
      stats: Object.assign({}, w.stats),
      energy: Object.assign({}, w.energy),
      climate: w.climate ? Object.assign({}, w.climate) : null,
      events: copyPlain(w.events),
      eventSeq: w.eventSeq,
      history: copyPlain(w.history),
      init: Object.assign({}, w.init)
    };
  }

  /* ---------------- 校验 ---------------- */

  function validateGenome(g, where) {
    need(g && typeof g === 'object', where + ' 不是对象');
    const nums = [
      'fecundity', 'birthCount', 'longevity', 'larvalDays', 'reproMode', 'mutationRate',
      'size', 'legs', 'eyes', 'nose', 'attack', 'cannibalism', 'herding', 'communication', 'satiety',
      'digestPlant', 'digestMeat', 'birthEnergy',
      'height', 'rootAbsorb', 'rootStore', 'crownRecover', 'crownSolar', 'crownEvap', 'crownShape', 'leafShape',
      'boldness', 'aggression', 'flight', 'ambush', 'sociability', 'explore'
    ];
    for (const k of nums) need(isNum(g[k]), where + ' 的 ' + k + ' 不是有效数字');
    need(g.kind === 0 || g.kind === 1, where + ' 的 kind 非法');
    need(isInt(g.role, 0, 3), where + ' 的 role 非法');
    if (g.fur != null) need(isNum(g.fur) && g.fur >= 0 && g.fur <= 1, where + ' 的 fur 非法');
    if (g.thorn != null) need(isNum(g.thorn) && g.thorn >= 0 && g.thorn <= 100, where + ' 的 thorn 非法');
    if (g.swampTol != null) need(isNum(g.swampTol) && g.swampTol >= 0 && g.swampTol <= 1, where + ' 的 swampTol 非法');
    if (g.swampAdapt != null) need(isNum(g.swampAdapt) && g.swampAdapt >= 0 && g.swampAdapt <= 1, where + ' 的 swampAdapt 非法');
    for (const k of ['footAquatic', 'waterAffinity', 'rockAdapt', 'snowAffinity']) {
      if (g[k] != null) need(isNum(g[k]) && g[k] >= 0 && g[k] <= 1, where + ' 的 ' + k + ' 非法');
    }
    if (g.aquatic != null) need(isNum(g.aquatic) && g.aquatic >= 0 && g.aquatic <= 1, where + ' 的 aquatic 非法');
    need(isInt(g.sig, 0, 3), where + ' 的食性签名非法');
    need(Array.isArray(g.flavor) && g.flavor.length === 5, where + ' 的口味数组长度必须为 5');
    for (let i = 0; i < 5; i++) need(isNum(g.flavor[i]) && g.flavor[i] >= 0 && g.flavor[i] <= 1, where + ' 的口味值越界');
    for (const k of ['sbM', 'sbF']) {
      need(g[k] && typeof g[k] === 'object', where + ' 缺少 ' + k);
      for (const b in g[k]) need(isNum(g[k][b]), where + ' 的 ' + k + '.' + b + ' 非法');
    }
  }

  function unpackGenome(raw, where) {
    validateGenome(raw, where);
    const g = {};
    for (const k in raw) g[k] = raw[k];
    /* 旧档没有种子基因：补默认值，不把老存档的植物种子能力归零。 */
    const sd = {
      seedEnergy: EV.Loci.SEED_ENERGY_DEF.plant,
      seedMass: EV.Loci.SEED_MASS_DEF.plant,
      seedWater: EV.Loci.SEED_WATER_DEF.plant,
      seedMetab: EV.Loci.SEED_METAB_DEF.plant,
      seedDispersal: EV.Loci.SEED_DISPERSAL_DEF.plant,
      seedGermTime: EV.Loci.SEED_GERM_DEF.plant
    };
    for (const k in sd) if (!isNum(g[k])) g[k] = sd[k];
    if (!isNum(g.thorn)) g.thorn = 0;   // 旧档没有刺基因：开局仍无刺
    if (!isNum(g.swampTol)) g.swampTol = 0;       // 旧档没有耐涝基因
    if (!isNum(g.swampAdapt)) g.swampAdapt = 0;   // 旧档没有沼泽适应基因
    if (!isNum(g.aquatic)) g.aquatic = 0;         // 旧档没有水生适应
    if (!isNum(g.footAquatic)) g.footAquatic = 0;
    if (!isNum(g.waterAffinity)) g.waterAffinity = 0;
    if (!isNum(g.rockAdapt)) g.rockAdapt = 0;
    if (!isNum(g.snowAffinity)) g.snowAffinity = 0;
    if (g.fur == null) {
      const rk = EV.Loci.ROLE_KEY[g.role] || 'herb';
      g.fur = g.kind === 1 ? (EV.Loci.FUR_DEF[rk] != null ? EV.Loci.FUR_DEF[rk] : 0.5) : 0;
    }
    g.crownShape = g.kind === 0 ? Math.max(0, Math.min(3, Math.round(g.crownShape || 0))) : 0;
    g.leafShape = g.crownShape;
    g.flavor = Float32Array.from(raw.flavor);
    g.sbM = Object.assign({}, raw.sbM);
    g.sbF = Object.assign({}, raw.sbF);
    g._vec = null;
    g.sig = EV.Genome.signatureOf(g);
    return g;
  }

  function validateSpecies(sp, idx) {
    const where = '物种[' + idx + ']';
    need(sp && typeof sp === 'object', where + ' 不是对象');
    need(isInt(sp.id, 1, 1000000), where + ' 的 id 非法');
    need(sp.kind === 0 || sp.kind === 1, where + ' 的 kind 非法');
    need(isInt(sp.role, 0, 3), where + ' 的 role 非法');
    need(isInt(sp.sig, 0, 3), where + ' 的 sig 非法');
    need(typeof sp.name === 'string' && sp.name.length > 0 && sp.name.length <= 60, where + ' 的名称非法');
    const vn = sp.kind === 1 ? 23 : 19;
    const vnOld = sp.kind === 1 ? 23 : 13;
    need(Array.isArray(sp.centroid) && (sp.centroid.length === vn || sp.centroid.length === vnOld),
      where + ' 的判种向量长度应为 ' + vn + '（旧档为 ' + vnOld + '）');
    for (const v of sp.centroid) need(isNum(v), where + ' 的判种向量含非数字');
    need(Array.isArray(sp.image) && sp.image.length === 5, where + ' 的食物画像长度应为 5');
    for (const v of sp.image) need(isNum(v), where + ' 的食物画像含非数字');
    const nums = ['meanSim', 'sdSim', 'm2', 'cut', 'count', 'peak', 'bornDay', 'imageN', 'overflowCount', 'emptySince', 'parentSpecies', 'births', 'deaths', 'colorSlot'];
    for (const k of nums) need(isNum(sp[k]), where + ' 的 ' + k + ' 非法');
    need(sp.color && typeof sp.color.fill === 'string' && typeof sp.color.stroke === 'string' && isNum(sp.color.hue), where + ' 的颜色非法');
    need(typeof sp.founderPair === 'boolean', where + ' 的 founderPair 非法');
  }

  function unpackSpecies(sp, idx) {
    validateSpecies(sp, idx);
    const out = {};
    for (const k in sp) out[k] = sp[k];
    out.centroid = Array.from(sp.centroid);
    if (out.kind === 0 && out.centroid.length === 13) {
      /* 旧版植物判种向量没有 6 个种子基因；补 0 保持原 13 维比较结果不变。 */
      out.centroid = out.centroid.concat([0, 0, 0, 0, 0, 0]);
    }
    out.centroid = Float32Array.from(out.centroid);
    out.image = Float32Array.from(sp.image);
    out.color = Object.assign({}, sp.color);
    return out;
  }

  function validatePool(raw, name) {
    need(raw && typeof raw === 'object', name + ' 池缺失');
    need(isInt(raw.cap, 1, 10000), name + ' 池容量非法');
    need(raw.fields && typeof raw.fields === 'object', name + ' 池字段缺失');
    const blank = EV.Pools[name](raw.cap);
    const optional = OPTIONAL_POOL_FIELDS[name] || [];
    const required = Object.keys(blank).filter(k => k !== 'cap' && k !== 'free');
    for (const k of required) {
      const arr = raw.fields[k];
      if (arr == null && optional.indexOf(k) >= 0) continue;
      need(Array.isArray(arr) && arr.length === raw.cap, name + ' 池字段 ' + k + ' 长度不符');
      for (let i = 0; i < arr.length; i++) need(isNum(arr[i]), name + ' 池字段 ' + k + ' 在 #' + i + ' 不是数字');
    }
    need(Array.isArray(raw.fields.alive), name + ' 池缺少 alive');
    for (let i = 0; i < raw.fields.alive.length; i++) {
      need(raw.fields.alive[i] === 0 || raw.fields.alive[i] === 1, name + ' 池 alive 只能是 0/1');
    }
    return raw;
  }

  function unpackPool(raw, name) {
    validatePool(raw, name);
    const pool = EV.Pools[name](raw.cap);
    const optional = OPTIONAL_POOL_FIELDS[name] || [];
    for (const k in pool) {
      if (k === 'cap' || k === 'free') continue;
      const src = raw.fields[k];
      if (!src) {
        /* 旧版 v1 世界档没有 crownBase：当时 crownMax 就是基因原本上限，
         * 直接把 crownMax 当作 base，老存档保持原来的冠幅，不做 2 倍扩容。 */
        if (name === 'plants' && k === 'crownBase') {
          const cm = raw.fields.crownMax;
          for (let i = 0; i < pool.crownBase.length; i++) pool.crownBase[i] = cm && isNum(cm[i]) ? cm[i] : 1;
          continue;
        }
        /* 新增的纯表现/计时字段允许旧档缺失，保持数组默认 0。 */
        if (optional.indexOf(k) >= 0) continue;
        fail(name + ' 池缺少字段 ' + k);
      }
      const dst = pool[k];
      for (let i = 0; i < dst.length; i++) dst[i] = src[i];
    }
    /* 空闲链按存活位重建，避免存档里的 free 链被篡改后分配越界 */
    pool.free.arr.fill(0);
    let top = 0;
    for (let i = pool.cap - 1; i >= 0; i--) {
      if (!pool.alive[i]) pool.free.arr[top++] = i;
    }
    pool.free.top = top;
    return pool;
  }

  function validateWorldFile(data) {
    need(data && typeof data === 'object', '存档内容不是对象');
    need(data.format === SAVE_FORMAT, '不是《演化》世界存档（format 不符）');
    need(data.version === SAVE_VERSION, '存档版本不符：需要 v' + SAVE_VERSION + '，文件为 v' + data.version);
    const d = data.world;
    need(d && typeof d === 'object', '存档缺少 world');
    need(isNum(d.width) && d.width >= EV.CFG.WORLD_MIN_W && d.width <= EV.CFG.WORLD_MAX_W, '世界宽度非法');
    need(isNum(d.height) && d.height >= EV.CFG.WORLD_MIN_H && d.height <= EV.CFG.WORLD_MAX_H, '世界高度非法');
    for (const k of ['time', 'stepIndex', 'day']) need(isNum(d[k]) && d[k] >= 0, '世界 ' + k + ' 非法');
    need(typeof d.preset === 'string' && d.preset.length > 0, '世界预设名非法');
    need(d.rng && isNum(d.rng.seed) && isNum(d.rng.state), '随机数状态缺失');
    if (d.params != null) validateParams(d.params);
    const terrainMountains = d.terrain && (d.terrain.mountains || d.terrain.rocks);
    need(d.terrain && Array.isArray(d.terrain.puddles) && Array.isArray(terrainMountains), '地形数据缺失');
    for (const p of d.terrain.puddles) need(isNum(p.x) && isNum(p.y) && isNum(p.r) && p.r > 0, '水坑数据非法');
    for (const p of terrainMountains) {
      need(isNum(p.x) && isNum(p.y) && isNum(p.r) && p.r > 0, '山地数据非法');
      if (p.rx != null || p.ry != null) {
        need(isNum(p.rx) && isNum(p.ry) && p.rx > 0 && p.ry > 0, '山地椭圆数据非法');
      }
    }
    if (d.terrain.snow != null) {
      need(Array.isArray(d.terrain.snow), '冰雪地形数据非法');
      for (const p of d.terrain.snow) {
        need(isNum(p.x) && isNum(p.y) && isNum(p.rx) && isNum(p.ry) && p.rx > 0 && p.ry > 0, '冰雪地形数据非法');
      }
    }
    if (d.terrain.swamps != null) {
      need(Array.isArray(d.terrain.swamps), '沼泽地形数据非法');
      for (const p of d.terrain.swamps) {
        need(isNum(p.x) && isNum(p.y) && isNum(p.rx) && isNum(p.ry) && p.rx > 0 && p.ry > 0, '沼泽地形数据非法');
      }
    }
    need(d.pools && typeof d.pools === 'object', '对象池缺失');
    for (const name of REQUIRED_POOL_NAMES) validatePool(d.pools[name], name);
    if (d.pools.seeds != null) validatePool(d.pools.seeds, 'seeds');
    if (d.pendingSeeds != null) {
      need(Array.isArray(d.pendingSeeds), '体内种子队列非法');
      for (const row of d.pendingSeeds) {
        need(row && isInt(row.i, 0, d.pools.plants.cap - 1), '体内种子母株索引非法');
        need(Array.isArray(row.items) && isNum(row.accum), '体内种子条目非法');
        for (const it of row.items) {
          need(isInt(it.genome, 0, d.gstore.list.length - 1) && d.gstore.list[it.genome], '体内种子基因组非法');
          need(it.sex === 0 || it.sex === 1 || it.sex === 2, '体内种子性别非法');
          need(isNum(it.energy) && it.energy >= 0, '体内种子能量非法');
          need(isNum(it.dispersal) && it.dispersal >= 0, '体内种子飞散距离非法');
        }
      }
    }
    need(d.gstore && Array.isArray(d.gstore.list) && Array.isArray(d.gstore.free), '基因组仓库缺失');
    need(d.gstore.list.length <= 30000, '基因组数量异常');
    for (let i = 0; i < d.gstore.list.length; i++) {
      if (d.gstore.list[i] != null) validateGenome(d.gstore.list[i], '基因组[' + i + ']');
    }
    need(Array.isArray(d.speciesList), '物种表缺失');
    const ids = new Set();
    for (let i = 0; i < d.speciesList.length; i++) {
      validateSpecies(d.speciesList[i], i);
      need(!ids.has(d.speciesList[i].id), '物种 id 重复：' + d.speciesList[i].id);
      ids.add(d.speciesList[i].id);
    }
    need(d.counts && typeof d.counts === 'object', 'counts 缺失');
    need(d.stats && typeof d.stats === 'object', 'stats 缺失');
    need(d.energy && typeof d.energy === 'object', 'energy 缺失');
    need(Array.isArray(d.events), '事件列表缺失');
    need(isNum(d.eventSeq), 'eventSeq 非法');
    need(Array.isArray(d.history), '历史曲线缺失');
    if (d.climate != null) {
      need(typeof d.climate === 'object', '气候状态非法');
      need(typeof d.climate.weather === 'string' && EV.Climate.WEATHERS[d.climate.weather], '气候 weather 非法');
      for (const k of ['weatherLeft', 'nextRollDay', 'cdUntil', 'seasonIndex']) {
        need(isNum(d.climate[k]) && d.climate[k] >= 0, '气候 ' + k + ' 非法');
      }
    }
    need(d.init && typeof d.init === 'object', '初始数量缺失');
    for (const k of ['plants', 'animals', 'corpses', 'herb', 'carn', 'omni']) need(isNum(d.counts[k]), 'counts.' + k + ' 非法');
    for (const k of ['births', 'deaths', 'overflow']) need(isNum(d.stats[k]), 'stats.' + k + ' 非法');
    for (const k of ['photo', 'metab', 'decay']) need(isNum(d.energy[k]), 'energy.' + k + ' 非法');
    for (const k of ['plants', 'herb', 'carn', 'omni']) need(isNum(d.init[k]), 'init.' + k + ' 非法');
    need(d.terrain.width === d.width && d.terrain.height === d.height, '地形尺寸与世界尺寸不一致');
    need(isInt(d.nextSpeciesId, 1, 1000000), 'nextSpeciesId 非法');
    for (const sp of d.speciesList) need(d.nextSpeciesId > sp.id, 'nextSpeciesId 必须大于最大物种 id');
    for (const v of d.gstore.free) need(isInt(v, 0, d.gstore.list.length - 1), '基因组空闲链含非法索引');
    return d;
  }

  function buildWorld(data) {
    const d = validateWorldFile(data);
    const w = {
      width: d.width, height: d.height,
      time: d.time, stepIndex: d.stepIndex, day: d.day,
      preset: d.preset,
      rng: EV.RNG.create(d.rng.seed),
      terrain: null,
      plants: unpackPool(d.pools.plants, 'plants'),
      animals: unpackPool(d.pools.animals, 'animals'),
      corpses: unpackPool(d.pools.corpses, 'corpses'),
      seeds: d.pools.seeds ? unpackPool(d.pools.seeds, 'seeds') : EV.Pools.seeds(EV.CFG.CAP_SEEDS),
      gstore: { list: [], free: Array.from(d.gstore.free) },
      speciesMap: new Map(),
      speciesList: [],
      nextSpeciesId: d.nextSpeciesId,
      grids: {
        plants: EV.Grid.make(EV.CFG.SPATIAL_CELL, d.width, d.height, d.pools.plants.cap),
        animals: EV.Grid.make(EV.CFG.SPATIAL_CELL, d.width, d.height, d.pools.animals.cap),
        corpses: EV.Grid.make(EV.CFG.SPATIAL_CELL, d.width, d.height, d.pools.corpses.cap),
        seeds: EV.Grid.make(EV.CFG.SPATIAL_CELL, d.width, d.height,
          d.pools.seeds ? d.pools.seeds.cap : EV.CFG.CAP_SEEDS)
      },
      counts: Object.assign({}, d.counts),
      stats: Object.assign({}, d.stats),
      energy: Object.assign({}, d.energy),
      climate: null,
      events: copyPlain(d.events),
      eventSeq: d.eventSeq,
      history: copyPlain(d.history),
      init: Object.assign({}, d.init),
      signals: []
    };
    w.rng.setState(d.rng.state);
    w.terrain = {
      width: d.terrain.width, height: d.terrain.height,
      puddles: d.terrain.puddles.map(p => ({ x: p.x, y: p.y, r: p.r, group: p.group || '', kind: p.kind === 'river' ? 'river' : 'lake' })),
      mountains: (d.terrain.mountains || d.terrain.rocks || []).map(p => ({
        x: p.x, y: p.y, r: p.r, rx: p.rx || p.r, ry: p.ry || p.r,
        group: p.group || ('#m' + Math.round(p.x) + '_' + Math.round(p.y)), mountain: 1
      })),
      snow: (d.terrain.snow || []).map(p => ({ x: p.x, y: p.y, rx: p.rx, ry: p.ry, ice: p.ice ? 1 : 0, group: p.group || '' })),
      swamps: (d.terrain.swamps || []).map(p => ({ x: p.x, y: p.y, rx: p.rx, ry: p.ry, group: p.group || '' }))
    };
    w.terrain.rocks = w.terrain.mountains;
    /* biome 场由世界尺寸 + 存档种子确定性重建，不额外存低频网格。
     * 老存档同样适用：水/雪/石位置保留，冷湿干底色和温度按同一种子重算。 */
    EV.Terrain.buildBiome(w.terrain, (d.rng.seed ^ 0x2f6b1a3d) >>> 0);
    w.terrain.surfaceDirty = true;
    w.terrain.humidity = function (x, y) { return EV.Terrain.humidityOf(w.terrain, x, y); };
    EV.Climate.init(w, d.climate || null);

    w.gstore.list = d.gstore.list.map((raw, i) => raw == null ? null : unpackGenome(raw, '基因组[' + i + ']'));
    /* 空闲链按 null 槽位重建，避免存档里的 free 链被篡改后分配越界 */
    w.gstore.free = [];
    for (let i = w.gstore.list.length - 1; i >= 0; i--) {
      if (!w.gstore.list[i]) w.gstore.free.push(i);
    }
    for (const spRaw of d.speciesList) {
      const sp = unpackSpecies(spRaw, spRaw.id);
      w.speciesMap.set(sp.id, sp);
      w.speciesList.push(sp);
    }

    /* 旧档没有种子的体内待产队列：先补空队列。 */
    /* 新增的植物寿命缓存：旧档没有该字段时，用已恢复的基因组补上。 */
    for (let i = 0; i < w.plants.cap; i++) {
      if (!w.plants.alive[i] || w.plants.longevity[i] > 0) continue;
      const g = EV.Genome.get(w.gstore, w.plants.genome[i]);
      if (g) w.plants.longevity[i] = g.longevity || 0;
    }
    w.plants.seedBuf = new Array(w.plants.cap);
    w.plants.seedAccum = new Array(w.plants.cap);
    if (!w.plants.habFit) w.plants.habFit = new Float32Array(w.plants.cap);
    if (!w.plants.fitReady) w.plants.fitReady = new Uint8Array(w.plants.cap);
    for (let i = 0; i < w.plants.cap; i++) { w.plants.seedBuf[i] = []; w.plants.seedAccum[i] = 0; }
    if (Array.isArray(d.pendingSeeds)) {
      for (const row of d.pendingSeeds) {
        if (!w.plants.alive[row.i]) continue;
        w.plants.seedBuf[row.i] = row.items.map(it => ({
          genome: it.genome, sex: it.sex, energy: it.energy, dispersal: it.dispersal
        }));
        w.plants.seedAccum[row.i] = row.accum || 0;
      }
    }

    /* 引用完整性：活体必须指向有效物种、有效基因组 */
    const checkPoolRefs = (pool, name) => {
      for (let i = 0; i < pool.cap; i++) {
        if (!pool.alive[i]) continue;
        need(w.speciesMap.has(pool.speciesId[i]), name + ' #' + i + ' 指向不存在的物种 ' + pool.speciesId[i]);
        need(pool.genome[i] >= 0 && w.gstore.list[pool.genome[i]], name + ' #' + i + ' 指向空基因组');
      }
    };
    checkPoolRefs(w.plants, '植物');
    checkPoolRefs(w.animals, '动物');
    checkPoolRefs(w.seeds, '种子');
    for (let i = 0; i < w.animals.cap; i++) {
      if (w.animals.alive[i] && w.animals.pregGenome[i] >= 0) {
        need(w.gstore.list[w.animals.pregGenome[i]], '动物 #' + i + ' 的胎儿基因组为空');
      }
    }

    /* 繁衍周期迁移：旧档冻结的是当时公式算出的周期，载入后按当前有效繁衍力
     * 重新算一次，食草才会真正吃到 HERB_REPRO_MULT 的提速；公式幂等，
     * 新档重算结果不变。 */
    for (let i = 0; i < w.animals.cap; i++) {
      if (!w.animals.alive[i]) continue;
      const g = EV.Genome.get(w.gstore, w.animals.genome[i]);
      if (!g) continue;
      const base = EV.CFG.REPRO_BASE_ANIMAL * (EV.Genome.roleOfGene(g) === 1 ? EV.CFG.HERB_REPRO_MULT : 1);
      w.animals.reproPeriod[i] = EV.Expr.reproPeriodFromFec(w.animals.fecundity[i], base);
    }

    EV.World.rebuildAll(w);
    EV.World.recount(w);
    /* 参数最后才应用：前面的尺寸、对象池、引用校验任何一步失败，都不会污染当前 EV.P。 */
    const applied = applySavedParams(d.params);
    w.savedParamsApplied = applied;
    return w;
  }

  function serializeWorld(w) {
    return {
      format: SAVE_FORMAT,
      version: SAVE_VERSION,
      savedAt: new Date().toISOString(),
      world: packWorld(w)
    };
  }

  /* ---------------- 自定义物种校验 ---------------- */

  const SPEC_RULES = {
    1: {
      numeric: {
        size: [0.4, 6.0], legs: [20, 130], eyes: [0, 100], nose: [0, 100], attack: [0, 100],
        satiety: [60, 180], digestPlant: [0, 1], digestMeat: [0, 1], herding: [0, 1],
        communication: [0, 1], birthEnergy: [0.1, 0.9], fecundity: [0, 100],
        longevity: [8, 600]
      },
      int: { birthCount: [1, 4], reproMode: [0, 1] }
    },
    0: {
      numeric: {
        height: [0.2, 3.0], rootAbsorb: [0, 100], rootStore: [0, 100], crownRecover: [0, 100],
        crownSolar: [0, 100], crownEvap: [0, 100], fecundity: [0, 100],
        longevity: [8, 600], larvalDays: [0.1, 3.0]
      },
      int: { birthCount: [1, 4], reproMode: [0, 1], crownShape: [0, 3] }
    }
  };

  function validateSpeciesSpec(kind, roleKey, spec, where) {
    where = where || '物种参数';
    need(kind === 0 || kind === 1, where + '的类型非法');
    if (kind === 0) need(roleKey === 'plant', where + '的植物角色非法');
    else need(roleKey === 'herb' || roleKey === 'carn' || roleKey === 'omni', where + '的动物角色非法');
    need(spec && typeof spec === 'object', where + '不是对象');
    const rules = SPEC_RULES[kind];
    for (const k in rules.numeric) {
      const range = rules.numeric[k];
      need(isNum(spec[k]) && spec[k] >= range[0] && spec[k] <= range[1], where + '的 ' + k + ' 越界或缺失');
    }
    for (const k in rules.int) {
      const range = rules.int[k];
      need(isInt(spec[k], range[0], range[1]), where + '的 ' + k + ' 必须是 ' + range[0] + '~' + range[1] + ' 的整数');
    }
    if (kind === 1) {
      /* 口味分量已停用；旧物种文件仍可能带 flavor，存在时才校验，新物种不要求。 */
      if (spec.flavor != null) {
        need(Array.isArray(spec.flavor) && spec.flavor.length === 5, where + '的口味数组必须为 5 项');
        for (let i = 0; i < 5; i++) need(isNum(spec.flavor[i]) && spec.flavor[i] >= 0 && spec.flavor[i] <= 1, where + '的口味越界');
      }
      if (spec.swampAdapt != null) need(isNum(spec.swampAdapt) && spec.swampAdapt >= 0 && spec.swampAdapt <= 1, where + '的 swampAdapt 越界');
    } else {
      if (spec.thorn != null) need(isNum(spec.thorn) && spec.thorn >= 0 && spec.thorn <= 100, where + '的 thorn 越界');
      if (spec.swampTol != null) need(isNum(spec.swampTol) && spec.swampTol >= 0 && spec.swampTol <= 1, where + '的 swampTol 越界');
    }
    return true;
  }

  function validateSpeciesFile(data) {
    need(data && typeof data === 'object', '物种文件内容不是对象');
    need(data.format === SPECIES_FORMAT, '不是《演化》物种存档（format 不符）');
    need(data.version === SPECIES_VERSION, '物种存档版本不符：需要 v' + SPECIES_VERSION + '，文件为 v' + data.version);
    need(typeof data.name === 'string' && data.name.trim().length > 0 && data.name.trim().length <= 24, '物种名称必须为 1~24 字');
    need(data.kind === 0 || data.kind === 1, '物种类型非法');
    const roleKey = data.roleKey || (data.kind === 0 ? 'plant' : '');
    validateSpeciesSpec(data.kind, roleKey, data.spec, '物种数据');
    const spec = Object.assign({}, data.spec);
    spec.name = data.name.trim();
    return {
      format: SPECIES_FORMAT,
      version: SPECIES_VERSION,
      savedAt: data.savedAt || new Date().toISOString(),
      id: typeof data.id === 'string' && data.id ? data.id : ('sp-' + Date.now().toString(36)),
      name: data.name.trim(),
      kind: data.kind,
      roleKey: roleKey,
      spec: spec
    };
  }

  function speciesEnvelope(preset) {
    return {
      format: SPECIES_FORMAT,
      version: SPECIES_VERSION,
      savedAt: new Date().toISOString(),
      id: preset.id,
      name: preset.name,
      kind: preset.kind,
      roleKey: preset.roleKey,
      spec: preset.spec
    };
  }

  /* ---------------- 固定 data 目录 API ---------------- */

  async function apiJson(url, opts) {
    const init = Object.assign({ cache: 'no-store' }, opts || {});
    let res;
    try { res = await fetch(url, init); }
    catch (e) { throw new Error('无法连接本地数据服务，请用项目根目录的 server.js 启动游戏'); }
    let body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    if (!res.ok || !body || body.ok === false) {
      throw new Error((body && body.error) || ('数据服务错误 ' + res.status));
    }
    return body;
  }

  async function detectDataApi() {
    try {
      const info = await apiJson(DATA_API + '/info');
      serverMode = true;
      if (info.root) dataRoot = info.root;
      return true;
    } catch (e) {
      serverMode = false;
      return false;
    }
  }

  async function listDataFiles(kind) {
    const out = await apiJson(DATA_API + '/list?kind=' + encodeURIComponent(kind));
    return Array.isArray(out.files) ? out.files : [];
  }

  async function readDataFile(kind, name) {
    const out = await apiJson(DATA_API + '/file?kind=' + encodeURIComponent(kind) + '&name=' + encodeURIComponent(name));
    return out.data;
  }

  async function writeDataFile(kind, name, data) {
    await apiJson(DATA_API + '/file?kind=' + encodeURIComponent(kind) + '&name=' + encodeURIComponent(name), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
  }

  /* 优先使用项目 data 目录；服务不可用时才退回用户选择文件夹。 */
  async function ensureDataStore() {
    if (serverMode) return 'server';
    if (await detectDataApi()) return 'server';
    if (!rootHandle) {
      if (!(await chooseFolder())) fail('没有可用的 data 目录');
    }
    await ensureSubdirs();
    return 'fs';
  }

  /* ---------------- IndexedDB 目录句柄 ---------------- */

  function idbOpen() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('浏览器不支持 IndexedDB'));
      const req = indexedDB.open(ROOT_DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(ROOT_STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('无法打开目录句柄数据库'));
    });
  }

  async function idbSet(key, value) {
    try {
      const db = await idbOpen();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(ROOT_STORE, 'readwrite');
        tx.objectStore(ROOT_STORE).put(value, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (e) { /* 句柄持久化失败不阻塞本次存档 */ }
  }

  async function idbGet(key) {
    try {
      const db = await idbOpen();
      const value = await new Promise((resolve, reject) => {
        const tx = db.transaction(ROOT_STORE, 'readonly');
        const req = tx.objectStore(ROOT_STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return value;
    } catch (e) { return null; }
  }

  function supportFS() {
    return typeof window.showDirectoryPicker === 'function';
  }

  async function permission(handle, request) {
    if (!handle) return false;
    const opts = { mode: 'readwrite' };
    if (handle.queryPermission) {
      const st = await handle.queryPermission(opts);
      if (st === 'granted') return true;
      if (!request) return false;
    }
    if (request && handle.requestPermission) {
      return (await handle.requestPermission(opts)) === 'granted';
    }
    /* 某些 FileSystemDirectoryHandle 实现（如测试用 OPFS 句柄）不暴露权限方法，
     * 能拿到句柄就说明本次选择已授权。 */
    return !handle.queryPermission && !handle.requestPermission;
  }

  async function ensureSubdirs() {
    if (!rootHandle) fail('尚未选择存档文件夹');
    if (!(await permission(rootHandle, true))) fail('没有存档文件夹的读写权限');
    worldsHandle = await rootHandle.getDirectoryHandle('worlds', { create: true });
    speciesHandle = await rootHandle.getDirectoryHandle('species', { create: true });
  }

  async function chooseFolder() {
    if (serverMode) return true;
    if (!supportFS()) fail('当前浏览器不支持文件夹存档，请使用 Chrome / Edge 打开');
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: 'evolve-save', mode: 'readwrite', startIn: 'documents' });
    } catch (e) {
      if (e && e.name === 'AbortError') return false;
      throw new Error('选择文件夹失败：' + (e && e.message ? e.message : '未知错误'));
    }
    rootHandle = handle;
    await idbSet(ROOT_KEY, handle);
    await ensureSubdirs();
    return true;
  }

  async function readJson(handle) {
    const file = await handle.getFile();
    let text;
    try { text = await file.text(); } catch (e) { fail('无法读取文件 ' + handle.name); }
    let data;
    try { data = JSON.parse(text); } catch (e) { fail('文件不是有效 JSON：' + handle.name); }
    return data;
  }

  async function writeJson(handle, data) {
    const w = await handle.createWritable();
    try {
      await w.write(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      await w.close();
    } catch (e) {
      try { await w.abort(); } catch (x) {}
      throw new Error('写入文件失败：' + (e && e.message ? e.message : '未知错误'));
    }
  }

  function stamp() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
      p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + String(d.getMilliseconds()).padStart(3, '0');
  }

  function safeName(name) {
    return String(name).replace(/[\\/:*?"<>|]/g, '_').replace(/^\s+|\s+$/g, '').slice(0, 80) || '未命名';
  }

  async function listJsonFiles(dir) {
    const out = [];
    for await (const [name, handle] of dir.entries()) {
      if (!handle || handle.kind !== 'file' || !/\.json$/i.test(name)) continue;
      let meta = null;
      try { meta = await handle.getFile(); } catch (e) {}
      out.push({ name: name, handle: handle, size: meta ? meta.size : 0, mtime: meta ? meta.lastModified : 0 });
    }
    out.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name));
    return out;
  }

  /* ---------------- 自定义物种菜单缓存 ---------------- */

  function persistLocalPresets(state) {
    try {
      const arr = (state.customPresets || []).map(speciesEnvelope);
      localStorage.setItem(LOCAL_SPECIES_KEY, JSON.stringify(arr));
    } catch (e) {}
  }

  function loadLocalPresets(state) {
    let arr = [];
    try { arr = JSON.parse(localStorage.getItem(LOCAL_SPECIES_KEY) || '[]'); } catch (e) { arr = []; }
    state.customPresets = [];
    if (!Array.isArray(arr)) return;
    for (const raw of arr) {
      try {
        const good = validateSpeciesFile(raw);
        addPreset(state, good, false);
      } catch (e) { /* 旧缓存无效就丢弃，不让坏数据进菜单 */ }
    }
  }

  async function loadServerPresets(state) {
    const files = await listDataFiles('species');
    if (!files.length) {
      /* 首次使用固定 data 目录：把以前浏览器里的自定义物种迁移过去。 */
      for (const preset of (state.customPresets || [])) {
        try { await writeDataFile('species', safeName(preset.name) + '.species.json', speciesEnvelope(preset)); } catch (e) {}
      }
      return;
    }
    for (const f of files) {
      try {
        const preset = await readSpeciesFromServer(f.name);
        addPreset(state, preset, false);
      } catch (e) { /* 坏文件不影响菜单 */ }
    }
  }

  function addPreset(state, preset, saveLocal) {
    state.customPresets = state.customPresets || [];
    const idx = state.customPresets.findIndex(x => x.id === preset.id);
    if (idx >= 0) state.customPresets[idx] = preset;
    else state.customPresets.push(preset);
    if (saveLocal !== false) persistLocalPresets(state);
    if (EV.UI.Tools && EV.UI.Tools.buildSpawnMenu) EV.UI.Tools.buildSpawnMenu(state, true);
  }

  async function saveSpecies(state, preset) {
    const good = validateSpeciesFile(speciesEnvelope(preset));
    const store = await ensureDataStore();
    const fname = safeName(good.name) + '.species.json';
    if (store === 'server') {
      await writeDataFile('species', fname, speciesEnvelope(good));
    } else {
      await ensureSubdirs();
      const fh = await speciesHandle.getFileHandle(fname, { create: true });
      await writeJson(fh, speciesEnvelope(good));
    }
    addPreset(state, good, true);
    return fname;
  }

  async function readSpeciesFromServer(name) {
    const data = await readDataFile('species', name);
    return validateSpeciesFile(data);
  }

  async function importSpeciesFromServer(state, name) {
    const preset = await readSpeciesFromServer(name);
    addPreset(state, preset, true);
    state.customKind = preset.kind;
    state.customRoleKey = preset.roleKey;
    state.customSpec = Object.assign({}, preset.spec, { name: preset.name });
    state.customPresetId = preset.id;
    return preset;
  }

  async function readSpeciesHandle(handle) {
    const data = await readJson(handle);
    return validateSpeciesFile(data);
  }

  async function importSpeciesFromHandle(state, handle) {
    const preset = await readSpeciesHandle(handle);
    addPreset(state, preset, true);
    state.customKind = preset.kind;
    state.customRoleKey = preset.roleKey;
    state.customSpec = Object.assign({}, preset.spec, { name: preset.name });
    state.customPresetId = preset.id;
    return preset;
  }

  /* ---------------- 世界存档 ---------------- */

  function defaultWorldName(w) {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return '世界-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
      '-第' + Math.max(0, Math.floor((w && w.day) || 0)) + '天';
  }

  async function uploadWorld(state, displayName) {
    const w = state.world;
    if (!w) fail('当前没有世界');
    const data = serializeWorld(w);
    validateWorldFile(data);               // 自己写出的档也必须过同一套校验
    const store = await ensureDataStore();
    const raw = String(displayName == null ? '' : displayName).trim().replace(/\.json$/i, '');
    const base = safeName(raw || defaultWorldName(w)).slice(0, 40);
    /* 文件名保留用户命名，再拼时间戳避免同名互相覆盖；读取列表按文件名显示。 */
    const fname = base + '-' + stamp() + '-day' + Math.floor(w.day) + '.json';
    if (store === 'server') {
      await writeDataFile('worlds', fname, data);
    } else {
      await ensureSubdirs();
      const fh = await worldsHandle.getFileHandle(fname, { create: true });
      await writeJson(fh, data);
    }
    return fname;
  }

  function adoptWorld(state, w) {
    state.world = w;
    state.selection = null;
    state.follow = null;
    state.drag = null;
    state.hoverWorld = null;
    state.customSpec = null;
    state.customPresetId = null;
    state.presetSpec = null;
    state.presetName = '';
    state._spListSig = '';
    state._chartT = 0;
    if (state.speedIdx > EV.P.maxSpeedIndex) state.speedIdx = EV.P.maxSpeedIndex;

    EV.Renderer.build(state.renderer, w);
    EV.Camera.fit(state.camera, w, state.renderer.w, state.renderer.h);
    EV.UI.Tools.setTool(state, null);
    EV.UI.Inspector.render(state);
    EV.UI.Chart.renderLegend(state);
    EV.UI.Chart.draw(state);
    EV.UI.Chart.renderList(state);
    EV.UI.WorldInfo.refresh(state);
    if (EV.UI.TimeBar) EV.UI.TimeBar.refresh(state);
    return w;
  }

  async function loadWorldFromHandle(state, handle) {
    const data = await readJson(handle);
    return adoptWorld(state, buildWorld(data));
  }

  async function loadWorldFromServer(state, name) {
    const data = await readDataFile('worlds', name);
    return adoptWorld(state, buildWorld(data));
  }

  /* ---------------- 存档界面 ---------------- */

  function setMsg(node, text, isErr) {
    if (!node) return;
    node.textContent = text || '';
    node.style.color = isErr ? '#ffb0a5' : 'var(--muted)';
  }

  function folderText() {
    if (serverMode) return '固定目录：' + dataRoot + '（worlds / species）';
    return rootHandle ? ('已选择：' + rootHandle.name + '（自动使用 worlds / species 子目录）') : '尚未选择存档文件夹';
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  }

  async function fillWorldList(state, box, msg) {
    EV.UI.dom.clear(box);
    if (!serverMode && !worldsHandle) {
      box.appendChild(EV.UI.dom.el('div', 'save-empty', '先选择文件夹，再读取存档列表。'));
      return;
    }
    setMsg(msg, serverMode ? '正在读取项目 data/worlds…' : '正在读取 worlds 目录…', false);
    let files = [];
    try { files = serverMode ? await listDataFiles('worlds') : await listJsonFiles(worldsHandle); }
    catch (e) { setMsg(msg, e.message, true); return; }
    EV.UI.dom.clear(box);
    if (!files.length) {
      box.appendChild(EV.UI.dom.el('div', 'save-empty', 'data/worlds 目录里还没有世界存档。'));
      setMsg(msg, '共 0 个世界存档', false);
      return;
    }
    for (const f of files) {
      const b = EV.UI.dom.el('button', 'save-row');
      b.type = 'button';
      b.title = '读取 ' + f.name;
      b.appendChild(EV.UI.dom.el('span', 'save-name', f.name));
      b.appendChild(EV.UI.dom.el('small', 'save-meta', formatSize(f.size) + ' · ' + new Date(f.mtime).toLocaleString()));
      b.onclick = async () => {
        b.disabled = true;
        setMsg(msg, '正在校验并读取 ' + f.name + '…', false);
        try {
          const w = serverMode ? await loadWorldFromServer(state, f.name) : await loadWorldFromHandle(state, f.handle);
          EV.UI.Modal.close();
          EV.UI.Panel.toast(state, '已载入 ' + f.name + ' · 第 ' + Math.floor(w.day) + ' 天' +
            (w.savedParamsApplied > 0 ? ' · 世界参数已恢复' : ''), 2600);
        } catch (e) {
          setMsg(msg, '加载失败：' + e.message, true);
          b.disabled = false;
        }
      };
      box.appendChild(b);
    }
    setMsg(msg, '共 ' + files.length + ' 个世界存档，点击即读取并载入', false);
  }

  async function openSaveMenu(state) {
    const isServer = await detectDataApi();
    if (!isServer && !supportFS()) {
      EV.UI.Panel.toast(state, '无法连接本地数据服务，且当前浏览器不支持文件夹存档', 3600);
      return;
    }
    const body = EV.UI.dom.el('div');
    const help = EV.UI.dom.el('div', 'help');
    help.textContent = isServer
      ? '存档固定写入项目的 data 目录：data/worlds 保存世界档，data/species 保存物种数据。所有文件都经过格式与版本校验。'
      : '没有连接本地数据服务，已退回文件夹模式：选一个根文件夹后，程序会自动创建 worlds / species 两个子目录。';
    body.appendChild(help);

    const folderBox = EV.UI.dom.el('div', 'folder-box');
    const folderLine = EV.UI.dom.el('div', 'save-folder', folderText());
    const pick = EV.UI.dom.el('button', 'btn', isServer ? '刷新项目 data 目录' : '选择 / 更换文件夹');
    folderBox.appendChild(folderLine);
    folderBox.appendChild(pick);
    body.appendChild(folderBox);

    const btns = EV.UI.dom.el('div', 'btn-row');
    const up = EV.UI.dom.el('button', 'btn warn', '上传当前世界');
    const down = EV.UI.dom.el('button', 'btn', '下载世界 · 读取列表');
    btns.appendChild(up);
    btns.appendChild(down);
    body.appendChild(btns);

    const nameRow = EV.UI.dom.el('div', 'save-name-row');
    nameRow.appendChild(EV.UI.dom.el('span', 'save-name-label', '存档名'));
    const nameInput = EV.UI.dom.el('input', 'save-name-input');
    nameInput.type = 'text';
    nameInput.maxLength = 40;
    nameInput.placeholder = '给这个世界上传时用的名字';
    nameInput.value = defaultWorldName(state.world);
    nameInput.title = '上传时写入文件名前缀；同名不会覆盖，会追加时间和天数';
    nameRow.appendChild(nameInput);
    body.appendChild(nameRow);

    const msg = EV.UI.dom.el('div', 'save-status', '');
    body.appendChild(msg);
    const list = EV.UI.dom.el('div', 'save-list');
    body.appendChild(list);

    if (!isServer && !worldsHandle) list.appendChild(EV.UI.dom.el('div', 'save-empty', '先选择文件夹，再读取存档列表。'));

    pick.onclick = async () => {
      try {
        if (serverMode) {
          folderLine.textContent = folderText();
          setMsg(msg, '已连接项目 data 目录，正在刷新列表…', false);
          await fillWorldList(state, list, msg);
          return;
        }
        const ok = await chooseFolder();
        if (!ok) return;
        folderLine.textContent = folderText();
        setMsg(msg, '文件夹已就绪，已自动创建 worlds / species', false);
        await fillWorldList(state, list, msg);
      } catch (e) { setMsg(msg, e.message, true); }
    };

    up.onclick = async () => {
      up.disabled = true;
      /* 名字留空就回退到默认“世界-日期-第N天”，不阻塞上传。 */
      const displayName = String(nameInput.value || '').trim() || defaultWorldName(state.world);
      setMsg(msg, serverMode ? '正在写入 data/worlds…' : '正在写入当前世界…', false);
      try {
        await ensureDataStore();
        folderLine.textContent = folderText();
        const name = await uploadWorld(state, displayName);
        await fillWorldList(state, list, msg);
        setMsg(msg, '已保存：' + (serverMode ? 'data/worlds/' : 'worlds/') + name, false);
      } catch (e) { setMsg(msg, '上传失败：' + e.message, true); }
      up.disabled = false;
    };

    down.onclick = async () => {
      try {
        await ensureDataStore();
        folderLine.textContent = folderText();
      } catch (e) { setMsg(msg, e.message, true); return; }
      await fillWorldList(state, list, msg);
    };

    EV.UI.Modal.open('存档：上传 / 下载', body, [{ label: '关闭', onClick: EV.UI.Modal.close }]);
    if (serverMode || worldsHandle) fillWorldList(state, list, msg);
  }

  async function openImportSpecies(state) {
    const isServer = await detectDataApi();
    if (!isServer && !supportFS()) {
      EV.UI.Panel.toast(state, '无法连接本地数据服务，且当前浏览器不支持文件夹存档', 3600);
      return;
    }
    const body = EV.UI.dom.el('div');
    const help = EV.UI.dom.el('div', 'help');
    help.textContent = isServer
      ? '从项目的 data/species 目录导入物种。文件格式或版本不对会报错，不会进入投放菜单。'
      : '没有连接本地数据服务，已退回文件夹模式：从所选文件夹的 species 子目录导入物种。';
    body.appendChild(help);
    const folder = EV.UI.dom.el('div', 'save-folder', folderText());
    body.appendChild(folder);
    const msg = EV.UI.dom.el('div', 'save-status', '');
    body.appendChild(msg);
    const list = EV.UI.dom.el('div', 'save-list');
    body.appendChild(list);

    const fill = async () => {
      EV.UI.dom.clear(list);
      if (!serverMode && !speciesHandle) {
        list.appendChild(EV.UI.dom.el('div', 'save-empty', '先选择存档文件夹。'));
        return;
      }
      setMsg(msg, serverMode ? '正在读取项目 data/species…' : '正在读取 species 目录…', false);
      let files = [];
      try { files = serverMode ? await listDataFiles('species') : await listJsonFiles(speciesHandle); }
      catch (e) { setMsg(msg, e.message, true); return; }
      EV.UI.dom.clear(list);
      if (!files.length) {
        list.appendChild(EV.UI.dom.el('div', 'save-empty', 'data/species 目录里还没有物种存档。'));
        setMsg(msg, '共 0 个物种存档', false);
        return;
      }
      for (const f of files) {
        const b = EV.UI.dom.el('button', 'save-row');
        b.type = 'button';
        b.appendChild(EV.UI.dom.el('span', 'save-name', f.name));
        b.appendChild(EV.UI.dom.el('small', 'save-meta', formatSize(f.size)));
        b.onclick = async () => {
          b.disabled = true;
          setMsg(msg, '正在校验 ' + f.name + '…', false);
          try {
            const preset = serverMode ? await importSpeciesFromServer(state, f.name) : await importSpeciesFromHandle(state, f.handle);
            EV.UI.Modal.close();
            EV.UI.Tools.setTool(state, 'customSpawn');
            EV.UI.Panel.toast(state, '已导入物种「' + preset.name + '」，点击世界投放', 2600);
          } catch (e) {
            setMsg(msg, '导入失败：' + e.message, true);
            b.disabled = false;
          }
        };
        list.appendChild(b);
      }
      setMsg(msg, '共 ' + files.length + ' 个物种存档，点击导入并启用投放', false);
    };

    const choose = EV.UI.dom.el('button', 'btn', serverMode ? '刷新项目 data/species' : '选择 / 更换文件夹');
    choose.onclick = async () => {
      try {
        if (serverMode) {
          folder.textContent = folderText();
          await fill();
          return;
        }
        const ok = await chooseFolder();
        if (!ok) return;
        folder.textContent = folderText();
        await fill();
      } catch (e) { setMsg(msg, e.message, true); }
    };
    body.appendChild(choose);

    EV.UI.Modal.open('导入自定义物种', body, [{ label: '关闭', onClick: EV.UI.Modal.close }]);
    if (serverMode || speciesHandle) fill();
    else {
      list.appendChild(EV.UI.dom.el('div', 'save-empty', '先选择存档文件夹。'));
    }
  }

  /* ---------------- 初始化 ---------------- */

  function init(state) {
    state.customPresets = state.customPresets || [];
    state.customPresetId = state.customPresetId || null;
    loadLocalPresets(state);
    if (EV.UI.Tools && EV.UI.Tools.buildSpawnMenu) EV.UI.Tools.buildSpawnMenu(state, true);

    const btn = EV.UI.dom.qs('btn-save');
    if (btn) btn.addEventListener('click', () => openSaveMenu(state));

    detectDataApi().then(async ok => {
      if (!ok) return;
      try { await loadServerPresets(state); } catch (e) { /* 数据目录不可读时保留本地缓存 */ }
    }).catch(() => {});

    idbGet(ROOT_KEY).then(async handle => {
      if (!handle) return;
      rootHandle = handle;
      if (await permission(handle, false)) {
        try { await ensureSubdirs(); } catch (e) { /* 目录被删/改名时等用户重新选择 */ }
      }
    }).catch(() => {});
  }

  EV.UI.Save = {
    init: init,
    openSaveMenu: openSaveMenu,
    openImportSpecies: openImportSpecies,
    chooseFolder: chooseFolder,
    ensureDataStore: ensureDataStore,
    saveSpecies: saveSpecies,
    validateSpeciesSpec: validateSpeciesSpec,
    validateSpeciesFile: validateSpeciesFile,
    serializeWorld: serializeWorld,
    validateWorldFile: validateWorldFile,
    buildWorld: buildWorld,
    loadWorldFromHandle: loadWorldFromHandle,
    loadWorldFromServer: loadWorldFromServer,
    uploadWorld: uploadWorld,
    listSavedWorlds: async function () {
      if (serverMode || await detectDataApi()) return listDataFiles('worlds');
      await ensureSubdirs();
      return listJsonFiles(worldsHandle);
    },
    listSavedSpecies: async function () {
      if (serverMode || await detectDataApi()) return listDataFiles('species');
      await ensureSubdirs();
      return listJsonFiles(speciesHandle);
    },
    readSpeciesHandle: readSpeciesHandle,
    importSpeciesFromHandle: importSpeciesFromHandle,
    importSpeciesFromServer: importSpeciesFromServer,
    addPreset: addPreset,
    hasFolder() { return serverMode || !!rootHandle; },
    folderText: folderText,
    isServerMode() { return serverMode; },
    dataRoot() { return dataRoot; }
  };
})();
