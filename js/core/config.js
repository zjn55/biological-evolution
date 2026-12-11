/* 演化 · 常量与可调参数
 * CFG = 结构常量（不随设置变化）；P = 运行时参数（设置弹窗可改）；
 * PMETA = 参数元数据（设置弹窗据此生成滑杆）。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const PI = Math.PI;

  EV.CFG = {
    DAY: 20,                 // 一天 = 20 秒真实时间
    DT: 0.1,                 // 行为档名义步长（默认 10 Hz；实际由 EV.P.behaviorHz 决定）
    DECISION: 1.0,           // 决策档名义周期（默认 1 Hz；实际由 EV.P.decisionHz 决定）
    /* 时间流速：1、2、3 … 127，按整数逐档循环。 */
    SPEEDS: Array.from({ length: 127 }, (_, i) => i + 1),
    /* 高倍速/快进的单步上限：不管标称倍速多高，一次 Sim.tick 最多跨 0.4 模拟秒。
     * 127× 名义速度会被限制成实际约 24×，但行为决策/移动/碰撞不再一次跨 2 秒以上。 */
    MAX_SIM_DT: 0.4,
    /* 世界整体放大一档：默认 mid 从 2400×1600 提到 3000×2000，
     * 让冰原、干区、湿区能各占一块，而不是挤在几个圆坑之间。 */
    WORLD_PRESETS: { small: [2200, 1500], mid: [3000, 2000], large: [4000, 2600] },
    WORLD_MIN_W: 900, WORLD_MAX_W: 5000,
    WORLD_MIN_H: 600, WORLD_MAX_H: 3600,

    /* 对象池按“个体上限最高 8000”预留，而不是刚好卡在 4000。
     * indCap 仍是运行时限制，池容量只是保证调高上限后不会提前溢出。 */
    CAP_PLANTS: 6000,
    CAP_ANIMALS: 8800,
    CAP_CORPSES: 1800,
    CAP_SEEDS: 3200,

    /* 水与躯体量的量纲（文档只给了"每天"的速率，这里保留一个内部换算尺度） */
    WATER_SCALE: 60,

    METAB_BASE: 13.5,
    ABILITY_FREE: 30,
    ABILITY_EXP: 2.3,
    WEIGHTS_ANIMAL: { legs: 0.32, eyes: 0.28, nose: 0.22, attack: 0.48, fecundity: 0.26, footAquatic: 0.30, rockAdapt: 0.18 },
    WEIGHTS_PLANT: { height: 0.55, crownSolar: 0.42, rootAbsorb: 0.34, rootStore: 0.18, crownEvap: 0.18, crownRecover: 0.16, fecundity: 0.26, aquatic: 0.26 },

    /* 体型 / 高度的下游换算
     * 植物半径故意比同高度的动物更大：树是立体的“茎 + 冠”，不能按动物圆的半径来缩。 */
    RADIUS_ANIMAL: 4.2,
    RADIUS_PLANT: 4.2 * 1.50,
    PLANT_CROWN: 1.60,
    PLANT_CROWN_CAP_MULT: 2.00, // 树冠容量上限倍数：满冠最多长到基因原本 crownMax 的 2 倍
    /* 植物三部分模型
     * 树冠 = 光合结构，只决定接收多少光；树根 = 唯一能量库。
     * 树冠生长要消耗树根里的能量；根容量由“树根储能”基因控制，
     * 基准 80：基因 0→40、基因 50→80、基因 100→120。 */
    PLANT_WATER_PER_ENERGY: 0.62, // 固定 1 点营养消耗 0.62 份水；旧值 1.0 时低份额植株的储水只够半天光合
    PLANT_METAB_MULT: 0.58,       // 植物专用代谢倍率：压低夜间维持消耗，避免幼苗在建立前就被耗死
    ROOT_CAP_BASE: 80,            // 树根储能容量基准：给草原植物更厚的“地下粮仓”，旱季/被啃后能撑更久
    ROOT_CAP_GENE_MIN: 0.50,      // 容量基因下限倍率：0 基因 = 40
    ROOT_CAP_GENE_RANGE: 1.00,    // 容量基因幅度：50 基因 = 80，100 基因 = 120
    CROWN_STRUCT_BASE: 260,       // 树冠结构基准容量，再乘高度体重与 capB：单株可提供的可食生物量更大
    CROWN_GROW_COST: 0.13,        // 每长 1 点树冠结构消耗 0.13 点树根能量
    CROWN_GROW_RATE: 0.055,       // 每天最多长到树冠上限的 5.5%：从幼树到满冠约 18 天，不再几天长满
    CROWN_GROW_RESERVE: 0.45,     // 树根至少保留 45% 容量；低于此值连几天维持代谢都撑不住
    /* 树冠每有 1 点结构可接收 5 份太阳能（原为 1 份）。 */
    CROWN_PHOTO_RATE: 0.15,    // 每点树冠每天的基础光合产能；按当前 100 天账本，再把毛生产压约 17%，使光合接近全体代谢+生长+分解的总支出
    PHOTO_EFF_MIN: 0.40,      // 光补偿点：低于 40% 光效停止净光合；50% 仅 8.3% 产能，88% 保留 70.4%
    CROWN_EVAP_BASE: 0.03,
    ROOT_STORE_MIN: 0.08,
    ROOT_STORE_RANGE: 0.52,
    ROOT_REGROW_DELAY: 1.8,    // 基准恢复等待：树冠跌破阈值后约 1.8 天开始回补
    ROOT_REGROW_RATE: 0.16,    // 基准回补速度：每天最多回补树冠上限的 16%，被啃后需要多天恢复
    CROWN_RECOVER_TRIGGER: 0.32, // 树冠跌破容量 32% 时启动恢复计时；后续啃食不重置
    CROWN_SHAPE_SOLAR_TRI: 0.78,
    CROWN_SHAPE_EVAP_TRI: 0.55,
    CROWN_SHAPE_SHRUB_SOLAR: 1.12, // 林下灌冠：弱光补偿后的基础光合倍率
    CROWN_SHAPE_SHRUB_EVAP: 0.38,  // 林下灌冠：叶片薄但蒸腾低，保水
    CROWN_SHADE_TOL: 0.88,         // 林下灌冠被高树遮阴后，能找回 88% 的阳光
    CROWN_LOWLIGHT_SHRUB: 0.55,    // 夜间/弱光时，灌冠把剩余光照补回 55%
    CROWN_SHRUB_MAX_H: 0.72,       // 林下灌冠的树干表达上限：再高的基因也压成矮灌木
    CONTACT_MULT: 1.6,
    HP_PER_SIZE: 100,
    SAT_MAX: 165,
    BODY_PER_SIZE: 35,
    WATER_PER_SIZE: 0.55 * 0.725,
    PLANT_HPRATE: 0.55,
    /* 生境适宜度：同一套生理机制，环境合适时光合效率更高、维持消耗更低；
     * 环境不适宜时变慢并持续掉血，最终死亡。不是给某个物种写特例。 */
    PLANT_FIT_PHOTO_MIN: 0.62,   // 完全不适应时的光合效率下限
    PLANT_FIT_PHOTO_GAIN: 0.58,  // 完全适应时额外获得的效率（1.20×）
    PLANT_FIT_METAB: 0.38,       // 不适应时维持代谢的额外倍率（+38%）
    PLANT_FIT_DIE: 0.30,         // 适宜度低于此值开始生境性衰竭
    PLANT_FIT_HP_LOSS: 0.12,     // 适宜度 0 时每天损失的生命上限比例
    PLANT_ALPINE_EVAP: 42,       // 蒸腾基因低于此值视为旱生结构，更能在山地薄土生存
    PLANT_ALPINE_HEIGHT: 1.65,   // 超过此高度的大乔木在山脊薄土上适应性递减
    PLANT_STRUCT_POW: 1.65,  // 植物高度对结构躯体/储能的非线性放大：越高大，越能承受多次啃食
    PLANT_BODY_H_BONUS: 1.2, // 高度带来的额外结构躯体量：高树被咬多次才倒
    PLANT_HP_H_BONUS: 1.2,   // 高度带来的额外生命/储能上限
    FEED_CAP_MULT: 1.65,
    FEED_PREF_MULT: 0.82,
    FEED_PREF_MAX: 1.95,           // 大型食草再大也只把“最爱高度”推到高树，不会偏好超出世界树高的空高度
    PLANT_PREF_SIGMA: 0.46,        // 取食高度匹配窗口：比旧版 0.5 略窄，体型和树高差太多时权重下降，但不至于只剩单一高度可选
    SIZE_METAB_POW: 0.88,          // 体型代谢指数：大型动物仍更耗能，但不再线性放大；size 4 约为 4^0.88=3.4 倍
    SPEED_SIZE_POW: 0.15,    // 体型对速度的压制变轻，避免大个体完全追不上
    SMALL_SPEED_POW: 0.60,   // 体型 <1 时额外的“小体型限速”：按 size^0.60 折减，避免小鼠跑出残影
    ANIMAL_SPEED_SCALE: 0.86, // 全局动物速度倍率：整体降速，避免一眼跨过大半世界
    VISION_MIN: 72, VISION_K: 1.7,
    SCENT_MIN: 120, SCENT_K: 3.2,
    ATTACK_MIN: 1.2, ATTACK_K: 0.228,

    /* 光合与植物水账 */
    PHOTO_BASE: 0.85,
    SUN_MAX: 0.60,
    SUN_POW: 0.70,
    PHOTO_HEIGHT_POW: 0.85,
    INTAKE_BASE: 1000,
    EVAP_BASE: 24,
    SHARE_COEF: 1.00,
    RING_EDGE: 0.5,
    RING_SUPPRESS: 0.5,
    RING_RADIUS: 164,
    RING_CAP_REF: 8,
    /* 三层土壤水竞争：浅/中/深根层分别分水。
     * 小树根系浅，主要和浅层邻居竞争；大树根深，才进入中层和深层。
     * 竞争圈随树高增大，但增幅有限，避免大树把整片地都圈走。 */
    ROOT_DEPTH_BASE: 0.12,
    ROOT_DEPTH_RANGE: 0.88,
    ROOT_DEPTH_REF: 2.40,
    ROOT_SHALLOW_KEEP: 0.82,
    ROOT_MID_GAIN: 0.70,
    ROOT_DEEP_GAIN: 0.40,
    ROOT_DEEP_START: 0.30,
    COMP_RING_MIN: 0.62,
    COMP_RING_GAIN: 0.55,
    COMP_RING_REF: 1.40,

    /* 昼夜 */
    NIGHT_MIN_LIGHT: 0.42,
    EVAP_NIGHT: 0.4,

    /* 摄食 */
    BITE_INTERVAL: 0.2,
    BITE_INTERVAL_MULT_HERB: 1.00,   // 食草平时吃草/咬尸体按基础节拍；COUNTER 反击另用 12× 间隔
    BITE_INTERVAL_MULT_CARN: 0.80,   // 肉食咬合更快：捕食者靠连续咬合缩短猎杀时间，减少被反击的回合数
    BITE_INTERVAL_MULT_OMNI: 0.90,   // 杂食介于两者之间
    COUNTER_BITE_INTERVAL_MULT: 12.00, // 食草反击节拍放慢：转身顶/踢是重动作，约 2.4 秒一次，不会和捕食者一样连续咬
    BITE_COST_BASE: 2,
    BITE_COST_SIZE: 0.06,
    BITE_CAP: 40,
    BITE_CAP_ANIMAL: 12,       // 单口最多咬下多少活体猎物躯体量：避免一口吃满、捕食过于容易
    ANIMAL_DAMAGE_MULT: 1.0,   // 活体猎物每口伤害倍率（植物仍用 DAMAGE_MULT）
    TRANSFER_LIVE: 4.5,
    TRANSFER_PLANT: 0.30,     // 每点攻击咬下的植物躯体量：降低单口破坏，避免食草把植物一口咬空
    PLANT_ENERGY_MULT: 6.2,    // 植物可食用能量密度：草原单株能供养更多口，减少“啃穿一片才饱”的过牧
    PLANT_DIET_MIN: 0.12,      // 消化植物能力低于此值视为“吃不了植物”，肉食动物不能靠啃树续命
    /* 树干刺：基因 0~100。高大树木表达受抑制；低于伤害阈值的小刺无害。
     * 刺越锋利，动物取食权重越低、被刺后越可能停口并短期回避这株植物。 */
    THORN_HARMFUL: 0.16,       // 有效刺强度低于此值不造成伤害、不减食量
    THORN_TALL_START: 0.60,    // 树干高度超过此值开始抑制刺表达
    THORN_TALL_RANGE: 2.00,    // 高度抑制的归一化跨度
    THORN_TALL_SUPPRESS: 0.85, // 最高大树最多抑制 85% 的刺表达
    THORN_WEIGHT_PENALTY: 0.62,// 最锋利的刺把取食权重压到原来的 38%
    THORN_DAMAGE_MAX: 7.0,     // 满刺每口最多损失 7 HP（再被皮毛减伤）
    THORN_STOP_BASE: 0.30,     // 被刺后立即停口的基础概率
    THORN_STOP_SCALE: 0.55,    // 刺越锋利，停口概率越高
    THORN_AVOID_TIME: 120,     // 被刺后回避该植株的时间（秒；6 天）
    ANIMAL_ENERGY_MULT: 6.5,   // 动物躯体能量密度：一整只猎物够一个狮群分食，单次捕杀不必频繁发生
    HERB_PREY_ENERGY_MULT: 3.0, // 食草动物作为猎物时的额外能量：大型有蹄类就是“会走路的能量包”
    PREDATOR_MEAL_MULT: 2.0,   // 捕食者从活体猎物获得的热量倍率：降低单口热量，让同一具尸体能被多只分食
    MALE_ATTACK_BONUS: 0.16,   // 雄性攻击加成：性别表达，不是物种专属
    MALE_SPEED_BONUS: 0.06,    // 雄性速度加成
    PAIR_HUNT_LINK_DIST: 220,  // 配偶协同狩猎的最大间距
    PAIR_HUNT_ATTACK_BONUS: 0.28, // 配偶同咬一只猎物时的攻击加成
    PACK_HUNT_JOIN_DIST: 320,   // 听到同种猎物叫声后，愿意赶去加入追击的最大距离
    PACK_HUNT_LINK_DIST: 240,   // 多只同种同时咬同一猎物时，互相判定为“同群”的距离
    PACK_HUNT_HUNGER: 0.55,     // 饱腹低于此比例才会响应群猎叫声
    PACK_HUNT_POWER_GATE: 1.0,  // 目标战斗力 >= 自身战斗力 才判定为“单挑打不过”，才群猎
    PACK_HUNT_BASE_UTILITY: 1.20, // 群猎追击候选的基础效用
    PACK_HUNT_HUNGER_BOOST: 1.10, // 越饿越愿意加入群猎：按饥饿度归一化后放大
    PACK_HUNT_ALLY_UTILITY: 0.18, // 每多一只同群追猎者的额外效用
    PACK_HUNT_ATTACK_BONUS: 0.12, // 每多一只同种同咬目标，攻击提高 12%
    PACK_HUNT_BONUS_CAP: 0.36,   // 群猎攻击加成上限：最多 +36%
    CARN_ATTACK_MULT: 1.30,      // 肉食整体攻击倍率：不按物种写死，所有肉食共享
    CARN_HUNT_SUCCESS_MULT: 1.22, // 肉食首次咬合与击杀估算的成功率倍率
    OLD_PREY_PREF: 1.35,         // 老年猎物权重：同样距离下更优先，因为体量大、反抗弱
    JUV_PREY_PREF: 0.95,         // 幼体猎物权重：好抓但肉少，不如老年有吸引力
    PRIME_PREY_PREF: 0.82,       // 青壮年猎物权重：最难抓，捕食者会降低优先级
    OMNI_DIET_EPS: 0.10,         // 两种消化能力差小于 10 个百分点时视为“不挑”，避免 2% 的差异把整群带偏
    OMNI_WEAK_CAT: 0.28,         // 杂食弱项食物类别的基础份额；强项食物在场时优先强项
    OMNI_CAT_MIN_ITEMS: 2,       // 视野内强项食物少于该数量时，弱项恢复等权，避免守着空类别饿死
    FAMILY_FOLLOW_AGE_MULT: 1.25, // 幼体跟父母走到成年后 25% 的年龄窗口
    FAMILY_FOLLOW_FAR: 210,      // 幼体与父母超过此距离就优先追上去，而不是继续找食
    CARNIVORE_METAB_MULT: 0.75, // 肉食动物基础代谢折减：捕猎空窗期更长，避免种群被“几顿没吃到”直接清空
    CROWN_SHADE: 0.50,         // 矮树被高树树冠重叠遮阴时，只获得 50% 阳光
    DIGEST_GATE: 0.20,          // 消化能力达到此值才算“能吃该类”
    DIET_ROLE_BALANCE: 0.20,    // 吃草能力与吃肉能力差值小于 20 个百分点才算杂食；否则按高的一侧定角色
    DIGEST_METAB_BASE: 0.18,    // 消化能力的代谢加成基数
    DIGEST_STRENGTH_EXP: 1.25,  // 最强消化能力的代谢指数：专精更省
    DIGEST_BOTH_PENALTY: 2.0,   // 两种消化都很强时的额外代谢惩罚；只在两者同时高时快速上升
    PLANT_FOOD_BONUS: 1.75,     // 植物目标权重倍率：抵消植物躯体量普遍小于动物尸体营养的差距
    CORPSE_BONUS: 1.00,         // 尸体不追不咬；动物尸体还会按消化能力再加食腐倍率
    SCAVENGE_MEAT_BONUS: 1.40,  // 动物尸体的食腐加成：消化肉能力满值时权重约 ×2.4
    PREY_ROLE_CARN_PENALTY: 0.00, // 活体肉食不作为常规猎物：狮/虎/鬣狗会争地盘，但不会把彼此当日常口粮；饿极了仍可吃尸体
    PREY_ROLE_OMNI_PENALTY: 0.85, // 猎物是杂食：明确进入肉食谱，比食草更难抓、更会反击
    CARN_OMNI_PREY_MULT: 0.95,    // 肉食对杂食的捕食权重：杂食和食草都是食物，不再刻意压低
    HABITAT_CROSS_HUNT: 0.58,     // 跨栖息地捕食的最大成功率惩罚
    HABITAT_ADAPT_RELIEF: 0.35,   // 身体结构适应当前猎物栖息地时，可抵消多少跨地形惩罚
    PREY_POWER_PENALTY: 0.85,     // 猎物当前战斗力（生命×攻击×频率）越高，捕食意愿越低；狮群会绕开成年大型食草，专挑弱小/受伤个体
    PREY_POWER_REFUSE: 1.90,      // 硬性回避线：猎物综合战力超过捕食者这个倍数时不再尝试（草原上的狮群也不会去硬碰健康成年大型食草）
    COUNTER_POWER_GAIN: 0.42,      // 被攻击时，防守方综合战力高于攻击方时的反击概率增幅
    COUNTER_SIZE_POW: 1.50,        // 反击计算里体型差的权重（越大越“以大欺小”）
    COUNTER_SIZE_GAIN: 0.22,       // 体型相对优势额外追加的反击概率
    CHASE_WOUNDED_HP: 0.75,        // 自身血量掉到 75% 以下，开始明显想放弃难缠猎物
    CHASE_WOUNDED_PENALTY: 0.38,   // 受伤后的续追概率惩罚
    HUNT_ABORT_HP: 0.42,           // 追咬中自身血量低于此比例：再追会先死，结束捕猎
    CARN_COUNTER_TAKEN_MULT: 0.65,  // 肉食被大型猎物反击时只承受 65% 伤害：真实捕食者会躲开正面冲撞，而不是站着挨打
    COUNTER_CARN_MAX_FRAC: 0.14,    // 单次反击对肉食最多造成其最大生命的 14%：一脚踢伤可以，不能一脚秒杀，给撤退留出决策窗口
    COUNTER_WIN_CHASE_SUPPRESS: 0.15, // 被咬后即使打赢，也压低继续追着打的概率
    COMBAT_HP_MIN: 0.55,           // 血量归零时仍保留的攻击比例；低健康会削弱咬合与反击
    /* 大型食草被贴脸、跑不掉时的反击任务。不是所有食草都反击：
     * 体型、自身战力相对捕食者的比例、血量和一点性格概率共同决定。 */
    COUNTER_MIN_SIZE: 1.15,        // 有效体型达到该值才算“大型食草”
    COUNTER_TRIGGER_DIST: 70,      // 捕食者进入该距离才考虑转身反击
    COUNTER_RELEASE_DIST: 220,     // 反击目标拉开到该距离，视为追不上，结束反击
    COUNTER_HP_MIN: 0.28,          // 自身血量低于此比例不再硬拼，转逃逸
    COUNTER_POWER_RATIO: 0.55,     // 自身攻击×体型至少要达到捕食者的这个比例
    COUNTER_CHANCE: 0.55,          // 条件满足时转身反击的概率
    COUNTER_COOLDOWN: 6.0,         // 一次反击结束后的冷却，避免刚结束又立刻转身
    AGE_YOUNG_END: 0.28,           // 生命进度低于此值按幼体处理
    AGE_OLD_START: 0.78,           // 生命进度高于此值按老年处理
    AGE_BREED_MAX: 0.82,           // 生命进度超过 82% 后停止发情/受孕；已怀上的胎仍可正常生产
    HUNT_COST_MULT: 1.00,       // 追捕消耗折算系数
    FOOD_WATER_PLANT: 0.30,     // 每口植物带入的水分比例
    FOOD_WATER_MEAT: 0.30,      // 每口活体/尸体带入的水分比例；猎物全身水量约 = 体型 × 0.30
    DAMAGE_MULT: 1.9,
    SATIETY_STOP: 85,
    HUNGER_SAT: 0.50,           // 饱腹低于 50% 才算真正饥饿；肉食此时才明显愿意捕猎
    STARVE_HP_PER_SAT: 1.0,     // 饱腹为 0 后，每点缺口转成同量 HP 伤害
    ANIMAL_HP_REGEN: 0.060,     // 饱腹 > 0 时每天恢复的生命上限比例：约 17 天从 0 回满
    ANIMAL_WATER_DRAIN: 0.100,  // 每天消耗的水分上限比例；原 0.30 太快，0.16 仍会在远水点途中见底
    THIRST_HP_RATE: 0.080,      // 水分归零后，每天扣除生命上限的比例；不再直接判死
    RAIN_WATER_GAIN: 0.060,     // 降雨时每天直接补充的水分上限比例
    ANIMAL_DRINK_RATE: 4.000,   // 每天饮水可补充的水分上限比例
    ANIMAL_WATER_FULL: 0.960,   // 喝到这个比例就停止饮水，不再 98% 还在喝
    WATER_GATE: 0.25,          // 紧急闸门：低于 25% 时强制找水，留出走到远处水洼的余量
    WATER_SEEK: 0.30,          // 常规饮水线：低于 30% 才把“喝水”列入行为候选
    HP_GATE: 0.30,

    /* 逃跑状态机：只在被咬或真实捕食者贴到触发距离内才逃；
     * 跑出足够距离、甩掉视线或到达硬上限后立即解除，不再沿着旧恐惧点跑到地图边缘。 */
    FLEE_TRIGGER_DIST: 95,     // 捕食者进入该距离才允许触发逃跑
    FLEE_STOP_DIST: 190,       // 与捕食者拉开该距离后视为脱离
    FLEE_MIN_DIST: 80,         // 至少跑出该距离，避免一触发就原地停下
    FLEE_MAX_DIST: 260,        // 单次逃跑的硬距离上限
    FLEE_MAX_TIME: 3.0,        // 单次逃跑的硬时间上限（秒）
    FLEE_LOST_GRACE: 0.7,      // 失去猎物/捕食者视线后仍保留的最短反应时间
    FLEE_COOLDOWN: 2.5,        // 解除后这段时间不因同一只远处捕食者立刻再逃
    FLEE_PANIC_DANGER: 0.80,   // 危险感达到该值：进入“保命优先”硬闸门，不再抽签
    FLEE_PANIC_DIST: 60,       // 硬闸门仍要求捕食者在近身距离内，或它正在追我
    FLEE_URGE_ONSET: 0.50,     // 危险感从这里开始明显推高逃跑概率
    FLEE_URGE_FULL: 0.80,      // 到这里逃跑概率接近最大
    FLEE_URGE_MIN: 0.40,       // 0.50 危险感时的逃跑概率下限
    FLEE_URGE_MAX: 0.98,       // 0.80 及以上时的逃跑概率上限
    DANGER_RISK_WEIGHT: 1.4,   // 危险感对非逃跑候选的扣分倍率：越危险，摄食/求偶越让位
    THREAT_POWER_MIN: 1.30,    // 对方有效战力至少高出自己 30% 才算捕食者；同量级肉食只是竞争者
    THREAT_POWER_MIN_CARN: 1.60, // 肉食动物对另一只肉食/杂食的威胁门槛更高：只有明显更大的才值得逃

    /* 岩石地形 */
    THREAT_LOS_PAD: 2,         // 岩石阻断视线的额外厚度
    CREVICE_GAP_MIN: 9.5,      // 岩石窄缝的净宽下限：小型食草（直径约 5.5）能挤过去
    CREVICE_GAP_MAX: 10.5,     // 净宽上限：大型捕食者（直径约 10~11）会被卡在外面

    /* 繁殖 */
    REPRO_BASE_PLANT: 10.0,    // 天；植物繁衍力=50 时的基准周期
    REPRO_BASE_ANIMAL: 13.0,   // 天；动物繁衍力=50 时的基准周期，给捕食者更长的换代间隔
    HERB_REPRO_MULT: 0.70,     // 食草繁衍周期倍率：周期缩短 30%，但仍要给树冠恢复留时间，避免长期低饱腹过牧
    CARN_REPRO_MULT: 2.20,     // 肉食繁衍周期倍率：仍比食草慢得多，但给狮群/鬣狗留出恢复窗口
    OMNI_REPRO_MULT: 1.40,     // 杂食繁衍周期倍率：比食草慢、比专性肉食快，符合“机会主义中层消费者”
    REPRO_FEC_REF: 50,         // 繁衍力参考值：50 -> 基准周期，100 -> 一半，25 -> 两倍
    REPRO_PERIOD_MIN: 1.0,     // 最终繁衍周期下限（天）
    REPRO_PERIOD_MAX: 100.0,   // 最终繁衍周期上限（天）
    REPRO_BIRTH_METAB_RATIO: 0.65, // 整胎孕育能量 = 母体每日代谢 × 该比例；不按幼体数量翻倍，也不提高母体代谢
    PLANT_LIFE_REF: 300,       // 植物寿命基因的归一化参考值；基准寿命 300 天
    PLANT_LIFE_PERIOD_MIN: 0.55, // 短寿植物繁殖周期的最低倍率
    PLANT_LIFE_PERIOD_K: 0.65,   // 寿命越长，繁殖周期越长的幅度
    PLANT_SHORTLIFE_SEED_BONUS: 0.35, // 短寿植物每胎多产种子的比例
    GESTATION: 3.0,            // 天
    GESTATION_METAB: 1.35,     // 孕期额外代谢倍率：多出来的那部分也要耗能
    GESTATION_BUILD: 8.0,      // 每点基础代谢每天最多把多少能量转入胎儿（实际仍受母亲饱腹限制）
    PREGNANCY_RESERVE: 0.32,   // 孕期至少留给母体自保的饱腹比例；低于它不再向胎儿转移
    GESTATION_SPEED: 0.85,
    CARN_FEMALE_BIRTH: 0.68,    // 肉食新生儿的雌性概率：抵消孕期捕猎造成的雌性损耗
    CARN_FEMALE_COUNTER_TAKEN_MULT: 0.62, // 雌性肉食被猎物反击时只受 62% 伤害：协同狩猎里雄性顶在前面
    ANIMAL_METAB_MULT: 1.00,   // 动物每日代谢不再整体减半；植物光合/代谢账不受影响
    ANIMAL_COOLDOWN: 8.0,      // 产后恢复：能量已经由孕期逐点支付，这里只控制繁殖节奏，避免种群爆炸
    ANIMAL_COOLDOWN_CARN: 8.0, // 肉食不再比食草多等 4 天；是否继续生由饱腹和猎物密度决定
    REJECT_COOLDOWN: 0.3,
    HEAT_OFF_AFTER: 0.5,
    PLANT_REGROW: 1.00,        // 每天最多回补的躯体量比例（被啃后长回来）
    PLANT_JUV_METAB: 0.30,     // 幼苗代谢折减：低光环境下种子储能要够撑到树冠展开
    PLANT_WATER_CAP_FLOOR: 0.55, // 竞争份额再低也保留 55% 储水上限；否则低份额植株每天只能光合一小会儿，长期净负
    /* 植物死亡：根储能一旦 <= 0 立即枯死，不再保留零能量存活的宽限参数。 */
    PLANT_GRAZE_REFUGE: 1.5,   // 被啃后 1.5 秒内全群不再啃同一株；只削掉瞬间叠咬，不阻断正常取食
    PLANT_SEED_ENERGY: 0.35,   // 旧版种子储能比例；现在由种子储能基因决定
    PLANT_SEED_MASS: 0.50,     // 旧版种子躯体比例；现在由种子体型基因决定
    SEED_MASS_BASE: 4.0,        // 种子结构量基准
    SEED_MASS_RANGE: 8.0,       // 种子体型基因满值时额外增加的结构量
    SEED_ENERGY_BASE: 0.22,    // 种子储能占树根容量的下限；足够幼苗建立第一片树冠
    SEED_ENERGY_RANGE: 0.30,   // 种子储能基因满值时额外占比
    SEED_WATER_BASE: 2.0,       // 发芽所需水量下限
    SEED_WATER_RANGE: 18.0,     // 发芽水量基因满值时额外需求
    SEED_METAB_BASE: 0.08,      // 种子每日代谢下限
    SEED_METAB_RANGE: 0.32,     // 种子代谢基因满值时额外代谢
    SEED_DISPERSAL_BASE: 48,    // 飞散距离下限
    SEED_DISPERSAL_RANGE: 210,  // 飞散基因满值时额外距离：一次可以把种子送到邻近空地/新斑块
    SEED_GERM_BASE: 0.30,       // 发芽最短时间
    SEED_GERM_RANGE: 2.20,      // 发芽时间基因满值时额外等待
    SEED_FLIGHT_TIME: 1.4,      // 种子飞散动画持续多少真实秒
    SEED_INTAKE_BASE: 6.0,      // 种子每天从土壤吸收的水量（不参与竞争圈）
    SEED_FOOD_BONUS: 1.35,      // 种子对食草动物的吸引力倍率
    SEED_RADIUS: 1.8,
    PLANT_SIZE_PERIOD_BASE: 0.72, // 小体型植物的周期基准；<1 表示比基准更快
    PLANT_SIZE_PERIOD_K: 0.95, // 体型越大的树，繁殖周期额外拉长
    PLANT_SIZE_PERIOD_REF: 2.10, // 体型拉长项的参考高度（高阳树高度）
    PLANT_SIZE_PERIOD_POW: 1.30,
    SEED_COST: 0.14,          // 旧版固定播种成本；现在按种子自带能量逐颗精确扣费，保留兼容
    SEED_CROWN_GATE: 0.50,    // 结种门槛：树冠恢复到原本 crownBase 的 50%，不随 2 倍上限一起抬高
    SEED_MIN_SHARE: 0.12,     // 水分份额低于此值的拥挤植物不播种，避免密度爆炸
    SEED_MATERNAL_RESERVE: 0.35, // 结一粒种子后母株至少保留的根容量比例；禁止“生完就饿死自己”
    BREED_SAT: 55,            // 兼容旧值；实际门槛按个体饱腹容量比例计算（见下三行）
    BREED_SAT_RATIO_HERB: 0.58, // 食草要吃到自身饱腹容量的 58% 才发情：存粮多了，但“吃饱”标准也跟着个体容量走
    BREED_SAT_RATIO_CARN: 0.65, // 肉食要吃到 65% 容量：一顿大餐后能撑几天，但饿着绝不繁殖
    BREED_SAT_RATIO_OMNI: 0.60, // 杂食介于两者之间
    BREED_SAT_CARN: 60,       // 兼容旧值
    PLANT_PER_HERB_BREED: 3.0, // 每只食草至少要有 3.0 株植物才允许繁殖；上一版 2.5 在 200 天里把食草推到 1200+
    OMNI_HERB_COMPETITION: 0.75, // 杂食也大量吃植物：算植物竞争时把 75% 食草算进来，避免杂食无限膨胀
    PREY_PER_CARN_BREED: 12.0, // 每只肉食至少要有 12 只可猎动物才允许繁殖：既要压住过冲，也要让捕食者能维持
    PREY_PER_OMNI_BREED: 8.0,  // 杂食在植物不足时，猎物密度达到此值也可进入繁殖
    OMNI_PREY_WEIGHT: 0.34,    // 捕食者眼里杂食的权重：比食草更低，食草优先；杂食仍可被抓，但不会优先被清空
    SEED_RADIUS_MULT: 6,
    JUVENILE_SAT: 50,
    ANIMAL_GROW_RESERVE: 0.06, // 幼体长躯体时至少留下的饱腹比例；成长按 ANIMAL_ENERGY_MULT 扣饱腹

    /* 尸体 */
    CORPSE_FRESH: 1,
    CORPSE_LIFE: 6,
    CORPSE_DECAY_DAYS: 5,
    CORPSE_MIN_RATIO: 0.30,

    /* 行为 */
    CANDIDATE_MAX: 6,
    CANNIBAL_SAT_GATE: 0.35,   // 只有饱腹低于 35% 才可能取食同类尸体
    CANNIBAL_FOOD_GATE: 2,     // 视野内可食目标少于 2 个才算“食物不够”
    CANNIBALISM_SCALE: 0.30,   // 同类尸体取食基础概率总倍率（压低整体概率）
    CANNIBAL_CARN_SCALE: 0.50, // 肉食动物同类食腐再减半：避免捕食者靠同类尸体维持高基数
    CHASE_BASE_P: 0.78,        // 追击续追的基础概率
    CHASE_CLOSING_GAIN: 2.20,  // 距离正在缩短时的续追增幅
    CHASE_NEAR_GAIN: 0.50,     // 猎物已经进入视野近端时的续追增幅
    CHASE_ELAPSED_PENALTY: 0.015, // 每秒追击的放弃惩罚；越小越不轻易放弃
    CHASE_HUNGER_GAIN: 0.55,   // 越饿，续追概率越高
    CHASE_HP_GAIN: 0.35,       // 自身血量越高，越敢继续追
    CHASE_MIN_P: 0.30,         // 续追概率下限
    CHASE_MIN_COMMIT: 2.5,     // 新追击至少坚持这么久再考虑放弃，避免一秒掉头
    CHASE_DESPERATE_SAT: 0.20, // 饱腹低于此比例时进入“饿急了”状态
    CHASE_DESPERATE_P: 0.80,   // 饿急了时，续追概率至少这么高
    CHASE_TARGET_BONUS: 0.80,  // 猎物目标的初始效用加成
    CHASE_TARGET_HUNGER_BONUS: 0.90, // 越饿，越愿意把视线里的动物列为追击目标
    CHASE_LOCK_DIST: 180,       // 猎杀成功前进入这个距离，续追几乎不会放弃
    CHASE_LOCK_P: 0.97,         // 锁定距离内的续追概率下限
    CHASE_BETTER_GAIN: 0.50,    // 追击中发现另一个目标收益高出 50% 才换目标
    HUNT_MIN_SUCCESS: 0.18,     // 估算成功率低于此值不主动开追；饿极了才放宽
    HUNT_SWITCH_MIN_DIST: 0.60, // 新猎物距离不超过旧猎物的 60% 才考虑换
    CARN_HUNGER_MIN: 0.08,     // 肉食不饿时，活猎物吸引力只剩 8%
    CARN_HUNGER_GAIN: 0.92,    // 越饿，活猎物吸引力越接近 100%
    OMNI_HUNGER_MIN: 0.28,     // 杂食不饿时仍会捡漏，但活猎物吸引力降低
    OMNI_HUNGER_GAIN: 0.72,
    HUNGER_PREY_BOOST: 1.55,    // 饥饿时活猎物权重的额外放大
    EAT_DWELL: 0.90,           // 每口食物后的进食停留/倒计时（真实秒）
    FEED_SWITCH_CROWN: 0.30,   // 目标树冠低于原冠幅 30% 时，优先换旁边更好的树
    FEED_SWITCH_MIN: 2.0,      // 目标树冠绝对量低于此值也视为“吃得差不多”
    HERD_MIX: 0.55,            // 兼容旧混入系数
    HERD_RANGE_MAX: 340,       // 同类感知/配偶搜索的安全上限；真正半径仍取 vision/scent 的较大者
    FOLLOW_MIN_DIST: 78,       // 跟随父母/配偶时保持的最小舒适距离，避免贴太紧
    FOLLOW_RANGE_MAX: 420,      // 跟随目标超出这个距离才优先追过去
    HERD_ATTRACT_RANGE: 200,   // 同类聚集感知半径
    HERD_MIN_COUNT: 2,         // 至少看到 2 个同类才形成群体方向
    HERD_LOCAL_RADIUS: 60,     // “身边太挤”的局部计数半径
    HERD_LOCAL_MAX: 12,        // 60px 内超过 12 个同类才降低聚合权重；真正防贴脸交给分离气泡
    COMFORT_CROWD_RADIUS: 110, // 舒适度里的“拥挤”统计半径：所有动物都算，不只同类
    COMFORT_CROWD_SOFT_MAX: 10,// 半径内超过 10 只才开始产生拥挤压力；低于此值不算挤
    COMFORT_CROWD_WEIGHT: 0.80,// 拥挤压力上限；10 只以上按超出比例线性增加，封顶 0.80
    COMFORT_CROWD_FOOD_TARGET_PENALTY: 4.2, // 目标食物点本身太挤时，食物效用扣分
    COMFORT_CROWD_BOOST: 5.0,   // 拥挤时“离开去更空的地方”候选的效用加成
    COMFORT_CROWD_HERD_CUT: 0.55, // 拥挤时群居/跟随权重的削减比例，防止越挤越抱团
    COMFORT_CROWD_ONSET: 0.50,   // 拥挤压力达到此值，开始按概率主动疏散（不用等吃饱）
    COMFORT_CROWD_SAT: 0.25,     // 太低饱腹时仍先保命觅食，不做长距离疏散
    COMFORT_CROWD_CHANCE: 0.45,  // 每次决策触发疏散的概率；不是全群同时掉头
    COMFORT_CROWD_UTIL: 3.2,     // 疏散目标的行为效用，保证它能和执行中的进食/游荡竞争
    COMFORT_CROWD_FORAGE_ONSET: 0.45, // 拥挤达到此值后扩大觅食视野，去发现别的食物点
    COMFORT_CROWD_FORAGE_MULT: 1.45,  // 扩大倍数：基于个体当前 senseRange，不再固定 620px
    CARN_LOCAL_FOOD_RADIUS: 120,      // 肉食判断“脚下这块还有没有吃的”的半径；实际取 senseRange 的一半
    FOOD_PATCH_RADIUS: 150,           // 目标食物点周围统计食物数量的半径，用来偏好“食物多的一片”
    FOOD_PATCH_WEIGHT: 2.4,           // 目标点附近每多一份可吃食物，食物候选增加多少效用
    /* 食草长距离“找下一片草场”：附近树冠营养不够时，按 12 个扇区扫一圈，
     * 扇区得分 = 该方向可食树冠总能量 / 距离衰减；选最好的方向走，而不是原地啃空。 */
    PATCH_SCAN_RANGE: 720,            // 斑块扫描半径上限
    PATCH_SCAN_SECTORS: 12,           // 方向扇区数量
    PATCH_SCAN_LOCAL_R: 240,          // 先看脚下这块草场的半径
    PATCH_LOCAL_FILL_MIN: 0.40,       // 脚下剩余树冠/满冠潜力低于此值：草场已啃薄，迁去下一片
    PATCH_SCAN_GAIN: 1.35,            // 远处斑块至少比脚下多 35% 才值得迁移
    PATCH_SCAN_SAT_CEIL: 0.62,        // 饱腹超过此比例就不再为吃而长途迁移：先消化/休息，避免无意义扫图
    PATCH_DIST_WEIGHT: 420,           // 距离衰减尺度：越远的草场得分越低，避免望山跑死马
    /* 鸟群式群居：由 herding 基因统一驱动，不按物种写死。
     * cohesion 靠近、alignment 同向、separation 保持个体间距，三力与食物目标混合。 */
    FLOCK_SEPARATION_MULT: 2.5, // 分离气泡半径 = 双方身体半径之和 × 此倍率
    FLOCK_COHESION_WEIGHT: 0.65,
    FLOCK_ALIGN_WEIGHT: 0.52,
    FLOCK_SEPARATION_WEIGHT: 0.66,
    FLOCK_MOVE_BIAS: 0.12,      // 觅食/饮水/求偶移动中混入的三力方向比例（由 herding 基因缩放）
    FLOCK_MIN_GENE: 0.18,       // herding 低于此值基本不成群，保留个体随机游荡
    SAME_SPECIES_SEPARATION: 1.50, // 同种身体间距倍率；只放宽视觉间距，仍小于咬合/交配接触距离
    HERD_SAT_GATE: 0.42,       // 饱腹达到此比例后，群居跟随权重上升
    HERD_WEIGHT: 1.80,         // 群居基因对聚群方向的权重放大
    FOLLOW_PROB_MAX: 1.0,      // 群居基因满值时的跟随概率上限
    FOOD_MEMORY_DAYS: 3,       // 记得“上次有食物的地方”多少天
    FOOD_MEM_RECHECK_RADIUS: 120, // 追随食物记忆前，在这个半径内复核是否还有可吃的东西
    ALLY_DEFEND_RANGE: 240,     // 同类被攻击时，考虑协防的感知半径
    ALLY_DEFEND_SCALE: 1.55,    // 群居基因对协防效用的放大
    ALLY_DEFEND_MIN_RATIO: 0.35, // 自身综合战力低于攻击者这个比例时，基本不送
    COMM_MIN: 24,              // 交流基因 >0 时的基础叫声半径
    COMM_RANGE: 300,            // 交流基因满值时额外增加的叫声半径
    SIGNAL_LIFE: 12,            // 声音信号保留多少真实秒
    CALL_COOLDOWN: 2.5,         // 同一只动物两次发声的最短间隔（真实秒）
    SIGNAL_CAP: 320,            // 同时保留的声音信号上限
    COURT_HUNGER_GATE: 0.30,   // 饱腹低于此比例时，求偶权重开始下降
    COURT_HUNGER_PENALTY: 2.0, // 越饿越不追远方的配偶；避免“求偶饿死”
    COURT_BOOST_GATE: 0.50,    // 饱腹达到此比例后，繁殖冲动开始压过觅食
    COURT_BOOST: 6,            // 吃饱后的求偶效用加成；不再让求偶无条件压过生存行为
    COURT_MIN_SAT: 0.20,       // 低于此饱腹比例时不再求偶，先保命
    UTILITY_EXP: 2.5,
    PRIORITY_WEIGHT: 0.18,     // 行为重要度对效用的倍率增益；重要行为更容易被抽中，但仍看具体收益
    INERTIA_CURRENT: 0.35,
    INERTIA_FAMILY: 0.15,
    INTERRUPT_GAIN: 0.15,
    NAV_NOISE: 0.45,
    /* 目标提交层：动物沿“承诺目的地”前进，而不是每帧重算一个位移向量。
     * 随机游荡也会生成具体目标点；只有到达、失效、超时、连续卡住或出现
     * 明显更高优先级的需求时，才允许放弃当前目的地。 */
    GOAL_NOISE: 0.055,          // 沿目标前进时每步的轻微偏航（弧度），远小于旧 NAV_NOISE
    GOAL_ARRIVE_PAD: 7,         // 到达判定额外容差（px），加上自身半径后使用
    GOAL_SWITCH_GAIN: 0.38,     // 同类目标替换需要比当前目标效用高 38%
    GOAL_SWITCH_MIN: 0.06,      // 且至少高这么多绝对效用，避免微小波动换目标
    GOAL_SWITCH_DIST: 55,       // 新旧目标点相距小于此值时视为同一目的地
    GOAL_WANDER_MIN: 70,        // 随机游荡目标点的最小/最大距离（px）
    GOAL_WANDER_MAX: 165,
    GOAL_STUCK_LIMIT: 3,        // 同一目标连续卡住窗口达到此数才真正放弃
    GOAL_COMFORT_KEEP: 0.12,    // 舒适目标仍能改善至少这么多压力时，卡住也先绕路而不是放弃
    GOAL_TTL_DEFAULT: 12,       // 秒；兜底承诺时长
    GOAL_TTL_COMFORT: 22,
    GOAL_TTL_EXPLORE: 10,
    GOAL_TTL_HERD: 9,
    GOAL_TTL_FOOD: 16,
    GOAL_TTL_HUNT: 28,          // 追击目标可以比普通食物承诺更久，但也会被 TTL 强制丢弃
    GOAL_TTL_DRINK: 18,
    GOAL_TTL_FLEE: 14,
    GOAL_TTL_MATE: 14,
    GUARD_RADIUS: 90,
    SWEEP_MIN: 1.4, SWEEP_MAX: 2.6, SWEEP_TURN: 1.05, SWEEP_NOISE: 0.22,
    IDLE_MIN: 1.2, IDLE_MAX: 2.6,
    IDLE_SPEED: 0.45,
    SAT_SPEED_HIGH: 0.45,
    SAT_SPEED_LOW: 0.55,
    TURN_RATE: 5.0,
    BITE_RANGE_MULT: 1.0,

    /* 温度与冰雪
     * 世界是南北向的：中间赤道最热，越靠北/南越冷。
     * 冰雪地形只负责局部降温；温度再反过来影响动物代谢、失水和植物光合。 */
    TEMP_EQUATOR: 28,          // 赤道白天基准温度（°C）
    TEMP_POLE: -12,            // 南北两端基准温度（°C）
    TEMP_LAT_POW: 1.35,        // 纬度降温曲线：越大，越靠近极点才越冷
    TEMP_DAY_SWING: 10,        // 昼夜温差（°C）：白天高、夜间低
    TEMP_SNOW_COOL: 13,        // 冰雪地形中心额外降温（°C）
    TEMP_SNOW_RADIUS: 1.15,    // 冰雪影响范围按椭圆半径的倍数
    /* 沼泽：低洼湿地。动物移动变慢、可饮水；植物会因根系缺氧受压，
     * 沼泽适应基因能抵消这些负面效果。 */
    SWAMP_SLOW_PENALTY: 0.50,  // 无适应基因时，沼泽中心最多减速 50%（保留 50% 速度）
    SWAMP_WATER_DRAIN: 0.35,   // 沼泽中心最多降低 35% 失水（适应基因越低效果越弱）
    SWAMP_ROOT_PENALTY: 0.45,  // 无耐涝基因时，沼泽中心最多损失 45% 光合配额
    SWAMP_PLANT_BONUS: 0.12,   // 满耐涝基因在沼泽中心最多获得 12% 光合加成
    SWAMP_EVAP_REDUCE: 0.30,   // 沼泽高湿度最多降低 30% 植物蒸发

    /* 地下水：每种地表有自己的“土壤有效水”基准。
     * 水面下是饱和的，但陆生植物不能把湖面当土壤；沼泽排水差，
     * 山地土层薄、冰雪把水锁在冰里，所以有效水都低。 */
    GW_PLAIN: 0.50,            // 普通地面：作为所有地形水量的基准
    GW_WATER: 1.00,            // 湖/江水面下：普通地形的 2 倍
    GW_SWAMP: 0.75,            // 沼泽：普通地形的 1.5 倍
    GW_SNOW: 0.40,             // 冰雪：普通地形的 0.8 倍
    GW_ROCK: 0.40,             // 石头/山地：普通地形的 0.8 倍
    PUDDLE_SOIL_BAND: 30,      // 水坑岸外 30px 内，地下水从 2 倍平滑回落到普通值
    GW_WET_BONUS: 0.30,        // 噪声湿区抬升
    GW_DRY_PENALTY: 0.34,      // 噪声干区压低
    GW_COLD_PENALTY: 0.10,     // 高寒区再压低

    /* 水域与两栖运动：水不再是可站立地面。
     * 脚形基因 0=陆行足，1=蹼/鳍；中间值连续过渡。 */
    WATER_DROWN: 0.55,         // 水域覆盖超过此值，陆生植物开始溺死
    FOOT_LAND_PENALTY: 0.55,   // 旧曲线参数，保留给旧存档/旧测试；新移动改用下面的总预算分配
    FOOT_ADAPT_BASE: 0.35,     // 脚形基因的基础值：低于它只算普通陆行足，不触发水生减速
    /* 脚型总预算：陆地效率 + 水中效率恒等于 1。
     * floor 是“完全偏向另一侧时仍保留的最低能力”——鱼在陆地上约 12% 速度，
     * 能蹦几下回到水里，但绝不可能和陆生动物一样快；反之亦然。 */
    FOOT_BUDGET_FLOOR: 0.12,
    SWAMP_LAND_PENALTY: 0.34,  // 超过基础适应后，满沼泽适应在干燥陆地上额外损失 34% 速度
    SWAMP_ADAPT_BASE: 0.35,    // 沼泽适应基础值：低于它并不算“湿脚专化”
    HABITAT_DRY_AVOID: 0.62,   // 水/沼专化个体走向干燥地形的 softmax 惩罚
    HABITAT_FOOD_PENALTY: 0.55,// 食物在非适应栖息地时，摄食权重的最大折减
    FOOT_METAB_COST: 0.18,     // 蹼/鳍结构的额外代谢
    SWIM_BASE: 0.10,           // 纯陆行足在水里只保留 10% 速度（水坑最大减速 90%）
    SWIM_GAIN: 1.30,            // 脚形满值补到 1.40 倍水中速度：满游泳精通不扣水坑减速
    AQUATIC_SPEED_BONUS: 0.30, // 脚形专化部分在水面再获得最多 30% 速度；只在湿地面生效，不提高陆地速度
    ROCK_SLOW: 0.52,           // 无岩地适应时，山石中心最多减速 52%
    ROCK_ADAPT_RELIEF: 0.74,   // 岩地适应基因抵消减速的比例
    ROCK_METAB_COST: 0.10,     // 攀爬结构的额外代谢
    SNOW_SLOW: 0.16,           // 冰雪表面基础减速
    AQUATIC_LAND_ROOT: 0.35,   // 水生植物在陆地的根系效率损失
    AQUATIC_WATER_INTAKE: 0.28,// 水生植物在水中获得的吸水加成
    AQUATIC_METAB_COST: 0.18,  // 水生通气组织/细胞结构的额外代谢
    WATER_ROOT_BLOCK: 0.92,    // 非水生根系泡水后的吸水阻断：满阻断时只剩 8% 吸水率
    WATER_ROOT_HP_LOSS: 0.15,  // 根系吸不到水且体内水耗尽时，每天损失的生命上限比例
    WATER_ROOT_HP_RECOVER: 0.08,// 水分恢复后根系每天恢复的生命上限比例
    WATER_STRESS_AQUATIC_GATE: 0.70, // 水生适应低于此值，在深水里才会被判为根系吸水失败
    WATER_ROOT_DRY: 0.10,      // 根系被深水阻断时，每天按最大储水的比例额外失水；先耗尽水，再扣根 HP
    WATER_PLANT_EVAP: 0.55,    // 水面降低植物蒸发
    WATER_PLANT_PHOTO: 0.12,   // 完全水生仍略有水下遮光
    TEMP_BIOME_COLD: 7,        // 噪声冷区在纬度温度上再降几度
    TEMP_COLD_START: 10,       // 低于此温度开始冷应激
    TEMP_COLD_RANGE: 26,       // 从 10°C 到 -16°C 视为满冷应激
    TEMP_HEAT_START: 26,       // 高于此温度开始热应激
    TEMP_HEAT_RANGE: 14,       // 从 26°C 到 40°C 视为满热应激
    TEMP_COLD_METAB: 0.65,     // 冷应激带来的额外代谢比例
    TEMP_COLD_FUR_METAB: 0.55, // 薄毛在冷环境额外燃烧的代谢比例（按未抵消冷应激计）
    TEMP_HEAT_METAB: 0.35,     // 热应激带来的额外代谢比例
    TEMP_HEAT_WATER: 0.85,     // 热应激带来的额外失水比例
    TEMP_COLD_HP: 0.006,       // 极端低温且保温不足时的每日生命损失比例

    /* 皮毛：保温和减伤，但在热区会显著增加失水；厚毛在寒区还会拖慢行动。 */
    FUR_COLD_REDUCE: 0.80,     // 皮毛满值时抵消 80% 冷应激
    FUR_HEAT_WATER: 1.20,      // 皮毛满值时热区失水再乘 2.2
    FUR_DAMAGE_REDUCE: 0.18,   // 皮毛满值时减少 18% 受击伤害
    COLD_SLOW_BASE: 0.08,      // 寒冷本身的基础减速
    COLD_SLOW_FUR: 0.30,       // 厚毛个体在寒区的额外减速

    /* 舒适环境寻址：地形负面、温度、拥挤都算进舒适感；吃饱后才明显回迁。 */
    COMFORT_SEEK_ONSET: 0.26,  // 舒适压力超过此值开始寻找附近更舒服的点
    COMFORT_PROBE: 600,        // 探测半径（px），只做局部迁移；大沼泽/大冰原需要跨出边缘
    COMFORT_DIST_COST: 0.00045, // 每像素距离折算的压力；避免为了很小的改善横穿整片湖
    WATER_ESCAPE_BOOST: 0.85,   // 陆地脚形在水里、舒适感很低且正在迁往岸边时的应急划水加成
    COMFORT_GAIN_MIN: 0.10,    // 新地点比原地舒适至少这么多才值得走
    COMFORT_SWAMP_BASE: 0.56,  // 沼泽即使满适应也有基础不适：高湿、蚊虫、泥泞
    COMFORT_SWAMP_UNFIT: 0.34, // 沼泽适应越低，额外不适越大
    COMFORT_WATER_BASE: 0.50,  // 水面即使会游泳也有基础不适：无法休息、体温流失
    COMFORT_WATER_UNFIT: 0.45, // 脚形水生适应越低，水里越难受
    COMFORT_WATER_RELIEF: 0.75, // 脚形越专化，水面基础不适越小；满脚形约 0.13+0.00=0.13，可长期停留
    COMFORT_SWAMP_RELIEF: 0.70, // 沼泽专化越强，泥泞不适越小；满适应约 0.17+0.00=0.17
    COMFORT_WATER_AFF: 0.30,   // “喜欢水”的习性本身能抵消一部分水面不适，让偏好先于脚形演化
    COMFORT_ROCK_BASE: 0.10,   // 岩地基础不适：地面硬、遮蔽少
    COMFORT_ROCK_UNFIT: 0.28,  // 岩地适应越低，额外不适越大
    COMFORT_SNOW_BASE: 0.12,   // 雪地基础不适：低温、陷脚
    COMFORT_SNOW_UNFIT: 0.30,  // 耐寒/皮毛越低，额外不适越大
    COMFORT_DANGER_WEIGHT: 0.22,
    COMFORT_RETURN_SAT: 0.62,  // 饱腹超过此值、且当前地点难受时，主动回迁
    COMFORT_LOW: 0.52,         // 舒适感低于此值才算“这里待着难受”
    COMFORT_RETURN_CHANCE: 0.55, // 满足回迁条件时的抽样概率，避免全群同时掉头 // 当前危险感对舒适感的扣分
    COMFORT_CRITICAL: 0.20,    // 舒适感低于此值：不再抽样，直接迁往最近的舒适点
    COMFORT_CRITICAL_UTIL: 7.0, // 极低舒适度硬迁移的承诺目标效用，确保执行器不因旧目标而反复
    COMFORT_CRITICAL_HOLD: 3,  // 硬迁移后至少保持的决策次数，避免一上岸就被求偶/游荡打断

    /* 植物低温：塔形/雪松冠最耐寒，三角冠次之，圆冠最差。 */
    PLANT_COLD_START: 8,
    PLANT_COLD_RANGE: 24,
    PLANT_COLD_PHOTO: 0.92,    // 满冷应激时非耐寒冠最多只剩约 8% 光合，不再靠 34% 硬撑
    PLANT_COLD_METAB: 0.75,    // 满冷应激时非耐寒植株代谢最多增加 75%
    PLANT_HEAT_EVAP: 0.80,     // 满热应激时最多增加 80% 蒸发
    PLANT_COLD_HARDY_TIER: 0.82,
    PLANT_COLD_HARDY_TRI: 0.32,
    PLANT_COLD_HARDY_ROUND: 0.05,
    PLANT_COLD_HARDY_SHRUB: 0.16,
    CROWN_SHAPE_TIER_SOLAR: 0.70,
    CROWN_SHAPE_TIER_EVAP: 0.42,

    /* 季候：20 天一个季节，80 天一年；天气按天推进，随机持续 2~3 天。 */
    CLIMATE_SEASON_DAYS: 20,
    CLIMATE_YEAR_DAYS: 80,
    CLIMATE_ROLL_MIN: 3,
    CLIMATE_ROLL_MAX: 6,
    CLIMATE_INTERVENE_CD: 2,
    CLIMATE_INTERVENE_DAYS: 2,

    /* 物种 */
    SPECIES_CAP: 160,
    /* 物种与繁殖 */
    /* 临时实验：物种判定只看基因向量余弦，不再用食性签名做硬门槛。
     * SPECIES_GENE_CUT 是“算同类”的统一余弦下限；食性不同的个体只要基因足够接近也会并群。 */
    SPECIES_GENE_ONLY: true,
    SPECIES_GENE_CUT: 0.95,
    /* 近缘种杂交：当某个物种只剩很少个体时，允许同食性、基因相近的邻种作为“救急配偶”。
     * 这不是无条件杂交：正常种群仍保持物种边界，只有小种群才会触发。 */
    HYBRID_GENE_MIN: 0.82,
    HYBRID_SPECIES_MAX: 3,
    SPECIES_CUT_MIN: 0.90,
    SPECIES_CUT_MAX: 0.99,
    MATE_COMPAT: 0.88,           // 单个体新种与近缘种交配的基因余弦下限
    MATE_DIET_TOL: 0.20,         // 有性交配允许的食性差：吃草/吃肉能力各自相差不超过 20%
    SPECIES_RADIUS_COEF: 2.0,
    /* 有性新种的创始群：单个突变个体成种后，自动补足到 6 个同龄成员，
     * 雌雄各半，避免“新种只有 1 只、找不到配偶”直接灭绝。 */
    FOUNDER_POP_TARGET: 6,
    FOUNDER_SPAWN_RADIUS: 26,

    /* 初始世界：默认按“每物种约 10 个”生成大量随机物种。
     * 世界面积比旧 mid 大约 56%，开局数量同步提高，但保留空地让迁徙/繁殖发生。 */
    /* 开局不能直接按 500 天终局的动物比例投放：实测 400 草食 + 80 肉食会在 50 天内
     * 因局部缺水/缺食自疏，草食跌到约 200，肉食随后饿死。改为加厚植物基底、
     * 动物从较小建群群起步，让繁殖把比例逐步推向终局。 */
    INIT: { plants: 1800, herb: 320, carn: 24, omni: 24 },
    INIT_SPECIES_EACH: 20,

    /* 曲线与历史 */
    HISTORY_CAP: 2000,           // 最多保留多少天历史
    EVENT_CAP: 500,              // 世界大事记最多保留多少条
    CHART_WINDOW_DAYS: 50,       // 侧栏小图固定显示最近 50 天；不足 50 天时右侧留白
    CHART_DETAIL_DAYS: 100,      // 历史大图默认固定显示 100 天；不足 100 天时右侧留白

    SPATIAL_CELL: 200
  };

  EV.P = {
    behaviorHz: 10,            // 行为层每秒步数（默认 10 Hz）
    decisionHz: 1.0,           // 每只动物每秒重新决策次数（默认 1 Hz）
    mutationScale: 1.0,
    amplitudeScale: 1.0,
    mutationSigma: 0.55,
    /* 小概率“断崖式”变异：大部分变异仍是正态小步；少数突变直接跨越大半个基因范围，
     * 因此高能力个体偶尔会一步掉到低能力，但概率很低。 */
    mutationJumpRate: 0.010,   // 每个已发生变异的基因座，再抽到断崖跳变的概率
    mutationJumpMin: 0.18,     // 断崖幅度至少占该基因范围的 18%
    mutationJumpMax: 0.85,     // 最多占 85%，避免所有跳变都顶到端点
    mutationJumpPow: 2.4,      // 幅度分位数的幂：越大，大跳变越稀有
    metabBase: 9.5,
    photoCoef: 0.88,
    solarGain: 72,
    evapBase: 24,
    shareCoef: 1.00,
    ringRadius: 164,
    satietyStop: 85,
    predatorVision: 1.20,
    abilityFree: 30,
    abilityExp: 2.3,
    juvenileAbility: 0.75,
    juvenileMetab: 0.50,
    indCap: 4000,
    maxSpeedIndex: 126,        // SPEEDS 下标：0=1×，126=127×
    climateScale: 1.0
  };

  EV.PMETA = [
    { k: 'behaviorHz', label: '行为频率', min: 2, max: 30, step: 1, hint: '行为层每秒执行多少步。默认 10 Hz；调高动作更顺滑但更吃 CPU，调低更省性能。' },
    { k: 'decisionHz', label: '决策频率', min: 0.1, max: 10, step: 0.1, hint: '每只动物每秒重新选择目标的次数。默认 1 Hz；调高反应更快但开销更大。' },
    { k: 'mutationScale', label: '变异率倍率', min: 0, max: 3, step: 0.05, hint: '整体缩放每个基因座的变异概率' },
    { k: 'amplitudeScale', label: '突变幅度倍率', min: 0, max: 3, step: 0.05, hint: '整体缩放每次变异的步长' },
    { k: 'mutationSigma', label: '突变幅度σ', min: 0.1, max: 2.0, step: 0.05, hint: '正态分布标准差；越大，小步更分散、极端大跳变越常见' },
    { k: 'metabBase', label: '基础代谢', min: 6, max: 24, step: 0.5, hint: '代谢基准；动物再乘 ANIMAL_METAB_MULT，植物按 0.5×高度' },
    { k: 'photoCoef', label: '光合系数', min: 0.4, max: 1.4, step: 0.01, hint: '只影响植物收入，不改水分配' },
    { k: 'solarGain', label: '太阳能增益', min: 20, max: 90, step: 1, hint: '整体移动"植物收支平衡点"，先调它' },
    { k: 'evapBase', label: '蒸发基数', min: 4, max: 30, step: 0.2, hint: '越高越旱，植物越依赖水边' },
    { k: 'shareCoef', label: '分水系数', min: 0.3, max: 1.2, step: 0.01, hint: '越大拥挤惩罚越强' },
    { k: 'ringRadius', label: '竞争圈半径', min: 60, max: 260, step: 2, hint: '植物的分水邻域，播种半径 = 2 倍' },
    { k: 'satietyStop', label: '饱食线', min: 60, max: 100, step: 1, hint: '达到后停止主动找新食物' },
    { k: 'predatorVision', label: '捕食者感知加成', min: 0.8, max: 2.0, step: 0.02, hint: '肉食 / 杂食动物的视野倍率' },
    { k: 'abilityFree', label: '能力免费额度', min: 0, max: 80, step: 1, hint: '低于该值的能力不额外收代谢费' },
    { k: 'abilityExp', label: '能力成本指数', min: 1, max: 4, step: 0.05, hint: '越大，堆能力的代价越陡' },
    { k: 'juvenileAbility', label: '幼体能力系数', min: 0.5, max: 1, step: 0.01, hint: '幼体期所有能力的折算' },
    { k: 'juvenileMetab', label: '幼体代谢系数', min: 0.2, max: 1, step: 0.01, hint: '幼体期每日代谢的折算' },
    { k: 'indCap', label: '个体上限', min: 200, max: 8000, step: 50, hint: '生物总数上限（不是物种数）；默认 4000，最高 8000' },
    { k: 'climateScale', label: '季候强度', min: 0, max: 2, step: 0.05, hint: '季节与天气的温度/光照/水分影响倍率；0 = 关闭季候影响，1 = 默认，2 = 极端' }
  ];
})();









































