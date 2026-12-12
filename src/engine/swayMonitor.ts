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

/** 适合启用 3D 前后甩腰/前倾后仰检测的站姿上肢动作 */
const STANDING_Z_SWAY_EXERCISES = new Set([
  'db-curl',
  'db-lateral-raise',
  'db-front-raise',
  'cable-front-raise',
  'face-pull',
  'standing-overhead-db-triceps',
  'bar-pushdown',
]);

/**
 * 摇晃监控器。
 *
 * 用法：
 *   const sway = new SwayMonitor();
 *   const verdict = sway.push(landmarks);   // 每帧
 */
export class SwayMonitor {
  /** 倾斜角滑动窗口（2D 横向，含时间戳） */
  private window: Array<{ v: number; t: number }> = [];
  /** 直立基线窗口（2D 横向，含时间戳） */
  private baseBuf: Array<{ v: number; t: number }> = [];
  /** 3D 前后倾角滑动窗口（用于正面/斜45°视角抓前后甩腰与后仰借力） */
  private windowZ: Array<{ v: number; t: number }> = [];
  private baseBufZ: Array<{ v: number; t: number }> = [];
  /** 3D 前后倾角轻量指数平滑状态（压掉单帧深度毛刺，保留真实 0.5-2Hz 前后摇晃） */
  private smoothTiltZ: number | null = null;
  /** 躯干 2D 长度滑动基线（过滤走向/远离手机镜头时的缩放伪 3D 前后倾） */
  private torsoLenBuf: Array<{ v: number; t: number }> = [];
  private streakMs = 0;
  private lastTs = -1;
  private synthClock = 0;
  private announced = false;
  private cooldownUntilMs = 0;

  private readonly windowSize: number;
  private readonly baselineWindow: number;
  private readonly windowSpanMs: number;
  private readonly baselineSpanMs: number;
  private readonly minOffset: number;
  private readonly minAmplitude: number;
  private readonly minAngularVelocity: number;
  private readonly confirmMs: number;
  private readonly repeatCooldownMs: number;
  private readonly useGlobalAspectRatio: boolean;

  constructor(opts?: {
    windowSize?: number;
    baselineWindow?: number;
    minOffsetDeg?: number;
    minAmplitudeDeg?: number;
    minAngularVelocity?: number;
    confirmFrames?: number;
    repeatCooldownFrames?: number;
    repeatCooldownMs?: number;
    useGlobalAspectRatio?: boolean;
  }) {
    this.windowSize = opts?.windowSize ?? DEFAULT_WINDOW;
    this.baselineWindow = opts?.baselineWindow ?? DEFAULT_BASELINE_WINDOW;
    this.windowSpanMs = this.windowSize * 33.333;
    this.baselineSpanMs = this.baselineWindow * 33.333;
    this.minOffset = opts?.minOffsetDeg ?? DEFAULT_MIN_OFFSET_DEG;
    this.minAmplitude = opts?.minAmplitudeDeg ?? DEFAULT_MIN_AMPLITUDE_DEG;
    this.minAngularVelocity = opts?.minAngularVelocity ?? DEFAULT_MIN_ANGULAR_VELOCITY;
    this.confirmMs = (opts?.confirmFrames ?? DEFAULT_CONFIRM_FRAMES) * 33.333;
    this.repeatCooldownMs =
      opts?.repeatCooldownMs ??
      (opts?.repeatCooldownFrames !== undefined
        ? opts.repeatCooldownFrames * 33.333
        : Infinity);
    this.useGlobalAspectRatio = opts?.useGlobalAspectRatio ?? false;
  }

