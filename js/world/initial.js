/* 演化 · 初始物种预设（§8.1 / §8.2）
 * 这里只定义“世界第一次生成时放什么”，不参与日常模拟逻辑。
 * 每个初始物种都使用一套模板基因复制，因此同物种个体的初始属性一致；
 * 后续突变、重组会自然产生新物种。
 *
 * 5 种植物：
 *   - 无性绿：无性繁殖，树干/树冠/树根性状均衡，作为稳健的基础生产者。
 *   - 高阳树：高大、树根吸水/树冠光合强、寿命长、结构躯体厚，能被啃多次。
 *   - 三角叶树：高大针叶形，耐旱耐晒、寿命长但繁殖慢，树冠画成三角形。
 *   - 短生草：矮小、树冠小、繁殖快，用数量换生存。
 *   - 林下灌：矮树干、宽而低的灌冠，低蒸发、耐遮阴，在高树夹缝里生长。
 * 5 种动物：
 *   - 大食草：体型大、能反击、能吃到高树。
 *   - 小食草：体型小、速度快、群居、繁殖快。
 *   - 独行肉食：独居、嗅觉大、交配期远距离搜索。
 *   - 群居肉食：群居、声音交流强、个体能力较弱。
 *   - 杂食：植物/尸体/小猎物都吃，连接多个营养级。
 */
