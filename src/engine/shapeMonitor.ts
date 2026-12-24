/**
 * shapeMonitor —— 动作形态监控（形状维度的动作质量判定）。
 *
 * 为什么需要它：
 *
 * 现有规则全是「某一帧的关节角度是否落在区间内」。这抓不到一类
 * 最普遍的毛病——**曲线形状不对**：
 *
 * - 抖着做：角度可能每次都进区间，但过程中来回抽动，说明控制不住；
 * - 半程做：只做到活动范围的一半就回来，角度「看起来」在动，但没练到位；
 * - 卡住不动：中段停住再继续，角度区间也满足。
 *
 * 这三类错误的共同点是：**单帧角度是对的，错的是整条曲线的形状**。
 *
 * 判定指标（全部尺度无关，不依赖绝对角度）：
 *
 * - rough 平滑度：一阶差分绝对值的均值。越大越抖。
 * - flips 换向次数：差分符号反转的次数。抖动会让它暴涨。
 * - span  活动幅度：窗口内的极差，按个人参考幅度归一化。半程会让它变小。
 *
 * 阈值来源：从 App 3D 示范动画里提取的真实关节角时序，实测得到。
 * 标准动作 rough ≈ 0.029、flips ≈ 9（每 30 帧窗口）；
 * 抖动错误 rough ≈ 0.17、flips ≈ 71。取 2 倍余量作为判定线。
 *
 * 设计原则与 TempoMonitor 一致：**宁可不说，不可乱说**。
 * 需要足够窗口样本才开口，同类问题每轮训练只提一次。
 */

import type { JointPoints, JointTriple } from '../types/exercise';

/** 形态判定结果 */
export interface ShapeVerdict {
  /** 判定类型 */
  kind: 'shaky' | 'half-range' | 'stuck';
  /** 播报文案 */
  message: string;
  /** 实际指标值 */
  actual: number;
  /** 参考阈值 */
  expected: number;
}

/** 形态监控配置 */
export interface ShapeConfig {
  /**
   * 个人参考幅度：用户自己第一次完整动作的角度极差（度）。
   * 未提供时不做半程判定（因为无从比较）。
   */
  referenceSpanDeg?: number;
  /** 平滑度上限（一阶差分绝对均值，按 180° 归一化） */
  maxRoughness?: number;
  /** 换向次数上限（滑动窗口内） */
  maxFlips?: number;
  /** 半程判定：实际幅度 / 参考幅度 低于此值 */
  minSpanRatio?: number;
  /** 卡住判定：窗口内极差 / 参考幅度 低于此值 */
  stuckSpanRatio?: number;
  /** 判定所需的最少帧数 */
  minSamples?: number;
  /** 滑动窗口长度（帧） */
  windowSize?: number;
}

/**
 * 实测阈值（来自 3D 示范动画的关节角时序）：
 *
 * 标准动作：rough ≈ 0.029，flips ≈ 9 / 30 帧
 * 抖动错误：rough ≈ 0.171，flips ≈ 71 / 30 帧
 *
 * 取标准值的 2 倍作为上限——留出个体差异空间，
 * 同时仍能把抖动（6–8 倍）明确区分出来。
 */
const DEFAULT_MAX_ROUGHNESS = 0.06;
const DEFAULT_MAX_FLIPS = 20;
const DEFAULT_MIN_SPAN_RATIO = 0.55;
const DEFAULT_STUCK_SPAN_RATIO = 0.12;
const DEFAULT_MIN_SAMPLES = 12;
const DEFAULT_WINDOW_SIZE = 30;

/** 角度归一化基准：用 180° 把「度」变成无量纲比值 */
const DEG_NORM = 180;

export class ShapeMonitor {
  private config: ShapeConfig;
  /** 滑动窗口内的关节角度序列（度） */
  private window: number[] = [];
  /** 已提示过的类型，同一次训练内不重复唠叨同一句 */
  private announced = new Set<string>();
  /** 观察到过的最大幅度，作为个人参考幅度的兜底估计 */
  private observedMaxSpan = 0;

  constructor(config: ShapeConfig = {}) {
    this.config = config;
  }

