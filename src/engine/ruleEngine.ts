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
import { calcKneeValgusRatio2D, detectCameraView } from './pose3d';
import { SideSelector, tripleForSide, type ResolvedSide } from '../utils/sideResolver';
import { ConfidenceGate } from './confidenceGate';
import type { CounterSide, ExerciseConfig, ExercisePhase, JointPoints, JointRule, JointTriple } from '../types/exercise';
import { hasValidWorldLandmarks, type Landmark } from '../types/pose';
import type { RuleViolation } from '../types/training';

export class RuleEngine {
  private config: ExerciseConfig;
  private gate: ConfidenceGate;
  private sideMode: CounterSide;
  private selector = new SideSelector();
  private side: ResolvedSide = 'left';

  /**
   * 每条规则上一帧的实测值，用于判断动作方向。
   * key = rule.id
   */
  private lastValue = new Map<string, number>();
  /**
   * 每条规则当前的运动方向。
   *
   * 为什么不直接用「这一帧 - 上一帧」：
   * 关键点抖动会让符号反复横跳，导致方向判定乱跳、
   * 该报的时候不报、不该报的时候报。用累计位移加迟滞才稳。
   */
  private direction = new Map<string, 'up' | 'down' | 'flat'>();
  /** 方向判定的累计位移缓冲 */
  private accum = new Map<string, number>();
  /** 每条规则「数值上一次发生明显变化」的时刻，用于停留检测 */
  private lastMoveAt = new Map<string, number>();
  /** 当前帧时间戳，updateDirection 内部要用 */
  private frameNow = 0;
  /** 最近一帧各规则的实测值（供自校准学习个人范围） */
  private lastMeasurements: Array<{ ruleId: string; value: number }> = [];
  /**
   * 方向切换阈值：累计位移超过该值才认方向改变。
   * 1.5° 约等于关键点抖动幅度的 3 倍，实测能滤掉噪声。
   */
  private static readonly DIRECTION_HYSTERESIS = 1.5;

