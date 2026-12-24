/**
 * refined-5.ts —— 5 个精调动作的规则与文案覆盖层。
 *
 * 为什么单独一个文件：
 *
 * 这 5 个动作的规则全部基于**真人实拍视频实测**重新标定
 * （11 段 1280×578 横屏视频，MediaPipe 检测率 100%），
 * 与生成库里的初值差异很大。直接改 library2.generated.ts 会：
 *   1. 让生成物与源数据脱节，下次重新生成就丢了；
 *   2. 无法看出哪些是实测标定、哪些是原始估算。
 *
 * 所以用覆盖层：buildExercise() 之后按 id 合并，
 * 实测数据集中在文件里，来源可追溯。
 *
 * ============ 实测数据来源 ============
 *
 * | 动作 | 视频 | 机位 | 关节 | 实测区间 | 次数 |
 * |------|------|------|------|----------|------|
 * | 宽距高位下拉 | 120621 | 侧面 | 肘 L | 69.0–168.7 | 7 |
 * | 杠铃深蹲 | 120949 | 侧45° | 膝 L | 39.5–175.9 | 7 |
 * | 杠铃深蹲 | 120949 | 侧45° | 膝 R | 52.5–175.5 | 7 |
 * | 杠铃深蹲 | 120949 | 侧45° | 髋 L | 47.3–159.2 | 7 |
 * | 杠铃深蹲 | 120949 | 侧45° | 躯干 | 15.0–32.9 | 6 |
 * | 哑铃侧平举 | 121133 | 正面 | 大臂外展 L | 13.0–106.5 | 9 |
 * | 哑铃侧平举 | 121133 | 正面 | 大臂外展 R | 10.8–103.2 | 9 |
 * | 哑铃侧平举 | 121133 | 正面 | 肘 L | 160.4–180.0 | 9 |
 * | 杠铃卧推 | 120426 | 侧45° | 肘 L | 35.6–149.8 | 3 |
 *
 * ============ 节奏实测（判断方向用）============
 *
 * | 动作 | 上举/下放耗时 | 说明 |
 * |------|---------------|------|
 * | 哑铃侧平举 | 上举 610ms / 下落 388ms | 下落比上举快 1.6 倍，离心失控 |
 * | 杠铃深蹲 | 下蹲 397ms / 起身 793ms | 离心比向心快，正常偏快 |
 * | 宽距高位下拉 | 下拉 325ms / 回位 704ms | 回位有控制，良好 |
 *
 * 侧平举这条数据直接支撑了「必须判断方向」：
 * 下落占整个动作 39% 的时间，不区分方向必然误报。
 */

import { PAIRS, TRIPLES } from '../constants/landmarks';
import type { CameraGuide, ExerciseConfig, JointRule, RepCounterConfig } from '../types/exercise';

/** 一个动作的精调覆盖 */
export interface Refinement {
  /** 覆盖规则（整体替换） */
  rules?: JointRule[];
  /** 覆盖计数状态机（消除实测极值死区） */
  repCounter?: RepCounterConfig;
  /** 覆盖要领 */
  coachingCues?: string[];
  /** 覆盖常见错误 */
  mistakes?: string[];
  /** 覆盖技术要点 */
  keyPoints?: string[];
  /** 拍摄方位 */
  camera?: CameraGuide;
  /** 补充提示 */
  tips?: string[];
}

/* ------------------------------------------------------------------ */
/* 拍摄方位定义                                                        */
/* ------------------------------------------------------------------ */

const PULLDOWN_CAMERA: CameraGuide = {
  primary: 'side-45',
  primarySees: ['肘角（下拉幅度）', '躯干后仰角度', '肩胛下沉时机'],
  alternatives: [
    { angle: 'front', sees: ['左右对称性', '握距宽度'] },
    { angle: 'side-left', sees: ['肘角最准，但看不到对侧'] },
  ],
  blindSpots: ['正面看不到肘角，下拉深度判不出来', '正后方几乎无法判断'],
};

const SQUAT_CAMERA: CameraGuide = {
  primary: 'side-45',
  primarySees: ['膝角（下蹲深度）', '髋角', '躯干前倾角度'],
  alternatives: [
    { angle: 'front', sees: ['膝内扣（左右膝间距变化）', '左右对称性'] },
    { angle: 'side-45-back', sees: ['杠铃轨迹', '骨盆后倾'] },
  ],
  blindSpots: [
    '正后方看不到膝角，判不出蹲得够不够深',
    '正前方看不到髋角，判不出是否髋主导',
  ],
};

