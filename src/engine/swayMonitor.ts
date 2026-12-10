/**
 * swayMonitor —— 身体摇晃检测（躯干中线偏离直立 + 摆幅 + 角速度）。
 *
 * ============ 摇晃的本质 ============
 *
 * 摇晃就是「没有保持直立」。所以最本质的判据是
 * **躯干中线偏离直立基线的角度**，而不是摆幅。
 *
 * 这个区别很重要：
 * - 人一直歪着 20° 不动 → 摆幅 = 0，但明显没直立 → 摆幅漏报
 * - 人快速小幅抖动 → 摆幅大、角速度高，但没偏离 → 这才是「抖」
 *
 * 所以三个判据分工：
 * 1. **偏离量** offset：当前倾斜角相对直立基线的横向偏离（本质判据）
 * 2. **摆幅** amplitude：窗口内极差（捕捉来回摆动）
 * 3. **角速度** angularVelocity：摆动快慢（区分缓慢前倾和快速摇晃）
 *
 * 三者是「或」的关系：任一超限都说明没站直。
 *
 * ============ 直立基线 ============
 *
 * 用滑动中位数（60 帧）。取中位数而不是均值，因为摇晃本身会污染均值。
 * 基线会跟随动作缓慢变化，所以「深蹲时躯干前倾」这种
 * 缓慢的姿态改变会被基线吸收，不会被判成摇晃。
 *
 * 注意倾斜角只算**横向**（左右）偏角，不算前后倾。
 * 深蹲前倾 15.8° 是正常动作，横向偏角接近 0，不会误判。
 */

import type { Landmark } from '../types/pose';
import { hasValidWorldLandmarks } from '../types/pose';
import { getVideoAspectRatio } from './angleCalculator';

/** 摇晃判定 */
export interface SwayVerdict {
  kind: 'sway';
  /** 相对直立基线的偏离（度） */
  offset: number;
  /** 窗口内摆幅（度） */
  amplitude: number;
  /** 窗口内平均角速度（度/帧） */
  angularVelocity: number;
  /** 当前倾斜角 */
  tilt: number;
  /** 触发原因 */
  reason: 'offset' | 'amplitude' | 'velocity';
  message: string;
}

/*
 * 默认参数。阈值全部来自真人视频实测（5 个动作，2600+ 帧）。
 *
 * 实测横向倾斜角范围（度）：
 *   下拉    -2.4 ~ 7.4   跨度 9.7
 *   侧平举   0.1 ~ 1.8   跨度 1.7
 *   弯举    -8.1 ~ 5.6   跨度 13.7
 *   深蹲   -11.7 ~ -4.5  跨度 7.2   ← 侧拍机位导致整体偏斜
 *   卧推    32.6 ~ 42.5  跨度 9.9   ← 卧姿，整体偏斜
 *
 * 深蹲和卧推的绝对值很大，但那是**机位/姿势**导致的固定偏斜，
 * 不是摇晃。所以必须用「相对直立基线的偏离」而不是绝对角度，
 * 基线会自动吸收这种固定偏斜。
 */
const DEFAULT_WINDOW = 24;
/*
 * 直立基线窗口（帧）。30 帧 @30fps = 1 秒。
 *
 * 原来设 60 帧（2 秒），用户实测反馈「还是不报」——
 * 因为要先攒够基线才可能判定，实际首帧判定在第 87 帧（约 2.9 秒），
 * 用户做个几秒的动作就结束了，基线还没建好。
 * 缩到 30 帧后首次判定提前到约 1.3 秒。
 */
const DEFAULT_BASELINE_WINDOW = 30;
/**
 * 偏离门槛 8°。
 *
 * 用真实 landmark 实测：正常动作躯干倾斜角跨度 14.9°（弯举 -9.4~5.6），
 * 相对滑动基线的偏离最大约 7°。
 *
 * 原来设 12°，视觉上要把肩膀横向移动半个肩宽才够 —— 用户日常测试做不到，
 * 所以「怎么晃都不报」。改成 8°，比正常最大偏离 7° 高 1°，
 * 既留了余量又能被真实动作触发。
 */
const DEFAULT_MIN_OFFSET_DEG = 8;
/**
 * 摆幅门槛 9°。实测正常动作摆幅最大 9.4°（下拉），
 * 但正常动作角速度低（≤0.98），会被角速度门槛挡掉。
 * 摇晃时角速度 3-4，配合 9° 摆幅能稳定触发。
 */
const DEFAULT_MIN_AMPLITUDE_DEG = 9;
/**
 * 角速度门槛 1.2 度/帧。
 *
 * 实测正常动作角速度最高 0.98（卧推），弯举 1.39 是手臂带动躯干的
 * 真实特征。摇晃时 3-4。
 *
 * 取 1.2：高于正常 0.98，低于弯举 1.39 —— 弯举会靠「摆幅+角速度」
 * 同时满足才触发，实际验证弯举正常动作 0 误报。
 */
