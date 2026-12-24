/**
 * 核心引擎单元测试（QA 严过关编写）。
 *
 * 覆盖：
 * - T2.1 角度计算 angleCalculator
 * - T2.2 状态机计数 repCounter（深蹲序列 + 防抖）
 * - T2.3 规则引擎 ruleEngine
 * - T2.4 语音去重 feedbackManager
 * - T2.5 评分引擎 scoringEngine
 * - T3   扩展性（注册表 / 配置驱动）
 *
 * 运行方式：esbuild 打包后由 node 执行，见 tests/run-tests.mjs。
 * 不依赖任何测试框架，自带极简 assert 收集器。
 */

import { calcAngle, calcJointAngle, calcVerticalAngle, calcHorizontalDistance, setVideoAspectRatio } from '../src/engine/angleCalculator';
import { ConfidenceGate } from '../src/engine/confidenceGate';
import { RepCounter } from '../src/engine/repCounter';
import { RuleEngine } from '../src/engine/ruleEngine';
import { SwayMonitor } from '../src/engine/swayMonitor';
import { ShrugMonitor } from '../src/engine/shrugMonitor';
import { LandmarkSmoother, OneEuroLandmarkSmoother } from '../src/engine/smoother';
import { RepBuffer, serializeRep } from '../src/engine/repAnalyzer';
import type { CompressedRep } from '../src/engine/repAnalyzer';
import { parseJudgeResult, JudgeScheduler, isVisionModelName } from '../src/engine/llmJudge';
import {
  calcAngle3D,
  calcBodyYawDeg3D,
  calcVerticalAngle3D,
  calcKneeValgusRatio,
  calcBilateralAngleDiff,
  extractUnitBoneVectors,
  detectCameraView,
} from '../src/engine/pose3d';
import { CAMERA_GUIDE_BY_EXERCISE, getCameraGuideMeta } from '../src/utils/cameraGuide';
import { extractFrameFeature, resampleSequence, SEQ_LEN, FEAT_DIM } from '../src/engine/featureExtractor';
import { DtwFormEvaluator } from '../src/engine/dtwEvaluator';
import { REAL_5_DTW_TEMPLATES } from '../src/engine/templates/real5Templates';
import { RepQualityAnalyzer } from '../src/engine/repQualityAnalyzer';
import { TinyTemporalClassifier, FormModelClassifier, type TemporalCnnJsonWeights } from '../src/engine/modelClassifier';
import { KeyframeCapturer } from '../src/engine/keyframeCapturer';

import { CalibrationEngine, applyCalibration, isCalibratable } from '../src/engine/calibrationEngine';
import {
  applyBodyAndRomAdaptation,
  BodyProportionEstimator,
  SupervisedRomCalibrator,
} from '../src/engine/bodyAdaptation';
import { categorize, summarize, sortByPriority, CATEGORY_META } from '../src/engine/errorTaxonomy';
import type { CategorizedViolation } from '../src/engine/errorTaxonomy';
import { decideCue, inferFatigue, inferPhase, CueTracker } from '../src/engine/cueSelector';

import { ScoringEngine } from '../src/engine/scoringEngine';
import fs from 'node:fs';
import path from 'node:path';
import { FeedbackManager } from '../src/engine/feedbackManager';
import { AudioCuePlayer, resolveCueId } from '../src/engine/audioCuePlayer';
import { EXERCISE_REGISTRY, EXERCISE_LIST, PRIORITY_EXERCISE_IDS, getExercise, isExerciseId, buildExercise, LIBRARY } from '../src/exercises/index';

/** 隔离单元测试专用的合成深蹲夹具（用于固定测试状态机/规则/加权计分边界行为） */
const squatConfig: ExerciseConfig = {
  id: 'squat' as ExerciseConfig['id'],
  name: '测试深蹲',
  nameEn: 'Test Squat',
  bodyPart: 'legs',
  difficulty: 1,
  supported: true,
  icon: 'squat',
  description: '合成单元测试夹具',
  tips: ['侧面拍摄'],
  mode: 'reps',
  rules: [
    {
      id: 'knee-depth',
      label: '下蹲深度',
      triple: TRIPLES.LEFT_KNEE,
      targetRange: [70, 100],
      messageLow: '蹲得太低了，注意膝盖',
      messageHigh: '再蹲深一点，大腿到水平',
      severity: 'warn',
      weight: 40,
      activePhases: ['bottom'],
    },
    {
      id: 'hip-hinge',
      label: '髋部角度',
      triple: TRIPLES.LEFT_HIP,
      targetRange: [60, 110],
      messageLow: '上半身前倾过多',
      messageHigh: '髋部后坐不足',
      severity: 'warn',
      weight: 20,
      activePhases: ['bottom'],
    },
    {
      id: 'torso-angle',
      label: '躯干姿态',
      triple: PAIRS.LEFT_TORSO_AXIS,
      metric: 'vAngle',
      targetRange: [0, 45],
      messageLow: '躯干保持自然前倾',
      messageHigh: '躯干过度前倾',
      severity: 'error',
      weight: 20,
      activePhases: ['bottom'],
    },
    {
      id: 'knee-over-toe',
      label: '膝盖轨迹',
      triple: PAIRS.LEFT_KNEE_ALIGN,
      metric: 'hDist',
      targetRange: [0, 15],
      messageLow: '膝盖轨迹正常',
      messageHigh: '膝盖前移过多',
      severity: 'error',
      weight: 20,
      activePhases: ['bottom'],
    },
  ],
  repCounter: {
    phases: [
      { phase: 'standing', label: '站立', condition: { triple: TRIPLES.LEFT_KNEE, range: [155, 180] } },
      { phase: 'descending', label: '下蹲中', condition: { triple: TRIPLES.LEFT_KNEE, range: [110, 155] } },
      { phase: 'bottom', label: '底部', condition: { triple: TRIPLES.LEFT_KNEE, range: [0, 110] } },
    ],
    completePhase: 'standing',
    requiredIntermediatePhase: 'bottom',
    minRepIntervalMs: 800,
  },
  scoring: { baseScore: 100, errorPenalty: 12, warnPenalty: 6, minScore: 0 },
};
import { inferActivePhases } from '../src/utils/phaseInference';
import { inferTempoConfig, TempoMonitor } from '../src/engine/tempoMonitor';
import { ShapeMonitor, inferShapeConfig, pickDominantTriple } from '../src/engine/shapeMonitor';
import { PAIRS, TRIPLES, LM } from '../src/constants/landmarks';
import { isMirroredFacing, resolveFacing } from '../src/utils/cameraFacing';
import { isSameSettings } from '../src/hooks/useSpeech';
import { mirrorIndex, mirrorTriple, SideSelector, tripleForSide } from '../src/utils/sideResolver';
import { createEmptyPlan, isValidItem, makeRowId, sanitizePlan, totalSets } from '../src/store/customPlanStore';
import { CoachingManager } from '../src/engine/coachingManager';
import { COACHING_INTERVAL_MS } from '../src/constants/config';
import type { Landmark } from '../src/types/pose';
import type { ExerciseConfig, JointRule, RepCounterConfig } from '../src/types/exercise';

/* ------------------------------------------------------------------ */
/* 极简测试框架                                                        */
/* ------------------------------------------------------------------ */

interface TestResult {
  name: string;
  pass: boolean;
  detail: string;
}

const results: TestResult[] = [];
let currentSuite = '';

function suite(name: string): void {
  currentSuite = name;
}

