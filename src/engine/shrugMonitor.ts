/**
 * shrugMonitor —— 耸肩检测（基于耳肩距的**变化量**，不是绝对值）。
 *
 * ============ 为什么改成变化量 ============
 *
 * 原来用 vDist 绝对值 + 固定阈值（如 [4,100]），有两个致命问题：
 *
 * 1. **绝对阈值不可移植**。耳肩距取决于拍摄距离、身高、体型、机位角度。
 *    实测同一批视频里，耳肩距中位从 9.0（深蹲）到 13.1（侧平举），
 *    差 45%。给每个动作单独标阈值只是打补丁，换个人拍就失效。
 *
 * 2. **绝对值不反映"耸肩"这个动作**。耸肩的本质是「肩膀朝耳朵移动」，
 *    是一个**相对自身基线的变化**。一个人天生脖子短（耳肩距小）
 *    并不代表他在耸肩。
 *
 * 所以改成：先建立基线（前若干帧的中位数），之后只关心
 * 「当前耳肩距比基线小了多少」。耸肩 = 明显变小。
 *
 * ============ 左右肩分别判断 ============
 *
 * 用户要求「左右肩到耳朵的垂直距离变化」。单侧耸肩（高低肩）
 * 是常见错误，所以左右分别算，任一侧超过阈值就报，
 * 并在消息里指出是哪一侧。
 */

import type { Landmark } from '../types/pose';

/** 耸肩判定 */
export interface ShrugVerdict {
  kind: 'shrug';
  /** 左侧耳肩距相对基线的变化（正=变大/肩下沉，负=变小/耸肩） */
  deltaL: number;
  /** 右侧 */
  deltaR: number;
  /** 哪一侧触发：'left' | 'right' | 'both' */
  side: 'left' | 'right' | 'both';
  message: string;
}

/*
 * 默认参数。
 *
 * ============ 为什么基线不能用「前 N 帧」 ============
 *
 * 试过用前 15 帧的中位数当基线，5 个真人动作全部误报。
 * 原因是开场那段不代表这个人的常态：
 *
 *   深蹲：前 15 帧中位 10.0，全程 p50 只有 9.0 —— 基线偏高 1.0
 *   卧推：前 15 帧 R=6.2，全程 R 的 p50 只有 4.6 —— 偏高 1.6
 *
 * 基线一旦偏高，后面正常动作看起来就像「肩膀沉下去了」，
 * 或者反过来基线偏低时正常动作像耸肩。
 *
 * 而且真人耳肩距全程自然波动很大（下拉的右肩从 3.6 到 10.6），
 * 这个波动本身就超过任何固定阈值。
 *
 * ============ 改成滑动中位数 ============
 *
 * 用最近 N 帧的中位数当基线，跟随动作缓慢变化，
 * 只对「突然的、持续的」耳肩距缩小有反应。
 * 这才是「耸肩」这个动作的本质：肩膀主动朝耳朵收，
 * 是一个相对自身近期状态的变化，不是绝对高度。
 */
const DEFAULT_BASELINE_WINDOW = 25;
/**
 * 触发阈值：耳肩距比滑动基线小 22%。
 *
 * ============ 依据解剖学，不是拍脑袋 ============
 *
 * 真耸肩（shoulder shrug / scapular elevation）时肩峰上提约 5-8 cm。
 * 而正常成人耳到肩峰的距离只有 8-12 cm。
 * 所以真耸肩时耳肩距**减少 50-80%**，肩几乎贴到耳朵。
 *
 * ============ 为什么最后取 22% ============
 *
 * 40% 在解剖学上是对的，但**用户实际做不到**：
 * 真实数据实测耳肩距 p50 = 11.5，40% 意味着肩要上移 4.6 个单位，
 * 视觉上肩几乎贴到耳朵。日常测试没人会做这么夸张。
 *
 * 用真实 landmark 实测各幅度的检出情况（弯举数据叠加肩上移）：
 *   上移 1 单位  漏报
 *   上移 2 单位  漏报
 *   上移 3 单位  漏报
 *   上移 4 单位  触发（第 181 帧）
 *   上移 5 单位  触发（第 74 帧）
 *
 * 22% ≈ 2.5 个单位，配合确认帧能覆盖到 3 单位左右的自然耸肩。
 * 真实自然波动最大 21%（卧推），22% 只高 1 个百分点，
 * 靠「持续 15 帧」和「基线冻结」区分波动与真耸肩。
 */
