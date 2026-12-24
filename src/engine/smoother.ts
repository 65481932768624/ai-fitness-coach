/**
 * LandmarkSmoother —— 关键点指数平滑滤波。
 *
 * 每个关键点的 x/y/z/visibility 独立做指数平滑，抑制骨架抖动。
 * 公式：smoothed = alpha * current + (1 - alpha) * prev
 * alpha 越小越平滑但越滞后；默认 0.4（见 constants/config.ts）。
 */

import { SMOOTH_ALPHA } from '../constants/config';
import type { Landmark } from '../types/pose';

export class LandmarkSmoother {
  private alpha: number;
  private prev: Landmark[] | null = null;

  /**
   * @param alpha 平滑系数，默认 SMOOTH_ALPHA
   */
  constructor(alpha: number = SMOOTH_ALPHA) {
    this.alpha = alpha;
  }

  /**
   * 对一帧关键点做平滑。
   * @param input 原始关键点数组
   * @returns 平滑后的关键点数组（新数组，不修改入参）
   */
  smooth(input: Landmark[]): Landmark[] {
    if (input.length === 0) {
      return input;
    }

    // 首次或长度变化时重置基线
    if (!this.prev || this.prev.length !== input.length) {
      this.prev = input.map((lm) => ({ ...lm }));
      return this.prev.map((lm) => ({ ...lm }));
    }

    const alpha = this.alpha;
    const smoothed: Landmark[] = input.map((cur, i) => {
      const prev = this.prev as Landmark[];
      const p = prev[i];
      return {
        x: alpha * cur.x + (1 - alpha) * p.x,
        y: alpha * cur.y + (1 - alpha) * p.y,
        z: alpha * cur.z + (1 - alpha) * p.z,
        visibility: alpha * cur.visibility + (1 - alpha) * p.visibility,
      };
    });

    this.prev = smoothed.map((lm) => ({ ...lm }));
    return smoothed;
  }

  /** 重置滤波器状态（切换视频源 / 重新开始时调用） */
  reset(): void {
    this.prev = null;
  }

  /** 设置平滑系数 */
  setAlpha(alpha: number): void {
    this.alpha = Math.min(1, Math.max(0.05, alpha));
  }
}

/* ------------------------------------------------------------------ */
/* One-Euro Filter + 遮挡跳变抑制                                     */
/* ------------------------------------------------------------------ */

function smoothingFactor(teSec: number, cutoffHz: number): number {
  const r = 2 * Math.PI * cutoffHz * teSec;
  return r / (r + 1);
}

function expSmooth(alpha: number, x: number, prev: number): number {
  return alpha * x + (1 - alpha) * prev;
}

export interface OneEuroOptions {
  /** 静止时的截止频率（Hz），越小越稳，默认 1.2 */
  minCutoff?: number;
  /** 速度响应斜率，越大快速运动延迟越低，默认 0.02 */
  beta?: number;
  /** 导数滤波截止频率（Hz），默认 1.0 */
  dCutoff?: number;
}

/**
 * OneEuroLandmarkSmoother —— 自适应低通滤波器 + 遮挡跳变拦截。
 *
 * 相比固定 α=0.4 的指数平滑：
 * - 动作缓慢/停顿期自动降噪，关节角更稳；
 * - 快速发力期自动放宽截止频率，几乎零滞后；
 * - 检测到遮挡造成的单帧瞬移（如弯举手腕被哑铃遮挡跳变 91°）时自动衰减异常帧。
 */
export class OneEuroLandmarkSmoother {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  private prevSmoothed: Landmark[] | null = null;
  private prevRaw: Landmark[] | null = null;
  private prevD: Array<{ x: number; y: number; z: number }> | null = null;
  private prevTsMs: number | null = null;

  constructor(opts?: OneEuroOptions) {
    this.minCutoff = opts?.minCutoff ?? 1.2;
    this.beta = opts?.beta ?? 0.02;
    this.dCutoff = opts?.dCutoff ?? 1.0;
  }

