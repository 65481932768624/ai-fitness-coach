/**
 * RepCounter —— 通用计数状态机（配置驱动 · 双侧独立子状态机 · 实时抗噪防抖）。
 *
 * 核心保障：
 * 1. 双侧独立跟踪（left / right 子状态机）：
 *    - 解决「左手微屈停在 120° 休息，右手完整弯举却 0 计数」；
 *    - 解决「交替弯举重叠时后一只手吞掉前一只手的完成帧」；
 *    - 解决「L=178° ↔ R=7° 跨侧乒乓跳变导致 33–84ms 幽灵计次」；
 *    - 同步双侧弯举在 450ms 合并窗内只计 1 次，交替弯举（≥450ms）每侧各计 1 次。
 * 2. 实时抗噪防抖（通过 `debounce: true` 启用，PoseEngine 自动开启；默认关闭以兼容单帧合成单测）：
 *    - 自适应短窗滚动中位数（165ms / 3–5 帧）彻底吸收单帧毛刺；
 *    - 非对称施密特触发迟滞（±4° 仅放宽退出边界，不压缩目标阶段入口），消除 95°↔96° 边界抖动；
 *    - 目标阶段与完成阶段驻留确认（≥2 帧且 ≥75ms / 50ms）；
 *    - 最小单次动作时长（≥450ms）与最小有效行程（≥26°）；
 *    - 长时间停滞（>12s）或丢点超时（>2.5s）自动过期未完成的 `visitedIntermediate`。
 * 3. 透视缩短与盲区机位保护：
 *    - 正面弯举前臂朝向镜头时使用 `calcFrontCurlProxyAngle` 平滑恢复等效肘角，避免 175°↔1° 翻转；
 *    - 正面深蹲（debounce 模式且具备 3D worldLandmarks）回退 3D 膝角，避免 2D 膝角恒定在 155–178° 漏计次；
 *    - 支持 `syncAdaptedRom(origRange, adaptedRange)` 与个人体型/5 秒 ROM 标定联动。
 */

import { calcJointAngle, calcJointAngle3D, getVideoAspectRatio } from './angleCalculator';
import {
  calcFrontCurlProxyAngle,
  isElbowTriple,
  isKneeTriple,
  measureSegmentRatio2D,
  medianOf,
} from './angleGuards';
import { ConfidenceGate } from './confidenceGate';
import { CameraViewTracker, detectCameraView, type CameraViewAngle } from './pose3d';
import {
  SideSelector,
  tripleForSide,
  type ResolvedSide,
  type SideFocus,
} from '../utils/sideResolver';
import type {
  CounterSide,
  ExercisePhase,
  JointPoints,
  RepCounterConfig,
  RepCounterState,
  RepTripPhase,
} from '../types/exercise';
import { hasValidWorldLandmarks, type Landmark } from '../types/pose';

const DEFAULT_MIN_INTERVAL_MS = 800;
const BILATERAL_MERGE_WINDOW_MS = 450;
const VISITED_EXPIRE_STUCK_MS = 12000;
const TRACKING_LOST_RESET_MS = 2500;
const MEDIAN_MAX_SPAN_MS = 165;

/** 允许独立交替/单侧发力的自由重量动作（缩短异侧合并间隔至 450ms）；杠铃/固定器械/拉杆双手联动，沿用完整 minRepIntervalMs */
const ALTERNATING_CAPABLE_EXERCISES = new Set([
  'db-curl',
  'db-lateral-raise',
  'db-front-raise',
  'db-press',
  'db-incline-press',
  'db-bent-rear-delt-fly',
  'bulgarian-split-squat',
]);

/** 过渡阶段从「去程标签」到「回程标签」的语义映射，让屏幕实时显示真实的上升/下落状态 */
const RETURN_LABEL_MAP: Record<string, string> = {
  抬起中: '控制下落',
  前抬中: '控制下落',
  展开中: '控制回落',
  下蹲中: '蹬地起身',
  弯举中: '控制下放',
  下拉中: '慢控回放',
  下放中: '发力推起',
  下压中: '慢控回位',
  伸膝中: '控制回落',
  拉拢中: '慢控还原',
  控制下放: '发力蹬起',
  卷起中: '控制下放',
  控制推出: '核心拉回',
  外展中: '慢控回收',
  内收中: '慢控展开',
  夹拢中: '控制展开',
  后拉外旋: '慢控送回',
  水平后展: '慢控回位',
  移动中: '控制还原',
};

