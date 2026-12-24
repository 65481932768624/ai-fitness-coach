/**
 * RuleEngine —— 规则判定引擎（纯配置驱动）。
 *
 * 职责：遍历 ExerciseConfig.rules，对每条规则：
 * 1. ConfidenceGate 校验三点可见度；
 * 2. AngleCalculator 计算实测角度；
 * 3. 判断是否落在 targetRange 之外（并按 activePhases + activeDirection 过滤）；
 * 4. 产出 RuleViolation[]。
 *
 * 引擎不硬编码任何动作参数，全部来自配置。
 */

import {
  calcHorizontalDistance,
  calcJointAngle,
  calcJointAngle3D,
  calcVerticalAngle,
  calcVerticalDistance,
  getVideoAspectRatio,
} from './angleCalculator';
import {
  calcFrontCurlProxyAngle,
  isElbowTriple,
  isKneeTriple,
  isUprightTorsoValid,
  measureSegmentRatio2D,
  medianOf,
} from './angleGuards';
import {
  calcKneeValgusRatio2D,
  CameraViewTracker,
  detectCameraView,
  type CameraViewAngle,
} from './pose3d';
import {
  SideSelector,
  tripleForSide,
  type ResolvedSide,
  type SideFocus,
} from '../utils/sideResolver';
import { ConfidenceGate } from './confidenceGate';
import { inferApproachDirection } from './repCounter';
import type {
  CounterSide,
  ExerciseConfig,
  ExercisePhase,
  JointPoints,
  JointRule,
  JointTriple,
  RepTripPhase,
} from '../types/exercise';
import { hasValidWorldLandmarks, type Landmark } from '../types/pose';
import type { RuleViolation } from '../types/training';

/** 传入规则引擎的单次动作行程上下文，用于彻底隔离「上升/去程」与「下落/回程」 */
export interface RepEvaluationContext {
  trip: RepTripPhase;
  visitedTarget: boolean;
}

/** 规则引擎可选抗噪配置（PoseEngine 启用实时模式；默认关闭以兼容单帧合成单测） */
export interface RuleEngineOptions {
  /** 非 requireStallMs 规则触发前需连续违规的最短时长（ms；默认 0，PoseEngine 设为 260） */
  minViolationHoldMs?: number;
  /** bilateralDiff 对称性规则的最低容差下限（度；默认 0，PoseEngine 设为 24） */
  minBilateralDiffDeg?: number;
  /** 启用 3 帧中位数滤波、视角迟滞、正面深蹲 3D 膝角回退与休息态锁死抑制（默认 false） */
  filterSpikes?: boolean;
}

interface DirectionTrack {
  dir: 'up' | 'down' | 'flat';
  lastValue: number;
  initAnchor: number;
  /** 当前方向极值锚点：up 存最高点、down 存最低点，防止微小抖动翻转方向 */
  pivotValue: number;
  /** 与当前方向相反的连续步数（抗单帧毛刺翻转） */
  oppositeSteps: number;
  /** 停留检测锚点与上次明显移动时刻 */
  stallAnchor: number;
  lastMoveAt: number;
  /** 240ms 短窗样本（计算平滑速度与净趋势） */
  samples: Array<{ t: number; v: number }>;
  /** 3 帧中位数滤波缓冲（filterSpikes 启用时使用） */
  rawBuf: number[];
  /** 连续违规确认状态（非 requireStallMs 规则抗单帧毛刺） */
  violationSide: 'low' | 'high' | null;
  violationSinceMs: number;
}

const ALTERNATING_DUMBBELL_FLEX = new Set([
  'db-curl',
  'preacher-curl',
  'db-press',
  'db-incline-press',
]);
const ALTERNATING_DUMBBELL_RAISE = new Set(['db-lateral-raise', 'db-front-raise']);

function inferRuleSideFocus(config: ExerciseConfig): SideFocus {
  if (config.bodyPart === 'legs' || config.bodyPart === 'glutes' || config.bodyPart === 'calves') {
    return 'lower';
  }
  if (
    config.bodyPart === 'arms' ||
    config.bodyPart === 'shoulders' ||
    config.bodyPart === 'chest' ||
    config.bodyPart === 'back' ||
    config.bodyPart === 'forearms'
  ) {
    return 'upper';
  }
  return 'all';
}

export class RuleEngine {
  private config: ExerciseConfig;
  private gate: ConfidenceGate;
  private sideMode: CounterSide;
  private readonly sideFocus: SideFocus;
  private readonly opts: Required<RuleEngineOptions>;
  private selector = new SideSelector();
  private viewTracker = new CameraViewTracker();
  private side: ResolvedSide = 'left';
  /** 由 repCounter 自动推导的「去程」数值方向（null 表示无计数状态机） */
  private readonly approachDir: 'up' | 'down' | null;

  /**
   * 每条规则（按 trackKey = `${rule.id}__${side}`）的运动方向、中位数与违规驻留轨迹。
   */
  private tracks = new Map<string, DirectionTrack>();
  /** 当前帧时间戳，updateDirection 内部要用 */
  private frameNow = 0;
  /** 最近一帧各规则的实测值（含是否处于生效阶段，供自校准精准采样） */
  private lastMeasurements: Array<{ ruleId: string; value: number; active: boolean }> = [];
  /** 从静止建立初始方向的净位移阈值（度） */
  private static readonly INIT_HYSTERESIS = 2.5;
  /** 已确立方向后的单次强反转阈值（度），大幅压制手机端 MediaPipe 抖动翻向 */
  private static readonly REVERSAL_HYSTERESIS = 5.0;
  /** 连续多帧平滑反转阈值（度，需配合 ≥2 步同向 + 窗口净位移） */
  private static readonly SMOOTH_REVERSAL_HYSTERESIS = 3.5;

