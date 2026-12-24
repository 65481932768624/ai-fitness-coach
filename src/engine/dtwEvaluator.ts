/**
 * dtwEvaluator —— 5 大核心动作 3D 时序模板 DTW 评估器。
 *
 * 借鉴 lguibr/Mimeflow（3D 单位骨骼向量 + 时序匹配）：
 * - 不看单帧硬阈值，而是比较「整次动作 32 帧 3D 骨骼与关节轨迹」与标准模板的时序对齐距离。
 * - 使用 Sakoe-Chiba 带限动态时间规整（band = 5），兼容快慢节奏差异，耗时 < 1ms。
 * - 支持通过 registerTemplate() 注入实拍标定出的标准模板，覆盖内置运动学模板。
 */

import { LM } from '../constants/landmarks';
import type { Landmark } from '../types/pose';
import { FEAT_DIM, PRIORITY_FIVE_IDS, SEQ_LEN } from './featureExtractor';
import { extractUnitBoneVectors } from './pose3d';
import { REAL_5_DTW_TEMPLATES } from './templates/real5Templates';

export interface DtwEvaluation {
  /** 0-100 分，越高越贴近标准 3D 动作曲线 */
  similarityScore: number;
  /** 原始加权 DTW 平均步距 */
  distance: number;
  /** 偏差最大的阶段 */
  worstPhase: '起始' | '离心' | '极值' | '向心';
  /** 偏差最大的身体区域 */
  deviatedRegion: string | null;
  /** 仅在明显偏离时输出的克制建议（宁可放过，不可错杀） */
  advice: string | null;
}

interface ExerciseDtwSpec {
  /** [32 * 44] 标准轨迹模板列表（优先真机实拍模板 + 运动学标准模板兜底） */
  templates: Float32Array[];
  /** 44 维特征权重 */
  weights: Float32Array;
  /** 特征组描述（用于归因哪一块偏离最多） */
  regionGroups: Array<{ label: string; indices: number[]; advice: string }>;
  /** 分数映射灵敏度（越高越严格） */
  decayScale: number;
}

const DEFAULT_BAND = 5;

/* ------------------------------------------------------------------ */
/* 运动学标准 3D 骨骼合成器（生成与人体局部坐标系一致的 32×44 模板）   */
/* ------------------------------------------------------------------ */

function blankWorld(): Landmark[] {
  const arr: Landmark[] = Array.from({ length: 33 }, () => ({
    x: 0,
    y: 0,
    z: 0,
    visibility: 1,
  }));
  return arr;
}

function setPt(w: Landmark[], idx: number, x: number, y: number, z: number): void {
  w[idx] = { x, y, z, visibility: 1 };
}

function deg2rad(d: number): number {
  return (d * Math.PI) / 180;
}

function angle3(a: Landmark, b: Landmark, c: Landmark): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v1z = a.z - b.z;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const v2z = c.z - b.z;
  const l1 = Math.hypot(v1x, v1y, v1z);
  const l2 = Math.hypot(v2x, v2y, v2z);
  if (l1 < 1e-6 || l2 < 1e-6) return 0;
  const cos = Math.min(1, Math.max(-1, (v1x * v2x + v1y * v2y + v1z * v2z) / (l1 * l2)));
  return Math.round((Math.acos(cos) * 180) / Math.PI);
}

function worldToFeature44(w: Landmark[]): Float32Array {
  const feat = new Float32Array(FEAT_DIM);
  feat.set(extractUnitBoneVectors(w), 0);
  const triples: Array<[number, number, number]> = [
    [LM.LEFT_HIP, LM.LEFT_KNEE, LM.LEFT_ANKLE],
    [LM.RIGHT_HIP, LM.RIGHT_KNEE, LM.RIGHT_ANKLE],
    [LM.LEFT_SHOULDER, LM.LEFT_HIP, LM.LEFT_KNEE],
    [LM.RIGHT_SHOULDER, LM.RIGHT_HIP, LM.RIGHT_KNEE],
    [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST],
    [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST],
    [LM.LEFT_HIP, LM.LEFT_SHOULDER, LM.LEFT_ELBOW],
    [LM.RIGHT_HIP, LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW],
  ];
  for (let i = 0; i < triples.length; i += 1) {
    const [a, b, c] = triples[i];
    feat[36 + i] = angle3(w[a], w[b], w[c]) / 180;
  }
  return feat;
}