/** 计数状态机可选参数 */
export interface RepCounterOptions {
  /** 动作 ID（用于识别正面弯举等透视缩短场景） */
  exerciseId?: string;
  /** 是否启用实时视频抗噪/防抖模式（PoseEngine 默认 true；默认 false 保持单帧合成单测兼容） */
  debounce?: boolean;
  /** 滚动中位数最大帧数（debounce=true 时默认 5，否则 1） */
  medianWindow?: number;
  /** 退出施密特迟滞（度；debounce=true 时默认 4，否则 0） */
  hysteresisDeg?: number;
  /** 目标阶段最少驻留时长（ms；debounce=true 时默认 75，否则 0） */
  minTargetDwellMs?: number;
  /** 目标阶段最少连续帧数（debounce=true 时默认 2，否则 1） */
  minTargetDwellFrames?: number;
  /** 完成阶段最少驻留时长（ms；debounce=true 时默认 50，否则 0） */
  minCompleteDwellMs?: number;
  /** 完成阶段最少连续帧数（debounce=true 时默认 2，否则 1） */
  minCompleteDwellFrames?: number;
  /** 单次有效动作最短总耗时（ms；debounce=true 时默认 450，否则 0） */
  minRepDurationMs?: number;
  /** 最小有效行程（度；debounce=true 时默认 26，否则 0） */
  minExcursionDeg?: number;
}

interface ResolvedOptions {
  exerciseId: string;
  debounce: boolean;
  medianWindow: number;
  hysteresisDeg: number;
  minTargetDwellMs: number;
  minTargetDwellFrames: number;
  minCompleteDwellMs: number;
  minCompleteDwellFrames: number;
  minRepDurationMs: number;
  minExcursionDeg: number;
}

interface SideFsm {
  phase: ExercisePhase;
  visitedIntermediate: boolean;
  visitedAtMs: number;
  repStartMs: number | null;
  lastCompleteValue: number | null;
  repPeakValue: number | null;
  rawBuf: Array<{ t: number; v: number }>;
  targetDwellFrames: number;
  targetDwellSinceMs: number | null;
  completeDwellFrames: number;
  completeDwellSinceMs: number | null;
  lastValidMs: number;
  lastValue: number | null;
  trip: RepTripPhase;
  motionDir: 'up' | 'down' | 'flat';
  initAnchor: number | null;
  dirPivot: number | null;
  metricSamples: Array<{ t: number; v: number }>;
}

interface SideSample {
  side: ResolvedSide;
  value: number;
  isKneeSpread: boolean;
  segmentRatio: number;
}

function createSideFsm(completePhase: ExercisePhase): SideFsm {
  return {
    phase: completePhase,
    visitedIntermediate: false,
    visitedAtMs: -Infinity,
    repStartMs: null,
    lastCompleteValue: null,
    repPeakValue: null,
    rawBuf: [],
    targetDwellFrames: 0,
    targetDwellSinceMs: null,
    completeDwellFrames: 0,
    completeDwellSinceMs: null,
    lastValidMs: -Infinity,
    lastValue: null,
    trip: 'idle',
    motionDir: 'flat',
    initAnchor: null,
    dirPivot: null,
    metricSamples: [],
  };
}

/** 从 RepCounterConfig 自动推导「去程（起始位 → 目标极值）」的数值变化方向 */
export function inferApproachDirection(config: RepCounterConfig): 'up' | 'down' {
  const completeDef = config.phases.find((p) => p.phase === config.completePhase);
  const targetDef = config.phases.find((p) => p.phase === config.requiredIntermediatePhase);
  if (!completeDef || !targetDef) {
    return 'down';
  }
  const completeMid = (completeDef.condition.range[0] + completeDef.condition.range[1]) / 2;
  const targetMid = (targetDef.condition.range[0] + targetDef.condition.range[1]) / 2;
  return targetMid >= completeMid ? 'up' : 'down';
}

function inferSideFocus(config: RepCounterConfig): SideFocus {
  const first = config.phases[0]?.condition;
  if (!first || first.metric === 'kneeSpreadRatio') {
    return 'lower';
  }
  const a = first.triple.a;
  if (a >= 11 && a <= 22) {
    return 'upper';
  }
  if (a >= 23 && a <= 32) {
    return 'lower';
  }
  return 'all';
}

function cloneConfig(config: RepCounterConfig): RepCounterConfig {
  return {
    ...config,
    phases: config.phases.map((p) => ({
      ...p,
      condition: {
        ...p.condition,
        range: [p.condition.range[0], p.condition.range[1]] as [number, number],
      },
    })),
  };
}

export class RepCounter {
  private readonly baseConfig: RepCounterConfig;
  private config: RepCounterConfig;
  private readonly gate: ConfidenceGate;
  private readonly sideMode: CounterSide;
  private readonly sideFocus: SideFocus;
  private readonly opts: ResolvedOptions;
  private readonly isCurlExercise: boolean;
  private readonly isSharedMetric: boolean;