  /**
   * @param config 动作配置
   * @param gate 置信度门控实例
   */
  constructor(
    config: ExerciseConfig,
    gate: ConfidenceGate,
    side: CounterSide = 'auto',
    options?: RuleEngineOptions,
  ) {
    this.config = config;
    this.gate = gate;
    this.sideMode = side;
    this.sideFocus = inferRuleSideFocus(config);
    this.opts = {
      minViolationHoldMs: options?.minViolationHoldMs ?? 0,
      minBilateralDiffDeg: options?.minBilateralDiffDeg ?? 0,
      filterSpikes: options?.filterSpikes ?? false,
    };
    if (side === 'left' || side === 'right') {
      this.side = side;
    }
    this.approachDir = config.repCounter ? inferApproachDirection(config.repCounter) : null;
  }

  /** 当前检测边 */
  getSide(): ResolvedSide {
    return this.side;
  }

  /**
   * 评估当前帧所有规则。
   * @param landmarks 平滑后关键点（2D 归一化，已按宽高比校正）
   * @param phase 当前状态机阶段
   * @param timestampMs 时间戳（ms）
   * @param _worldLandmarks 保留签名兼容；主角度使用实测更稳的 2D 宽高比校正坐标
   * @returns 违规列表（可能为空）
   */
  evaluate(
    landmarks: Landmark[],
    phase: ExercisePhase,
    timestampMs: number,
    worldLandmarks?: Landmark[],
    repContext?: RepEvaluationContext,
  ): RuleViolation[] {
    this.lastMeasurements = [];

    const violations: RuleViolation[] = [];
    this.frameNow = timestampMs;
    if (landmarks.length < 33) {
      return violations;
    }
    this.updateSide(landmarks);
    const aspect = getVideoAspectRatio();
    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;
    const view: CameraViewAngle = this.opts.filterSpikes
      ? this.viewTracker.resolve(landmarks, aspect, validWorld)
      : detectCameraView(landmarks, aspect, validWorld);
    // 判定双肩是否真正正对镜头（排除斜 45° 时远侧遮挡带来的 ±15–30° 单目深度误差）
    const isSquareToCamera =
      !validWorld || Math.abs(validWorld[11].z - validWorld[12].z) < 0.14;
    const isCurlExercise =
      this.config.id === 'db-curl' || this.config.id === 'preacher-curl';

    for (const rule of this.config.rules) {
      /*
       * 顺序很重要：必须先测量并更新方向，再判断规则是否生效。
       */
      const metric = rule.metric ?? 'angle';
      if (metric === 'bilateralDiff') {
        const leftTriple = rule.triple;
        const rightTriple = rule.rightTriple;
        // 双侧对称性仅在正面且正对镜头时评估；斜 45° 远侧遮挡的单目 3D 误差过大（±15–30°），禁用防误报
        const canBilateral = view === 'front' && isSquareToCamera;
        if (
          !canBilateral ||
          !rightTriple ||
          !('c' in leftTriple) ||
          !this.gate.isTripleValid(landmarks, leftTriple) ||
          !this.gate.isTripleValid(landmarks, rightTriple) ||
          !isTripleNonDegenerate(landmarks, leftTriple, aspect) ||
          !isTripleNonDegenerate(landmarks, rightTriple, aspect)
        ) {
          this.clearViolationHold(rule.id);
          continue;
        }
        const pair = this.measureBilateralAngles(landmarks, leftTriple, rightTriple, validWorld);
        // 哑铃类动作在 auto 模式下允许单臂/交替训练：一侧明显静止垂放、另一侧正在发力时不误报「左右不对称」
        if (this.sideMode === 'auto') {
          const minA = Math.min(pair.left, pair.right);
          const maxA = Math.max(pair.left, pair.right);
          if (
            ALTERNATING_DUMBBELL_FLEX.has(this.config.id) &&
            maxA >= 115 &&
            minA <= 95 &&
            maxA - minA >= 45
          ) {
            this.clearViolationHold(rule.id);
            continue;
          }
          if (ALTERNATING_DUMBBELL_RAISE.has(this.config.id) && minA <= 28 && maxA >= 55) {
            this.clearViolationHold(rule.id);
            continue;
          }
        }
        const diff = this.filterValue(rule.id, pair.diff);
        this.updateDirection(rule.id, diff);
        const active = this.isRuleActive(rule, phase, rule.id, repContext);
        this.lastMeasurements.push({ ruleId: rule.id, value: diff, active });
        if (!active) {
          this.clearViolationHold(rule.id);
          continue;
        }
        const effectiveHigh = Math.max(rule.targetRange[1], this.opts.minBilateralDiffDeg);
        const holdMs =
          this.opts.minViolationHoldMs > 0 ? Math.max(this.opts.minViolationHoldMs, 360) : 0;
        const violation = this.evaluateRule(rule, timestampMs, leftTriple, diff, rule.id, {
          effectiveHigh,
          holdOverrideMs: holdMs,
          view,
          validWorld,
          phase,
          repContext,
        });
        if (violation) {
          violations.push(violation);
        }
        continue;
      }

      // 卧推/推胸「大臂外展夹角」：有 3D 点时用真实空间 3D 角（正面/斜45°均准）；无 3D 点时仅在正面可信
      const isPressArmAngle =
        (rule.id === 'shoulder-angle' && this.config.id === 'benchpress') ||
        (rule.id === 'arm-angle' &&
          (this.config.id === 'machine-press' ||
            this.config.id === 'db-press' ||
            this.config.id === 'bb-incline-press' ||
            this.config.id === 'db-incline-press'));
      if (isPressArmAngle && !validWorld && view !== 'front') {
        continue;
      }

      if (metric === 'kneeValgusRatio') {
        // 膝内扣仅在正面/正背机位可见，侧拍双膝前后重叠必定误报
        if (view !== 'front') {
          continue;
        }
        const knees: JointPoints = { a: 25, b: 26 };
        const ankles: JointPoints = { a: 27, b: 28 };
        if (
          !this.gate.isTripleValid(landmarks, knees) ||
          !this.gate.isTripleValid(landmarks, ankles)
        ) {
          continue;
        }
        const ratio = this.filterValue(rule.id, calcKneeValgusRatio2D(landmarks, aspect));
        this.updateDirection(rule.id, ratio);
        const active = this.isRuleActive(rule, phase, rule.id, repContext);
        this.lastMeasurements.push({ ruleId: rule.id, value: ratio, active });
        if (!active) {
          this.clearViolationHold(rule.id);
          continue;
        }
        const violation = this.evaluateRule(rule, timestampMs, knees, ratio, rule.id, {
          view,
          validWorld,
          phase,
          repContext,
        });
        if (violation) {
          violations.push(violation);
        }
        continue;
      }

      // 正面视角下看不到矢状面髋部折叠角（2D 恒近 160–178°），跳过 hip-depth 避免每次深蹲底部误报「髋没折够」
      if (rule.id === 'hip-depth' && view === 'front') {
        this.clearViolationHold(`${rule.id}__left`);
        this.clearViolationHold(`${rule.id}__right`);
        continue;
      }

      const primarySide = this.side;
      const primaryTriple = tripleForSide(rule.triple, primarySide);
      const otherSide: ResolvedSide = primarySide === 'left' ? 'right' : 'left';
      const otherTriple = tripleForSide(rule.triple, otherSide);
      const isDistinctOpposite =
        otherTriple.a !== primaryTriple.a || otherTriple.b !== primaryTriple.b;

      const primaryKey = `${rule.id}__${primarySide}`;
      const otherKey = `${rule.id}__${otherSide}`;

      const hasDirectionGate = Boolean(rule.activeDirection && rule.activeDirection !== 'both');
      const primaryValid =
        this.gate.isTripleValid(landmarks, primaryTriple) &&
        isTripleNonDegenerate(landmarks, primaryTriple, aspect);
      // 非方向性姿态稳定规则（如 elbow-drift / elbow-fixed / torso-lean）仅在正面同步查对侧，
      // 避免斜 45°（偏航角达 62°）下被身体遮挡的远侧手臂误报大臂歪斜或肘弯
      const allowOppositeView = hasDirectionGate ? view !== 'side' : view === 'front';
      const oppositeValid =
        this.sideMode === 'auto' &&
        isDistinctOpposite &&
        allowOppositeView &&
        this.gate.isTripleValid(landmarks, otherTriple) &&
        isTripleNonDegenerate(landmarks, otherTriple, aspect);

      const use3DForPressArm = isPressArmAngle && Boolean(validWorld);
      const isTorsoVAngle =
        metric === 'vAngle' &&
        (rule.id.includes('lean') || rule.id.includes('torso') || rule.id === 'chest-anchor');
      // 正面视角下，矢状面前倾/后仰角（如深蹲 torso-lean [10,40]、弯举/下拉 torso-lean/lean-back、胸贴垫）
      // 2D 投影测的是左右侧倾而非前后倾，且左右/前后晃动已由 SwayMonitor 专门捕捉，直接跳过防误报
      if (
        isTorsoVAngle &&
        view === 'front' &&
        (rule.targetRange[0] >= 8 || rule.id === 'chest-anchor' || rule.id.includes('lean'))
      ) {
        this.clearViolationHold(primaryKey);
        this.clearViolationHold(otherKey);
        continue;
      }

      const isElbowHoldRule = rule.id === 'elbow-fixed' || rule.id === 'elbow-hold';
      const isCurlRomRule =
        isCurlExercise && (rule.id === 'curl-top' || rule.id === 'curl-bottom');

      const measureFor = (t: JointPoints): number | null => {
        if (isTorsoVAngle && !isUprightTorsoValid(landmarks, t, aspect)) {
          return null;
        }
        if (isElbowHoldRule && 'c' in t) {
          const seg = measureSegmentRatio2D(landmarks, t, aspect);
          // 手臂正对镜头严重透视缩短（min/max < 0.62）时，单目 2D/3D 肘角均严重偏小失真，跳过防误报
          if (seg.ratio < 0.62) {
            return null;
          }
          const ang2 = this.measure(landmarks, rule, t);
          if (seg.ratio < 0.78 && validWorld && this.config.id === 'db-lateral-raise') {
            return Math.max(ang2, calcJointAngle3D(validWorld, t));
          }
          return ang2;
        }
        if (isCurlRomRule && view === 'front' && isElbowTriple(t)) {
          const proxy = calcFrontCurlProxyAngle(landmarks, t, aspect, view);
          if (proxy !== null) {
            return proxy;
          }
        }
        if (
          this.opts.filterSpikes &&
          view === 'front' &&
          validWorld &&
          rule.id === 'knee-depth' &&
          isKneeTriple(t)
        ) {
          const ang3 = calcJointAngle3D(validWorld, t);
          if (Number.isFinite(ang3) && ang3 > 0) {
            return ang3;
          }
        }
        if (use3DForPressArm && validWorld && 'c' in t) {
          return calcJointAngle3D(validWorld, t);
        }
        const raw = this.measure(landmarks, rule, t);
        // 直立/坐姿躯干倾角拦截非物理 >95° 倒立毛刺（如坐姿出画髋点漂移到肩上方）
        if (isTorsoVAngle && rule.targetRange[1] <= 55 && raw > 95) {
          return null;
        }
        return raw;
      };

      const rawPrimary = primaryValid ? measureFor(primaryTriple) : null;
      const rawOther = oppositeValid ? measureFor(otherTriple) : null;
      const primaryAngle = rawPrimary !== null ? this.filterValue(primaryKey, rawPrimary) : null;
      const otherAngle = rawOther !== null ? this.filterValue(otherKey, rawOther) : null;

      if (primaryAngle !== null) {
        this.updateDirection(primaryKey, primaryAngle);
      } else {
        this.clearViolationHold(primaryKey);
      }
      if (otherAngle !== null) {
        this.updateDirection(otherKey, otherAngle);
      } else {
        this.clearViolationHold(otherKey);
      }

      // 方向性幅度规则（如弯举幅度/下放幅度/侧平举高度）只评估当前正在发力的那一侧，
      // 避免单臂/交替弯举时，微屈悬停在 105–134° 的静止手误报「没弯到位」。
      let evalPrimary = primaryAngle !== null;
      let evalOpposite = otherAngle !== null && !hasDirectionGate;

      if (hasDirectionGate && primaryAngle !== null && otherAngle !== null) {
        const primaryAtRest = isAngleAtRestExtreme(rule, primaryAngle);
        const otherAtRest = isAngleAtRestExtreme(rule, otherAngle);
        const [low, high] = rule.targetRange;
        const primaryRatio =
          'c' in primaryTriple
            ? measureSegmentRatio2D(landmarks, primaryTriple, aspect).secondOverFirst
            : 1;
        const otherRatio =
          'c' in otherTriple
            ? measureSegmentRatio2D(landmarks, otherTriple, aspect).secondOverFirst
            : 1;
        const switchToOther =
          (primaryAtRest && !otherAtRest) ||
          (rule.activeDirection === 'down' &&
            high < 120 &&
            otherAngle <= high + 5 &&
            primaryAngle - otherAngle >= 28 &&
            !(otherRatio < 0.28 && primaryRatio >= 0.55)) ||
          (rule.activeDirection === 'up' &&
            low < 110 &&
            otherAngle >= low - 5 &&
            otherAngle - primaryAngle >= 28 &&
            !(otherRatio < 0.28 && primaryRatio >= 0.55));
        if (switchToOther) {
          evalPrimary = false;
          evalOpposite = true;
        }
      } else if (hasDirectionGate && primaryAngle === null && otherAngle !== null) {
        evalOpposite = true;
      }

      const primaryActive =
        evalPrimary &&
        primaryAngle !== null &&
        this.isRuleActive(rule, phase, primaryKey, repContext);
      const oppositeActive =
        evalOpposite && otherAngle !== null && this.isRuleActive(rule, phase, otherKey, repContext);
      if (evalPrimary && primaryAngle !== null) {
        this.lastMeasurements.push({ ruleId: rule.id, value: primaryAngle, active: primaryActive });
      } else if (evalOpposite && otherAngle !== null) {
        this.lastMeasurements.push({ ruleId: rule.id, value: otherAngle, active: oppositeActive });
      }

      let primaryViolation: RuleViolation | null = null;
      if (primaryActive && primaryAngle !== null) {
        primaryViolation = this.evaluateRule(rule, timestampMs, primaryTriple, primaryAngle, primaryKey, {
          view,
          validWorld,
          phase,
          repContext,
        });
      } else {
        this.clearViolationHold(primaryKey);
      }

      let oppositeViolation: RuleViolation | null = null;
      if (oppositeActive && otherAngle !== null) {
        oppositeViolation = this.evaluateRule(rule, timestampMs, otherTriple, otherAngle, otherKey, {
          view,
          validWorld,
          phase,
          repContext,
        });
      } else {
        this.clearViolationHold(otherKey);
      }

      const chosen = pickWorseViolation(primaryViolation, oppositeViolation);
      if (chosen) {
        violations.push(chosen);
      }
    }
    return violations;
  }