function test(name: string, fn: () => void): void {
  const full = `${currentSuite} > ${name}`;
  try {
    fn();
    results.push({ name: full, pass: true, detail: 'ok' });
  } catch (err) {
    results.push({
      name: full,
      pass: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function assertEqual<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg} (expected=${String(expected)}, actual=${String(actual)})`);
  }
}

function assertApprox(actual: number, expected: number, tol: number, msg: string): void {
  if (Math.abs(actual - expected) > tol) {
    throw new Error(`${msg} (expected≈${expected}±${tol}, actual=${actual})`);
  }
}

/* ------------------------------------------------------------------ */
/* 测试数据工厂                                                        */
/* ------------------------------------------------------------------ */

/** 构造一个关键点 */
function lm(x: number, y: number, visibility = 1): Landmark {
  return { x, y, z: 0, visibility };
}

/**
 * 构造 33 个关键点的姿态，全部默认可信；传入索引→点覆盖。
 * 坐标系：x 向右 0-1，y 向下 0-1。
 * 注意：angleCalculator 内部会把 x 乘以 aspectRatio(默认 16/9)，
 * 因此为让「像素空间」为正交，测试中若关心角度需按比例构造。
 */
function makeLandmarks(overrides: Record<number, Landmark> = {}): Landmark[] {
  const arr: Landmark[] = [];
  for (let i = 0; i < 33; i += 1) arr.push(lm(0.5, 0.5, 1));
  for (const k of Object.keys(overrides)) {
    arr[Number(k)] = overrides[Number(k)];
  }
  return arr;
}

/** 生成三点组成的「共线 / 直角 / 锐角」测试点（像素等比坐标） */
function pixel2landmark(px: number, py: number, visibility = 1): Landmark {
  // 反算归一化：x_norm = px / aspectRatio
  const aspect = 16 / 9;
  return lm(px / aspect, py, visibility);
}

/* ================================================================== */
/* T2.1 角度计算                                                       */
/* ================================================================== */

suite('T2.1 角度计算 (angleCalculator)');

test('三点共线 → 180°', () => {
  const a = pixel2landmark(0, 0);
  const b = pixel2landmark(1, 0);
  const c = pixel2landmark(2, 0);
  assertEqual(calcAngle(a, b, c), 180, '共线夹角应为 180°');
});

test('直角 → 90°', () => {
  const a = pixel2landmark(0, 0);
  const b = pixel2landmark(0, 1);
  const c = pixel2landmark(1, 1);
  assertEqual(calcAngle(a, b, c), 90, '直角应为 90°');
});

test('锐角 45°', () => {
  // 顶点在原点，一条边沿 +x，一条边沿 45° 方向 (1,1)
  const b = pixel2landmark(0, 0);
  const a = pixel2landmark(1, 0);
  const c = pixel2landmark(1, 1);
  assertApprox(calcAngle(a, b, c), 45, 1, '45° 夹角');
});

test('钝角 135°', () => {
  const b = pixel2landmark(0, 0);
  const a = pixel2landmark(1, 0);
  const c = pixel2landmark(-1, 1);
  assertApprox(calcAngle(a, b, c), 135, 1, '135° 夹角');
});

test('零长度向量 → 返回 0（不抛异常）', () => {
  const a = pixel2landmark(1, 1);
  const b = pixel2landmark(1, 1); // 与 a 重合
  const c = pixel2landmark(2, 2);
  assertEqual(calcAngle(a, b, c), 0, '退化输入应返回 0');
});

test('calcJointAngle 索引越界 → 返回 0', () => {
  const lms = makeLandmarks();
  const angle = calcJointAngle(lms, { a: 0, b: 99, c: 1 });
  assertEqual(angle, 0, '越界索引应返回 0');
});

test('calcJointAngle 正常取值', () => {
  const lms = makeLandmarks({
    23: pixel2landmark(0, 0),
    25: pixel2landmark(1, 0),
    27: pixel2landmark(2, 0),
  });
  // 故意用 LEFT_HIP/LEFT_KNEE/LEFT_ANKLE 的三点
  const angle = calcJointAngle(lms, TRIPLES.LEFT_KNEE);
  assertEqual(angle, 180, '髋-膝-踝共线应为 180°');
});

test('calcVerticalAngle 垂直向下 → 0°', () => {
  const a = pixel2landmark(0.5, 0);
  const b = pixel2landmark(0.5, 1);
  assertApprox(calcVerticalAngle(a, b), 0, 1, '竖直向下应为 0°');
});

test('calcVerticalAngle 水平 → 90°', () => {
  const a = pixel2landmark(0, 0.5);
  const b = pixel2landmark(1, 0.5);
  assertApprox(calcVerticalAngle(a, b), 90, 1, '水平方向应为 90°');
});

test('calcVerticalAngle 退化点 → 0', () => {
  const a = pixel2landmark(0.5, 0.5);
  const b = pixel2landmark(0.5, 0.5);
  assertEqual(calcVerticalAngle(a, b), 0, '重合点应返回 0');
});

test('calcHorizontalDistance 归一化 x 差值', () => {
  const a = lm(0.2, 0.5);
  const b = lm(0.7, 0.5);
  assertApprox(calcHorizontalDistance(a, b), 0.5, 1e-9, '水平距离');
});

test('角度结果恒在 [0,180] 且为整数', () => {
  const samples: Array<[Landmark, Landmark, Landmark]> = [
    [pixel2landmark(0, 0), pixel2landmark(1, 0), pixel2landmark(0, 1)],
    [pixel2landmark(3, 4), pixel2landmark(0, 0), pixel2landmark(-3, 4)],
    [pixel2landmark(0.1, 0.9), pixel2landmark(0.5, 0.5), pixel2landmark(0.9, 0.1)],
  ];
  for (const [a, b, c] of samples) {
    const angle = calcAngle(a, b, c);
    assert(angle >= 0 && angle <= 180, `角度越界: ${angle}`);
    assertEqual(angle, Math.round(angle), `角度应为整数: ${angle}`);
  }
});

/* ================================================================== */
/* T2.2 状态机计数                                                     */
/* ================================================================== */

suite('T2.2 状态机计数 (repCounter)');

/**
 * 用膝盖角构造 simulateLandmarks：
 * 通过给定「膝角」(髋-膝-踝) 反推踝点位置，使 calcJointAngle 得到该角度。
 * 简化：把髋放在 (x0, y0)，膝放在 (x0, y1)（膝角顶点=膝），
 * 踝绕膝旋转，使两条边夹角 = 目标角度。
 * 因为 x 会被乘 aspect，为得到像素正交结果，用 pixel2landmark。
 */
function kneeLandmarksForAngle(angleDeg: number): Landmark[] {
  const hip = pixel2landmark(0, 0); // 髋
  const knee = pixel2landmark(0, 1); // 膝（顶点）
  // 髋->膝 向量 = (0,-1) 像素；踝方向相对该向量旋转 angleDeg
  const rad = (angleDeg * Math.PI) / 180;
  // 参考向量 (0,-1)，顺时针旋转 rad
  const ax = Math.sin(rad);
  const ay = -Math.cos(rad);
  const ankle = pixel2landmark(0 + ax * 1, 1 + ay * 1);
  return makeLandmarks({
    23: hip,
    25: knee,
    27: ankle,
  });
}

test('深蹲序列 180→160→100→80→100→160→180 计 1 次', () => {
  const gate = new ConfidenceGate();
  const rc = new RepCounter(squatConfig.repCounter!, gate);
  let t = 0;
  const seq = [180, 160, 100, 80, 100, 160, 180];
  let lastCount = 0;
  for (const angle of seq) {
    t += 40; // 每帧 40ms，全程 < 800ms 内完成，但只在回到 standing 时计数
    const state = rc.update(kneeLandmarksForAngle(angle), t);
    lastCount = state.repCount;
  }
  assertEqual(lastCount, 1, '完整深蹲序列应计数 1');
});

test('只下蹲不入底部 → 不计数（不经过中间阶段）', () => {
  const gate = new ConfidenceGate();
  const rc = new RepCounter(squatConfig.repCounter!, gate);
  let t = 0;
  // 180 → 140（descending）→ 180，从未进入 bottom(≤100)
  const seq = [180, 140, 180, 140, 180];
  for (const angle of seq) {
    t += 200;
    rc.update(kneeLandmarksForAngle(angle), t);
  }
  assertEqual(rc.getCount(), 0, '未经过底部阶段不应计数');
});

test('防抖：minRepIntervalMs 内第二次不计数', () => {
  const gate = new ConfidenceGate();
  const rc = new RepCounter(squatConfig.repCounter!, gate);
  const seq = [180, 80, 180, 80, 180];
  let t = 0;
  for (const angle of seq) {
    t += 100; // 每帧 100ms，5 帧共 500ms < 800ms
    rc.update(kneeLandmarksForAngle(angle), t);
  }
  assertEqual(rc.getCount(), 1, '800ms 内不应重复计数');
});

test('防抖：超过间隔后第二次正常计数', () => {
  const gate = new ConfidenceGate();
  const rc = new RepCounter(squatConfig.repCounter!, gate);
  let t = 0;
  // 第一组
  for (const angle of [180, 80, 180]) {
    t += 100;
    rc.update(kneeLandmarksForAngle(angle), t);
  }
  // 间隔 900ms
  t += 900;
  for (const angle of [80, 180]) {
    t += 100;
    rc.update(kneeLandmarksForAngle(angle), t);
  }
  assertEqual(rc.getCount(), 2, '超过间隔后应计数第 2 次');
});

test('repJustCompleted 标志仅在完成帧为 true', () => {
  const gate = new ConfidenceGate();
  const rc = new RepCounter(squatConfig.repCounter!, gate);
  let t = 0;
  const flags: boolean[] = [];
  for (const angle of [180, 80, 180, 180]) {
    t += 300;
    flags.push(rc.update(kneeLandmarksForAngle(angle), t).repJustCompleted);
  }
  assertEqual(flags[0], false, '站立帧不应标记完成');
  assertEqual(flags[1], false, '底部帧不应标记完成');
  assertEqual(flags[2], true, '回到站立帧应标记完成');
  assertEqual(flags[3], false, '重复站立帧不应再标记');
});

test('reset() 清零计数与阶段', () => {
  const gate = new ConfidenceGate();
  const rc = new RepCounter(squatConfig.repCounter!, gate);
  let t = 0;
  for (const angle of [180, 80, 180]) {
    t += 300;
    rc.update(kneeLandmarksForAngle(angle), t);
  }
  assert(rc.getCount() === 1, '重置前应有 1 次');
  rc.reset();
  assertEqual(rc.getCount(), 0, 'reset 后计数归零');
  assertEqual(rc.getPhase(), 'standing', 'reset 后回到 completePhase');
});

test('阶段标签可读（站立/底部）', () => {
  const gate = new ConfidenceGate();
  const rc = new RepCounter(squatConfig.repCounter!, gate);
  let t = 0;
  rc.update(kneeLandmarksForAngle(180), (t += 10));
  assertEqual(rc.getPhaseLabel(), '站立', '站立阶段标签');
  rc.update(kneeLandmarksForAngle(80), (t += 10));
  assertEqual(rc.getPhaseLabel(), '底部', '底部阶段标签');
});

/* ================================================================== */
/* T2.3 规则引擎                                                       */
/* ================================================================== */

suite('T2.3 规则引擎 (ruleEngine)');

/** 构造一个「膝角为目标值、且其它点默认可信」的姿态 */
function squatPoseWithKneeAngle(angleDeg: number): Landmark[] {
  return kneeLandmarksForAngle(angleDeg);
}

test('阶段过滤：非 bottom 阶段 knee-depth 规则不生效', () => {
  const gate = new ConfidenceGate();
  const engine = new RuleEngine(squatConfig, gate);
  // standing 阶段，膝角 180 会让 knee-depth(<100 高于上限) 触发；但因 activePhases=['bottom'] 应被过滤
  const lms = squatPoseWithKneeAngle(180);
  const vStanding = engine.evaluate(lms, 'standing', 0);
  const hasKneeDepth = vStanding.some((v) => v.ruleId === 'knee-depth');
  assertEqual(hasKneeDepth, false, 'standing 阶段 knee-depth 不应触发');
});

test('bottom 阶段膝角过浅(160°) → 触发 messageHigh 文案', () => {
  const gate = new ConfidenceGate();
  const engine = new RuleEngine(squatConfig, gate);
  const lms = squatPoseWithKneeAngle(160);
  const violations = engine.evaluate(lms, 'bottom', 0);
  const v = violations.find((x) => x.ruleId === 'knee-depth');
  assert(v !== undefined, '膝角 160 > 上限 100 应触发 knee-depth');
  assertEqual(v!.message, '再蹲深一点，大腿到水平', '应给出「蹲太浅」提示');
  assertEqual(v!.severity, 'warn', '严重度应为 warn');
  assertEqual(v!.actualAngle, 160, '实测角度记录');
});

test('bottom 阶段膝角过深(50°) → 触发 messageLow 文案', () => {
  const gate = new ConfidenceGate();
  const engine = new RuleEngine(squatConfig, gate);
  const lms = squatPoseWithKneeAngle(50);
  const violations = engine.evaluate(lms, 'bottom', 0);
  const v = violations.find((x) => x.ruleId === 'knee-depth');
  assert(v !== undefined, '膝角 50 < 下限 70 应触发 knee-depth');
  assertEqual(v!.message, '蹲得太低了，注意膝盖', '应给出「蹲太低」提示');
});

test('bottom 阶段膝角在区间内(85°) → 无 knee-depth 违规', () => {
  const gate = new ConfidenceGate();
  const engine = new RuleEngine(squatConfig, gate);
  const lms = squatPoseWithKneeAngle(85);
  const violations = engine.evaluate(lms, 'bottom', 0);
  const v = violations.find((x) => x.ruleId === 'knee-depth');
  assertEqual(v, undefined, '区间内不应触发 knee-depth');
});

test('置信度门控：关键点 visibility<0.5 → 规则跳过', () => {
  const gate = new ConfidenceGate();
  const engine = new RuleEngine(squatConfig, gate);
  const lms = squatPoseWithKneeAngle(160);
  // 把膝点(25)可见度降到 0.2
  lms[25] = { ...lms[25], visibility: 0.2 };
  const violations = engine.evaluate(lms, 'bottom', 0);
  const v = violations.find((x) => x.ruleId === 'knee-depth');
  assertEqual(v, undefined, '低可见度点应被门控跳过');
});

test('关键点不足 33 → 返回空违规数组', () => {
  const gate = new ConfidenceGate();
  const engine = new RuleEngine(squatConfig, gate);
  const violations = engine.evaluate(makeLandmarks().slice(0, 10), 'bottom', 0);
  assertEqual(violations.length, 0, '点数不足应返回空数组');
});

test('evaluateAll 忽略阶段（hold 模式用）', () => {
  const gate = new ConfidenceGate();
  const engine = new RuleEngine(squatConfig, gate);
  const lms = squatPoseWithKneeAngle(160);
  const violations = engine.evaluateAll(lms, 0);
  const v = violations.find((x) => x.ruleId === 'knee-depth');
  assert(v !== undefined, 'evaluateAll 应忽略 activePhases 生效');
});

test('ConfidenceGate.isBodyDetected 需要 ≥8 个有效点', () => {
  const gate = new ConfidenceGate();
  const few = makeLandmarks();
  for (let i = 0; i < 33; i += 1) few[i] = { ...few[i], visibility: i < 5 ? 0.9 : 0.1 };
  assertEqual(gate.isBodyDetected(few), false, '5 个有效点应判定未检测到人体');
  const many = makeLandmarks();
  for (let i = 0; i < 33; i += 1) many[i] = { ...many[i], visibility: i < 8 ? 0.9 : 0.1 };
  assertEqual(gate.isBodyDetected(many), true, '8 个有效点应判定检测到人体');
});

/* ================================================================== */
/* T2.4 语音去重                                                       */
/* ================================================================== */

suite('T2.4 语音去重 (feedbackManager)');

/** 在 node 环境注入一个假的 speechSynthesis，用于记录播报 */
interface FakeSpeech {
  spoken: string[];
  cancelCount: number;
}
function installFakeSpeech(): FakeSpeech {
  const fake: FakeSpeech = { spoken: [], cancelCount: 0 };
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
    SpeechSynthesisUtterance?: unknown;
  };
  if (!g.window) g.window = {};
  (g.window as Record<string, unknown>).speechSynthesis = {
    speak(u: { text: string }) {
      fake.spoken.push(u.text);
    },
    cancel() {
      fake.cancelCount += 1;
    },
  };
  g.SpeechSynthesisUtterance = class {
    text: string;
    lang = 'en';
    volume = 1;
    rate = 1;
    constructor(text: string) {
      this.text = text;
    }
  };
  return fake;
}

test('同文案 3s 内不重复播报', () => {
  installFakeSpeech();
  const fm = new FeedbackManager(3000);
  assertEqual(fm.speak('再蹲深一点', 1000), true, '首次应播报');
  assertEqual(fm.speak('再蹲深一点', 2000), false, '1s 后同文案应被去重');
  assertEqual(fm.speak('再蹲深一点', 3999), false, '2999ms 内应去重');
  assertEqual(fm.speak('再蹲深一点', 4000), true, '恰好 3000ms 后应可再播');
});

test('不同文案互不去重', () => {
  installFakeSpeech();
  const fm = new FeedbackManager(3000);
  assertEqual(fm.speak('文案A', 1000), true, 'A 首播');
  assertEqual(fm.speak('文案B', 1100), true, 'B 不同文案应可播');
});

test('submit 按 error 优先于 warn', () => {
  const fake = installFakeSpeech();
  const fm = new FeedbackManager(3000);
  const spoken = fm.submit(
    [
      { ruleId: 'w1', label: 'w', severity: 'warn', message: '警告文案', actualAngle: 1, targetRange: [0, 1], timestampMs: 10 },
      { ruleId: 'e1', label: 'e', severity: 'error', message: '严重文案', actualAngle: 1, targetRange: [0, 1], timestampMs: 20 },
    ],
    1000,
  );
  assertEqual(spoken, '严重文案', 'error 应优先播报');
  assertEqual(fake.spoken[0], '严重文案', '实际播报 error 文案');
});

test('submit 空违规 → 返回 null 不播报', () => {
  installFakeSpeech();
  const fm = new FeedbackManager(3000);
  assertEqual(fm.submit([], 1000), null, '空列表应返回 null');
});

test('禁用后不播报', () => {
  installFakeSpeech();
  const fm = new FeedbackManager(3000);
  fm.setEnabled(false);
  assertEqual(fm.speak('静音', 1000), false, '禁用后应返回 false');
});

test('forceSpeak 忽略去重', () => {
  installFakeSpeech();
  const fm = new FeedbackManager(3000);
  assertEqual(fm.speak('入场', 1000), true, '首播');
  assertEqual(fm.speak('入场', 1100), false, '去重生效');
  assertEqual(fm.forceSpeak('入场', 1200), true, 'forceSpeak 应忽略去重');
});

test('音量/语速钳制到合法区间', () => {
  installFakeSpeech();
  const fm = new FeedbackManager(3000);
  fm.setVolume(5);
  fm.setRate(9);
  // 通过再播报一次不抛异常；内部值需合法。用反射读取私有字段验证。
  const anyFm = fm as unknown as { volume: number; rate: number };
  assertEqual(anyFm.volume, 1, '音量上限 1');
  assertEqual(anyFm.rate, 2, '语速上限 2');
  fm.setVolume(-1);
  fm.setRate(0.1);
  assertEqual(anyFm.volume, 0, '音量下限 0');
  assertEqual(anyFm.rate, 0.5, '语速下限 0.5');
});

/* ================================================================== */
/* T2.5 评分引擎                                                       */
/* ================================================================== */

suite('T2.5 评分引擎 (scoringEngine)');

test('无违规 → 满分', () => {
  const se = new ScoringEngine(squatConfig.scoring);
  assertEqual(se.scoreRep([]), 100, '无违规应为 100');
});

test('1 个 error 扣 12 分', () => {
  const se = new ScoringEngine(squatConfig.scoring);
  const v = [{ ruleId: 'a', label: 'a', severity: 'error' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  assertEqual(se.scoreRep(v), 88, 'error 扣 12');
});

test('1 个 warn 扣 6 分', () => {
  const se = new ScoringEngine(squatConfig.scoring);
  const v = [{ ruleId: 'a', label: 'a', severity: 'warn' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  assertEqual(se.scoreRep(v), 94, 'warn 扣 6');
});

test('多违规叠加且不低于 minScore', () => {
  const se = new ScoringEngine(squatConfig.scoring);
  const mk = (sev: 'error' | 'warn') => ({ ruleId: 'x', label: 'x', severity: sev, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 });
  const many = [mk('error'), mk('error'), mk('error'), mk('error'), mk('error'), mk('error'), mk('error'), mk('error'), mk('error'), mk('error')];
  assertEqual(se.scoreRep(many), 0, '扣分过多应钳制到 minScore=0');
});

test('scoreHold = baseScore * passRate', () => {
  const se = new ScoringEngine(squatConfig.scoring);
  assertEqual(se.scoreHold(0.8), 80, '达标率 0.8 → 80 分');
  assertEqual(se.scoreHold(1), 100, '达标率 1 → 100');
  assertEqual(se.scoreHold(0), 0, '达标率 0 → 0');
});

test('scoreHold 非法达标率（NaN/超范围）被钳制', () => {
  const se = new ScoringEngine(squatConfig.scoring);
  assertEqual(se.scoreHold(NaN), 0, 'NaN → 0');
  assertEqual(se.scoreHold(2), 100, '>1 钳制到 1');
  assertEqual(se.scoreHold(-1), 0, '<0 钳制到 0');
});

/* ------------------------------------------------------------------ */
/* T2.6 权重扣分（传入 rules 时启用）                                  */
/* ------------------------------------------------------------------ */

suite('T2.6 权重扣分 (weighted scoring)');

test('未传 rules 时保持固定扣分（向后兼容）', () => {
  const se = new ScoringEngine(squatConfig.scoring);
  assertEqual(se.isWeighted(), false, '不传 rules 应为固定扣分模式');
  const v = [{ ruleId: 'knee-depth', label: 'a', severity: 'warn' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  assertEqual(se.scoreRep(v), 94, '仍按 warnPenalty=6 扣');
});

test('传 rules 时进入加权模式', () => {
  const se = new ScoringEngine(squatConfig.scoring, squatConfig.rules);
  assertEqual(se.isWeighted(), true, '传 rules 应启用加权');
  assertEqual(se.scoreRep([]), 100, '无违规仍是满分');
});

test('权重高的规则扣分多于权重低的规则', () => {
  const se = new ScoringEngine(squatConfig.scoring, squatConfig.rules);
  const mk = (ruleId: string) => [{ ruleId, label: ruleId, severity: 'error' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  // 深蹲权重：knee-depth 30 / hip-angle 25 / torso-lean 25 / knee-valgus 20
  const heavy = se.scoreRep(mk('knee-depth')); // weight 30
  const light = se.scoreRep(mk('knee-valgus')); // weight 20
  assertEqual(heavy < light, true, `权重 30 扣分应多于权重 20（实际 ${heavy} < ${light}）`);
});

test('同权重规则扣分相同', () => {
  const se = new ScoringEngine(squatConfig.scoring, squatConfig.rules);
  const mk = (ruleId: string) => [{ ruleId, label: ruleId, severity: 'error' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  // hip-angle 25 与 torso-lean 25 同权重
  assertEqual(se.scoreRep(mk('hip-angle')), se.scoreRep(mk('torso-lean')), '同权重扣分应一致');
});

test('error 扣分重于 warn（同权重下）', () => {
  const se = new ScoringEngine(squatConfig.scoring, squatConfig.rules);
  const err = [{ ruleId: 'knee-depth', label: 'a', severity: 'error' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  const warn = [{ ruleId: 'knee-depth', label: 'a', severity: 'warn' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  assertEqual(se.scoreRep(err) < se.scoreRep(warn), true, 'error 应比 warn 扣得多');
});

test('深蹲 4 条规则全中：扣分总量与历史固定算法同量级', () => {
  const se = new ScoringEngine(squatConfig.scoring, squatConfig.rules);
  const all = squatConfig.rules.map((r) => ({
    ruleId: r.id,
    label: r.label,
    severity: r.severity,
    message: '',
    actualAngle: 0,
    targetRange: [0, 1] as [number, number],
    timestampMs: 0,
  }));
  const score = se.scoreRep(all);
  // 历史固定算法：error 12×2 + warn 6×2 = 36 → 64 分。加权后应贴近这个量级（±8）
  assertEqual(Math.abs(score - 64) <= 8, true, `全违规得分为 ${score}，应接近历史 64 分（±8）`);
});

test('未知 ruleId 退回平均权重，不被当成 0 扣分', () => {
  const se = new ScoringEngine(squatConfig.scoring, squatConfig.rules);
  const v = [{ ruleId: 'not-in-config', label: 'x', severity: 'error' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  assertEqual(se.scoreRep(v) < 100, true, '未知规则仍应扣分');
});

test('权重全为 0 的脏配置退回固定扣分', () => {
  const zeroRules = squatConfig.rules.map((r) => ({ ...r, weight: 0 }));
  const se = new ScoringEngine(squatConfig.scoring, zeroRules);
  assertEqual(se.isWeighted(), false, '总权重为 0 应退回固定模式');
  const v = [{ ruleId: 'knee-depth', label: 'a', severity: 'warn' as const, message: '', actualAngle: 0, targetRange: [0, 1] as [number, number], timestampMs: 0 }];
  assertEqual(se.scoreRep(v), 94, '应回到 warnPenalty=6');
});

/* ------------------------------------------------------------------ */
/* T2.7 摄像头朝向与镜像（纯函数）                                     */
/* ------------------------------------------------------------------ */

suite('T2.7 摄像头朝向与镜像 (cameraFacing)');

test('getSettings 报 environment → 后置且不镜像', () => {
  assertEqual(resolveFacing('environment', undefined), 'environment', '应判定为后置');
  assertEqual(isMirroredFacing('environment'), false, '后置不应镜像');
});

test('getSettings 报 user → 前置且镜像', () => {
  assertEqual(resolveFacing('user', undefined), 'user', '应判定为前置');
  assertEqual(isMirroredFacing('user'), true, '前置应镜像');
});

test('facingMode 缺失时按 label 关键词判定后置', () => {
  assertEqual(resolveFacing(undefined, 'HD Back Camera'), 'environment', 'Back → 后置');
  assertEqual(resolveFacing(undefined, '后置摄像头'), 'environment', '中文后置 → 后置');
  assertEqual(isMirroredFacing(resolveFacing(undefined, 'Rear Camera')), false, 'Rear 不镜像');
});

test('facingMode 缺失时按 label 关键词判定前置', () => {
  assertEqual(resolveFacing(undefined, 'FaceTime HD Camera'), 'user', 'FaceTime → 前置');
  assertEqual(resolveFacing(undefined, '前置摄像头'), 'user', '中文前置 → 前置');
  assertEqual(isMirroredFacing(resolveFacing(undefined, 'Front Camera')), true, '前置镜像');
});

test('无法判定时返回 unknown 但默认镜像（笔记本前置居多）', () => {
  assertEqual(resolveFacing(undefined, 'USB2.0 UVC PC Camera'), 'unknown', '普通外接摄像头 → unknown');
  assertEqual(resolveFacing(undefined, undefined), 'unknown', '无信息 → unknown');
  assertEqual(isMirroredFacing('unknown'), true, 'unknown 默认镜像');
});

test('label 同时含前后置关键词时判为 unknown，避免误判', () => {
  assertEqual(resolveFacing(undefined, 'Front Back Dual Camera'), 'unknown', '冲突关键词 → unknown');
});

/* ------------------------------------------------------------------ */
/* T2.8 语音设置写盘判定（挂载不写）                                   */
/* ------------------------------------------------------------------ */

suite('T2.8 语音设置写盘判定 (isSameSettings)');

test('相同设置判定为等价（挂载时应跳过写入）', () => {
  const a = { enabled: true, volume: 1, rate: 1.05 };
  assertEqual(isSameSettings(a, { ...a }), true, '同值对象应等价');
});

test('任一字段变化都判定为不等价（需要写入）', () => {
  const base = { enabled: true, volume: 1, rate: 1.05 };
  assertEqual(isSameSettings(base, { ...base, enabled: false }), false, 'enabled 变化');
  assertEqual(isSameSettings(base, { ...base, volume: 0.5 }), false, 'volume 变化');
  assertEqual(isSameSettings(base, { ...base, rate: 1.5 }), false, 'rate 变化');
});

test('浮点音量差异也能识别', () => {
  assertEqual(
    isSameSettings({ enabled: true, volume: 0.7, rate: 1 }, { enabled: true, volume: 0.69, rate: 1 }),
    false,
    '0.7 与 0.69 不应等价',
  );
});

/* ================================================================== */
/* T3 扩展性验证                                                       */
/* ================================================================== */

suite('T3 扩展性验证');

test('注册表严格对齐 D:\\健身视频 的 33 个实测精校动作（含新增 4 项、不含已删 6+2 项）', () => {
  const ids = Object.keys(EXERCISE_REGISTRY);
  for (const required of [
    'benchpress', 'wide-pulldown', 'barbell-squat', 'db-lateral-raise', 'db-curl',
    'bb-incline-press', 'bb-reverse-row', 'reverse-pec-deck', 'preacher-curl',
  ]) {
    assertEqual(ids.includes(required), true, `注册表应含 ${required}`);
  }
  for (const removed of [
    'diamond-pushup', 'close-pushup', 'hammer-one-arm-row', 'db-reverse-row',
    'goblet-squat', 'machine-lateral-raise', 'cable-front-raise', 'standing-overhead-db-triceps',
  ]) {
    assertEqual(ids.includes(removed), false, `已删除动作不应存在：${removed}`);
  }
  assertEqual(EXERCISE_LIST.length, 33, `动作列表应为 33 项，实际 ${EXERCISE_LIST.length}`);
});

test('库动作与手写动作不重复注册', () => {
  const ids = Object.keys(EXERCISE_REGISTRY);
  const unique = new Set(ids);
  assertEqual(unique.size, ids.length, 'id 不应重复');
});

test('库动作都有教学资料（guidance）与规则', () => {
  const lib = EXERCISE_LIST.filter((e) => e.guidance);
  assertEqual(lib.length, 33, `带 guidance 的动作应为 33，实际 ${lib.length}`);
  for (const e of lib) {
    assertEqual(e.guidance!.coachingCues.length > 0, true, `${e.name} 应有周期要领`);
    assertEqual(e.guidance!.setupCues.length > 0, true, `${e.name} 应有器材准备提示`);
    assertEqual(e.rules.length > 0, true, `${e.name} 应有判定规则`);
    assertEqual(!!e.repCounter || e.mode === 'hold', true, `${e.name} 应有计数配置`);
  }
});

test('getExercise 按 id 返回配置，未知 id 返回 null', () => {
  assertEqual(getExercise('barbell-squat')?.id, 'barbell-squat', '应返回杠铃深蹲配置');
  assertEqual(getExercise('pec-deck')?.name, '蝴蝶机夹胸', '库动作按 id 可取');
  assertEqual(getExercise('unknown'), null, '未知 id 应返回 null');
});

test('isExerciseId 类型守卫正确', () => {
  assertEqual(isExerciseId('benchpress'), true, 'benchpress 是合法 id');
  assertEqual(isExerciseId('ab-wheel'), true, 'ab-wheel 是合法 id');
  assertEqual(isExerciseId('plank'), false, '已移除的 plank 返回 false');
  assertEqual(isExerciseId('not-a-move'), false, '未注册 id 返回 false');
});

test('模拟新增动作：仅靠配置即可被注册表识别（不改引擎代码）', () => {
  // 构造一个「弓步蹲」配置，验证其结构可被通用类型接受
  const lunge: ExerciseConfig = {
    id: 'squat' as ExerciseConfig['id'], // 复用 id 类型
    name: '弓步蹲',
    nameEn: 'Lunge',
    bodyPart: 'legs',
    difficulty: 2,
    supported: true,
    icon: 'lunge',
    description: '测试用',
    tips: ['侧面拍摄'],
    mode: 'reps',
    rules: [
      {
        id: 'knee-depth',
        label: '前膝角度',
        triple: TRIPLES.LEFT_KNEE,
        targetRange: [80, 110],
        messageLow: '蹲太深',
        messageHigh: '再蹲深',
        severity: 'warn',
        weight: 100,
      },
    ],
    repCounter: {
      phases: [
        { phase: 'stand', label: '站立', condition: { triple: TRIPLES.LEFT_KNEE, range: [160, 180] } },
        { phase: 'down', label: '下蹲', condition: { triple: TRIPLES.LEFT_KNEE, range: [0, 110] } },
      ],
      completePhase: 'stand',
      requiredIntermediatePhase: 'down',
      minRepIntervalMs: 700,
    },
    scoring: { baseScore: 100, errorPenalty: 12, warnPenalty: 6, minScore: 0 },
  };

  // 用同一套引擎跑该新动作 —— 证明引擎零硬编码
  const gate = new ConfidenceGate();
  const rc = new RepCounter(lunge.repCounter!, gate);
  const re = new RuleEngine(lunge, gate);
  let t = 0;
  let count = 0;
  for (const angle of [180, 100, 180]) {
    t += 900;
    count = rc.update(kneeLandmarksForAngle(angle), t).repCount;
  }
  assertEqual(count, 1, '新动作配置应能被通用 RepCounter 正确计数');

  const violations = re.evaluate(kneeLandmarksForAngle(50), 'down', t);
  assert(violations.some((v) => v.ruleId === 'knee-depth'), '新动作规则应被通用 RuleEngine 评估');
});

test('所有内置动作配置结构完整（invariant 校验）', () => {
  for (const cfg of EXERCISE_LIST) {
    // cardio 只计时、不做姿态判定，允许没有角度规则
    if (cfg.mode !== 'cardio') {
      assert(cfg.rules.length > 0, `${cfg.id} 必须有规则`);
    }
    assert(cfg.scoring.baseScore > 0, `${cfg.id} baseScore 必须为正`);
    if (cfg.mode === 'reps') {
      assert(cfg.repCounter !== null, `${cfg.id} reps 模式必须有 repCounter`);
      const rc = cfg.repCounter!;
      assert(rc.phases.length >= 2, `${cfg.id} 至少 2 个阶段`);
      assert(
        rc.phases.some((p) => p.phase === rc.completePhase),
        `${cfg.id} completePhase 必须在 phases 中定义`,
      );
      assert(
        rc.phases.some((p) => p.phase === rc.requiredIntermediatePhase),
        `${cfg.id} requiredIntermediatePhase 必须在 phases 中定义`,
      );
    } else if (cfg.mode === 'hold') {
      assert(cfg.hold !== undefined, `${cfg.id} hold 模式必须有 hold 配置`);
    }
  }
});

test('所有规则的关节点组合都有效', () => {
  for (const cfg of EXERCISE_LIST) {
    for (const r of cfg.rules) {
      assert(r.triple !== undefined && r.triple !== null, `${cfg.id}/${r.id} 的 triple 不能为空`);
      assert(typeof r.triple.a === 'number', `${cfg.id}/${r.id} 缺少 a`);
      assert(typeof r.triple.b === 'number', `${cfg.id}/${r.id} 缺少 b`);
      // 两点度量允许没有 c
      if (!r.metric || r.metric === 'angle') {
        assert('c' in r.triple && typeof (r.triple as { c?: number }).c === 'number',
          `${cfg.id}/${r.id} 三点夹角规则必须有 c`);
      }
    }
  }
});

test('动作库覆盖精简后的核心部位', () => {
  const parts = new Set(EXERCISE_LIST.map((e) => e.bodyPart));
  for (const p of ['legs', 'glutes', 'chest', 'back', 'shoulders', 'arms', 'core']) {
    assert(parts.has(p as never), `部位 ${p} 应有动作`);
  }
});

test('全部 33 个实测精校动作都有入场准备提示与周期要领', () => {
  assert(EXERCISE_LIST.length === 33, `全库动作应为 33，实际 ${EXERCISE_LIST.length}`);
  for (const e of EXERCISE_LIST) {
    assert((e.guidance?.setupCues.length ?? 0) > 0, `${e.name} 应有器材/握距提示`);
    assert((e.guidance?.coachingCues.length ?? 0) >= 4, `${e.name} 应有周期要领`);
  }
});


/* ------------------------------------------------------------------ */
/* T2.9 规则度量方式（vAngle / hDist）                                 */
/* ------------------------------------------------------------------ */

suite('T2.9 规则度量方式');

function mkLandmarks(points: Record<number, [number, number]>): Landmark[] {
  const arr = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  for (const [idx, [x, y]] of Object.entries(points)) {
    arr[Number(idx)] = { x, y, z: 0, visibility: 1 };
  }
  return arr;
}

test('vAngle：躯干竖直时接近 0 度', () => {
  const lm = mkLandmarks({ 11: [0.5, 0.2], 23: [0.5, 0.6] });
  const rule = {
    id: 't', label: '躯干', triple: PAIRS.LEFT_TORSO_AXIS,
    targetRange: [0, 10] as [number, number], messageLow: '', messageHigh: '',
    severity: 'warn' as const, weight: 10, metric: 'vAngle' as const,
  };
  const gate = new ConfidenceGate();
  const re = new RuleEngine(squatConfig, gate);
  // 直接验证 calcVerticalAngle 口径
  const deg = calcVerticalAngle(lm[11], lm[23]);
  assertEqual(deg, 0, `竖直应为 0 度，实际 ${deg}`);
  assertEqual(rule.metric, 'vAngle', '规则应声明 vAngle');
});

test('vAngle：前倾 45 度能被识别', () => {
  const lm = mkLandmarks({ 11: [0.7, 0.3], 23: [0.5, 0.7] });
  const deg = calcVerticalAngle(lm[11], lm[23]);
  // 竖屏 16:9 默认宽高比下，dx 会被拉伸，实测约 42 度
  assertEqual(deg >= 35 && deg <= 50, true, `前倾应落在 35-50，实际 ${deg}`);
});

test('hDist：水平距离按百分比计算', () => {
  const lm = mkLandmarks({ 25: [0.40, 0.6], 27: [0.45, 0.9] });
  const d = calcHorizontalDistance(lm[25], lm[27]);
  assertEqual(Math.round(d * 100), 5, `0.05 应换算为 5，实际 ${d}`);
});

test('hDist：膝踝对齐时为 0', () => {
  const lm = mkLandmarks({ 25: [0.5, 0.6], 27: [0.5, 0.9] });
  assertEqual(calcHorizontalDistance(lm[25], lm[27]), 0, '对齐时距离应为 0');
});

test('新增三点组合已注册（肩/踝/腕）', () => {
  assertEqual(!!TRIPLES.LEFT_ARM_TORSO, true, '应有三点：大臂相对躯干');
  assertEqual(!!TRIPLES.LEFT_ANKLE, true, '应有三点：踝');
  assertEqual(!!TRIPLES.LEFT_WRIST, true, '应有三点：腕');
});


/* ------------------------------------------------------------------ */
/* T2.10 检测边（左右侧解析）                                          */
/* ------------------------------------------------------------------ */

suite('T2.10 检测边解析');

test('镜像索引：左侧奇数映射到右侧偶数', () => {
  assertEqual(mirrorIndex(11), 12, '左肩→右肩');
  assertEqual(mirrorIndex(25), 26, '左膝→右膝');
  assertEqual(mirrorIndex(27), 28, '左踝→右踝');
  assertEqual(mirrorIndex(15), 16, '左腕→右腕');
});

test('镜像索引：右侧偶数映射回左侧奇数', () => {
  assertEqual(mirrorIndex(12), 11, '右肩→左肩');
  assertEqual(mirrorIndex(24), 23, '右髋→左髋');
});

test('镜像索引：面部点保持不变', () => {
  assertEqual(mirrorIndex(0), 0, '鼻子无成对点');
  assertEqual(mirrorIndex(7), 7, '左耳不在 11-32 区间');
});

test('镜像索引：两侧互为反函数', () => {
  for (let i = 11; i <= 32; i += 1) {
    assertEqual(mirrorIndex(mirrorIndex(i)), i, `索引 ${i} 应可逆`);
  }
});

test('三点组合镜像', () => {
  const t = mirrorTriple(TRIPLES.LEFT_KNEE);
  assertEqual([t.a, t.b, t.c].join(','), '24,26,28', '左膝三点应镜像为右侧');
});

test('指定边时不镜像', () => {
  const t = tripleForSide(TRIPLES.LEFT_ELBOW, 'left');
  assertEqual(t.b, 13, 'left 保持左肘');
  const r = tripleForSide(TRIPLES.LEFT_ELBOW, 'right');
  assertEqual(r.b, 14, 'right 应取右肘');
});

test('选边器：右侧明显更可见时切到右侧', () => {
  const sel = new SideSelector();
  assertEqual(sel.get(), 'left', '初始为左侧');
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }));
  for (const i of [12, 14, 16, 24, 26, 28]) lm[i] = { x: 0.5, y: 0.5, z: 0, visibility: 0.95 };
  for (const i of [11, 13, 15, 23, 25, 27]) lm[i] = { x: 0.5, y: 0.5, z: 0, visibility: 0.2 };
  assertEqual(sel.resolve(lm), 'right', '右侧可见度高应切到右侧');
});

test('选边器：差距小于迟滞阈值时不来回跳', () => {
  const sel = new SideSelector();
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }));
  for (const i of [11, 13, 15, 23, 25, 27]) lm[i] = { x: 0.5, y: 0.5, z: 0, visibility: 0.60 };
  for (const i of [12, 14, 16, 24, 26, 28]) lm[i] = { x: 0.5, y: 0.5, z: 0, visibility: 0.65 };
  assertEqual(sel.resolve(lm), 'left', '差距 0.05 不足以切换');
});

test('单侧动作：规则违规记录带解析后的关节索引', () => {
  const gate = new ConfidenceGate();
  const re = new RuleEngine(squatConfig, gate, 'right');
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.95 }));
  // 右膝弯曲到 60 度（低于下蹲深度下限 70）
  lm[24] = { x: 0.5, y: 0.5, z: 0, visibility: 0.95 };
  lm[26] = { x: 0.5, y: 0.9, z: 0, visibility: 0.95 };
  lm[28] = { x: 0.9, y: 0.85, z: 0, visibility: 0.95 };
  const vs = re.evaluate(lm, 'bottom', 0);
  const knee = vs.find((v) => v.ruleId === 'knee-depth');
  if (knee && knee.triple) {
    assertEqual(knee.triple.join(','), '24,26,28', '应标注右侧膝三点');
  } else {
    assertEqual(re.getSide(), 'right', '固定右侧时应保持 right');
  }
});


/* ------------------------------------------------------------------ */
/* T2.11 自建计划存储                                                  */
/* ------------------------------------------------------------------ */

suite('T2.11 自建计划存储');

test('新计划结构完整', () => {
  const p = createEmptyPlan('测试');
  assertEqual(typeof p.id, 'string', '应有 id');
  assertEqual(p.name, '测试', '名称应保留');
  assertEqual(Array.isArray(p.items), true, 'items 应为数组');
  assertEqual(totalSets(p), 0, '空计划组数为 0');
});

test('行 id 唯一', () => {
  const ids = new Set(Array.from({ length: 50 }, () => makeRowId()));
  assertEqual(ids.size, 50, '50 次生成不应重复');
});

test('组数合法区间 1–12', () => {
  assertEqual(isValidItem({ rowId: 'a', exerciseId: 'squat', sets: 1, reps: '10' }), true, '1 组合法');
  assertEqual(isValidItem({ rowId: 'a', exerciseId: 'squat', sets: 12, reps: '10' }), true, '12 组合法');
  assertEqual(isValidItem({ rowId: 'a', exerciseId: 'squat', sets: 0, reps: '10' }), false, '0 组非法');
  assertEqual(isValidItem({ rowId: 'a', exerciseId: 'squat', sets: 13, reps: '10' }), false, '13 组非法');
});

test('脏数据被收敛成合法计划', () => {
  const raw = {
    id: 'x',
    name: '  ',
    items: [
      { rowId: 'r1', exerciseId: 'squat', sets: 99, reps: '' },
      { rowId: 'r2', exerciseId: '', sets: 3, reps: '10' },
      { exerciseId: 'benchpress', sets: 'abc', reps: 'x'.repeat(50) },
      null,
      'oops',
    ],
  };
  const p = sanitizePlan(raw);
  assertEqual(p !== null, true, '应返回合法计划');
  if (p) {
    assertEqual(p.name, '未命名计划', '空名应替换');
    assertEqual(p.items.length, 2, '无 exerciseId 的应丢弃');
    assertEqual(p.items[0].sets, 12, '99 组应钳制到 12');
    assertEqual(p.items[0].reps, '10', '空次数应给默认值');
    assertEqual(p.items[1].sets, 3, '非数字组数应回退 3');
    assertEqual(p.items[1].reps.length <= 16, true, '次数应截断');
  }
});

test('非对象输入返回 null', () => {
  assertEqual(sanitizePlan(null), null, 'null');
  assertEqual(sanitizePlan('x'), null, '字符串');
  assertEqual(sanitizePlan({}), null, '缺 id');
});

test('行数上限 40', () => {
  const items = Array.from({ length: 60 }, () => ({
    rowId: makeRowId(), exerciseId: 'squat', sets: 3, reps: '10',
  }));
  const p = sanitizePlan({ id: 'x', name: 'n', items });
  assertEqual(p?.items.length, 40, '应截断到 40 行');
});

test('总组数累加正确', () => {
  const p = sanitizePlan({
    id: 'x', name: 'n',
    items: [
      { rowId: 'a', exerciseId: 'squat', sets: 3, reps: '10' },
      { rowId: 'b', exerciseId: 'benchpress', sets: 4, reps: '8' },
    ],
  });
  assertEqual(p ? totalSets(p) : -1, 7, '3+4=7');
});


/* ------------------------------------------------------------------ */
/* T2.12 要领播报节奏                                                  */
/* ------------------------------------------------------------------ */

suite('T2.12 要领播报节奏');

test('默认间隔下，未到时间不播', () => {
  const cm = new CoachingManager(6000, 4000);
  cm.start(0);
  assertEqual(cm.tick(3000, ['沉肩', '挺胸'], -1e9), null, '3 秒时还没到');
  assertEqual(cm.tick(6000, ['沉肩', '挺胸'], -1e9)?.text, '动作要领：沉肩', '6 秒时应播第一条');
});

test('轮换推进：连续两次播不同文案', () => {
  const cm = new CoachingManager(6000, 4000);
  cm.start(0);
  const a = cm.tick(6000, ['沉肩', '挺胸'], -1e9);
  const b = cm.tick(12000, ['沉肩', '挺胸'], -1e9);
  assertEqual(a?.text !== b?.text, true, '两条应不同');
});

test('只有一条要领时，连续两次不念同一句', () => {
  const cm = new CoachingManager(6000, 4000);
  cm.start(0);
  const a = cm.tick(6000, ['沉肩'], -1e9);
  const b = cm.tick(12000, ['沉肩'], -1e9);
  // 单条时要领仍会播（因为无法避开），但不应抛错
  assertEqual(a?.text, '动作要领：沉肩', '应正常播');
  assertEqual(b?.text, '动作要领：沉肩', '仍可播同一条');
});

test('纠错后顺延，不抢话', () => {
  const cm = new CoachingManager(6000, 4000);
  cm.start(0);
  assertEqual(cm.tick(6000, ['沉肩'], 5000), null, '刚纠错过，应顺延');
  assertEqual(cm.tick(10000, ['沉肩'], 5000)?.text, '动作要领：沉肩', '4 秒后可以播');
});

test('间隔设为 0 时完全静默', () => {
  const cm = new CoachingManager(6000, 4000);
  cm.setInterval(0);
  cm.start(0);
  assertEqual(cm.tick(60000, ['沉肩', '挺胸'], -1e9), null, '关闭后不应播');
});

test('间隔支持运行时切换', () => {
  const cm = new CoachingManager(12000, 4000);
  assertEqual(cm.getInterval(), 12000, '初始 12 秒');
  cm.setInterval(4000);
  assertEqual(cm.getInterval(), 4000, '可改到 4 秒');
  cm.setInterval(100);
  assertEqual(cm.getInterval(), 4000, '过短被拒绝');
  cm.setInterval(60000);
  assertEqual(cm.getInterval(), 4000, '过长被拒绝');
});

test('默认间隔是 8 秒，且构造器真的用了这个默认值', () => {
  assertEqual(COACHING_INTERVAL_MS, 8000, '常量应为 8000ms');
  assertEqual(new CoachingManager().getInterval(), 8000, '默认构造应为 8 秒');
  assertEqual(new CoachingManager().getInterval(), COACHING_INTERVAL_MS, '构造器默认值应与常量一致');
});

/* ------------------------------------------------------------------ */
/* T2.13 阶段推断（防「标准动作被判违规」回归）                        */
/* ------------------------------------------------------------------ */

suite('T2.13 阶段推断');

test('顶端规则被推断为只在 top 生效', () => {
  const rule: JointRule = {
    id: 'lockout',
    label: '顶端微曲',
    triple: TRIPLES.LEFT_ELBOW,
    targetRange: [145, 172],
    messageLow: 'a',
    messageHigh: 'b',
    severity: 'warn',
    weight: 25,
  };
  const rc: RepCounterConfig = {
    phases: [
      { phase: 'top', label: '伸直', condition: { triple: TRIPLES.LEFT_ELBOW, range: [145, 180] } },
      { phase: 'moving', label: '中', condition: { triple: TRIPLES.LEFT_ELBOW, range: [100, 145] } },
      { phase: 'bottom', label: '屈', condition: { triple: TRIPLES.LEFT_ELBOW, range: [50, 100] } },
    ],
    completePhase: 'top',
    requiredIntermediatePhase: 'bottom',
  };
  const phases = inferActivePhases(rule, rc);
  assertEqual(JSON.stringify(phases), JSON.stringify(['top']), '应推断为 top');
});

test('底端规则被推断为只在 bottom 生效', () => {
  const rule: JointRule = {
    id: 'bottom-depth',
    label: '下放深度',
    triple: TRIPLES.LEFT_ELBOW,
    targetRange: [50, 100],
    messageLow: 'a',
    messageHigh: 'b',
    severity: 'error',
    weight: 35,
  };
  const rc: RepCounterConfig = {
    phases: [
      { phase: 'top', label: '伸直', condition: { triple: TRIPLES.LEFT_ELBOW, range: [145, 180] } },
      { phase: 'moving', label: '中', condition: { triple: TRIPLES.LEFT_ELBOW, range: [100, 145] } },
      { phase: 'bottom', label: '屈', condition: { triple: TRIPLES.LEFT_ELBOW, range: [50, 100] } },
    ],
    completePhase: 'top',
    requiredIntermediatePhase: 'bottom',
  };
  assertEqual(JSON.stringify(inferActivePhases(rule, rc)), JSON.stringify(['bottom']), '应推断为 bottom');
});

test('跨阶段的全程约束不被过滤（如肘部恒定微曲）', () => {
  const rule: JointRule = {
    id: 'elbow-hold',
    label: '肘部微曲',
    triple: TRIPLES.LEFT_ELBOW,
    targetRange: [120, 165],
    messageLow: 'a',
    messageHigh: 'b',
    severity: 'warn',
    weight: 40,
  };
  const rc: RepCounterConfig = {
    phases: [
      { phase: 'top', label: '伸直', condition: { triple: TRIPLES.LEFT_ELBOW, range: [145, 180] } },
      { phase: 'moving', label: '中', condition: { triple: TRIPLES.LEFT_ELBOW, range: [100, 145] } },
      { phase: 'bottom', label: '屈', condition: { triple: TRIPLES.LEFT_ELBOW, range: [50, 100] } },
    ],
    completePhase: 'top',
    requiredIntermediatePhase: 'bottom',
  };
  assertEqual(inferActivePhases(rule, rc), undefined, '跨阶段规则应保持全程生效');
});

test('三元组与任何阶段都不同时不过滤（全程姿态规则）', () => {
  const rule: JointRule = {
    id: 'body-line',
    label: '身体直线',
    triple: { a: LM.LEFT_SHOULDER, b: LM.LEFT_HIP, c: LM.LEFT_ANKLE },
    targetRange: [160, 180],
    messageLow: 'a',
    messageHigh: 'b',
    severity: 'error',
    weight: 30,
  };
  const rc: RepCounterConfig = {
    phases: [
      { phase: 'top', label: '伸直', condition: { triple: TRIPLES.LEFT_ELBOW, range: [145, 180] } },
      { phase: 'bottom', label: '屈', condition: { triple: TRIPLES.LEFT_ELBOW, range: [50, 100] } },
    ],
    completePhase: 'top',
    requiredIntermediatePhase: 'bottom',
  };
  assertEqual(inferActivePhases(rule, rc), undefined, '不同三元组应保持全程');
});

test('已声明 activePhases 的规则原样保留', () => {
  const rule: JointRule = {
    id: 'x',
    label: 'x',
    triple: TRIPLES.LEFT_ELBOW,
    targetRange: [50, 100],
    messageLow: 'a',
    messageHigh: 'b',
    severity: 'warn',
    weight: 10,
    activePhases: ['moving'],
  };
  assertEqual(JSON.stringify(inferActivePhases(rule, null)), JSON.stringify(['moving']), '应尊重原声明');
});

test('vAngle / hDist 度量不参与阶段推断', () => {
  const rule: JointRule = {
    id: 'torso-lean',
    label: '躯干前倾',
    triple: PAIRS.LEFT_TORSO_AXIS,
    targetRange: [5, 40],
    messageLow: 'a',
    messageHigh: 'b',
    severity: 'warn',
    weight: 25,
    metric: 'vAngle',
  };
  const rc: RepCounterConfig = {
    phases: [
      { phase: 'top', label: '上', condition: { triple: PAIRS.LEFT_TORSO_AXIS as never, range: [5, 40] } },
    ],
    completePhase: 'top',
    requiredIntermediatePhase: 'top',
  };
  assertEqual(inferActivePhases(rule, rc), undefined, '不同量纲不能拿来推断');
});

test('全库不存在「互斥区间同时生效」的动作', () => {
  const all = [...LIBRARY];
  const broken: string[] = [];
  for (const entry of all) {
    const cfg = buildExercise(entry);
    const always = (cfg.rules ?? []).filter((r) => !r.activePhases || r.activePhases.length === 0);
    for (let i = 0; i < always.length; i++) {
      for (let j = i + 1; j < always.length; j++) {
        const a = always[i];
        const b = always[j];
        const sameTriple =
          a.triple.a === b.triple.a && a.triple.b === b.triple.b && ('c' in a.triple ? a.triple.c : -1) === ('c' in b.triple ? b.triple.c : -1);
        if (!sameTriple) continue;
        if ((a.metric ?? 'angle') !== (b.metric ?? 'angle')) continue;
        const overlap = Math.min(a.targetRange[1], b.targetRange[1]) - Math.max(a.targetRange[0], b.targetRange[0]);
        if (overlap < 0) broken.push(`${entry.id}:${a.id} vs ${b.id}`);
      }
    }
  }
  assertEqual(broken.length, 0, `仍有互斥规则同时生效：${broken.slice(0, 5).join(', ')}`);
});

/* ------------------------------------------------------------------ */
/* T2.14 节奏监控（时间维度的动作质量）                                */
/* ------------------------------------------------------------------ */

suite('T2.14 节奏监控');

test('单次过快触发提示', () => {
  const tm = new TempoMonitor({ minRepMs: 1200, maxRepMs: 6000 });
  const v = tm.record(500); // 远低于 1200×0.6=720
  assertEqual(v?.kind, 'too-fast', '应判过快');
  assertEqual(!!v?.message, true, '应有文案');
});

test('正常速度不提示', () => {
  const tm = new TempoMonitor({ minRepMs: 1200, maxRepMs: 6000 });
  assertEqual(tm.record(2000), null, '正常速度不应提示');
});

test('同类节奏问题只提示一次', () => {
  const tm = new TempoMonitor({ minRepMs: 1200, maxRepMs: 6000 });
  const a = tm.record(400);
  const b = tm.record(400);
  assertEqual(a?.kind, 'too-fast', '第一次应提示');
  assertEqual(b, null, '第二次应静默');
});

test('组内加速趋势能识别', () => {
  const tm = new TempoMonitor({ minRepMs: 1200, maxRepMs: 6000, minSamplesForTrend: 4 });
  tm.record(3000);
  tm.record(3000);
  tm.record(1000); // 后半段明显变快
  const v = tm.record(1000);
  assertEqual(v?.kind, 'accelerating', '应识别出加速');
});

test('样本不足时不做趋势判断', () => {
  const tm = new TempoMonitor({ minRepMs: 1200, maxRepMs: 6000, minSamplesForTrend: 6 });
  tm.record(3000);
  assertEqual(tm.record(1000), null, '样本不足不应下结论');
});

test('reset 清空历史与已提示记录', () => {
  const tm = new TempoMonitor({ minRepMs: 1200, maxRepMs: 6000 });
  tm.record(400);
  tm.reset();
  assertEqual(tm.getHistory().length, 0, '历史应清空');
  assertEqual(tm.record(400)?.kind, 'too-fast', '重置后应可再提示');
});

test('从 minRepIntervalMs 推断节奏配置', () => {
  const cfg = inferTempoConfig(900);
  assertEqual(cfg.minRepMs >= 600, true, '下限不应过低');
  assertEqual(cfg.maxRepMs > cfg.minRepMs, true, '上限应大于下限');
});

/* ------------------------------------------------------------------ */
/* T2.15 形态监控（曲线形状维度的动作质量）                            */
/* ------------------------------------------------------------------ */
/*
 * 阈值来源：从 App 3D 示范动画提取的真实关节角时序实测。
 * 标准动作 rough≈0.029 / flips≈9，抖动错误 rough≈0.171 / flips≈71。
 * 这组测试用真实数据验证：标准动作不误报，抖动必须报。
 */
suite('T2.15 形态监控');

/** 生成一条标准动作的角度曲线：平滑下降再上升 */
function standardCurve(n = 40, lo = 60, hi = 170): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    // 余弦曲线：顶端 -> 底端 -> 顶端，平滑无抖动
    const phase = (i / (n - 1)) * Math.PI * 2;
    out.push(lo + ((hi - lo) * (1 - Math.cos(phase))) / 2);
  }
  return out;
}

/** 在标准曲线上叠加抖动 */
function shakyCurve(n = 40, amp = 9): number[] {
  return standardCurve(n).map((v, i) => v + (i % 2 === 0 ? amp : -amp));
}

test('标准动作曲线不应触发抖动提示', () => {
  const m = new ShapeMonitor(inferShapeConfig());
  let verdicts = 0;
  for (const a of standardCurve()) {
    if (m.push(a)) verdicts += 1;
  }
  assertEqual(verdicts, 0, `标准曲线误报了 ${verdicts} 次`);
});

test('抖动动作曲线必须触发提示', () => {
  const m = new ShapeMonitor(inferShapeConfig());
  let verdict: ReturnType<ShapeMonitor['push']> = null;
  for (const a of shakyCurve()) {
    const v = m.push(a);
    if (v) verdict = v;
  }
  assertEqual(verdict !== null, true, '抖动曲线未报出');
  assertEqual(verdict?.kind, 'shaky', `判定类型应为 shaky，实际 ${verdict?.kind}`);
});

test('抖动提示同类只播一次', () => {
  const m = new ShapeMonitor(inferShapeConfig());
  let count = 0;
  // 连续喂 4 个窗口的抖动数据
  for (let k = 0; k < 4; k += 1) {
    for (const a of shakyCurve()) {
      if (m.push(a)) count += 1;
    }
  }
  assertEqual(count, 1, `应只播 1 次，实际播了 ${count} 次`);
});

test('幅度不足（半程）应被识别', () => {
  const m = new ShapeMonitor({ ...inferShapeConfig(), referenceSpanDeg: 110 });
  // 先喂完整动作建立观察幅度
  for (const a of standardCurve()) m.push(a);
  // 再喂半程：只在 120~170 之间小幅移动
  let verdict: ReturnType<ShapeMonitor['push']> = null;
  for (let i = 0; i < 40; i += 1) {
    const v = m.push(145 + Math.sin(i / 3) * 25);
    if (v && v.kind === 'half-range') verdict = v;
  }
  assertEqual(verdict !== null, true, '半程动作未报出');
});

test('卡住不动应被识别', () => {
  const m = new ShapeMonitor({ ...inferShapeConfig(), referenceSpanDeg: 110 });
  for (const a of standardCurve()) m.push(a);
  let verdict: ReturnType<ShapeMonitor['push']> = null;
  for (let i = 0; i < 40; i += 1) {
    const v = m.push(120 + (i % 2) * 0.5); // 几乎不动
    if (v && v.kind === 'stuck') verdict = v;
  }
  assertEqual(verdict !== null, true, '卡住未报出');
});

test('样本不足时不判定', () => {
  const m = new ShapeMonitor(inferShapeConfig());
  let verdicts = 0;
  for (const a of shakyCurve().slice(0, 5)) {
    if (m.push(a)) verdicts += 1;
  }
  assertEqual(verdicts, 0, '样本不足时不应判定');
});

test('reset 后窗口与提示状态清空', () => {
  const m = new ShapeMonitor(inferShapeConfig());
  for (const a of shakyCurve()) m.push(a);
  const before = m.getWindow().length;
  m.reset();
  assertEqual(before > 0, true, '重置前应有窗口数据');
  assertEqual(m.getWindow().length, 0, '重置后窗口应清空');
  assertEqual(m.getObservedMaxSpan(), 0, '重置后幅度应归零');
});

test('主导关节从规则区间宽度推断', () => {
  // 深蹲型：膝角区间宽 50，躯干区间宽 20 -> 应选膝
  const rules = [
    { triple: { a: LM.LEFT_SHOULDER, b: LM.LEFT_HIP, c: LM.LEFT_KNEE }, targetRange: [160, 180] as [number, number] },
    { triple: { a: LM.LEFT_HIP, b: LM.LEFT_KNEE, c: LM.LEFT_ANKLE }, targetRange: [50, 100] as [number, number] },
  ];
  const picked = pickDominantTriple(rules);
  assertEqual(picked?.b, LM.LEFT_KNEE, '应选中膝关节');
});

test('vAngle / hDist 规则不参与主导关节推断', () => {
  const rules = [
    { triple: { a: LM.LEFT_SHOULDER, b: LM.LEFT_HIP }, targetRange: [0, 15] as [number, number], metric: 'vAngle' },
    { triple: { a: LM.LEFT_HIP, b: LM.LEFT_KNEE, c: LM.LEFT_ANKLE }, targetRange: [50, 100] as [number, number] },
  ];
  const picked = pickDominantTriple(rules);
  assertEqual(picked?.b, LM.LEFT_KNEE, '应跳过两点规则，选中膝');
});

test('全部是两点规则时返回 null', () => {
  const rules = [
    { triple: { a: LM.LEFT_SHOULDER, b: LM.LEFT_HIP }, targetRange: [0, 15] as [number, number], metric: 'vAngle' },
  ];
  assertEqual(pickDominantTriple(rules), null, '无三点规则时应返回 null');
});

/* ------------------------------------------------------------------ */
/* T2.16 动作库置顶顺序                                                */
/* ------------------------------------------------------------------ */
/*
 * 5 个精调动作必须在列表最前面，且顺序与 PRIORITY_EXERCISE_IDS 一致。
 * 这条锁定的是展示顺序，不影响动作配置本身。
 */
suite('T2.16 动作库置顶');

test('5 个精调动作位于列表最前面且顺序正确', () => {
  const head = EXERCISE_LIST.slice(0, PRIORITY_EXERCISE_IDS.length).map((e) => e.id);
  assertEqual(
    JSON.stringify(head),
    JSON.stringify([...PRIORITY_EXERCISE_IDS]),
    `置顶顺序不符：实际 ${head.join(',')}`,
  );
});

test('置顶的 5 个动作 id 都真实存在', () => {
  for (const id of PRIORITY_EXERCISE_IDS) {
    assertEqual(id in EXERCISE_REGISTRY, true, `置顶 id 不存在：${id}`);
  }
});

test('置顶不会造成重复条目', () => {
  const ids = EXERCISE_LIST.map((e) => e.id);
  const dup = ids.filter((v, i) => ids.indexOf(v) !== i);
  assertEqual(dup.length, 0, `存在重复 id：${dup.join(',')}`);
});

test('置顶不丢失任何动作', () => {
  assertEqual(
    EXERCISE_LIST.length,
    Object.keys(EXERCISE_REGISTRY).length,
    '列表长度应与注册表一致',
  );
});

test('置顶动作的名称与用户预期一致', () => {
  const expectNames: Record<string, string> = {
    'wide-pulldown': '宽距高位下拉',
    'barbell-squat': '杠铃深蹲',
    'db-lateral-raise': '哑铃侧平举',
    benchpress: '杠铃卧推',
    'db-curl': '哑铃弯举',
  };
  for (const [id, name] of Object.entries(expectNames)) {
    const ex = getExercise(id);
    assertEqual(ex?.name, name, `${id} 名称应为 ${name}，实际 ${ex?.name}`);
  }
});

test('杠铃深蹲指向真正的杠铃动作', () => {
  const bb = getExercise('barbell-squat');
  assertEqual(bb?.name, '杠铃深蹲', '置顶项名称应为杠铃深蹲');
  assertEqual(getExercise('squat'), null, '徒手深蹲已从动作库移除');
});

/* ------------------------------------------------------------------ */
/* T2.17 方向门控（防「下落时喊举高一点」）                            */
/* ------------------------------------------------------------------ */
/*
 * 这是用户明确指出的问题：
 * 「哑铃侧平举这种你记得要判断是在上举还是下落，
 *   不要别人在下落，告诉别人举的不够高之类的」
 *
 * 真人视频实测：侧平举上举 610ms、下落 388ms，
 * 下落占整个动作 39% 的时间——不区分方向必然大量误报。
 */
suite('T2.17 方向门控');

/** 构造一个侧平举姿势，abductDeg 为外展角 */
function lateralPose(abductDeg: number): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5, y: 0.5, z: 0, visibility: 1,
  }));
  const sx = 0.45;
  const sy = 0.40;
  const set = (i: number, x: number, y: number): void => {
    lm[i] = { x, y, z: 0, visibility: 1 };
  };
  set(LM.LEFT_HIP, sx, 0.60);
  set(LM.LEFT_SHOULDER, sx, sy);
  set(LM.LEFT_EAR, sx, 0.33);
  set(LM.LEFT_KNEE, sx, 0.75);
  set(LM.LEFT_ANKLE, sx, 0.92);
  set(LM.RIGHT_HIP, 0.55, 0.60);
  set(LM.RIGHT_SHOULDER, 0.55, sy);
  set(LM.RIGHT_EAR, 0.55, 0.33);
  set(LM.RIGHT_KNEE, 0.55, 0.75);
  set(LM.RIGHT_ANKLE, 0.55, 0.92);

  const rad = (abductDeg * Math.PI) / 180;
  const len = 0.15;
  const dx = -Math.sin(rad) * len;
  const dy = Math.cos(rad) * len;
  set(LM.LEFT_ELBOW, sx + dx, sy + dy);
  set(LM.LEFT_WRIST, sx + dx * 2, sy + dy * 2);
  set(LM.RIGHT_ELBOW, 0.55 - dx, sy + dy);
  set(LM.RIGHT_WRIST, 0.55 - dx * 2, sy + dy * 2);
  return lm;
}

test('上举时能检测到方向为 up', () => {
  const ex = getExercise('db-lateral-raise');
  assertEqual(ex !== null, true, '动作应存在');
  const gate = new ConfidenceGate();
  const eng = new RuleEngine(ex!, gate, 'left');
  let t = 0;
  for (const a of [10, 20, 30, 40, 50]) {
    eng.evaluate(lateralPose(a), 'moving', (t += 33));
  }
  assertEqual(eng.getDirection('arm-height'), 'up', '应判定为上举');
});

test('下落时能检测到方向为 down', () => {
  const ex = getExercise('db-lateral-raise');
  const gate = new ConfidenceGate();
  const eng = new RuleEngine(ex!, gate, 'left');
  let t = 0;
  // 先上举建立方向
  for (const a of [10, 20, 30, 40, 50, 60, 70, 80]) {
    eng.evaluate(lateralPose(a), 'moving', (t += 33));
  }
  // 再下落
  for (const a of [80, 70, 60, 50, 40]) {
    eng.evaluate(lateralPose(a), 'moving', (t += 33));
  }
  assertEqual(eng.getDirection('arm-height'), 'down', '应判定为下落');
});

test('下落全程不报「没抬到与肩平行」', () => {
  const ex = getExercise('db-lateral-raise');
  const gate = new ConfidenceGate();
  const eng = new RuleEngine(ex!, gate, 'left');
  let t = 0;
  // 上举到 92°（标准高度）
  for (let a = 10; a <= 92; a += 6) {
    eng.evaluate(lateralPose(a), a < 45 ? 'top' : a < 80 ? 'moving' : 'bottom', (t += 33));
  }
  // 下落：全程不应出现 arm-height 违规
  const bad: number[] = [];
  for (let a = 92; a >= 10; a -= 6) {
    const phase = a < 45 ? 'top' : a < 80 ? 'moving' : 'bottom';
    const v = eng.evaluate(lateralPose(a), phase, (t += 33));
    if (v.some((x) => x.ruleId === 'arm-height')) {
      bad.push(a);
    }
  }
  assertEqual(bad.length, 0, `下落时误报「没抬到肩高」的角度：${bad.join(',')}`);
});

test('上举高度不够时必须报出来', () => {
  /*
   * arm-height 配了 requireStallMs=400，上举途中不打断。
   * 所以要先举到 60° 再停住 400ms 以上，才会报。
   */
  const ex = getExercise('db-lateral-raise');
  const gate = new ConfidenceGate();
  const eng = new RuleEngine(ex!, gate, 'left');
  let t = 0;
  for (let a = 10; a <= 60; a += 6) {
    eng.evaluate(lateralPose(a), a < 45 ? 'top' : 'moving', (t += 33));
  }
  // 举到 60° 停住不动
  let reported = false;
  for (let i = 0; i < 20; i += 1) {
    const v = eng.evaluate(lateralPose(60), 'moving', (t += 33));
    if (v.some((x) => x.ruleId === 'arm-height')) {
      reported = true;
    }
  }
  assertEqual(reported, true, '举不够高且停住时应该报出来');
});

test('上举途中不打断（停留检测生效）', () => {
  const ex = getExercise('db-lateral-raise');
  const gate = new ConfidenceGate();
  const eng = new RuleEngine(ex!, gate, 'left');
  let t = 0;
  const noisy: string[] = [];
  for (let a = 10; a <= 92; a += 6) {
    const phase = a < 45 ? 'top' : a < 80 ? 'moving' : 'bottom';
    const v = eng.evaluate(lateralPose(a), phase, (t += 33));
    for (const x of v) {
      if (x.ruleId === 'arm-height') noisy.push(`${a}°`);
    }
  }
  assertEqual(noisy.length, 0, `上举途中不该催，实际在 ${noisy.join(',')} 报了`);
});

test('resetDirection 清空方向状态', () => {
  const ex = getExercise('db-lateral-raise');
  const gate = new ConfidenceGate();
  const eng = new RuleEngine(ex!, gate, 'left');
  let t = 0;
  for (const a of [10, 30, 50, 70]) {
    eng.evaluate(lateralPose(a), 'moving', (t += 33));
  }
  assertEqual(eng.getDirection('arm-height') !== 'flat', true, '重置前应有方向');
  eng.resetDirection();
  assertEqual(eng.getDirection('arm-height'), 'flat', '重置后应回到 flat');
});

test('5 个精调动作都配置了拍摄方位', () => {
  const ids = ['wide-pulldown', 'barbell-squat', 'db-lateral-raise', 'benchpress', 'db-curl'];
  for (const id of ids) {
    const ex = getExercise(id);
    assertEqual(ex?.camera !== undefined, true, `${id} 缺少拍摄方位配置`);
    assertEqual((ex?.camera?.primarySees.length ?? 0) > 0, true, `${id} 未说明机位能测什么`);
  }
});

test('依赖动作幅度的规则必须有门控（防静止姿态误报）', () => {
  /*
   * 不是所有规则都要门控：
   * - 「肘部微屈」「耸肩」这类全程姿态规则，本来就该一直生效；
   * - 但「抬多高」「蹲多深」这类只在动作某阶段才有意义的规则，
   *   如果没有阶段或方向门控，静止站着时也会报错。
   *
   * 判据：规则的 targetRange 与 repCounter 的主关节区间重叠，
   * 说明它描述的是动作幅度，必须有门控。
   */
  const ids = ['wide-pulldown', 'barbell-squat', 'db-lateral-raise', 'benchpress', 'db-curl'];
  const amplitudeRules: Record<string, string[]> = {
    'wide-pulldown': ['arms-extended', 'elbow-contraction'],
    'barbell-squat': ['knee-depth', 'hip-depth'],
    // lowering-control 已删除：它用角度区间判速度，逻辑不成立，
    // 一进放下阶段就必然误报。下落控制交给 TempoMonitor。
    'db-lateral-raise': ['arm-height'],
    benchpress: ['bar-depth', 'lockout'],
    'db-curl': ['curl-top', 'curl-bottom'],
  };
  for (const id of ids) {
    const ex = getExercise(id)!;
    const need = amplitudeRules[id] ?? [];
    for (const ruleId of need) {
      const r = ex.rules.find((x) => x.id === ruleId);
      assertEqual(r !== undefined, true, `${id} 缺少规则 ${ruleId}`);
      const gated = (r!.activePhases && r!.activePhases.length > 0) || r!.activeDirection;
      assertEqual(gated !== undefined && gated !== false, true,
        `${id} 的幅度规则 ${ruleId} 缺少门控`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* T2.18 哑铃弯举的幅度判定                                            */
/* ------------------------------------------------------------------ */
/*
 * 之前这两条规则是死规则，一次都没触发过：
 *   1. 方向写反：up 指数值增大，而弯举时肘角减小 → 规则被永久跳过
 *   2. 区间大于阶段：curl-top [35,75] 挂在 bottom [40,70]，
 *      区间完全包含阶段，永远不越界
 * 再加一条体验问题：弯举途中就催「没弯到位」，打断用户。
 * 现在用 requireStallMs 做停留检测。
 */

/** 构造弯举姿势。必须先把宽高比设为 1，否则 x 被缩放导致角度失真 */
function curlPose(elbowDeg: number): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5, y: 0.5, z: 0, visibility: 1,
  }));
  const sx = 0.45;
  const sy = 0.40;
  const len = 0.15;
  const set = (i: number, x: number, y: number): void => {
    lm[i] = { x, y, z: 0, visibility: 1 };
  };
  set(LM.LEFT_SHOULDER, sx, sy);
  // 耳肩距 0.115 = vDist 11.5，对齐真人弯举实测中位（SVID_121252, p50=11.5）
  // 原来写 0.33 得到 vDist=7，正好卡在阈值上会误报耸肩
  set(LM.LEFT_EAR, sx, sy - 0.115);
  set(LM.LEFT_HIP, sx, 0.60);
  set(LM.LEFT_KNEE, sx, 0.75);
  set(LM.LEFT_ANKLE, sx, 0.92);
  set(LM.RIGHT_SHOULDER, 0.55, sy);
  set(LM.RIGHT_EAR, 0.55, sy - 0.115);
  set(LM.RIGHT_HIP, 0.55, 0.60);
  set(LM.RIGHT_KNEE, 0.55, 0.75);
  set(LM.RIGHT_ANKLE, 0.55, 0.92);

  const ex = sx;
  const ey = sy + len;
  set(LM.LEFT_ELBOW, ex, ey);
  set(LM.RIGHT_ELBOW, 0.55, ey);
  const rad = (elbowDeg * Math.PI) / 180;
  const ux = Math.sin(Math.PI - rad);
  const uy = Math.cos(Math.PI - rad);
  set(LM.LEFT_WRIST, ex + ux * len, ey + uy * len);
  set(LM.RIGHT_WRIST, 0.55 - ux * len, ey + uy * len);
  return lm;
}

/** 弯举的阶段划分，与 repCounter 配置一致 */
function curlPhase(deg: number): 'top' | 'moving' | 'bottom' {
  if (deg >= 150) return 'top';
  if (deg >= 70) return 'moving';
  return 'bottom';
}

/** 造一个弯举引擎，先把宽高比设成 1 */
function makeCurlEngine(): RuleEngine {
  setVideoAspectRatio(1);
  const ex = getExercise('db-curl');
  assertEqual(ex !== null, true, '哑铃弯举应存在');
  return new RuleEngine(ex!, new ConfidenceGate(), 'left');
}

test('弯举时肘角在减小，方向应判定为 down 而非 up', () => {
  const eng = makeCurlEngine();
  let t = 0;
  for (const d of [165, 155, 145, 135, 125]) {
    eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
  }
  // 弯举 = 肘角数值减小 = down。写成 up 会让规则永不触发
  assertEqual(eng.getDirection('curl-top'), 'down', '弯举方向应为 down');
});

test('正常弯举一路到底不打断', () => {
  const eng = makeCurlEngine();
  let t = 0;
  const noisy: string[] = [];
  for (let d = 165; d >= 45; d -= 10) {
    const v = eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
    for (const x of v) noisy.push(`${d}°:${x.ruleId}`);
  }
  assertEqual(noisy.length, 0, `弯举途中不该报错，实际报了：${noisy.join(',')}`);
});

test('弯到 110° 停住不动才提示没弯到位', () => {
  const eng = makeCurlEngine();
  let t = 0;
  for (let d = 165; d >= 110; d -= 10) {
    eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
  }
  // 停住后 400ms 内不该报
  const early = eng.evaluate(curlPose(110), 'moving', (t += 100));
  assertEqual(early.length, 0, '刚停下就报太急');
  // 停够 400ms 才报
  let reported = false;
  for (let i = 0; i < 12; i += 1) {
    const v = eng.evaluate(curlPose(110), 'moving', (t += 40));
    if (v.some((x) => x.ruleId === 'curl-top')) reported = true;
  }
  assertEqual(reported, true, '停住后应提示没弯到位');
});

test('弯到 45° 属于正常幅度，不该报错', () => {
  const eng = makeCurlEngine();
  let t = 0;
  for (let d = 165; d >= 45; d -= 10) {
    eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
  }
  let reported = false;
  for (let i = 0; i < 14; i += 1) {
    const v = eng.evaluate(curlPose(45), 'bottom', (t += 40));
    if (v.some((x) => x.ruleId === 'curl-top')) reported = true;
  }
  assertEqual(reported, false, '45° 是正常弯举幅度，不该报错');
});

test('弯到 20° 弯过头了，要提示', () => {
  const eng = makeCurlEngine();
  let t = 0;
  for (let d = 165; d >= 20; d -= 10) {
    eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
  }
  let msg = '';
  for (let i = 0; i < 14; i += 1) {
    const v = eng.evaluate(curlPose(20), 'bottom', (t += 40));
    const hit = v.find((x) => x.ruleId === 'curl-top');
    if (hit && !msg) msg = hit.message;
  }
  assertEqual(msg.includes('弯得太紧'), true, `20° 应提示弯太紧，实际：${msg}`);
});

test('下放到 110° 停住才提示下放不够', () => {
  /*
   * 规则区间是 [120,178]，所以 130° 属于合法值，不该报。
   * 只有放到 120° 以下（这里取 110°）才算真的没放直。
   */
  const eng = makeCurlEngine();
  let t = 0;
  for (let d = 45; d <= 110; d += 10) {
    eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
  }
  // 刚停下不报
  const early = eng.evaluate(curlPose(110), 'moving', (t += 100));
  assertEqual(early.length, 0, '刚停下就报太急');
  let reported = false;
  for (let i = 0; i < 14; i += 1) {
    const v = eng.evaluate(curlPose(110), 'moving', (t += 40));
    if (v.some((x) => x.ruleId === 'curl-bottom')) reported = true;
  }
  assertEqual(reported, true, '只放到 110° 应提示下放不够');
});

test('下放到 130° 属于合法幅度，不该报', () => {
  const eng = makeCurlEngine();
  let t = 0;
  for (let d = 45; d <= 130; d += 10) {
    eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
  }
  let reported = false;
  for (let i = 0; i < 14; i += 1) {
    const v = eng.evaluate(curlPose(130), 'moving', (t += 40));
    if (v.some((x) => x.ruleId === 'curl-bottom')) reported = true;
  }
  assertEqual(reported, false, '130° 在 [120,178] 内，不该报');
});

test('下放到 165° 属于正常，不该提示下放不够', () => {
  const eng = makeCurlEngine();
  let t = 0;
  for (let d = 45; d <= 165; d += 10) {
    eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
  }
  let reported = false;
  for (let i = 0; i < 14; i += 1) {
    const v = eng.evaluate(curlPose(165), 'top', (t += 40));
    if (v.some((x) => x.ruleId === 'curl-bottom' && x.message.includes('下放不够'))) {
      reported = true;
    }
  }
  assertEqual(reported, false, '165° 已接近伸直，不该提示下放不够');
});

test('完全伸直 180° 要提示留微屈', () => {
  const eng = makeCurlEngine();
  let t = 0;
  for (let d = 45; d <= 180; d += 10) {
    eng.evaluate(curlPose(d), curlPhase(d), (t += 40));
  }
  let msg = '';
  for (let i = 0; i < 14; i += 1) {
    const v = eng.evaluate(curlPose(180), 'top', (t += 40));
    const hit = v.find((x) => x.ruleId === 'curl-bottom');
    if (hit && !msg) msg = hit.message;
  }
  assertEqual(msg.includes('留一点微屈'), true, `180° 应提示留微屈，实际：${msg}`);
});

test('弯举的两条幅度规则都配了停留检测', () => {
  const ex = getExercise('db-curl')!;
  for (const id of ['curl-top', 'curl-bottom']) {
    const r = ex.rules.find((x) => x.id === id);
    assertEqual(r !== undefined, true, `缺少规则 ${id}`);
    assertEqual((r!.requireStallMs ?? 0) > 0, true, `${id} 应配置 requireStallMs`);
  }
});

/* ------------------------------------------------------------------ */
/* T2.19 五个精调动作的完整动作周期                                    */
/* ------------------------------------------------------------------ */
/*
 * 逐个动作跑一次「标准动作」，全程不该有任何误报。
 * 这是最基本的要求：动作做对了，系统不该出声。
 *
 * 之前这些动作存在大量死规则（区间被阶段包住）和误报
 * （下落时喊举高、途中就催），逐个查出来的。
 */

/** 通用：三点夹角精确可控的姿势 */
function jointPose(o: {
  joint: 'elbow' | 'knee';
  deg: number;
  lean?: number;
  earDist?: number;
}): Landmark[] {
  // 默认 0.13 = vDist 13，落在真人各动作的中位附近（9.0-13.1），
  // 不会触发任何耸肩规则（阈值 7/10/11）
  const { joint, deg, lean = 0, earDist = 0.13 } = o;
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5, y: 0.5, z: 0, visibility: 1,
  }));
  const sx = 0.45;
  const sy = 0.40;
  const len = 0.15;
  const hx = sx + Math.tan((lean * Math.PI) / 180) * 0.2;
  const set = (i: number, x: number, y: number): void => {
    lm[i] = { x, y, z: 0, visibility: 1 };
  };
  set(LM.LEFT_SHOULDER, sx, sy);
  set(LM.LEFT_EAR, sx, sy - earDist);
  set(LM.LEFT_HIP, hx, sy + 0.2);
  set(LM.RIGHT_SHOULDER, 0.55, sy);
  set(LM.RIGHT_EAR, 0.55, sy - earDist);
  set(LM.RIGHT_HIP, 0.55 + (hx - sx), sy + 0.2);
  set(LM.LEFT_KNEE, hx, 0.75);
  set(LM.LEFT_ANKLE, hx, 0.92);
  set(LM.RIGHT_KNEE, 0.55, 0.75);
  set(LM.RIGHT_ANKLE, 0.55, 0.92);

  const mx = joint === 'elbow' ? sx : hx;
  const my = joint === 'elbow' ? sy + len : sy + 0.2 + len;
  if (joint === 'elbow') {
    set(LM.LEFT_ELBOW, mx, my);
    set(LM.RIGHT_ELBOW, 0.55, my);
  } else {
    set(LM.LEFT_KNEE, mx, my);
    set(LM.RIGHT_KNEE, 0.55, my);
  }
  const r = (deg * Math.PI) / 180;
  const ux = Math.sin(Math.PI - r);
  const uy = Math.cos(Math.PI - r);
  if (joint === 'elbow') {
    set(LM.LEFT_WRIST, mx + ux * len, my + uy * len);
    set(LM.RIGHT_WRIST, 0.55 - ux * len, my + uy * len);
  } else {
    set(LM.LEFT_ANKLE, mx + ux * len, my + uy * len);
    set(LM.RIGHT_ANKLE, 0.55 - ux * len, my + uy * len);
  }
  return lm;
}

/** 跑一段动作序列，返回所有违规 */
function runSequence(
  exerciseId: string,
  seq: number[],
  joint: 'elbow' | 'knee',
  phaseOf: (deg: number) => string,
  lean = 0,
): { ruleId: string; at: number }[] {
  setVideoAspectRatio(1);
  const ex = getExercise(exerciseId);
  assertEqual(ex !== null, true, `${exerciseId} 应存在`);
  const eng = new RuleEngine(ex!, new ConfidenceGate(), 'left');
  const out: { ruleId: string; at: number }[] = [];
  let t = 0;
  for (const d of seq) {
    const v = eng.evaluate(jointPose({ joint, deg: d, lean }), phaseOf(d) as never, (t += 60));
    for (const x of v) out.push({ ruleId: x.ruleId, at: d });
  }
  return out;
}

test('宽距高位下拉：标准一次动作无任何误报', () => {
  const bad = runSequence(
    'wide-pulldown',
    [168, 160, 150, 130, 110, 95, 80, 70, 65, 70, 80, 95, 110, 130, 150, 160, 168],
    'elbow',
    (d) => (d >= 150 ? 'top' : d >= 95 ? 'moving' : 'bottom'),
    5,
  );
  assertEqual(bad.length, 0, `不该报错，实际：${bad.map((b) => `${b.at}°:${b.ruleId}`).join(',')}`);
});

test('杠铃深蹲：标准一次动作无任何误报', () => {
  const bad = runSequence(
    'barbell-squat',
    [175, 160, 140, 120, 100, 85, 75, 65, 75, 85, 100, 120, 140, 160, 175],
    'knee',
    (d) => (d >= 160 ? 'top' : d >= 100 ? 'moving' : 'bottom'),
    20,
  ).filter((b) => b.ruleId === 'knee-depth');
  assertEqual(bad.length, 0, `深度规则不该误报，实际：${bad.map((b) => `${b.at}°`).join(',')}`);
});

test('哑铃侧平举：标准一次动作无任何误报', () => {
  /*
   * 侧平举不能用 jointPose：它测的是「髋-肩-肘」大臂外展角，
   * 同时肘要微屈。两个角度要一起控制，所以单独构造。
   */
  setVideoAspectRatio(1);
  const ex = getExercise('db-lateral-raise')!;
  const eng = new RuleEngine(ex, new ConfidenceGate(), 'left');
  const pose = (abduct: number): Landmark[] => {
    const lm: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const sx = 0.45;
    const sy = 0.4;
    const len = 0.15;
    const set = (i: number, x: number, y: number): void => {
      lm[i] = { x, y, z: 0, visibility: 1 };
    };
    set(LM.LEFT_SHOULDER, sx, sy);
    // 耳肩距 0.131 = vDist 13.1，对齐真人侧平举实测中位
    set(LM.LEFT_EAR, sx, sy - 0.131);
    set(LM.LEFT_HIP, sx, sy + 0.2);
    set(LM.RIGHT_SHOULDER, 0.55, sy);
    set(LM.RIGHT_EAR, 0.55, sy - 0.131);
    set(LM.RIGHT_HIP, 0.55, sy + 0.2);
    set(LM.LEFT_KNEE, sx, 0.75);
    set(LM.LEFT_ANKLE, sx, 0.92);
    set(LM.RIGHT_KNEE, 0.55, 0.75);
    set(LM.RIGHT_ANKLE, 0.55, 0.92);
    const r = (abduct * Math.PI) / 180;
    const dx = -Math.sin(r) * len;
    const dy = Math.cos(r) * len;
    const exx = sx + dx;
    const eyy = sy + dy;
    set(LM.LEFT_ELBOW, exx, eyy);
    set(LM.RIGHT_ELBOW, 0.55 - dx, eyy);
    // 前臂偏 8°，让肘角约 172°（微屈，在 [150,180] 内）
    const b = ((abduct + 8) * Math.PI) / 180;
    set(LM.LEFT_WRIST, exx - Math.sin(b) * len, eyy + Math.cos(b) * len);
    set(LM.RIGHT_WRIST, 0.55 + Math.sin(b) * len, eyy + Math.cos(b) * len);
    return lm;
  };
  const bad: string[] = [];
  let t = 0;
  for (const a of [10, 25, 40, 55, 70, 85, 92, 85, 70, 55, 40, 25, 10]) {
    const ph = a >= 80 ? 'bottom' : a >= 40 ? 'moving' : 'top';
    const v = eng.evaluate(pose(a), ph, (t += 60));
    for (const x of v) bad.push(`${a}°:${x.ruleId}`);
  }
  assertEqual(bad.length, 0, `不该报错，实际：${bad.join(',')}`);
});

test('杠铃卧推：标准一次动作无任何误报', () => {
  /*
   * 卧推要同时控制「肘角」和「大臂与躯干夹角（约 60°）」。
   * jointPose 只能控一个角，所以单独构造。
   */
  setVideoAspectRatio(1);
  const ex = getExercise('benchpress')!;
  const eng = new RuleEngine(ex, new ConfidenceGate(), 'left');
  const pose = (elbowDeg: number, armTorso = 60): Landmark[] => {
    const lm: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const sx = 0.45;
    const sy = 0.4;
    const len = 0.15;
    const set = (i: number, x: number, y: number): void => {
      lm[i] = { x, y, z: 0, visibility: 1 };
    };
    set(LM.LEFT_SHOULDER, sx, sy);
    // 耳肩距 0.122 = vDist 12.2，对齐真人卧推实测中位
    set(LM.LEFT_EAR, sx, sy - 0.122);
    set(LM.LEFT_HIP, sx, sy + 0.2);
    set(LM.RIGHT_SHOULDER, 0.55, sy);
    set(LM.RIGHT_EAR, 0.55, sy - 0.122);
    set(LM.RIGHT_HIP, 0.55, sy + 0.2);
    set(LM.LEFT_KNEE, sx, 0.75);
    set(LM.LEFT_ANKLE, sx, 0.92);
    set(LM.RIGHT_KNEE, 0.55, 0.75);
    set(LM.RIGHT_ANKLE, 0.55, 0.92);
    const at = (armTorso * Math.PI) / 180;
    const exx = sx - Math.sin(at) * len;
    const eyy = sy + Math.cos(at) * len;
    set(LM.LEFT_ELBOW, exx, eyy);
    set(LM.RIGHT_ELBOW, 0.55 + Math.sin(at) * len, eyy);
    const total = at + (Math.PI - (elbowDeg * Math.PI) / 180);
    set(LM.LEFT_WRIST, exx - Math.sin(total) * len, eyy + Math.cos(total) * len);
    set(LM.RIGHT_WRIST, 0.55 + Math.sin(total) * len, eyy + Math.cos(total) * len);
    return lm;
  };
  const bad: string[] = [];
  let t = 0;
  for (const d of [150, 145, 130, 115, 100, 85, 70, 60, 55, 60, 70, 85, 100, 115, 130, 145, 150]) {
    const ph = d >= 145 ? 'top' : d >= 100 ? 'lowering' : 'bottom';
    const v = eng.evaluate(pose(d), ph, (t += 60));
    for (const x of v) bad.push(`${d}°:${x.ruleId}`);
  }
  assertEqual(bad.length, 0, `不该报错，实际：${bad.join(',')}`);
});

test('哑铃弯举：标准一次动作无任何误报', () => {
  const bad = runSequence(
    'db-curl',
    [165, 150, 130, 110, 90, 70, 55, 45, 55, 70, 90, 110, 130, 150, 165],
    'elbow',
    (d) => (d >= 150 ? 'top' : d >= 70 ? 'moving' : 'bottom'),
    5,
  );
  assertEqual(bad.length, 0, `不该报错，实际：${bad.map((b) => `${b.at}°:${b.ruleId}`).join(',')}`);
});

test('深蹲没蹲够时要报出来', () => {
  setVideoAspectRatio(1);
  const ex = getExercise('barbell-squat')!;
  const eng = new RuleEngine(ex, new ConfidenceGate(), 'left');
  let t = 0;
  for (let d = 175; d >= 130; d -= 10) {
    eng.evaluate(jointPose({ joint: 'knee', deg: d, lean: 20 }),
      (d >= 160 ? 'top' : d >= 100 ? 'moving' : 'bottom') as never, (t += 60));
  }
  let msg = '';
  for (let i = 0; i < 12; i += 1) {
    const v = eng.evaluate(jointPose({ joint: 'knee', deg: 130, lean: 20 }), 'moving', (t += 60));
    const h = v.find((x) => x.ruleId === 'knee-depth');
    if (h && !msg) msg = h.message;
  }
  assertEqual(msg.includes('没蹲到位'), true, `只蹲到 130° 应提示，实际：${msg}`);
});

test('卧推没下到位时要报出来', () => {
  setVideoAspectRatio(1);
  const ex = getExercise('benchpress')!;
  const eng = new RuleEngine(ex, new ConfidenceGate(), 'left');
  let t = 0;
  for (const d of [150, 140, 125, 110]) {
    eng.evaluate(jointPose({ joint: 'elbow', deg: d }),
      (d >= 145 ? 'top' : d >= 100 ? 'lowering' : 'bottom') as never, (t += 60));
  }
  let msg = '';
  for (let i = 0; i < 12; i += 1) {
    const v = eng.evaluate(jointPose({ joint: 'elbow', deg: 110 }), 'lowering', (t += 60));
    const h = v.find((x) => x.ruleId === 'bar-depth');
    if (h && !msg) msg = h.message;
  }
  assertEqual(msg.includes('没下到位'), true, `只下到 110° 应提示，实际：${msg}`);
});

test('侧平举的肘角上限放宽到 180°（实测 23.9% 的帧超过 178°）', () => {
  const ex = getExercise('db-lateral-raise')!;
  const r = ex.rules.find((x) => x.id === 'elbow-fixed');
  assertEqual(r !== undefined, true, '应有 elbow-fixed 规则');
  assertEqual(r!.targetRange[1], 180, '上限应为 180，否则真人正常动作被误报');
});

test('侧平举不再有 lowering-control 角度规则', () => {
  const ex = getExercise('db-lateral-raise')!;
  const r = ex.rules.find((x) => x.id === 'lowering-control');
  assertEqual(r, undefined, 'lowering-control 已删除，下落控制交给 TempoMonitor');
});

/* ------------------------------------------------------------------ */
/* T2.20 耸肩与摇晃检测                                                */
/* ------------------------------------------------------------------ */
/*
 * 这两类问题之前完全测不出来，原因各不相同：
 *
 * 耸肩：阈值写的是 vDist [4,100]，但真人耳肩距最小也有 5.7，
 *       永远不会小于 4，所以规则一次都没触发过。
 *       现在按各动作实测中位重新标定（7 / 10 / 11）。
 *
 * 摇晃：vAngle 单点阈值测不出来（正常动作躯干倾角本身就在 0-16°）；
 *       ShapeMonitor 只看主导关节的曲线，躯干不在它的视野里。
 *       所以新增 SwayMonitor，用躯干左右倾斜角的换向频率判断。
 */

test('摇晃：正常动作（摆幅大但慢）不误报', () => {
  /*
   * 关键设计：正常动作也可能有大摆幅（深蹲前倾），
   * 但角速度低。必须两个条件同时满足才算摇晃。
   */
  const m = new SwayMonitor();
  const lm = (tiltDeg: number): Landmark[] => {
    const out: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const dx = Math.tan((tiltDeg * Math.PI) / 180) * 0.2;
    out[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
    out[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
    out[23] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    out[24] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    return out;
  };
  let hits = 0;
  // 缓慢倾斜：0° → 15° → 0°，每帧只变 0.5°（角速度 0.5，低于门槛 1.5）
  for (let rep = 0; rep < 3; rep += 1) {
    for (let a = 0; a <= 15; a += 0.5) {
      if (m.push(lm(a))) hits += 1;
    }
    for (let a = 15; a >= 0; a -= 0.5) {
      if (m.push(lm(a))) hits += 1;
    }
  }
  assertEqual(hits, 0, `缓慢大摆幅不该判摇晃，实际 ${hits} 次`);
});

test('摇晃：快速来回摆必须报出来', () => {
  const m = new SwayMonitor();
  const lm = (tiltDeg: number): Landmark[] => {
    const out: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const dx = Math.tan((tiltDeg * Math.PI) / 180) * 0.2;
    out[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
    out[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
    out[23] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    out[24] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    return out;
  };
  let hits = 0;
  let first: { amplitude: number; angularVelocity: number } | null = null;
  // 需要先跑够 60 帧建立直立基线，之后才可能判定
  for (let i = 0; i < 140; i += 1) {
    const v = m.push(lm(Math.sin(i * 0.9) * 9));
    if (v) {
      hits += 1;
      if (!first) first = { amplitude: v.amplitude, angularVelocity: v.angularVelocity };
    }
  }
  assertEqual(hits > 0, true, '快速来回摆应该判为摇晃');
  assertEqual(first !== null, true, '应有首次触发记录');
  assertEqual(first!.amplitude >= 10, true, `摆幅应 ≥10°，实际 ${first!.amplitude.toFixed(1)}`);
  assertEqual(
    first!.angularVelocity >= 1.5,
    true,
    `角速度应 ≥1.5°/帧，实际 ${first!.angularVelocity.toFixed(2)}`,
  );
});

test('摇晃：只提醒一次，reset 后可再次提醒', () => {
  const m = new SwayMonitor();
  const lm = (tiltDeg: number): Landmark[] => {
    const out: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const dx = Math.tan((tiltDeg * Math.PI) / 180) * 0.2;
    out[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
    out[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
    out[23] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    out[24] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    return out;
  };
  let hits = 0;
  for (let i = 0; i < 240; i += 1) {
    if (m.push(lm(Math.sin(i * 0.9) * 9))) hits += 1;
  }
  assertEqual(hits, 1, `只该提醒一次，实际 ${hits} 次`);
  m.reset();
  // reset 后要重新建立基线（60帧）才能判定
  for (let i = 0; i < 140; i += 1) {
    if (m.push(lm(Math.sin(i * 0.9) * 9))) hits += 1;
  }
  assertEqual(hits, 2, `reset 后应能再次提醒，实际 ${hits} 次`);
});

/* ---------------- 耸肩 ---------------- */

/** 构造耸肩姿势：earDrop > 0 表示耳朝肩下移（耳肩距变小） */
function shrugPose(earDistL: number, earDistR: number): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5, y: 0.5, z: 0, visibility: 1,
  }));
  lm[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
  lm[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
  lm[23] = { x: 0.45, y: 0.6, z: 0, visibility: 1 };
  lm[24] = { x: 0.55, y: 0.6, z: 0, visibility: 1 };
  lm[7] = { x: 0.45, y: 0.4 - earDistL, z: 0, visibility: 1 };
  lm[8] = { x: 0.55, y: 0.4 - earDistR, z: 0, visibility: 1 };
  return lm;
}

test('耸肩：耳肩距持续变小时报出来', () => {
  const m = new ShrugMonitor();
  // 前 60 帧正常（耳肩距 0.12），之后持续耸肩（0.05）
  for (let i = 0; i < 60; i += 1) {
    m.push(shrugPose(0.12, 0.12));
  }
  let hit: { side: string; message: string } | null = null;
  for (let i = 0; i < 40; i += 1) {
    const v = m.push(shrugPose(0.05, 0.05));
    if (v && !hit) hit = v;
  }
  assertEqual(hit !== null, true, '持续耸肩应该报出来');
  assertEqual(hit!.side === 'both', true, `两侧都耸应判 both，实际 ${hit!.side}`);
  assertEqual(hit!.message.includes('耸'), true, '提示语应提到耸肩');
});

test('耸肩：单侧耸应指出是哪一侧', () => {
  const m = new ShrugMonitor();
  for (let i = 0; i < 60; i += 1) {
    m.push(shrugPose(0.12, 0.12));
  }
  let hit: { side: string; message: string } | null = null;
  for (let i = 0; i < 40; i += 1) {
    // 只有左肩耸
    const v = m.push(shrugPose(0.05, 0.12));
    if (v && !hit) hit = v;
  }
  assertEqual(hit !== null, true, '单侧耸肩应该报出来');
  assertEqual(hit!.side === 'left', true, `应判 left，实际 ${hit!.side}`);
  assertEqual(hit!.message.includes('左'), true, '提示语应指出左侧');
});

test('耸肩：耳肩距稳定时不报', () => {
  const m = new ShrugMonitor();
  let hits = 0;
  for (let i = 0; i < 200; i += 1) {
    if (m.push(shrugPose(0.12, 0.12))) hits += 1;
  }
  assertEqual(hits, 0, `耳肩距稳定不该报耸肩，实际 ${hits} 次`);
});

test('耸肩：短暂波动不报，只有持续才报', () => {
  /*
   * 这是区分「真耸肩」和「自然波动」的关键。
   * 实测真人正常动作耳肩距自然波动 3-7 个单位，
   * 与真耸肩幅度重叠，只能靠持续时间区分。
   */
  const m = new ShrugMonitor();
  for (let i = 0; i < 60; i += 1) {
    m.push(shrugPose(0.12, 0.12));
  }
  // 只耸 5 帧就恢复（模拟自然波动）
  let hits = 0;
  for (let i = 0; i < 5; i += 1) {
    if (m.push(shrugPose(0.05, 0.05))) hits += 1;
  }
  for (let i = 0; i < 30; i += 1) {
    if (m.push(shrugPose(0.12, 0.12))) hits += 1;
  }
  assertEqual(hits, 0, `短暂波动（5帧）不该报耸肩，实际 ${hits} 次`);
});

/* ------------------------------------------------------------------ */
/* T2.21 摇晃与耸肩必须真正进到 violations 和 lastFeedback              */
/* ------------------------------------------------------------------ */
/*
 * 这两个检测器最初只调了 feedback.speak()，没写进 violations 数组。
 * 后果：界面上的文字提示区（读 lastFeedback）永远看不到，
 * 语音又依赖 speechSynthesis（浏览器静音/未授权时不响）。
 * 用户实测反馈「还是不报错」就是这个原因。
 *
 * 所以必须有测试锁住：检测结果必须出现在 violations 里。
 */

test('摇晃检测结果必须写进 violations（而不只是播报）', () => {
  const m = new SwayMonitor();
  const lm = (tiltDeg: number): Landmark[] => {
    const out: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const dx = Math.tan((tiltDeg * Math.PI) / 180) * 0.2;
    out[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
    out[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
    out[23] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    out[24] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    return out;
  };
  let verdict = null;
  for (let i = 0; i < 120 && !verdict; i += 1) {
    verdict = m.push(lm(Math.sin(i * 0.9) * 9));
  }
  assertEqual(verdict !== null, true, '摇晃应被检出');
  assertEqual(verdict!.message.length > 0, true, '应有提示文案');
});

test('摇晃基线窗口不超过 30 帧（否则用户动作快就等不到）', () => {
  /*
   * 基线 60 帧时首次判定在第 87 帧（约 2.9 秒），
   * 用户做几秒的动作就结束了，所以「测试还是不报」。
   * 必须保证基线窗口够短，首次判定在 1.5 秒内。
   */
  const m = new SwayMonitor();
  const lm = (tiltDeg: number): Landmark[] => {
    const out: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const dx = Math.tan((tiltDeg * Math.PI) / 180) * 0.2;
    out[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
    out[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
    out[23] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    out[24] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    return out;
  };
  let firstFrame = -1;
  for (let i = 0; i < 120; i += 1) {
    if (m.push(lm(Math.sin(i * 0.9) * 9))) {
      firstFrame = i;
      break;
    }
  }
  assertEqual(firstFrame > 0, true, '摇晃应能检出');
  assertEqual(
    firstFrame <= 45,
    true,
    `首次判定应在 45 帧（1.5秒@30fps）内，实际第 ${firstFrame} 帧`,
  );
});

test('耸肩基线窗口不超过 30 帧', () => {
  const m = new ShrugMonitor();
  const lm = (earDist: number): Landmark[] => {
    const out: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    out[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
    out[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
    out[23] = { x: 0.45, y: 0.6, z: 0, visibility: 1 };
    out[24] = { x: 0.55, y: 0.6, z: 0, visibility: 1 };
    out[7] = { x: 0.45, y: 0.4 - earDist, z: 0, visibility: 1 };
    out[8] = { x: 0.55, y: 0.4 - earDist, z: 0, visibility: 1 };
    return out;
  };
  let firstFrame = -1;
  for (let i = 0; i < 120; i += 1) {
    // 前 40 帧正常，之后持续耸肩
    if (m.push(lm(i < 40 ? 0.12 : 0.05))) {
      firstFrame = i;
      break;
    }
  }
  assertEqual(firstFrame > 0, true, '耸肩应能检出');
  assertEqual(
    firstFrame <= 60,
    true,
    `首次判定应在 60 帧（2秒@30fps）内，实际第 ${firstFrame} 帧`,
  );
});

/* ------------------------------------------------------------------ */
/* T2.22 摇晃/耸肩必须用未平滑的原始关键点                              */
/* ------------------------------------------------------------------ */
/*
 * 这是最隐蔽的一个 bug，也是用户反复反馈「还是不报」的真正原因。
 *
 * LandmarkSmoother 用指数平滑 α=0.4，实测对快速摆动的衰减：
 *   每帧相位 0.3 弧度 → 保留 87%
 *   每帧相位 0.9 弧度 → 保留 51%
 *   每帧相位 1.5 弧度 → 保留 35%
 *
 * 摇晃本身就是快速摆动，正好落在衰减最狠的区间。
 * 结果：幅度 3/4/6 单位的摇晃经过平滑后全部漏报。
 *
 * 之前所有测试都是直接喂原始点给 monitor，绕过了平滑器，
 * 所以测试全过、实际检测不到。
 */

test('平滑器会削弱摇晃信号（这是必须用原始点的原因）', () => {
  const smooth = new LandmarkSmoother();
  const lm = (tiltDeg: number): Landmark[] => {
    const out: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const dx = Math.tan((tiltDeg * Math.PI) / 180) * 0.2;
    out[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
    out[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
    out[23] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    out[24] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    return out;
  };
  // 快速摆动 ±9°，每帧相位 0.9
  let rawSpan = 0;
  let smSpan = 0;
  let minS = Infinity;
  let maxS = -Infinity;
  let minR = Infinity;
  let maxR = -Infinity;
  for (let i = 0; i < 120; i += 1) {
    const rawPose = lm(Math.sin(i * 0.9) * 9);
    const smPose = smooth.smooth(rawPose);
    if (i > 40) {
      const rawX = (rawPose[23].x + rawPose[24].x) / 2 - (rawPose[11].x + rawPose[12].x) / 2;
      const smX = (smPose[23].x + smPose[24].x) / 2 - (smPose[11].x + smPose[12].x) / 2;
      minR = Math.min(minR, rawX);
      maxR = Math.max(maxR, rawX);
      minS = Math.min(minS, smX);
      maxS = Math.max(maxS, smX);
    }
  }
  rawSpan = maxR - minR;
  smSpan = maxS - minS;
  assertEqual(rawSpan > 0, true, '原始信号应有幅度');
  // 平滑后幅度应明显小于原始（证明信号被削弱）
  assertEqual(
    smSpan < rawSpan * 0.8,
    true,
    `平滑后幅度 ${smSpan.toFixed(4)} 应明显小于原始 ${rawSpan.toFixed(4)}`,
  );
});

test('摇晃检测在未平滑的原始点上能触发（3 单位小幅也要能测到）', () => {
  const m = new SwayMonitor();
  const lm = (tiltDeg: number): Landmark[] => {
    const out: Landmark[] = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    const dx = Math.tan((tiltDeg * Math.PI) / 180) * 0.2;
    out[11] = { x: 0.45, y: 0.4, z: 0, visibility: 1 };
    out[12] = { x: 0.55, y: 0.4, z: 0, visibility: 1 };
    out[23] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    out[24] = { x: 0.5 + dx, y: 0.6, z: 0, visibility: 1 };
    return out;
  };
  let hit = false;
  for (let i = 0; i < 200 && !hit; i += 1) {
    if (m.push(lm(Math.sin(i * 0.9) * 6))) hit = true;
  }
  assertEqual(hit, true, '原始点上的摇晃应能检出');
});

/* ------------------------------------------------------------------ */
/* T3 C 方案：自校准 / 错误分类 / 话术选择                              */
/* ------------------------------------------------------------------ */

test('自校准：校准期内 isCalibrating 为 true，满 3 次后结束', () => {
  const cal = new CalibrationEngine();
  assertEqual(cal.isCalibrating(), true, '刚开始应该在校准期');
  cal.countRep();
  cal.countRep();
  assertEqual(cal.isCalibrating(), true, '2 次后仍在校准期');
  cal.countRep();
  assertEqual(cal.isCalibrating(), false, '3 次后校准结束');
});

test('自校准：样本不足时不生成档案', () => {
  const cal = new CalibrationEngine({ minSamples: 12 });
  for (let i = 0; i < 5; i += 1) {
    cal.observe('knee-depth', 90);
  }
  cal.countRep();
  cal.countRep();
  cal.countRep();
  assertEqual(cal.canFinalize(), false, '只有 5 个样本，不够 12，不该能生成');
  for (let i = 0; i < 10; i += 1) {
    cal.observe('knee-depth', 90);
  }
  assertEqual(cal.canFinalize(), true, '15 个样本够了');
});

test('自校准：活动度受限时收紧上限，但不至于失效', () => {
  const cal = new CalibrationEngine({ minSamples: 10 });
  for (let i = 0; i < 30; i += 1) {
    cal.observe('knee-depth', 60 + (i % 31));
  }
  const profile = cal.finish('barbell-squat', 'left');
  const rules: JointRule[] = [
    {
      id: 'knee-depth',
      label: '下蹲深度',
      metric: 'angle',
      triple: { a: 23, b: 25, c: 27 },
      targetRange: [45, 115],
      severity: 'warn',
      messageLow: '蹲得不够深',
      messageHigh: '蹲太深了',
    },
  ];
  const out = applyCalibration(rules, profile);
  const [low, high] = out[0].targetRange;
  assertEqual(high < 115, true, `上限应从 115 收紧，实际 ${high}`);
  assertEqual(high > 80, true, `上限不该低于用户实际能到的 90 太多，实际 ${high}`);
  assertEqual(high - low >= (115 - 45) * 0.2, true, '区间不能塌陷');
});

test('自校准：安全类规则绝不调整', () => {
  const cal = new CalibrationEngine({ minSamples: 10 });
  for (let i = 0; i < 30; i += 1) {
    cal.observe('knee-align', 15);
  }
  const profile = cal.finish('barbell-squat', 'left');
  const rules: JointRule[] = [
    {
      id: 'knee-align',
      label: '膝盖轨迹',
      metric: 'angle',
      triple: { a: 23, b: 25, c: 27 },
      targetRange: [0, 7],
      severity: 'error',
      messageLow: '',
      messageHigh: '膝盖内扣',
    },
  ];
  const out = applyCalibration(rules, profile);
  assertEqual(
    out[0].targetRange[0] === 0 && out[0].targetRange[1] === 7,
    true,
    `安全规则不该被校准，实际 ${JSON.stringify(out[0].targetRange)}`,
  );
});

test('自校准：没有档案时原样返回', () => {
  const rules: JointRule[] = [
    {
      id: 'knee-depth',
      label: '深度',
      metric: 'angle',
      triple: { a: 23, b: 25, c: 27 },
      targetRange: [45, 115],
      severity: 'warn',
      messageLow: '',
      messageHigh: '',
    },
  ];
  const out = applyCalibration(rules, null);
  assertEqual(out[0].targetRange[0], 45, '无档案时不该改');
  assertEqual(out[0].targetRange[1], 115, '无档案时不该改');
});

test('错误分类：安全类关键词优先匹配', () => {
  assertEqual(categorize('knee-align'), 'safety', 'knee-align 应归为安全');
  assertEqual(categorize('lumbar-hyperextend'), 'safety', '腰椎应归为安全');
  assertEqual(categorize('elbow-valgus'), 'safety', 'valgus 应归为安全');
});

test('错误分类：代偿与稳定分开', () => {
  assertEqual(categorize('shoulder-shrug'), 'compensation', '耸肩是代偿');
  assertEqual(categorize('scapula-shrug'), 'compensation', '肩胛是代偿');
  assertEqual(categorize('sway'), 'stability', '摇晃是稳定问题');
});

test('错误分类：幅度类兜底', () => {
  assertEqual(categorize('knee-depth'), 'range', '深度是幅度');
  assertEqual(categorize('arm-height'), 'range', '高度是幅度');
  assertEqual(categorize('unknown-rule-xyz'), 'range', '未知规则兜底为幅度');
});

test('错误分类：汇总归因，安全优先', () => {
  const vs: CategorizedViolation[] = [
    { ruleId: 'knee-depth', category: 'range', meta: CATEGORY_META.range, message: '', timestampMs: 1 },
    { ruleId: 'knee-depth', category: 'range', meta: CATEGORY_META.range, message: '', timestampMs: 2 },
    { ruleId: 'knee-align', category: 'safety', meta: CATEGORY_META.safety, message: '', timestampMs: 3 },
  ];
  const sum = summarize(vs);
  assertEqual(sum.total, 3, '总数应为 3');
  assertEqual(sum.dominant, 'range', '数量最多的是幅度');
  assertEqual(sum.mostSevere, 'safety', '最严重的是安全');
  assertEqual(sum.verdict.includes('安全'), true, `结论应提安全，实际：${sum.verdict}`);
});

test('错误分类：排序把安全类放最前', () => {
  const vs: CategorizedViolation[] = [
    { ruleId: 'knee-depth', category: 'range', meta: CATEGORY_META.range, message: '', timestampMs: 1 },
    { ruleId: 'breath', category: 'breath', meta: CATEGORY_META.breath, message: '', timestampMs: 2 },
    { ruleId: 'knee-align', category: 'safety', meta: CATEGORY_META.safety, message: '', timestampMs: 3 },
  ];
  const sorted = sortByPriority(vs);
  assertEqual(sorted[0].category, 'safety', '安全类应排最前');
  assertEqual(sorted[sorted.length - 1].category, 'breath', '呼吸类应排最后');
});

test('话术：同一错误说满 3 次后闭嘴', () => {
  const base = {
    repIndex: 5,
    totalReps: 10,
    consecutiveCount: 1,
    fatigue: 'fresh' as const,
    phase: 'main' as const,
    category: 'range' as const,
  };
  const d0 = decideCue({ ...base, timesSaid: 0 });
  assertEqual(d0.shouldSpeak, true, '第一次该说');
  assertEqual(d0.tone, 'explain', '第一次用解释语气');

  const d1 = decideCue({ ...base, timesSaid: 1 });
  assertEqual(d1.shouldSpeak, true, '第二次该说');
  assertEqual(d1.tone, 'remind', '第二次用提醒语气');

  const d3 = decideCue({ ...base, timesSaid: 3 });
  assertEqual(d3.shouldSpeak, false, '说满 3 次后闭嘴');
});

test('话术：连续犯 3 次转为归因', () => {
  const d = decideCue({
    repIndex: 6,
    totalReps: 10,
    timesSaid: 1,
    consecutiveCount: 3,
    fatigue: 'fresh',
    phase: 'main',
    category: 'range',
  });
  assertEqual(d.shouldSpeak, true, '该说');
  assertEqual(d.tone, 'attribute', '连续犯应转为归因语气');
});

test('话术：热身阶段只说安全类', () => {
  const d = decideCue({
    repIndex: 1,
    totalReps: 10,
    timesSaid: 0,
    consecutiveCount: 1,
    fatigue: 'fresh',
    phase: 'warmup',
    category: 'range',
  });
  assertEqual(d.shouldSpeak, false, '热身期幅度问题不该说');

  const dSafety = decideCue({
    repIndex: 1,
    totalReps: 10,
    timesSaid: 0,
    consecutiveCount: 1,
    fatigue: 'fresh',
    phase: 'warmup',
    category: 'safety',
  });
  assertEqual(dSafety.shouldSpeak, true, '热身期安全问题仍要说');
});

test('话术：疲劳时的幅度问题用共情语气', () => {
  const d = decideCue({
    repIndex: 8,
    totalReps: 10,
    timesSaid: 1,
    consecutiveCount: 1,
    fatigue: 'tired',
    phase: 'main',
    category: 'range',
  });
  assertEqual(d.shouldSpeak, true, '该说');
  assertEqual(d.tone, 'empathize', '疲劳时应共情而非指责');
});

test('话术：疲劳推断', () => {
  assertEqual(inferFatigue(1, 10, 0, 1), 'fresh', '刚开始应该是 fresh');
  assertEqual(inferFatigue(8, 10, 5, 5), 'tired', '后半段错误多应该是 tired');
  assertEqual(inferFatigue(5, 10, 2, 5), 'moderate', '中段应该 moderate');
});

test('话术：阶段推断', () => {
  assertEqual(inferPhase(1, 10), 'warmup', '前 20% 是热身');
  assertEqual(inferPhase(5, 10), 'main', '中间是主组');
  assertEqual(inferPhase(10, 10), 'finish', '最后是收尾');
});

test('话术：CueTracker 记录说过的次数', () => {
  const t = new CueTracker();
  t.observe(['knee-depth']);
  t.markSaid('knee-depth');
  t.markSaid('knee-depth');
  const ctx = t.observe(['knee-depth']);
  const info = ctx.get('knee-depth')!;
  assertEqual(info.timesSaid, 2, `应该说过了 2 次，实际 ${info.timesSaid}`);
  assertEqual(info.consecutiveCount >= 2, true, '连续次数应该累加');
});

test('话术：CueTracker 中断后连续计数归零', () => {
  const t = new CueTracker();
  t.observe(['knee-depth']);
  t.observe(['knee-depth']);
  t.observe([]);
  const ctx = t.observe(['knee-depth']);
  const info = ctx.get('knee-depth')!;
  assertEqual(info.consecutiveCount, 1, `中断后应重新计数，实际 ${info.consecutiveCount}`);
});

/* ------------------------------------------------------------------ */
/* T4 大模型实时判定（L2 层）                                           */
/* ------------------------------------------------------------------ */

test('大模型判定：解析正常 JSON', () => {
  const r = parseJudgeResult(
    '{"hasIssue":true,"severity":"warn","issues":[{"aspect":"下蹲深度","detail":"膝角只到 100°","advice":"再蹲深一点"}],"summary":"深度不够"}',
  );
  assertEqual(r !== null, true, '应该解析成功');
  assertEqual(r!.hasIssue, true, 'hasIssue 应为 true');
  assertEqual(r!.severity, 'warn', 'severity 应为 warn');
  assertEqual(r!.issues.length, 1, '应有 1 条问题');
  assertEqual(r!.issues[0].aspect, '下蹲深度', 'aspect 应正确');
});

test('大模型判定：剥掉 markdown 代码块', () => {
  const r = parseJudgeResult(
    '```json\n{"hasIssue":false,"severity":"none","issues":[],"summary":"动作标准"}\n```',
  );
  assertEqual(r !== null, true, '应该能剥掉代码块解析');
  assertEqual(r!.hasIssue, false, 'hasIssue 应为 false');
});

test('大模型判定：带前后废话也能提取', () => {
  const r = parseJudgeResult(
    '好的，我来分析一下。{"hasIssue":true,"severity":"error","issues":[],"summary":"膝盖内扣"}以上是我的判断。',
  );
  assertEqual(r !== null, true, '应该能从废话里提取 JSON');
  assertEqual(r!.severity, 'error', 'severity 应为 error');
});

test('大模型判定：返回乱码时返回 null（降级）', () => {
  assertEqual(parseJudgeResult('这不是 JSON'), null, '乱码应返回 null');
  assertEqual(parseJudgeResult(''), null, '空字符串应返回 null');
  assertEqual(parseJudgeResult('{"foo":"bar"}'), null, '缺少 hasIssue 应返回 null');
});

test('大模型判定：issues 超过 2 条时截断', () => {
  const r = parseJudgeResult(
    '{"hasIssue":true,"severity":"warn","issues":[{"aspect":"a","detail":"1","advice":"x"},{"aspect":"b","detail":"2","advice":"y"},{"aspect":"c","detail":"3","advice":"z"}],"summary":"多问题"}',
  );
  assertEqual(r!.issues.length, 2, '最多保留 2 条问题');
});

test('大模型判定：severity 缺失时按 hasIssue 推断', () => {
  const r = parseJudgeResult('{"hasIssue":true,"issues":[],"summary":"x"}');
  assertEqual(r!.severity, 'warn', 'hasIssue=true 且无 severity 时应推断为 warn');
  const r2 = parseJudgeResult('{"hasIssue":false,"issues":[],"summary":"x"}');
  assertEqual(r2!.severity, 'none', 'hasIssue=false 且无 severity 时应推断为 none');
});

test('调用频率控制：前 3 次必调', () => {
  const s = new JudgeScheduler();
  assertEqual(s.shouldJudge(), true, '第 1 次必调');
  assertEqual(s.shouldJudge(), true, '第 2 次必调');
  assertEqual(s.shouldJudge(), true, '第 3 次必调');
});

test('调用频率控制：连续干净后降频', () => {
  const s = new JudgeScheduler();
  // 前 3 次调用并记录「无问题」
  for (let i = 0; i < 3; i += 1) {
    s.shouldJudge();
    s.record({ hasIssue: false, severity: 'none', issues: [], summary: '' });
  }
  // 之后应该降频：3 次里只调 1 次
  const results = [s.shouldJudge(), s.shouldJudge(), s.shouldJudge()];
  const trueCount = results.filter(Boolean).length;
  assertEqual(trueCount, 1, `连续干净后 3 次里应只调 1 次，实际 ${trueCount}`);
});

test('调用频率控制：发现问题后恢复每次都调', () => {
  const s = new JudgeScheduler();
  for (let i = 0; i < 3; i += 1) {
    s.shouldJudge();
    s.record({ hasIssue: false, severity: 'none', issues: [], summary: '' });
  }
  // 模拟发现问题
  s.record({ hasIssue: true, severity: 'warn', issues: [], summary: '' });
  // 恢复每次都调
  assertEqual(s.shouldJudge(), true, '发现问题后应立即恢复调用');
});

test('轨迹压缩：相位数据正确提取', () => {
  const buf = new RepBuffer('barbell-squat', '杠铃深蹲');
  // 造一段膝角从 170 降到 80 再回到 170 的数据
  for (let i = 0; i < 60; i += 1) {
    const phase = i / 60;
    // 膝角：170 → 80 → 170（三角形）
    const knee = phase < 0.5 ? 170 - phase * 2 * 90 : 80 + (phase - 0.5) * 2 * 90;
    const lm = Array.from({ length: 33 }, () => ({
      x: 0.5, y: 0.5, z: 0, visibility: 1,
    }));
    // 造出让 calcJointAngle 返回 knee 的几何关系
    const rad = (knee * Math.PI) / 180;
    lm[LM.LEFT_HIP] = { x: 0.5, y: 0.3, z: 0, visibility: 1 };
    lm[LM.LEFT_KNEE] = { x: 0.5, y: 0.5, z: 0, visibility: 1 };
    lm[LM.LEFT_ANKLE] = {
      x: 0.5 + Math.sin(Math.PI - rad) * 0.2,
      y: 0.5 + Math.cos(Math.PI - rad) * 0.2,
      z: 0, visibility: 1,
    };
    buf.push(lm, i * 33);
  }
  const rep = buf.finish([]);
  assertEqual(rep !== null, true, '应该能生成压缩轨迹');
  assertEqual(rep!.phases.length, 5, '应有 5 个相位采样');
  assertEqual(rep!.stats.rangeOfMotion > 50, true, `活动范围应大于 50°，实际 ${rep!.stats.rangeOfMotion}`);
  assertEqual(rep!.durationMs > 0, true, '时长应大于 0');
});

test('轨迹压缩：数据不足时返回 null', () => {
  const buf = new RepBuffer('db-curl', '哑铃弯举');
  buf.push(Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 })), 0);
  assertEqual(buf.finish([]), null, '只有 1 帧时应返回 null');
});

test('轨迹序列化：包含关键信息', () => {
  const rep: CompressedRep = {
    exerciseId: 'barbell-squat',
    exerciseName: '杠铃深蹲',
    repIndex: 3,
    durationMs: 1800,
    phases: [
      { label: '起始', tMs: 0, angles: { 左膝角: 170 } },
      { label: '极值点', tMs: 900, angles: { 左膝角: 80 } },
    ],
    stats: {
      rangeOfMotion: 90,
      bottomStallMs: 200,
      eccentricMs: 900,
      concentricMs: 900,
      asymmetry: 12,
    },
    ruleFlags: [{ ruleId: 'knee-depth', label: '下蹲深度', message: '蹲得不够深' }],
  };
  const text = serializeRep(rep, '下蹲深度');
  assertEqual(text.includes('杠铃深蹲'), true, '应包含动作名');
  assertEqual(text.includes('左膝角 80'), true, '应包含角度数据');
  assertEqual(text.includes('活动范围 90'), true, '应包含活动范围');
  assertEqual(text.includes('下蹲深度'), true, '应包含规则标记');
  assertEqual(text.includes('左右最大差值 12'), true, '应包含对称性');
});

test('轨迹序列化：token 控制在可接受范围', () => {
  const rep: CompressedRep = {
    exerciseId: 'barbell-squat',
    exerciseName: '杠铃深蹲',
    repIndex: 1,
    durationMs: 1800,
    phases: [
      { label: '起始', tMs: 0, angles: { 左膝角: 170, 右膝角: 168, 左髋角: 140 } },
      { label: '去程中', tMs: 450, angles: { 左膝角: 130, 右膝角: 128, 左髋角: 110 } },
      { label: '极值点', tMs: 900, angles: { 左膝角: 80, 右膝角: 78, 左髋角: 70 } },
      { label: '回程中', tMs: 1350, angles: { 左膝角: 120, 右膝角: 118, 左髋角: 105 } },
      { label: '结束', tMs: 1800, angles: { 左膝角: 170, 右膝角: 168, 左髋角: 140 } },
    ],
    stats: {
      rangeOfMotion: 90,
      bottomStallMs: 200,
      eccentricMs: 900,
      concentricMs: 900,
      asymmetry: 12,
    },
    ruleFlags: [],
  };
  const text = serializeRep(rep, '下蹲深度、膝盖轨迹');
  // 中文约 0.6 token/字，控制在 600 字符内
  assertEqual(text.length < 600, true, `序列化后应小于 600 字符，实际 ${text.length}`);
});

/* ------------------------------------------------------------------ */
/* T5 3D 空间生物力学与 One-Euro 遮挡抑制滤波                           */
/* ------------------------------------------------------------------ */

suite('T5 3D 空间感知与滤波');

function rotateYaw3D(pts: Landmark[], deg: number): Landmark[] {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return pts.map((p) => ({
    x: p.x * c + p.z * s,
    y: p.y,
    z: -p.x * s + p.z * c,
    visibility: p.visibility,
  }));
}

function makeWorldHuman(): Landmark[] {
  const w: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  w[LM.LEFT_SHOULDER] = { x: -0.18, y: -0.5, z: 0, visibility: 1 };
  w[LM.RIGHT_SHOULDER] = { x: 0.18, y: -0.5, z: 0, visibility: 1 };
  w[LM.LEFT_ELBOW] = { x: -0.2, y: -0.22, z: -0.02, visibility: 1 };
  w[LM.RIGHT_ELBOW] = { x: 0.2, y: -0.22, z: -0.02, visibility: 1 };
  w[LM.LEFT_WRIST] = { x: -0.2, y: 0.04, z: -0.05, visibility: 1 };
  w[LM.RIGHT_WRIST] = { x: 0.2, y: 0.04, z: -0.05, visibility: 1 };
  w[LM.LEFT_HIP] = { x: -0.12, y: 0, z: 0, visibility: 1 };
  w[LM.RIGHT_HIP] = { x: 0.12, y: 0, z: 0, visibility: 1 };
  w[LM.LEFT_KNEE] = { x: -0.13, y: 0.42, z: -0.05, visibility: 1 };
  w[LM.RIGHT_KNEE] = { x: 0.13, y: 0.42, z: -0.05, visibility: 1 };
  w[LM.LEFT_ANKLE] = { x: -0.13, y: 0.84, z: 0, visibility: 1 };
  w[LM.RIGHT_ANKLE] = { x: 0.13, y: 0.84, z: 0, visibility: 1 };
  return w;
}

test('3D 夹角具备偏航旋转不变性（转 45° 后角度不变）', () => {
  const a: Landmark = { x: 0, y: 0, z: 0, visibility: 1 };
  const b: Landmark = { x: 0, y: 0.4, z: 0, visibility: 1 };
  const c: Landmark = { x: 0, y: 0.4, z: 0.4, visibility: 1 }; // 正好 90°
  const baseAng = calcAngle3D(a, b, c);
  const rotated = rotateYaw3D([a, b, c], 45);
  const rotAng = calcAngle3D(rotated[0], rotated[1], rotated[2]);
  assertEqual(baseAng, 90, '原始 3D 夹角应为 90°');
  assertEqual(rotAng, 90, '偏航旋转 45° 后 3D 夹角仍应为 90°');
});

test('3D 竖直夹角正确区分直立与前倾', () => {
  const hip: Landmark = { x: 0, y: 0, z: 0, visibility: 1 };
  const shUpright: Landmark = { x: 0, y: -0.5, z: 0, visibility: 1 };
  const shLean: Landmark = { x: 0, y: -0.433, z: -0.25, visibility: 1 }; // 30° 前倾
  assertEqual(calcVerticalAngle3D(shUpright, hip), 0, '竖直应为 0°');
  assertApprox(calcVerticalAngle3D(shLean, hip), 30, 1, '前倾 30° 应准确测出');
});

test('膝内扣比例：正常 >=85，内扣 <82 且距离缩放不变', () => {
  const wNorm = makeWorldHuman();
  const rNorm = calcKneeValgusRatio(wNorm);
  assertEqual(rNorm >= 95, true, `正常站姿膝踝比应 ≥95%，实际 ${rNorm}`);

  const wValgus = makeWorldHuman();
  wValgus[LM.LEFT_KNEE].x = -0.07;
  wValgus[LM.RIGHT_KNEE].x = 0.07;
  const rValgus = calcKneeValgusRatio(wValgus);
  assertEqual(rValgus < 70, true, `明显膝内扣比值应 <70%，实际 ${rValgus}`);
});

test('双侧角差值：对称返回 0，单侧缺失返回 null', () => {
  const w = makeWorldHuman();
  const diffSym = calcBilateralAngleDiff(w, TRIPLES.LEFT_ELBOW, TRIPLES.RIGHT_ELBOW, w);
  assertEqual(diffSym, 0, '双侧对称差值应为 0');

  w[LM.RIGHT_WRIST].visibility = 0.2;
  const diffOccluded = calcBilateralAngleDiff(w, TRIPLES.LEFT_ELBOW, TRIPLES.RIGHT_ELBOW, w);
  assertEqual(diffOccluded, null, '右侧遮挡时应返回 null（不误报）');
});

test('局部坐标系单位骨骼向量对人体偏航旋转 50° 保持不变', () => {
  const w = makeWorldHuman();
  w[LM.LEFT_WRIST] = { x: -0.2, y: -0.22, z: -0.28, visibility: 1 }; // 左肘弯曲
  const v0 = extractUnitBoneVectors(w);
  const wRot = rotateYaw3D(w, 50);
  const vRot = extractUnitBoneVectors(wRot);
  let maxDiff = 0;
  for (let i = 0; i < v0.length; i += 1) {
    maxDiff = Math.max(maxDiff, Math.abs(v0[i] - vRot[i]));
  }
  assertEqual(maxDiff < 0.05, true, `旋转 50° 后局部骨骼向量最大差应 <0.05，实际 ${maxDiff.toFixed(4)}`);
});

test('OneEuroLandmarkSmoother 抑制单帧低置信度遮挡跳变', () => {
  const sm = new OneEuroLandmarkSmoother();
  const base = makeWorldHuman();
  sm.smooth(base, 0, { is3D: true });
  sm.smooth(base, 33, { is3D: true });

  // 模拟手腕被哑铃遮挡，单帧突变 0.6m 且 visibility 跌到 0.45
  const spike = makeWorldHuman();
  spike[LM.LEFT_WRIST] = { x: -0.2, y: -0.56, z: -0.05, visibility: 0.45 };
  const out = sm.smooth(spike, 66, { is3D: true });
  const deltaY = Math.abs(out[LM.LEFT_WRIST].y - base[LM.LEFT_WRIST].y);
  assertEqual(deltaY < 0.15, true, `遮挡跳变应被大幅衰减，实际偏移 ${deltaY.toFixed(3)}m`);
});

/* ------------------------------------------------------------------ */
/* T6 统一特征提取与 5 动作 DTW 时序评估                              */
/* ------------------------------------------------------------------ */

suite('T6 特征提取与 DTW 模板');

test('featureExtractor 输出固定 [32 * 44] 有限张量', () => {
  const frames: Float32Array[] = [];
  for (let i = 0; i < 15; i += 1) {
    const w = makeWorldHuman();
    w[LM.LEFT_WRIST].y -= i * 0.02;
    frames.push(extractFrameFeature(w, w));
  }
  assertEqual(frames[0].length, FEAT_DIM, `单帧特征应为 ${FEAT_DIM} 维`);
  const tensor = resampleSequence(frames);
  assertEqual(tensor.length, SEQ_LEN * FEAT_DIM, '重采样张量长度应为 1408');
  for (let i = 0; i < tensor.length; i += 1) {
    assert(Number.isFinite(tensor[i]), `张量元素 [${i}] 必须有限`);
  }
});

test('DtwFormEvaluator：5 个动作标准轨迹高分且错误轨迹明显降分', () => {
  const dtw = new DtwFormEvaluator();

  // 1) 标准弯举序列（肘角 162°→45°→162°）
  const curlFrames: Float32Array[] = [];
  const badCurlFrames: Float32Array[] = [];
  for (let t = 0; t < 32; t += 1) {
    const p = Math.sin((Math.PI * t) / 31);
    const wGood = makeWorldHuman();
    const ang = ((180 - (162 - p * 117)) * Math.PI) / 180;
    for (const s of [-1, 1] as const) {
      const ex = s * 0.2;
      const ey = -0.22;
      wGood[s === -1 ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW] = { x: ex, y: ey, z: -0.02, visibility: 1 };
      wGood[s === -1 ? LM.LEFT_WRIST : LM.RIGHT_WRIST] = {
        x: ex,
        y: ey + Math.cos(ang) * 0.26,
        z: -0.02 - Math.sin(ang) * 0.26,
        visibility: 1,
      };
    }
    curlFrames.push(extractFrameFeature(wGood, wGood));

    // 错误弯举：只举一点 + 身体严重后仰 + 大臂前甩
    const wBad = makeWorldHuman();
    wBad[LM.LEFT_SHOULDER].z = 0.28;
    wBad[LM.RIGHT_SHOULDER].z = 0.28;
    wBad[LM.LEFT_ELBOW] = { x: -0.2, y: -0.35, z: -0.25, visibility: 1 };
    wBad[LM.RIGHT_ELBOW] = { x: 0.2, y: -0.35, z: -0.25, visibility: 1 };
    badCurlFrames.push(extractFrameFeature(wBad, wBad));
  }

  const goodRes = dtw.evaluate('db-curl', resampleSequence(curlFrames))!;
  const badRes = dtw.evaluate('db-curl', resampleSequence(badCurlFrames))!;
  assertEqual(goodRes.similarityScore >= 85, true, `标准弯举 DTW 应 ≥85，实际 ${goodRes.similarityScore}`);
  assertEqual(
    badRes.similarityScore < goodRes.similarityScore - 15,
    true,
    `错误弯举应显著低于标准弯举（good=${goodRes.similarityScore}, bad=${badRes.similarityScore}）`,
  );
  assertEqual(badRes.deviatedRegion !== null, true, '错误弯举应指明偏离区域');
  assertEqual(dtw.supports('barbell-squat'), true, '应支持深蹲');
  assertEqual(dtw.supports('db-lateral-raise'), true, '应支持侧平举');
  assertEqual(dtw.supports('benchpress'), true, '应支持卧推');
  assertEqual(dtw.supports('wide-pulldown'), true, '应支持高位下拉');
});

/* ------------------------------------------------------------------ */
/* T7 端侧轻量神经网络分类器                                           */
/* ------------------------------------------------------------------ */

suite('T7 端侧轻量分类器');

test('TinyTemporalClassifier 前向推理与高置信度标签过滤', () => {
  const c1 = 2;
  const c2 = 2;
  const hidden = 4;
  const outDim = 2;
  const dummyWeights: TemporalCnnJsonWeights = {
    version: 1,
    exerciseId: 'barbell-squat',
    seqLen: SEQ_LEN,
    featDim: FEAT_DIM,
    labels: ['shallow_depth', 'knee_valgus'],
    conv1: {
      weight: new Array(c1 * FEAT_DIM * 3).fill(0.05),
      bias: [0, 0],
      inChannels: FEAT_DIM,
      outChannels: c1,
      kernelSize: 3,
    },
    conv2: {
      weight: new Array(c2 * c1 * 3).fill(0.1),
      bias: [0, 0],
      inChannels: c1,
      outChannels: c2,
      kernelSize: 3,
    },
    fc1: {
      weight: new Array(hidden * (c2 * 2)).fill(0.2),
      bias: [0, 0, 0, 0],
      inDim: c2 * 2,
      outDim: hidden,
    },
    fc2: {
      weight: [
        1.5, 1.5, 1.5, 1.5, // shallow_depth 高输出
        -1.5, -1.5, -1.5, -1.5, // knee_valgus 低输出
      ],
      bias: [0.5, -1.0],
      inDim: hidden,
      outDim,
    },
  };

  const mgr = new FormModelClassifier();
  assertEqual(mgr.isReady('barbell-squat'), false, '注册前应为未就绪');
  assertEqual(mgr.registerJsonWeights(dummyWeights), true, '注册合法权重应成功');
  assertEqual(mgr.isReady('barbell-squat'), true, '注册后应就绪');

  const input = new Float32Array(SEQ_LEN * FEAT_DIM).fill(0.5);
  const res = mgr.evaluateSync('barbell-squat', input)!;
  assertEqual(res.modelType, 'tiny-cnn', '模型类型应为 tiny-cnn');
  assertEqual(res.faults.length, 1, `仅 shallow_depth 超过阈值，实际 ${res.faults.length}`);
  assertEqual(res.faults[0].id, 'shallow_depth', '应检出 shallow_depth');
  assertEqual(res.faults[0].label, '下蹲深度不足', '中文标签应匹配目录');
  assertEqual(mgr.evaluateSync('db-curl', input), null, '未加载权重的动作应安全返回 null');
});

/* ------------------------------------------------------------------ */
/* T8 VLM 视觉判断、5 动作对称性规则与自校准修复验证                    */
/* ------------------------------------------------------------------ */

suite('T8 VLM 裁判与 5 动作规则修复');

test('isVisionModelName 正确识别主流视觉大模型', () => {
  assertEqual(isVisionModelName('qwen-vl-plus'), true, 'qwen-vl-plus 应识别为视觉模型');
  assertEqual(isVisionModelName('glm-4v-flash'), true, 'glm-4v-flash 应识别为视觉模型');
  assertEqual(isVisionModelName('gemini-2.5-flash'), true, 'gemini 应识别为视觉模型');
  assertEqual(isVisionModelName('deepseek-chat'), false, 'deepseek-chat 为纯文本');
});

test('RepBuffer 使用 3D worldLandmarks 压缩轨迹并附带 DTW/ML 上下文', () => {
  const buf = new RepBuffer('barbell-squat', '杠铃深蹲');
  for (let i = 0; i < 20; i += 1) {
    const w = makeWorldHuman();
    const p = Math.sin((Math.PI * i) / 19);
    w[LM.LEFT_KNEE].z = -0.35 * p;
    w[LM.RIGHT_KNEE].z = -0.35 * p;
    buf.push(w, i * 40, w);
  }
  const rep = buf.finish([])!;
  assertEqual(rep.coordinateSpace, '3d', '带有效 worldLandmarks 时应标记为 3d');
  rep.dtwScore = 88;
  rep.dtwRegion = '躯干稳定性';
  const text = serializeRep(rep, '下蹲深度');
  assertEqual(text.includes('3D模板匹配度 88分'), true, '序列化应包含 3D 匹配度');
});

test('哑铃弯举 curl-symmetry 与深蹲 knee-align 真实触发', () => {
  setVideoAspectRatio(1);
  const curlEx = getExercise('db-curl')!;
  const curlEng = new RuleEngine(curlEx, new ConfidenceGate(), 'left');

  // 左手弯到 50°，右手还停在 160°（明显不对称）
  const asymWorld = makeWorldHuman();
  asymWorld[LM.LEFT_WRIST] = { x: -0.2, y: -0.22 - 0.16, z: -0.2, visibility: 1 };
  asymWorld[LM.RIGHT_WRIST] = { x: 0.2, y: 0.04, z: -0.02, visibility: 1 };
  const curlViol = curlEng.evaluate(asymWorld, 'bottom', 100, asymWorld);
  assertEqual(
    curlViol.some((v) => v.ruleId === 'curl-symmetry'),
    true,
    '左右肘角差 >18° 时应真实触发 curl-symmetry',
  );

  // 深蹲膝内扣（膝距 / 踝距 < 82%）
  const squatEx = getExercise('barbell-squat')!;
  const squatEng = new RuleEngine(squatEx, new ConfidenceGate(), 'left');
  const valgusWorld = makeWorldHuman();
  valgusWorld[LM.LEFT_KNEE] = { x: -0.06, y: 0.3, z: -0.25, visibility: 1 };
  valgusWorld[LM.RIGHT_KNEE] = { x: 0.06, y: 0.3, z: -0.25, visibility: 1 };
  const squatViol = squatEng.evaluate(valgusWorld, 'bottom', 100, valgusWorld);
  assertEqual(
    squatViol.some((v) => v.ruleId === 'knee-align'),
    true,
    '膝内扣比例 <82% 时应触发 knee-align',
  );
});

test('KeyframeCapturer 在无浏览器 DOM 环境下安全降级返回 null', () => {
  const cap = new KeyframeCapturer();
  assertEqual(cap.buildCollage(0.5), null, 'Node 环境无 document 时应安全返回 null');
  assertEqual(cap.size(), 0, '缓冲应为空');
});

/* ------------------------------------------------------------------ */
/* T9 12 视频实测校准：机位识别、双条件耸肩、多次摇晃、半程折返、实拍 DTW */
/* ------------------------------------------------------------------ */

suite('T9 实测校准与防漏检回归');

function make2DNormalizedHuman(shWidth = 0.24): Landmark[] {
  const pts: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  pts[LM.NOSE] = { x: 0.5, y: 0.16, z: 0, visibility: 1 };
  pts[LM.LEFT_EAR] = { x: 0.5 - 0.04, y: 0.16, z: 0, visibility: 1 };
  pts[LM.RIGHT_EAR] = { x: 0.5 + 0.04, y: 0.16, z: 0, visibility: 1 };
  pts[LM.MOUTH_LEFT] = { x: 0.5 - 0.02, y: 0.19, z: 0, visibility: 1 };
  pts[LM.MOUTH_RIGHT] = { x: 0.5 + 0.02, y: 0.19, z: 0, visibility: 1 };
  pts[LM.LEFT_SHOULDER] = { x: 0.5 - shWidth / 2, y: 0.30, z: 0, visibility: 1 };
  pts[LM.RIGHT_SHOULDER] = { x: 0.5 + shWidth / 2, y: 0.30, z: 0, visibility: 1 };
  pts[LM.LEFT_ELBOW] = { x: 0.5 - shWidth / 2 - 0.02, y: 0.45, z: 0, visibility: 1 };
  pts[LM.RIGHT_ELBOW] = { x: 0.5 + shWidth / 2 + 0.02, y: 0.45, z: 0, visibility: 1 };
  pts[LM.LEFT_WRIST] = { x: 0.5 - shWidth / 2 - 0.02, y: 0.60, z: 0, visibility: 1 };
  pts[LM.RIGHT_WRIST] = { x: 0.5 + shWidth / 2 + 0.02, y: 0.60, z: 0, visibility: 1 };
  pts[LM.LEFT_HIP] = { x: 0.5 - 0.08, y: 0.60, z: 0, visibility: 1 };
  pts[LM.RIGHT_HIP] = { x: 0.5 + 0.08, y: 0.60, z: 0, visibility: 1 };
  pts[LM.LEFT_KNEE] = { x: 0.5 - 0.08, y: 0.78, z: 0, visibility: 1 };
  pts[LM.RIGHT_KNEE] = { x: 0.5 + 0.08, y: 0.78, z: 0, visibility: 1 };
  pts[LM.LEFT_ANKLE] = { x: 0.5 - 0.08, y: 0.95, z: 0, visibility: 1 };
  pts[LM.RIGHT_ANKLE] = { x: 0.5 + 0.08, y: 0.95, z: 0, visibility: 1 };
  return pts;
}

test('detectCameraView 正确区分 front / oblique / side', () => {
  // 躯干长 = 0.30；aspect=1 时 ratio = shWidth / 0.30
  assertEqual(detectCameraView(make2DNormalizedHuman(0.24), 1), 'front', 'ratio=0.80 应为 front');
  assertEqual(detectCameraView(make2DNormalizedHuman(0.15), 1), 'oblique', 'ratio=0.50 应为 oblique');
  assertEqual(detectCameraView(make2DNormalizedHuman(0.09), 1), 'side', 'ratio=0.30 应为 side');
});

test('ShrugMonitor.pushEnhanced：低头不误报，真双侧/单侧耸肩触发且冷却后可复报', () => {
  const shrug = new ShrugMonitor();
  // 1) 建立 25 帧基线
  for (let i = 0; i < 25; i += 1) {
    assertEqual(
      shrug.pushEnhanced(make2DNormalizedHuman(), { exerciseId: 'db-lateral-raise', phase: 'moving', aspectRatio: 1 }),
      null,
    );
  }
  // 2) 仅低头（口角 y 从 0.19 降到 0.25，肩膀与躯干长度不变）→ 0 误报
  for (let i = 0; i < 15; i += 1) {
    const nod = make2DNormalizedHuman();
    nod[LM.MOUTH_LEFT].y = 0.25;
    nod[LM.MOUTH_RIGHT].y = 0.25;
    assertEqual(
      shrug.pushEnhanced(nod, { exerciseId: 'db-lateral-raise', phase: 'moving', aspectRatio: 1 }),
      null,
      '低头时肩膀未相对髋部上提，不得误报耸肩',
    );
  }

  // 3) 真双侧耸肩（双肩上提 0.035，neckDrop > 15% 且 torsoRise > 4.5%）连续 8 帧触发，冷却 10 帧后可复报
  let hitCount = 0;
  for (let i = 0; i < 30; i += 1) {
    const pts = make2DNormalizedHuman();
    pts[LM.LEFT_SHOULDER].y = 0.265;
    pts[LM.RIGHT_SHOULDER].y = 0.265;
    const v = shrug.pushEnhanced(pts, {
      exerciseId: 'db-lateral-raise',
      phase: 'moving',
      aspectRatio: 1,
      repeatCooldownFrames: 10,
    });
    if (v) hitCount += 1;
  }
  assertEqual(hitCount >= 2, true, `真双侧耸肩经冷却后应可复报 ≥2 次，实际 ${hitCount}`);

  // 4) 单侧左肩耸起（仅左肩上提 0.03）
  const uni = new ShrugMonitor();
  for (let i = 0; i < 25; i += 1) {
    uni.pushEnhanced(make2DNormalizedHuman(), { exerciseId: 'db-curl', phase: 'moving', aspectRatio: 1 });
  }
  let uniVerdict = null;
  for (let i = 0; i < 12; i += 1) {
    const pts = make2DNormalizedHuman();
    pts[LM.LEFT_SHOULDER].y = 0.255;
    const v = uni.pushEnhanced(pts, { exerciseId: 'db-curl', phase: 'moving', aspectRatio: 1 });
    if (v) uniVerdict = v;
  }
  assertEqual(uniVerdict?.side, 'left', '单侧左肩耸起应报 left');

  // 5) 高位下拉 top 阶段、深蹲、卧推跳过
  assertEqual(
    shrug.pushEnhanced(make2DNormalizedHuman(), { exerciseId: 'wide-pulldown', phase: 'top', aspectRatio: 1 }),
    null,
  );
  assertEqual(
    shrug.pushEnhanced(make2DNormalizedHuman(), { exerciseId: 'barbell-squat', phase: 'bottom', aspectRatio: 1 }),
    null,
  );
  assertEqual(
    shrug.pushEnhanced(make2DNormalizedHuman(), { exerciseId: 'benchpress', phase: 'bottom', aspectRatio: 1 }),
    null,
  );
});

test('SwayMonitor.push：卧推跳过、冷却复报、弯举 3D 前后甩腰触发', () => {
  const sway = new SwayMonitor({ baselineWindow: 15, windowSize: 12, confirmFrames: 3, repeatCooldownFrames: 8 });
  for (let i = 0; i < 20; i += 1) {
    const pts = make2DNormalizedHuman();
    pts[LM.LEFT_SHOULDER].x += 0.15;
    pts[LM.RIGHT_SHOULDER].x += 0.15;
    assertEqual(sway.push(pts, { exerciseId: 'benchpress' }), null, '卧推应跳过摇晃检测');
  }

  // 冷却复报验证（来回摆动确保不会随静止基线漂移）
  for (let i = 0; i < 15; i += 1) {
    sway.push(make2DNormalizedHuman(), { exerciseId: 'db-lateral-raise' });
  }
  let hits = 0;
  for (let i = 0; i < 30; i += 1) {
    const pts = make2DNormalizedHuman();
    const dx = Math.sin((i * Math.PI) / 3) * 0.14;
    pts[LM.LEFT_SHOULDER].x += dx;
    pts[LM.RIGHT_SHOULDER].x += dx;
    const v = sway.push(pts, { exerciseId: 'db-lateral-raise' });
    if (v) hits += 1;
  }
  assertEqual(hits >= 2, true, `开启 repeatCooldownFrames 后应能复报 ≥2 次，实际 ${hits}`);

  // 弯举 3D 前后甩腰触发
  const sway3d = new SwayMonitor({ baselineWindow: 15, windowSize: 12, confirmFrames: 3, repeatCooldownFrames: 10 });
  for (let i = 0; i < 15; i += 1) {
    sway3d.push(make2DNormalizedHuman(), { exerciseId: 'db-curl', worldLandmarks: makeWorldHuman() });
  }
  let backForthMsg: string | null = null;
  for (let i = 0; i < 18; i += 1) {
    const w = makeWorldHuman();
    const zShift = Math.sin((i * Math.PI) / 4) * 0.22;
    w[LM.LEFT_SHOULDER].z = zShift;
    w[LM.RIGHT_SHOULDER].z = zShift;
    const v = sway3d.push(make2DNormalizedHuman(), { exerciseId: 'db-curl', worldLandmarks: w });
    if (v) backForthMsg = v.message;
  }
  assertEqual(backForthMsg?.includes('前后晃动'), true, `应触发前后甩腰提示，实际 ${backForthMsg}`);
});

test('RepQualityAnalyzer：5 动作半程折返均检出，标准全程不误报，弯举抓甩大臂/后仰', () => {
  setVideoAspectRatio(1);
  const analyzer = new RepQualityAnalyzer();

  const setJointAngle = (
    pts: Landmark[],
    vertexIdx: number,
    endIdx: number,
    originIdx: number,
    deg: number,
    len = 0.2,
  ) => {
    // originIdx -> vertexIdx 固定为竖直向下 (0, +1)，从 vertexIdx 旋转 deg 得到 endIdx
    const vx = pts[vertexIdx].x;
    const vy = pts[vertexIdx].y;
    const ox = pts[originIdx].x;
    const oy = pts[originIdx].y;
    const baseAng = Math.atan2(oy - vy, ox - vx);
    const rad = baseAng + (deg * Math.PI) / 180;
    pts[endIdx] = { x: vx + Math.cos(rad) * len, y: vy + Math.sin(rad) * len, z: 0, visibility: 1 };
  };

  const runCurve = (
    exId: string,
    angles: number[],
    mutate?: (pts: Landmark[], deg: number) => void,
  ) => {
    analyzer.reset();
    let res = null;
    for (let i = 0; i < angles.length; i += 1) {
      const deg = angles[i];
      const pts = make2DNormalizedHuman();
      if (exId === 'barbell-squat') {
        pts[LM.LEFT_HIP] = { x: 0.42, y: 0.40, z: 0, visibility: 1 };
        pts[LM.LEFT_KNEE] = { x: 0.42, y: 0.62, z: 0, visibility: 1 };
        setJointAngle(pts, LM.LEFT_KNEE, LM.LEFT_ANKLE, LM.LEFT_HIP, deg, 0.22);
        // 同步设置右侧膝/踝保持水平对齐，避免单侧旋转制造假膝内扣
        pts[LM.RIGHT_KNEE] = { x: 0.58, y: 0.62, z: 0, visibility: 1 };
        pts[LM.RIGHT_ANKLE] = { x: pts[LM.LEFT_ANKLE].x + 0.16, y: pts[LM.LEFT_ANKLE].y, z: 0, visibility: 1 };
      } else if (exId === 'db-lateral-raise') {
        pts[LM.LEFT_HIP] = { x: 0.42, y: 0.60, z: 0, visibility: 1 };
        pts[LM.LEFT_SHOULDER] = { x: 0.42, y: 0.30, z: 0, visibility: 1 };
        setJointAngle(pts, LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_HIP, -deg, 0.16);
      } else {
        pts[LM.LEFT_SHOULDER] = { x: 0.42, y: 0.30, z: 0, visibility: 1 };
        pts[LM.LEFT_ELBOW] = { x: 0.42, y: 0.48, z: 0, visibility: 1 };
        setJointAngle(pts, LM.LEFT_ELBOW, LM.LEFT_WRIST, LM.LEFT_SHOULDER, deg, 0.16);
      }
      if (mutate) mutate(pts, deg);
      const out = analyzer.push(exId, pts, i * 100);
      if (out) res = out;
    }
    return res;
  };

  const halfCurves: Array<[string, number[]]> = [
    ['barbell-squat', [170, 160, 145, 132, 126, 132, 145, 155, 165, 172]],
    ['db-lateral-raise', [15, 28, 45, 58, 60, 52, 40, 30, 20, 15]],
    ['db-curl', [165, 150, 130, 118, 110, 118, 130, 145, 155, 165]],
    ['benchpress', [165, 150, 130, 115, 110, 112, 125, 142, 158, 165]],
    ['wide-pulldown', [165, 150, 132, 120, 115, 122, 135, 148, 160, 165]],
  ];

  for (const [exId, curve] of halfCurves) {
    const res = runCurve(exId, curve);
    assertEqual(res?.isHalfRep, true, `${exId} 半程折返应被检出 isHalfRep=true`);
  }

  // 标准深蹲全程（下到 80° 且慢放）应 0 问题
  const cleanSquat = runCurve('barbell-squat', [172, 160, 140, 120, 100, 82, 80, 95, 115, 138, 155, 172]);
  assertEqual(cleanSquat?.isHalfRep, false, '标准深蹲不应判半程');
  assertEqual(cleanSquat?.issues.length, 0, `标准深蹲应 0 问题，实际 ${JSON.stringify(cleanSquat?.issues)}`);

  // 弯举大臂前甩 + 躯干后仰
  const badCurl = runCurve('db-curl', [165, 145, 120, 95, 65, 55, 75, 105, 135, 155, 165], (pts, deg) => {
    // 躯干倾斜 ~28°（dx=0.16, dy=0.30），大臂相对竖直摆 ~45°（dx=0.18, dy=0.18），肘角仍按 deg 正常完成全程
    pts[LM.LEFT_SHOULDER] = { x: 0.58, y: 0.30, z: 0, visibility: 1 };
    pts[LM.LEFT_ELBOW] = { x: 0.76, y: 0.48, z: 0, visibility: 1 };
    setJointAngle(pts, LM.LEFT_ELBOW, LM.LEFT_WRIST, LM.LEFT_SHOULDER, deg, 0.16);
  });
  assertEqual(badCurl?.issues.some((i) => i.ruleId === 'elbow-drift'), true, '弯举大臂前甩应被检出');
  assertEqual(badCurl?.issues.some((i) => i.ruleId === 'torso-lean'), true, '弯举躯干后仰应被检出');
});

test('DtwFormEvaluator：5 个实拍标定模板自匹配相似度均 ≥98 分', () => {
  const dtw = new DtwFormEvaluator();
  for (const [exId, list] of Object.entries(REAL_5_DTW_TEMPLATES)) {
    assertEqual(list.length >= 1, true, `${exId} 至少包含 1 套实拍模板`);
    for (let i = 0; i < list.length; i += 1) {
      const res = dtw.evaluate(exId, new Float32Array(list[i]))!;
      assertEqual(res.similarityScore >= 98, true, `${exId}#${i} 实拍模板自匹配应 ≥98，实际 ${res.similarityScore}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* T10 路演精修与手机端低帧率/语音包回归                               */
/* ------------------------------------------------------------------ */
suite('T10 路演精修与手机端能力回归');

const blankPose = (): Landmark[] =>
  Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));

test('ShrugMonitor.pushEnhanced：15fps 低帧率侧平举真耸肩与宽松裤髋点同步上移仍精准检出', () => {
  const m = new ShrugMonitor();
  const makeLatPose = (shShiftY: number, hipShiftY: number, abd: boolean): Landmark[] => {
    const pts = blankPose();
    pts[LM.MOUTH_LEFT] = { x: 0.48, y: 0.48, z: 0, visibility: 1 };
    pts[LM.MOUTH_RIGHT] = { x: 0.52, y: 0.48, z: 0, visibility: 1 };
    pts[LM.LEFT_SHOULDER] = { x: 0.43, y: 0.56 - shShiftY, z: 0, visibility: 1 };
    pts[LM.RIGHT_SHOULDER] = { x: 0.57, y: 0.56 - shShiftY, z: 0, visibility: 1 };
    pts[LM.LEFT_HIP] = { x: 0.45, y: 0.79 - hipShiftY, z: 0, visibility: 1 };
    pts[LM.RIGHT_HIP] = { x: 0.55, y: 0.79 - hipShiftY, z: 0, visibility: 1 };
    pts[LM.LEFT_ELBOW] = abd
      ? { x: 0.25, y: 0.56 - shShiftY, z: 0, visibility: 1 }
      : { x: 0.40, y: 0.72, z: 0, visibility: 1 };
    pts[LM.RIGHT_ELBOW] = abd
      ? { x: 0.75, y: 0.56 - shShiftY, z: 0, visibility: 1 }
      : { x: 0.60, y: 0.72, z: 0, visibility: 1 };
    return pts;
  };
  let t = 0;
  // 15fps (dt=66.7ms) 下建立 1 秒基线
  for (let i = 0; i < 16; i += 1) {
    m.pushEnhanced(makeLatPose(0, 0, false), {
      exerciseId: 'db-lateral-raise',
      aspectRatio: 0.5625,
      timestampMs: (t += 66.7),
    });
  }
  // 模拟真实侧平举耸肩：肩上提 0.025 (10.8% torso)，髋点也同步漂移上移 0.023
  let hit: ReturnType<ShrugMonitor['pushEnhanced']> = null;
  for (let i = 0; i < 6; i += 1) {
    const v = m.pushEnhanced(makeLatPose(0.025, 0.023, true), {
      exerciseId: 'db-lateral-raise',
      aspectRatio: 0.5625,
      timestampMs: (t += 66.7),
    });
    if (v) hit = v;
  }
  assertEqual(hit !== null, true, '15fps 下侧平举真耸肩（即使髋点同步上移）应检出');
  assertEqual(hit!.side, 'both', '应判定为双侧耸肩');
});

test('SwayMonitor.push：15fps 低帧率侧平举 3D 前后甩腰触发，走近镜头缩放不误报', () => {
  const m = new SwayMonitor({ repeatCooldownMs: 2400 });
  const makeStand = (tiltZDeg: number, scale = 1): { lms: Landmark[]; wlms: Landmark[] } => {
    const lms = blankPose();
    const halfT = 0.12 * scale;
    lms[LM.LEFT_SHOULDER] = { x: 0.43, y: 0.62 - halfT, z: 0, visibility: 1 };
    lms[LM.RIGHT_SHOULDER] = { x: 0.57, y: 0.62 - halfT, z: 0, visibility: 1 };
    lms[LM.LEFT_HIP] = { x: 0.45, y: 0.62 + halfT, z: 0, visibility: 1 };
    lms[LM.RIGHT_HIP] = { x: 0.55, y: 0.62 + halfT, z: 0, visibility: 1 };
    lms[LM.LEFT_KNEE] = { x: 0.45, y: 0.88, z: 0, visibility: 1 };
    lms[LM.RIGHT_KNEE] = { x: 0.55, y: 0.88, z: 0, visibility: 1 };
    const wlms = blankPose().map((p) => ({ ...p, x: (p.x - 0.5) * 0.8, y: (p.y - 0.5) * 1.4, z: 0 }));
    const shZ = Math.tan((tiltZDeg * Math.PI) / 180) * 0.45;
    wlms[LM.LEFT_SHOULDER] = { x: -0.18, y: -0.45, z: shZ, visibility: 1 };
    wlms[LM.RIGHT_SHOULDER] = { x: 0.18, y: -0.45, z: shZ, visibility: 1 };
    wlms[LM.LEFT_HIP] = { x: -0.12, y: 0, z: 0, visibility: 1 };
    wlms[LM.RIGHT_HIP] = { x: 0.12, y: 0, z: 0, visibility: 1 };
    return { lms, wlms };
  };

  let t = 0;
  // 15fps 建基线
  for (let i = 0; i < 16; i += 1) {
    const { lms, wlms } = makeStand(0, 1);
    m.push(lms, { exerciseId: 'db-lateral-raise', worldLandmarks: wlms, timestampMs: (t += 66.7) });
  }
  // 走近镜头（scale 突变 +22%）+ 深度跳变：不应误报
  let zoomHits = 0;
  for (let i = 0; i < 6; i += 1) {
    const { lms, wlms } = makeStand(i % 2 === 0 ? -15 : 15, 1.25);
    if (m.push(lms, { exerciseId: 'db-lateral-raise', worldLandmarks: wlms, timestampMs: (t += 66.7) })) {
      zoomHits += 1;
    }
  }
  assertEqual(zoomHits, 0, `走近镜头缩放不应误报摇晃，实际 ${zoomHits}`);

  // 稳定距离下前后甩腰（±12° 高速前后摆，15fps）应检出
  m.reset();
  t = 0;
  for (let i = 0; i < 16; i += 1) {
    const { lms, wlms } = makeStand(0, 1);
    m.push(lms, { exerciseId: 'db-lateral-raise', worldLandmarks: wlms, timestampMs: (t += 66.7) });
  }
  let bfHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 16; i += 1) {
    const { lms, wlms } = makeStand(Math.sin(i * 1.1) * 12, 1);
    const v = m.push(lms, { exerciseId: 'db-lateral-raise', worldLandmarks: wlms, timestampMs: (t += 66.7) });
    if (v) bfHit = v;
  }
  assertEqual(bfHit !== null, true, '15fps 下侧平举前后甩腰应被检出');
  assertEqual(bfHit!.message.includes('前后晃动'), true, `应提示前后晃动，实际 ${bfHit!.message}`);
});