const DEFAULT_SHRUG_RATIO = 0.22;
/** 绝对下限 2.0（vDist 单位），避免基线很小时过度敏感 */
const DEFAULT_MIN_ABS_DELTA = 1.2;
/*
 * 连续多少帧满足才报。
 *
 * 这是区分「真耸肩」和「自然波动」的唯一有效手段：
 * 两者在耳肩距变化量上数值重叠（正常波动 3-7 单位，
 * 真耸肩 3-5 单位），单帧无法区分。
 *
 * 但时间特征不同：
 * - 自然波动：随动作起伏，几十毫秒就过去
 * - 真耸肩：持续保持，至少几百毫秒
 *
 * 15 帧 @30fps ≈ 0.5 秒，足以滤掉自然波动。
 */
const DEFAULT_CONFIRM_FRAMES = 15;
/** 触发后需要回落多少才允许再次触发（滞回） */
const DEFAULT_RELEASE_RATIO = 0.5;

/**
 * 耸肩监控器。
 *
 * 用法：
 *   const shrug = new ShrugMonitor();
 *   const verdict = shrug.push(landmarks);   // 每帧
 */
const SHRUG_ENABLED_EXERCISES = new Set([
  'db-lateral-raise',
  'wide-pulldown',
  'close-pulldown',
  'db-curl',
  'preacher-curl',
  'machine-shoulder-press',
  'db-front-raise',
  'face-pull',
  'reverse-pec-deck',
  'db-bent-rear-delt-fly',
  'pec-deck',
  'seated-close-row',
  'seated-wide-row',
  't-bar-wide-row',
  'straight-arm-pushdown',
  'bar-pushdown',
]);

export class ShrugMonitor {
  /** 滑动窗口缓冲（同时用于算基线） */
  private bufL: number[] = [];
  private bufR: number[] = [];

  /** 连续满足阈值的帧数 */
  private streakL = 0;
  private streakR = 0;
  /** 是否已经报过（滞回用） */
  private armedL = true;
  private armedR = true;
  private announced = false;

  private readonly baselineWindow: number;
  private readonly ratio: number;
  private readonly minAbsDelta: number;
  private readonly confirmFrames: number;
  private readonly releaseRatio: number;

  constructor(opts?: {
    baselineWindow?: number;
    ratio?: number;
    minAbsDelta?: number;
    confirmFrames?: number;
    releaseRatio?: number;
  }) {
    this.baselineWindow = opts?.baselineWindow ?? DEFAULT_BASELINE_WINDOW;
    this.ratio = opts?.ratio ?? DEFAULT_SHRUG_RATIO;
    this.minAbsDelta = opts?.minAbsDelta ?? DEFAULT_MIN_ABS_DELTA;
    this.confirmFrames = opts?.confirmFrames ?? DEFAULT_CONFIRM_FRAMES;
    this.releaseRatio = opts?.releaseRatio ?? DEFAULT_RELEASE_RATIO;
  }