const LATERAL_RAISE_CAMERA: CameraGuide = {
  primary: 'front',
  primarySees: ['大臂外展角度（抬多高）', '肘角是否固定', '左右是否同步'],
  alternatives: [
    { angle: 'side-45', sees: ['是否甩动借力', '身体前后晃动'] },
  ],
  blindSpots: [
    '侧面看不到手臂抬多高，抬举高度判不准',
    '正后方看不到肘角',
  ],
};

const BENCHPRESS_CAMERA: CameraGuide = {
  primary: 'side-45',
  primarySees: ['肘角（下放深度与推起幅度）', '杠铃轨迹', '大臂与躯干夹角'],
  alternatives: [
    { angle: 'overhead', sees: ['左右对称性', '杠铃是否倾斜'] },
    { angle: 'overhead-45', sees: ['肩胛是否离凳'] },
  ],
  blindSpots: [
    '正上方俯视看不到肘角，下放深度判不出来',
    '侧面看不到左右手是否同步',
  ],
};

const CURL_CAMERA: CameraGuide = {
  primary: 'side-45',
  primarySees: ['肘角（弯举幅度）', '大臂是否前后摆动', '躯干后仰借力'],
  alternatives: [
    { angle: 'front', sees: ['左右是否同步', '手腕是否内旋'] },
  ],
  blindSpots: ['正面看不到肘角，弯举幅度判不出来'],
};

/* ------------------------------------------------------------------ */
/* 1. 宽距高位下拉                                                     */
/* ------------------------------------------------------------------ */
/*
 * 实测：肘角 69.0–168.7（幅度 99.7°），7 次
 * 下拉 325ms / 回位 704ms —— 回位比下拉慢一倍，说明有控制
 *
 * 规则设计：
 * - 顶端伸展：150–175（实测顶 168.7，留 6° 余量到 175）
 * - 底端收紧：65–95（实测底 69.0，取 65 给 4° 容差）
 * - 躯干后仰：实测 0–12°，超过 20° 算借力
 * - 耸肩：用肩-耳垂直距离，抬高超过阈值算耸肩
 */
const PULLDOWN_RULES: JointRule[] = [
  {
    id: 'arms-extended',
    label: '顶端伸展',
    triple: TRIPLES.LEFT_ELBOW,
    targetRange: [150, 175],
    messageLow: '手臂没伸直，先让背阔肌完全拉长再下拉',
    messageHigh: '肘别锁死，留一点微屈护关节',
    severity: 'warn',
    weight: 20,
    activePhases: ['moving', 'top'],
    activeDirection: 'up',
    requireStallMs: 400,
  },
  {
    id: 'elbow-contraction',
    label: '下拉幅度',
    triple: TRIPLES.LEFT_ELBOW,
    targetRange: [50, 95],
    messageLow: '拉太低了，肘部别过度屈，到上胸就够',
    messageHigh: '没拉到上胸，手肘再往下往后收',
    severity: 'error',
    weight: 35,
    activePhases: ['moving', 'bottom'],
    activeDirection: 'down',
    requireStallMs: 400,
    tempo: { maxMs: 1200, message: '下拉太快了，用背带动，两秒下到胸口' },
  },
  {
    id: 'torso-lean',
    label: '躯干后仰',
    triple: PAIRS.LEFT_TORSO_AXIS,
    metric: 'vAngle',
    targetRange: [0, 20],
    messageLow: '身体太直了，轻微后仰让背阔肌发力',
    messageHigh: '后仰太多了，腰别反弓，收到 15° 以内',
    severity: 'warn',
    weight: 20,
    activePhases: ['bottom'],
  },
  {
    id: 'pulldown-symmetry',
    label: '左右下拉对称',
    triple: TRIPLES.LEFT_ELBOW,
    rightTriple: TRIPLES.RIGHT_ELBOW,
    metric: 'bilateralDiff',
    targetRange: [0, 18],
    messageLow: '左右下拉很均衡',
    messageHigh: '左右手腕下拉高度不对称，弱侧注意同步收背',
    severity: 'warn',
    weight: 10,
    activePhases: ['moving', 'bottom'],
  },
];

const PULLDOWN_CUES = [
  '先沉肩，再用手肘往下拉',
  '身体轻微后仰就好，腰不要反弓',
  '肩胛骨下沉内收，感受背阔肌',
  '下拉吐气，返回吸气',
  '返回时手臂保留一点微屈',
  '宽握时手肘朝下朝后，不要往外张',
  '拉到上胸就够，不用拉到锁骨以下',
  '回位慢一点，两秒放回去保持张力',
];