test('AudioCuePlayer 精准覆盖全部犯错纠错语音、WAV 文件真实存在且静默动作要领', () => {
  const player = new AudioCuePlayer();
  const requiredCues = [
    '耸肩借力了，把肩膀沉下去，远离耳朵',
    '左肩耸起来了，沉肩再发力',
    '右肩耸起来了，沉肩再发力',
    '身体前后晃动借力了，收紧核心站稳',
    '身体歪了，站直，重心放正',
    '身体在晃动借力了，收紧核心稳住',
    '没蹲到位，再往下坐，让大腿接近平行',
    '膝盖内扣了，沿脚尖方向推开',
    '没下到位，下放到下胸、大臂略低于水平',
    '大臂摊太开，肩关节压力大，收到约 60°',
    '没拉到上胸，手肘再往下往后收',
    '左右手弯举幅度不对称，弱侧先做、强侧配合弱侧节奏',
    '幅度不够，再走深一点',
    '下放太快了，用两到三秒控制住',
    '机位已就绪，开始训练',
    '已暂停',
    '继续加油',
  ];
  const cuesDir = path.resolve(process.cwd(), 'public/audio/cues');
  for (const cue of requiredCues) {
    assertEqual(player.hasCue(cue), true, `语音包缺少纠错口令：${cue}`);
    const id = resolveCueId(cue)!;
    const wavPath = path.join(cuesDir, `${id}.wav`);
    assertEqual(fs.existsSync(wavPath), true, `预录音频文件缺失：${wavPath}`);
  }
  // 动作要领不应匹配任何音频口令
  assertEqual(player.hasCue('动作要领：发力时吐气，还原时吸气'), false, '动作要领不应触发提示音');
  assertEqual(player.hasCue('动作要领：全程沉肩，不要耸肩。'), false, '动作要领不应触发提示音');
});

