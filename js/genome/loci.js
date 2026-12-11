/* 演化 · 基因座表（§4.1）
 * 只有这里列出的维度可以变异；范围、初始值、每次变异幅度都写死在表里。
 * role: 0 植物 / 1 食草 / 2 肉食 / 3 杂食
 *
 * 语义约定：
 *   动物：腿（legs）管移动、眼（eyes）管视觉、鼻（nose）管嗅觉、
 *         性器官（fecundity 基因，界面按动物显示）管繁殖倾向、
 *         消化器官（digestPlant/digestMeat）管能吃哪类食物、饱腹（satiety）管胃容量。
 *   植物：树干（height）管高度与结构、树根（rootAbsorb/rootStore）管吸水与储能、
 *         树冠（crownSolar/crownEvap/crownShape）管光合、蒸发与形状。
 */
(function () {
  'use strict';
  const EV = window.EV;

  const DEF = {
    plant: { fecundity: 50, birthCount: 2, longevity: 300, larvalDays: 1.0, mutationRate: 0.08 },
    herb: { fecundity: 50, birthCount: 1, longevity: 100, larvalDays: 0.35, mutationRate: 0.08 },
    carn: { fecundity: 50, birthCount: 1, longevity: 100, larvalDays: 0.35, mutationRate: 0.08 },
    omni: { fecundity: 50, birthCount: 1, longevity: 100, larvalDays: 0.35, mutationRate: 0.08 }
  };

  EV.Loci = {
    COMMON: [
      { k: 'fecundity', min: 0, max: 100, step: 1.0 },
      { k: 'birthCount', min: 1, max: 4, step: 0.25, int: true },
      { k: 'longevity', min: 8, max: 600, step: 8 },
      { k: 'larvalDays', min: 0.1, max: 3.0, step: 0.05 }, // 仅植物使用；动物成长期由能量差/代谢计算
      { k: 'reproMode', switchProb: 0.03 },              // 0 有性 / 1 无性
      { k: 'mutationRate', min: 0.02, max: 0.30, step: 0.01 }
    ],

    ANIMAL: [
      { k: 'size', min: 0.4, max: 6.0, step: 0.10 },
      { k: 'legs', min: 20, max: 130, step: 4 },          // 腿部：移动能力
      { k: 'eyes', min: 0, max: 100, step: 1.6 },          // 眼睛：视觉
      { k: 'nose', min: 0, max: 100, step: 2.0 },          // 鼻子：嗅觉
      { k: 'attack', min: 0, max: 100, step: 1.2 },        // 颌/牙：攻击
      { k: 'satiety', min: 60, max: 180, step: 4 },        // 胃容量：最大饱腹值
      { k: 'digestPlant', min: 0, max: 1, step: 0.04 },   // 消化器官：植物
      { k: 'digestMeat', min: 0, max: 1, step: 0.04 },    // 消化器官：肉类
      { k: 'birthEnergy', min: 0.10, max: 0.90, step: 0.03 },
      { k: 'cannibalism', min: 0, max: 1, step: 0.04 },
      { k: 'herding', min: 0, max: 1, step: 0.02 },   // 群居基因：0=独处，1=强烈趋向同类
      { k: 'communication', min: 0, max: 1, step: 0.02 }, // 声音传播半径基因：0=不发声，1=最远
      { k: 'fur', min: 0, max: 1, step: 0.04 },      // 皮毛：0=几乎无毛，1=厚毛；保暖、减伤、热区多失水
      { k: 'swampAdapt', min: 0, max: 1, step: 0.04 }, // 沼泽适应：抵消沼泽减速与高湿失水
      { k: 'footAquatic', min: 0, max: 1, step: 0.04 }, // 脚形：0=陆行足，1=蹼/鳍；水陆速度连续权衡
      { k: 'waterAffinity', min: 0, max: 1, step: 0.04 }, // 水地形偏好：只改变选向概率，不硬性禁止
      { k: 'rockAdapt', min: 0, max: 1, step: 0.04 }, // 岩地适应：抵消山石减速，也偏好岩石路线
      { k: 'snowAffinity', min: 0, max: 1, step: 0.04 } // 冰雪偏好：配合皮毛提高雪地路线概率
    ],

    PLANT: [
      { k: 'height', min: 0.2, max: 3.0, step: 0.08 },     // 树干：高度
      { k: 'rootAbsorb', min: 0, max: 100, step: 2.0 },   // 树根：吸水能力
      { k: 'rootStore', min: 0, max: 100, step: 2.0 },    // 树根：储能比例
      { k: 'crownRecover', min: 0, max: 100, step: 2.0 }, // 树冠恢复：基因越强，被啃后恢复越快
      { k: 'crownSolar', min: 0, max: 100, step: 2.0 },   // 树冠：太阳能利用率
      { k: 'crownEvap', min: 0, max: 100, step: 2.0 },    // 树冠：水分蒸发率
      { k: 'seedEnergy', min: 0, max: 100, step: 2.0 },   // 种子储能：越高种子带走的树根能量越多
      { k: 'seedMass', min: 0, max: 100, step: 2.0 },     // 种子体型：越大种子结构量越大
      { k: 'seedWater', min: 0, max: 100, step: 2.0 },    // 种子吸水需求：发芽需要多少水
      { k: 'seedMetab', min: 0, max: 100, step: 2.0 },    // 种子代谢：等待发芽时每天烧多少能量
      { k: 'seedDispersal', min: 0, max: 100, step: 2.0 },// 种子飞散距离
      { k: 'seedGermTime', min: 0, max: 100, step: 2.0 }, // 种子发芽所需最短时间
      { k: 'thorn', min: 0, max: 100, step: 2.0 },        // 树干刺：有效表达受高度抑制
      { k: 'swampTol', min: 0, max: 1, step: 0.04 },      // 耐涝：抵消沼泽根系缺氧，获得湿地光合加成
      { k: 'aquatic', min: 0, max: 1, step: 0.04 },       // 水生适应：水中不溺死、吸水更强；陆地根系变差
      { k: 'crownShape', min: 0, max: 3, step: 1, int: true } // 0 圆冠 / 1 三角冠 / 2 塔形雪松冠 / 3 林下灌冠
    ],

    TEMPER: [
      { k: 'boldness' }, { k: 'aggression' }, { k: 'flight' },
      { k: 'ambush' }, { k: 'sociability' }, { k: 'explore' }
    ],

    /* 两套独立的性别加成：雄一套、雌一套，都遗传、都变异，个体只读自己那套 */
    SEX_ANIMAL: [
      { k: 'sizeB', min: -0.30, max: 0.60, step: 0.03 },
      { k: 'speedB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'attackB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'visionB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'fecB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'hpB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'metabB', min: -0.30, max: 0.45, step: 0.03 }
    ],

    SEX_PLANT: [
      { k: 'heightB', min: -0.30, max: 0.60, step: 0.03 },
      { k: 'solarB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'absorbB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'fecB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'capB', min: -0.25, max: 0.40, step: 0.03 },
      { k: 'metabB', min: -0.30, max: 0.45, step: 0.03 }
    ],

    /* 口味五分量：体型 / 腿部 / 攻击 / 眼睛 / 鼻子（对猎物画像的偏好）
     * 肉食的默认口味不是“像自己”，而是“像食草猎物”：偏大体型、慢腿、低攻击。 */
    FLAVOR_DEF: {
      plant: [0.85, 0.03, 0.02, 0.03, 0.03],
      herb:  [0.85, 0.05, 0.02, 0.04, 0.04],
      carn:  [0.80, 0.10, 0.04, 0.05, 0.05],
      omni:  [0.55, 0.30, 0.18, 0.35, 0.25]
    },
    FLAVOR_NAME: ['体型', '腿部', '攻击', '眼睛', '鼻子'],

    /* 消化能力：植物类 / 肉类（0~1）。决定食性签名、能量转化率与代谢代价 */
    DIGEST_DEF: {
      plant: [0, 0],
      herb:  [0.85, 0.05],
      carn:  [0.05, 0.85],
      omni:  [0.68, 0.68]
    },

    SIZE_DEF: { herb: 0.85, carn: 1.15, omni: 1.00, plant: 0 },
    LEG_DEF: { herb: 51, carn: 57, omni: 55, plant: 0 },
    EYE_DEF: { herb: 24, carn: 20, omni: 32, plant: 0 },
    NOSE_DEF: { herb: 30, carn: 30, omni: 18, plant: 0 },
    SATIETY_DEF: { herb: 110, carn: 120, omni: 105, plant: 0 },
    ATTACK_DEF: { herb: 33, carn: 30, omni: 24, plant: 0 },
    CANNIBAL_DEF: { herb: 0.30, carn: 0.55, omni: 0.40, plant: 0 },
    HERDING_DEF: { herb: 0.55, carn: 0.30, omni: 0.45, plant: 0 },
    COMM_DEF: { herb: 0.45, carn: 0.35, omni: 0.50, plant: 0 },
    FUR_DEF: { herb: 0.55, carn: 0.42, omni: 0.50, plant: 0 },
    HEIGHT_DEF: { plant: 1.00 },
    ROOT_ABSORB_DEF: { plant: 45 },
    ROOT_STORE_DEF: { plant: 35 },
    ROOT_RECOVER_DEF: { plant: 50 },
    CROWN_SOLAR_DEF: { plant: 45 },
    CROWN_EVAP_DEF: { plant: 35 },
    SEED_ENERGY_DEF: { plant: 30 },
    SEED_MASS_DEF: { plant: 35 },
    SEED_WATER_DEF: { plant: 30 },
    SEED_METAB_DEF: { plant: 25 },
    SEED_DISPERSAL_DEF: { plant: 45 },
    SEED_GERM_DEF: { plant: 40 },

    TEMPER_DEF: {
      herb:  { boldness: 35, aggression: 20, flight: 70, ambush: 30, sociability: 45, explore: 50 },
      carn:  { boldness: 70, aggression: 65, flight: 35, ambush: 45, sociability: 25, explore: 55 },
      omni:  { boldness: 50, aggression: 45, flight: 55, ambush: 30, sociability: 40, explore: 60 },
      plant: { boldness: 0, aggression: 0, flight: 0, ambush: 0, sociability: 45, explore: 50 }
    },

    DEF: DEF,
    ROLE_NAME: ['植物', '食草', '肉食', '杂食'],
    ROLE_KEY: ['plant', 'herb', 'carn', 'omni'],
    KIND_NAME: ['植物', '动物'],

    GENE_LABEL: {
      animal: {
        size: '体型', legs: '腿部', eyes: '眼睛', nose: '鼻子', attack: '颌牙',
        satiety: '胃容量', digestPlant: '消化器官·植物', digestMeat: '消化器官·肉类',
        fecundity: '性器官', birthEnergy: '出生能量', cannibalism: '同类相食',
        herding: '群居', communication: '发声', fur: '皮毛', swampAdapt: '沼泽适应', longevity: '寿命',
        footAquatic: '脚形·水生', waterAffinity: '水域偏好', rockAdapt: '岩地适应', snowAffinity: '冰雪偏好',
        larvalDays: '成长期', reproMode: '繁殖模式', mutationRate: '变异率',
        birthCount: '每胎', flavor0: '口味·体型', flavor1: '口味·腿部',
        flavor2: '口味·攻击', flavor3: '口味·眼睛', flavor4: '口味·鼻子'
      },
      plant: {
        height: '树干高度', rootAbsorb: '树根吸水', rootStore: '树根储能',
        crownRecover: '树冠恢复',
        crownSolar: '树冠太阳能', crownEvap: '树冠蒸发', crownShape: '树冠形状',
        seedEnergy: '种子储能', seedMass: '种子体型', seedWater: '种子吸水需求',
        seedMetab: '种子代谢', seedDispersal: '种子飞散', seedGermTime: '种子发芽时间',
        thorn: '树干刺',
        swampTol: '耐涝',
        aquatic: '水生适应',
        fecundity: '结实率', birthCount: '每胎种子', longevity: '寿命',
        larvalDays: '幼体期', reproMode: '繁殖模式', mutationRate: '变异率',
        flavor0: '口味·体型', flavor1: '口味·腿部', flavor2: '口味·攻击',
        flavor3: '口味·眼睛', flavor4: '口味·鼻子'
      }
    },

    /* 悬浮说明：查看面板里鼠标停在基因名上时显示。 */
    GENE_DESC: {
      animal: {
        size: '有效体型。决定生命上限、躯体量、能吃到多高的树冠，也会折减移动速度；越大越耐打、越耗代谢。',
        legs: '腿部基因。决定基础移动速度；最终速度还会被体型和伤势折减。',
        eyes: '眼睛基因。决定基础视觉半径，用于发现食物、配偶和威胁。',
        nose: '鼻子基因。决定嗅觉半径；找食物和配偶时取视觉、嗅觉中更大的范围。',
        attack: '颌牙基因。决定每口咬下的量、对动物的伤害与反击战力；越高单口吃得越多。',
        satiety: '胃容量基因。决定最大饱腹值；越高一次能储存更多食物，不提高消化效率。',
        digestPlant: '消化器官·植物。决定能否吃植物、植物能量转化率和食性分类；过高会增加代谢成本。',
        digestMeat: '消化器官·肉类。决定能否吃肉与尸体、肉类转化率和食性分类；与植物消化同时很高会叠加代谢惩罚。',
        fecundity: '性器官强度。越强繁殖周期越短；最终周期最多缩到基准的 10%。',
        birthEnergy: '出生能量。幼体出生时携带的躯体量比例；越高亲代投入越大。',
        cannibalism: '同类相食倾向。越饥饿、食物越少，越可能取食同物种尸体。',
        herding: '群居基因。越高越倾向靠近、跟随同类。',
        communication: '发声基因。决定叫声与警报的传播半径；为 0 时不发声。',
        fur: '皮毛基因。越厚越保暖、受击伤害越低；但在高温地区失水明显更快。',
        swampAdapt: '沼泽适应基因。越高，在沼泽中减速越少、失水越慢；满值可完全抵消沼泽减速。',
        footAquatic: '脚形基因。0=陆行足，1=蹼/鳍；中间值连续过渡。越高游泳越快，但陆地越慢，并增加代谢。',
        waterAffinity: '水域偏好基因。只改变前方地形的概率选向：越高越愿意走水边或下水；进水的实际代价仍由脚形决定。',
        rockAdapt: '岩地适应基因。越高，在山石上减速越少，也越倾向沿岩石路线移动；攀爬结构增加少量代谢。',
        snowAffinity: '冰雪偏好基因。越高越愿意走雪地；能否扛住寒冷仍取决于皮毛与耐寒能力。',
        longevity: '寿命。达到该年龄后自然死亡。',
        larvalDays: '成长期。动物幼体阶段持续时间；幼体能力和体型受限。',
        reproMode: '繁殖模式。有性需要配偶；无性可以克隆。',
        mutationRate: '变异率。后代每个基因座发生变异的概率；变异幅度由正态分布抽取，小步占多数、极端跳变概率低但存在；另有极低概率直接跨越大半个基因范围的断崖跳变。',
        birthCount: '每胎数量。一次繁殖产生几个后代；越多单胎投入越高。',
        flavor0: '口味·体型。对食物画像中“体型”维度的偏好；越接近越优先。',
        flavor1: '口味·腿部。对食物画像中“腿部/速度”维度的偏好；越接近越优先。',
        flavor2: '口味·攻击。对食物画像中“攻击”维度的偏好；越接近越优先。',
        flavor3: '口味·眼睛。对食物画像中“眼睛/视觉”维度的偏好；越接近越优先。',
        flavor4: '口味·鼻子。对食物画像中“鼻子/嗅觉”维度的偏好；越接近越优先。'
      },
      plant: {
        height: '树干高度。决定结构量、总营养/树冠容量、阳光加成和动物取食高度门槛；越高蒸发越强。',
        rootAbsorb: '树根吸水能力。决定取水速率与竞争圈内的抢水权重；越高越耐旱。',
        rootStore: '树根储能比例。决定总营养中分给树根储备的上限；储备越多，树冠容量越小，但被啃后恢复能力越强。',
        crownRecover: '树冠恢复。基准值为 50 时约 1 天启动恢复；基因越强等待越短、回补越快，越弱则恢复越慢。',
        crownSolar: '树冠太阳能利用率。决定每点树冠营养能固定多少太阳能；最终还受形状、日照和遮阴影响。',
        crownEvap: '树冠蒸发率。越高树冠失水越快；圆形冠通常光合高但蒸发也高。',
        crownShape: '树冠形状。圆形：光合效率高、蒸发大；三角形：光合较低、蒸发小；塔形/雪松冠：光合最低、蒸发最小，最耐寒；林下灌冠：矮树干、低蒸发，并能在高树遮阴与弱光下维持较高光合。',
        seedEnergy: '种子储能。越高种子携带的树根能量越多，母株每粒种子支付越多；种子在发芽前靠它维持代谢。',
        seedMass: '种子体型。决定种子结构量、落地后幼苗的初始躯体量，也增加母株建造种子的能量成本。',
        seedWater: '种子吸水需求。越高种子要吸收更多水才能发芽，在旱地等待更久。',
        seedMetab: '种子代谢。种子落地等待发芽时每天消耗的能量；越高越不耐久置。',
        seedDispersal: '种子飞散。决定成熟种子一次飞出的距离；越远越容易离开母株竞争圈。',
        seedGermTime: '种子发芽时间。种子即使吸够水，也至少要等这么久才发芽。',
        thorn: '树干刺。决定刺的原始强度；有效表达会随树干高度被抑制，矮灌木能表达得更充分。小刺低于伤害阈值，不伤动物；锋利刺会让动物掉 HP、降低取食权重，并短期回避该植株。',
        swampTol: '耐涝基因。越低越难适应沼泽根系缺氧，光合配额会被压低；满值不仅抵消惩罚，还能获得少量湿地光合加成。',
        aquatic: '水生适应基因。越高越能长期没入水中而不溺死，水中吸水更强、蒸发更低；代价是陆地根系效率下降和更高代谢。中间值只能活在浅水。',
        fecundity: '结实率。越强繁殖周期越短；最终周期最多缩到基准的 10%。',
        birthCount: '每胎种子。一次繁殖产生几粒种子；寿命越短还有额外加成。',
        longevity: '寿命。达到该年龄后自然死亡；基准 300 天。',
        larvalDays: '幼体期。幼苗阶段的持续时间；期间代谢折减。',
        reproMode: '繁殖模式。有性需要父本；无性可以克隆。',
        mutationRate: '变异率。种子每个基因座发生变异的概率；变异幅度由正态分布抽取，小步占多数、极端跳变概率低但存在。',
        flavor0: '口味·体型。植物可食画像主要按树干高度形成，因此这一项决定动物偏好大树还是小树。',
        flavor1: '口味·腿部。植物画像没有腿部维度，这一项对植物取食影响很小。',
        flavor2: '口味·攻击。植物画像没有攻击维度，这一项对植物取食影响很小。',
        flavor3: '口味·眼睛。植物画像没有眼睛维度，这一项对植物取食影响很小。',
        flavor4: '口味·鼻子。植物画像没有鼻子维度，这一项对植物取食影响很小。'
      },
      common: {
        fecundity: '繁殖力。越强繁殖周期越短；最终周期最多缩到基准的 10%。',
        birthCount: '每胎数量。一次繁殖产生几个后代。',
        longevity: '寿命。达到该年龄后自然死亡。',
        larvalDays: '幼体期/成长期。幼体阶段持续多久。',
        reproMode: '繁殖模式。有性需要配偶；无性可以克隆。',
        mutationRate: '变异率。后代每个基因座发生变异的概率；变异幅度由正态分布抽取，小步占多数、极端跳变概率低但存在；另有极低概率直接跨越大半个基因范围的断崖跳变。'
      },
      flavor: [
        '口味·体型：食物画像的体型分量。',
        '口味·腿部：食物画像的腿部/速度分量。',
        '口味·攻击：食物画像的攻击分量。',
        '口味·眼睛：食物画像的眼睛/视觉分量。',
        '口味·鼻子：食物画像的鼻子/嗅觉分量。'
      ],
      bonus: {
        sizeB: '性别加成·体型：只在该性别表达时放大或缩小有效体型。',
        speedB: '性别加成·腿部：只在该性别表达时改变移动速度。',
        attackB: '性别加成·攻击：只在该性别表达时改变颌牙攻击。',
        visionB: '性别加成·眼睛：只在该性别表达时改变视觉范围。',
        fecB: '性别加成·性器官：只在该性别表达时改变繁殖力。',
        hpB: '性别加成·生命：只在该性别表达时改变生命上限。',
        metabB: '性别加成·代谢：只在该性别表达时改变每日代谢。',
        heightB: '性别加成·树干：只在该性别表达时改变树干高度。',
        solarB: '性别加成·树冠太阳能：只在该性别表达时改变太阳能利用率。',
        absorbB: '性别加成·树根吸水：只在该性别表达时改变吸水能力。',
        capB: '性别加成·树冠容量：只在该性别表达时改变树冠容量。'
      },
      temper: {
        boldness: '胆量：越高越敢接近危险和捕食者。',
        aggression: '攻击性：越高越容易主动攻击、反击。',
        flight: '逃跑倾向：越高越容易在受伤或受威胁时逃跑。',
        ambush: '伏击倾向：越高越倾向埋伏而不是长距离追击。',
        sociability: '群居性：越高越愿意和同类待在一起。',
        explore: '探索性：越高越愿意往陌生区域移动。'
      }
    },

    BONUS_INIT: { min: -0.05, max: 0.12, metabMin: -0.08, metabMax: 0.05 }
  };
})();