/** 平滑三角波 p ∈ [0, 1]（0 → 1 → 0） */
function repCurve(tNorm: number): number {
  // 使用半正弦平方近似真实发力节奏
  return Math.sin(Math.PI * tNorm);
}

/** 生成标准杠铃深蹲 3D 模板（躯干自然前倾 22°，膝角 172°→72°→172°） */
function buildSquatTemplate(): Float32Array {
  const out = new Float32Array(SEQ_LEN * FEAT_DIM);
  for (let t = 0; t < SEQ_LEN; t += 1) {
    const p = repCurve(t / (SEQ_LEN - 1));
    const w = blankWorld();
    const lean = deg2rad(8 + p * 16); // 8° → 24°
    const thighFwd = deg2rad(8 + p * 74); // 大腿相对竖直前倾角
    const shinFwd = deg2rad(4 + p * 22); // 小腿微微前倾
    const thighLen = 0.42;
    const shinLen = 0.42;
    const torsoLen = 0.5;

    for (const side of [-1, 1] as const) {
      const x = side * 0.14;
      const hx = x;
      const hy = 0;
      const hz = 0;
      const sx = x;
      const sy = -Math.cos(lean) * torsoLen;
      const sz = -Math.sin(lean) * torsoLen;
      const kx = x * 1.04;
      const ky = Math.cos(thighFwd) * thighLen;
      const kz = -Math.sin(thighFwd) * thighLen;
      const ax = x;
      const ay = ky + Math.cos(shinFwd) * shinLen;
      const az = kz + Math.sin(shinFwd) * shinLen;

      setPt(w, side === -1 ? LM.LEFT_HIP : LM.RIGHT_HIP, hx, hy, hz);
      setPt(w, side === -1 ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER, sx, sy, sz);
      setPt(w, side === -1 ? LM.LEFT_KNEE : LM.RIGHT_KNEE, kx, ky, kz);
      setPt(w, side === -1 ? LM.LEFT_ANKLE : LM.RIGHT_ANKLE, ax, ay, az);
      // 手扶杠铃
      setPt(w, side === -1 ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW, sx + side * 0.14, sy + 0.18, sz + 0.08);
      setPt(w, side === -1 ? LM.LEFT_WRIST : LM.RIGHT_WRIST, sx + side * 0.18, sy - 0.04, sz + 0.05);
    }
    out.set(worldToFeature44(w), t * FEAT_DIM);
  }
  return out;
}

/** 生成标准哑铃弯举 3D 模板（大臂稳定垂直，肘角 162°→45°→162°） */
function buildCurlTemplate(): Float32Array {
  const out = new Float32Array(SEQ_LEN * FEAT_DIM);
  for (let t = 0; t < SEQ_LEN; t += 1) {
    const p = repCurve(t / (SEQ_LEN - 1));
    const w = blankWorld();
    const elbowDeg = 162 - p * 117; // 162° → 45°
    const forearmUp = deg2rad(180 - elbowDeg);
    const upperLen = 0.28;
    const foreLen = 0.26;

    for (const side of [-1, 1] as const) {
      const sx = side * 0.18;
      const sy = -0.5;
      setPt(w, side === -1 ? LM.LEFT_HIP : LM.RIGHT_HIP, side * 0.11, 0, 0);
      setPt(w, side === -1 ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER, sx, sy, 0);
      setPt(w, side === -1 ? LM.LEFT_KNEE : LM.RIGHT_KNEE, side * 0.12, 0.42, 0);
      setPt(w, side === -1 ? LM.LEFT_ANKLE : LM.RIGHT_ANKLE, side * 0.12, 0.84, 0);

      const ex = sx + side * 0.02;
      const ey = sy + upperLen;
      const ez = -0.02;
      setPt(w, side === -1 ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW, ex, ey, ez);

      const wx = ex;
      const wy = ey + Math.cos(forearmUp) * foreLen;
      const wz = ez - Math.sin(forearmUp) * foreLen;
      setPt(w, side === -1 ? LM.LEFT_WRIST : LM.RIGHT_WRIST, wx, wy, wz);
    }
    out.set(worldToFeature44(w), t * FEAT_DIM);
  }
  return out;
}

