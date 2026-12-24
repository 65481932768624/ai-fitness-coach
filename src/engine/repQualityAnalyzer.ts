/**
 * repQualityAnalyzer —— 5 大核心动作「折返半程 + 单次周期综合质量」评估器。
 *
 * 解决两个致命漏检：
 * 1. **半程折返不漏检**：RuleEngine 带 400ms 停留检测，用户做半程动作不停顿时 100% 漏报，
 *    且达不到 RepCounter 的 bottom 区间连次数都不算。本模块追踪主关节波峰/波谷折返，
 *    一旦离开起始位 ≥ 22° 后又退回起始位但未达目标深度/高度，立即检出半程错误！
 * 2. **单次全程综合归因**：统计一次完整动作内的最大大臂前甩、最大躯干借力、最快离心失控、
 *    最低膝内扣比例，避免只在结束那一帧检查而漏掉过程违规。
 */

import { PAIRS, TRIPLES } from '../constants/landmarks';
import type { JointRule } from '../types/exercise';
import { hasValidWorldLandmarks, type Landmark } from '../types/pose';
import { SideSelector, tripleForSide } from '../utils/sideResolver';
import {
  calcJointAngle,
  calcJointAngle3D,
  calcVerticalAngle,
  getVideoAspectRatio,
} from './angleCalculator';
import {
  calcFrontCurlProxyAngle,
  isUprightTorsoValid,
  measureSegmentRatio2D,
  medianOf,
} from './angleGuards';
import { ConfidenceGate } from './confidenceGate';
import { PRIORITY_FIVE_IDS } from './featureExtractor';
import { calcKneeValgusRatio2D, detectCameraView } from './pose3d';

export interface RepQualityIssue {
  ruleId: string;
  label: string;
  severity: 'error' | 'warn';
  message: string;
  actualValue: number;
  targetRange: [number, number];
}

export interface RepCycleAssessment {
  /** 是否是一个未达标半程尝试（未到 bottom 就折返） */
  isHalfRep: boolean;
  /** 周期内达到的主关节极值（度） */
  extremeAngle: number;
  /** 检出的质量问题（按严重度排序，最多 2 条） */
  issues: RepQualityIssue[];
}

interface CycleState {
  active: boolean;
  startMs: number;
  extremeMs: number;
  startAngle: number;
  extremeAngle: number;
  // 过程极值追踪
  maxTorsoLean: number;
  maxUpperArm: number;
  maxShoulderAngle: number;
  minKneeValgus: number;
  hasFrontView: boolean;
  hasNonSideView: boolean;
  // 3 帧中位数缓冲避免单帧毛刺触发折返或 158°–179° 伪极值
  angleBuf: number[];
  torsoLeanBuf: number[];
  upperArmBuf: number[];
  shoulderAngleBuf: number[];
  kneeValgusBuf: number[];
}

function emptyState(): CycleState {
  return {
    active: false,
    startMs: 0,
    extremeMs: 0,
    startAngle: 0,
    extremeAngle: 0,
    maxTorsoLean: 0,
    maxUpperArm: 0,
    maxShoulderAngle: 0,
    minKneeValgus: 100,
    hasFrontView: false,
    hasNonSideView: false,
    angleBuf: [],
    torsoLeanBuf: [],
    upperArmBuf: [],
    shoulderAngleBuf: [],
    kneeValgusBuf: [],
  };
}

function pushMedian3(buf: number[], v: number): number {
  buf.push(v);
  if (buf.length > 3) buf.shift();
  return medianOf(buf);
}

export class RepQualityAnalyzer {
  private readonly gate = new ConfidenceGate();
  private readonly selector = new SideSelector();
  private state: CycleState = emptyState();
  private lastEmitMs = -Infinity;

  supports(exerciseId: string): boolean {
    return PRIORITY_FIVE_IDS.has(exerciseId);
  }

  reset(): void {
    this.state = emptyState();
    this.lastEmitMs = -Infinity;
  }