  /**
   * 离线评估：用于 hold 模式采样（不关心阶段）。
   */
  evaluateAll(
    landmarks: Landmark[],
    timestampMs: number,
    worldLandmarks?: Landmark[],
  ): RuleViolation[] {
    this.lastMeasurements = [];
    this.frameNow = timestampMs;
    const violations: RuleViolation[] = [];
    if (landmarks.length < 33) {
      return violations;
    }
    this.updateSide(landmarks);
    const aspect = getVideoAspectRatio();
    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;
    const view = detectCameraView(landmarks, aspect, validWorld);

    for (const rule of this.config.rules) {
      const metric = rule.metric ?? 'angle';
      if (metric === 'bilateralDiff') {
        const leftTriple = rule.triple;
        const rightTriple = rule.rightTriple;
        const isSquare = !validWorld || Math.abs(validWorld[11].z - validWorld[12].z) < 0.14;
        const canBilateral = view === 'front' && isSquare;
        if (
          !canBilateral ||
          !rightTriple ||
          !('c' in leftTriple) ||
          !this.gate.isTripleValid(landmarks, leftTriple) ||
          !this.gate.isTripleValid(landmarks, rightTriple)
        ) {
          this.clearViolationHold(rule.id);
          continue;
        }
        const diff = this.filterValue(
          rule.id,
          this.measureBilateralAngles(landmarks, leftTriple, rightTriple, validWorld).diff,
        );
        this.lastMeasurements.push({ ruleId: rule.id, value: diff, active: true });
        this.updateDirection(rule.id, diff);
        const violation = this.evaluateRule(rule, timestampMs, leftTriple, diff, rule.id, {
          effectiveHigh: Math.max(rule.targetRange[1], this.opts.minBilateralDiffDeg),
          holdOverrideMs:
            this.opts.minViolationHoldMs > 0 ? Math.max(this.opts.minViolationHoldMs, 360) : 0,
          view,
          validWorld,
        });
        if (violation) {
          violations.push(violation);
        }
        continue;
      }

      if (metric === 'kneeValgusRatio') {
        if (view !== 'front') {
          continue;
        }
        const knees: JointPoints = { a: 25, b: 26 };
        const ankles: JointPoints = { a: 27, b: 28 };
        if (
          !this.gate.isTripleValid(landmarks, knees) ||
          !this.gate.isTripleValid(landmarks, ankles)
        ) {
          continue;
        }
        const ratio = calcKneeValgusRatio2D(landmarks, aspect);
        this.lastMeasurements.push({ ruleId: rule.id, value: ratio, active: true });
        this.updateDirection(rule.id, ratio);
        const violation = this.evaluateRule(rule, timestampMs, knees, ratio, rule.id);
        if (violation) {
          violations.push(violation);
        }
        continue;
      }

      // 正面视角下看不到矢状面髋部折叠角（2D 恒近 160–178°），跳过 hip-depth 避免每次深蹲底部误报「髋没折够」
      if (rule.id === 'hip-depth' && view === 'front') {
        this.clearViolationHold(`${rule.id}__left`);
        this.clearViolationHold(`${rule.id}__right`);
        continue;
      }

      const primarySide = this.side;
      const primaryTriple = tripleForSide(rule.triple, primarySide);
      const otherSide: ResolvedSide = primarySide === 'left' ? 'right' : 'left';
      const otherTriple = tripleForSide(rule.triple, otherSide);
      const isDistinctOpposite =
        otherTriple.a !== primaryTriple.a || otherTriple.b !== primaryTriple.b;

      const primaryValid =
        this.gate.isTripleValid(landmarks, primaryTriple) &&
        isTripleNonDegenerate(landmarks, primaryTriple, aspect);
      const oppositeValid =
        this.sideMode === 'auto' &&
        isDistinctOpposite &&
        view !== 'side' &&
        this.gate.isTripleValid(landmarks, otherTriple) &&
        isTripleNonDegenerate(landmarks, otherTriple, aspect);

      let primaryViolation: RuleViolation | null = null;
      if (primaryValid) {
        const angle = this.measure(landmarks, rule, primaryTriple);
        this.lastMeasurements.push({ ruleId: rule.id, value: angle, active: true });
        this.updateDirection(rule.id, angle);
        primaryViolation = this.evaluateRule(rule, timestampMs, primaryTriple, angle, rule.id);
      }

      let oppositeViolation: RuleViolation | null = null;
      if (oppositeValid) {
        const otherKey = `${rule.id}__${otherSide}`;
        const otherAngle = this.measure(landmarks, rule, otherTriple);
        if (!primaryValid) {
          this.lastMeasurements.push({ ruleId: rule.id, value: otherAngle, active: true });
        }
        this.updateDirection(otherKey, otherAngle);
        oppositeViolation = this.evaluateRule(
          rule,
          timestampMs,
          otherTriple,
          otherAngle,
          otherKey,
        );
      }

      const chosen = pickWorseViolation(primaryViolation, oppositeViolation);
      if (chosen) {
        violations.push(chosen);
      }
    }
    return violations;
  }