  private selector = new SideSelector();
  private viewTracker = new CameraViewTracker();
  private side: ResolvedSide = 'left';
  private activeSide: ResolvedSide = 'left';
  private readonly fsms: Record<ResolvedSide, SideFsm>;

  /** 去程方向（起始位 → 目标极值位） */
  private readonly approachDir: 'up' | 'down';
  private currentPhase: ExercisePhase;
  private currentPhaseLabel: string;
  private repCount = 0;
  private lastRepTs = -Infinity;
  private lastRepSide: ResolvedSide | null = null;

  constructor(
    config: RepCounterConfig,
    gate: ConfidenceGate,
    side: CounterSide = 'auto',
    options?: RepCounterOptions,
  ) {
    this.baseConfig = cloneConfig(config);
    this.config = cloneConfig(config);
    this.gate = gate;
    this.sideMode = side;
    this.sideFocus = inferSideFocus(config);
    const debounce = options?.debounce ?? false;
    this.opts = {
      exerciseId: options?.exerciseId ?? '',
      debounce,
      medianWindow: options?.medianWindow ?? (debounce ? 5 : 1),
      hysteresisDeg: options?.hysteresisDeg ?? (debounce ? 4 : 0),
      minTargetDwellMs: options?.minTargetDwellMs ?? (debounce ? 75 : 0),
      minTargetDwellFrames: options?.minTargetDwellFrames ?? (debounce ? 2 : 1),
      minCompleteDwellMs: options?.minCompleteDwellMs ?? (debounce ? 50 : 0),
      minCompleteDwellFrames: options?.minCompleteDwellFrames ?? (debounce ? 2 : 1),
      minRepDurationMs: options?.minRepDurationMs ?? (debounce ? 450 : 0),
      minExcursionDeg: options?.minExcursionDeg ?? (debounce ? 26 : 0),
    };
    this.isCurlExercise =
      this.opts.exerciseId === 'db-curl' || this.opts.exerciseId === 'preacher-curl';
    this.isSharedMetric = config.phases.some((p) => p.condition.metric === 'kneeSpreadRatio');

    if (side === 'left' || side === 'right') {
      this.side = side;
      this.activeSide = side;
    }
    this.approachDir = inferApproachDirection(config);
    this.fsms = {
      left: createSideFsm(config.completePhase),
      right: createSideFsm(config.completePhase),
    };
    this.currentPhase = config.completePhase;
    this.currentPhaseLabel = this.labelOf(config.completePhase);
  }

  /**
   * 同步个人体型/5 秒 ROM 标定放宽量到目标阶段区间（只放宽、不收紧），
   * 避免 RuleEngine 已放宽不再报错，但 RepCounter 仍卡在原始阈值漏计次。
   */
  syncAdaptedRom(origRange: [number, number], adaptedRange: [number, number]): void {
    const next = cloneConfig(this.baseConfig);
    const targetDef = next.phases.find((p) => p.phase === next.requiredIntermediatePhase);
    const completeDef = next.phases.find((p) => p.phase === next.completePhase);
    const midDef = next.phases.find(
      (p) => p.phase !== next.completePhase && p.phase !== next.requiredIntermediatePhase,
    );
    if (!targetDef || !completeDef) {
      this.config = next;
      return;
    }
    const MIN_MID_SPAN = 15;
    if (this.approachDir === 'down') {
      const relax = Math.max(0, adaptedRange[1] - origRange[1]);
      if (relax > 0) {
        const maxBound = Math.max(targetDef.condition.range[1], completeDef.condition.range[0] - MIN_MID_SPAN);
        const newHi = Math.min(maxBound, Math.round(targetDef.condition.range[1] + relax));
        targetDef.condition.range[1] = newHi;
        if (midDef) {
          midDef.condition.range[0] = newHi;
        }
      }
    } else {
      const relax = Math.max(0, origRange[0] - adaptedRange[0]);
      if (relax > 0) {
        const minBound = Math.min(targetDef.condition.range[0], completeDef.condition.range[1] + MIN_MID_SPAN);
        const newLo = Math.max(minBound, Math.round(targetDef.condition.range[0] - relax));
        targetDef.condition.range[0] = newLo;
        if (midDef) {
          midDef.condition.range[1] = newLo;
        }
      }
    }
    this.config = next;
  }

  /** 恢复原始配置（不重置当前计数） */
  resetAdaptedRom(): void {
    this.config = cloneConfig(this.baseConfig);
  }

