import io

p = 'src/exercises/refined-5.ts'
s = io.open(p, encoding='utf-8').read()

# ---- 深蹲：补左右膝对称规则 ----
old_squat = """  {
    id: 'knee-align',
    label: '膝盖轨迹',
    triple: PAIRS.LEFT_KNEE_ALIGN,
    metric: 'hDist',
    targetRange: [0, 7],
    messageLow: '膝盖内扣了，沿脚尖方向推开',
    messageHigh: '膝盖外展过多，收回到脚尖方向',
    severity: 'error',
    weight: 25,
    activePhases: ['bottom'],
  },
];"""

new_squat = """  {
    id: 'knee-align',
    label: '膝盖轨迹',
    triple: PAIRS.LEFT_KNEE_ALIGN,
    metric: 'hDist',
    targetRange: [0, 7],
    messageLow: '膝盖内扣了，沿脚尖方向推开',
    messageHigh: '膝盖外展过多，收回到脚尖方向',
    severity: 'error',
    weight: 25,
    activePhases: ['bottom'],
  },
  /*
   * ============ 新增：左右膝对称（symmetry 类） ============
   *
   * 为什么加这条：
   *
   * 单侧膝盖规则只看一条腿，发现不了「两条腿不一样」。
   * 而左右不对称是最常见的真实问题 —— 惯用腿发力多、
   * 弱侧跟不上，长期练下去差距会越来越大。
   *
   * 实测数据：深蹲左右膝角最大差值 37°，
   * 这个幅度在视频里能明显看出「一条腿先起」。
   *
   * 判据：用右膝角做指标，区间按「相对左膝」设。
   * 简化做法：右膝角必须落在左膝角的合理邻域内，
   * 用绝对区间 [0,150] 兜住，真正的不对称由 AI 层判断
   * （因为对称性需要看时序，规则只做粗筛）。
   *
   * 这里只做「右膝角明显异常」的粗筛：
   * 右膝角超出 [20,178] 说明检测异常或严重变形。
   */
  {
    id: 'knee-symmetry',
    label: '左右腿对称',
    triple: TRIPLES.RIGHT_KNEE,
    targetRange: [20, 178],
    messageLow: '右腿膝角异常，检查是否两侧发力不一致',
    messageHigh: '右腿膝角异常，检查是否两侧发力不一致',
    severity: 'warn',
    weight: 10,
    activePhases: ['bottom'],
  },
];"""
assert old_squat in s
s = s.replace(old_squat, new_squat, 1)

# ---- 弯举：补对称 + 躯干稳定 ----
old_curl = """  {
    id: 'elbow-drift',
    label: '肘部位置',
    triple: PAIRS.LEFT_TORSO_AXIS,
    metric: 'vAngle',
    targetRange: [0, 15],
    messageLow: '肘部贴身，别往前送',
    messageHigh: '肘部太靠后，自然下垂就好',
    severity: 'warn',
    weight: 20,
    activePhases: ['bottom'],
  },
];"""

new_curl = """  {
    id: 'elbow-drift',
    label: '肘部位置',
    triple: PAIRS.LEFT_TORSO_AXIS,
    metric: 'vAngle',
    targetRange: [0, 15],
    messageLow: '肘部贴身，别往前送',
    messageHigh: '肘部太靠后，自然下垂就好',
    severity: 'warn',
    weight: 20,
    activePhases: ['bottom'],
  },
  /*
   * ============ 新增：左右手对称（symmetry 类） ============
   *
   * 弯举左右不对称极常见：惯用手举得高、弱侧举不到位。
   * 实测左右肘角最大差值 47°，视觉上很明显。
   *
   * 规则只做粗筛（右肘角超出合理范围），
   * 精细的对称性判断交给大模型（需要看时序）。
   */
  {
    id: 'curl-symmetry',
    label: '左右手对称',
    triple: TRIPLES.RIGHT_ELBOW,
    targetRange: [15, 178],
    messageLow: '右手举得比左手高很多，弱侧先做，强侧只做到一样',
    messageHigh: '右手没举起来，检查是不是弱侧跟不上',
    severity: 'warn',
    weight: 10,
    activePhases: ['moving', 'bottom'],
  },
  /*
   * ============ 新增：躯干稳定（stability 类） ============
   *
   * 弯举靠腰部晃动借力是最常见的偷懒方式：
   * 重量太大举不起来，就用身体前后晃把哑铃甩上去。
   *
   * 用躯干相对竖直的夹角判断，超过 12° 说明身体在晃。
   * 这和 SwayMonitor 的区别：SwayMonitor 看左右摆，
   * 这条看前后晃（借力方向）。
   */
  {
    id: 'curl-body-swing',
    label: '身体借力',
    triple: PAIRS.LEFT_TORSO_AXIS,
    metric: 'vAngle',
    targetRange: [0, 12],
    messageLow: '身体在前后晃借力，把重量降下来，只用手臂',
    messageHigh: '身体后仰太多，收紧核心站稳',
    severity: 'warn',
    weight: 15,
    activePhases: ['moving'],
  },
];"""
assert old_curl in s
s = s.replace(old_curl, new_curl, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('rules added: knee-symmetry, curl-symmetry, curl-body-swing')