  /**
   * 判断规则在当前阶段 + 当前往返行程 + 当前方向是否生效。
   *
   * 双重隔离解决「下落时误喊没抬高 / 起身时误喊没蹲够 / 弯举时误喊下放不够」：
   * 1. 行程隔离（repContext.trip）：一旦到达目标极值进入 returning（或半程折返进入 returning），
   *    所有去程幅度规则立即停用；尚未到达目标极值处于 approaching 时，所有回程伸展规则立即停用。
   * 2. 强迟滞方向门控（5° 反转迟滞 + 极值锚点）：即使未传 repContext，单帧抖动也无法翻转方向。
   */
  private isRuleActive(
    rule: JointRule,
    phase: ExercisePhase,
    trackKey = rule.id,
    repContext?: RepEvaluationContext,
  ): boolean {
    if (rule.activePhases && rule.activePhases.length > 0) {
      if (!rule.activePhases.includes(phase)) {
        return false;
      }
    }
    const want = rule.activeDirection;
    if (want && want !== 'both') {
      // 行程级硬门控：彻底杜绝回程/下落误触发去程规则（或去程误触发回程规则）
      if (repContext && this.approachDir) {
        const isApproachRule = want === this.approachDir;
        if (isApproachRule) {
          if (repContext.trip === 'returning') {
            return false;
          }
          if (repContext.visitedTarget && repContext.trip === 'idle') {
            return false;
          }
        } else if (repContext.trip === 'approaching') {
          return false;
        }
      }

      const cur = this.tracks.get(trackKey)?.dir ?? 'flat';
      // 方向未建立时（刚开始动）不判定，避免第一帧误报
      if (cur === 'flat' || cur !== want) {
        return false;
      }
    }
    return true;
  }