  /**
   * 每帧更新状态机。
   */
  update(landmarks: Landmark[], timestampMs: number, worldLandmarks?: Landmark[]): RepCounterState {
    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;
    const aspect = getVideoAspectRatio();
    const view: CameraViewAngle = this.opts.debounce
      ? this.viewTracker.resolve(landmarks, aspect, validWorld)
      : detectCameraView(landmarks, aspect, validWorld);

    if (this.sideMode === 'auto') {
      this.side = this.selector.resolve(landmarks, this.sideFocus);
    }

    // 实时模式下清理长时间丢点或卡死的未完成周期，防止走开几分钟回来瞬间误计次
    if (this.opts.debounce) {
      this.expireStaleFsm(this.fsms.left, timestampMs);
      this.expireStaleFsm(this.fsms.right, timestampMs);
    }

    let completedSide: ResolvedSide | null = null;
    let repJustCompleted = false;

    if (this.isSharedMetric) {
      const sample = this.sampleSide(landmarks, 'left', aspect, view, validWorld, false);
      if (sample) {
        if (this.stepSideFsm(this.fsms.left, sample, timestampMs)) {
          if (this.tryCommitRep('left', timestampMs)) {
            repJustCompleted = true;
            completedSide = 'left';
          }
        }
        this.activeSide = 'left';
      }
    } else if (this.sideMode === 'left' || this.sideMode === 'right') {
      const s = this.sideMode;
      const sample = this.sampleSide(landmarks, s, aspect, view, validWorld, false);
      if (sample) {
        if (this.stepSideFsm(this.fsms[s], sample, timestampMs)) {
          if (this.tryCommitRep(s, timestampMs)) {
            repJustCompleted = true;
            completedSide = s;
          }
        }
        this.activeSide = s;
      }
    } else if (view === 'side') {
      // 纯侧面仅更新朝向镜头的近侧，绝不把被遮挡远侧的数据混入或触发跨侧幽灵计次
      const s = this.side;
      const sample = this.sampleSide(landmarks, s, aspect, view, validWorld, this.opts.debounce);
      if (sample) {
        if (this.stepSideFsm(this.fsms[s], sample, timestampMs)) {
          if (this.tryCommitRep(s, timestampMs)) {
            repJustCompleted = true;
            completedSide = s;
          }
        }
      }
      this.activeSide = s;
    } else {
      // 正面 / 斜 45° 双侧自动模式：左右独立采样与推进子状态机
      const leftSample = this.sampleSide(landmarks, 'left', aspect, view, validWorld, true);
      const rightSample = this.sampleSide(landmarks, 'right', aspect, view, validWorld, true);

      // 当一侧投影清晰（ratio >= 0.65）而另一侧严重塌缩（ratio < 0.36，如正面弯举静止手腕被压在肘附近）时，跳过塌缩侧
      const useLeft =
        leftSample !== null &&
        !(rightSample !== null && rightSample.segmentRatio >= 0.65 && leftSample.segmentRatio < 0.36);
      const useRight =
        rightSample !== null &&
        !(leftSample !== null && leftSample.segmentRatio >= 0.65 && rightSample.segmentRatio < 0.36);

      const leftDone =
        useLeft && leftSample ? this.stepSideFsm(this.fsms.left, leftSample, timestampMs) : false;
      const rightDone =
        useRight && rightSample ? this.stepSideFsm(this.fsms.right, rightSample, timestampMs) : false;

      if (leftDone && this.tryCommitRep('left', timestampMs)) {
        repJustCompleted = true;
        completedSide = 'left';
      }
      if (rightDone && this.tryCommitRep('right', timestampMs)) {
        repJustCompleted = true;
        completedSide = 'right';
      }

      if (completedSide) {
        this.activeSide = completedSide;
      } else {
        this.activeSide = this.pickActiveSide(useLeft, useRight);
      }
    }

    const activeFsm = this.fsms[this.activeSide];
    this.currentPhase = activeFsm.phase;
    this.currentPhaseLabel = this.resolveDisplayLabel(activeFsm.phase, activeFsm.trip);

    return {
      phase: this.currentPhase,
      phaseLabel: this.currentPhaseLabel,
      repCount: this.repCount,
      repJustCompleted,
      trip: activeFsm.trip,
      motionDirection: activeFsm.motionDir,
    };
  }