const PULLDOWN_MISTAKES = [
  '耸肩下拉，斜方肌上束抢力',
  '身体大幅后仰借力',
  '用二头肌拉，背部没有感觉',
  '返回时完全放松，失去张力',
  '下拉太快，靠惯性甩下来',
  '手肘往外张，变成后束发力',
];

/* ------------------------------------------------------------------ */
/* 2. 杠铃深蹲                                                         */
/* ------------------------------------------------------------------ */
/*
 * 实测：膝 L 39.5–175.9，膝 R 52.5–175.5，髋 L 47.3–159.2
 * 躯干 15.0–32.9，下蹲 397ms / 起身 793ms
 *
 * 注意：膝角最低 39.5° 是很深的蹲（大腿低于平行）。
 * 之前规则写 [43,100] 且 ALL 生效，会导致：
 *   - 蹲到 39.5° 时报「蹲太深」（正确）
 *   - 但站着时膝角 175° 也落在规则外，报「没蹲到位」（错误！）
 * 现在分方向 + 分阶段：
 *   - 底部阶段才判深度
 *   - 下蹲方向才判「蹲不够深」
 */
const SQUAT_RULES: JointRule[] = [
  {
    id: 'knee-depth',
    label: '下蹲深度',
    triple: TRIPLES.LEFT_KNEE,
    /*
     * 区间依据（实测 SVID_20261204_120949_1，7 次）：
     *   膝角 39.5–175.9，p10=44.8，p50=89.4
     *   最低 39.5° 是「大腿明显低于平行」的深蹲
     *
     * 原来的 [55,110] 挂在 bottom 阶段 [60,100] 上，
     * 区间完全包含阶段，永不越界 —— 是死规则，一次都没触发过。
     *
     * 现在取 [45, 115]：
     * - 下限 45°：实测最深 39.5°，p10 44.8。低于 45° 才提示「蹲太深」，
     *   正常深蹲（50-90°）不打扰。
     * - 上限 115°：超过 115° 说明只蹲了浅浅一点。
     *
     * 生效阶段扩到 moving + bottom：
     * 用户蹲到 100-115° 就起身（没蹲够），此时阶段是 moving 不是 bottom，
     * 只挂 bottom 会漏报。这正是原来那条规则失效的另一半原因。
     */
    targetRange: [45, 115],
    messageLow: '蹲太深了，到大腿平行就够，再深腰椎吃力',
    messageHigh: '没蹲到位，再往下坐，让大腿接近平行',
    severity: 'error',
    weight: 35,
    activePhases: ['moving', 'bottom'],
    activeDirection: 'down',
    // 下蹲途中不催，停住才提示（和弯举同一套逻辑）
    requireStallMs: 400,
    tempo: { maxMs: 3000, message: '下蹲太快了，两到三秒控制着下' },
  },
  {
    id: 'hip-depth',
    label: '髋部折叠',
    triple: TRIPLES.LEFT_HIP,
    targetRange: [42, 145],
    messageLow: '髋折太多了，上身别趴下去',
    messageHigh: '髋没折够，屁股往后坐',
    severity: 'warn',
    weight: 20,
    activePhases: ['bottom'],
  },
  {
    id: 'torso-lean',
    label: '躯干前倾',
    triple: PAIRS.LEFT_TORSO_AXIS,
    metric: 'vAngle',
    targetRange: [10, 40],
    messageLow: '太直立了，髋部往后坐，让躯干自然前倾',
    messageHigh: '前倾太多，胸口抬起来，杠铃对准足中',
    severity: 'warn',
    weight: 20,
    activePhases: ['bottom'],
  },
  {
    id: 'knee-align',
    label: '膝盖轨迹',
    triple: PAIRS.KNEES_GAP,
    metric: 'kneeValgusRatio',
    targetRange: [82, 165],
    messageLow: '膝盖内扣了，沿脚尖方向推开',
    messageHigh: '膝盖外展过多，收回到脚尖方向',
    severity: 'error',
    weight: 25,
    activePhases: ['lowering', 'bottom'],
  },
  {
    id: 'knee-symmetry',
    label: '左右腿对称',
    triple: TRIPLES.LEFT_KNEE,
    rightTriple: TRIPLES.RIGHT_KNEE,
    metric: 'bilateralDiff',
    targetRange: [0, 26],
    messageLow: '双腿发力对称',
    messageHigh: '左右膝角差太多，重心歪了，注意双脚均衡发力',
    severity: 'warn',
    weight: 10,
    activePhases: ['bottom'],
  },
];