  /**
   * 评估单条规则，返回违规或 null。
   *
   * triple 与 angle 由调用方传入——因为方向判定需要在
   * 生效判断之前就测量，避免 activeDirection 死锁。
   */
  private evaluateRule(
    rule: JointRule,
    timestampMs: number,
    triple: JointPoints,
    angle: number,
    trackKey = rule.id,
    ctx?: {
      effectiveHigh?: number;
      holdOverrideMs?: number;
      view?: CameraViewAngle;
      validWorld?: Landmark[];
      phase?: ExercisePhase;
      repContext?: RepEvaluationContext;
    },
  ): RuleViolation | null {
    const low = rule.targetRange[0];
    const high = ctx?.effectiveHigh ?? rule.targetRange[1];
    // 两点度量没有 c，用 b 占位，画布高亮只用到前两项
    const idx: [number, number, number] = [
      triple.a,
      triple.b,
      'c' in triple ? triple.c : triple.b,
    ];

    const track = this.tracks.get(trackKey);
    const vel = track ? this.computeWindowVelocity(track) : 0;

    /*
     * 停留检测：requireStallMs 设定后，只有数值停住够久才报。
     * 额外校验短窗速度：用户正在按规则目标方向稳定推进（≥12°/s）时不视为停滞，
     * 避免规范的 2-3 秒慢速向心/离心被中途打断。
     */
    const hasStallGate = rule.requireStallMs !== undefined && rule.requireStallMs > 0;
    if (hasStallGate) {
      const moved = track?.lastMoveAt;
      if (moved === undefined || timestampMs - moved < rule.requireStallMs!) {
        return null;
      }
      if (track && track.samples.length >= 3) {
        if (rule.activeDirection === 'up' && vel >= 12) {
          return null;
        }
        if (rule.activeDirection === 'down' && vel <= -12) {
          return null;
        }
      }
    }

    const holdMs = hasStallGate ? 0 : (ctx?.holdOverrideMs ?? this.opts.minViolationHoldMs);
    const checkHold = (side: 'low' | 'high'): boolean => {
      if (holdMs <= 0 || !track) return true;
      if (track.violationSide !== side) {
        track.violationSide = side;
        track.violationSinceMs = timestampMs;
        return false;
      }
      return timestampMs - track.violationSinceMs >= holdMs;
    };

    if (angle < low) {
      if (!rule.messageLow) {
        this.clearViolationHold(trackKey);
        return null;
      }
      // 正面视角弯举真 3D 49° 会投影成 2D 10°；若 3D 肘角 ≥35° 则拦截假「弯得太紧了」
      if (
        rule.id === 'curl-top' &&
        ctx?.view === 'front' &&
        ctx.validWorld &&
        isElbowTriple(triple) &&
        calcJointAngle3D(ctx.validWorld, triple) >= 35
      ) {
        this.clearViolationHold(trackKey);
        return null;
      }
      // 早退/折返防护：对要求「向上达到下限」的规则（如侧平举抬高、推起到位），
      // 只要数值已从近期高点明显回落 ≥2° 或短窗速度已转为下降（≤-10°/s），说明用户已开始下落，立刻拦截误报
      if (
        rule.activeDirection === 'up' &&
        track &&
        (track.pivotValue - angle >= 2.0 || (track.samples.length >= 3 && vel <= -10))
      ) {
        this.clearViolationHold(trackKey);
        return null;
      }
      if (!checkHold('low')) {
        return null;
      }
      return {
        ruleId: rule.id,
        label: rule.label,
        severity: rule.severity,
        message: rule.messageLow,
        actualAngle: angle,
        targetRange: rule.targetRange,
        triple: idx,
        timestampMs,
      };
    }
    if (angle > high) {
      if (!rule.messageHigh) {
        this.clearViolationHold(trackKey);
        return null;
      }
      // 组间静止休息（处于起始完成位且 trip=idle）时，不每 3 秒反复催「别锁死/留微屈」
      if (
        this.opts.filterSpikes &&
        ctx?.repContext?.trip === 'idle' &&
        ctx.phase === this.config.repCounter?.completePhase &&
        (rule.id === 'curl-bottom' || rule.id.includes('lockout') || rule.id === 'arms-extended')
      ) {
        this.clearViolationHold(trackKey);
        return null;
      }
      // 早退/折返防护：对要求「向下达到上限」的规则（如深蹲深度、弯举幅度、卧推下放），
      // 只要数值已从近期低点明显回升 ≥2° 或短窗速度已转为上升（≥+10°/s），说明用户已开始起身/还原，立刻拦截误报
      if (
        rule.activeDirection === 'down' &&
        track &&
        (angle - track.pivotValue >= 2.0 || (track.samples.length >= 3 && vel >= 10))
      ) {
        this.clearViolationHold(trackKey);
        return null;
      }
      if (!checkHold('high')) {
        return null;
      }
      return {
        ruleId: rule.id,
        label: rule.label,
        severity: rule.severity,
        message: rule.messageHigh,
        actualAngle: angle,
        targetRange: rule.targetRange,
        triple: idx,
        timestampMs,
      };
    }
    this.clearViolationHold(trackKey);
    return null;
  }