  /** 尝试提交一次计次：同侧及双手联动器械受完整 minRepIntervalMs 约束；自由重量交替动作异侧允许 ≥450ms 交替计次 */
  private tryCommitRep(side: ResolvedSide, timestampMs: number): boolean {
    const minInterval = this.config.minRepIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    const elapsed = timestampMs - this.lastRepTs;
    const canAlternate =
      this.opts.exerciseId === '' || ALTERNATING_CAPABLE_EXERCISES.has(this.opts.exerciseId);
    const required =
      canAlternate && this.lastRepSide !== null && this.lastRepSide !== side
        ? Math.max(BILATERAL_MERGE_WINDOW_MS, Math.round(minInterval * 0.55))
        : minInterval;
    if (elapsed < required) {
      return false;
    }
    this.repCount += 1;
    this.lastRepTs = timestampMs;
    this.lastRepSide = side;
    return true;
  }

  private expireStaleFsm(fsm: SideFsm, nowMs: number): void {
    if (fsm.lastValidMs > -Infinity && nowMs - fsm.lastValidMs > TRACKING_LOST_RESET_MS) {
      fsm.phase = this.config.completePhase;
      fsm.visitedIntermediate = false;
      fsm.visitedAtMs = -Infinity;
      fsm.repStartMs = null;
      fsm.repPeakValue = null;
      fsm.rawBuf = [];
      fsm.targetDwellFrames = 0;
      fsm.targetDwellSinceMs = null;
      fsm.completeDwellFrames = 0;
      fsm.completeDwellSinceMs = null;
      fsm.trip = 'idle';
      fsm.motionDir = 'flat';
      fsm.initAnchor = null;
      fsm.dirPivot = null;
      fsm.metricSamples = [];
      return;
    }
    if (fsm.visitedIntermediate && nowMs - fsm.visitedAtMs > VISITED_EXPIRE_STUCK_MS) {
      fsm.visitedIntermediate = false;
      fsm.visitedAtMs = -Infinity;
      fsm.repPeakValue = null;
      fsm.completeDwellFrames = 0;
      fsm.completeDwellSinceMs = null;
    }
  }

  /** 从左右子状态机中选出当前最能代表用户动作进程的一侧（用于 UI 阶段展示与行程隔离） */
  private pickActiveSide(leftValid: boolean, rightValid: boolean): ResolvedSide {
    if (leftValid && !rightValid) return 'left';
    if (rightValid && !leftValid) return 'right';
    if (!leftValid && !rightValid) return this.activeSide;

    const l = this.fsms.left;
    const r = this.fsms.right;
    const comp = this.config.completePhase;
    const target = this.config.requiredIntermediatePhase;

    const lAtTarget = l.phase === target;
    const rAtTarget = r.phase === target;
    if (lAtTarget && !rAtTarget) return 'left';
    if (rAtTarget && !lAtTarget) return 'right';

    if (l.visitedIntermediate && !r.visitedIntermediate) return 'left';
    if (r.visitedIntermediate && !l.visitedIntermediate) return 'right';

    const lMoving = l.phase !== comp;
    const rMoving = r.phase !== comp;
    if (lMoving && !rMoving) return 'left';
    if (rMoving && !lMoving) return 'right';

    if (lMoving && rMoving && l.lastValue !== null && r.lastValue !== null) {
      const diff = l.lastValue - r.lastValue;
      // 哪一侧更接近目标极值（且领先 ≥8° 防抖）就展示哪一侧
      if (this.approachDir === 'down') {
        if (diff <= -8) return 'left';
        if (diff >= 8) return 'right';
      } else {
        if (diff >= 8) return 'left';
        if (diff <= -8) return 'right';
      }
      return this.activeSide;
    }

    return this.side;
  }