  /**
   * 每帧喂入主导关节的角度值。
   *
   * @param angleDeg 当前帧的主导关节角度（度）
   * @param opts 可选：实训模式可关闭 30 帧窗口的 half-range/stuck 判定（慢速控制与顶峰停顿不应误报半程）
   * @returns 需要提示时返回判定，否则 null
   */
  push(angleDeg: number, opts?: { allowRangeVerdict?: boolean }): ShapeVerdict | null {
    if (!Number.isFinite(angleDeg)) {
      return null;
    }

    const winSize = this.config.windowSize ?? DEFAULT_WINDOW_SIZE;
    this.window.push(angleDeg);
    if (this.window.length > winSize) {
      this.window.shift();
    }

    const minSamples = this.config.minSamples ?? DEFAULT_MIN_SAMPLES;
    if (this.window.length < minSamples) {
      return null;
    }

    const span = Math.max(...this.window) - Math.min(...this.window);
    if (span > this.observedMaxSpan) {
      this.observedMaxSpan = span;
    }

    // 1. 抖动：平滑度与换向次数（加入 2° 死区忽略整数四舍五入 ±1° 噪声）
    const diffs: number[] = [];
    for (let i = 1; i < this.window.length; i += 1) {
      diffs.push(this.window[i] - this.window[i - 1]);
    }
    const rough =
      diffs.reduce((a, b) => Math.abs(b) + a, 0) / diffs.length / DEG_NORM;

    let flips = 0;
    let prevSign = 0;
    for (let i = 0; i < diffs.length; i += 1) {
      if (Math.abs(diffs[i]) < 2.0) continue;
      const sign = diffs[i] > 0 ? 1 : -1;
      if (prevSign !== 0 && sign !== prevSign) {
        flips += 1;
      }
      prevSign = sign;
    }

    const maxRough = this.config.maxRoughness ?? DEFAULT_MAX_ROUGHNESS;
    const maxFlips = this.config.maxFlips ?? DEFAULT_MAX_FLIPS;

    // 抖动判定要求两个指标同时越界，避免单一指标误报
    if (rough > maxRough && flips > maxFlips) {
      if (this.announceOnce('shaky')) {
        return {
          kind: 'shaky',
          message: '动作在发抖，放慢一点，控制住全程',
          actual: Number(rough.toFixed(3)),
          expected: maxRough,
        };
      }
      return null;
    }

    if (opts?.allowRangeVerdict === false) {
      return null;
    }

    // 2. 半程 / 卡住：需要个人参考幅度
    const refSpan = this.config.referenceSpanDeg ?? this.observedMaxSpan;
    if (refSpan > 20) {
      const ratio = span / refSpan;

      // 卡住：窗口内几乎没有位移
      const stuckRatio = this.config.stuckSpanRatio ?? DEFAULT_STUCK_SPAN_RATIO;
      if (ratio < stuckRatio) {
        if (this.announceOnce('stuck')) {
          return {
            kind: 'stuck',
            message: '动作停住了，继续走完整个行程',
            actual: Number(ratio.toFixed(2)),
            expected: stuckRatio,
          };
        }
        return null;
      }

      // 半程：有位移但明显不够。只在幅度已建立后判断，避免起始阶段误报
      const minRatio = this.config.minSpanRatio ?? DEFAULT_MIN_SPAN_RATIO;
      if (ratio < minRatio && this.observedMaxSpan > refSpan * 0.9) {
        if (this.announceOnce('half-range')) {
          return {
            kind: 'half-range',
            message: '幅度不够，再走深一点',
            actual: Number(ratio.toFixed(2)),
            expected: minRatio,
          };
        }
      }
    }

    return null;
  }

  /** 同类提示只播一次 */
  private announceOnce(key: string): boolean {
    if (this.announced.has(key)) {
      return false;
    }
    this.announced.add(key);
    return true;
  }

  /** 当前窗口（测试与调试用） */
  getWindow(): readonly number[] {
    return this.window;
  }

  /** 已观察到的最大幅度（度） */
  getObservedMaxSpan(): number {
    return this.observedMaxSpan;
  }

  /** 仅清空当前滑动窗口（单次动作结束/回到休息位时调用，防止把两次不连续动作拼接成假抖动） */
  clearWindow(): void {
    this.window = [];
  }

  /** 重置（换动作或重开训练时调用） */
  reset(): void {
    this.window = [];
    this.announced.clear();
    this.observedMaxSpan = 0;
  }
}

/**
 * 从动作配置推断形态监控参数。
 *
 * 目前只用默认阈值——它们来自真实示范数据的实测，
 * 与具体动作无关（因为全部指标都是尺度无关的）。
 * 保留这个函数是为了将来按动作类型微调时有统一入口。
 */
export function inferShapeConfig(): ShapeConfig {
  return {
    maxRoughness: DEFAULT_MAX_ROUGHNESS,
    maxFlips: DEFAULT_MAX_FLIPS,
    minSpanRatio: DEFAULT_MIN_SPAN_RATIO,
    stuckSpanRatio: DEFAULT_STUCK_SPAN_RATIO,
  };
}

/**
 * 从动作规则里挑出「主导关节」——即动作幅度最大的那个三点角度规则。
 *
 * 为什么要自动挑：
 * 每个动作的驱动关节不同（深蹲看膝、推举看肘、硬拉看髋），
 * 手写一张映射表会随动作库增长而失配。规则里已经有 triple 和
 * targetRange，区间的宽度天然反映「这个关节在动作里动多少」：
 * 深蹲的膝角区间通常 [50,100]（宽 50），而躯干稳定规则往往
 * [160,180]（宽 20）。取最宽的那个即为主导关节。
 *
 * 只考虑 metric 为 angle 的三点规则；vAngle / hDist 是不同维度，跳过。
 *
 * @param rules 动作的全部规则
 * @returns 主导关节的 triple，找不到时返回 null
 */
export function pickDominantTriple(
  rules: readonly { triple: JointPoints; targetRange: [number, number]; metric?: string }[],
): JointPoints | null {
  let best: JointPoints | null = null;
  let bestWidth = -1;

  for (const rule of rules) {
    if (rule.metric && rule.metric !== 'angle') {
      continue;
    }
    // 只有三点规则能算夹角
    const t = rule.triple as JointTriple;
    if (typeof t.a !== 'number' || typeof t.b !== 'number' || typeof t.c !== 'number') {
      continue;
    }
    const width = Math.abs(rule.targetRange[1] - rule.targetRange[0]);
    if (width > bestWidth) {
      bestWidth = width;
      best = rule.triple;
    }
  }

  return best;
}