  /** 计算双侧关节角度与差值 */
  private measureBilateralAngles(
    landmarks: Landmark[],
    leftTriple: JointTriple,
    rightTriple: JointTriple,
    worldLandmarks?: Landmark[],
  ): { left: number; right: number; diff: number } {
    const left = worldLandmarks
      ? calcJointAngle3D(worldLandmarks, leftTriple)
      : calcJointAngle(landmarks, leftTriple);
    const right = worldLandmarks
      ? calcJointAngle3D(worldLandmarks, rightTriple)
      : calcJointAngle(landmarks, rightTriple);
    return { left, right, diff: Math.abs(left - right) };
  }

  /** 实时模式下对单通道做 3 帧滚动中位数滤波 */
  private filterValue(trackKey: string, value: number): number {
    if (!this.opts.filterSpikes || !Number.isFinite(value)) {
      return value;
    }
    let track = this.tracks.get(trackKey);
    if (!track) {
      track = {
        dir: 'flat',
        lastValue: value,
        initAnchor: value,
        pivotValue: value,
        oppositeSteps: 0,
        stallAnchor: value,
        lastMoveAt: this.frameNow,
        samples: [{ t: this.frameNow, v: value }],
        rawBuf: [value],
        violationSide: null,
        violationSinceMs: 0,
      };
      this.tracks.set(trackKey, track);
      return value;
    }
    track.rawBuf.push(value);
    if (track.rawBuf.length > 3) {
      track.rawBuf.shift();
    }
    return medianOf(track.rawBuf);
  }