(function () {
  'use strict';
  const EV = window.EV;

  const PLANT_SPECS = [
    {
      key: 'plant_asexual', name: '无性绿', weight: 0.25,
      genes: {
        height: 1.05, rootAbsorb: 48, rootStore: 35,
        crownRecover: 55, crownSolar: 52, crownEvap: 30, crownShape: 0,
        fecundity: 50, birthCount: 2, longevity: 300,
        larvalDays: 1.0, reproMode: 1
      }
    },
    {
      key: 'plant_tall', name: '高阳树', weight: 0.30,
      genes: {
        height: 2.10, rootAbsorb: 82, rootStore: 55,
        crownRecover: 60, crownSolar: 78, crownEvap: 45, crownShape: 0,
        fecundity: 50, birthCount: 2, longevity: 300,
        larvalDays: 1.2, reproMode: 0
      }
    },
    {
      key: 'plant_conifer', name: '三角叶树', weight: 0.18,
      genes: {
        height: 1.78, rootAbsorb: 58, rootStore: 40,
        crownRecover: 45, crownSolar: 72, crownEvap: 28, crownShape: 1,
        fecundity: 50, birthCount: 2, longevity: 300,
        larvalDays: 1.1, reproMode: 0
      }
    },
    {
      key: 'plant_short', name: '短生草', weight: 0.27,
      genes: {
        height: 0.70, rootAbsorb: 50, rootStore: 20,
        crownRecover: 75, crownSolar: 42, crownEvap: 22, crownShape: 0,
        fecundity: 50, birthCount: 3, longevity: 300,
        larvalDays: 0.55, reproMode: 0
      }
    },
    {
      key: 'plant_shade', name: '林下灌', weight: 0.16, shade: true,
      genes: {
        height: 0.44, rootAbsorb: 45, rootStore: 30,
        crownRecover: 80, crownSolar: 74, crownEvap: 10, crownShape: 3,
        fecundity: 50, birthCount: 3, longevity: 260,
        larvalDays: 0.55, reproMode: 0, thorn: 0
      }
    }
  ];

  /* 水生建群种：只投到湖/江水面，陆生植物落水会溺死，它靠水生适应活下来。
   * 代价是陆地根系效率与更高代谢；它不参与随机抽取，数量固定。 */
  const WATER_PLANT_SPECS = [
    {
      key: 'plant_lakeweed', name: '湖泊水草', water: true,
      genes: {
        height: 0.52, rootAbsorb: 34, rootStore: 24,
        crownRecover: 78, crownSolar: 48, crownEvap: 12, crownShape: 0,
        fecundity: 50, birthCount: 3, longevity: 260,
        larvalDays: 0.55, reproMode: 0,
        aquatic: 0.86, swampTol: 0.62
      }
    }
  ];

  /* 冰原专属物种：不参与随机抽取，初始化时固定投放到主冰原。
   * 它们比随机物种更极端：低蒸腾、高储能、厚毛，才能在噪声冷区里站住脚。 */
  const ICE_PLANT_SPECS = [
    {
      key: 'plant_ice_conifer', name: '冰原针灌', ice: true,
      genes: {
        height: 1.45, rootAbsorb: 54, rootStore: 66,
        crownRecover: 42, crownSolar: 58, crownEvap: 13, crownShape: 2,
        fecundity: 50, birthCount: 2, longevity: 420,
        larvalDays: 1.4, reproMode: 0
      }
    },
    {
      key: 'plant_snow_moss', name: '雪原苔草', ice: true,
      genes: {
        height: 0.58, rootAbsorb: 40, rootStore: 28,
        crownRecover: 86, crownSolar: 36, crownEvap: 9, crownShape: 2,
        fecundity: 50, birthCount: 3, longevity: 260,
        larvalDays: 0.55, reproMode: 1
      }
    }
  ];

  const ICE_ANIMAL_SPECS = [
    {
      key: 'herb_ice', role: 'herb', name: '冰原食草', ice: true,
      genes: {
        size: 1.02, legs: 66, eyes: 34, nose: 44, attack: 30, satiety: 190,
        fecundity: 50, birthCount: 1, longevity: 120, birthEnergy: 0.44,
        cannibalism: 0.18, herding: 0.66, communication: 0.58, fur: 0.92,
        digestPlant: 0.91, digestMeat: 0.02,
        flavor: [0.91, 0.04, 0.02, 0.02, 0.01]
      },
      temper: { boldness: 38, aggression: 38, flight: 66, ambush: 22, sociability: 60, explore: 42 }
    },
    {
      key: 'carn_ice', role: 'carn', name: '雪原肉食', ice: true,
      genes: {
        size: 1.24, legs: 84, eyes: 26, nose: 50, attack: 54, satiety: 200,
        fecundity: 50, birthCount: 1, longevity: 116, birthEnergy: 0.50,
        cannibalism: 0.46, herding: 0.40, communication: 0.38, fur: 0.88,
        digestPlant: 0.02, digestMeat: 0.91,
        flavor: [0.82, 0.10, 0.04, 0.04, 0.04]
      },
      temper: { boldness: 70, aggression: 70, flight: 34, ambush: 56, sociability: 36, explore: 56 }
    }
  ];

  const WATER_ANIMAL_SPECS = [
    {
      key: 'herb_wetland', role: 'herb', name: '水滨食草', water: true,
      genes: {
        size: 0.78, legs: 82, eyes: 34, nose: 34, attack: 18, satiety: 168,
        fecundity: 50, birthCount: 2, longevity: 110, birthEnergy: 0.36,
        cannibalism: 0.12, herding: 0.74, communication: 0.70, fur: 0.30,
        digestPlant: 0.90, digestMeat: 0.02,
        flavor: [0.84, 0.08, 0.02, 0.04, 0.03],
        footAquatic: 0.68, waterAffinity: 0.95, rockAdapt: 0.16, snowAffinity: 0.12
      },
      temper: { boldness: 26, aggression: 20, flight: 72, ambush: 18, sociability: 68, explore: 58 }
    }
  ];

  /* 沼泽建群种：根系耐缺氧，叶形在渲染层走挺水莎草分支。
   * 不随机抽取，只在有沼泽的地图固定投放。 */
  const SWAMP_PLANT_SPECS = [
    {
      key: 'plant_swamp_sedge', name: '沼泽莎草', swamp: true,
      genes: {
        height: 0.78, rootAbsorb: 58, rootStore: 34,
        crownRecover: 76, crownSolar: 56, crownEvap: 8, crownShape: 0,
        fecundity: 50, birthCount: 3, longevity: 300,
        larvalDays: 0.55, reproMode: 0,
        aquatic: 0.14, swampTol: 0.90
      }
    }
  ];

  const SWAMP_ANIMAL_SPECS = [
    {
      key: 'herb_swamp', role: 'herb', name: '沼泽食草', swamp: true,
      genes: {
        size: 0.74, legs: 84, eyes: 30, nose: 40, attack: 16, satiety: 168,
        fecundity: 50, birthCount: 2, longevity: 105, birthEnergy: 0.34,
        cannibalism: 0.10, herding: 0.78, communication: 0.74, fur: 0.22,
        digestPlant: 0.92, digestMeat: 0.02,
        flavor: [0.86, 0.06, 0.02, 0.03, 0.03],
        footAquatic: 0.24, waterAffinity: 0.38, rockAdapt: 0.12, snowAffinity: 0.10,
        swampAdapt: 0.88
      },
      temper: { boldness: 22, aggression: 16, flight: 76, ambush: 16, sociability: 70, explore: 48 }
    },
    {
      key: 'carn_swamp', role: 'carn', name: '沼泽肉食', swamp: true,
      genes: {
        size: 1.06, legs: 78, eyes: 24, nose: 52, attack: 48, satiety: 188,
        fecundity: 50, birthCount: 1, longevity: 110, birthEnergy: 0.46,
        cannibalism: 0.48, herding: 0.28, communication: 0.34, fur: 0.20,
        digestPlant: 0.02, digestMeat: 0.88,
        flavor: [0.76, 0.12, 0.06, 0.05, 0.07],
        footAquatic: 0.26, waterAffinity: 0.42, rockAdapt: 0.10, snowAffinity: 0.08,
        swampAdapt: 0.80
      },
      temper: { boldness: 66, aggression: 62, flight: 36, ambush: 60, sociability: 24, explore: 44 }
    }
  ];

  const ANIMAL_SPECS = [
    {
      key: 'herb_large', role: 'herb', name: '大食草', weight: 0.40,
      genes: {
        size: 1.42, legs: 48, eyes: 26, nose: 30, attack: 48, satiety: 195,
        fecundity: 50, birthCount: 1, longevity: 100, birthEnergy: 0.50,
        cannibalism: 0.22, herding: 0.48, communication: 0.66,
        digestPlant: 0.90, digestMeat: 0.02,
        flavor: [0.90, 0.04, 0.05, 0.03, 0.03]
      },
      temper: { boldness: 50, aggression: 45, flight: 58, ambush: 25, sociability: 48, explore: 48 }
    },
    {
      key: 'herb_small', role: 'herb', name: '小食草', weight: 0.60,
      genes: {
        size: 0.62, legs: 110, eyes: 30, nose: 30, attack: 12, satiety: 162,
        fecundity: 50, birthCount: 2, longevity: 100, birthEnergy: 0.34,
        cannibalism: 0.14, herding: 0.82, communication: 0.72,
        digestPlant: 0.88, digestMeat: 0.02,
        flavor: [0.82, 0.08, 0.01, 0.05, 0.04]
      },
      temper: { boldness: 16, aggression: 18, flight: 80, ambush: 20, sociability: 72, explore: 55 }
    },
    {
      key: 'carn_solitary', role: 'carn', name: '独行肉食', weight: 0.40,
      genes: {
        size: 1.18, legs: 80, eyes: 22, nose: 46, attack: 50, satiety: 200,
        fecundity: 50, birthCount: 1, longevity: 100, birthEnergy: 0.50,
        cannibalism: 0.52, herding: 0.14, communication: 0.24,
        digestPlant: 0.02, digestMeat: 0.90,
        flavor: [0.82, 0.10, 0.04, 0.05, 0.05]
      },
      temper: { boldness: 76, aggression: 76, flight: 26, ambush: 62, sociability: 14, explore: 66 }
    },
    {
      key: 'carn_social', role: 'carn', name: '群居肉食', weight: 0.60,
      genes: {
        size: 0.98, legs: 76, eyes: 24, nose: 36, attack: 40, satiety: 185,
        fecundity: 50, birthCount: 1, longevity: 100, birthEnergy: 0.40,
        cannibalism: 0.30, herding: 0.86, communication: 0.86,
        digestPlant: 0.03, digestMeat: 0.82,
        flavor: [0.72, 0.15, 0.05, 0.08, 0.08]
      },
      temper: { boldness: 42, aggression: 48, flight: 54, ambush: 28, sociability: 82, explore: 50 }
    },
    {
      key: 'omni', role: 'omni', name: '杂食', weight: 1.00,
      genes: {
        size: 1.00, legs: 60, eyes: 30, nose: 24, attack: 24, satiety: 175,
        fecundity: 50, birthCount: 2, longevity: 100, birthEnergy: 0.38,
        cannibalism: 0.34, herding: 0.52, communication: 0.55,
        digestPlant: 0.60, digestMeat: 0.58,
        flavor: [0.55, 0.30, 0.18, 0.35, 0.25]
      },
      temper: { boldness: 48, aggression: 44, flight: 55, ambush: 30, sociability: 48, explore: 58 }
    }
  ];

  /* 将总数量按权重拆成整数，余数给权重最大的项，保证总数精确。 */
  function splitCount(total, weights) {
    const n = weights.length;
    const raw = weights.map(x => total * x);
    const out = raw.map(x => Math.floor(x));
    let used = out.reduce((s, x) => s + x, 0);
    let rem = total - used;
    if (rem > 0) {
      const order = raw.map((x, i) => ({ i, frac: x - out[i] }))
        .sort((a, b) => b.frac - a.frac);
      for (let k = 0; k < rem; k++) out[order[k % n].i]++;
    }
    return out;
  }

  /* 把总数尽量拆成“每物种 10 个”的整数份。 */
  function splitSpecies(total, each) {
    total = Math.max(0, Math.round(total));
    if (total <= 0) return [];
    const n = Math.max(1, Math.round(total / each));
    const out = new Array(n).fill(Math.floor(total / n));
    let rem = total - out.reduce((s, x) => s + x, 0);
    for (let i = 0; i < rem; i++) out[i % n]++;
    return out;
  }

  function pick(rng, arr) { return arr[rng.int(arr.length)]; }

  /* 随机植物：先决定它属于哪个生境，再按该生境配置基因。
   * 初始投放会读取 spec.home 把个体直接种到水里/沼泽/雪原/山地/旱地，
   * 避免“随机出耐旱树却掉进湖心、随机出水草却落在干坡”的开局浪费。
   * 参数：rng 随机数发生器；idx 物种序号；home 生境键（land/water/swamp/snow/mountain）。 */
  function randomPlantSpec(rng, idx, home) {
    home = home || 'land';
    let shape, height, absorbLo, absorbHi, evapLo, evapHi, storeLo, storeHi;
    let aquatic = 0, swampTol = 0;
    if (home === 'water') {
      shape = rng.next() < 0.75 ? 0 : 3;
      height = rng.range(0.32, 0.92);
      absorbLo = 22; absorbHi = 48; evapLo = 4; evapHi = 16;
      storeLo = 12; storeHi = 42;
      aquatic = rng.range(0.66, 0.95); swampTol = rng.range(0.34, 0.72);
    } else if (home === 'swamp') {
      shape = rng.next() < 0.5 ? 0 : 1;
      height = rng.range(0.42, 1.10);
      absorbLo = 34; absorbHi = 62; evapLo = 4; evapHi = 18;
      storeLo = 18; storeHi = 48;
      aquatic = rng.range(0.08, 0.22); swampTol = rng.range(0.68, 0.95);
    } else if (home === 'snow') {
      shape = 2;
      height = rng.range(0.70, 1.90);
      absorbLo = 34; absorbHi = 62; evapLo = 7; evapHi = 22;
      storeLo = 32; storeHi = 72;
    } else if (home === 'mountain') {
      shape = rng.next() < 0.55 ? 3 : (rng.next() < 0.5 ? 1 : 0);
      height = rng.range(0.34, 1.28);
      absorbLo = 20; absorbHi = 50; evapLo = 4; evapHi = 22;
      storeLo = 20; storeHi = 62;
    } else {
      shape = rng.next() < 0.12 ? 3 : (rng.next() < 0.28 ? 2 : (rng.next() < 0.45 ? 1 : 0));
      height = shape === 3 ? rng.range(0.32, 0.58)
        : (shape === 2 ? rng.range(1.0, 2.5) : rng.range(0.55, 2.35));
      absorbLo = 24; absorbHi = 92; evapLo = 16; evapHi = 74;
      storeLo = 14; storeHi = 72;
    }
    const tall = height > 1.75;
    const dry = home === 'mountain' || home === 'land' && rng.next() < 0.28;
    const fast = home === 'land' && rng.next() < 0.28;
    const shapeTag = ['圆冠', '针冠', '塔冠', '灌冠'][shape];
    const sizeTag = tall ? '巨木' : (height < 0.8 ? (shape === 3 ? '灌丛' : '矮草') : '中型');
    const trait = home === 'snow' ? '寒生' : (home === 'swamp' ? '耐涝' : (home === 'water' ? '水生'
      : (shape === 3 ? '荫生' : (dry ? '旱生' : (fast ? '速生' : '广布')))));
    return {
      key: 'random_plant_' + idx,
      name: '随机' + shapeTag + sizeTag + '·' + trait + String(idx + 1).padStart(2, '0'),
      shade: shape === 3 && home === 'land',
      home: home,
      genes: {
        height: height,
        rootAbsorb: rng.range(absorbLo, absorbHi),
        rootStore: rng.range(storeLo, storeHi),
        crownRecover: rng.range(24, 88),
        crownSolar: rng.range(24, 94),
        crownEvap: rng.range(evapLo, evapHi),
        crownShape: shape,
        thorn: 0,                 // 开局随机物种也无刺；刺只能靠后续变异产生
        fecundity: rng.range(35, 60),
        birthCount: rng.int(1, 4),
        longevity: rng.range(120, 520),
        larvalDays: rng.range(0.45, 1.5),
        reproMode: rng.next() < 0.24 ? 1 : 0,
        aquatic: aquatic,
        swampTol: swampTol
      }
    };
  }

  function randomAnimalSpec(rng, role, idx) {
    const carn = role === 'carn';
    const omni = role === 'omni';
    const size = carn ? rng.range(0.72, 1.65) : (omni ? rng.range(0.58, 1.35) : rng.range(0.45, 1.75));
    const legs = carn ? rng.range(65, 128) : rng.range(45, 120);
    const attack = carn ? rng.range(35, 72) : (omni ? rng.range(18, 44) : rng.range(8, 42));
    const fur = rng.range(0.05, 0.98);
    const tactic = pick(rng, carn
      ? ['疾行', '伏击', '独行', '群猎', '厚皮', '夜袭']
      : (omni ? ['投机', '拾荒', '杂食', '群游', '昼行', '夜行'] : ['疾行', '群居', '独行', '厚皮', '昼行', '夜行']));
    /* 口味仍然随机，但不能随机到“完全吃不到任何植物”。
     * 植物画像只有第一维（高度），因此食草/杂食的第一口味必须明显偏高，
     * 否则余弦门槛会把整片植物都判成不可食。肉食则偏向动物画像的体型/攻击维度。 */
    const flavor = carn
      ? [rng.range(0.05, 0.28), rng.range(0.35, 0.85), rng.range(0.25, 0.80),
        rng.range(0.15, 0.65), rng.range(0.10, 0.60)]
      : (omni
        ? [rng.range(0.72, 0.92), rng.range(0.05, 0.25), rng.range(0.03, 0.18),
          rng.range(0.03, 0.20), rng.range(0.03, 0.20)]
        : [rng.range(0.82, 0.98), rng.range(0.01, 0.10), rng.range(0.01, 0.08),
          rng.range(0.01, 0.10), rng.range(0.01, 0.10)]);
    /* 随机物种也带一个主栖息偏好：水域/沼泽/冰雪/岩地/陆地。
     * 主偏好项高、其它项低，身体结构因此能真实影响跨界捕食和选向。 */
    const home = pick(rng, ['land', 'water', 'swamp', 'snow', 'rock']);
    const hb = (key) => home === key ? rng.range(0.58, 0.94) : rng.range(0.02, 0.24);
    /* 杂食必须真的“两项都能吃”：两项消化差值限制在 0.18 以内，
     * 否则随机出来一项 0.34、一项 0.72，会被 roleOfDiet 判成专性肉食/食草，
     * 初始杂食物种看起来就“没有生成”。 */
    let digestPlant, digestMeat;
    if (omni) {
      const base = rng.range(0.42, 0.64);
      digestPlant = base;
      digestMeat = Math.max(0.30, Math.min(0.70, base + rng.range(-0.10, 0.10)));
    } else {
      digestPlant = carn ? rng.range(0, 0.05) : rng.range(0.66, 0.98);
      digestMeat = carn ? rng.range(0.66, 0.98) : rng.range(0, 0.05);
    }
    return {
      key: 'random_' + role + '_' + idx,
      role: role,
      name: '随机' + (carn ? '肉食' : (omni ? '杂食' : '食草')) + '·' + tactic + String(idx + 1).padStart(2, '0'),
      genes: {
        size: size, legs: legs, eyes: rng.range(14, 54), nose: rng.range(14, 58),
        attack: attack, satiety: rng.range(135, 215),
        fecundity: carn ? rng.range(45, 65) : (omni ? rng.range(45, 62) : rng.range(45, 65)),
        birthCount: rng.int(1, 3),
        longevity: rng.range(55, 185), birthEnergy: rng.range(0.28, 0.66),
        cannibalism: rng.range(0.04, 0.70), herding: rng.range(0.05, 0.96),
        communication: rng.range(0.10, 0.95), fur: fur,
        footAquatic: hb('water') * rng.range(0.75, 1.0),
        waterAffinity: hb('water'),
        swampAdapt: hb('swamp'),
        snowAffinity: hb('snow'),
        rockAdapt: hb('rock'),
        digestPlant: digestPlant,
        digestMeat: digestMeat,
        flavor: flavor
      },
      temper: {
        boldness: rng.range(5, 95), aggression: rng.range(5, 95),
        flight: rng.range(5, 95), ambush: rng.range(5, 95),
        sociability: rng.range(5, 95), explore: rng.range(5, 95)
      }
    };
  }

  function diversePlan(w, rng) {
    const each = EV.CFG.INIT_SPECIES_EACH || 10;
    const plantCounts = splitSpecies(w.init.plants, each);
    /* 生境配额按实际地表比例抽样：普通陆地仍是主体，山地、水、沼泽、雪原按覆盖面积分到物种数。
     * 再给每个非陆地生境保底 1~2 个物种，避免小片但关键的湿地/山地完全没有建群种。 */
    const homes = [];
    const need = plantCounts.length;
    const S = 320;
    for (let k = 0; k < S; k++) {
      const x = rng.range(20, w.width - 20), y = rng.range(20, w.height - 20);
      const s = EV.Terrain.surfaceAt(w.terrain, x, y);
      homes.push(s.water > 0.25 ? 'water' : (s.swamp > 0.18 ? 'swamp'
        : (s.snow > 0.18 ? 'snow' : (s.rock > 0.28 ? 'mountain' : 'land'))));
    }
    const have = (h) => homes.filter(v => v === h).length;
    const quotas = {};
    for (const h of ['land', 'water', 'swamp', 'snow', 'mountain']) quotas[h] = 0;
    const totalSamples = homes.length;
    for (const h of ['land', 'water', 'swamp', 'snow', 'mountain']) {
      let q = Math.round(have(h) / totalSamples * need);
      if (h !== 'land' && have(h) > 0) q = Math.max(2, q);
      quotas[h] = q;
    }
    /* 配额取整可能多/少几个物种，用陆地吸收差额；一个物种都没有的生境补一个。 */
    let sum = 0;
    for (const h of ['water', 'swamp', 'snow', 'mountain']) sum += quotas[h];
    if (sum + quotas.land < need) quotas.land = need - sum;
    if (sum > need) {
      quotas.land = Math.max(0, need - sum);
    }
    const finalHomes = [];
    for (const h of ['land', 'mountain', 'water', 'swamp', 'snow']) {
      for (let k = 0; k < quotas[h] && finalHomes.length < need; k++) finalHomes.push(h);
    }
    while (finalHomes.length < need) finalHomes.push('land');
    const plants = plantCounts.map((count, i) => ({
      spec: randomPlantSpec(rng, i, finalHomes[i % finalHomes.length]), count: count
    }));

    /* 主冰原不是“随机掉几棵耐寒树”，而是单独一支建群种：
     * 只有本局真的生成了冰雪地形时，才投放冰原植物。 */
    if ((w.terrain.snow || []).length) {
      for (let i = 0; i < ICE_PLANT_SPECS.length; i++) {
        plants.push({ spec: ICE_PLANT_SPECS[i], count: 18 });
      }
    }
    /* 林下灌作为固定建群种，围着高树投放；随机物种里也有 12% 是灌冠。 */
    plants.push({ spec: PLANT_SPECS.find(s => s.key === 'plant_shade'), count: 24 });
    /* 有水面或沼泽时放一支水生建群种，给“水里也能长”的生态位一个起点。 */
    if (w.terrain.puddles.length || (w.terrain.swamps || []).length) {
      plants.push({ spec: WATER_PLANT_SPECS[0], count: 20 });
    }
    /* 沼泽专属建群种：莎草给沼泽食草提供口粮，避免沼泽只是“深绿色空地”。 */
    if ((w.terrain.swamps || []).length) {
      plants.push({ spec: SWAMP_PLANT_SPECS[0], count: 18 });
    }

    const animals = [];
    for (const role of ['herb', 'carn', 'omni']) {
      const counts = splitSpecies(w.init[role], each);
      counts.forEach((count, i) => {
        animals.push({ spec: randomAnimalSpec(rng, role, i), count: count });
      });
    }
    /* 冰原食物链只在真的生成冰雪地形时投放。 */
    if ((w.terrain.snow || []).length) {
      animals.push({ spec: ICE_ANIMAL_SPECS[0], count: 18 });
      animals.push({ spec: ICE_ANIMAL_SPECS[1], count: 12 });
    }
    /* 水滨食草：脚形 0.68，游泳快、陆地慢，围着湖岸吃水生植物。 */
    if (w.terrain.puddles.length || (w.terrain.swamps || []).length) {
      animals.push({ spec: WATER_ANIMAL_SPECS[0], count: 10 });
    }
    /* 沼泽食物链：食草 10、肉食 4。数量小，靠沼泽莎草和耐涝基因站住脚。 */
    if ((w.terrain.swamps || []).length) {
      animals.push({ spec: SWAMP_ANIMAL_SPECS[0], count: 14 });
      animals.push({ spec: SWAMP_ANIMAL_SPECS[1], count: 8 });
    }
    return { plants: plants, animals: animals };
  }

  EV.Initial = {
    PLANT_SPECS: PLANT_SPECS,
    ANIMAL_SPECS: ANIMAL_SPECS,
    ICE_PLANT_SPECS: ICE_PLANT_SPECS,
    WATER_PLANT_SPECS: WATER_PLANT_SPECS,
    SWAMP_PLANT_SPECS: SWAMP_PLANT_SPECS,
    ICE_ANIMAL_SPECS: ICE_ANIMAL_SPECS,
    WATER_ANIMAL_SPECS: WATER_ANIMAL_SPECS,
    SWAMP_ANIMAL_SPECS: SWAMP_ANIMAL_SPECS,
    splitSpecies: splitSpecies,
    randomPlantSpec: randomPlantSpec,
    randomAnimalSpec: randomAnimalSpec,
    diversePlan: diversePlan,

    plantPlan(total) {
      const counts = splitCount(total, PLANT_SPECS.map(s => s.weight));
      return PLANT_SPECS.map((s, i) => ({ spec: s, count: counts[i] }));
    },

    animalPlan(herbTotal, carnTotal, omniTotal) {
      const plans = [];
      const herbSpecs = ANIMAL_SPECS.filter(s => s.role === 'herb');
      const carnSpecs = ANIMAL_SPECS.filter(s => s.role === 'carn');
      const hc = splitCount(herbTotal, herbSpecs.map(s => s.weight));
      const cc = splitCount(carnTotal, carnSpecs.map(s => s.weight));
      herbSpecs.forEach((s, i) => plans.push({ spec: s, count: hc[i] }));
      carnSpecs.forEach((s, i) => plans.push({ spec: s, count: cc[i] }));
      const omniSpecs = ANIMAL_SPECS.filter(s => s.role === 'omni');
      const oc = splitCount(omniTotal, omniSpecs.map(s => s.weight || 1));
      omniSpecs.forEach((s, i) => plans.push({ spec: s, count: oc[i] }));
      return plans;
    }
  };
})();