  /** 采样单侧主指标（含透视缩短恢复与正面深蹲 3D 膝角回退） */
  private sampleSide(
    landmarks: Landmark[],
    side: ResolvedSide,
    aspect: number,
    view: CameraViewAngle,
    worldLandmarks: Landmark[] | undefined,
    requireNonDegenerate: boolean,
  ): SideSample | null {
    if (landmarks.length < 33) {
      return null;
    }
    const firstCond = this.config.phases[0]?.condition;
    if (!firstCond) {
      return null;
    }

    if (firstCond.metric === 'kneeSpreadRatio') {
      const lk = landmarks[25];
      const rk = landmarks[26];
      const lh = landmarks[23];
      const rh = landmarks[24];
      if (
        !lk ||
        !rk ||
        !lh ||
        !rh ||
        Math.min(lk.visibility, rk.visibility, lh.visibility, rh.visibility) < 0.45
      ) {
        return null;
      }
      const kneeGap = Math.hypot((lk.x - rk.x) * aspect, lk.y - rk.y);
      const hipGap = Math.max(Math.hypot((lh.x - rh.x) * aspect, lh.y - rh.y), 0.04);
      const ratio = Math.round((kneeGap / hipGap) * 100);
      return { side: 'left', value: ratio, isKneeSpread: true, segmentRatio: 1 };
    }

    const triple = tripleForSide(firstCond.triple, side);
    if (!this.gate.isTripleValid(landmarks, triple)) {
      return null;
    }

    let segmentRatio = 1;
    if ('c' in triple) {
      const seg = measureSegmentRatio2D(landmarks, triple, aspect);
      if (requireNonDegenerate && (seg.len1 < 0.02 || seg.len2 < 0.02)) {
        return null;
      }
      segmentRatio = seg.secondOverFirst;
    } else if (requireNonDegenerate && !isCounterPairNonDegenerate(landmarks, triple, aspect)) {
      return null;
    }

    // 正面弯举前臂严重朝向镜头时，用 (el.y - wr.y)/uLen 平滑恢复等效肘角，避免 175°↔1° 翻转
    if (this.isCurlExercise && view === 'front' && isElbowTriple(triple)) {
      const proxy = calcFrontCurlProxyAngle(landmarks, triple, aspect, view);
      if (proxy !== null) {
        return { side, value: proxy, isKneeSpread: false, segmentRatio };
      }
    }

    // 正面深蹲 2D 膝角恒近 155–178°，实时模式下有 3D 坐标时自动改用 3D 膝角
    if (this.opts.debounce && view === 'front' && worldLandmarks && isKneeTriple(triple)) {
      const ang3 = calcJointAngle3D(worldLandmarks, triple);
      if (Number.isFinite(ang3) && ang3 > 0) {
        return { side, value: ang3, isKneeSpread: false, segmentRatio: 1 };
      }
    }

    const angle = calcJointAngle(landmarks, triple);
    if (!Number.isFinite(angle)) {
      return null;
    }
    return { side, value: angle, isKneeSpread: false, segmentRatio };
  }

  /** 推进单侧子状态机；若本帧完成一次合法动作周期返回 true */
  private stepSideFsm(fsm: SideFsm, sample: SideSample, ts: number): boolean {
    fsm.lastValidMs = ts;

    // 1. 自适应短窗滚动中位数（165ms / 3–5 帧）
    let value = sample.value;
    if (this.opts.medianWindow > 1) {
      fsm.rawBuf.push({ t: ts, v: sample.value });
      while (
        fsm.rawBuf.length > this.opts.medianWindow ||
        (fsm.rawBuf.length > 3 && ts - fsm.rawBuf[0].t > MEDIAN_MAX_SPAN_MS)
      ) {
        fsm.rawBuf.shift();
      }
      value = medianOf(fsm.rawBuf.map((p) => p.v));
    }
    fsm.lastValue = value;

    // 2. 更新方向趋势
    this.updateMotionTrend(fsm, value, ts);

    // 3. 带非对称施密特迟滞的阶段匹配（仅放宽退出 complete/target 边界，不收窄入口）
    const matchedPhase = this.matchPhaseWithHysteresis(value, fsm.phase);
    if (matchedPhase === null) {
      return false;
    }

    const comp = this.config.completePhase;
    const target = this.config.requiredIntermediatePhase;
    let completed = false;

    if (matchedPhase === target) {
      if (fsm.targetDwellSinceMs === null) {
        fsm.targetDwellSinceMs = ts;
        fsm.targetDwellFrames = 1;
      } else {
        fsm.targetDwellFrames += 1;
      }
      const dwellOk =
        fsm.targetDwellFrames >= this.opts.minTargetDwellFrames &&
        ts - fsm.targetDwellSinceMs >= this.opts.minTargetDwellMs;
      if (dwellOk && !fsm.visitedIntermediate) {
        fsm.visitedIntermediate = true;
        fsm.visitedAtMs = ts;
      }
    } else {
      fsm.targetDwellFrames = 0;
      fsm.targetDwellSinceMs = null;
    }

    const prevPhase = fsm.phase;

    // 从 completePhase 真正离开时记录动作起点
    if (prevPhase === comp && matchedPhase !== comp) {
      fsm.repStartMs = ts;
      fsm.completeDwellFrames = 0;
      fsm.completeDwellSinceMs = null;
    }

    if (matchedPhase === comp && prevPhase !== comp && fsm.visitedIntermediate) {
      // 返回起始位完成周期：实时模式下要求短驻留确认，过滤 1 帧 165° 跳变误计次
      if (fsm.completeDwellSinceMs === null) {
        fsm.completeDwellSinceMs = ts;
        fsm.completeDwellFrames = 1;
      } else {
        fsm.completeDwellFrames += 1;
      }
      const compDwellOk =
        fsm.completeDwellFrames >= this.opts.minCompleteDwellFrames &&
        ts - fsm.completeDwellSinceMs >= this.opts.minCompleteDwellMs;
      if (compDwellOk) {
        const dur = fsm.repStartMs !== null ? ts - fsm.repStartMs : Infinity;
        const exc =
          fsm.repPeakValue !== null && fsm.lastCompleteValue !== null
            ? Math.abs(fsm.repPeakValue - fsm.lastCompleteValue)
            : Infinity;
        const minExc = sample.isKneeSpread
          ? Math.min(16, this.opts.minExcursionDeg)
          : this.opts.minExcursionDeg;
        if (dur >= this.opts.minRepDurationMs && exc >= minExc) {
          completed = true;
        }
        fsm.phase = comp;
        fsm.visitedIntermediate = false;
        fsm.visitedAtMs = -Infinity;
        fsm.repStartMs = null;
        fsm.repPeakValue = null;
        fsm.completeDwellFrames = 0;
        fsm.completeDwellSinceMs = null;
        fsm.lastCompleteValue = value;
      }
    } else {
      fsm.completeDwellFrames = 0;
      fsm.completeDwellSinceMs = null;
      if (matchedPhase === target && !fsm.visitedIntermediate && this.opts.debounce) {
        // 尚未通过目标驻留确认时，先停留在中间阶段（或保持 prevPhase），避免单帧毛刺把阶段切成 bottom
        if (prevPhase === comp) {
          const midDef = this.config.phases.find((p) => p.phase !== comp && p.phase !== target);
          fsm.phase = midDef ? midDef.phase : prevPhase;
        }
      } else {
        fsm.phase = matchedPhase;
      }
      if (fsm.phase === comp && !fsm.visitedIntermediate) {
        fsm.lastCompleteValue = value;
        fsm.repStartMs = null;
      }
    }

    // 4. 更新单侧往返行程（idle / approaching / peak / returning）
    this.updateTripState(fsm, value);
    return completed;
  }