  private clearViolationHold(trackKey: string): void {
    const track = this.tracks.get(trackKey);
    if (track) {
      track.violationSide = null;
      track.violationSinceMs = 0;
    }
  }

  /**
   * 按规则声明的度量方式取值（全部使用等比校正后的 2D 关键点）。
   */
  private measure(
    landmarks: Landmark[],
    rule: JointRule,
    triple?: JointPoints,
  ): number {
    const t = triple ?? rule.triple;
    const metric = rule.metric ?? 'angle';
    const pa = landmarks[t.a];
    const pb = landmarks[t.b];
    if (!pa || !pb) {
      return 0;
    }
    if (metric === 'vAngle') {
      return calcVerticalAngle(pa, pb);
    }
    if (metric === 'hDist') {
      return Math.round(calcHorizontalDistance(pa, pb) * 1000) / 10;
    }
    if (metric === 'vDist') {
      return Math.round(calcVerticalDistance(pa, pb) * 1000) / 10;
    }
    return calcJointAngle(landmarks, t);
  }

  /**
   * 更新某条规则的运动方向（非对称迟滞 + 局部极值锚点 + 240ms 短窗趋势）。
   *
   * 相比旧版 ±1.5° 对称累计位移法：
   * - 下落途中 MediaPipe 单帧 +1.5°~+4° 抖动绝对无法把 'down' 翻回 'up'；
   * - 必须偏离当前极值 ≥5.0°，或连续 ≥2 帧同向反转且短窗净位移 ≥3.5° 才确认变向；
   * - 同时保留 240ms 平滑角速度（°/s），用于折返早退拦截与慢速控制防打断。
   */
  private updateDirection(ruleId: string, value: number): void {
    if (!Number.isFinite(value)) {
      return;
    }
    const existing = this.tracks.get(ruleId);
    if (!existing) {
      this.tracks.set(ruleId, {
        dir: 'flat',
        lastValue: value,
        initAnchor: value,
        pivotValue: value,
        oppositeSteps: 0,
        stallAnchor: value,
        lastMoveAt: this.frameNow,
        samples: [{ t: this.frameNow, v: value }],
        rawBuf: [value],
        violationSide: null,
        violationSinceMs: 0,
      });
      return;
    }

    const delta = value - existing.lastValue;
    existing.lastValue = value;

    // 维护 240ms / 最多 6 帧滑动窗口
    existing.samples.push({ t: this.frameNow, v: value });
    while (
      existing.samples.length > 2 &&
      (existing.samples.length > 6 || this.frameNow - existing.samples[0].t > 240)
    ) {
      existing.samples.shift();
    }

    // 停留锚点漂移 ≥ 2.5° 才视为真实移动，避免整数四舍五入 ±1° 抖动不断重置 requireStallMs
    if (Math.abs(value - existing.stallAnchor) >= 2.5) {
      existing.stallAnchor = value;
      existing.lastMoveAt = this.frameNow;
    }

    const winDelta =
      existing.samples.length >= 2
        ? value - existing.samples[0].v
        : 0;

    if (existing.dir === 'flat') {
      const net = value - existing.initAnchor;
      if (net >= RuleEngine.INIT_HYSTERESIS) {
        existing.dir = 'up';
        existing.pivotValue = value;
        existing.oppositeSteps = 0;
      } else if (net <= -RuleEngine.INIT_HYSTERESIS) {
        existing.dir = 'down';
        existing.pivotValue = value;
        existing.oppositeSteps = 0;
      }
      return;
    }

    if (existing.dir === 'up') {
      if (value >= existing.pivotValue) {
        existing.pivotValue = value;
        existing.oppositeSteps = 0;
        return;
      }
      if (delta < -0.3) {
        existing.oppositeSteps += 1;
      } else if (delta > 0.3) {
        existing.oppositeSteps = 0;
      }
      const drop = existing.pivotValue - value;
      if (
        drop >= RuleEngine.REVERSAL_HYSTERESIS ||
        (drop >= RuleEngine.SMOOTH_REVERSAL_HYSTERESIS &&
          existing.oppositeSteps >= 2 &&
          winDelta <= -RuleEngine.SMOOTH_REVERSAL_HYSTERESIS)
      ) {
        existing.dir = 'down';
        existing.pivotValue = value;
        existing.oppositeSteps = 0;
      }
      return;
    }

    // existing.dir === 'down'
    if (value <= existing.pivotValue) {
      existing.pivotValue = value;
      existing.oppositeSteps = 0;
      return;
    }
    if (delta > 0.3) {
      existing.oppositeSteps += 1;
    } else if (delta < -0.3) {
      existing.oppositeSteps = 0;
    }
    const rise = value - existing.pivotValue;
    if (
      rise >= RuleEngine.REVERSAL_HYSTERESIS ||
      (rise >= RuleEngine.SMOOTH_REVERSAL_HYSTERESIS &&
        existing.oppositeSteps >= 2 &&
        winDelta >= RuleEngine.SMOOTH_REVERSAL_HYSTERESIS)
    ) {
      existing.dir = 'up';
      existing.pivotValue = value;
      existing.oppositeSteps = 0;
    }
  }

