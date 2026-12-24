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
  /** 摇晃方向：前后借力 vs 左右偏移/晃动 */
  direction: 'front-back' | 'left-right';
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
const DEFAULT_WINDOW = 28;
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

/** 仰卧/斜躺/俯地类动作：不存在直立躯干前后左右摇晃 */
const NO_SWAY_EXERCISES = new Set([
  'benchpress',
  'db-press',
  'bb-incline-press',
  'db-incline-press',
  'leg-press',
  'seated-leg-press',
  'floor-leg-raise',
  'ab-wheel',
]);

/** 俯身/深蹲类动作：静态前倾是动作固有姿态，仅抓动态往复晃动与急甩 */
const DYNAMIC_ONLY_SWAY_EXERCISES = new Set([
  'barbell-squat',
  'bulgarian-split-squat',
  'bb-bent-row',
  'bb-reverse-row',
  'db-bent-rear-delt-fly',
  't-bar-wide-row',
]);

/**
 * 摇晃监控器。
 *
 * 用法：
 *   const sway = new SwayMonitor();
 *   const verdict = sway.push(landmarks);   // 每帧
 */
export class SwayMonitor {
  /** 倾斜角滑动窗口（2D 躯干中线，含时间戳） */
  private window: Array<{ v: number; t: number }> = [];
  /** 直立基线窗口（2D 躯干中线，含时间戳） */
  private baseBuf: Array<{ v: number; t: number }> = [];
  /** 肩中点水平平移滑动窗口与基线（捕获整个人左右平移/重心摆动，且髋部出画时依然生效） */
  private shXWin: Array<{ v: number; t: number }> = [];
  private shXBase: Array<{ v: number; t: number }> = [];
  /** 肩宽 2D 滑动基线（用于水平平移尺度归一化与走近/远离镜头滤波） */
  private shWidthBuf: Array<{ v: number; t: number }> = [];
  /** 双肩连线滚转角窗口与基线（捕获歪肩/上半身左右倾斜，且髋部出画时依然生效） */
  private rollWin: Array<{ v: number; t: number }> = [];
  private rollBase: Array<{ v: number; t: number }> = [];
  /** 3D 前后倾角滑动窗口（用于正面/斜45°视角抓前后甩腰与后仰借力） */
  private windowZ: Array<{ v: number; t: number }> = [];
  private baseBufZ: Array<{ v: number; t: number }> = [];
  /** 3D 前后倾角轻量指数平滑状态（压掉单帧深度毛刺，保留真实 0.5-2Hz 前后摇晃） */
  private smoothTiltZ: number | null = null;
  /** 躯干 2D 长度滑动基线（过滤走向/远离手机镜头时的缩放伪 3D 前后倾） */
  private torsoLenBuf: Array<{ v: number; t: number }> = [];
  /** 上一帧 2D 躯干锚点模式，防止双侧↔单侧切换瞬间产生跳变误报 */
  private lastAnchorMode: 'both' | 'left' | 'right' | null = null;
  private lastShMid: { x: number; y: number } | null = null;
  private lastStreakAxis: 'lr' | 'fb' | null = null;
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
    // 仰卧/俯地/靠背蹬腿类动作不存在直立躯干前后左右摇晃
    if (opts?.exerciseId && NO_SWAY_EXERCISES.has(opts.exerciseId)) {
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

    // 双侧肩髋可见时走完整躯干中线；侧拍单侧遮挡回退可见侧；
    // 手机竖屏「上半身入镜」（如侧平举）髋点出画或低置信度时，不再直接 return null，
    // 自动依靠双肩水平平移 + 双肩连线滚转角继续精准捕捉左右摇晃！
    const leftOk = ls.visibility >= 0.5 && lh.visibility >= 0.45;
    const rightOk = rs.visibility >= 0.5 && rh.visibility >= 0.45;
    const bothOk = Math.min(ls.visibility, rs.visibility, lh.visibility, rh.visibility) >= 0.45;
    const hasHips = bothOk || leftOk || rightOk;
    const hasShoulders = ls.visibility >= 0.5 && rs.visibility >= 0.5;
    if (!hasHips && !hasShoulders) {
      return null;
    }

    const ar = this.useGlobalAspectRatio ? getVideoAspectRatio() : 1;
    // 单帧场景切换/人物瞬移检测：避免录屏切镜头或跟踪瞬间跳变导致误报大幅摇晃
    if (hasShoulders) {
      const curShX = (ls.x + rs.x) * 0.5;
      const curShY = (ls.y + rs.y) * 0.5;
      if (this.lastShMid && dtMs <= 120) {
        const jump = Math.hypot((curShX - this.lastShMid.x) * ar, curShY - this.lastShMid.y);
        if (jump > 0.16) {
          this.clearWindows();
          this.lastShMid = { x: curShX, y: curShY };
          return null;
        }
      }
      this.lastShMid = { x: curShX, y: curShY };
    }
    const isLat = opts?.exerciseId === 'db-lateral-raise';
    const isCurl = opts?.exerciseId === 'db-curl';
    const isFrontRaise = opts?.exerciseId === 'db-front-raise';
    // 侧平举真实视频左右倾角跨度仅 1.7°，适度加宽时间窗（1.35s）与基线窗（1.8s），
    // 既能完整包住自然 0.7-1.5Hz 慢速左右摇晃，又防止歪身 0.8s 就被短基线吸走
    const effWinLen = isLat ? Math.max(this.windowSize, 40) : this.windowSize;
    const effWinSpanMs = isLat ? Math.max(this.windowSpanMs, 1350) : this.windowSpanMs;
    const effBaseLen = isLat ? Math.max(this.baselineWindow, 54) : this.baselineWindow;
    const effBaseSpanMs = isLat ? Math.max(this.baselineSpanMs, 1800) : this.baselineSpanMs;
    const minBaseSamples = Math.min(this.baselineWindow, 14);
    const minReadySpanMs = this.baselineSpanMs * 0.75;

    let tilt = 0;
    let torso2D = 0;
    let hasTorso2D = false;
    if (hasHips) {
      let shX: number;
      let shY: number;
      let hipX: number;
      let hipY: number;
      let anchorMode: 'both' | 'left' | 'right';
      if (bothOk) {
        anchorMode = 'both';
        shX = (ls.x + rs.x) / 2;
        shY = (ls.y + rs.y) / 2;
        hipX = (lh.x + rh.x) / 2;
        hipY = (lh.y + rh.y) / 2;
      } else if (leftOk && (!rightOk || ls.visibility + lh.visibility >= rs.visibility + rh.visibility)) {
        anchorMode = 'left';
        shX = ls.x;
        shY = ls.y;
        hipX = lh.x;
        hipY = lh.y;
      } else {
        anchorMode = 'right';
        shX = rs.x;
        shY = rs.y;
        hipX = rh.x;
        hipY = rh.y;
      }

      const dx = (shX - hipX) * ar;
      // 仅接受肩在髋上方且竖直间距 ≥0.06 的合理直立/坐姿躯干，拦截髋点出画误估到肩上方导致 atan2(dx, 0.005)=80° 假摇晃
      const dy = hipY - shY;
      if (dy >= 0.06) {
        tilt = (Math.atan2(dx, dy) * 180) / Math.PI;
        torso2D = Math.hypot(dx, dy);
        hasTorso2D = true;

        // 锚点模式切换（双侧↔单侧遮挡）时平移窗口对齐基准，消除切换阶跃假摇晃
        if (this.lastAnchorMode !== null && this.lastAnchorMode !== anchorMode && this.window.length > 0) {
          const jump = tilt - this.window[this.window.length - 1].v;
          for (const p of this.window) p.v += jump;
          for (const p of this.baseBuf) p.v += jump;
        }
        this.lastAnchorMode = anchorMode;

        // 维护 2D 躯干中线物理时间窗口
        pushTimedVal(this.window, tilt, nowMs, effWinLen, effWinSpanMs);
        pushTimedVal(this.baseBuf, tilt, nowMs, effBaseLen, effBaseSpanMs);
      }
    }

    // 同步维护双肩水平平移与双肩连线滚转角（支持整个人左右重心摆动 + 手机竖屏半身髋出画）
    const shWidth2D = hasShoulders ? Math.hypot((ls.x - rs.x) * ar, ls.y - rs.y) : 0;
    const shHorizSpan = hasShoulders ? Math.abs(rs.x - ls.x) * ar : 0;
    let shZooming = false;
    let baseShWidth = shWidth2D;
    let hasShiftSignal = false;
    let hasRollSignal = false;
    if (hasShoulders && shWidth2D >= 0.06) {
      pushTimedVal(this.shWidthBuf, shWidth2D, nowMs, effBaseLen, effBaseSpanMs);
      baseShWidth =
        this.shWidthBuf.length >= 6 ? median(this.shWidthBuf.map((p) => p.v)) : shWidth2D;
      shZooming =
        baseShWidth > 0.05 && Math.abs(shWidth2D - baseShWidth) / baseShWidth > 0.16;

      // 仅在正面/斜前方（双肩水平张开足够宽）追踪水平平移与双肩滚转
      if (shHorizSpan >= 0.06) {
        const shMidX = (ls.x + rs.x) / 2;
        pushTimedVal(this.shXWin, shMidX, nowMs, effWinLen, effWinSpanMs);
        pushTimedVal(this.shXBase, shMidX, nowMs, effBaseLen, effBaseSpanMs);
        hasShiftSignal =
          this.shXBase.length >= minBaseSamples &&
          (this.shXBase.length >= this.baselineWindow ||
            nowMs - this.shXBase[0].t >= minReadySpanMs);

        // 双肩滚转角（度）：用正方向 Δx 归一化，左右肩一高一低即体现真实上身侧倾角
        const rollDx = Math.max(Math.abs(rs.x - ls.x) * ar, 1e-4);
        const rollDy = (rs.x >= ls.x ? rs.y - ls.y : ls.y - rs.y);
        const rollDeg = (Math.atan2(rollDy, rollDx) * 180) / Math.PI;
        pushTimedVal(this.rollWin, rollDeg, nowMs, effWinLen, effWinSpanMs);
        pushTimedVal(this.rollBase, rollDeg, nowMs, effBaseLen, effBaseSpanMs);
        hasRollSignal =
          this.rollBase.length >= minBaseSamples &&
          (this.rollBase.length >= this.baselineWindow ||
            nowMs - this.rollBase[0].t >= minReadySpanMs);
      }
    }

    // 同步维护 3D 前后倾角窗口（抓正面/斜45° 站姿及坐姿前后甩腰借力，过滤走近/远离镜头的缩放伪信号）
    const world = opts?.worldLandmarks;
    if (hasTorso2D) {
      pushTimedVal(this.torsoLenBuf, torso2D, nowMs, effBaseLen, effBaseSpanMs);
    }
    const baseTorso2D =
      this.torsoLenBuf.length >= 6 ? median(this.torsoLenBuf.map((p) => p.v)) : torso2D;
    // 走近镜头会使躯干 2D 长度明显放大（> +13%）；而前后仰/前倾只会因透视投影略微缩短躯干（cos 30° ≈ -13.4%），
    // 因此缩短方向放宽到 -25%，防止真实前后大幅摇晃被误当成走近/远离镜头而静默。
    const torsoGrowRatio = baseTorso2D > 0.05 ? (torso2D - baseTorso2D) / baseTorso2D : 0;
    const torsoShrinkRatio = baseTorso2D > 0.05 ? (baseTorso2D - torso2D) / baseTorso2D : 0;
    const isWalkingZoom =
      (hasTorso2D && (torsoGrowRatio > 0.13 || torsoShrinkRatio > 0.25)) || shZooming;
    // 兼容手机竖屏「上半身入镜」与坐姿取景（髋点常在画面底部 y=0.88-0.98），仅排除完全出画失真的髋点
    const hipsInFrame =
      hasTorso2D && Math.min(lh.y, rh.y) <= 0.98 && Math.max(lh.y, rh.y) <= 1.05 && torso2D <= 0.75;

    let hasZ = false;
    if (hipsInFrame && hasValidWorldLandmarks(world)) {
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
          this.smoothTiltZ === null ? rawTiltZ : this.smoothTiltZ * 0.25 + rawTiltZ * 0.75;
        this.smoothTiltZ = tiltZ;
        pushTimedVal(this.windowZ, tiltZ, nowMs, this.windowSize, this.windowSpanMs);
        pushTimedVal(this.baseBufZ, tiltZ, nowMs, this.baselineWindow, this.baselineSpanMs);
        hasZ =
          this.baseBufZ.length >= minBaseSamples &&
          (this.baseBufZ.length >= this.baselineWindow ||
            nowMs - this.baseBufZ[0].t >= minReadySpanMs);
      }
    }