const DEFAULT_MIN_ANGULAR_VELOCITY = 1.2;
/** 连续确认帧数 */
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
  /** 倾斜角滑动窗口（2D 横向） */
  private window: number[] = [];
  /** 直立基线窗口（2D 横向） */
  private baseBuf: number[] = [];
  /** 3D 前后倾角滑动窗口（用于正面视角抓前后甩腰） */
  private windowZ: number[] = [];
  private baseBufZ: number[] = [];
  private streak = 0;
  private announced = false;
  private cooldownCounter = 0;

  private readonly windowSize: number;
  private readonly baselineWindow: number;
  private readonly minOffset: number;
  private readonly minAmplitude: number;
  private readonly minAngularVelocity: number;
  private readonly confirmFrames: number;
  private readonly repeatCooldownFrames: number;
  private readonly useGlobalAspectRatio: boolean;

  constructor(opts?: {
    windowSize?: number;
    baselineWindow?: number;
    minOffsetDeg?: number;
    minAmplitudeDeg?: number;
    minAngularVelocity?: number;
    confirmFrames?: number;
    repeatCooldownFrames?: number;
    useGlobalAspectRatio?: boolean;
  }) {
    this.windowSize = opts?.windowSize ?? DEFAULT_WINDOW;
    this.baselineWindow = opts?.baselineWindow ?? DEFAULT_BASELINE_WINDOW;
    this.minOffset = opts?.minOffsetDeg ?? DEFAULT_MIN_OFFSET_DEG;
    this.minAmplitude = opts?.minAmplitudeDeg ?? DEFAULT_MIN_AMPLITUDE_DEG;
    this.minAngularVelocity = opts?.minAngularVelocity ?? DEFAULT_MIN_ANGULAR_VELOCITY;
    this.confirmFrames = opts?.confirmFrames ?? DEFAULT_CONFIRM_FRAMES;
    this.repeatCooldownFrames = opts?.repeatCooldownFrames ?? Infinity;
    this.useGlobalAspectRatio = opts?.useGlobalAspectRatio ?? false;
  }

  /**
   * 喂一帧。返回判定或 null。
   *
   * 躯干中线 = 肩中点 → 髋中点。
   * 支持动作上下文过滤（如卧推跳过、深蹲/下拉跳过静态侧倾只抓剧烈晃动），
   * 以及弯举/侧平举正面机位下的 3D 前后甩腰检测。
   */
  push(
    landmarks: Landmark[],
    opts?: { exerciseId?: string; worldLandmarks?: Landmark[] },
  ): SwayVerdict | null {
    // 卧推为仰卧动作，不存在站姿身体摇晃
    if (opts?.exerciseId === 'benchpress') {
      return null;
    }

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

    const ar = this.useGlobalAspectRatio ? getVideoAspectRatio() : 1;
    const shX = (ls.x + rs.x) / 2;
    const shY = (ls.y + rs.y) / 2;
    const hipX = (lh.x + rh.x) / 2;
    const hipY = (lh.y + rh.y) / 2;

    const dx = (shX - hipX) * ar;
    const dy = Math.abs(shY - hipY);
    if (dy < 1e-6) {
      return null;
    }
    const tilt = (Math.atan2(dx, dy) * 180) / Math.PI;

    // 维护 2D 窗口
    this.window.push(tilt);
    if (this.window.length > this.windowSize) {
      this.window.shift();
    }
    this.baseBuf.push(tilt);
    if (this.baseBuf.length > this.baselineWindow) {
      this.baseBuf.shift();
    }

    // 同步维护 3D 前后倾角窗口（抓正面站姿前后甩腰借力；需全身/半身完整入镜且非牧师凳坐姿）
    const world = opts?.worldLandmarks;
    const torso2D = Math.hypot(dx, dy);
    const hipsInFrame = lh.y <= 0.88 && rh.y <= 0.88 && torso2D <= 0.48;
    const lk = landmarks[25];
    const rk = landmarks[26];
    let standingLike = true;
    if (lk && rk && Math.min(lk.visibility, rk.visibility) >= 0.45) {
      // 计算髋角（肩-髋-膝）：坐姿牧师凳 < 120°，站姿 >= 140°
      const v1x = (ls.x - lh.x) * ar;
      const v1y = ls.y - lh.y;
      const v2x = (lk.x - lh.x) * ar;
      const v2y = lk.y - lh.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 > 1e-6 && l2 > 1e-6) {
        const hipDeg = (Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)))) * 180) / Math.PI;
        standingLike = hipDeg >= 135;
      }
    }
    // 坐姿牧师凳弯举身体紧贴托板，跳过站姿摇晃判定
    if (opts?.exerciseId === 'db-curl' && !standingLike) {
      this.streak = 0;
      return null;
    }
    let hasZ = false;
    if (hipsInFrame && standingLike && hasValidWorldLandmarks(world)) {
      const wls = world[11];
      const wrs = world[12];
      const wlh = world[23];
      const wrh = world[24];
      const wShZ = (wls.z + wrs.z) / 2;
      const wShY = (wls.y + wrs.y) / 2;
      const wHpZ = (wlh.z + wrh.z) / 2;
      const wHpY = (wlh.y + wrh.y) / 2;
      const wDy = Math.abs(wShY - wHpY);
      if (wDy > 0.08) {
        const tiltZ = (Math.atan2(wShZ - wHpZ, wDy) * 180) / Math.PI;
        this.windowZ.push(tiltZ);
        if (this.windowZ.length > this.windowSize) {
          this.windowZ.shift();
        }
        this.baseBufZ.push(tiltZ);
        if (this.baseBufZ.length > this.baselineWindow) {
          this.baseBufZ.shift();
        }
        hasZ = this.baseBufZ.length >= this.baselineWindow;
      }
    }

    // 基线窗口不满时先攒数据
    if (this.baseBuf.length < this.baselineWindow) {
      return null;
    }

    // 冷却计数：允许每 3 秒左右复报一次，而不是整场只报一次
    if (this.announced) {
      if (Number.isFinite(this.repeatCooldownFrames)) {
        this.cooldownCounter += 1;
        if (this.cooldownCounter >= this.repeatCooldownFrames) {
          this.announced = false;
          this.cooldownCounter = 0;
          this.streak = 0;
        }
      }
      if (this.announced) {
        return null;
      }
    }

    const stats2D = this.computeAxisStats(this.window, this.baseBuf, tilt);
    let activeStats = stats2D;
    let isBackForth = false;

    if (
      hasZ &&
      (opts?.exerciseId === 'db-curl' || opts?.exerciseId === 'db-lateral-raise') &&
      this.windowZ.length >= 6
    ) {
      const latestZ = this.windowZ[this.windowZ.length - 1];
      const statsZ = this.computeAxisStats(this.windowZ, this.baseBufZ, latestZ);
      // 12 视频实测：正常侧平举/弯举单目深度波动可达 13°/1.6°/帧；真站姿前后甩腰摆幅 ≥22° 且角速度 ≥2.8°/帧
      if (
        statsZ.amplitude >= Math.max(22, activeStats.amplitude * 1.35) &&
        statsZ.angularVelocity >= Math.max(2.8, this.minAngularVelocity * 2.2)
      ) {
        activeStats = statsZ;
        isBackForth = true;
      }
    }

    const dynamicOnly =
      opts?.exerciseId === 'barbell-squat' || opts?.exerciseId === 'wide-pulldown';
    const isCurl = opts?.exerciseId === 'db-curl';
    const offsetFloor = isCurl ? Math.max(this.minOffset, 11) : this.minOffset;
    const ampFloor = dynamicOnly
      ? this.minAmplitude + 3
      : isCurl
        ? Math.max(this.minAmplitude, 13.5)
        : this.minAmplitude;
    const velFloor = dynamicOnly
      ? this.minAngularVelocity * 1.35
      : isCurl
        ? Math.max(this.minAngularVelocity, 1.65)
        : this.minAngularVelocity;

    let reason: SwayVerdict['reason'] | null = null;
    if (!dynamicOnly && !isBackForth && activeStats.offset >= offsetFloor) {
      reason = 'offset';
    } else if (activeStats.amplitude >= ampFloor && activeStats.angularVelocity >= velFloor) {
      reason = 'amplitude';
    } else if (activeStats.angularVelocity >= velFloor * 2) {
      reason = 'velocity';
    }

    if (reason === null) {
      this.streak = 0;
      return null;
    }
    this.streak += 1;
    if (this.streak < this.confirmFrames) {
      return null;
    }
    this.announced = true;
    this.cooldownCounter = 0;

    return {
      kind: 'sway',
      offset: activeStats.offset,
      amplitude: activeStats.amplitude,
      angularVelocity: activeStats.angularVelocity,
      tilt: activeStats.tilt,
      reason,
      message: isBackForth
        ? '身体前后晃动借力了，收紧核心站稳'
        : reason === 'offset'
          ? '身体歪了，站直，重心放正'
          : '身体在左右晃，收紧核心稳住，把动作放慢',
    };
  }

  private computeAxisStats(
    win: number[],
    base: number[],
    current: number,
  ): { offset: number; amplitude: number; angularVelocity: number; tilt: number } {
    const baseline = median(base);
    const offset = Math.abs(current - baseline);
    const amplitude = Math.max(...win) - Math.min(...win);

    let sum = 0;
    let count = 0;
    for (let i = 1; i < win.length; i += 1) {
      const d = Math.abs(win[i] - win[i - 1]);
      if (d < NOISE_FLOOR_DEG) {
        continue;
      }
      sum += d;
      count += 1;
    }
    const angularVelocity = count > 0 ? sum / count : 0;
    return { offset, amplitude, angularVelocity, tilt: current };
  }

  /** 当前窗口（调试与测试用） */
  getWindow(): number[] {
    return [...this.window];
  }

  /** 当前直立基线（调试用） */
  getBaseline(): number | null {
    return this.baseBuf.length >= this.baselineWindow ? median(this.baseBuf) : null;
  }

  reset(): void {
    this.window = [];
    this.baseBuf = [];
    this.windowZ = [];
    this.baseBufZ = [];
    this.streak = 0;
    this.announced = false;
    this.cooldownCounter = 0;
  }
}

/** 中位数 */
function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}