  /** 非对称施密特触发阶段匹配：离开 complete/target 需多跨越 hysteresisDeg，进入仍按原始精确边界 */
  private matchPhaseWithHysteresis(value: number, currentPhase: ExercisePhase): ExercisePhase | null {
    const hyst = this.opts.hysteresisDeg;
    const comp = this.config.completePhase;
    const target = this.config.requiredIntermediatePhase;

    if (hyst > 0 && (currentPhase === comp || currentPhase === target)) {
      const curDef = this.config.phases.find((p) => p.phase === currentPhase);
      if (curDef) {
        const [lo, hi] = curDef.condition.range;
        if (value >= lo - hyst && value <= hi + hyst) {
          // 仍滞留在当前端点迟滞带内，但如果已经一脚跨进对向端点（extreme 情况）则直接放行
          const oppPhase = currentPhase === comp ? target : comp;
          const oppDef = this.config.phases.find((p) => p.phase === oppPhase);
          const inOpp =
            oppDef !== undefined &&
            value >= oppDef.condition.range[0] &&
            value <= oppDef.condition.range[1];
          if (!inOpp) {
            return currentPhase;
          }
        }
      }
    }

    for (const def of this.config.phases) {
      const [lo, hi] = def.condition.range;
      if (value >= lo && value <= hi) {
        return def.phase;
      }
    }
    return null;
  }

  /** 抗抖动主指标方向追踪（非对称迟滞 + 局部极值锚点 + 240ms 短窗趋势） */
  private updateMotionTrend(fsm: SideFsm, value: number, ts: number): void {
    fsm.metricSamples.push({ t: ts, v: value });
    while (
      fsm.metricSamples.length > 2 &&
      (fsm.metricSamples.length > 6 || ts - fsm.metricSamples[0].t > 240)
    ) {
      fsm.metricSamples.shift();
    }
    const winDelta = fsm.metricSamples.length >= 2 ? value - fsm.metricSamples[0].v : 0;

    if (fsm.initAnchor === null) {
      fsm.initAnchor = value;
      fsm.dirPivot = value;
      return;
    }

    if (fsm.motionDir === 'flat') {
      const net = value - fsm.initAnchor;
      if (net >= 2.5) {
        fsm.motionDir = 'up';
        fsm.dirPivot = value;
      } else if (net <= -2.5) {
        fsm.motionDir = 'down';
        fsm.dirPivot = value;
      }
      return;
    }

    if (fsm.motionDir === 'up') {
      if (fsm.dirPivot === null || value > fsm.dirPivot) {
        fsm.dirPivot = value;
      }
      const drop = fsm.dirPivot - value;
      if (drop >= 4.5 || (drop >= 3.5 && winDelta <= -3.5)) {
        fsm.motionDir = 'down';
        fsm.dirPivot = value;
      }
    } else {
      if (fsm.dirPivot === null || value < fsm.dirPivot) {
        fsm.dirPivot = value;
      }
      const rise = value - fsm.dirPivot;
      if (rise >= 4.5 || (rise >= 3.5 && winDelta >= 3.5)) {
        fsm.motionDir = 'up';
        fsm.dirPivot = value;
      }
    }
  }

