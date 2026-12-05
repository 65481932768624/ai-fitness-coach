/**
 * swayMonitor —— 身体摇晃检测（左右方向）。
 *
 * ============ 为什么之前测不出来 ============
 *
 * 试过两种方案都失败：
 *
 * 1. **vAngle 单点阈值**（躯干前倾角）
 *    实测五动作躯干倾角：下拉 0.0–5.7°、侧平举 4.0–6.5°、
 *    弯举 0.0–8.4°、深蹲 6.8–15.8°。
 *    正常动作本身就落在这个范围，设任何阈值都会误报或漏报。
 *
 * 2. **肩-髋相对距离**（垂直方向）
 *    这个量只能反映上下压缩，左右晃时肩和髋一起移动、距离不变，
 *    所以对左右摇晃完全不敏感（实测正常和摇晃数值一模一样）。
 *
 * ============ 现在的方案 ============
 *
 * 用「躯干左右倾斜角」：肩中点与髋中点连线的横向偏角。
 * 身体站直时接近 0°，往左歪是负、往右歪是正。
 * 摇晃 = 这个角度在正负之间反复摆动。
 *
 * 实测（30 帧窗口的换向次数）：
 *   下拉   0/0/1/3      (min/p50/p90/max)
 *   侧平举 0/0/0/0
 *   弯举   1/3/5/6
 *   深蹲   0/0/1/1
 *   卧推   0/1/2/5      （卧姿，躯干本身有倾角）
 *
 * 正常动作最多 6 次，所以门槛取 14（2 倍余量），
 * 真摇晃时来回摆会远超这个数。
 */

import type { Landmark } from '../types/pose';

/** 摇晃判定结果 */
export interface SwayVerdict {
  kind: 'sway';
  /** 窗口内换向次数 */
  flips: number;
  /** 窗口内倾斜角极差（度） */
  spanDeg: number;
  message: string;
}

/*
 * 默认参数（来自真人视频实测 + 叠加模拟摇晃标定）
 *
 * 标定方法：拿 5 个真人视频的躯干倾斜角序列，
 * 一组用原始数据（正常动作），一组叠加 ±8.5° 正弦摆动（模拟摇晃），
 * 比较两者在 30 帧窗口内的换向次数：
 *
 *   动作      正常 flips(中位/最大)   摇晃 flips(中位/最大)
 *   下拉        0 / 3                 8 / 9
 *   侧平举      0 / 0                 8 / 8
 *   弯举        3 / 6                 8 / 9
 *   卧推        1 / 5                 8 / 8
 *   深蹲        0 / 1                 8 / 8
 *
 * 正常最多 6，摇晃最少 8。门槛取 8（达到或超过才报）。
 *
 * 为什么不用「倾斜角极差」做第二判据：
 * 实测侧平举摇晃时极差只有 9.7°，而弯举正常动作极差就有 13.1°，
 * 两者重叠，加了反而会让侧平举的摇晃永远测不出来。
 * 所以只用 flips 单一判据。
 */
const DEFAULT_WINDOW = 30;
const DEFAULT_MAX_FLIPS = 8;
/** 至少 20 帧才判定，避免开场误判 */
const DEFAULT_MIN_SAMPLES = 20;
/** 忽略小于 0.5° 的变化，关键点抖动不算换向 */
const FLIP_THRESHOLD_DEG = 0.5;

/**
 * 摇晃监控器。
 *
 * 用法：
 *   const sway = new SwayMonitor();
 *   const verdict = sway.push(landmarks);   // 每帧
 *   if (verdict) speak(verdict.message);
 */
export class SwayMonitor {
  /** 躯干倾斜角序列 */
  private window: number[] = [];
  private announced = false;
  private readonly windowSize: number;
  private readonly maxFlips: number;
  private readonly minSamples: number;

  constructor(opts?: {
    windowSize?: number;
    maxFlips?: number;
    minSamples?: number;
  }) {
    this.windowSize = opts?.windowSize ?? DEFAULT_WINDOW;
    this.maxFlips = opts?.maxFlips ?? DEFAULT_MAX_FLIPS;
    this.minSamples = opts?.minSamples ?? DEFAULT_MIN_SAMPLES;
  }

  /**
   * 喂一帧，返回判定或 null。
   */
  push(landmarks: Landmark[]): SwayVerdict | null {
    if (landmarks.length < 33) {
      return null;
    }
    const ls = landmarks[11];
    const rs = landmarks[12];
    const lh = landmarks[23];
    const rh = landmarks[24];
    if (!ls || !rs || !lh || !rh) {
      return null;
    }
    const vis = Math.min(ls.visibility, rs.visibility, lh.visibility, rh.visibility);
    if (vis < 0.5) {
      return null;
    }

    // 肩中点与髋中点
    const shX = (ls.x + rs.x) / 2;
    const shY = (ls.y + rs.y) / 2;
    const hipX = (lh.x + rh.x) / 2;
    const hipY = (lh.y + rh.y) / 2;

    const dx = shX - hipX;
    const dy = Math.abs(shY - hipY);
    if (dy < 1e-6) {
      return null;
    }
    // 横向偏角（度）：站直时接近 0，往右歪为正
    const tilt = (Math.atan2(dx, dy) * 180) / Math.PI;

    this.window.push(tilt);
    if (this.window.length > this.windowSize) {
      this.window.shift();
    }
    if (this.window.length < this.minSamples) {
      return null;
    }

    const flips = countFlips(this.window);
    const spanDeg = Math.max(...this.window) - Math.min(...this.window);

    /*
     * 只用 flips 判定。spanDeg 仍返回，但只作诊断信息，不参与判定。
     * 原因见文件头：极差在「侧平举摇晃」和「弯举正常」之间有重叠。
     */
    if (flips < this.maxFlips) {
      return null;
    }
    if (this.announced) {
      return null;
    }
    this.announced = true;
    return {
      kind: 'sway',
      flips,
      spanDeg,
      message: '身体在左右晃，收紧核心稳住，把动作放慢',
    };
  }

  /** 当前窗口（调试与测试用） */
  getWindow(): number[] {
    return [...this.window];
  }

  /** 清空状态 */
  reset(): void {
    this.window = [];
    this.announced = false;
  }
}

/**
 * 数一阶差分的符号反转次数。
 *
 * 正常动作躯干单向倾斜（蹲下前倾、站起回正），换向少。
 * 摇晃时左右来回摆，符号频繁反转。
 */
function countFlips(values: number[]): number {
  if (values.length < 3) {
    return 0;
  }
  let flips = 0;
  let prevSign = 0;
  for (let i = 1; i < values.length; i += 1) {
    const d = values[i] - values[i - 1];
    // 小于 0.5° 的变化视为噪声，否则关键点抖动会被当成换向
    if (Math.abs(d) < FLIP_THRESHOLD_DEG) {
      continue;
    }
    const sign = d > 0 ? 1 : -1;
    if (prevSign !== 0 && sign !== prevSign) {
      flips += 1;
    }
    prevSign = sign;
  }
  return flips;
}