/** 生成标准哑铃侧平举 3D 模板（躯干直立，外展 15°→92°→15°，肘微屈 ~168°） */
function buildLateralRaiseTemplate(): Float32Array {
  const out = new Float32Array(SEQ_LEN * FEAT_DIM);
  for (let t = 0; t < SEQ_LEN; t += 1) {
    const p = repCurve(t / (SEQ_LEN - 1));
    const w = blankWorld();
    const abduct = deg2rad(15 + p * 77); // 15° → 92°
    const foreBend = abduct + deg2rad(12);
    const upperLen = 0.28;
    const foreLen = 0.26;

    for (const side of [-1, 1] as const) {
      const sx = side * 0.18;
      const sy = -0.5;
      setPt(w, side === -1 ? LM.LEFT_HIP : LM.RIGHT_HIP, side * 0.11, 0, 0);
      setPt(w, side === -1 ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER, sx, sy, 0);
      setPt(w, side === -1 ? LM.LEFT_KNEE : LM.RIGHT_KNEE, side * 0.12, 0.42, 0);
      setPt(w, side === -1 ? LM.LEFT_ANKLE : LM.RIGHT_ANKLE, side * 0.12, 0.84, 0);

      const ex = sx + side * Math.sin(abduct) * upperLen;
      const ey = sy + Math.cos(abduct) * upperLen;
      const ez = -0.04 * p;
      setPt(w, side === -1 ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW, ex, ey, ez);

      const wx = ex + side * Math.sin(foreBend) * foreLen;
      const wy = ey + Math.cos(foreBend) * foreLen;
      const wz = ez - 0.04;
      setPt(w, side === -1 ? LM.LEFT_WRIST : LM.RIGHT_WRIST, wx, wy, wz);
    }
    out.set(worldToFeature44(w), t * FEAT_DIM);
  }
  return out;
}

/** 生成标准杠铃卧推 3D 模板（肘角 155°→68°→155°，大臂夹角 ~60°） */
function buildBenchpressTemplate(): Float32Array {
  const out = new Float32Array(SEQ_LEN * FEAT_DIM);
  for (let t = 0; t < SEQ_LEN; t += 1) {
    const p = repCurve(t / (SEQ_LEN - 1));
    const w = blankWorld();
    // 卧姿：肩在 z=0，向上推为 -z 方向（或局部坐标系相对躯干 forward）
    const upperDrop = deg2rad(20 + p * 68); // 推起时大臂向上，底端大臂接近水平略下沉
    const armTorsoSweep = deg2rad(60); // 60° 夹角
    const upperLen = 0.28;
    const foreLen = 0.26;

    for (const side of [-1, 1] as const) {
      const sx = side * 0.19;
      const sy = -0.48;
      setPt(w, side === -1 ? LM.LEFT_HIP : LM.RIGHT_HIP, side * 0.12, 0, 0);
      setPt(w, side === -1 ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER, sx, sy, 0);
      setPt(w, side === -1 ? LM.LEFT_KNEE : LM.RIGHT_KNEE, side * 0.16, 0.36, -0.2);
      setPt(w, side === -1 ? LM.LEFT_ANKLE : LM.RIGHT_ANKLE, side * 0.16, 0.72, -0.05);

      const ex = sx + side * Math.sin(upperDrop) * Math.sin(armTorsoSweep) * upperLen;
      const ey = sy + Math.sin(upperDrop) * Math.cos(armTorsoSweep) * upperLen;
      const ez = -Math.cos(upperDrop) * upperLen;
      setPt(w, side === -1 ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW, ex, ey, ez);

      // 小臂始终尽量垂直地面（朝 -z 推起）
      const wx = ex;
      const wy = ey;
      const wz = ez - foreLen;
      setPt(w, side === -1 ? LM.LEFT_WRIST : LM.RIGHT_WRIST, wx, wy, wz);
    }
    out.set(worldToFeature44(w), t * FEAT_DIM);
  }
  return out;
}

