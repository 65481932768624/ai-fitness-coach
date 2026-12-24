/**
 * calibrationEngine —— 个人动作范围自校准。
 *
 * ============ 为什么需要自校准 ============
 *
 * 现在所有规则的区间都是「人群平均」标定的，但人和人差异巨大：
 *
 * - 肩关节活动度：有人侧平举能到 110°，有人只能到 85°（肩峰撞击史）
 * - 腿长比例：同样的深蹲，股骨长的人髋角天然更小
 * - 柔韧性：有人弯举到 40° 就到底了，有人能到 25°
 * - 肌肉量：粗壮的人关节夹角天然受限
 *
 * 用固定区间会导致两类错误：
 * 1. **误报**：柔韧性差的人每次都被说「幅度不够」，其实他已到极限
 * 2. **漏报**：活动度大的人只做一半就被判合格，其实远没练到位
 *
 * ============ 怎么做 ============
 *
 * 前 N 次动作（默认 3 次）当作「校准期」，只观测不评判：
 * 记录每个规则指标实际达到的最小值/最大值，得到这个人的活动范围。
 *
 * 校准完成后，把规则区间按个人范围做**有界缩放**：
 *
 *   - 只放宽不放宽到无意义：个人范围窄时最多放宽到人群区间的 70%
 *   - 只收紧不收紧到苛刻：个人范围宽时最多收紧到人群区间的 130%
 *
 * 关键约束：**校准只能调整「幅度类」指标，不能动「安全类」指标**。
 * 比如膝盖内扣、腰椎超伸这类，不管个人范围如何都不能放宽——
 * 那是伤病风险，不是柔韧性问题。
 *
 * ============ 设计原则 ============
 *
 * 1. 校准期不打断：前 3 次动作不报任何幅度类错误，避免新手第一下就被骂
 * 2. 渐进生效：校准结果不是突变，用插值平滑过渡
 * 3. 可关闭：用户可以在设置里关掉自校准，用标准区间
 * 4. 持久化：校准结果按「动作 + 左右侧」存档，下次训练直接复用
 */

import type { ExerciseConfig, JointRule } from '../types/exercise';

/** 单个指标的观测统计 */
export interface MetricObservation {
  /** 规则 id */
  ruleId: string;
  /** 观测到的样本数 */
  samples: number;
  /** 最小值 */
  min: number;
  /** 最大值 */
  max: number;
  /** 中位数 */
  median: number;
  /** 10 分位 */
  p10: number;
  /** 90 分位 */
  p90: number;
}

/** 当前校准档案版本号（升级时自动忽略旧版可能被过渡帧污染的历史档案） */
export const CALIBRATION_PROFILE_VERSION = 2;

/** 一个动作的校准结果 */
export interface CalibrationProfile {
  /** 档案 schema 版本 */
  version?: number;
  /** 动作 id */
  exerciseId: string;
  /** 检测侧 */
  side: 'left' | 'right';
  /** 完成校准的时间戳 */
  calibratedAt: number;
  /** 各指标的观测 */
  metrics: Record<string, MetricObservation>;
  /** 校准用的动作次数 */
  repsUsed: number;
}

/** 校准器配置 */
export interface CalibrationConfig {
  /** 校准需要几次动作（默认 3） */
  repsToCalibrate?: number;
  /** 最少样本数才认为该指标可信（默认 12） */
  minSamples?: number;
  /** 允许的最大放宽系数（默认 1.3，即最多把区间放宽 30%） */
  maxWidenRatio?: number;
  /** 允许的最大收紧系数（默认 0.7） */
  maxTightenRatio?: number;
  /** 哪些规则 id 属于「安全类」，绝不校准 */
  safetyRuleIds?: string[];
}

const DEFAULT_REPS = 3;
const DEFAULT_MIN_SAMPLES = 12;
const DEFAULT_MAX_WIDEN = 1.3;
const DEFAULT_MAX_TIGHTEN = 0.7;