  /**
   * 过滤一帧关键点。
   * @param input 原始关键点
   * @param timestampMs 当前帧时间戳（ms）
   * @param opts.is3D 是否为米制 3D worldLandmarks（用于选择合理的跳变阈值）
   */
  smooth(
    input: Landmark[],
    timestampMs: number,
    opts?: { is3D?: boolean },
  ): Landmark[] {
    if (input.length === 0) {
      return input;
    }

    if (
      !this.prevSmoothed ||
      !this.prevRaw ||
      !this.prevD ||
      this.prevTsMs === null ||
      this.prevSmoothed.length !== input.length
    ) {
      this.prevSmoothed = input.map((lm) => ({ ...lm }));
      this.prevRaw = input.map((lm) => ({ ...lm }));
      this.prevD = input.map(() => ({ x: 0, y: 0, z: 0 }));
      this.prevTsMs = timestampMs;
      return this.prevSmoothed.map((lm) => ({ ...lm }));
    }

    const dtMs = Math.max(1, timestampMs - this.prevTsMs);
    const te = dtMs / 1000;
    const is3D = opts?.is3D ?? false;
    // 3D 单帧超过 0.35m 或 2D 超过 0.18 且可见度偏低时视为遮挡跳变；极大幅度瞬移无论可见度都视为单帧毛刺
    const jumpThreshold = is3D ? 0.35 : 0.18;
    const hardJumpThreshold = is3D ? 0.48 : 0.26;
    const scaleFactor = Math.max(1, Math.min(3, te / 0.0333));

    const nextSmoothed: Landmark[] = new Array(input.length);
    const nextRaw: Landmark[] = new Array(input.length);
    const nextD: Array<{ x: number; y: number; z: number }> = new Array(input.length);

    for (let i = 0; i < input.length; i += 1) {
      const cur = input[i];
      const prev = this.prevSmoothed[i];
      const prevR = this.prevRaw[i];
      const pd = this.prevD[i];

      // 2D 模式下仅按 (x, y) 算跳变距离，避免 MediaPipe 噪声极大的 2D z 误触发
      const jumpDist = is3D
        ? Math.hypot(cur.x - prevR.x, cur.y - prevR.y, (cur.z ?? 0) - (prevR.z ?? 0))
        : Math.hypot(cur.x - prevR.x, cur.y - prevR.y);
      const occludedJump =
        (jumpDist > jumpThreshold * scaleFactor && cur.visibility < 0.55) ||
        jumpDist > hardJumpThreshold * scaleFactor;

      const dx = (cur.x - prev.x) / te;
      const dy = (cur.y - prev.y) / te;
      const dz = (cur.z - prev.z) / te;

      const aD = smoothingFactor(te, this.dCutoff);
      // 发生跳变毛刺时不污染导数估计与 prevRaw 锚点
      const edx = occludedJump ? pd.x : expSmooth(aD, dx, pd.x);
      const edy = occludedJump ? pd.y : expSmooth(aD, dy, pd.y);
      const edz = occludedJump ? pd.z : expSmooth(aD, dz, pd.z);
      nextD[i] = { x: edx, y: edy, z: edz };
      nextRaw[i] = occludedJump ? { ...prevR } : { ...cur };

      const cutoffX = this.minCutoff + this.beta * Math.abs(edx);
      const cutoffY = this.minCutoff + this.beta * Math.abs(edy);
      const cutoffZ = this.minCutoff + this.beta * Math.abs(edz);

      const ax = occludedJump ? 0.12 : smoothingFactor(te, cutoffX);
      const ay = occludedJump ? 0.12 : smoothingFactor(te, cutoffY);
      const az = occludedJump ? 0.12 : smoothingFactor(te, cutoffZ);

      // 可见度跌破门控阈值（<0.5）或发生遮挡瞬移时立即下掉，防止平滑把 0.2 抬成 0.55 绕过 ConfidenceGate
      const nextVisibility =
        cur.visibility < 0.5 || occludedJump
          ? cur.visibility
          : expSmooth(0.5, cur.visibility, prev.visibility);

      nextSmoothed[i] = {
        x: expSmooth(ax, cur.x, prev.x),
        y: expSmooth(ay, cur.y, prev.y),
        z: expSmooth(az, cur.z, prev.z),
        visibility: nextVisibility,
      };
    }

    this.prevSmoothed = nextSmoothed.map((lm) => ({ ...lm }));
    this.prevRaw = nextRaw;
    this.prevD = nextD;
    this.prevTsMs = timestampMs;
    return nextSmoothed;
  }

  reset(): void {
    this.prevSmoothed = null;
    this.prevRaw = null;
    this.prevD = null;
    this.prevTsMs = null;
  }
}