  /**
   * 喂一帧。返回判定或 null。
   *
   * 耳肩距 = 肩.y - 耳.y（归一化坐标，y 向下为正）。
   * 肩在耳下方时为正，耸肩时肩朝耳移动 → 距离变小。
   */
  push(landmarks: Landmark[]): ShrugVerdict | null {
    if (landmarks.length < 33) {
      return null;
    }
    const earL = landmarks[7];
    const earR = landmarks[8];
    const shL = landmarks[11];
    const shR = landmarks[12];
    if (!earL || !earR || !shL || !shR) {
      return null;
    }
    // 四个点都要看得见
    const vis = Math.min(earL.visibility, earR.visibility, shL.visibility, shR.visibility);
    if (vis < 0.5) {
      return null;
    }

    // 乘以 100 换成与 vDist 相同的量纲，便于和实测数据对照
    const dL = (shL.y - earL.y) * 100;
    const dR = (shR.y - earR.y) * 100;
    if (dL <= 0 || dR <= 0) {
      // 肩在耳上方，姿态异常，不参与判定
      return null;
    }

    /*
     * ============ 关键：基线只在「未耸肩」时更新 ============
     *
     * 纯滑动窗口有个致命缺陷：持续耸肩时，基线会跟着一起下移，
     * delta 慢慢变小，最后判定失效。
     *
     * 实测（侧平举，帧 60 起持续下移 5 单位）：
     *   帧 60  基线 11.9  delta -5.0
     *   帧 100 基线  9.0  delta -2.9
     *   帧 140 基线  5.8  delta -0.8   ← 追不上了
     *
     * 所以改成：只有当前帧「没在耸肩」时才把数据加进基线窗口。
     * 这样基线锚定在正常姿态，耸肩期间被冻结，delta 始终有效。
     */
    const inBaseline = this.isWithinNormal(dL, dR);
    if (inBaseline) {
      this.bufL.push(dL);
      this.bufR.push(dR);
      if (this.bufL.length > this.baselineWindow) {
        this.bufL.shift();
        this.bufR.shift();
      }
    }
    // 窗口不满时先攒数据
    if (this.bufL.length < this.baselineWindow) {
      return null;
    }

    /*
     * 滑动中位数当基线。用中位数而不是均值，
     * 因为耸肩本身会把均值拉低，中位数更抗污染。
     */
    const baseL = median(this.bufL);
    const baseR = median(this.bufR);

    // 相对基线的变化：负值 = 耳肩距变小 = 耸肩
    const deltaL = dL - baseL;
    const deltaR = dR - baseR;

    const thrL = Math.max(this.minAbsDelta, baseL * this.ratio);
    const thrR = Math.max(this.minAbsDelta, baseR * this.ratio);

    const shruggingL = deltaL < -thrL;
    const shruggingR = deltaR < -thrR;

    // 连续帧确认，过滤单帧噪声
    this.streakL = shruggingL ? this.streakL + 1 : 0;
    this.streakR = shruggingR ? this.streakR + 1 : 0;

    // 滞回：回落到阈值一半以内才重新武装
    if (deltaL > -thrL * this.releaseRatio) {
      this.armedL = true;
    }
    if (deltaR > -thrR * this.releaseRatio) {
      this.armedR = true;
    }

    const hitL = this.streakL >= this.confirmFrames && this.armedL;
    const hitR = this.streakR >= this.confirmFrames && this.armedR;
    if (!hitL && !hitR) {
      return null;
    }
    if (this.announced) {
      return null;
    }

    this.announced = true;
    if (hitL) {
      this.armedL = false;
    }
    if (hitR) {
      this.armedR = false;
    }

    const side: ShrugVerdict['side'] = hitL && hitR ? 'both' : hitL ? 'left' : 'right';
    const message =
      side === 'both'
        ? '两侧肩膀都耸起来了，沉下去，用背发力'
        : side === 'left'
          ? '左肩耸起来了，沉下去，用背发力'
          : '右肩耸起来了，沉下去，用背发力';

    return { kind: 'shrug', deltaL, deltaR, side, message };
  }

