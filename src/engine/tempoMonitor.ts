/**
 * tempoMonitor —— 节奏监控（时间维度的动作质量判定）。
 *
 * 为什么需要它：
 *
 * 现有的 323 条规则全部是「空间」判定——某个关节角度是否落在区间内。
 * 但真实训练里最危险的错误恰恰在「时间」维度上：
 *
 * - 下放时直接掉下去（离心失控），角度可能全程合规，但肌肉没受力、关节挨冲击；
 * - 靠惯性甩起来（借力弹起），角度也合规，但练的是动量不是肌肉；
 * - 越做越快（后程失控），往往伴随动作变形。
 *
 * 这些用角度规则永远抓不到，因为角度是对的——错的是速度。
 *
 * 做法：记录每次动作的耗时（RepCounter 已经在测 durationMs），
 * 与动作配置的期望节奏比对，并在组内追踪趋势。
 *
 * 判定维度：
 * 1. **单次过快**：本次耗时 < 期望下限 × 容差 → 「太快了，控制住」
 * 2. **组内加速**：后半段平均耗时显著低于前半段 → 「越做越快，稳住节奏」
 * 3. **单次过慢**：本次耗时 > 期望上限 × 容差 → 通常是卡住了或在休息
 *
 * 设计原则：**宁可不说，不可乱说**。节奏判定需要足够样本
 * （默认至少 3 次）才开口，且只在明显越界时才提示，避免打扰。
 */

/** 节奏判定结果 */
export interface TempoVerdict {
  /** 判定类型 */
  kind: 'too-fast' | 'too-slow' | 'accelerating';
  /** 播报文案 */
  message: string;
  /** 实际耗时（ms），accelerating 时为后半段均值 */
  actualMs: number;
  /** 参考耗时（ms） */
  expectedMs: number;
}

/** 节奏监控配置 */
export interface TempoConfig {
  /** 期望单次耗时下限（ms），低于此值判定为过快 */
  minRepMs: number;
  /** 期望单次耗时上限（ms），高于此值判定为过慢 */
  maxRepMs: number;
  /** 过快判定的容差系数：实际 < minRepMs × tolerance 才提示 */
  fastTolerance?: number;
  /** 过慢判定的容差系数：实际 > maxRepMs × tolerance 才提示 */
  slowTolerance?: number;
  /** 判定加速所需的最少样本数 */
  minSamplesForTrend?: number;
  /** 加速判定阈值：后半段均值 / 前半段均值 低于此值才提示 */
  accelerateRatio?: number;
}

/** 默认容差：给用户留出正常波动空间，避免正常快慢被当成错误 */
const DEFAULT_FAST_TOLERANCE = 0.6;
const DEFAULT_SLOW_TOLERANCE = 1.8;
const DEFAULT_MIN_SAMPLES = 4;
const DEFAULT_ACCELERATE_RATIO = 0.6;

/** 历史上限，防止长会话无限增长 */
const MAX_HISTORY = 40;

export class TempoMonitor {
  private config: TempoConfig;
  private history: number[] = [];
  /** 已提示过的类型，同一次训练内不重复唠叨同一句 */
  private announced = new Set<string>();

  constructor(config: TempoConfig) {
    this.config = config;
  }

  /**
   * 记录一次动作耗时并给出判定。
   *
   * @param durationMs 本次动作耗时
   * @returns 需要提示时返回判定，否则 null
   */
  record(durationMs: number): TempoVerdict | null {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      return null;
    }
    this.history.push(durationMs);
    if (this.history.length > MAX_HISTORY) {
      this.history.shift();
    }

    const fastTol = this.config.fastTolerance ?? DEFAULT_FAST_TOLERANCE;
    const slowTol = this.config.slowTolerance ?? DEFAULT_SLOW_TOLERANCE;

    // 1. 单次过快：离心失控的典型信号
    if (durationMs < this.config.minRepMs * fastTol) {
      if (this.announceOnce('too-fast')) {
        return {
          kind: 'too-fast',
          message: '下放太快了，用两到三秒控制住',
          actualMs: durationMs,
          expectedMs: this.config.minRepMs,
        };
      }
      return null;
    }

    // 2. 单次过慢：可能卡住或中途休息，只在极端时提
    if (durationMs > this.config.maxRepMs * slowTol) {
      if (this.announceOnce('too-slow')) {
        return {
          kind: 'too-slow',
          message: '这一下停太久了，保持连贯的节奏',
          actualMs: durationMs,
          expectedMs: this.config.maxRepMs,
        };
      }
      return null;
    }

    // 3. 组内加速趋势：需要足够样本
    const minSamples = this.config.minSamplesForTrend ?? DEFAULT_MIN_SAMPLES;
    if (this.history.length >= minSamples) {
      const half = Math.floor(this.history.length / 2);
      const firstHalf = this.history.slice(0, half);
      const secondHalf = this.history.slice(half);
      const avgFirst = firstHalf.reduce((a, b) => a + b, 0) / firstHalf.length;
      const avgSecond = secondHalf.reduce((a, b) => a + b, 0) / secondHalf.length;
      const ratio = this.config.accelerateRatio ?? DEFAULT_ACCELERATE_RATIO;

      if (avgFirst > 0 && avgSecond / avgFirst < ratio) {
        if (this.announceOnce('accelerating')) {
          return {
            kind: 'accelerating',
            message: '后半程明显变快了，稳住节奏别靠惯性',
            actualMs: Math.round(avgSecond),
            expectedMs: Math.round(avgFirst),
          };
        }
      }
    }

    return null;
  }

  /**
   * 同类提示只播一次。
   *
   * 节奏问题一旦被点出，用户通常会在接下来几次刻意放慢；
   * 每次动作都念一遍会变成噪音，所以同一次训练内每类只说一次。
   */
  private announceOnce(key: string): boolean {
    if (this.announced.has(key)) {
      return false;
    }
    this.announced.add(key);
    return true;
  }

  /** 已记录的耗时（测试与调试用） */
  getHistory(): readonly number[] {
    return this.history;
  }

  /** 重置（换动作或重开训练时调用） */
  reset(): void {
    this.history = [];
    this.announced.clear();
  }
}

/**
 * 从动作配置推断期望节奏。
 *
 * 依据：repCounter 的 minRepIntervalMs 是「两次动作之间最短间隔」，
 * 它天然反映动作的快慢量级。但没有这个字段时，按训练常识给默认值：
 * 力量动作 1.5–6 秒是合理区间（含离心控制）。
 *
 * @param minRepIntervalMs 配置里的最小间隔
 * @returns 节奏配置
 */
export function inferTempoConfig(minRepIntervalMs?: number): TempoConfig {
  const base = minRepIntervalMs && minRepIntervalMs > 0 ? minRepIntervalMs : 900;
  return {
    // 最短间隔通常对应「最快能做多快」，把它当作下限的参考
    minRepMs: Math.max(600, Math.round(base * 1.2)),
    // 上限给足空间：慢速离心、底部停顿都算正常
    maxRepMs: Math.round(base * 7),
  };
}