/** 生成标准宽距高位下拉 3D 模板（微后仰 ~10°，肘角 165°→75°→165°） */
function buildPulldownTemplate(): Float32Array {
  const out = new Float32Array(SEQ_LEN * FEAT_DIM);
  for (let t = 0; t < SEQ_LEN; t += 1) {
    const p = repCurve(t / (SEQ_LEN - 1));
    const w = blankWorld();
    const lean = deg2rad(8 + p * 4); // 轻微稳定后仰 8°→12°
    const torsoLen = 0.5;
    const abductDeg = 158 - p * 108; // 大臂从上举 158° 下拉到 50°
    const abduct = deg2rad(abductDeg);
    const elbowDeg = 165 - p * 90; // 165° → 75°
    const upperLen = 0.28;
    const foreLen = 0.26;

    for (const side of [-1, 1] as const) {
      const hx = side * 0.13;
      const sx = side * 0.18;
      const sy = -Math.cos(lean) * torsoLen;
      const sz = Math.sin(lean) * torsoLen;
      setPt(w, side === -1 ? LM.LEFT_HIP : LM.RIGHT_HIP, hx, 0, 0);
      setPt(w, side === -1 ? LM.LEFT_SHOULDER : LM.RIGHT_SHOULDER, sx, sy, sz);
      setPt(w, side === -1 ? LM.LEFT_KNEE : LM.RIGHT_KNEE, side * 0.14, 0.05, -0.4);
      setPt(w, side === -1 ? LM.LEFT_ANKLE : LM.RIGHT_ANKLE, side * 0.14, 0.45, -0.4);

      const ex = sx + side * Math.sin(abduct) * upperLen;
      const ey = sy + Math.cos(abduct) * upperLen;
      const ez = sz - 0.02;
      setPt(w, side === -1 ? LM.LEFT_ELBOW : LM.RIGHT_ELBOW, ex, ey, ez);

      // 小臂下拉时趋近垂直向下/微斜向杠（统一使用角度制后再转弧度）
      const foreAng = deg2rad(180 - abductDeg - (180 - elbowDeg));
      const wx = ex + side * Math.sin(foreAng) * foreLen * 0.35;
      const wy = ey - foreLen * (0.9 - p * 0.08);
      const wz = ez - 0.04;
      setPt(w, side === -1 ? LM.LEFT_WRIST : LM.RIGHT_WRIST, wx, wy, wz);
    }
    out.set(worldToFeature44(w), t * FEAT_DIM);
  }
  return out;
}

function makeUniformWeights(overrides: Record<number, number>): Float32Array {
  const w = new Float32Array(FEAT_DIM).fill(0.4);
  for (const [k, v] of Object.entries(overrides)) {
    w[Number(k)] = v;
  }
  return w;
}

/**
 * 生成 forward 轴翻转后的 MediaPipe 手性副本：
 * 内置运动学模板按 LEFT=-x 构建，导致 buildBodyFrame 的 forward=+z（与真机 MediaPipe LEFT=+x 的 forward=-z 差 180°）。
 * 翻转 [0..35] 中每根骨骼的 forward 分量（下标 i*3+2）即可同时兼容真机 3D 坐标与镜像合成单测。
 */
function flipTemplateForward(tmpl: Float32Array): Float32Array {
  const copy = new Float32Array(tmpl);
  for (let t = 0; t < SEQ_LEN; t += 1) {
    const base = t * FEAT_DIM;
    for (let b = 0; b < 12; b += 1) {
      copy[base + b * 3 + 2] = -copy[base + b * 3 + 2];
    }
  }
  return copy;
}