/**
 * 安全类规则的识别关键词。
 *
 * 这些规则关系到关节/脊柱安全，个人活动度再大也不能放宽：
 * - knee-align：膝盖内扣（ACL 损伤风险）
 * - torso-lean：躯干过度前倾（腰椎）
 * - elbow-drift：肘部外张（肩关节）
 * - scapula：肩胛稳定
 * - lumbar / spine：腰椎
 */
const SAFETY_KEYWORDS = [
  'align',
  'lean',
  'drift',
  'scapula',
  'lumbar',
  'spine',
  'valgus',
  'stable',
  'upright',
  'anchor',
  'body-line',
  'flat-back',
  'symmetry',
  'lock',
  'flare',
  'fixed',
  'hold',
  'control',
  'torso-press',
  'shoulder-angle',
  'arm-angle',
  'elbow-height',
  'arm-straight',
  'rear-height',
];

/**
 * 判断一条规则是否属于「幅度类」，可以参与校准。
 *
 * 只有同时满足才可校准：
 * 1. 不是安全/姿态稳定类关键词
 * 2. 指标是角度（含默认省略 metric 的 angle 规则）或距离
 */
export function isCalibratable(rule: JointRule, extraSafetyIds?: string[]): boolean {
  if (extraSafetyIds?.includes(rule.id)) {
    return false;
  }
  const lower = rule.id.toLowerCase();
  if (SAFETY_KEYWORDS.some((k) => lower.includes(k))) {
    return false;
  }
  const metric = rule.metric ?? 'angle';
  return metric === 'angle' || metric === 'vAngle' || metric === 'hDist' || metric === 'vDist';
}

/**
 * 个人动作范围校准器。
 *
 * 用法：
 *   const cal = new CalibrationEngine();
 *   // 每次动作完成时
 *   cal.observe(ruleId, value);
 *   // 每帧都可以查询是否还在校准期
 *   if (cal.isCalibrating()) { /* 抑制幅度类提示 *\/ }
 *   // 校准完成后
 *   const profile = cal.finish(exerciseId, side);
 *   const adjusted = applyCalibration(config, profile);
 */
export class CalibrationEngine {
  private observations = new Map<string, number[]>();
  private repsSeen = 0;
  private readonly repsToCalibrate: number;
  private readonly minSamples: number;
  /** 校准参数保留，applyCalibration 时通过 cfg 传入 */
  private readonly cfg: CalibrationConfig;

  constructor(cfg?: CalibrationConfig) {
    this.repsToCalibrate = cfg?.repsToCalibrate ?? DEFAULT_REPS;
    this.minSamples = cfg?.minSamples ?? DEFAULT_MIN_SAMPLES;
    this.cfg = cfg ?? {};
  }

  /** 记录一次指标观测 */
  observe(ruleId: string, value: number): void {
    if (!Number.isFinite(value)) {
      return;
    }
    const arr = this.observations.get(ruleId);
    if (arr) {
      arr.push(value);
      // 防止内存无限增长：保留最近 600 个样本
      if (arr.length > 600) {
        arr.shift();
      }
    } else {
      this.observations.set(ruleId, [value]);
    }
  }

  /** 完成一次动作（用于判断校准期是否结束） */
  countRep(): void {
    this.repsSeen += 1;
  }

  /** 是否仍在校准期 */
  isCalibrating(): boolean {
    return this.repsSeen < this.repsToCalibrate;
  }

  /** 当前校准配置（供 applyCalibration 复用） */
  getConfig(): CalibrationConfig {
    return this.cfg;
  }

  /** 已完成的校准动作次数 */
  getRepsSeen(): number {
    return this.repsSeen;
  }

  /** 是否已经有足够数据可以生成校准档案 */
  canFinalize(): boolean {
    if (this.observations.size === 0) {
      return false;
    }
    for (const arr of this.observations.values()) {
      if (arr.length >= this.minSamples) {
        return true;
      }
    }
    return false;
  }