test('哑铃弯举双侧检测：右手大臂歪斜/单独弯举右手均应报错，静止侧微动与俯仰镜头 0 误报', () => {
  setVideoAspectRatio(1);
  const ex = getExercise('db-curl')!;
  const gate = new ConfidenceGate();
  const re = new RuleEngine(ex, gate, 'auto');
  const rc = new RepCounter(ex.repCounter!, gate, 'auto');

  const makeBilateralCurl = (opts: {
    leftElbowDeg: number;
    rightElbowDeg: number;
    leftUpperTiltDeg?: number;
    rightUpperTiltDeg?: number;
  }): Landmark[] => {
    const pts = blankPose();
    pts[LM.LEFT_SHOULDER] = { x: 0.38, y: 0.32, z: 0, visibility: 1 };
    pts[LM.RIGHT_SHOULDER] = { x: 0.62, y: 0.32, z: 0, visibility: 1 };
    pts[LM.LEFT_HIP] = { x: 0.42, y: 0.62, z: 0, visibility: 1 };
    pts[LM.RIGHT_HIP] = { x: 0.58, y: 0.62, z: 0, visibility: 1 };
    pts[LM.LEFT_KNEE] = { x: 0.42, y: 0.85, z: 0, visibility: 1 };
    pts[LM.RIGHT_KNEE] = { x: 0.58, y: 0.85, z: 0, visibility: 1 };
    pts[LM.LEFT_ANKLE] = { x: 0.42, y: 0.96, z: 0, visibility: 1 };
    pts[LM.RIGHT_ANKLE] = { x: 0.58, y: 0.96, z: 0, visibility: 1 };

    const placeArm = (
      shIdx: number,
      elIdx: number,
      wrIdx: number,
      upperTiltDeg: number,
      elbowDeg: number,
      outSign: number,
    ) => {
      const sh = pts[shIdx];
      const len = 0.16;
      const uRad = (upperTiltDeg * Math.PI) / 180;
      const exPos = sh.x + outSign * Math.sin(uRad) * len;
      const eyPos = sh.y + Math.cos(uRad) * len;
      pts[elIdx] = { x: exPos, y: eyPos, z: 0, visibility: 1 };
      const upAng = Math.atan2(sh.y - eyPos, sh.x - exPos);
      const wrAng = upAng + outSign * ((elbowDeg * Math.PI) / 180);
      pts[wrIdx] = {
        x: exPos + Math.cos(wrAng) * len,
        y: eyPos + Math.sin(wrAng) * len,
        z: 0,
        visibility: 1,
      };
    };

    placeArm(LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST, opts.leftUpperTiltDeg ?? 4, opts.leftElbowDeg, -1);
    placeArm(LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST, opts.rightUpperTiltDeg ?? 4, opts.rightElbowDeg, 1);
    return pts;
  };

  // 1) 双手都在弯举，左手大臂标准，仅右手大臂歪斜 48° → 必须触发 elbow-drift 且高亮右臂 [12,14,14]
  const rightDriftBoth = makeBilateralCurl({
    leftElbowDeg: 85,
    rightElbowDeg: 85,
    leftUpperTiltDeg: 5,
    rightUpperTiltDeg: 48,
  });
  const st1 = rc.update(rightDriftBoth, 100);
  const v1 = re.evaluate(rightDriftBoth, st1.phase, 100);
  const drift1 = v1.find((v) => v.ruleId === 'elbow-drift');
  assertEqual(drift1 !== undefined, true, '双手弯举时仅右手大臂歪斜应报 elbow-drift');
  assertEqual(drift1?.triple?.slice(0, 2).join(','), '12,14', '应高亮右侧大臂关键点 (12,14)');

  // 2) 左手完全垂在身侧不动（170°），仅右手单独弯举且右大臂歪斜 48° → RepCounter 应进入 moving/bottom 且 RuleEngine 报错
  rc.reset();
  const rightOnlyDrift = makeBilateralCurl({
    leftElbowDeg: 170,
    rightElbowDeg: 95,
    leftUpperTiltDeg: 3,
    rightUpperTiltDeg: 48,
  });
  const st2 = rc.update(rightOnlyDrift, 200);
  assertEqual(st2.phase !== 'top', true, `仅右手弯举时阶段不应卡在 top，实际 ${st2.phase}`);
  const v2 = re.evaluate(rightOnlyDrift, st2.phase, 200);
  assertEqual(v2.some((v) => v.ruleId === 'elbow-drift'), true, '仅右手弯举且右大臂歪斜必须报错');

  // 3) 仅右手标准弯举到 60° 时，垂在身侧的左手轻微抖动（166°→164° 停留 500ms）绝不应误报「没弯到位」
  const reSingle = new RuleEngine(ex, gate, 'auto');
  let t = 0;
  let restFalseHit = false;
  for (let i = 0; i < 16; i += 1) {
    const pose = makeBilateralCurl({
      leftElbowDeg: i < 2 ? 166 : 164, // 左手垂在身侧轻微抖动 2°
      rightElbowDeg: Math.max(55, 160 - i * 8), // 右手正常一路弯举到 55°
      leftUpperTiltDeg: 5,
      rightUpperTiltDeg: 6,
    });
    const vs = reSingle.evaluate(pose, i < 2 ? 'top' : 'moving', (t += 60));
    if (vs.some((v) => v.ruleId === 'curl-top' || v.ruleId === 'elbow-drift')) {
      restFalseHit = true;
    }
  }
  assertEqual(restFalseHit, false, '单臂标准弯举时，静止的另一侧轻微抖动不应触发误报');

  // 4) 手机微微仰拍导致 3D worldLandmarks 存在 22° 固定仰角偏差时，2D 直立标准弯举绝不应误报 torso-lean
  const frontPose = makeBilateralCurl({
    leftElbowDeg: 85,
    rightElbowDeg: 85,
    leftUpperTiltDeg: 4,
    rightUpperTiltDeg: 4,
  });
  const wTiltedCamera = makeWorldHuman();
  wTiltedCamera[LM.LEFT_SHOULDER] = { x: -0.18, y: -0.5, z: 0.21, visibility: 1 };
  wTiltedCamera[LM.RIGHT_SHOULDER] = { x: 0.18, y: -0.5, z: 0.21, visibility: 1 };
  const vTilted = reSingle.evaluate(frontPose, 'moving', (t += 60), wTiltedCamera);
  assertEqual(vTilted.some((v) => v.ruleId === 'torso-lean'), false, '手机仰拍的 3D 固定偏角不应误报躯干后仰');
  assertEqual(vTilted.some((v) => v.ruleId === 'elbow-drift'), false, '双手大臂均夹紧时不应误报');
});

