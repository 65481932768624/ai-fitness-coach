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
  calcVerticalAngle3D,
  calcVerticalDistance,
  getVideoAspectRatio,
} from './angleCalculator';
import { calcKneeValgusRatio, calcKneeValgusRatio2D } from './pose3d';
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
   * @param landmarks 平滑后关键点（2D 归一化，用于可见度门控与兜底）
   * @param phase 当前状态机阶段
   * @param timestampMs 时间戳（ms）
   * @param worldLandmarks 可选 3D 米制关键点（存在且有效时优先用于角度/比例计算）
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
    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;

    for (const rule of this.config.rules) {
      /*
       * 顺序很重要：必须先测量并更新方向，再判断规则是否生效。
       *
       * 如果先判 isRuleActive 再测量，带 activeDirection 的规则会死锁：
       * 方向初始为 flat → 规则不生效 → 不测量 → 方向永远是 flat。
       * 所以这里把「测量 + 更新方向」提到生效判断之前。
       */
      const metric = rule.metric ?? 'angle';
      if (metric === 'bilateralDiff') {
        const leftTriple = rule.triple;
        const rightTriple = rule.rightTriple;
        // 双侧对称性在 2D 侧拍下受透视近大远小影响极大，仅在具备有效 3D worldLandmarks 时判定
        if (
          !validWorld ||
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

      if (metric === 'kneeValgusRatio') {
        const knees: JointPoints = { a: 25, b: 26 };
        const ankles: JointPoints = { a: 27, b: 28 };
        if (
          !this.gate.isTripleValid(landmarks, knees) ||
          !this.gate.isTripleValid(landmarks, ankles)
        ) {
          continue;
        }
        const ratio = validWorld
          ? calcKneeValgusRatio(validWorld)
          : calcKneeValgusRatio2D(landmarks, getVideoAspectRatio());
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

      const triple = tripleForSide(rule.triple, this.side);
      if (!this.gate.isTripleValid(landmarks, triple)) {
        continue;
      }
      const angle = this.measure(landmarks, rule, triple, validWorld);
      this.lastMeasurements.push({ ruleId: rule.id, value: angle });
      this.updateDirection(rule.id, angle);

      if (!this.isRuleActive(rule, phase)) {
        continue;
      }
      const violation = this.evaluateRule(rule, timestampMs, triple, angle);
      if (violation) {
        violations.push(violation);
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
    const violations: RuleViolation[] = [];
    if (landmarks.length < 33) {
      return violations;
    }
    this.updateSide(landmarks);
    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;

    for (const rule of this.config.rules) {
      const metric = rule.metric ?? 'angle';
      if (metric === 'bilateralDiff') {
        const leftTriple = rule.triple;
        const rightTriple = rule.rightTriple;
        // 双侧对称性在 2D 侧拍下受透视近大远小影响极大，仅在具备有效 3D worldLandmarks 时判定
        if (
          !validWorld ||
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
        const violation = this.evaluateRule(rule, timestampMs, leftTriple, diff);
        if (violation) {
          violations.push(violation);
        }
        continue;
      }

      const triple = tripleForSide(rule.triple, this.side);
      if (!this.gate.isTripleValid(landmarks, triple)) {
        continue;
      }
      const angle = this.measure(landmarks, rule, triple, validWorld);
      this.lastMeasurements.push({ ruleId: rule.id, value: angle });
      this.updateDirection(rule.id, angle);
      const violation = this.evaluateRule(rule, timestampMs, triple, angle);
      if (violation) {
        violations.push(violation);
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
  private isRuleActive(rule: JointRule, phase: ExercisePhase): boolean {
    if (rule.activePhases && rule.activePhases.length > 0) {
      if (!rule.activePhases.includes(phase)) {
        return false;
      }
    }
    // 方向门控：只在上举或只在下落时判定
    const want = rule.activeDirection;
    if (want && want !== 'both') {
      const cur = this.direction.get(rule.id) ?? 'flat';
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
      const moved = this.lastMoveAt.get(rule.id);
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
   * 按规则声明的度量方式取值。
   * 存在有效 3D worldLandmarks 时，angle / vAngle 优先用 3D 计算以消除机位透视误差。
   */
  private measure(
    landmarks: Landmark[],
    rule: JointRule,
    triple?: JointPoints,
    worldLandmarks?: Landmark[],
  ): number {
    const t = triple ?? rule.triple;
    const metric = rule.metric ?? 'angle';
    const src = worldLandmarks ?? landmarks;
    const pa = src[t.a];
    const pb = src[t.b];
    if (!pa || !pb) {
      return 0;
    }
    if (metric === 'vAngle') {
      return worldLandmarks ? calcVerticalAngle3D(pa, pb) : calcVerticalAngle(pa, pb);
    }
    if (metric === 'hDist') {
      const p2a = landmarks[t.a];
      const p2b = landmarks[t.b];
      if (!p2a || !p2b) return 0;
      // 百分比，便于阈值阅读（0.08 → 8）
      return Math.round(calcHorizontalDistance(p2a, p2b) * 1000) / 10;
    }
    if (metric === 'vDist') {
      const p2a = landmarks[t.a];
      const p2b = landmarks[t.b];
      if (!p2a || !p2b) return 0;
      // 垂直距离百分比，用于耸肩（耳-肩间距）
      return Math.round(calcVerticalDistance(p2a, p2b) * 1000) / 10;
    }
    return worldLandmarks ? calcJointAngle3D(worldLandmarks, t) : calcJointAngle(landmarks, t);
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