  /** 生成校准档案 */
  finish(exerciseId: string, side: 'left' | 'right'): CalibrationProfile {
    const metrics: Record<string, MetricObservation> = {};
    for (const [ruleId, arr] of this.observations.entries()) {
      if (arr.length < this.minSamples) {
        continue;
      }
      const sorted = [...arr].sort((a, b) => a - b);
      metrics[ruleId] = {
        ruleId,
        samples: sorted.length,
        min: sorted[0],
        max: sorted[sorted.length - 1],
        median: quantile(sorted, 0.5),
        p10: quantile(sorted, 0.1),
        p90: quantile(sorted, 0.9),
      };
    }
    return {
      version: CALIBRATION_PROFILE_VERSION,
      exerciseId,
      side,
      calibratedAt: Date.now(),
      metrics,
      repsUsed: this.repsSeen,
    };
  }

  reset(): void {
    this.observations.clear();
    this.repsSeen = 0;
  }
}

/**
 * 把校准档案应用到动作配置上，返回新的规则数组。
 *
 * 调整逻辑（以 angle 类指标为例，区间 [low, high]）：
 *
 * - 如果用户实际最小角度比 low 还小（柔韧性更好），把 low 往下调
 * - 如果用户实际最大角度比 high 还小（活动度受限），把 high 往下调
 *
 * 但调整幅度有界：
 * - 最多放宽到 (high - low) × maxWiden
 * - 最多收紧到 (high - low) × maxTighten
 *
 * 这样既照顾个体差异，又不会让规则失去意义。
 */
export function applyCalibration(
  rules: JointRule[],
  profile: CalibrationProfile | null,
  cfg?: CalibrationConfig,
): JointRule[] {
  if (!profile) {
    return rules;
  }
  const maxWiden = cfg?.maxWidenRatio ?? DEFAULT_MAX_WIDEN;
  const maxTighten = cfg?.maxTightenRatio ?? DEFAULT_MAX_TIGHTEN;
  const safetyIds = cfg?.safetyRuleIds ?? [];

  return rules.map((rule) => {
    if (!isCalibratable(rule, safetyIds)) {
      return rule;
    }
    const obs = profile.metrics[rule.id];
    if (!obs) {
      return rule;
    }
    const [low, high] = rule.targetRange;
    const span = high - low;
    if (span <= 0) {
      return rule;
    }

    let newLow = low;
    let newHigh = high;

    /*
     * 用户实际能到的范围。
     * 用 p10/p90 而不是 min/max，避免单帧异常值污染校准。
     */
    const userLow = obs.p10;
    const userHigh = obs.p90;

    // 用户下限比规则下限更低（柔韧性好）→ 放宽下限，但不超过 maxWiden
    if (userLow < low) {
      const widen = Math.min(low - userLow, span * (maxWiden - 1));
      newLow = low - widen;
    }

    // 用户屈曲受限（如大臂围度粗导致顶峰最小角仍略高于上限）→ 有界适度放宽上限
    if (userLow > high) {
      const widenHi = Math.min(userLow - high, span * (maxWiden - 1));
      newHigh = high + widenHi;
    } else if (userHigh < high) {
      // 用户上限比规则上限更低（活动度受限）→ 收紧上限，但不低于 maxTighten
      const tighten = Math.min(high - userHigh, span * (1 - maxTighten));
      newHigh = high - tighten;
    }

    // 保证区间仍然有效（至少保留 20% 原始宽度）
    const minSpan = span * 0.2;
    if (newHigh - newLow < minSpan) {
      const mid = (newLow + newHigh) / 2;
      newLow = mid - minSpan / 2;
      newHigh = mid + minSpan / 2;
    }

    // 四舍五入到整数度，保持配置可读
    return {
      ...rule,
      targetRange: [Math.round(newLow), Math.round(newHigh)] as [number, number],
    };
  });
}

/** 分位数（线性插值） */
function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  if (sorted.length === 1) {
    return sorted[0];
  }
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) {
    return sorted[lo];
  }
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** 从动作配置构造校准后的配置（规则替换，其余不变） */
export function calibrateExercise(
  config: ExerciseConfig,
  profile: CalibrationProfile | null,
  cfg?: CalibrationConfig,
): ExerciseConfig {
  if (!profile) {
    return config;
  }
  return {
    ...config,
    rules: applyCalibration(config.rules, profile, cfg),
  };
}