function buildTemplateList(exerciseId: string, kinematicFallback: Float32Array): Float32Array[] {
  const realList = REAL_5_DTW_TEMPLATES[exerciseId];
  const out: Float32Array[] = [];
  if (Array.isArray(realList)) {
    for (const arr of realList) {
      if (Array.isArray(arr) && arr.length === SEQ_LEN * FEAT_DIM) {
        out.push(new Float32Array(arr));
      }
    }
  }
  out.push(flipTemplateForward(kinematicFallback));
  out.push(kinematicFallback);
  return out;
}

function makeSpecs(): Record<string, ExerciseDtwSpec> {
  return {
    'barbell-squat': {
      templates: buildTemplateList('barbell-squat', buildSquatTemplate()),
      weights: makeUniformWeights({
        // 大腿(4,6) 小腿(5,7) 躯干(10,11) + 膝/髋角(36..39)
        12: 1.5, 13: 1.5, 14: 1.5,
        15: 1.2, 16: 1.2, 17: 1.2,
        18: 1.5, 19: 1.5, 20: 1.5,
        21: 1.2, 22: 1.2, 23: 1.2,
        30: 1.4, 31: 1.4, 32: 1.4,
        33: 1.4, 34: 1.4, 35: 1.4,
        36: 3.0, 37: 3.0, 38: 2.2, 39: 2.2,
      }),
      regionGroups: [
        { label: '下肢深度与膝轨迹', indices: [12, 13, 14, 18, 19, 20, 36, 37], advice: '下蹲深度或双膝轨偏离标准曲线，保持大腿蹲至接近平行且膝盖朝向脚尖' },
        { label: '躯干稳定性', indices: [30, 31, 32, 33, 34, 35, 38, 39], advice: '躯干俯仰或髋部折叠节奏不稳，注意收紧核心胸口抬起' },
      ],
      decayScale: 22,
    },
    'db-curl': {
      templates: buildTemplateList('db-curl', buildCurlTemplate()),
      weights: makeUniformWeights({
        // 大臂(0,2) 小臂(1,3) 躯干(10,11) + 肘角(40,41)
        0: 1.8, 1: 1.8, 2: 1.8,
        3: 2.0, 4: 2.0, 5: 2.0,
        6: 1.8, 7: 1.8, 8: 1.8,
        9: 2.0, 10: 2.0, 11: 2.0,
        30: 1.4, 31: 1.4, 32: 1.4,
        33: 1.4, 34: 1.4, 35: 1.4,
        40: 3.0, 41: 3.0,
      }),
      regionGroups: [
        { label: '弯举幅度与小臂轨迹', indices: [3, 4, 5, 9, 10, 11, 40, 41], advice: '弯举全程幅度或双侧同步度偏离标准，注意顶端收紧、底端接近伸直' },
        { label: '大臂与躯干稳定', indices: [0, 1, 2, 6, 7, 8, 30, 31, 32, 33, 34, 35], advice: '大臂前后摆动或身体后仰借力明显，夹紧大臂再弯举' },
      ],
      decayScale: 24,
    },
    'db-lateral-raise': {
      templates: buildTemplateList('db-lateral-raise', buildLateralRaiseTemplate()),
      weights: makeUniformWeights({
        // 大臂(0,2) 小臂(1,3) 躯干(10,11) + 肘角(40,41) + 外展角(42,43)
        0: 2.2, 1: 2.2, 2: 2.2,
        6: 2.2, 7: 2.2, 8: 2.2,
        3: 1.2, 4: 1.2, 5: 1.2,
        9: 1.2, 10: 1.2, 11: 1.2,
        40: 1.5, 41: 1.5, 42: 3.0, 43: 3.0,
      }),
      regionGroups: [
        { label: '大臂外展高度', indices: [0, 1, 2, 6, 7, 8, 42, 43], advice: '双臂外展轨迹偏离标准，抬到与肩同高并控制下落' },
        { label: '肘部固定与躯干晃动', indices: [3, 4, 5, 9, 10, 11, 30, 31, 32, 40, 41], advice: '肘角度变化过大或身体晃动借力，保持微屈固定' },
      ],
      decayScale: 22,
    },
    benchpress: {
      templates: buildTemplateList('benchpress', buildBenchpressTemplate()),
      weights: makeUniformWeights({
        0: 2.0, 1: 2.0, 2: 2.0,
        3: 2.0, 4: 2.0, 5: 2.0,
        6: 2.0, 7: 2.0, 8: 2.0,
        9: 2.0, 10: 2.0, 11: 2.0,
        40: 3.0, 41: 3.0, 42: 2.2, 43: 2.2,
      }),
      regionGroups: [
        { label: '推举行程与肘角', indices: [3, 4, 5, 9, 10, 11, 40, 41], advice: '下放深度或双臂推起轨迹不均衡，沉肩稳住杠铃下放到下胸' },
        { label: '大臂外展夹角', indices: [0, 1, 2, 6, 7, 8, 42, 43], advice: '大臂夹角偏离安全区间（约 45-75°），避免外展过度压迫肩关节' },
      ],
      decayScale: 20,
    },
    'wide-pulldown': {
      templates: buildTemplateList('wide-pulldown', buildPulldownTemplate()),
      weights: makeUniformWeights({
        0: 2.0, 1: 2.0, 2: 2.0,
        3: 1.8, 4: 1.8, 5: 1.8,
        6: 2.0, 7: 2.0, 8: 2.0,
        9: 1.8, 10: 1.8, 11: 1.8,
        30: 1.6, 31: 1.6, 32: 1.6,
        33: 1.6, 34: 1.6, 35: 1.6,
        40: 3.0, 41: 3.0, 42: 2.0, 43: 2.0,
      }),
      regionGroups: [
        { label: '下拉幅度与回位', indices: [3, 4, 5, 9, 10, 11, 40, 41, 42, 43], advice: '下拉不到位或顶端回位不足，沉肩用手肘拉到上胸' },
        { label: '躯干后仰稳定', indices: [30, 31, 32, 33, 34, 35], advice: '躯干后仰幅度过大借力，保持核心收紧轻微后倾即可' },
      ],
      decayScale: 20,
    },
  };
}