  /**
   * 喂一帧。返回判定或 null。
   *
   * 躯干中线 = 肩中点 → 髋中点。
   * 支持动作上下文过滤（如卧推跳过、深蹲/下拉跳过静态侧倾只抓剧烈晃动）、
   * 物理时间窗归一化（15fps/30fps 一致）、以及弯举/侧平举正面机位下的 3D 前后甩腰检测。
   */
  push(
    landmarks: Landmark[],
    opts?: { exerciseId?: string; worldLandmarks?: Landmark[]; timestampMs?: number },
  ): SwayVerdict | null {
    // 卧推为仰卧动作，不存在站姿身体摇晃
    if (opts?.exerciseId === 'benchpress') {
      return null;
    }

    // 物理时间戳归一化（兼容不传 timestampMs 的历史单测，默认按 30fps ≈ 33.33ms 推进）
    let nowMs: number;
    if (typeof opts?.timestampMs === 'number' && Number.isFinite(opts.timestampMs)) {
      nowMs = opts.timestampMs;
    } else {
      this.synthClock += 33.333;
      nowMs = this.synthClock;
    }
    const dtMs =
      this.lastTs >= 0 ? Math.max(1, Math.min(200, nowMs - this.lastTs)) : 33.333;
    this.lastTs = nowMs;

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

    // 维护 2D 物理时间窗口
    pushTimedVal(this.window, tilt, nowMs, this.windowSize, this.windowSpanMs);
    pushTimedVal(this.baseBuf, tilt, nowMs, this.baselineWindow, this.baselineSpanMs);

    // 同步维护 3D 前后倾角窗口（抓正面站姿前后甩腰借力；需全身/半身完整入镜、非走近/远离镜头、非牧师凳坐姿）
    const world = opts?.worldLandmarks;
    const torso2D = Math.hypot(dx, dy);
    const shWidth2D = Math.hypot((ls.x - rs.x) * ar, ls.y - rs.y);
    pushTimedVal(this.torsoLenBuf, torso2D, nowMs, this.baselineWindow, this.baselineSpanMs);
    const baseTorso2D =
      this.torsoLenBuf.length >= 6 ? median(this.torsoLenBuf.map((p) => p.v)) : torso2D;
    // 走近镜头会使躯干 2D 长度明显放大（> +13%）；而前后仰/前倾只会因透视投影略微缩短躯干（cos 30° ≈ -13.4%），
    // 因此缩短方向放宽到 -25%，防止真实前后大幅摇晃被误当成走近/远离镜头而静默。
    const torsoGrowRatio = baseTorso2D > 0.05 ? (torso2D - baseTorso2D) / baseTorso2D : 0;
    const torsoShrinkRatio = baseTorso2D > 0.05 ? (baseTorso2D - torso2D) / baseTorso2D : 0;
    const isWalkingZoom = torsoGrowRatio > 0.13 || torsoShrinkRatio > 0.25;
    // 兼容手机竖屏「上半身入镜」取景，同时排除贴近画框最底边（y>0.93）深度剧烈跳变的髋点
    const hipsInFrame = lh.y <= 0.93 && rh.y <= 0.93 && torso2D <= 0.62;
    const lk = landmarks[25];
    const rk = landmarks[26];
    let standingLike = true;
    if (
      lk &&
      rk &&
      Math.min(lk.visibility, rk.visibility) >= 0.45 &&
      lk.y <= 0.99 &&
      rk.y <= 0.99
    ) {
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
      this.streakMs = 0;
      return null;
    }

    const minBaseSamples = Math.min(this.baselineWindow, 14);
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
        const rawTiltZ = (Math.atan2(wShZ - wHpZ, wDy) * 180) / Math.PI;
        const tiltZ =
          this.smoothTiltZ === null ? rawTiltZ : this.smoothTiltZ * 0.3 + rawTiltZ * 0.7;
        this.smoothTiltZ = tiltZ;
        pushTimedVal(this.windowZ, tiltZ, nowMs, this.windowSize, this.windowSpanMs);
        pushTimedVal(this.baseBufZ, tiltZ, nowMs, this.baselineWindow, this.baselineSpanMs);
        hasZ =
          this.baseBufZ.length >= minBaseSamples &&
          (this.baseBufZ.length >= this.baselineWindow ||
            nowMs - this.baseBufZ[0].t >= this.baselineSpanMs * 0.75);
      }
    }

    // 基线窗口不满时先攒数据（兼顾低帧率：满时间窗或满帧数任一即可就绪）
    const baseReady =
      this.baseBuf.length >= this.baselineWindow ||
      (this.baseBuf.length >= minBaseSamples &&
        nowMs - this.baseBuf[0].t >= this.baselineSpanMs * 0.75);
    if (!baseReady) {
      return null;
    }

    // 冷却计数：允许按设定冷却时间复报，而不是整场只报一次
    if (this.announced) {
      if (Number.isFinite(this.repeatCooldownMs) && nowMs >= this.cooldownUntilMs) {
        this.announced = false;
        this.streakMs = 0;
      }
      if (this.announced) {
        return null;
      }
    }

    const stats2D = this.computeAxisStats(this.window, this.baseBuf, tilt);
    let activeStats = stats2D;
    let isBackForth = false;

    const isLat = opts?.exerciseId === 'db-lateral-raise';
    const isCurl = opts?.exerciseId === 'db-curl';
    const allowZSway = !opts?.exerciseId || STANDING_Z_SWAY_EXERCISES.has(opts.exerciseId);
    const frontFacingEnough = torso2D > 1e-6 && shWidth2D / torso2D >= 0.38;

    const dynamicOnly =
      opts?.exerciseId === 'barbell-squat' || opts?.exerciseId === 'wide-pulldown';
    const offsetFloor = isCurl
      ? Math.max(this.minOffset, 9.5)
      : isLat
        ? Math.min(this.minOffset, 7.5)
        : this.minOffset;
    const ampFloor = dynamicOnly
      ? this.minAmplitude + 3
      : isCurl
        ? Math.max(this.minAmplitude, 15.2)
        : isLat
          ? Math.min(this.minAmplitude, 8.5)
          : this.minAmplitude;
    const velFloor = dynamicOnly
      ? this.minAngularVelocity * 1.35
      : isCurl
        ? Math.min(this.minAngularVelocity, 1.0)
        : isLat
          ? Math.min(this.minAngularVelocity, 0.9)
          : this.minAngularVelocity;

    let reason: SwayVerdict['reason'] | null = null;
    if (!dynamicOnly && stats2D.offset >= offsetFloor) {
      reason = 'offset';
    } else if (stats2D.amplitude >= ampFloor && stats2D.angularVelocity >= velFloor) {
      reason = 'amplitude';
    } else if (stats2D.angularVelocity >= velFloor * 2) {
      reason = 'velocity';
    }

    if (
      hasZ &&
      !isWalkingZoom &&
      allowZSway &&
      (isLat || !opts?.exerciseId || frontFacingEnough) &&
      this.windowZ.length >= 6
    ) {
      const latestZ = this.windowZ[this.windowZ.length - 1].v;
      const statsZ = this.computeAxisStats(this.windowZ, this.baseBufZ, latestZ);
      // 16 视频实测校准：正常弯举/侧平举因手臂抬起遮挡会产生 10-14° 单目深度漂移与 ≤1.52°/帧噪声；
      // 只有真正的前后大幅摇晃（摆幅 ≥16-17.5° 且角速度 ≥1.55-1.65）或持续后仰/前倾（≥16-17° 持续 ≥260ms）才报警，
      // 避免「稍微动一下就误报前后晃动」。
      const zOffsetThr = isLat ? 16 : 17;
      const zAmpThr = isLat ? 16 : 17.5;
      const zVelThr = isLat ? 1.55 : 1.65;
      const zDynamicHit = statsZ.amplitude >= zAmpThr && statsZ.angularVelocity >= zVelThr;
      const zOffsetHit = !dynamicOnly && statsZ.offset >= zOffsetThr;

      if (zDynamicHit || zOffsetHit) {
        const zDominates2D =
          reason === null ||
          statsZ.amplitude >= stats2D.amplitude * 1.15 ||
          statsZ.offset >= stats2D.offset * 1.2;
        if (zDominates2D) {
          activeStats = statsZ;
          isBackForth = true;
          reason = zDynamicHit ? 'amplitude' : 'offset';
        }
      }
    }

    if (reason === null) {
      this.streakMs = 0;
      return null;
    }
    this.streakMs += dtMs;
    const requiredConfirmMs =
      isBackForth && reason === 'offset' ? Math.max(this.confirmMs, 260) : this.confirmMs;
    if (this.streakMs + 1e-6 < requiredConfirmMs) {
      return null;
    }
    this.announced = true;
    this.cooldownUntilMs = nowMs + this.repeatCooldownMs;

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
          : '身体在晃动借力了，收紧核心稳住',
    };
  }

  private computeAxisStats(
    win: Array<{ v: number; t: number }>,
    base: Array<{ v: number; t: number }>,
    current: number,
  ): { offset: number; amplitude: number; angularVelocity: number; tilt: number } {
    const baseline = median(base.map((p) => p.v));
    const offset = Math.abs(current - baseline);
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of win) {
      if (p.v < minV) minV = p.v;
      if (p.v > maxV) maxV = p.v;
    }
    const amplitude = win.length > 0 ? maxV - minV : 0;

    // 归一化为等效 30fps（33.33ms）的角速度，使 15fps/24fps/30fps 触发阈值完全一致
    let sum = 0;
    let count = 0;
    for (let i = 1; i < win.length; i += 1) {
      const d = Math.abs(win[i].v - win[i - 1].v);
      const dt = Math.max(10, Math.min(200, win[i].t - win[i - 1].t));
      const normD = d * (33.333 / dt);
      if (normD < NOISE_FLOOR_DEG) {
        continue;
      }
      sum += normD;
      count += 1;
    }
    const angularVelocity = count > 0 ? sum / count : 0;
    return { offset, amplitude, angularVelocity, tilt: current };
  }

  /** 当前窗口（调试与测试用） */
  getWindow(): number[] {
    return this.window.map((p) => p.v);
  }

  /** 当前直立基线（调试用） */
  getBaseline(): number | null {
    return this.baseBuf.length >= this.baselineWindow
      ? median(this.baseBuf.map((p) => p.v))
      : null;
  }

  reset(): void {
    this.window = [];
    this.baseBuf = [];
    this.windowZ = [];
    this.baseBufZ = [];
    this.smoothTiltZ = null;
    this.torsoLenBuf = [];
    this.streakMs = 0;
    this.lastTs = -1;
    this.synthClock = 0;
    this.announced = false;
    this.cooldownUntilMs = 0;
  }
}

function pushTimedVal(
  buf: Array<{ v: number; t: number }>,
  v: number,
  t: number,
  maxLen: number,
  maxSpanMs: number,
): void {
  buf.push({ v, t });
  while (buf.length > maxLen || (buf.length > 8 && t - buf[0].t > maxSpanMs)) {
    buf.shift();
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