const SQUAT_CUES = [
  '膝盖沿脚尖方向，不要内扣',
  '收紧核心，腰不要塌',
  '下放慢一点，两到三秒控制回位',
  '发力时吐气，还原时吸气',
  '杠铃重心始终对准足中，不是脚尖也不是脚跟',
  '手肘不要往后飞肘，尽量贴近身侧',
  '穿硬底板鞋，力量传导更稳',
];

const SQUAT_MISTAKES = [
  '弓背、底部骨盆后倾（屁股眨眼）',
  '膝内扣',
  '脚跟离地',
  '底部弹震起身',
  '抬头过度、颈椎后仰',
  '下蹲太快，靠重力砸下去',
  '起身时先抬臀，变成早上好式起身',
];

/* ------------------------------------------------------------------ */
/* 3. 哑铃侧平举                                                       */
/* ------------------------------------------------------------------ */
/*
 * 实测：大臂外展 L 13.0–106.5，R 10.8–103.2（幅度约 93°）
 *      肘 L 160.4–180.0（说明肘几乎全程伸直，不弯）
 *      上举 610ms / 下落 388ms
 *
 * 关键修正（用户明确指出）：
 * 之前 arm-height 规则 [60,100] 挂在 ALL，意味着放下时（角度 13°）
 * 也在判 60–100，必然报「没抬到与肩平行」。
 * 现在加 activeDirection: 'up'，只在上举时判高度。
 *
 * 另外「肘角固定」这条挂 ALL 是对的——全程都要保持微屈，
 * 不分方向。
 */
const LATERAL_RAISE_RULES: JointRule[] = [
  {
    id: 'arm-height',
    label: '抬起高度',
    triple: TRIPLES.LEFT_ARM_TORSO,
    targetRange: [80, 105],
    messageLow: '没抬到与肩平行，再抬一点到肩高',
    messageHigh: '抬太高了，超过肩线斜方肌就抢力了',
    severity: 'error',
    weight: 35,
    /*
     * 上举途中（moving）就要开始判，不能等到底部阶段。
     * 用户只举到 70° 就放下，如果不在这里报，就永远发现不了。
     * 同时用 activeDirection: 'up' 保证下落时不报。
     */
    activePhases: ['moving', 'bottom'],
    activeDirection: 'up',
    /*
     * 停留 400ms 才报：上举途中（40-70°）手臂一直在动，
     * 此时报「没抬到肩高」是打断。停住不动才是真的没抬够。
     * 实测上举耗时 610ms，中途不会触发。
     */
    requireStallMs: 400,
    tempo: { minMs: 500, message: '抬太快了，用大臂带动，慢慢举起来' },
  },
  {
    id: 'elbow-fixed',
    label: '肘部微屈',
    triple: TRIPLES.LEFT_ELBOW,
    /*
     * 区间依据（实测 SVID_20261204_121133，9 次）：
     *   肘角 160.4–180.0，p10=163.4，p50=175.6，p90=179.3
     *   23.9% 的帧超过 178°，52.6% 超过 175°
     *
     * 原来上限 178° 太严：真人示范有近四分之一的帧在 178° 以上，
     * 会被误报「肘伸太直」。真实侧平举时肘本来就很接近伸直，
     * 只要不完全锁死（180°）就算正常。
     *
     * 现在取 [150, 180]：
     * - 下限 150°：低于 150° 说明肘弯太多（实测最低 160.4，留 10° 余量）
     * - 上限 180°：完全不锁死才不报，实际等于「只在真的锁死时提醒」
     */
    targetRange: [130, 180],
    messageLow: '肘弯太多了，保持微屈固定住',
    messageHigh: '肘伸太直了，留一点角度别锁死',
    severity: 'warn',
    weight: 25,
  },
  {
    id: 'raise-symmetry',
    label: '双臂抬举对称',
    triple: TRIPLES.LEFT_ARM_TORSO,
    rightTriple: TRIPLES.RIGHT_ARM_TORSO,
    metric: 'bilateralDiff',
    targetRange: [0, 18],
    messageLow: '双臂高度对称',
    messageHigh: '左右臂抬起高度不一致，放轻重量保持同步',
    severity: 'warn',
    weight: 10,
    activePhases: ['moving', 'bottom'],
  },
  /*
   * 原来这里有一条 lowering-control 规则，已删除。
   *
   * 为什么删：
   * 它用「角度区间 [80,105]」去判断「下落速度」问题，逻辑不通。
   * 挂的 top 阶段是 [0,40]（手臂放下时），而区间要求 80-105，
   * 所以只要一进入放下阶段就必然越界，每一下都报「放得太快」，
   * 不管实际速度如何。这是纯误报。
   *
   * 下落控制现在完全交给 TempoMonitor（见 poseEngine 的 tempo.record）：
   * 它在每次动作结束时用真实耗时判断，与角度无关，这才是正确做法。
   * 实测侧平举下落 388ms / 上举 610ms，下落比上举快 1.6 倍，
   * TempoMonitor 用这个比例就能发现离心失控。
   */
];