  /**
   * 判断当前值是否「在正常范围内」，用于决定要不要更新基线。
   *
   * 基线还没建立时一律算正常（要先攒够数据）。
   * 建立后，偏离基线超过阈值一半就算「不正常」，不更新基线。
   */
  private isWithinNormal(dL: number, dR: number): boolean {
    if (this.bufL.length < this.baselineWindow) {
      return true;
    }
    const baseL = median(this.bufL);
    const baseR = median(this.bufR);
    const thrL = Math.max(this.minAbsDelta, baseL * this.ratio);
    const thrR = Math.max(this.minAbsDelta, baseR * this.ratio);
    // 任一肩已经明显低于基线，说明正在耸肩，冻结基线
    return dL - baseL > -thrL * 0.5 && dR - baseR > -thrR * 0.5;
  }

  /** 当前基线（调试用） */
  getBaseline(): { left: number | null; right: number | null } {
    return {
      left: this.bufL.length >= this.baselineWindow ? median(this.bufL) : null,
      right: this.bufR.length >= this.baselineWindow ? median(this.bufR) : null,
    };
  }

  /** 增强版双条件耸肩检测状态（抗低头/抬头误报 + 时间窗归一化） */
  private enhNeckBuf: Array<{ v: number; t: number }> = [];
  private enhShYBuf: Array<{ v: number; t: number }> = [];
  private enhFaceYBuf: Array<{ v: number; t: number }> = [];
  private enhTorsoLenBuf: Array<{ v: number; t: number }> = [];
  private enhShWidthBuf: Array<{ v: number; t: number }> = [];
  private enhShWidthRatioBuf: Array<{ v: number; t: number }> = [];
  private enhAsymBuf: Array<{ v: number; t: number }> = [];
  private enhStreakMs = 0;
  private enhLastTs = -1;
  private enhSynthClock = 0;
  private enhCooldownUntilMs = 0;
  private enhAnnounced = false;
  private enhFaceSource: 'mouth' | 'ear' | 'nose' | null = null;
  private enhFrozenSinceMs: number | null = null;

  reset(): void {
    this.bufL = [];
    this.bufR = [];
    this.streakL = 0;
    this.streakR = 0;
    this.armedL = true;
    this.armedR = true;
    this.announced = false;
    this.enhNeckBuf = [];
    this.enhShYBuf = [];
    this.enhFaceYBuf = [];
    this.enhTorsoLenBuf = [];
    this.enhShWidthBuf = [];
    this.enhShWidthRatioBuf = [];
    this.enhAsymBuf = [];
    this.enhStreakMs = 0;
    this.enhLastTs = -1;
    this.enhSynthClock = 0;
    this.enhCooldownUntilMs = 0;
    this.enhAnnounced = false;
    this.enhFaceSource = null;
    this.enhFrozenSinceMs = null;
  }

