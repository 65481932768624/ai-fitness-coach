/**
 * swayMonitor —— 身体摇晃检测（躯干中线摆幅 + 角速度）。
 *
 * ============ 为什么用这两个指标 ============
 *
 * 用户要求：用「躯干中线的左右摆幅」和「角速度」判断。
 *
 * 这两个指标互补：
 *
 * - **摆幅**（amplitude）：窗口内倾斜角的最大摆动范围。
 *   摇晃时身体左右摆，摆幅必然大。但正常动作（如深蹲前倾）
 *   也会产生大摆幅，所以单看摆幅会误报。
 *
 * - **角速度**（angular velocity）：倾斜角每帧变化的速度。
 *   摇晃是**快速**的来回摆，角速度明显高于正常动作的缓慢变化。
 *   但单看角速度会被关键点抖动干扰。
 *
 * 两者结合：既要摆得大，又要摆得快，才是摇晃。
 *
 * ============ 阈值来自实测 ============
 *
 * 真人 5 个视频实测（30 帧窗口）：
 *   动作     摆幅(度) 中位/最大    角速度(度/帧) 中位/p90
 *   下拉      6.8 / 9.4            0.35 / 0.71
 *   侧平举    1.3 / 1.6            0.10 / 0.19
 *   弯举      9.1 / 13.1           0.48 / 0.92
 *   卧推      4.3 / 9.6            0.22 / 0.48
 *   深蹲      4.6 / 7.1            0.24 / 0.51
 *
 * 按用户要求「阈值先调低一点」，便于先观察触发情况：
 *   摆幅门槛 10°（正常最大 13.1°，但角速度会把它挡掉）
 *   角速度门槛 1.2 度/帧（正常 p90 最高 0.92）
 */

import type { Landmark } from '../types/pose';

/** 摇晃判定 */
export interface SwayVerdict {
  kind: 'sway';
  /** 窗口内倾斜角摆幅（度） */
  amplitude: number;
  /** 窗口内平均角速度（度/帧） */
  angularVelocity: number;
  /** 当前倾斜角 */
  tilt: number;
  message: string;
}

/*
 * 默认参数 —— 用户要求「先调低一点」，所以比实测余量更敏感。
 *
 * 窗口 24 帧（约 0.8 秒 @30fps）：足够看出一个来回摆动。
 * 摆幅门槛 10°：正常最大 13.1°（弯举），但弯举角速度只有 0.92，
 *   会被角速度门槛挡掉。
 * 角速度门槛 1.5 度/帧：实测弯举正常动作角速度会到 1.39
 *   （手臂动作带动躯干，是真实数据特征不是噪声），
 *   所以门槛必须高于它。合成摇晃角速度 3.1-4.1，留足余量。
 * 连续确认 3 帧：过滤单帧噪声。
 */
const DEFAULT_WINDOW = 24;
const DEFAULT_MIN_AMPLITUDE_DEG = 10;
const DEFAULT_MIN_ANGULAR_VELOCITY = 1.5;
const DEFAULT_CONFIRM_FRAMES = 3;
/** 忽略小于这个值的帧间变化，关键点抖动不算 */
const NOISE_FLOOR_DEG = 0.3;

/**
 * 摇晃监控器。
 *
 * 用法：
 *   const sway = new SwayMonitor();
 *   const verdict = sway.push(landmarks);   // 每帧
 */
export class SwayMonitor {
  /** 倾斜角序列 */
  private window: number[] = [];
  private streak = 0;
  private announced = false;

  private readonly windowSize: number;
  private readonly minAmplitude: number;
  private readonly minAngularVelocity: number;
  private readonly confirmFrames: number;

  constructor(opts?: {
    windowSize?: number;
    minAmplitudeDeg?: number;
    minAngularVelocity?: number;
    confirmFrames?: number;
  }) {
    this.windowSize = opts?.windowSize ?? DEFAULT_WINDOW;
    this.minAmplitude = opts?.minAmplitudeDeg ?? DEFAULT_MIN_AMPLITUDE_DEG;
    this.minAngularVelocity = opts?.minAngularVelocity ?? DEFAULT_MIN_ANGULAR_VELOCITY;
    this.confirmFrames = opts?.confirmFrames ?? DEFAULT_CONFIRM_FRAMES;
  }

  /**
   * 喂一帧。返回判定或 null。
   *
   * 躯干中线 = 肩中点 → 髋中点。
   * 倾斜角 = 这条线与竖直方向的横向偏角（度）。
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

    const shX = (ls.x + rs.x) / 2;
    const shY = (ls.y + rs.y) / 2;
    const hipX = (lh.x + rh.x) / 2;
    const hipY = (lh.y + rh.y) / 2;

    const dx = shX - hipX;
    const dy = Math.abs(shY - hipY);
    if (dy < 1e-6) {
      return null;
    }
    const tilt = (Math.atan2(dx, dy) * 180) / Math.PI;

    this.window.push(tilt);
    if (this.window.length > this.windowSize) {
      this.window.shift();
    }
    if (this.window.length < this.windowSize) {
      return null;
    }

    // 摆幅：窗口内极差
    const amplitude = Math.max(...this.window) - Math.min(...this.window);

    // 角速度：去掉噪声后的平均帧间变化
    let sum = 0;
    let count = 0;
    for (let i = 1; i < this.window.length; i += 1) {
      const d = Math.abs(this.window[i] - this.window[i - 1]);
      if (d < NOISE_FLOOR_DEG) {
        continue;
      }
      sum += d;
      count += 1;
    }
    const angularVelocity = count > 0 ? sum / count : 0;

    // 两个条件同时满足才算摇晃
    if (amplitude < this.minAmplitude || angularVelocity < this.minAngularVelocity) {
      this.streak = 0;
      return null;
    }
    this.streak += 1;
    if (this.streak < this.confirmFrames) {
      return null;
    }
    if (this.announced) {
      return null;
    }
    this.announced = true;

    return {
      kind: 'sway',
      amplitude,
      angularVelocity,
      tilt,
      message: '身体在左右晃，收紧核心稳住，把动作放慢',
    };
  }

  /** 当前窗口（调试与测试用） */
  getWindow(): number[] {
    return [...this.window];
  }

  reset(): void {
    this.window = [];
    this.streak = 0;
    this.announced = false;
  }
}