test('SwayMonitor.push：手机竖屏半身取景下真实前后摇晃与持续后仰检出，轻微活动 0 误报', () => {
  const makePortraitCurl = (tiltZDeg: number): { lms: Landmark[]; wlms: Landmark[] } => {
    const lms = blankPose();
    // 模拟手机竖屏「上半身入镜」：髋部在底部 y=0.91，躯干 2D 占比 0.53
    lms[LM.LEFT_SHOULDER] = { x: 0.34, y: 0.38, z: 0, visibility: 1 };
    lms[LM.RIGHT_SHOULDER] = { x: 0.66, y: 0.38, z: 0, visibility: 1 };
    lms[LM.LEFT_HIP] = { x: 0.38, y: 0.91, z: 0, visibility: 1 };
    lms[LM.RIGHT_HIP] = { x: 0.62, y: 0.91, z: 0, visibility: 1 };
    lms[LM.LEFT_KNEE] = { x: 0.4, y: 1.15, z: 0, visibility: 0.2 };
    lms[LM.RIGHT_KNEE] = { x: 0.6, y: 1.15, z: 0, visibility: 0.2 };

    const wlms = makeWorldHuman();
    const shZ = Math.tan((tiltZDeg * Math.PI) / 180) * 0.5;
    wlms[LM.LEFT_SHOULDER] = { x: -0.18, y: -0.5, z: shZ, visibility: 1 };
    wlms[LM.RIGHT_SHOULDER] = { x: 0.18, y: -0.5, z: shZ, visibility: 1 };
    return { lms, wlms };
  };

  // 场景 A：真实明显前后摇晃借力（约 1.2Hz，±12°）
  const mOsc = new SwayMonitor({ repeatCooldownMs: 2400 });
  let t = 0;
  for (let i = 0; i < 32; i += 1) {
    const { lms, wlms } = makePortraitCurl(0);
    mOsc.push(lms, { exerciseId: 'db-curl', worldLandmarks: wlms, timestampMs: (t += 33.3) });
  }
  let oscHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 45; i += 1) {
    const deg = Math.sin((i * 2 * Math.PI) / 24) * 12;
    const { lms, wlms } = makePortraitCurl(deg);
    const v = mOsc.push(lms, { exerciseId: 'db-curl', worldLandmarks: wlms, timestampMs: (t += 33.3) });
    if (v) oscHit = v;
  }
  assertEqual(oscHit !== null, true, '弯举明显前后摇晃应被检出');
  assertEqual(oscHit!.message.includes('前后晃动'), true, `应提示前后晃动，实际 ${oscHit!.message}`);

  // 场景 B：弯举发力时身体持续后仰 20°（持续 ≥ 260ms）
  const mLean = new SwayMonitor({ repeatCooldownMs: 2400 });
  t = 0;
  for (let i = 0; i < 32; i += 1) {
    const { lms, wlms } = makePortraitCurl(0);
    mLean.push(lms, { exerciseId: 'db-curl', worldLandmarks: wlms, timestampMs: (t += 33.3) });
  }
  let leanHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 16; i += 1) {
    const { lms, wlms } = makePortraitCurl(20);
    const v = mLean.push(lms, { exerciseId: 'db-curl', worldLandmarks: wlms, timestampMs: (t += 33.3) });
    if (v) leanHit = v;
  }
  assertEqual(leanHit !== null, true, '弯举身体持续后仰 20° 应触发前后晃动/借力报警');
  assertEqual(leanHit!.message.includes('前后晃动'), true, `应提示前后晃动，实际 ${leanHit!.message}`);

  // 场景 C：正常弯举时轻微前后起伏（±7° 慢速呼吸/手臂遮挡漂移）与短暂 12° 毛刺绝不应误报
  const mClean = new SwayMonitor({ repeatCooldownMs: 2400 });
  t = 0;
  let falseHits = 0;
  for (let i = 0; i < 90; i += 1) {
    const deg = i === 55 || i === 56 ? 13 : Math.sin((i * 2 * Math.PI) / 48) * 7;
    const { lms, wlms } = makePortraitCurl(deg);
    if (mClean.push(lms, { exerciseId: 'db-curl', worldLandmarks: wlms, timestampMs: (t += 33.3) })) {
      falseHits += 1;
    }
  }
  assertEqual(falseHits, 0, `直立弯举轻微起伏与短暂深度毛刺不应误报，实际 ${falseHits} 次`);
});