  /** 计算短窗平滑角速度（°/s） */
  private computeWindowVelocity(track: DirectionTrack): number {
    if (track.samples.length < 2) {
      return 0;
    }
    const first = track.samples[0];
    const last = track.samples[track.samples.length - 1];
    const dtSec = (last.t - first.t) / 1000;
    if (dtSec < 0.04) {
      return 0;
    }
    return (last.v - first.v) / dtSec;
  }

  /** 当前某条规则的运动方向（优先查当前检测侧，调试与测试用） */
  getDirection(ruleId: string): 'up' | 'down' | 'flat' {
    return (
      this.tracks.get(`${ruleId}__${this.side}`)?.dir ??
      this.tracks.get(ruleId)?.dir ??
      'flat'
    );
  }

  /** 重置方向状态（换动作/重开训练时调用） */
  resetDirection(): void {
    this.tracks.clear();
  }

  /** 每帧更新检测边（auto 模式带迟滞，并按动作部位隔离上下肢干扰） */
  private updateSide(landmarks: Landmark[]): void {
    if (this.sideMode === 'auto') {
      this.side = this.selector.resolve(landmarks, this.sideFocus);
    }
  }

  /** 获取动作配置 */
  getConfig(): ExerciseConfig {
    return this.config;
  }

  /**
   * 最近一帧各规则的实测值。
   *
   * 供 CalibrationEngine 学习个人活动范围：
   * 前 3 次动作期间记录每个指标实际达到的最小/最大值，
   * 之后据此动态调整规则区间。
   */
  getLastMeasurements(): Array<{ ruleId: string; value: number; active: boolean }> {
    return this.lastMeasurements;
  }

  /**
   * 替换规则集（用于应用自校准结果）。
   *
   * 只替换 rules 数组，其余配置（计数、评分）保持不变。
   * 同时清空方向/停留状态，因为区间变了，旧的方向判定已失效。
   */
  setRules(rules: import('../types/exercise').JointRule[]): void {
    this.config = { ...this.config, rules };
    this.resetDirection();
  }
}

/** 校验骨骼段长度非退化，过滤未赋值的占位关键点（如单测里全为 {0.5, 0.5} 的对侧点） */
function isTripleNonDegenerate(
  landmarks: Landmark[],
  triple: JointPoints,
  aspect: number,
): boolean {
  const pa = landmarks[triple.a];
  const pb = landmarks[triple.b];
  if (!pa || !pb) {
    return false;
  }
  const len1 = Math.hypot((pb.x - pa.x) * aspect, pb.y - pa.y);
  if (len1 < 0.02) {
    return false;
  }
  if ('c' in triple) {
    const pc = landmarks[triple.c];
    if (!pc) {
      return false;
    }
    const len2 = Math.hypot((pc.x - pb.x) * aspect, pc.y - pb.y);
    if (len2 < 0.02) {
      return false;
    }
  }
  return true;
}

/**
 * 判断某侧关节角度是否明显处于方向性幅度规则的「对向静止位」
 * （例如弯举时手臂自然下垂 >140°、侧平举时手臂垂于身侧 <35°），
 * 用于单臂/交替训练时把方向性 ROM 规则切换到真正发力的一侧。
 */
function isAngleAtRestExtreme(rule: JointRule, angle: number): boolean {
  const [low, high] = rule.targetRange;
  if (rule.activeDirection === 'down') {
    return angle > high + 35;
  }
  if (rule.activeDirection === 'up') {
    // 区分「低位静止 → 上抬发力」（如侧平举 [80,105]，静止位 <45°）
    // 与「高位回放伸展」（如弯举下放 [120,178]，静止位本身在目标区间内 [120,178]，发力回收中反而 <115°）
    if (low >= 110) {
      return angle >= low + 15;
    }
    return angle < low - 35;
  }
  return false;
}

/** 双侧均违规时取偏离目标区间更严重的一侧（单侧违规直接返回该侧） */
function pickWorseViolation(
  a: RuleViolation | null,
  b: RuleViolation | null,
): RuleViolation | null {
  if (!a) return b;
  if (!b) return a;
  const dev = (v: RuleViolation): number => {
    const [low, high] = v.targetRange;
    if (v.actualAngle < low) return low - v.actualAngle;
    if (v.actualAngle > high) return v.actualAngle - high;
    return 0;
  };
  return dev(b) > dev(a) ? b : a;
}