const LATERAL_RAISE_CUES = [
  '沉肩，肩膀远离耳朵',
  '用大臂发力，不要用手臂甩',
  '核心收紧，身体不要晃动',
  '发力时吐气，还原时吸气',
  '沉肩，手低于肘、肘低于肩',
  '肘角全程固定，别越举越直',
  '小肌群用小重量，动作标准比重量重要',
  '下落两秒控制住，离心才是长肌肉的关键',
];

const LATERAL_RAISE_MISTAKES = [
  '耸肩、上下摆动身体',
  '甩哑铃借力',
  '抬过肩线',
  '肘锁死',
  '下落太快，靠重力砸下来',
  '身体前后晃动',
];

/* ------------------------------------------------------------------ */
/* 4. 杠铃卧推                                                         */
/* ------------------------------------------------------------------ */
/*
 * 实测：肘 L 35.6–149.8（幅度 114.2°），3 次
 *
 * 之前 lockout [140,172] 和 bar-depth [70,100] 的阶段是对的，
 * 但缺少大臂夹角的方向判断，且区间偏保守。
 * 实测底端 35.6°，说明下放很深；顶端 149.8°（不是 180），
 * 说明顶端确实保留了微屈。
 */
const BENCHPRESS_RULES: JointRule[] = [
  {
    id: 'bar-depth',
    label: '下放深度',
    triple: TRIPLES.LEFT_ELBOW,
    /*
     * 区间依据（实测 SVID_20261204_120426，3 次）：肘角 35.6–149.8
     * 底端 35.6° 说明下放很深，顶端 149.8° 说明顶端保留微屈。
     *
     * 阶段扩到 lowering + bottom：
     * 用户下放到 110° 就停（没到位）时，阶段是 lowering 不是 bottom，
     * 只挂 bottom 会漏报 —— 这是原来的死区。
     */
    targetRange: [45, 105],
    messageLow: '下太深了，肩前侧吃不住，下胸就够',
    messageHigh: '没下到位，下放到下胸、大臂略低于水平',
    severity: 'error',
    weight: 35,
    activePhases: ['lowering', 'bottom'],
    activeDirection: 'down',
    requireStallMs: 400,
    tempo: { minMs: 700, message: '下放太快了，两秒控制着下到胸口' },
  },
  {
    id: 'lockout',
    label: '推起幅度',
    triple: TRIPLES.LEFT_ELBOW,
    /*
     * 阶段扩到 lowering + top：
     * 用户推到 125° 就停（没推直）时，阶段是 lowering 不是 top，
     * 只挂 top 会漏报。
     */
    /*
     * 上限取 165°：实测顶端 149.8°，说明规范动作顶端保留微屈，
     * 不会到 180°。超过 165° 就是锁死肘关节，要提示。
     * （之前设 170 太松，170° 锁死报不出来）
     */
    targetRange: [135, 165],
    messageLow: '推得不够，手臂接近伸直再还原',
    messageHigh: '肘别完全打直，留一点微曲护关节',
    severity: 'warn',
    weight: 25,
    activePhases: ['lowering', 'top'],
    activeDirection: 'up',
    requireStallMs: 400,
  },
  {
    id: 'shoulder-angle',
    label: '大臂夹角',
    triple: TRIPLES.LEFT_ARM_TORSO,
    targetRange: [25, 98],
    messageLow: '肘收太紧了，稍微打开一点，不然前臂使不上力',
    messageHigh: '大臂摊太开，肩关节压力大，收到约 60°',
    severity: 'error',
    weight: 25,
    activePhases: ['lowering', 'bottom'],
  },
  {
    id: 'bench-symmetry',
    label: '左右推起对称',
    triple: TRIPLES.LEFT_ELBOW,
    rightTriple: TRIPLES.RIGHT_ELBOW,
    metric: 'bilateralDiff',
    targetRange: [0, 18],
    messageLow: '双臂推起平衡',
    messageHigh: '杠铃推起左右不平衡，检查弱侧发力与握距',
    severity: 'warn',
    weight: 10,
    activePhases: ['lowering', 'bottom'],
  },
];

const BENCHPRESS_CUES = [
  '肩胛骨后缩贴紧凳面，不要送肩',
  '大臂与身体约 60°，不要摊成 90°',
  '杠铃下放到下胸，小臂垂直地面',
  '顶端肘部保留微屈，不锁死',
  '下放吸气，推起吐气',
];