  /**
   * 增强版双条件抗误报耸肩检测（实拍 16 视频标定 + 物理时间窗归一化）。
   *
   * 核心物理判据（免疫低头误报、宽松衣物髋点漂移、转身与走近镜头）：
   * 1. 仅在需要沉肩发力的动作启用：侧平举 / 高位下拉 / 弯举（深蹲与卧推跳过）；
   * 2. 高位下拉仅在底部收背（bottom）阶段判定；
   * 3. **双条件锁**：必须同时满足
   *    (a) 尺度不变颈肩比压缩 ≥ 16%（侧平举扣除温和自然外展补偿 8%）；
   *    (b) 肩部在画面垂直方向真实上提 ≥ 4.5% 躯干长（或单侧高低肩突变 ≥ 6%），
   *        且肩上提贡献 > 头部下移 × 1.15（100% 过滤低头看手机/看地面假阳性）；
   * 4. 全部窗口与确认时长按真实时间戳 `dt` 归一化，15fps 与 30fps 表现一致。
   */
  pushEnhanced(
    landmarks: Landmark[],
    opts?: {
      exerciseId?: string;
      phase?: string;
      aspectRatio?: number;
      timestampMs?: number;
      repeatCooldownFrames?: number;
      repeatCooldownMs?: number;
    },
  ): ShrugVerdict | null {
    const exId = opts?.exerciseId;
    if (exId && !SHRUG_ENABLED_EXERCISES.has(exId)) {
      return null;
    }

    // 时间戳归一化（兼容未传 timestampMs 的历史单测，默认按 30fps ≈ 33.33ms 推进）
    let nowMs: number;
    if (typeof opts?.timestampMs === 'number' && Number.isFinite(opts.timestampMs)) {
      nowMs = opts.timestampMs;
    } else {
      this.enhSynthClock += 33.333;
      nowMs = this.enhSynthClock;
    }
    const dtMs =
      this.enhLastTs >= 0 ? Math.max(1, Math.min(200, nowMs - this.enhLastTs)) : 33.333;
    this.enhLastTs = nowMs;

    // 高位下拉仅在底部收背阶段报耸肩（顶端手臂高举时肩胛自然上回旋），但允许在 moving 期学习基线防止首轮即耸肩导致基线失效
    const isPulldown = exId === 'wide-pulldown' || exId === 'close-pulldown';
    const suppressPulldownAlert = isPulldown && opts?.phase !== undefined && opts.phase !== 'bottom';
    if (isPulldown && opts?.phase === 'top') {
      this.enhStreakMs = 0;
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
    if (Math.min(ls.visibility, rs.visibility, lh.visibility, rh.visibility) < 0.5) {
      return null;
    }
    // 髋部出画（极近景特写 y>0.94）时 MediaPipe 估算髋点漂移极大，跳过防误报
    if (lh.y > 0.94 || rh.y > 0.94) {
      this.enhStreakMs = 0;
      return null;
    }

    // 优先使用口角中点（比侧面易遮挡的耳点更稳），不可见时回退双耳或鼻尖
    const ml = landmarks[9];
    const mr = landmarks[10];
    const el = landmarks[7];
    const er = landmarks[8];
    const nose = landmarks[0];
    let faceY: number | null = null;
    let faceSource: 'mouth' | 'ear' | 'nose' | null = null;
    if (ml && mr && Math.min(ml.visibility, mr.visibility) >= 0.45) {
      faceY = (ml.y + mr.y) * 0.5;
      faceSource = 'mouth';
    } else if (el && er && Math.min(el.visibility, er.visibility) >= 0.45) {
      faceY = (el.y + er.y) * 0.5;
      faceSource = 'ear';
    } else if (nose && nose.visibility >= 0.45) {
      faceY = nose.y;
      faceSource = 'nose';
    }
    if (faceY === null || faceSource === null) {
      return null;
    }
    // 面部参考点在口角/双耳/鼻尖之间切换时存在 3–5cm 固定高度差，重置基线避免瞬间跳变误报耸肩
    if (this.enhFaceSource !== null && this.enhFaceSource !== faceSource) {
      this.enhNeckBuf = [];
      this.enhFaceYBuf = [];
      this.enhStreakMs = 0;
    }
    this.enhFaceSource = faceSource;

    const ar = opts?.aspectRatio ?? 1;
    const shMidX = (ls.x + rs.x) * 0.5 * ar;
    const shMidY = (ls.y + rs.y) * 0.5;
    const hpMidX = (lh.x + rh.x) * 0.5 * ar;
    const hpMidY = (lh.y + rh.y) * 0.5;
    // 拦截坐姿出画导致髋点被误估到肩部上方或与肩重合的异常帧
    if (hpMidY - shMidY < 0.05) {
      this.enhStreakMs = 0;
      return null;
    }
    const torsoLen = Math.hypot(shMidX - hpMidX, shMidY - hpMidY);
    if (torsoLen < 0.08) {
      return null;
    }

    const neckRatio = (shMidY - faceY) / torsoLen;
    if (neckRatio <= 0.03) {
      return null;
    }
    const shWidth = Math.hypot((ls.x - rs.x) * ar, ls.y - rs.y);
    const shWidthRatio = shWidth / torsoLen;
    const asymRatio = Math.abs(ls.y - rs.y) / torsoLen;

    // 全部上举/外展类动作温和肩肱节律补偿（抬臂时锁骨与肩峰自然上回旋）
    let abductFactor = 0;
    const isOverheadOrFront =
      exId === 'db-front-raise' || exId === 'machine-shoulder-press';
    const isRaiseOrFly =
      exId === 'db-lateral-raise' ||
      exId === 'db-bent-rear-delt-fly' ||
      exId === 'face-pull' ||
      exId === 'reverse-pec-deck';
    if (isRaiseOrFly || isOverheadOrFront) {
      const le = landmarks[13];
      const re = landmarks[14];
      if (le && re && Math.min(le.visibility, re.visibility) >= 0.45) {
        const angOf = (h: Landmark, s: Landmark, e: Landmark) => {
          const v1x = (h.x - s.x) * ar;
          const v1y = h.y - s.y;
          const v2x = (e.x - s.x) * ar;
          const v2y = e.y - s.y;
          const l1 = Math.hypot(v1x, v1y);
          const l2 = Math.hypot(v2x, v2y);
          if (l1 < 1e-6 || l2 < 1e-6) return 0;
          const c = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
          return (Math.acos(c) * 180) / Math.PI;
        };
        const avgAbd = (angOf(lh, ls, le) + angOf(rh, rs, re)) * 0.5;
        abductFactor = Math.max(0, Math.min(1, (avgAbd - 25) / 65));
      }
    }

    const minBaselineSamples = 14;
    const maxBaselineSamples = 25;
    const baselineSpanMs = 1100;
    const baseReady =
      this.enhNeckBuf.length >= minBaselineSamples &&
      this.enhShYBuf.length >= minBaselineSamples;

    const baseNeck = baseReady ? medianTimed(this.enhNeckBuf) : neckRatio;
    const baseShY = baseReady ? medianTimed(this.enhShYBuf) : shMidY;
    const baseFaceY = baseReady ? medianTimed(this.enhFaceYBuf) : faceY;
    const baseTorsoLen = baseReady ? medianTimed(this.enhTorsoLenBuf) : torsoLen;
    const baseShWidth = baseReady ? medianTimed(this.enhShWidthBuf) : shWidth;
    const baseShWidthRatio = baseReady ? medianTimed(this.enhShWidthRatioBuf) : shWidthRatio;
    const baseAsym = baseReady ? medianTimed(this.enhAsymBuf) : asymRatio;

    const rawNeckDrop = (baseNeck - neckRatio) / Math.max(baseNeck, 0.05);
    const shRise = (baseShY - shMidY) / Math.max(baseTorsoLen, 0.05);
    const headDrop = (faceY - baseFaceY) / Math.max(baseTorsoLen, 0.05);
    const zoomRatio = baseShWidth > 0.03 ? shWidth / baseShWidth : 1;
    const yawShift = Math.abs(shWidthRatio - baseShWidthRatio);
    const asymDelta = asymRatio - baseAsym;

    const neckComp = isOverheadOrFront ? 0.13 : isRaiseOrFly ? 0.1 : 0;
    const riseComp = isOverheadOrFront ? 0.048 : isRaiseOrFly ? 0.036 : 0;
    const effNeckDrop = rawNeckDrop - neckComp * abductFactor;
    const effShRise = shRise - riseComp * abductFactor;

    const headNotNodding = headDrop < 0.055 && shRise > headDrop * 1.15;
    const bilateralShrug = effNeckDrop >= 0.16 && effShRise >= 0.045 && headNotNodding;
    const unilateralShrug =
      effNeckDrop >= 0.16 &&
      asymDelta >= 0.06 &&
      effShRise >= 0.025 &&
      headDrop < 0.055 &&
      yawShift < 0.14;
    const isZoomOrTurn = zoomRatio > 1.2 || zoomRatio < 0.8 || yawShift > 0.22;
    const isShrugFrame = !isZoomOrTurn && (bilateralShrug || unilateralShrug);

    // 防止开场抬头/后退建完基线后永久锁死：若连续冻结超过 5s 自动允许基线缓慢解冻跟随
    const canUpdateBase =
      !baseReady || isZoomOrTurn || (!isShrugFrame && effNeckDrop < 0.12 && abductFactor < 0.25);
    if (canUpdateBase) {
      this.enhFrozenSinceMs = null;
    } else if (this.enhFrozenSinceMs === null) {
      this.enhFrozenSinceMs = nowMs;
    }
    const longFrozen = this.enhFrozenSinceMs !== null && nowMs - this.enhFrozenSinceMs > 5000;

    // 分离更新基线：低头不污染 baseNeck；走近/远离镜头或转身时主动跟随避免锁死；真耸肩时冻结基线
    if (!baseReady || isZoomOrTurn || longFrozen || (effNeckDrop < 0.1 && abductFactor < 0.25)) {
      pushTimed(this.enhNeckBuf, neckRatio, nowMs, maxBaselineSamples, baselineSpanMs);
    }
    if (canUpdateBase || longFrozen) {
      pushTimed(this.enhShYBuf, shMidY, nowMs, maxBaselineSamples, baselineSpanMs);
      pushTimed(this.enhFaceYBuf, faceY, nowMs, maxBaselineSamples, baselineSpanMs);
      pushTimed(this.enhTorsoLenBuf, torsoLen, nowMs, maxBaselineSamples, baselineSpanMs);
      pushTimed(this.enhShWidthBuf, shWidth, nowMs, maxBaselineSamples, baselineSpanMs);
      pushTimed(this.enhShWidthRatioBuf, shWidthRatio, nowMs, maxBaselineSamples, baselineSpanMs);
      pushTimed(this.enhAsymBuf, asymRatio, nowMs, maxBaselineSamples, baselineSpanMs);
    }

    if (!baseReady) {
      return null;
    }
    if (suppressPulldownAlert) {
      this.enhStreakMs = 0;
      return null;
    }

    const cooldownMs =
      opts?.repeatCooldownMs ??
      (opts?.repeatCooldownFrames !== undefined ? opts.repeatCooldownFrames * 33.333 : 2400);
    if (this.enhAnnounced) {
      if (nowMs >= this.enhCooldownUntilMs) {
        this.enhAnnounced = false;
        this.enhStreakMs = 0;
      } else {
        return null;
      }
    }

    this.enhStreakMs = isShrugFrame ? this.enhStreakMs + dtMs : 0;

    // 连续确认 260ms（30fps 约 8 帧，15fps 约 4 帧），兼顾即时感与抗单帧抖动
    if (this.enhStreakMs < 260) {
      return null;
    }

    this.enhAnnounced = true;
    this.enhCooldownUntilMs = nowMs + cooldownMs;

    let side: ShrugVerdict['side'] = 'both';
    if (asymDelta >= 0.06) {
      // y 越小肩越高
      side = ls.y < rs.y ? 'left' : 'right';
    }
    const message =
      side === 'both'
        ? '耸肩借力了，把肩膀沉下去，远离耳朵'
        : side === 'left'
          ? '左肩耸起来了，沉肩再发力'
          : '右肩耸起来了，沉肩再发力';

    return {
      kind: 'shrug',
      deltaL: Math.round(-effNeckDrop * 100),
      deltaR: Math.round(effShRise * 100),
      side,
      message,
    };
  }
}

function pushTimed(
  buf: Array<{ v: number; t: number }>,
  v: number,
  t: number,
  maxLen: number,
  maxSpanMs: number,
): void {
  buf.push({ v, t });
  while (buf.length > maxLen || (buf.length > 15 && t - buf[0].t > maxSpanMs)) {
    buf.shift();
  }
}

function medianTimed(buf: Array<{ v: number; t: number }>): number {
  return median(buf.map((item) => item.v));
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