/**
 * 5 动作 3D DTW 评估器。
 */
export class DtwFormEvaluator {
  private readonly specs: Record<string, ExerciseDtwSpec> = makeSpecs();

  /** 是否支持该动作 */
  supports(exerciseId: string): boolean {
    return PRIORITY_FIVE_IDS.has(exerciseId) && exerciseId in this.specs;
  }

  /** 允许加载真人实拍标定的 [32 * 44] 标准模板 */
  registerTemplate(exerciseId: string, template: Float32Array): void {
    const spec = this.specs[exerciseId];
    if (!spec || template.length !== SEQ_LEN * FEAT_DIM) {
      return;
    }
    const copy = new Float32Array(template);
    if (spec.templates.length > 0) {
      spec.templates[0] = copy;
    } else {
      spec.templates.push(copy);
    }
  }

  /**
   * 对重采样后的 [32 * 44] 轨迹张量做 DTW 时序评估（多模板取最优匹配）。
   */
  evaluate(exerciseId: string, sequence: Float32Array): DtwEvaluation | null {
    const spec = this.specs[exerciseId];
    if (!spec || spec.templates.length === 0 || sequence.length !== SEQ_LEN * FEAT_DIM) {
      return null;
    }

    const T = SEQ_LEN;
    const band = DEFAULT_BAND;
    const weights = spec.weights;
    let totalWeight = 0;
    for (let d = 0; d < FEAT_DIM; d += 1) {
      totalWeight += weights[d];
    }
    if (totalWeight <= 0) totalWeight = 1;

    let bestDist = Infinity;
    let bestPath: Array<[number, number, number]> = [];
    let bestTemplate = spec.templates[0];

    for (const tmpl of spec.templates) {
      const INF = 1e9;
      const dp = new Float32Array(T * T).fill(INF);
      const prevI = new Int16Array(T * T).fill(-1);
      const prevJ = new Int16Array(T * T).fill(-1);

      const frameDist = (ti: number, tj: number): number => {
        const aBase = ti * FEAT_DIM;
        const bBase = tj * FEAT_DIM;
        let sum = 0;
        for (let d = 0; d < FEAT_DIM; d += 1) {
          const diff = sequence[aBase + d] - tmpl[bBase + d];
          sum += weights[d] * diff * diff;
        }
        return Math.sqrt(sum / totalWeight);
      };

      dp[0] = frameDist(0, 0);
      for (let i = 0; i < T; i += 1) {
        const jMin = Math.max(0, i - band);
        const jMax = Math.min(T - 1, i + band);
        for (let j = jMin; j <= jMax; j += 1) {
          if (i === 0 && j === 0) continue;
          const idx = i * T + j;
          let bestVal = INF;
          let bi = -1;
          let bj = -1;
          if (i > 0 && dp[(i - 1) * T + j] < bestVal) {
            bestVal = dp[(i - 1) * T + j];
            bi = i - 1;
            bj = j;
          }
          if (j > 0 && dp[i * T + (j - 1)] < bestVal) {
            bestVal = dp[i * T + (j - 1)];
            bi = i;
            bj = j - 1;
          }
          if (i > 0 && j > 0 && dp[(i - 1) * T + (j - 1)] < bestVal) {
            bestVal = dp[(i - 1) * T + (j - 1)];
            bi = i - 1;
            bj = j - 1;
          }
          if (bestVal < INF) {
            dp[idx] = bestVal + frameDist(i, j);
            prevI[idx] = bi;
            prevJ[idx] = bj;
          }
        }
      }

      const path: Array<[number, number, number]> = [];
      let ci = T - 1;
      let cj = T - 1;
      while (ci >= 0 && cj >= 0) {
        const d = frameDist(ci, cj);
        path.push([ci, cj, d]);
        const idx = ci * T + cj;
        const ni = prevI[idx];
        const nj = prevJ[idx];
        ci = ni;
        cj = nj;
      }

      const avgDist = dp[T * T - 1] / Math.max(1, path.length);
      if (avgDist < bestDist) {
        bestDist = avgDist;
        bestPath = path;
        bestTemplate = tmpl;
      }
    }

    const avgDist = bestDist;
    const similarityScore = Math.max(
      0,
      Math.min(100, Math.round(100 * Math.exp(-avgDist * avgDist * spec.decayScale))),
    );

    // 找最大偏差点所属相位
    let maxStepDist = -1;
    let maxStepFrame = 0;
    for (const [ti, , d] of bestPath) {
      if (d > maxStepDist) {
        maxStepDist = d;
        maxStepFrame = ti;
      }
    }
    const r = maxStepFrame / (T - 1);
    const worstPhase: DtwEvaluation['worstPhase'] =
      r < 0.2 ? '起始' : r < 0.45 ? '离心' : r < 0.65 ? '极值' : '向心';

    // 找偏差最大的身体区域
    let worstGroup: { label: string; err: number; advice: string } | null = null;
    for (const group of spec.regionGroups) {
      let errSum = 0;
      for (const [ti, tj] of bestPath) {
        for (const featIdx of group.indices) {
          const diff = sequence[ti * FEAT_DIM + featIdx] - bestTemplate[tj * FEAT_DIM + featIdx];
          errSum += diff * diff;
        }
      }
      const meanErr = errSum / (bestPath.length * Math.max(1, group.indices.length));
      if (!worstGroup || meanErr > worstGroup.err) {
        worstGroup = { label: group.label, err: meanErr, advice: group.advice };
      }
    }

    const deviatedRegion = similarityScore < 82 && worstGroup ? worstGroup.label : null;
    const advice = similarityScore < 72 && worstGroup ? worstGroup.advice : null;

    return {
      similarityScore,
      distance: Math.round(avgDist * 1000) / 1000,
      worstPhase,
      deviatedRegion,
      advice,
    };
  }
}