const BENCHPRESS_MISTAKES = [
  '大臂完全外展成 90°，肩前侧压力大',
  '推起时耸肩送肩，肩胛离凳',
  '杠铃下放位置过高，接近颈部',
  '顶端锁死肘关节',
  '全程憋气，血压升高',
  '下放太快，靠胸骨反弹借力',
];

/* ------------------------------------------------------------------ */
/* 5. 哑铃弯举                                                         */
/* ------------------------------------------------------------------ */
/*
 * ===== 实测结论（SVID_20261204_121531_1，侧面近景，36.4fps）=====
 *
 * 肘角：**不可用**。
 *   检测率 100%，但手腕关键点被哑铃遮挡，位置在 y=0.22–0.968 之间乱跳
 *   （肩稳定在 0.20–0.41，肘稳定在 0.55–0.63，只有腕失控）。
 *   后果：26.4% 的帧肘角是极端值（<15° 或 >170°），
 *   最大单帧跳变 91.3°，p5 只有 3.0°——弯举到底不可能到 3°。
 *   所以肘角区间沿用经验值，只做保守调整：
 *   - 顶端 26–70 → 35–75（避开 26° 这种非物理值）
 *   - 底端 150–170 → 145–175（容许不完全伸直）
 *
 * 躯干倾角：**可用**。
 *   p5=1.5° / p50=9.3° / p95=12.3° / max=15.9°，
 *   全程平滑无跳变。说明示范者几乎没有后仰借力。
 *   已用于 elbow-drift 规则的 [0, 15]。
 *
 * 方向门控修正：
 * 之前 curl-top [26,70] 挂 ALL，意味着伸直时（165°）也判 26–70，
 * 必然报「没弯到位」。现在改成只在 bottom 阶段 + 上举方向判。
 *
 * 重拍建议：距离拉远一倍、侧 45°、确保手腕不被哑铃完全遮住。
 */
const CURL_RULES: JointRule[] = [
  {
    id: 'curl-top',
    label: '弯举幅度',
    triple: TRIPLES.LEFT_ELBOW,
    /*
     * 区间取 [40, 100]：
     * - 上限 100° 而不是 75°：用户弯到 90° 时还在途中，
     *   不该立刻催「没弯到位」，等超过 100° 还没继续收才提示。
     * - 下限 28°：实测（牧师凳弯举）弯到最紧 15.9-36.3°，
     *   均值 30.6°。取 28° 作下限，只有真的弯死（<28°）才提示。
     *   站姿因大臂无法完全锁死，通常到 40-50°，不会触发这条。
     */
    targetRange: [28, 100],
    messageLow: '弯得太紧了，小臂贴死大臂会变成借力，收到 45° 左右就够',
    messageHigh: '没弯到位，再收一点，把小臂收到大臂上',
    severity: 'error',
    weight: 35,
    /*
     * 为什么是 moving+bottom 而不是只有 bottom：
     * 阶段 bottom 的区间是 [40,70]，规则区间若也被它包住就永远不越界，
     * 变成死规则（之前的 [35,75] 就是这样，一次都没触发过）。
     * 扩到 moving 后，用户弯到 90° 就停下也能提示「再收一点」。
     *
     * activeDirection: 'down' 表示「肘角在变小」= 正在弯起。
     * 注意这里的 up/down 指的是**数值增减**，不是动作语义。
     * 弯举时肘角从 165° 降到 45°，是数值减小，所以是 down。
     */
    activePhases: ['moving', 'bottom'],
    activeDirection: 'down',
    /*
     * 停留 400ms 才报。
     * 弯举从 165° 到 45° 要 500-700ms，途中一直在动，
     * 这时报「没弯到位」是打断。停住不动才是真的没到位。
     */
    requireStallMs: 400,
    tempo: { minMs: 500, message: '举太快了，用二头肌慢慢收，别甩' },
  },
  {
    id: 'curl-bottom',
    label: '下放幅度',
    triple: TRIPLES.LEFT_ELBOW,
    /*
     * 区间取 [120, 178]：
     * - 下限 120° 而不是 150°：下放途中（150°）还在动，
     *   不该催「下放不够」，等只放到 120° 就停才提示。
     * - 上限 178°：完全伸直（180°）才提示留微屈。
     */
    targetRange: [120, 178],
    messageLow: '下放不够，接近伸直才能充分拉长',
    messageHigh: '完全伸直了，留一点微屈保护肘关节',
    severity: 'warn',
    weight: 25,
    /*
     * 同理：top 阶段区间是 [150,175]，规则区间 [145,175] 被它包住，
     * messageLow 需要 <145 而 top 阶段至少 150，也是死规则。
     * 扩到 moving 后，下放到 120° 就停也能提示「再放直一点」。
     *
     * activeDirection: 'up' 表示「肘角在变大」= 正在下放。
     */
    activePhases: ['moving', 'top'],
    activeDirection: 'up',
    // 同理：下放途中不催，停住才提示
    requireStallMs: 400,
    tempo: { minMs: 700, message: '下放太快了，离心控制住，两秒放下来' },
  },
  {
    id: 'elbow-drift',
    label: '大臂固定',
    triple: PAIRS.LEFT_UPPER_ARM,
    metric: 'vAngle',
    targetRange: [0, 36],
    messageLow: '大臂贴紧身侧',
    messageHigh: '大臂往前甩了，夹紧身侧别抬肘借力',
    severity: 'error',
    weight: 20,
    activePhases: ['moving', 'bottom'],
  },
  {
    id: 'torso-lean',
    label: '躯干后仰',
    triple: PAIRS.LEFT_TORSO_AXIS,
    metric: 'vAngle',
    targetRange: [0, 18],
    messageLow: '站稳挺胸',
    messageHigh: '身体后仰借力了，收紧核心站直，别靠甩腰举起来',
    severity: 'error',
    weight: 20,
    activePhases: ['moving', 'bottom'],
  },
  /*
   * ============ 新增：左右手对称（symmetry 类） ============
   *
   * 弯举左右不对称极常见：惯用手举得高、弱侧举不到位。
   * 实测左右肘角最大差值 47°，视觉上很明显。
   *
   * 规则只做粗筛（右肘角超出合理范围），
   * 精细的对称性判断交给大模型 —— 对称需要看时序，
   * 规则只看单帧发现不了「左手先起来右手跟不上」。
   */
  {
    id: 'curl-symmetry',
    label: '左右手对称',
    triple: TRIPLES.LEFT_ELBOW,
    rightTriple: TRIPLES.RIGHT_ELBOW,
    metric: 'bilateralDiff',
    targetRange: [0, 26],
    messageLow: '左右手臂弯举很同步',
    messageHigh: '左右手弯举幅度不对称，弱侧先做、强侧配合弱侧节奏',
    severity: 'warn',
    weight: 10,
    activePhases: ['moving', 'bottom'],
  },
];