  /**
   * @param config 动作配置
   * @param gate 置信度门控实例
   */
  constructor(config: ExerciseConfig, gate: ConfidenceGate, side: CounterSide = 'auto') {
    this.config = config;
    this.gate = gate;
    this.sideMode = side;
    if (side === 'left' || side === 'right') {
      this.side = side;
    }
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
  ): RuleViolation[] {
    this.lastMeasurements = [];

    const violations: RuleViolation[] = [];
    this.frameNow = timestampMs;
    if (landmarks.length < 33) {
      return violations;
    }
    this.updateSide(landmarks);
    const aspect = getVideoAspectRatio();
    const view = detectCameraView(landmarks, aspect);
    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;
    // 判定双肩是否真正正对镜头（排除背 45° 等虽肩宽比大但一侧遮挡的斜拍）
    const isSquareToCamera =
      !validWorld || Math.abs(validWorld[11].z - validWorld[12].z) < 0.1;

    for (const rule of this.config.rules) {
      /*
       * 顺序很重要：必须先测量并更新方向，再判断规则是否生效。
       */
      const metric = rule.metric ?? 'angle';
      if (metric === 'bilateralDiff') {
        const leftTriple = rule.triple;
        const rightTriple = rule.rightTriple;
        // 双侧对称性仅在真正正面/正背机位可信，且优先使用 3D 夹角消除正面透视缩短（如深蹲前视图）
        if (
          view !== 'front' ||
          !isSquareToCamera ||
          !rightTriple ||
          !('c' in leftTriple) ||
          !this.gate.isTripleValid(landmarks, leftTriple) ||
          !this.gate.isTripleValid(landmarks, rightTriple)
        ) {
          continue;
        }
        const diff = this.measureBilateralDiff(landmarks, leftTriple, rightTriple, validWorld);
        this.lastMeasurements.push({ ruleId: rule.id, value: diff });
        this.updateDirection(rule.id, diff);
        if (!this.isRuleActive(rule, phase)) {
          continue;
        }
        const violation = this.evaluateRule(rule, timestampMs, leftTriple, diff);
        if (violation) {
          violations.push(violation);
        }
        continue;
      }

      // 卧推「大臂夹角」仅在正面机位可测外展角；侧 45° 仰卧时 2D 肩-髋-肘恒为 90-140°
      if (this.config.id === 'benchpress' && rule.id === 'shoulder-angle' && view !== 'front') {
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
        const ratio = calcKneeValgusRatio2D(landmarks, aspect);
        this.lastMeasurements.push({ ruleId: rule.id, value: ratio });
        this.updateDirection(rule.id, ratio);
        if (!this.isRuleActive(rule, phase)) {
          continue;
        }
        const violation = this.evaluateRule(rule, timestampMs, knees, ratio);
        if (violation) {
          violations.push(violation);
        }
        continue;
      }

      const primarySide = this.side;
      const primaryTriple = tripleForSide(rule.triple, primarySide);
      const otherSide: ResolvedSide = primarySide === 'left' ? 'right' : 'left';
      const otherTriple = tripleForSide(rule.triple, otherSide);
      const isDistinctOpposite =
        otherTriple.a !== primaryTriple.a || otherTriple.b !== primaryTriple.b;

      const primaryValid = this.gate.isTripleValid(landmarks, primaryTriple);
      const oppositeValid =
        this.sideMode === 'auto' &&
        isDistinctOpposite &&
        view !== 'side' &&
        this.gate.isTripleValid(landmarks, otherTriple) &&
        isTripleNonDegenerate(landmarks, otherTriple, aspect);

      const primaryAngle = primaryValid ? this.measure(landmarks, rule, primaryTriple) : null;
      const otherAngle = oppositeValid ? this.measure(landmarks, rule, otherTriple) : null;

      if (primaryAngle !== null) {
        this.lastMeasurements.push({ ruleId: rule.id, value: primaryAngle });
        this.updateDirection(rule.id, primaryAngle);
      }
      const otherKey = `${rule.id}__${otherSide}`;
      if (otherAngle !== null) {
        if (primaryAngle === null) {
          this.lastMeasurements.push({ ruleId: rule.id, value: otherAngle });
        }
        this.updateDirection(otherKey, otherAngle);
      }

      // 方向性幅度规则（如弯举幅度/下放幅度/侧平举高度）只评估当前正在发力的那一侧，
      // 避免单侧弯举或交替弯举时，垂在身侧静止的另一只手轻微抖动 1.5° 就误报「没弯到位/留微屈」。
      // 姿态稳定规则（如 elbow-drift 大臂固定、elbow-fixed 肘微屈、torso-lean 等）双侧同步评估，
      // 无论左手还是右手大臂歪斜都能精准检出。
      const hasDirectionGate = Boolean(rule.activeDirection && rule.activeDirection !== 'both');
      let evalPrimary = primaryAngle !== null;
      let evalOpposite = otherAngle !== null && !hasDirectionGate;

      if (hasDirectionGate && primaryAngle !== null && otherAngle !== null) {
        const primaryAtRest = isAngleAtRestExtreme(rule, primaryAngle);
        const otherAtRest = isAngleAtRestExtreme(rule, otherAngle);
        if (primaryAtRest && !otherAtRest) {
          evalPrimary = false;
          evalOpposite = true;
        }
      } else if (hasDirectionGate && primaryAngle === null && otherAngle !== null) {
        evalOpposite = true;
      }

      let primaryViolation: RuleViolation | null = null;
      if (evalPrimary && primaryAngle !== null && this.isRuleActive(rule, phase, rule.id)) {
        primaryViolation = this.evaluateRule(rule, timestampMs, primaryTriple, primaryAngle, rule.id);
      }

      let oppositeViolation: RuleViolation | null = null;
      if (evalOpposite && otherAngle !== null && this.isRuleActive(rule, phase, otherKey)) {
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
   * 离线评估：用于 hold 模式采样（不关心阶段）。
   */
  evaluateAll(
    landmarks: Landmark[],
    timestampMs: number,
    _worldLandmarks?: Landmark[],
  ): RuleViolation[] {
    const violations: RuleViolation[] = [];
    if (landmarks.length < 33) {
      return violations;
    }
    this.updateSide(landmarks);
    const aspect = getVideoAspectRatio();
    const view = detectCameraView(landmarks, aspect);
    const validWorld = hasValidWorldLandmarks(_worldLandmarks) ? _worldLandmarks : undefined;

    for (const rule of this.config.rules) {
      const metric = rule.metric ?? 'angle';
      if (metric === 'bilateralDiff') {
        const leftTriple = rule.triple;
        const rightTriple = rule.rightTriple;
        if (
          view !== 'front' ||
          !rightTriple ||
          !('c' in leftTriple) ||
          !this.gate.isTripleValid(landmarks, leftTriple) ||
          !this.gate.isTripleValid(landmarks, rightTriple)
        ) {
          continue;
        }
        const diff = this.measureBilateralDiff(landmarks, leftTriple, rightTriple, validWorld);
        this.lastMeasurements.push({ ruleId: rule.id, value: diff });
        this.updateDirection(rule.id, diff);
        const violation = this.evaluateRule(rule, timestampMs, leftTriple, diff, rule.id);
        if (violation) {
          violations.push(violation);
        }
        continue;
      }

      const primarySide = this.side;
      const primaryTriple = tripleForSide(rule.triple, primarySide);
      const otherSide: ResolvedSide = primarySide === 'left' ? 'right' : 'left';
      const otherTriple = tripleForSide(rule.triple, otherSide);
      const isDistinctOpposite =
        otherTriple.a !== primaryTriple.a || otherTriple.b !== primaryTriple.b;

      const primaryValid = this.gate.isTripleValid(landmarks, primaryTriple);
      const oppositeValid =
        this.sideMode === 'auto' &&
        isDistinctOpposite &&
        view !== 'side' &&
        this.gate.isTripleValid(landmarks, otherTriple) &&
        isTripleNonDegenerate(landmarks, otherTriple, aspect);

      let primaryViolation: RuleViolation | null = null;
      if (primaryValid) {
        const angle = this.measure(landmarks, rule, primaryTriple);
        this.lastMeasurements.push({ ruleId: rule.id, value: angle });
        this.updateDirection(rule.id, angle);
        primaryViolation = this.evaluateRule(rule, timestampMs, primaryTriple, angle, rule.id);
      }

      let oppositeViolation: RuleViolation | null = null;
      if (oppositeValid) {
        const otherKey = `${rule.id}__${otherSide}`;
        const otherAngle = this.measure(landmarks, rule, otherTriple);
        if (!primaryValid) {
          this.lastMeasurements.push({ ruleId: rule.id, value: otherAngle });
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
   * 判断规则在当前阶段 + 当前方向是否生效。
   *
   * 方向门控解决的问题：
   * 侧平举抬到肩高后下落，途中角度必然经过低位。
   * 若不看方向，用户规范下落时会被喊「没抬到与肩平行」。
   * 真人视频实测下落占整个动作 39% 的时间，误报窗口极大。
   */
  private isRuleActive(rule: JointRule, phase: ExercisePhase, trackKey = rule.id): boolean {
    if (rule.activePhases && rule.activePhases.length > 0) {
      if (!rule.activePhases.includes(phase)) {
        return false;
      }
    }
    // 方向门控：只在上举或只在下落时判定
    const want = rule.activeDirection;
    if (want && want !== 'both') {
      const cur = this.direction.get(trackKey) ?? 'flat';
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
  ): RuleViolation | null {
    const [low, high] = rule.targetRange;
    // 两点度量没有 c，用 b 占位，画布高亮只用到前两项
    const idx: [number, number, number] = [
      triple.a,
      triple.b,
      'c' in triple ? triple.c : triple.b,
    ];

    /*
     * 停留检测：requireStallMs 设定后，只有数值停住够久才报。
     * 避免用户正在弯举（165°→90° 还在动）时被催「没弯到位」。
     */
    if (rule.requireStallMs !== undefined && rule.requireStallMs > 0) {
      const moved = this.lastMoveAt.get(trackKey);
      if (moved === undefined || timestampMs - moved < rule.requireStallMs) {
        return null;
      }
    }

    if (angle < low) {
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
    return null;
  }

  /**
   * 计算双侧关节角度差（|左角 - 右角|）。
   */
  private measureBilateralDiff(
    landmarks: Landmark[],
    leftTriple: JointTriple,
    rightTriple: JointTriple,
    worldLandmarks?: Landmark[],
  ): number {
    if (worldLandmarks) {
      const la = calcJointAngle3D(worldLandmarks, leftTriple);
      const ra = calcJointAngle3D(worldLandmarks, rightTriple);
      return Math.abs(la - ra);
    }
    const la = calcJointAngle(landmarks, leftTriple);
    const ra = calcJointAngle(landmarks, rightTriple);
    return Math.abs(la - ra);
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
   * 更新某条规则的运动方向（带迟滞的累计位移法）。
   *
   * 原理：
   * - 记录上一帧值，算出本帧增量；
   * - 增量累加到缓冲里，缓冲超过 ±阈值才确认方向；
   * - 方向确认后清空缓冲，重新累计。
   *
   * 这样单帧抖动（±0.5°）不会翻转方向，
   * 只有持续朝一个方向走 1.5° 以上才认。
   */
  private updateDirection(ruleId: string, value: number): void {
    const prev = this.lastValue.get(ruleId);
    this.lastValue.set(ruleId, value);

    if (prev === undefined || !Number.isFinite(prev) || !Number.isFinite(value)) {
      return;
    }

    const delta = value - prev;
    // 数值有明显变化就刷新「最后移动时刻」，供 requireStallMs 使用
    if (Math.abs(delta) >= 1.0) {
      this.lastMoveAt.set(ruleId, this.frameNow);
    }
    const acc = (this.accum.get(ruleId) ?? 0) + delta;

    if (acc >= RuleEngine.DIRECTION_HYSTERESIS) {
      this.direction.set(ruleId, 'up');
      this.accum.set(ruleId, 0);
    } else if (acc <= -RuleEngine.DIRECTION_HYSTERESIS) {
      this.direction.set(ruleId, 'down');
      this.accum.set(ruleId, 0);
    } else {
      this.accum.set(ruleId, acc);
    }
  }

  /** 当前某条规则的运动方向（调试与测试用） */
  getDirection(ruleId: string): 'up' | 'down' | 'flat' {
    return this.direction.get(ruleId) ?? 'flat';
  }

  /** 重置方向状态（换动作/重开训练时调用） */
  resetDirection(): void {
    this.lastValue.clear();
    this.direction.clear();
    this.accum.clear();
    this.lastMoveAt.clear();
  }

  /** 每帧更新检测边（auto 模式带迟滞） */
  private updateSide(landmarks: Landmark[]): void {
    if (this.sideMode === 'auto') {
      this.side = this.selector.resolve(landmarks);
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
  getLastMeasurements(): Array<{ ruleId: string; value: number }> {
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