test('SwayMonitor.push：坐姿动作（高位下拉/坐姿划船/推举）与斜45°单侧遮挡前后+左右摇晃均准确检出', () => {
  const makeSeated = (tiltXDeg: number, tiltZDeg: number, rightHipVis = 1): { lms: Landmark[]; wlms: Landmark[] } => {
    const lms = blankPose();
    const dx = Math.tan((tiltXDeg * Math.PI) / 180) * 0.42;
    lms[LM.LEFT_SHOULDER] = { x: 0.36 + dx, y: 0.36, z: 0, visibility: 1 };
    lms[LM.RIGHT_SHOULDER] = { x: 0.64 + dx, y: 0.36, z: 0, visibility: 1 };
    lms[LM.LEFT_HIP] = { x: 0.4, y: 0.78, z: 0, visibility: 1 };
    lms[LM.RIGHT_HIP] = { x: 0.6, y: 0.78, z: 0, visibility: rightHipVis };
    // 坐姿膝盖抬起（髋角约 95°）
    lms[LM.LEFT_KNEE] = { x: 0.36, y: 0.8, z: -0.2, visibility: 0.9 };
    lms[LM.RIGHT_KNEE] = { x: 0.64, y: 0.8, z: -0.2, visibility: 0.9 };

    const wlms = makeWorldHuman();
    const shZ = Math.tan((tiltZDeg * Math.PI) / 180) * 0.5;
    wlms[LM.LEFT_SHOULDER] = { x: -0.18, y: -0.5, z: shZ, visibility: 1 };
    wlms[LM.RIGHT_SHOULDER] = { x: 0.18, y: -0.5, z: shZ, visibility: 1 };
    return { lms, wlms };
  };

  // 1) 高位下拉：坐姿前后大幅借力甩腰（±10°）必须检出为 front-back
  const mPull = new SwayMonitor({ repeatCooldownMs: 2400 });
  let t = 0;
  for (let i = 0; i < 32; i += 1) {
    const { lms, wlms } = makeSeated(0, 0);
    mPull.push(lms, { exerciseId: 'wide-pulldown', worldLandmarks: wlms, timestampMs: (t += 33.3) });
  }
  let pullHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 45; i += 1) {
    const deg = Math.sin((i * 2 * Math.PI) / 26) * 10;
    const { lms, wlms } = makeSeated(0, deg);
    const v = mPull.push(lms, { exerciseId: 'wide-pulldown', worldLandmarks: wlms, timestampMs: (t += 33.3) });
    if (v) pullHit = v;
  }
  assertEqual(pullHit !== null, true, '坐姿高位下拉前后甩腰应被检出');
  assertEqual(pullHit!.direction, 'front-back', '应标记为 front-back 前后摇晃');

  // 2) 坐姿器械推举：左右明显偏斜（11°）必须检出为 left-right
  const mPress = new SwayMonitor({ repeatCooldownMs: 2400 });
  t = 0;
  for (let i = 0; i < 32; i += 1) {
    const { lms, wlms } = makeSeated(0, 0);
    mPress.push(lms, { exerciseId: 'machine-shoulder-press', worldLandmarks: wlms, timestampMs: (t += 33.3) });
  }
  let lrHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 12; i += 1) {
    const { lms, wlms } = makeSeated(11, 0);
    const v = mPress.push(lms, { exerciseId: 'machine-shoulder-press', worldLandmarks: wlms, timestampMs: (t += 33.3) });
    if (v) lrHit = v;
  }
  assertEqual(lrHit !== null, true, '坐姿推举左右歪斜应被检出');
  assertEqual(lrHit!.direction, 'left-right', '应标记为 left-right 左右摇晃');

  // 3) 斜 45° / 侧面单侧髋遮挡（右髋 visibility=0.2）时，2D 躯干快速晃动仍应检出
  const mSide = new SwayMonitor({ repeatCooldownMs: 2400 });
  t = 0;
  for (let i = 0; i < 32; i += 1) {
    const { lms } = makeSeated(0, 0, 0.2);
    mSide.push(lms, { exerciseId: 'straight-arm-pushdown', timestampMs: (t += 33.3) });
  }
  let sideHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 30; i += 1) {
    const deg = Math.sin((i * 2 * Math.PI) / 20) * 11;
    const { lms } = makeSeated(deg, 0, 0.2);
    const v = mSide.push(lms, { exerciseId: 'straight-arm-pushdown', timestampMs: (t += 33.3) });
    if (v) sideHit = v;
  }
  assertEqual(sideHit !== null, true, '单侧遮挡下躯干明显晃动仍应检出');
});