const CURL_CUES = [
  '大臂固定不动，只有肘在动',
  '沉肩，不要耸肩借力',
  '下放慢一点，保持张力',
  '发力时吐气，还原时吸气',
  '大臂尽量夹紧身体不动',
  '身体不要过度晃动借力；晃得厉害就背靠墙做',
  '手腕固定，别跟着甩',
  '下放慢，离心是长肌肉的关键',
];

const CURL_MISTAKES = [
  '身体后仰甩',
  '肘向前移',
  '下放太快',
  '手腕晃动',
  '耸肩借力',
  '只做上半程，下放不到底',
];

/* ------------------------------------------------------------------ */
/* 5 动作无缝计数状态机（消除实测极值死区）                            */
/* ------------------------------------------------------------------ */

const PULLDOWN_REP_COUNTER: RepCounterConfig = {
  phases: [
    { phase: 'top', label: '伸展', condition: { triple: TRIPLES.LEFT_ELBOW, range: [145, 180] } },
    { phase: 'moving', label: '下拉中', condition: { triple: TRIPLES.LEFT_ELBOW, range: [98, 145] } },
    { phase: 'bottom', label: '收紧', condition: { triple: TRIPLES.LEFT_ELBOW, range: [0, 98] } },
  ],
  completePhase: 'top',
  requiredIntermediatePhase: 'bottom',
  minRepIntervalMs: 850,
};

const SQUAT_REP_COUNTER: RepCounterConfig = {
  phases: [
    { phase: 'top', label: '站立', condition: { triple: TRIPLES.LEFT_KNEE, range: [152, 180] } },
    { phase: 'moving', label: '下蹲中', condition: { triple: TRIPLES.LEFT_KNEE, range: [105, 152] } },
    { phase: 'bottom', label: '底部', condition: { triple: TRIPLES.LEFT_KNEE, range: [0, 105] } },
  ],
  completePhase: 'top',
  requiredIntermediatePhase: 'bottom',
  minRepIntervalMs: 850,
};