  /** 根据阶段、是否到达目标位与极值回撤量，精准判定当前是去程还是回程 */
  private updateTripState(fsm: SideFsm, metricVal: number): void {
    const returnDir: 'up' | 'down' = this.approachDir === 'up' ? 'down' : 'up';

    if (fsm.phase === this.config.completePhase && !fsm.visitedIntermediate) {
      fsm.trip = 'idle';
      fsm.repPeakValue = null;
      return;
    }

    if (fsm.repPeakValue === null) {
      fsm.repPeakValue = metricVal;
    } else if (this.approachDir === 'up') {
      if (metricVal > fsm.repPeakValue) fsm.repPeakValue = metricVal;
    } else if (metricVal < fsm.repPeakValue) {
      fsm.repPeakValue = metricVal;
    }

    const retreatFromPeak =
      this.approachDir === 'up'
        ? fsm.repPeakValue - metricVal
        : metricVal - fsm.repPeakValue;

    if (fsm.visitedIntermediate) {
      if (
        fsm.phase !== this.config.requiredIntermediatePhase ||
        retreatFromPeak >= 4.0 ||
        fsm.motionDir === returnDir
      ) {
        fsm.trip = 'returning';
      } else {
        fsm.trip = 'peak';
      }
      return;
    }

    if (retreatFromPeak >= 5.0 && fsm.motionDir === returnDir) {
      fsm.trip = 'returning';
      return;
    }

    if (fsm.trip === 'returning') {
      if (fsm.motionDir === this.approachDir && retreatFromPeak <= 2.5) {
        fsm.trip = 'approaching';
      }
      return;
    }

    fsm.trip = 'approaching';
  }

  /** 根据阶段与往返行程生成准确的中文显示标签 */
  private resolveDisplayLabel(phase: ExercisePhase, trip: RepTripPhase): string {
    const base = this.labelOf(phase);
    if (
      trip === 'returning' &&
      phase !== this.config.completePhase &&
      phase !== this.config.requiredIntermediatePhase
    ) {
      return RETURN_LABEL_MAP[base] ?? '控制还原';
    }
    return base;
  }

  /** 获取阶段中文名 */
  private labelOf(phase: ExercisePhase): string {
    const def = this.config.phases.find((p) => p.phase === phase);
    return def ? def.label : phase;
  }

  /** 重置状态机 */
  reset(): void {
    this.selector.reset();
    this.viewTracker.reset();
    this.side = this.sideMode === 'right' ? 'right' : 'left';
    this.activeSide = this.side;
    this.fsms.left = createSideFsm(this.config.completePhase);
    this.fsms.right = createSideFsm(this.config.completePhase);
    this.currentPhase = this.config.completePhase;
    this.currentPhaseLabel = this.labelOf(this.config.completePhase);
    this.repCount = 0;
    this.lastRepTs = -Infinity;
    this.lastRepSide = null;
  }

  /** 当前活跃侧（供 PoseEngine / ShapeMonitor / RuleEngine 对齐） */
  getActiveSide(): ResolvedSide {
    return this.activeSide;
  }

  /** 当前计数 */
  getCount(): number {
    return this.repCount;
  }

  /** 当前阶段 */
  getPhase(): ExercisePhase {
    return this.currentPhase;
  }

  /** 当前阶段中文名 */
  getPhaseLabel(): string {
    return this.currentPhaseLabel;
  }

  /** 当前往返行程状态 */
  getTrip(): RepTripPhase {
    return this.fsms[this.activeSide].trip;
  }

  /** 本次 rep 是否已到达过目标阶段 */
  hasVisitedTarget(): boolean {
    return this.fsms[this.activeSide].visitedIntermediate;
  }

  /** 当前主指标趋势方向 */
  getMotionDirection(): 'up' | 'down' | 'flat' {
    return this.fsms[this.activeSide].motionDir;
  }

  /** 去程方向（供外部查询） */
  getApproachDirection(): 'up' | 'down' {
    return this.approachDir;
  }
}

function isCounterPairNonDegenerate(
  landmarks: Landmark[],
  triple: JointPoints,
  aspect: number,
): boolean {
  const pa = landmarks[triple.a];
  const pb = landmarks[triple.b];
  if (!pa || !pb) return false;
  return Math.hypot((pb.x - pa.x) * aspect, pb.y - pa.y) >= 0.02;
}
