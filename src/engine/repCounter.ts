/**
 * RepCounter —— 通用计数状态机（配置驱动）。
 *
 * 逻辑：
 * - 每帧根据 RepCounterConfig.phases 中各条件的角度区间确定「最匹配的阶段」；
 * - 记录是否访问过 requiredIntermediatePhase（防抖）；
 * - 当从中间阶段回到 completePhase 且距上次完成超过 minRepIntervalMs 时，repCount += 1。
 *
 * 不硬编码任何动作参数。
 */

import { calcJointAngle, getVideoAspectRatio } from './angleCalculator';
import { ConfidenceGate } from './confidenceGate';
import { SideSelector, tripleForSide, type ResolvedSide } from '../utils/sideResolver';
import type { CounterSide, ExercisePhase, JointPoints, RepCounterConfig, RepCounterState } from '../types/exercise';
import type { Landmark } from '../types/pose';

const DEFAULT_MIN_INTERVAL_MS = 800;

export class RepCounter {
  private config: RepCounterConfig;
  private gate: ConfidenceGate;
  private currentPhase: ExercisePhase;
  private currentPhaseLabel: string;
  private visitedIntermediate: boolean;
  private repCount: number;
  private lastRepTs: number;
  private sideMode: CounterSide;
  private selector = new SideSelector();
  private side: ResolvedSide = 'left';

  /**
   * @param config 计数状态机配置
   * @param gate 置信度门控实例
   */
  constructor(config: RepCounterConfig, gate: ConfidenceGate, side: CounterSide = 'auto') {
    this.config = config;
    this.gate = gate;
    this.sideMode = side;
    if (side === 'left' || side === 'right') {
      this.side = side;
    }
    this.currentPhase = config.completePhase;
    this.currentPhaseLabel = this.labelOf(config.completePhase);
    this.visitedIntermediate = false;
    this.repCount = 0;
    this.lastRepTs = -Infinity;
  }

  /**
   * 每帧更新状态机。
   * @param landmarks 平滑后关键点（2D 归一化，已由 calcJointAngle 按宽高比校正）
   * @param timestampMs 时间戳（ms）
   * @param _worldLandmarks 保留签名兼容（12 段实拍视频实测 2D 宽高比校正角度显著更准）
   * @returns 计数状态
   */
  update(landmarks: Landmark[], timestampMs: number, _worldLandmarks?: Landmark[]): RepCounterState {
    const nextPhase = this.detectPhase(landmarks);
    let repJustCompleted = false;

    if (nextPhase !== null) {
      const prevPhase = this.currentPhase;

      // 记录是否经过必需的中间阶段
      if (nextPhase === this.config.requiredIntermediatePhase) {
        this.visitedIntermediate = true;
      }

      // 阶段变化处理
      if (nextPhase !== prevPhase) {
        this.currentPhase = nextPhase;
        this.currentPhaseLabel = this.labelOf(nextPhase);
      }

      // 完成判定：回到 completePhase 且此前经过中间阶段
      if (
        nextPhase === this.config.completePhase &&
        prevPhase !== this.config.completePhase &&
        this.visitedIntermediate
      ) {
        const minInterval = this.config.minRepIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
        if (timestampMs - this.lastRepTs >= minInterval) {
          this.repCount += 1;
          this.lastRepTs = timestampMs;
          repJustCompleted = true;
        }
        this.visitedIntermediate = false;
      }
    }

    return {
      phase: this.currentPhase,
      phaseLabel: this.currentPhaseLabel,
      repCount: this.repCount,
      repJustCompleted,
    };
  }

  /** 根据当前角度匹配阶段（返回阶段名或 null） */
  private detectPhase(landmarks: Landmark[]): ExercisePhase | null {
    // auto 模式下先按可见度定边，避免单侧动作读到静止的另一侧
    if (this.sideMode === 'auto') {
      this.side = this.selector.resolve(landmarks);
    }
    // 12 段实拍视频实测：MediaPipe 单目 worldLandmarks 存在 25-45° 深度压缩，
    // 宽高比校正后的 2D 关键点角度在动作分段计数上最稳定可靠。
    const primaryPhase = this.matchPhaseForSide(landmarks, this.side, false);

    // 双侧自动模式下：当主侧处于起始静止位（如仅抬/弯举右手或交替弯举）时，
    // 同步检查对侧是否已进入发力阶段，避免右手单独动作时状态机卡在 top 导致漏检。
    if (
      this.sideMode === 'auto' &&
      (primaryPhase === null || primaryPhase === this.config.completePhase)
    ) {
      const otherSide: ResolvedSide = this.side === 'left' ? 'right' : 'left';
      const otherPhase = this.matchPhaseForSide(landmarks, otherSide, true);
      if (otherPhase !== null && otherPhase !== this.config.completePhase) {
        return otherPhase;
      }
      if (primaryPhase === null && otherPhase !== null) {
        return otherPhase;
      }
    }
    return primaryPhase;
  }

  /** 按指定边匹配阶段；requireNonDegenerate 为真时过滤退化的零长度占位点 */
  private matchPhaseForSide(
    landmarks: Landmark[],
    side: ResolvedSide,
    requireNonDegenerate: boolean,
  ): ExercisePhase | null {
    const aspect = getVideoAspectRatio();
    for (const def of this.config.phases) {
      const triple = tripleForSide(def.condition.triple, side);
      if (!this.gate.isTripleValid(landmarks, triple)) {
        continue;
      }
      if (requireNonDegenerate && !isCounterTripleNonDegenerate(landmarks, triple, aspect)) {
        continue;
      }
      const angle = calcJointAngle(landmarks, triple);
      const [low, high] = def.condition.range;
      if (angle >= low && angle <= high) {
        return def.phase;
      }
    }
    return null;
  }

  /** 获取阶段中文名 */
  private labelOf(phase: ExercisePhase): string {
    const def = this.config.phases.find((p) => p.phase === phase);
    return def ? def.label : phase;
  }

  /** 重置状态机 */
  reset(): void {
    this.currentPhase = this.config.completePhase;
    this.currentPhaseLabel = this.labelOf(this.config.completePhase);
    this.visitedIntermediate = false;
    this.repCount = 0;
    this.lastRepTs = -Infinity;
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
}

function isCounterTripleNonDegenerate(
  landmarks: Landmark[],
  triple: JointPoints,
  aspect: number,
): boolean {
  const pa = landmarks[triple.a];
  const pb = landmarks[triple.b];
  if (!pa || !pb) return false;
  if (Math.hypot((pb.x - pa.x) * aspect, pb.y - pa.y) < 0.02) return false;
  if ('c' in triple) {
    const pc = landmarks[triple.c];
    if (!pc) return false;
    if (Math.hypot((pc.x - pb.x) * aspect, pc.y - pb.y) < 0.02) return false;
  }
  return true;
}