    // 基线窗口不满时先攒数据（躯干中线或双肩通道任一就绪即可开始保护）
    const torsoBaseReady =
      hasTorso2D &&
      (this.baseBuf.length >= this.baselineWindow ||
        (this.baseBuf.length >= minBaseSamples && nowMs - this.baseBuf[0].t >= minReadySpanMs));
    if (!torsoBaseReady && !hasShiftSignal && !hasRollSignal) {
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

    const stats2D = torsoBaseReady
      ? this.computeAxisStats(this.window, this.baseBuf, tilt, true)
      : { offset: 0, amplitude: 0, angularVelocity: 0, tilt: 0, activeSteps: 0 };
    let activeStats = stats2D;
    let isBackForth = false;

    // 除仰卧/俯地类外，全部站姿与坐姿动作均启用 3D 前后摇晃检测（正面与斜45°均可抓）
    const allowZSway = !opts?.exerciseId || !NO_SWAY_EXERCISES.has(opts.exerciseId);
    const frontFacingEnough =
      (hasTorso2D && torso2D > 1e-6 && shWidth2D / torso2D >= 0.26) ||
      (!hasTorso2D && shHorizSpan >= 0.08);
    const isPureSideView = hasTorso2D && torso2D > 1e-6 && shWidth2D / torso2D < 0.26;

    const dynamicOnly = Boolean(
      opts?.exerciseId && DYNAMIC_ONLY_SWAY_EXERCISES.has(opts.exerciseId),
    );
    const offsetFloor = isCurl
      ? Math.max(this.minOffset, 8.5)
      : isLat
        ? Math.min(this.minOffset, 5.8)
        : this.minOffset;
    const ampFloor = dynamicOnly
      ? this.minAmplitude + 3
      : isCurl
        ? Math.max(this.minAmplitude, 12.0)
        : isLat
          ? Math.min(this.minAmplitude, 6.8)
          : this.minAmplitude;
    const velFloor = dynamicOnly
      ? this.minAngularVelocity * 1.3
      : isCurl
        ? Math.min(this.minAngularVelocity, 0.95)
        : isLat
          ? Math.min(this.minAngularVelocity, 0.45)
          : this.minAngularVelocity;

    let reason: SwayVerdict['reason'] | null = null;
    if (torsoBaseReady && !isWalkingZoom) {
      if (!dynamicOnly && stats2D.offset >= offsetFloor) {
        reason = 'offset';
      } else if (stats2D.amplitude >= ampFloor && stats2D.angularVelocity >= velFloor) {
        reason = 'amplitude';
      } else if (
        stats2D.angularVelocity >= velFloor * 2 &&
        stats2D.amplitude >= ampFloor * 0.6 &&
        stats2D.activeSteps >= 4
      ) {
        reason = 'velocity';
      }
    }
    // 纯侧面机位下，2D 水平位移直接反映躯干前后倾/前后晃动
    if (reason !== null && isPureSideView) {
      isBackForth = true;
    }

    // 通道 2 & 3（正面/斜前方专用）：整个人左右重心平移 + 双肩连线倾斜
    // 解决手机竖屏半身取景髋点出画或髋肩同步平移导致「怎么左右晃都不报」的致命盲区
    if (!isPureSideView && !isWalkingZoom && frontFacingEnough) {
      // 通道 2：双肩中点水平平移（按肩宽归一化，100% 免疫镜头远近缩放）
      if (hasShiftSignal && baseShWidth > 0.05 && this.shXWin.length >= 6) {
        const latestX = this.shXWin[this.shXWin.length - 1].v;
        const shiftScale = (ar / baseShWidth) * 45;
        const rawShift = this.computeAxisStats(
          this.shXWin,
          this.shXBase,
          latestX,
          true,
          NOISE_FLOOR_DEG / Math.max(shiftScale, 1),
        );
        const shiftStats = {
          offset: rawShift.offset * shiftScale,
          amplitude: rawShift.amplitude * shiftScale,
          angularVelocity: rawShift.angularVelocity * shiftScale,
          tilt: (latestX - median(this.shXBase.map((p) => p.v))) * shiftScale,
          activeSteps: rawShift.activeSteps,
        };
        const shiftAmpThr = dynamicOnly ? 13.0 : isLat ? 8.0 : 12.0;
        const shiftVelThr = dynamicOnly ? 0.85 : isLat ? 0.42 : 0.65;
        const shiftOffsetThr = isLat ? 10.5 : 12.5;
        let shiftReason: SwayVerdict['reason'] | null = null;
        if (shiftStats.amplitude >= shiftAmpThr && shiftStats.angularVelocity >= shiftVelThr) {
          shiftReason = 'amplitude';
        } else if (!dynamicOnly && shiftStats.offset >= shiftOffsetThr) {
          shiftReason = 'offset';
        }
        if (
          shiftReason !== null &&
          (reason === null || shiftStats.amplitude > activeStats.amplitude)
        ) {
          activeStats = shiftStats;
          reason = shiftReason;
          isBackForth = false;
        }
      }

      // 通道 3：双肩连线滚转角（左右歪肩/上身左右倾斜，髋部出画时与躯干侧倾等价）
      if (hasRollSignal && this.rollWin.length >= 6) {
        const latestRoll = this.rollWin[this.rollWin.length - 1].v;
        const rollStats = this.computeAxisStats(this.rollWin, this.rollBase, latestRoll, true);
        const rollOffsetThr = isLat ? 7.5 : 9.5;
        const rollAmpThr = dynamicOnly ? 12.5 : isLat ? 8.5 : 10.5;
        const rollVelThr = dynamicOnly ? 0.9 : isLat ? 0.45 : 0.65;
        let rollReason: SwayVerdict['reason'] | null = null;
        if (!dynamicOnly && rollStats.offset >= rollOffsetThr) {
          rollReason = 'offset';
        } else if (rollStats.amplitude >= rollAmpThr && rollStats.angularVelocity >= rollVelThr) {
          rollReason = 'amplitude';
        }
        if (
          rollReason !== null &&
          (reason === null || rollStats.offset > activeStats.offset)
        ) {
          activeStats = rollStats;
          reason = rollReason;
          isBackForth = false;
        }
      }
    }

    if (
      hasZ &&
      !isWalkingZoom &&
      allowZSway &&
      (isLat || !opts?.exerciseId || frontFacingEnough) &&
      this.windowZ.length >= 6
    ) {
      const latestZ = this.windowZ[this.windowZ.length - 1].v;
      const statsZ = this.computeAxisStats(this.windowZ, this.baseBufZ, latestZ, true);
      // 兼顾灵敏度与抗误报：
      // - 正常呼吸/手臂遮挡引起的慢速 ±7° 起伏（角速度 ~0.85°/帧）与 2 帧 13° 深度毛刺 0 误报；
      // - 真实前后借力晃动（摆幅 ≥13.5-14.5° 且角速度 ≥1.1-1.2°/帧）或持续前倾/后仰（≥13.5-14° 持续 ≥220ms）稳定检出。
      // 前平举双臂直指向镜头会诱发 ~14–16° 单目 3D 肩深度伪偏移，适度提高该动作的 Z 轴门槛
      const zOffsetThr = isFrontRaise ? 20.5 : isLat ? 13.5 : 14.0;
      const zAmpThr = isFrontRaise ? 21.5 : dynamicOnly ? 16.5 : isLat ? 13.5 : 14.5;
      const zVelThr = dynamicOnly ? 1.45 : isLat ? 1.1 : 1.2;
      const zDynamicHit = statsZ.amplitude >= zAmpThr && statsZ.angularVelocity >= zVelThr;
      const zOffsetHit = !dynamicOnly && statsZ.offset >= zOffsetThr;

      if (zDynamicHit || zOffsetHit) {
        // 已经检出明确的 2D 左右摇晃时，提高 Z 轴覆盖门槛（1.8×），防止单目深度噪声劫持左右摇晃
        const zDominates2D =
          reason === null ||
          (statsZ.amplitude >= activeStats.amplitude * 1.8 &&
            statsZ.offset >= activeStats.offset * 1.6);
        if (zDominates2D) {
          activeStats = statsZ;
          isBackForth = true;
          reason = zDynamicHit ? 'amplitude' : 'offset';
        }
      }
    }

    if (reason === null) {
      this.streakMs = 0;
      this.lastStreakAxis = null;
      return null;
    }
    const axis: 'lr' | 'fb' = isBackForth ? 'fb' : 'lr';
    if (this.lastStreakAxis !== null && this.lastStreakAxis !== axis) {
      this.streakMs = 0;
    }
    this.lastStreakAxis = axis;
    this.streakMs += dtMs;
    const requiredConfirmMs =
      isBackForth && reason === 'offset' ? Math.max(this.confirmMs, 220) : this.confirmMs;
    if (this.streakMs + 1e-6 < requiredConfirmMs) {
      return null;
    }
    this.announced = true;
    this.cooldownUntilMs = nowMs + this.repeatCooldownMs;

    return {
      kind: 'sway',
      direction: isBackForth ? 'front-back' : 'left-right',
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
    robustTrim = false,
    noiseFloor = NOISE_FLOOR_DEG,
  ): { offset: number; amplitude: number; angularVelocity: number; tilt: number; activeSteps: number } {
    const baseline = median(base.map((p) => p.v));
    const offset = Math.abs(current - baseline);
    let amplitude = 0;
    if (win.length > 0) {
      if (robustTrim && win.length >= 12) {
        // 3D 单目深度偶发 1-2 帧毛刺（如手臂短瞬遮挡）：裁掉窗口两端各 2 个极值后再算真实摆幅，
        // 既彻底免疫 2 帧深度毛刺，又完全保留真实持续前后摇晃的幅值。
        const sorted = win.map((p) => p.v).sort((a, b) => a - b);
        const trim = Math.min(2, Math.floor(sorted.length / 6));
        amplitude = sorted[sorted.length - 1 - trim] - sorted[trim];
      } else {
        let minV = Infinity;
        let maxV = -Infinity;
        for (const p of win) {
          if (p.v < minV) minV = p.v;
          if (p.v > maxV) maxV = p.v;
        }
        amplitude = maxV - minV;
      }
    }

    // 归一化为等效 30fps（33.33ms）的角速度，使 15fps/24fps/30fps 触发阈值完全一致
    const steps: number[] = [];
    for (let i = 1; i < win.length; i += 1) {
      const d = Math.abs(win[i].v - win[i - 1].v);
      const dt = Math.max(10, Math.min(200, win[i].t - win[i - 1].t));
      const normD = d * (33.333 / dt);
      if (normD < noiseFloor) {
        continue;
      }
      steps.push(normD);
    }
    let angularVelocity = 0;
    if (steps.length > 0) {
      if (robustTrim && steps.length >= 8) {
        steps.sort((a, b) => a - b);
        const keep = steps.length - 2;
        let sum = 0;
        for (let i = 0; i < keep; i += 1) sum += steps[i];
        angularVelocity = sum / keep;
      } else {
        let sum = 0;
        for (const s of steps) sum += s;
        angularVelocity = sum / steps.length;
      }
    }
    return { offset, amplitude, angularVelocity, tilt: current, activeSteps: steps.length };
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

  private clearWindows(): void {
    this.window = [];
    this.baseBuf = [];
    this.shXWin = [];
    this.shXBase = [];
    this.shWidthBuf = [];
    this.rollWin = [];
    this.rollBase = [];
    this.windowZ = [];
    this.baseBufZ = [];
    this.smoothTiltZ = null;
    this.torsoLenBuf = [];
    this.lastAnchorMode = null;
    this.lastStreakAxis = null;
    this.streakMs = 0;
  }

  reset(): void {
    this.clearWindows();
    this.lastShMid = null;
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