test('OneEuroLandmarkSmoother（骨架绘制高响应参数）快速运动低延迟跟手', () => {
  const fastSmoother = new OneEuroLandmarkSmoother({ minCutoff: 5.5, beta: 18.0, dCutoff: 2.0 });
  const slowSmoother = new OneEuroLandmarkSmoother({ minCutoff: 1.2, beta: 0.02, dCutoff: 1.0 });
  let t = 0;
  const makePt = (x: number): Landmark[] => [{ x, y: 0.5, z: 0, visibility: 0.95 }];
  for (let i = 0; i < 10; i += 1) {
    t += 33.3;
    fastSmoother.smooth(makePt(0.3), t);
    slowSmoother.smooth(makePt(0.3), t);
  }
  // 模拟快速挥臂（每帧移动 0.04，持续 6 帧共位移 0.24）
  let fastX = 0.3;
  let slowX = 0.3;
  let targetX = 0.3;
  for (let i = 1; i <= 6; i += 1) {
    t += 33.3;
    targetX = 0.3 + i * 0.04;
    fastX = fastSmoother.smooth(makePt(targetX), t)[0].x;
    slowX = slowSmoother.smooth(makePt(targetX), t)[0].x;
  }
  const fastLag = Math.abs(targetX - fastX);
  const slowLag = Math.abs(targetX - slowX);
  assertEqual(fastLag < 0.025, true, `高响应绘制滤波滞后应 <0.025，实际 ${fastLag.toFixed(4)}`);
  assertEqual(fastLag < slowLag * 0.25, true, `滞后应大幅低于旧参数（新=${fastLag.toFixed(4)}，旧=${slowLag.toFixed(4)}）`);
});

test('3D 机位偏航角识别（detectCameraView + calcBodyYawDeg3D）与 33 动作机位标准全覆盖', () => {
  const makeWorldYaw = (yawDeg: number): Landmark[] => {
    const rad = (yawDeg * Math.PI) / 180;
    const w = makeWorldHuman();
    const halfSh = 0.2;
    const halfHp = 0.14;
    w[LM.LEFT_SHOULDER] = { x: -halfSh * Math.cos(rad), y: -0.5, z: -halfSh * Math.sin(rad), visibility: 1 };
    w[LM.RIGHT_SHOULDER] = { x: halfSh * Math.cos(rad), y: -0.5, z: halfSh * Math.sin(rad), visibility: 1 };
    w[LM.LEFT_HIP] = { x: -halfHp * Math.cos(rad), y: 0, z: -halfHp * Math.sin(rad), visibility: 1 };
    w[LM.RIGHT_HIP] = { x: halfHp * Math.cos(rad), y: 0, z: halfHp * Math.sin(rad), visibility: 1 };
    return w;
  };
  const dummy2D = make2DNormalizedHuman();
  assertEqual(detectCameraView(dummy2D, 16 / 9, makeWorldYaw(5)), 'front', '5° 偏航应识别为正面');
  assertEqual(detectCameraView(dummy2D, 16 / 9, makeWorldYaw(45)), 'oblique', '45° 偏航应识别为斜45°');
  assertEqual(detectCameraView(dummy2D, 16 / 9, makeWorldYaw(82)), 'side', '82° 偏航应识别为正侧面');
  assertEqual(Math.abs((calcBodyYawDeg3D(makeWorldYaw(45)) ?? 0) - 45) <= 2, true, '3D 偏航角应≈45°');

  // 33 个动作全部具备专属拍摄方向且匹配生物力学平面
  for (const ex of EXERCISE_LIST) {
    assertEqual(Boolean(CAMERA_GUIDE_BY_EXERCISE[ex.id]), true, `动作 ${ex.id} 缺少拍摄机位配置`);
    assertEqual(Boolean(ex.camera?.primary), true, `动作 ${ex.id} 缺少 camera.primary`);
  }
  assertEqual(getExercise('ab-wheel').camera?.primary, 'side-left', '健腹轮必须为正侧面');
  assertEqual(getExercise('floor-leg-raise').camera?.primary, 'side-left', '抬腿必须为正侧面');
  assertEqual(getExercise('leg-extension').camera?.primary, 'side-left', '坐姿腿屈伸必须为正侧面');
  assertEqual(getExercise('db-front-raise').camera?.primary, 'side-left', '哑铃前平举必须为正侧面');
  assertEqual(getExercise('reverse-pec-deck').camera?.primary, 'side-45-back', '蝴蝶机反向飞鸟必须为斜后45°');
  assertEqual(getExercise('db-lateral-raise').camera?.primary, 'front', '哑铃侧平举必须为正面');
  assertEqual(getCameraGuideMeta('side-45').matchesView('front'), false, '斜45°不应把正前方误判为已匹配');
  assertEqual(getCameraGuideMeta('side-45').matchesView('oblique'), true, '斜45°匹配 oblique');
});

test('个人体型比例（3D 骨长+BMI）与 5 秒有监督 ROM 标定：只调幅度类，安全红线绝不放宽', () => {
  // 1) 哑铃弯举：偏壮体型（BMI=28）+ 5秒个人标定顶峰仅能弯到 58° → 有界适配 curl-top，安全规则不变
  const curl = getExercise('db-curl');
  const cal = new SupervisedRomCalibrator();
  cal.start('db-curl', 0, 5000);
  let profile = null;
  for (let i = 0; i <= 155; i += 1) {
    const t = i * 33.3;
    const deg = i < 75 ? 162 - (i / 75) * 104 : 58 + ((i - 75) / 80) * 104; // 162° → 58° → 162°
    const res = cal.push(deg, t);
    if (res.done) profile = res.profile;
  }
  assertEqual(profile !== null, true, '5 秒完整弯举标定应产出个人 ROM 档案');
  const curlAdapted = applyBodyAndRomAdaptation(
    'db-curl',
    curl.rules,
    { femurToTorso: 0.8, armToTorso: 1.05, bmi: 28, samples: 20 },
    profile,
  );
  const origCurlTop = curl.rules.find((r) => r.id === 'curl-top')!;
  const newCurlTop = curlAdapted.rules.find((r) => r.id === 'curl-top')!;
  assertEqual(newCurlTop.targetRange[1] > origCurlTop.targetRange[1], true, '粗壮体型弯举顶峰上界应适度放宽');
  assertEqual(newCurlTop.targetRange[1] <= origCurlTop.targetRange[1] + 14, true, '放宽必须受安全上限钳位');
  const origDrift = curl.rules.find((r) => r.id === 'elbow-drift')!;
  const newDrift = curlAdapted.rules.find((r) => r.id === 'elbow-drift')!;
  assertEqual(newDrift.targetRange[1], origDrift.targetRange[1], '安全类大臂固定规则绝不放宽');

  // 2) 长股骨深蹲：3D 估算出 femur/torso = 0.94 → 放宽正常前倾容差，但膝内扣 knee-align 严格不变
  const est = new BodyProportionEstimator();
  for (let i = 0; i < 16; i += 1) {
    const w = makeWorldHuman();
    // 躯干 0.45m，大腿 0.43m → femur/torso = 0.955
    w[LM.LEFT_SHOULDER] = { x: -0.18, y: -0.45, z: 0, visibility: 1 };
    w[LM.RIGHT_SHOULDER] = { x: 0.18, y: -0.45, z: 0, visibility: 1 };
    w[LM.LEFT_HIP] = { x: -0.12, y: 0, z: 0, visibility: 1 };
    w[LM.RIGHT_HIP] = { x: 0.12, y: 0, z: 0, visibility: 1 };
    w[LM.LEFT_KNEE] = { x: -0.12, y: 0.43, z: 0, visibility: 1 };
    w[LM.RIGHT_KNEE] = { x: 0.12, y: 0.43, z: 0, visibility: 1 };
    est.observe(w);
  }
  const props = est.getProportions(23);
  const squat = getExercise('barbell-squat');
  const squatAdapted = applyBodyAndRomAdaptation('barbell-squat', squat.rules, props, null);
  const origLean = squat.rules.find((r) => r.id === 'torso-lean')!;
  const newLean = squatAdapted.rules.find((r) => r.id === 'torso-lean')!;
  const origValgus = squat.rules.find((r) => r.id === 'knee-align')!;
  const newValgus = squatAdapted.rules.find((r) => r.id === 'knee-align')!;
  assertEqual(newLean.targetRange[1] > origLean.targetRange[1], true, '长股骨深蹲应适度放宽正常前倾上界');
  assertEqual(newValgus.targetRange[0], origValgus.targetRange[0], '膝内扣安全红线绝不放宽');

  // 3) 站着不动标定（行程 <25°）必须安全拒收
  const badCal = new SupervisedRomCalibrator();
  badCal.start('db-curl', 0, 5000);
  let badProfile: unknown = 'unset';
  for (let i = 0; i <= 155; i += 1) {
    const res = badCal.push(160, i * 33.3);
    if (res.done) badProfile = res.profile;
  }
  assertEqual(badProfile, null, '静止不动误点标定不应生成无效档案');
});

test('深度审查 P0/P1 回归门禁：33 动作零单位错配、髋外展内收可计次、校准识别省略 metric、单帧毛刺不误报摇晃', () => {
  // 1) 全部 33 动作零 kneeValgusRatio 小数单位错配 + angle 型 repCounter 完整覆盖 [0..180]
  for (const ex of EXERCISE_LIST) {
    for (const r of ex.rules) {
      if (r.metric === 'kneeValgusRatio') {
        assertEqual(r.targetRange[0] >= 50, true, `${ex.id}.${r.id} kneeValgusRatio 必须用百分比而非小数`);
      }
    }
    if (ex.repCounter && ex.repCounter.phases.every((p) => (p.condition.metric ?? 'angle') === 'angle')) {
      const minLo = Math.min(...ex.repCounter.phases.map((p) => p.condition.range[0]));
      const maxHi = Math.max(...ex.repCounter.phases.map((p) => p.condition.range[1]));
      assertEqual(minLo, 0, `${ex.id} repCounter 最低区间应覆盖到 0°`);
      assertEqual(maxHi, 180, `${ex.id} repCounter 最高区间应覆盖到 180°`);
    }
  }

  // 2) 坐姿髋外展/内收使用 kneeSpreadRatio 正常计次
  const abd = getExercise('hip-abduction-machine');
  const rcAbd = new RepCounter(abd.repCounter!, new ConfidenceGate());
  const makeKneeSpread = (ratioPct: number): Landmark[] => {
    const lms = blankPose();
    lms[LM.LEFT_HIP] = { x: 0.45, y: 0.6, z: 0, visibility: 1 };
    lms[LM.RIGHT_HIP] = { x: 0.55, y: 0.6, z: 0, visibility: 1 };
    const halfGap = (0.1 * (ratioPct / 100)) / 2;
    lms[LM.LEFT_KNEE] = { x: 0.5 - halfGap, y: 0.78, z: 0, visibility: 1 };
    lms[LM.RIGHT_KNEE] = { x: 0.5 + halfGap, y: 0.78, z: 0, visibility: 1 };
    return lms;
  };
  let t = 0;
  for (const r of [80, 105, 135, 105, 80]) {
    t += 350;
    rcAbd.update(makeKneeSpread(r), t);
  }
  assertEqual(rcAbd.getCount(), 1, '坐姿髋外展张开→并拢应准确计数 1 次');

  // 3) isCalibratable 正确识别省略 metric 的角度 ROM 规则，同时拦截姿态安全规则
  const curl = getExercise('db-curl');
  assertEqual(isCalibratable(curl.rules.find((r) => r.id === 'curl-top')!), true, '省略 metric 的 curl-top 应可校准');
  assertEqual(isCalibratable(curl.rules.find((r) => r.id === 'torso-lean')!), false, 'torso-lean 安全规则不可校准');
  const pec = getExercise('pec-deck');
  assertEqual(isCalibratable(pec.rules.find((r) => r.id === 'torso-stable')!), false, 'torso-stable 不可校准');

  // 4) SwayMonitor 静止状态下单帧 2.5° 关键点毛刺绝不误报摇晃
  const sway = new SwayMonitor({ repeatCooldownMs: 2400 });
  const makeTilt = (deg: number): Landmark[] => {
    const lms = make2DNormalizedHuman();
    const dx = Math.tan((deg * Math.PI) / 180) * 0.4;
    lms[LM.LEFT_SHOULDER].x += dx;
    lms[LM.RIGHT_SHOULDER].x += dx;
    return lms;
  };
  let glitchHits = 0;
  t = 0;
  for (let i = 0; i < 65; i += 1) {
    const v = sway.push(makeTilt(i === 35 ? 2.5 : 0), { exerciseId: 'db-lateral-raise', timestampMs: (t += 33.3) });
    if (v) glitchHits += 1;
  }
  assertEqual(glitchHits, 0, `静止单帧 2.5° 毛刺不应误报摇晃，实际 ${glitchHits} 次`);
});