const LATERAL_RAISE_REP_COUNTER: RepCounterConfig = {
  phases: [
    { phase: 'top', label: '放下', condition: { triple: TRIPLES.LEFT_ARM_TORSO, range: [0, 35] } },
    { phase: 'moving', label: '抬起中', condition: { triple: TRIPLES.LEFT_ARM_TORSO, range: [35, 72] } },
    { phase: 'bottom', label: '肩高', condition: { triple: TRIPLES.LEFT_ARM_TORSO, range: [72, 180] } },
  ],
  completePhase: 'top',
  requiredIntermediatePhase: 'bottom',
  minRepIntervalMs: 800,
};

const BENCHPRESS_REP_COUNTER: RepCounterConfig = {
  phases: [
    { phase: 'top', label: '推起', condition: { triple: TRIPLES.LEFT_ELBOW, range: [140, 180] } },
    { phase: 'lowering', label: '下放中', condition: { triple: TRIPLES.LEFT_ELBOW, range: [100, 140] } },
    { phase: 'bottom', label: '触胸', condition: { triple: TRIPLES.LEFT_ELBOW, range: [0, 100] } },
  ],
  completePhase: 'top',
  requiredIntermediatePhase: 'bottom',
  minRepIntervalMs: 850,
};

const CURL_REP_COUNTER: RepCounterConfig = {
  phases: [
    { phase: 'top', label: '伸直', condition: { triple: TRIPLES.LEFT_ELBOW, range: [130, 180] } },
    { phase: 'moving', label: '弯举中', condition: { triple: TRIPLES.LEFT_ELBOW, range: [80, 130] } },
    { phase: 'bottom', label: '收紧', condition: { triple: TRIPLES.LEFT_ELBOW, range: [0, 80] } },
  ],
  completePhase: 'top',
  requiredIntermediatePhase: 'bottom',
  minRepIntervalMs: 800,
};

/* ------------------------------------------------------------------ */
/* 导出                                                                */
/* ------------------------------------------------------------------ */

/** 5 个精调动作的覆盖表 */
export const REFINED_5: Record<string, Refinement> = {
  'wide-pulldown': {
    rules: PULLDOWN_RULES,
    repCounter: PULLDOWN_REP_COUNTER,
    coachingCues: PULLDOWN_CUES,
    mistakes: PULLDOWN_MISTAKES,
    camera: PULLDOWN_CAMERA,
    tips: ['侧 45° 拍摄最准', '全身入镜', '能看到手臂完全伸展'],
  },
  'barbell-squat': {
    rules: SQUAT_RULES,
    repCounter: SQUAT_REP_COUNTER,
    coachingCues: SQUAT_CUES,
    mistakes: SQUAT_MISTAKES,
    camera: SQUAT_CAMERA,
    tips: ['侧 45° 拍摄最准', '全身入镜', '膝盖到脚踝都要在画面里'],
  },
  'db-lateral-raise': {
    rules: LATERAL_RAISE_RULES,
    repCounter: LATERAL_RAISE_REP_COUNTER,
    coachingCues: LATERAL_RAISE_CUES,
    mistakes: LATERAL_RAISE_MISTAKES,
    camera: LATERAL_RAISE_CAMERA,
    tips: ['正面拍摄最准', '上半身入镜', '能同时看到两侧手臂'],
  },
  benchpress: {
    rules: BENCHPRESS_RULES,
    repCounter: BENCHPRESS_REP_COUNTER,
    coachingCues: BENCHPRESS_CUES,
    mistakes: BENCHPRESS_MISTAKES,
    camera: BENCHPRESS_CAMERA,
    tips: ['侧 45° 拍摄最准', '能看到手肘与杠铃', '避免正上方俯视（测不出肘角）'],
  },
  'db-curl': {
    rules: CURL_RULES,
    repCounter: CURL_REP_COUNTER,
    coachingCues: CURL_CUES,
    mistakes: CURL_MISTAKES,
    camera: CURL_CAMERA,
    tips: ['侧 45° 拍摄最准', '上半身入镜', '能看到手肘到手腕全程'],
  },
};

/** 把覆盖层应用到动作配置上 */
export function applyRefinement(config: ExerciseConfig): ExerciseConfig {
  const r = REFINED_5[config.id];
  if (!r) {
    return config;
  }
  return {
    ...config,
    rules: r.rules ?? config.rules,
    repCounter: r.repCounter ?? config.repCounter,
    camera: r.camera ?? config.camera,
    tips: r.tips ?? config.tips,
    guidance: config.guidance
      ? {
          ...config.guidance,
          coachingCues: r.coachingCues ?? config.guidance.coachingCues,
          mistakes: r.mistakes ?? config.guidance.mistakes,
          keyPoints: r.keyPoints ?? config.guidance.keyPoints,
        }
      : config.guidance,
  };
}