  /**
   * 每帧输入平滑后 2D 关键点；当一次动作周期（含半程折返）结束时返回评估结果，否则返回 null。
   * @param adaptedRules 可选：传入体型/5秒个人标定后的规则集，使半程门槛与个人 ROM 保持一致
   */
  push(
    exerciseId: string,
    landmarks: Landmark[],
    nowMs: number,
    adaptedRules?: JointRule[],
    worldLandmarks?: Landmark[],
  ): RepCycleAssessment | null {
    if (!this.supports(exerciseId) || landmarks.length < 33) {
      return null;
    }

    const focus = exerciseId === 'barbell-squat' ? 'lower' : 'upper';
    const side = this.selector.resolve(landmarks, focus);
    const aspect = getVideoAspectRatio();
    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;
    const view = detectCameraView(landmarks, aspect, validWorld);

    const baseTriple =
      exerciseId === 'barbell-squat'
        ? TRIPLES.LEFT_KNEE
        : exerciseId === 'db-lateral-raise'
          ? TRIPLES.LEFT_ARM_TORSO
          : TRIPLES.LEFT_ELBOW;
    const primaryTriple = tripleForSide(baseTriple, side);
    const otherSide = side === 'left' ? 'right' : 'left';
    const otherTriple = tripleForSide(baseTriple, otherSide);
    const primaryValid = this.gate.isTripleValid(landmarks, primaryTriple);
    const otherValid =
      view !== 'side' &&
      this.gate.isTripleValid(landmarks, otherTriple) &&
      isAnalyzerTripleNonDegenerate(landmarks, otherTriple, aspect);

    if (!primaryValid && !otherValid) {
      return null;
    }

    const measureMain = (t: { a: number; b: number; c: number }): number => {
      if (exerciseId === 'db-curl' && view === 'front') {
        const proxy = calcFrontCurlProxyAngle(landmarks, t, aspect, view);
        if (proxy !== null) return proxy;
      }
      if (exerciseId === 'barbell-squat' && view === 'front' && validWorld) {
        const ang3 = calcJointAngle3D(validWorld, t);
        if (Number.isFinite(ang3) && ang3 > 0) return ang3;
      }
      return calcJointAngle(landmarks, t);
    };

    const isIncreasing = exerciseId === 'db-lateral-raise';
    let rawAngle: number;
    if (primaryValid && otherValid) {
      const r1 = measureSegmentRatio2D(landmarks, primaryTriple, aspect).secondOverFirst;
      const r2 = measureSegmentRatio2D(landmarks, otherTriple, aspect).secondOverFirst;
      if (r1 >= 0.55 && r2 < 0.28) {
        rawAngle = measureMain(primaryTriple);
      } else if (r2 >= 0.55 && r1 < 0.28) {
        rawAngle = measureMain(otherTriple);
      } else {
        const a1 = measureMain(primaryTriple);
        const a2 = measureMain(otherTriple);
        // 取更活跃（发力幅度更大）的一侧驱动周期，保证仅练右手或交替弯举也能完整追踪
        rawAngle = isIncreasing ? Math.max(a1, a2) : Math.min(a1, a2);
      }
    } else {
      rawAngle = measureMain(primaryValid ? primaryTriple : otherTriple);
    }
    const angle = pushMedian3(this.state.angleBuf, rawAngle);
    const startEnterThreshold =
      exerciseId === 'barbell-squat'
        ? 146
        : exerciseId === 'db-lateral-raise'
          ? 42
          : exerciseId === 'benchpress'
            ? 130
            : exerciseId === 'db-curl'
              ? 133
              : 136; // pulldown
    const startExitThreshold =
      exerciseId === 'barbell-squat'
        ? 150
        : exerciseId === 'db-lateral-raise'
          ? 36
          : exerciseId === 'benchpress'
            ? 136
            : exerciseId === 'db-curl'
              ? 135
              : 140;

    if (!this.state.active) {
      const entered = isIncreasing
        ? angle >= startEnterThreshold
        : angle <= startEnterThreshold;
      if (entered) {
        this.state.active = true;
        this.state.startMs = nowMs;
        this.state.extremeMs = nowMs;
        this.state.startAngle = angle;
        this.state.extremeAngle = angle;
        this.state.maxTorsoLean = 0;
        this.state.maxUpperArm = 0;
        this.state.maxShoulderAngle = 0;
        this.state.minKneeValgus = 100;
        this.state.hasFrontView = view === 'front';
        this.state.hasNonSideView = view !== 'side';
        this.state.torsoLeanBuf = [];
        this.state.upperArmBuf = [];
        this.state.shoulderAngleBuf = [];
        this.state.kneeValgusBuf = [];
      }
      return null;
    }

    // 动作进行中：更新极值与附属姿态指标（全部经 3 帧中位数过滤，拦截单帧 158°–179° 伪极值）
    const isMoreExtreme = isIncreasing
      ? angle > this.state.extremeAngle
      : angle < this.state.extremeAngle;
    if (isMoreExtreme) {
      this.state.extremeAngle = angle;
      this.state.extremeMs = nowMs;
    }
    if (view === 'front') this.state.hasFrontView = true;
    if (view !== 'side') this.state.hasNonSideView = true;

    const torsoPair = tripleForSide(PAIRS.LEFT_TORSO_AXIS, side);
    if (
      this.gate.isTripleValid(landmarks, torsoPair) &&
      isUprightTorsoValid(landmarks, torsoPair, aspect)
    ) {
      const lean = calcVerticalAngle(landmarks[torsoPair.a], landmarks[torsoPair.b]);
      if (lean <= 90) {
        const medLean = Math.round(pushMedian3(this.state.torsoLeanBuf, lean));
        if (medLean > this.state.maxTorsoLean) this.state.maxTorsoLean = medLean;
      }
    }

    if (exerciseId === 'db-curl') {
      const armPair = tripleForSide(PAIRS.LEFT_UPPER_ARM, side);
      let frameArm = 0;
      let hasArm = false;
      if (this.gate.isTripleValid(landmarks, armPair)) {
        const armAng = calcVerticalAngle(landmarks[armPair.a], landmarks[armPair.b]);
        if (armAng <= 110) {
          frameArm = armAng;
          hasArm = true;
        }
      }
      if (view === 'front') {
        const otherArmPair = tripleForSide(PAIRS.LEFT_UPPER_ARM, otherSide);
        if (
          this.gate.isTripleValid(landmarks, otherArmPair) &&
          isAnalyzerPairNonDegenerate(landmarks, otherArmPair, aspect)
        ) {
          const otherArmAng = calcVerticalAngle(
            landmarks[otherArmPair.a],
            landmarks[otherArmPair.b],
          );
          if (otherArmAng <= 110 && (!hasArm || otherArmAng > frameArm)) {
            frameArm = otherArmAng;
            hasArm = true;
          }
        }
      }
      if (hasArm) {
        const medArm = Math.round(pushMedian3(this.state.upperArmBuf, frameArm));
        if (medArm > this.state.maxUpperArm) this.state.maxUpperArm = medArm;
      }
    }

    if (exerciseId === 'benchpress' && angle <= 105 && (view === 'front' || Boolean(validWorld))) {
      const shTriple = tripleForSide(TRIPLES.LEFT_ARM_TORSO, side);
      if (this.gate.isTripleValid(landmarks, shTriple)) {
        const shAng = validWorld
          ? calcJointAngle3D(validWorld, shTriple)
          : calcJointAngle(landmarks, shTriple);
        const medSh = Math.round(pushMedian3(this.state.shoulderAngleBuf, shAng));
        if (medSh > this.state.maxShoulderAngle) this.state.maxShoulderAngle = medSh;
      }
    }

    if (exerciseId === 'barbell-squat' && view === 'front') {
      const knees = { a: 25, b: 26 };
      const ankles = { a: 27, b: 28 };
      if (
        this.gate.isTripleValid(landmarks, knees) &&
        this.gate.isTripleValid(landmarks, ankles)
      ) {
        const kv = calcKneeValgusRatio2D(landmarks, aspect);
        const medKv = pushMedian3(this.state.kneeValgusBuf, kv);
        if (medKv < this.state.minKneeValgus) this.state.minKneeValgus = medKv;
      }
    }

    // 检查是否回到起始位（周期结束）
    const returned = isIncreasing
      ? angle <= startExitThreshold
      : angle >= startExitThreshold;
    if (!returned) {
      return null;
    }

    const durationMs = nowMs - this.state.startMs;
    const excursion = Math.abs(this.state.extremeAngle - startExitThreshold);
    const snap = { ...this.state };
    this.state.active = false;

    // 过滤极短噪声抖动（< 350ms 或幅度 < 14°；1200ms 周期冷却避免连续抖动刷屏）
    if (durationMs < 350 || excursion < 14 || nowMs - this.lastEmitMs < 1200) {
      return null;
    }
    this.lastEmitMs = nowMs;

    const ext = Math.round(snap.extremeAngle);
    const goPhaseMs = Math.max(0, snap.extremeMs - snap.startMs);
    const returnPhaseMs = Math.max(0, nowMs - snap.extremeMs);
    const issues: RepQualityIssue[] = [];
    let isHalfRep = false;

    const findRange = (ruleId: string): [number, number] | undefined =>
      adaptedRules?.find((r) => r.id === ruleId)?.targetRange;

    if (exerciseId === 'barbell-squat') {
      const adapted = findRange('knee-depth');
      const squatMax = adapted ? adapted[1] : 115;
      if (ext > squatMax) {
        isHalfRep = true;
        issues.push({
          ruleId: 'knee-depth',
          label: '下蹲深度',
          severity: 'error',
          message: `刚才只蹲到 ${ext}°，深度不够，再往下坐让大腿接近平行`,
          actualValue: ext,
          targetRange: adapted ?? [45, 115],
        });
      }
      const leanAdapted = findRange('torso-lean');
      const squatLeanMax = leanAdapted ? Math.max(44, leanAdapted[1] + 4) : 44;
      if (snap.maxTorsoLean > squatLeanMax) {
        issues.push({
          ruleId: 'torso-lean',
          label: '躯干前倾',
          severity: 'warn',
          message: `下蹲躯干前倾太大（${snap.maxTorsoLean}°），胸口抬起来`,
          actualValue: snap.maxTorsoLean,
          targetRange: leanAdapted ?? [10, 40],
        });
      }
      if (snap.hasFrontView && snap.minKneeValgus < 82) {
        issues.push({
          ruleId: 'knee-align',
          label: '膝盖轨迹',
          severity: 'error',
          message: '刚才底部膝盖内扣了，沿脚尖方向往外推开',
          actualValue: Math.round(snap.minKneeValgus),
          targetRange: [82, 165],
        });
      }
    } else if (exerciseId === 'db-lateral-raise') {
      const adapted = findRange('arm-height');
      const raiseMin = adapted ? Math.max(58, adapted[0] - 8) : 72;
      const raiseMax = adapted ? adapted[1] + 7 : 112;
      if (ext < raiseMin) {
        isHalfRep = true;
        issues.push({
          ruleId: 'arm-height',
          label: '抬起高度',
          severity: 'error',
          message: `刚才只抬到 ${ext}°，没抬到肩高，再抬平一点`,
          actualValue: ext,
          targetRange: adapted ?? [80, 105],
        });
      } else if (ext > raiseMax) {
        issues.push({
          ruleId: 'arm-height',
          label: '抬起高度',
          severity: 'warn',
          message: `刚才抬太高了（${ext}°），到肩高就停，避免斜方肌抢力`,
          actualValue: ext,
          targetRange: adapted ?? [80, 105],
        });
      }
      if (goPhaseMs > 200 && returnPhaseMs > 0 && returnPhaseMs < goPhaseMs * 0.52 && returnPhaseMs < 420) {
        issues.push({
          ruleId: 'tempo-lowering',
          label: '下放控制',
          severity: 'warn',
          message: '下放太快了，离心慢放两秒控制住',
          actualValue: Math.round(returnPhaseMs),
          targetRange: [500, 3000],
        });
      }
    } else if (exerciseId === 'db-curl') {
      const adapted = findRange('curl-top');
      // 直接尊重 RuleEngine / 个人体型标定后的上界，不再倒扣 10° 或硬钳位在 100°
      const curlMax = adapted ? adapted[1] : 90;
      if (ext > curlMax) {
        isHalfRep = true;
        issues.push({
          ruleId: 'curl-top',
          label: '弯举幅度',
          severity: 'error',
          message: `刚才只弯到 ${ext}°，弯举幅度不够，收到肩前再下放`,
          actualValue: ext,
          targetRange: adapted ?? [28, 90],
        });
      }
      if (snap.maxUpperArm > 38) {
        issues.push({
          ruleId: 'elbow-drift',
          label: '大臂固定',
          severity: 'error',
          message: `大臂往前甩了（${snap.maxUpperArm}°），夹紧身侧再弯举`,
          actualValue: snap.maxUpperArm,
          targetRange: [0, 36],
        });
      }
      if (snap.maxTorsoLean > 20) {
        issues.push({
          ruleId: 'torso-lean',
          label: '躯干后仰',
          severity: 'error',
          message: `身体后仰借力了（${snap.maxTorsoLean}°），收紧核心站直`,
          actualValue: snap.maxTorsoLean,
          targetRange: [0, 18],
        });
      }
      if (
        ext >= 20 &&
        goPhaseMs > 200 &&
        returnPhaseMs > 0 &&
        returnPhaseMs < goPhaseMs * 0.52 &&
        returnPhaseMs < 420
      ) {
        issues.push({
          ruleId: 'tempo-lowering',
          label: '下放控制',
          severity: 'warn',
          message: '下放太快了，用二头肌控制慢放两秒',
          actualValue: Math.round(returnPhaseMs),
          targetRange: [500, 3000],
        });
      }
    } else if (exerciseId === 'benchpress') {
      const adapted = findRange('bar-depth');
      const benchMax = adapted ? adapted[1] : 105;
      if (ext > benchMax) {
        isHalfRep = true;
        issues.push({
          ruleId: 'bar-depth',
          label: '下放深度',
          severity: 'error',
          message: `刚才只下放到 ${ext}°，没下到位，稳稳下到下胸再推`,
          actualValue: ext,
          targetRange: adapted ?? [45, 105],
        });
      }
      if (snap.maxShoulderAngle > 98) {
        issues.push({
          ruleId: 'shoulder-angle',
          label: '大臂夹角',
          severity: 'error',
          message: `大臂外展太大了（${snap.maxShoulderAngle}°），手肘微收保护肩关节`,
          actualValue: snap.maxShoulderAngle,
          targetRange: [38, 98],
        });
      }
    } else if (exerciseId === 'wide-pulldown') {
      const adapted = findRange('elbow-contraction');
      const pullMax = adapted ? adapted[1] + 3 : 98;
      if (ext > pullMax) {
        isHalfRep = true;
        issues.push({
          ruleId: 'elbow-contraction',
          label: '下拉幅度',
          severity: 'error',
          message: `刚才只拉到 ${ext}°，没拉到上胸，手肘再往下收`,
          actualValue: ext,
          targetRange: adapted ?? [65, 95],
        });
      }
      if (snap.maxTorsoLean > 22) {
        issues.push({
          ruleId: 'torso-lean',
          label: '躯干后仰',
          severity: 'warn',
          message: `下拉后仰太多了（${snap.maxTorsoLean}°），别靠体重往下拽`,
          actualValue: snap.maxTorsoLean,
          targetRange: [0, 20],
        });
      }
    }

    issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
    return {
      isHalfRep,
      extremeAngle: ext,
      issues: issues.slice(0, 2),
    };
  }
}

function isAnalyzerPairNonDegenerate(
  landmarks: Landmark[],
  pair: { a: number; b: number },
  aspect: number,
): boolean {
  const pa = landmarks[pair.a];
  const pb = landmarks[pair.b];
  if (!pa || !pb) return false;
  return Math.hypot((pb.x - pa.x) * aspect, pb.y - pa.y) >= 0.02;
}

function isAnalyzerTripleNonDegenerate(
  landmarks: Landmark[],
  triple: { a: number; b: number; c: number },
  aspect: number,
): boolean {
  const pa = landmarks[triple.a];
  const pb = landmarks[triple.b];
  const pc = landmarks[triple.c];
  if (!pa || !pb || !pc) return false;
  return (
    Math.hypot((pb.x - pa.x) * aspect, pb.y - pa.y) >= 0.02 &&
    Math.hypot((pc.x - pb.x) * aspect, pc.y - pb.y) >= 0.02
  );
}