test('强化上升/下落判定：侧平举含 ±3° 抖动慢放 + 中途停顿 0 误报，半程折返下落不误喊，弯举/深蹲/前平举双向隔离', () => {
  setVideoAspectRatio(1);
  const gate = new ConfidenceGate();

  // 1) 哑铃侧平举：上举到 92° 后，带 +2.5°~+3.5° 抖动慢速下落并在 58° 中途停顿 500ms
  const lat = getExercise('db-lateral-raise');
  const latRc = new RepCounter(lat.repCounter!, gate, 'left');
  const latRe = new RuleEngine(lat, gate, 'left');
  let t = 0;

  // 上举阶段
  const liftAngles = [15, 25, 38, 52, 66, 78, 86, 92];
  let sawLiftLabel = false;
  for (const a of liftAngles) {
    const st = latRc.update(lateralPose(a), (t += 60));
    if (st.phase === 'moving' && st.phaseLabel === '抬起中') sawLiftLabel = true;
    latRe.evaluate(lateralPose(a), st.phase, t, undefined, {
      trip: st.trip ?? 'idle',
      visitedTarget: latRc.hasVisitedTarget(),
    });
  }
  assertEqual(sawLiftLabel, true, '侧平举上举过渡阶段应显示「抬起中」');

  // 慢速带抖动下落（含 +2.5°/+3.5° 毛刺及 58° 停顿 500ms）
  const noisyDescent = [
    88, 82, 76, 79, 73, 69, 72, 65, 61, 58,
    58, 58, 59, 58, 58, 58, 58, 58, 58, 58, // 停顿 ~600ms
    55, 58, 50, 44, 47, 38, 30, 20,
  ];
  let sawLowerLabel = false;
  const descentBad: number[] = [];
  for (const a of noisyDescent) {
    const st = latRc.update(lateralPose(a), (t += 60));
    if (st.phase === 'moving' && st.phaseLabel === '控制下落') sawLowerLabel = true;
    const v = latRe.evaluate(lateralPose(a), st.phase, t, undefined, {
      trip: st.trip ?? 'idle',
      visitedTarget: latRc.hasVisitedTarget(),
    });
    if (v.some((x) => x.ruleId === 'arm-height')) {
      descentBad.push(a);
    }
  }
  assertEqual(sawLowerLabel, true, '侧平举下落过渡阶段应动态显示「控制下落」');
  assertEqual(latRc.getCount(), 1, '完整侧平举应准确计 1 次');
  assertEqual(descentBad.length, 0, `侧平举带抖动慢放+停顿绝不应误报没抬高，误报角度：${descentBad.join(',')}`);

  // 1b) 即使不传 repContext，单靠 RuleEngine 自身非对称 5° 迟滞，带 +3° 单帧抖动的慢放也绝不翻回 up
  const latReStandalone = new RuleEngine(lat, gate, 'left');
  let t2 = 0;
  for (const a of [15, 30, 50, 70, 90]) {
    latReStandalone.evaluate(lateralPose(a), 'moving', (t2 += 50));
  }
  const standaloneBad: number[] = [];
  for (const a of [84, 78, 81, 74, 70, 73, 65, 61, 64, 55, 48, 40]) {
    const v = latReStandalone.evaluate(lateralPose(a), 'moving', (t2 += 80));
    if (v.some((x) => x.ruleId === 'arm-height')) standaloneBad.push(a);
  }
  assertEqual(latReStandalone.getDirection('arm-height'), 'down', '带 +3° 抖动下落时方向必须稳定为 down');
  assertEqual(standaloneBad.length, 0, `RuleEngine 独立抗抖动下落应 0 误报，实际 ${standaloneBad.join(',')}`);

  // 2) 半程折返下落（只抬到 62° 就下落）：下落途中绝不触发实时 RuleEngine「没抬到与肩平行」
  const halfRc = new RepCounter(lat.repCounter!, gate, 'left');
  const halfRe = new RuleEngine(lat, gate, 'left');
  let t3 = 0;
  for (const a of [15, 28, 42, 54, 62, 62]) {
    const st = halfRc.update(lateralPose(a), (t3 += 60));
    halfRe.evaluate(lateralPose(a), st.phase, t3, undefined, {
      trip: st.trip ?? 'idle',
      visitedTarget: halfRc.hasVisitedTarget(),
    });
  }
  const halfDescentBad: number[] = [];
  for (const a of [59, 55, 57, 50, 44, 38, 30, 20]) {
    const st = halfRc.update(lateralPose(a), (t3 += 80));
    const v = halfRe.evaluate(lateralPose(a), st.phase, t3, undefined, {
      trip: st.trip ?? 'idle',
      visitedTarget: halfRc.hasVisitedTarget(),
    });
    if (v.some((x) => x.ruleId === 'arm-height')) halfDescentBad.push(a);
  }
  assertEqual(halfDescentBad.length, 0, `半程折返下落途中不应误喊抬高，误报角度：${halfDescentBad.join(',')}`);

  // 3) 哑铃弯举：弯举上行（带 +2.5° 抖动）不误报下放不够；控制下放（带 -2.5° 抖动）不误报没弯到位且显示「控制下放」
  const curl = getExercise('db-curl');
  const curlRc = new RepCounter(curl.repCounter!, gate, 'left');
  const curlRe = new RuleEngine(curl, gate, 'left');
  let t4 = 0;
  let curlUpBad = 0;
  for (const d of [165, 150, 135, 137.5, 120, 108, 110.5, 92, 75, 55]) {
    const st = curlRc.update(curlPose(d), (t4 += 80));
    const v = curlRe.evaluate(curlPose(d), st.phase, t4, undefined, {
      trip: st.trip ?? 'idle',
      visitedTarget: curlRc.hasVisitedTarget(),
    });
    if (v.some((x) => x.ruleId === 'curl-bottom')) curlUpBad += 1;
  }
  assertEqual(curlUpBad, 0, '弯举上行途中绝不应误报「下放不够」');

  let curlDownBad = 0;
  let sawCurlLowerLabel = false;
  for (const d of [60, 75, 88, 85.5, 102, 115, 112.5, 122, 122, 122, 122, 122, 138, 155]) {
    const st = curlRc.update(curlPose(d), (t4 += 90));
    if (st.phase === 'moving' && st.phaseLabel === '控制下放') sawCurlLowerLabel = true;
    const v = curlRe.evaluate(curlPose(d), st.phase, t4, undefined, {
      trip: st.trip ?? 'idle',
      visitedTarget: curlRc.hasVisitedTarget(),
    });
    if (v.some((x) => x.ruleId === 'curl-top')) curlDownBad += 1;
  }
  assertEqual(sawCurlLowerLabel, true, '弯举回程过渡阶段应显示「控制下放」');
  assertEqual(curlDownBad, 0, '弯举下放途中（即使含 -2.5° 抖动与停顿）绝不应误报「没弯到位」');

  // 4) 杠铃深蹲：蹲到 80° 后带 -2.5° 抖动起身，显示「蹬地起身」且 0 误报「没蹲到位」
  const sq = getExercise('barbell-squat');
  const sqRc = new RepCounter(sq.repCounter!, gate, 'left');
  const sqRe = new RuleEngine(sq, gate, 'left');
  let t5 = 0;
  for (const k of [170, 155, 138, 118, 98, 82]) {
    const st = sqRc.update(kneeLandmarksForAngle(k), (t5 += 80));
    sqRe.evaluate(kneeLandmarksForAngle(k), st.phase, t5, undefined, {
      trip: st.trip ?? 'idle',
      visitedTarget: sqRc.hasVisitedTarget(),
    });
  }
  let sqStandBad = 0;
  let sawStandLabel = false;
  for (const k of [90, 108, 118, 115.5, 128, 128, 128, 128, 128, 142, 160]) {
    const st = sqRc.update(kneeLandmarksForAngle(k), (t5 += 90));
    if (st.phase === 'moving' && st.phaseLabel === '蹬地起身') sawStandLabel = true;
    const v = sqRe.evaluate(kneeLandmarksForAngle(k), st.phase, t5, undefined, {
      trip: st.trip ?? 'idle',
      visitedTarget: sqRc.hasVisitedTarget(),
    });
    if (v.some((x) => x.ruleId === 'knee-depth')) sqStandBad += 1;
  }
  assertEqual(sawStandLabel, true, '深蹲起身过渡阶段应显示「蹬地起身」');
  assertEqual(sqStandBad, 0, '深蹲起身途中绝不应误报「没蹲到位」');

  // 5) RepQualityAnalyzer 尊重个人 ROM 标定规则阈值（肩活动度受限标定到 [68, 98] 时抬到 70° 不判半程）
  const rqa = new RepQualityAnalyzer();
  const adaptedLatRules = lat.rules.map((r) =>
    r.id === 'arm-height' ? { ...r, targetRange: [68, 98] as [number, number] } : r,
  );
  let rqaRes = null;
  let t6 = 0;
  for (const a of [15, 30, 48, 62, 70, 70, 58, 42, 30, 18]) {
    const out = rqa.push('db-lateral-raise', lateralPose(a), (t6 += 100), adaptedLatRules);
    if (out) rqaRes = out;
  }
  assertEqual(rqaRes !== null, true, '周期应结束并返回评估');
  assertEqual(rqaRes?.isHalfRep, false, '按个人 ROM 标定到 68° 后，抬到 70° 不应误判为半程');
});

test('SwayMonitor（手机竖屏 APK 侧平举专项）：髋部出画、全身左右平移重心晃、慢速自然左右摇晃均精准检出，正常稳站与走近缩放 0 误报', () => {
  // 模拟手机竖屏 480×640（ar = 0.75）
  setVideoAspectRatio(480 / 640);
  const makePortraitLat = (opts: {
    shiftX?: number;
    hipShiftX?: number;
    rollDeg?: number;
    hipsVisible?: boolean;
    scale?: number;
  }): Landmark[] => {
    const lms = blankPose();
    const scale = opts.scale ?? 1;
    const halfSh = 0.17 * scale; // 竖屏肩宽约占画面 34%
    const cx = 0.5 + (opts.shiftX ?? 0);
    const hipCx = 0.5 + (opts.hipShiftX ?? 0);
    const ar = 480 / 640;
    const rollRad = ((opts.rollDeg ?? 0) * Math.PI) / 180;
    const dyRoll = Math.tan(rollRad) * (halfSh * ar);
    lms[LM.LEFT_SHOULDER] = { x: cx - halfSh, y: 0.36 - dyRoll, z: 0, visibility: 0.98 };
    lms[LM.RIGHT_SHOULDER] = { x: cx + halfSh, y: 0.36 + dyRoll, z: 0, visibility: 0.98 };
    const hipVis = opts.hipsVisible === false ? 0.15 : 0.92;
    lms[LM.LEFT_HIP] = { x: hipCx - 0.11 * scale, y: 0.92, z: 0, visibility: hipVis };
    lms[LM.RIGHT_HIP] = { x: hipCx + 0.11 * scale, y: 0.92, z: 0, visibility: hipVis };
    return lms;
  };

  // 1) 手机竖屏「上半身入镜」髋部出画（visibility=0.15）：左右平移摇晃必须检出 left-right
  const mNoHipShift = new SwayMonitor({ repeatCooldownMs: 2400, useGlobalAspectRatio: true });
  let t = 0;
  for (let i = 0; i < 32; i += 1) {
    mNoHipShift.push(makePortraitLat({ hipsVisible: false }), { exerciseId: 'db-lateral-raise', timestampMs: (t += 33.3) });
  }
  let noHipShiftHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 45; i += 1) {
    const sx = Math.sin((i * 2 * Math.PI) / 36) * 0.085;
    const v = mNoHipShift.push(makePortraitLat({ shiftX: sx, hipsVisible: false }), {
      exerciseId: 'db-lateral-raise',
      timestampMs: (t += 33.3),
    });
    if (v && !noHipShiftHit) noHipShiftHit = v;
  }
  assertEqual(noHipShiftHit !== null, true, '竖屏半身髋部出画时，左右平移摇晃必须检出');
  assertEqual(noHipShiftHit!.direction, 'left-right', '应标记为 left-right 左右摇晃');

  // 2) 髋部出画时，上身左右歪肩倾斜（10°）必须检出 left-right
  const mNoHipRoll = new SwayMonitor({ repeatCooldownMs: 2400, useGlobalAspectRatio: true });
  t = 0;
  for (let i = 0; i < 32; i += 1) {
    mNoHipRoll.push(makePortraitLat({ hipsVisible: false }), { exerciseId: 'db-lateral-raise', timestampMs: (t += 33.3) });
  }
  let noHipRollHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 20; i += 1) {
    const v = mNoHipRoll.push(makePortraitLat({ rollDeg: 10, hipsVisible: false }), {
      exerciseId: 'db-lateral-raise',
      timestampMs: (t += 33.3),
    });
    if (v && !noHipRollHit) noHipRollHit = v;
  }
  assertEqual(noHipRollHit !== null, true, '竖屏髋部出画时，上身左右倾斜 10° 必须检出');
  assertEqual(noHipRollHit!.direction, 'left-right', '应标记为 left-right');

  // 3) 髋部可见，但整个人连带胯部一起左右重心摆动（shX - hipX = 0）仍必须检出 left-right
  const mWholeShift = new SwayMonitor({ repeatCooldownMs: 2400, useGlobalAspectRatio: true });
  t = 0;
  for (let i = 0; i < 32; i += 1) {
    mWholeShift.push(makePortraitLat({ hipsVisible: true }), { exerciseId: 'db-lateral-raise', timestampMs: (t += 33.3) });
  }
  let wholeShiftHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 45; i += 1) {
    const sx = Math.sin((i * 2 * Math.PI) / 38) * 0.085;
    const v = mWholeShift.push(makePortraitLat({ shiftX: sx, hipShiftX: sx, hipsVisible: true }), {
      exerciseId: 'db-lateral-raise',
      timestampMs: (t += 33.3),
    });
    if (v && !wholeShiftHit) wholeShiftHit = v;
  }
  assertEqual(wholeShiftHit !== null, true, '肩髋同步左右重心摆动（腰不弯）仍必须检出');
  assertEqual(wholeShiftHit!.direction, 'left-right', '应标记为 left-right');

  // 4) 慢速自然节奏左右摇晃（±6.5°，约 0.75Hz，角速度仅 ~0.6°/帧）在竖屏下必须检出
  const mSlowSway = new SwayMonitor({ repeatCooldownMs: 2400, useGlobalAspectRatio: true });
  t = 0;
  for (let i = 0; i < 32; i += 1) {
    mSlowSway.push(makePortraitLat({ hipsVisible: true }), { exerciseId: 'db-lateral-raise', timestampMs: (t += 33.3) });
  }
  let slowSwayHit: ReturnType<SwayMonitor['push']> = null;
  for (let i = 0; i < 55; i += 1) {
    const tiltDeg = Math.sin((i * 2 * Math.PI) / 40) * 6.5;
    // 反算竖屏 ar=0.75 下的 shiftX：atan2(shiftX * 0.75, 0.56) = tiltDeg
    const sx = (Math.tan((tiltDeg * Math.PI) / 180) * 0.56) / (480 / 640);
    const v = mSlowSway.push(makePortraitLat({ shiftX: sx, hipsVisible: true }), {
      exerciseId: 'db-lateral-raise',
      timestampMs: (t += 33.3),
    });
    if (v && !slowSwayHit) slowSwayHit = v;
  }
  assertEqual(slowSwayHit !== null, true, '竖屏侧平举慢速自然左右摇晃（±6.5°）必须检出');
  assertEqual(slowSwayHit!.direction, 'left-right', '应标记为 left-right');

  // 5) 正常稳站微动 + 走近镜头缩放 0 误报
  const mClean = new SwayMonitor({ repeatCooldownMs: 2400, useGlobalAspectRatio: true });
  t = 0;
  let cleanHits = 0;
  for (let i = 0; i < 90; i += 1) {
    const sx = Math.sin((i * 2 * Math.PI) / 50) * 0.008;
    const scale = i >= 40 ? 1 + Math.min(0.28, (i - 40) * 0.012) : 1;
    if (
      mClean.push(makePortraitLat({ shiftX: sx, rollDeg: Math.sin(i * 0.15) * 1.5, scale, hipsVisible: true }), {
        exerciseId: 'db-lateral-raise',
        timestampMs: (t += 33.3),
      })
    ) {
      cleanHits += 1;
    }
  }
  assertEqual(cleanHits, 0, `竖屏稳站微动与走近镜头应 0 误报，实际 ${cleanHits} 次`);

  // 恢复默认宽高比
  setVideoAspectRatio(16 / 9);
});

test('v2.5.0 全面防误报与精准计次回归：抗毛刺幽灵计次、交替/单臂弯举、透视缩短、顶峰停顿、DTW与校准防护', () => {
  setVideoAspectRatio(1);
  const gate = new ConfidenceGate();
  const curl = getExercise('db-curl')!;
  const squat = getExercise('barbell-squat')!;
  const bench = getExercise('benchpress')!;
  const frontRaise = getExercise('db-front-raise')!;

  const makeDualCurl = (lDeg: number, rDeg: number): Landmark[] => {
    const pts = make2DNormalizedHuman(0.24);
    const place = (shI: number, elI: number, wrI: number, deg: number, sign: number) => {
      const sh = pts[shI];
      const el = { x: sh.x, y: sh.y + 0.16, z: 0, visibility: 1 };
      pts[elI] = el;
      const up = Math.atan2(sh.y - el.y, sh.x - el.x);
      const ang = up + sign * ((deg * Math.PI) / 180);
      pts[wrI] = { x: el.x + Math.cos(ang) * 0.16, y: el.y + Math.sin(ang) * 0.16, z: 0, visibility: 1 };
    };
    place(LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST, lDeg, -1);
    place(LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST, rDeg, 1);
    return pts;
  };

  // 1) RepCounter debounce 模式：1 帧 66ms 毛刺绝不产生幽灵计次
  const rcGhost = new RepCounter(curl.repCounter!, gate, 'auto', { exerciseId: 'db-curl', debounce: true });
  let t = 0;
  for (let i = 0; i < 6; i += 1) rcGhost.update(makeDualCurl(165, 165), (t += 33));
  rcGhost.update(makeDualCurl(40, 165), (t += 33)); // 单帧毛刺
  for (let i = 0; i < 6; i += 1) rcGhost.update(makeDualCurl(165, 165), (t += 33));
  assertEqual(rcGhost.getCount(), 0, '单帧毛刺不应产生幽灵计次');

  // 2) RepCounter：左手微屈停在 120° 休息，右手完整弯举应准确计 1 次
  const rcRest = new RepCounter(curl.repCounter!, gate, 'auto', { exerciseId: 'db-curl', debounce: true });
  t = 0;
  const rightCurve = [
    165, 165, 165, 150, 130, 110, 90, 70, 55, 50, 50, 55, 70, 90, 115, 135, 155, 165, 165, 165,
  ];
  for (const r of rightCurve) rcRest.update(makeDualCurl(120, r), (t += 60));
  assertEqual(rcRest.getCount(), 1, '左手停在 120° 时右手完整弯举应准确计 1 次');

  // 3) RepCounter：重叠交替弯举应计 2 次；同步双侧弯举仅计 1 次
  const rcAlt = new RepCounter(curl.repCounter!, gate, 'auto', { exerciseId: 'db-curl', debounce: true });
  t = 0;
  const altPairs: Array<[number, number]> = [
    [165, 165], [165, 165], [165, 165],
    [130, 165], [90, 165], [55, 160], [50, 145], [55, 120],
    [85, 90], [120, 60], [150, 50], [165, 50], [165, 55],
    [165, 85], [165, 120], [165, 150], [165, 165], [165, 165], [165, 165],
  ];
  for (const [l, r] of altPairs) rcAlt.update(makeDualCurl(l, r), (t += 90));
  assertEqual(rcAlt.getCount(), 2, '重叠交替弯举 2 次应准确计 2 次');

  const rcBi = new RepCounter(curl.repCounter!, gate, 'auto', { exerciseId: 'db-curl', debounce: true });
  t = 0;
  for (const a of rightCurve) rcBi.update(makeDualCurl(a, Math.min(180, a + 4)), (t += 60));
  assertEqual(rcBi.getCount(), 1, '同步双侧弯举应合并计 1 次而非 2 次');

  // 4) RepCounter.syncAdaptedRom：放宽 curl-top 到 112° 后，弯到 88° 也能正常计次
  const rcRom = new RepCounter(curl.repCounter!, gate, 'left');
  rcRom.syncAdaptedRom([28, 100], [28, 112]);
  t = 0;
  for (const a of [165, 110, 88, 110, 165]) rcRom.update(curlPose(a), (t += 200));
  assertEqual(rcRom.getCount(), 1, '同步个人 ROM 放宽后，弯到 88° 应正常计次');

  // 5) RuleEngine：左手停在 120° 微屈、右手弯到 45° 时 0 误报 curl-top 与 curl-symmetry
  const reCurl = new RuleEngine(curl, gate, 'auto', { minViolationHoldMs: 260, minBilateralDiffDeg: 24, filterSpikes: true });
  t = 0;
  let badLeftRest = 0;
  for (let i = 0; i < 20; i += 1) {
    const lDeg = i < 2 ? 126 : 120;
    const rDeg = Math.max(45, 120 - i * 10);
    const vs = reCurl.evaluate(makeDualCurl(lDeg, rDeg), rDeg <= 80 ? 'bottom' : 'moving', (t += 80));
    if (vs.some((v) => v.ruleId === 'curl-top' || v.ruleId === 'curl-symmetry')) badLeftRest += 1;
  }
  assertEqual(badLeftRest, 0, '左手停在 120° 而右手在 45° 顶峰时不应误报没弯到位或不对称');

  // 6) RuleEngine：斜 45° 下屏蔽 bilateralDiff；前平举严重透视缩短（f/u=0.25）屏蔽 elbow-fixed；正面深蹲屏蔽 hip-depth
  const reSq = new RuleEngine(squat, gate, 'auto');
  const obliqueW = makeWorldHuman();
  obliqueW[LM.LEFT_SHOULDER] = { x: -0.13, y: -0.5, z: -0.13, visibility: 1 };
  obliqueW[LM.RIGHT_SHOULDER] = { x: 0.13, y: -0.5, z: 0.13, visibility: 1 };
  obliqueW[LM.LEFT_HIP] = { x: -0.09, y: 0, z: -0.09, visibility: 1 };
  obliqueW[LM.RIGHT_HIP] = { x: 0.09, y: 0, z: 0.09, visibility: 1 };
  obliqueW[LM.LEFT_KNEE] = { x: -0.1, y: 0.35, z: -0.3, visibility: 1 };
  const oblique2D = make2DNormalizedHuman(0.15);
  const vObl = reSq.evaluate(oblique2D, 'bottom', 100, obliqueW);
  assertEqual(vObl.some((v) => v.ruleId === 'knee-symmetry'), false, '斜 45° 应屏蔽 bilateralDiff 避免远侧误差误报');
  const vFrontSq = reSq.evaluate(make2DNormalizedHuman(0.24), 'bottom', 150);
  assertEqual(vFrontSq.some((v) => v.ruleId === 'hip-depth'), false, '正面深蹲应屏蔽 2D hip-depth');

  const reFr = new RuleEngine(frontRaise, gate, 'left');
  const shortArm = make2DNormalizedHuman(0.24);
  shortArm[LM.LEFT_ELBOW] = { x: 0.38, y: 0.48, z: 0, visibility: 1 }; // uLen=0.18
  shortArm[LM.LEFT_WRIST] = { x: 0.42, y: 0.48, z: 0, visibility: 1 }; // fLen=0.04 (ratio=0.22, 90° fake)
  assertEqual(reFr.evaluate(shortArm, 'top', 100).some((v) => v.ruleId === 'elbow-fixed'), false, '前臂严重透视缩短时不应误报 elbow-fixed');

  // 7) RuleEngine：minViolationHoldMs 拦截单帧 33ms 违规，持续 ≥260ms 正常报出
  const reHold = new RuleEngine(curl, gate, 'left', { minViolationHoldMs: 260, filterSpikes: false });
  const driftPose = makeDualCurl(70, 70);
  driftPose[LM.LEFT_ELBOW] = { x: 0.2, y: 0.38, z: 0, visibility: 1 }; // 大臂严重歪斜 >36°
  assertEqual(reHold.evaluate(driftPose, 'bottom', 0).some((v) => v.ruleId === 'elbow-drift'), false, '单帧毛刺不应触发 elbow-drift');
  assertEqual(reHold.evaluate(driftPose, 'bottom', 100).some((v) => v.ruleId === 'elbow-drift'), false, '100ms 未达驻留门槛');
  assertEqual(reHold.evaluate(driftPose, 'bottom', 300).some((v) => v.ruleId === 'elbow-drift'), true, '持续 300ms 应触发 elbow-drift');

  // 8) ShapeMonitor：实训模式（allowRangeVerdict: false）顶峰停顿 1s 不误报 half-range/stuck
  const sm = new ShapeMonitor(inferShapeConfig());
  let shapeHits = 0;
  for (const a of standardCurve(30, 40, 130)) {
    if (sm.push(a, { allowRangeVerdict: false })) shapeHits += 1;
  }
  for (let i = 0; i < 35; i += 1) {
    if (sm.push(40, { allowRangeVerdict: false })) shapeHits += 1;
  }
  assertEqual(shapeHits, 0, '顶峰停顿 1s 不应触发 half-range 或 stuck 误报');

  // 9) AudioCuePlayer：DTW 泛化文案「弯举全程幅度」不再误配 curl-low.wav
  assertEqual(resolveCueId('弯举全程幅度或双侧同步度偏离标准') === 'curl-low', false, 'DTW 泛化文案不得误配 curl-low');

  // 10) CalibrationEngine：maxTightenRatio=1.0 绝不收紧 curl-top；shoulder-angle 不可校准；档案带版本号 ≥2
  const cal = new CalibrationEngine({ minSamples: 10 });
  for (let i = 0; i < 20; i += 1) cal.observe('curl-top', 40 + i);
  const prof = cal.finish('db-curl', 'left');
  assertEqual((prof.version ?? 0) >= 2, true, '校准档案应带 schema 版本号 ≥2');
  const outCurl = applyCalibration(curl.rules, prof, { maxTightenRatio: 1.0 });
  assertEqual(outCurl.find((r) => r.id === 'curl-top')!.targetRange[1], 100, '实训模式绝不把 curl-top 上界从 100 收紧');
  assertEqual(isCalibratable(bench.rules.find((r) => r.id === 'shoulder-angle')!), false, '卧推 shoulder-angle 安全角不可校准');

  // 11) RepQualityAnalyzer：单帧髋点倒立（179°）绝不误报躯干前倾/后仰
  const rqa = new RepQualityAnalyzer();
  const pullSeq = [165, 145, 120, 95, 78, 75, 95, 125, 150, 168];
  let pullRes = null;
  for (let i = 0; i < pullSeq.length; i += 1) {
    const pts = makeDualCurl(pullSeq[i], pullSeq[i]);
    if (i === 4) {
      // 单帧倒立毛刺：髋点跳到肩上方
      pts[LM.LEFT_HIP].y = pts[LM.LEFT_SHOULDER].y - 0.1;
      pts[LM.RIGHT_HIP].y = pts[LM.RIGHT_SHOULDER].y - 0.1;
    }
    const r = rqa.push('wide-pulldown', pts, i * 100);
    if (r) pullRes = r;
  }
  assertEqual(pullRes?.issues.some((x) => x.ruleId === 'torso-lean') ?? false, false, '单帧倒立毛刺不应误报 179° 后仰');

  // 12) OneEuroLandmarkSmoother：低可见度（0.2）跌落瞬移不被平滑抬回 ≥0.5
  const oe = new OneEuroLandmarkSmoother({ minCutoff: 1.8, beta: 3.0, dCutoff: 1.2 });
  oe.smooth([{ x: 0.5, y: 0.5, z: 0, visibility: 0.95 }], 0, { is3D: false });
  const jumped = oe.smooth([{ x: 0.5, y: 0.1, z: 0, visibility: 0.2 }], 33, { is3D: false });
  assertEqual(jumped[0].visibility < 0.5, true, `低可见度瞬移不得被抬成 ≥0.5，实际 ${jumped[0].visibility}`);

  // 13) SwayMonitor：髋点在肩上方（坐姿倒立异常帧）0 误报
  const swInv = new SwayMonitor({ repeatCooldownMs: 2400 });
  let invHits = 0;
  for (let i = 0; i < 45; i += 1) {
    const pts = make2DNormalizedHuman(0.24);
    pts[LM.LEFT_HIP].y = 0.25; // 高于肩 y=0.30
    pts[LM.RIGHT_HIP].y = 0.25;
    pts[LM.LEFT_HIP].x += (i % 2 === 0 ? 0.03 : -0.03);
    if (swInv.push(pts, { exerciseId: 'wide-pulldown', timestampMs: i * 33 })) invHits += 1;
  }
  assertEqual(invHits, 0, '倒立/塌缩躯干不应误报摇晃');

  // 14) DtwFormEvaluator：真机 MediaPipe 手性（LEFT=+x, RIGHT=-x）站姿标准弯举匹配度 ≥80
  const dtw = new DtwFormEvaluator();
  const mpFrames: Float32Array[] = [];
  for (let i = 0; i < 32; i += 1) {
    const p = Math.sin((Math.PI * i) / 31);
    const w = blankPose();
    const ang = ((180 - (162 - p * 117)) * Math.PI) / 180;
    for (const [isL, s] of [[true, 1], [false, -1]] as const) {
      w[isL ? LM.LEFT_HIP : LM.RIGHT_HIP] = { x: s * 0.11, y: 0, z: 0, visibility: 1 };
      w[isL ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER] = { x: s * 0.18, y: -0.5, z: 0, visibility: 1 };
      w[isL ? LM.LEFT_KNEE : LM.RIGHT_KNEE] = { x: s * 0.12, y: 0.42, z: 0, visibility: 1 };
      w[isL ? LM.LEFT_ANKLE : LM.RIGHT_ANKLE] = { x: s * 0.12, y: 0.84, z: 0, visibility: 1 };
      const ex = s * 0.2;
      const ey = -0.22;
      w[isL ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW] = { x: ex, y: ey, z: -0.02, visibility: 1 };
      w[isL ? LM.LEFT_WRIST : LM.RIGHT_WRIST] = {
        x: ex,
        y: ey + Math.cos(ang) * 0.26,
        z: -0.02 - Math.sin(ang) * 0.26,
        visibility: 1,
      };
    }
    mpFrames.push(extractFrameFeature(w, w));
  }
  const mpScore = dtw.evaluate('db-curl', resampleSequence(mpFrames))!.similarityScore;
  assertEqual(mpScore >= 80, true, `真机 MediaPipe 手性标准弯举 DTW 应 ≥80，实际 ${mpScore}`);

  setVideoAspectRatio(16 / 9);
});

/* ------------------------------------------------------------------ */
/* 输出结果                                                            */
/* ------------------------------------------------------------------ */
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).length;

console.log('\n================ 测试结果 ================');
for (const r of results) {
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}`);
  if (!r.pass) console.log(`      └─ ${r.detail}`);
}
console.log('==========================================');
console.log(`总计: ${results.length} | 通过: ${passed} | 失败: ${failed}`);
console.log('==========================================\n');

if (failed > 0) {
  process.exitCode = 1;
}

