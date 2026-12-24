/**
 * featureExtractor —— 统一 3D 时序骨骼特征提取器。
 *
 * 为 L1 端侧 DTW 模板评估、端侧轻量神经网络（TinyTemporalClassifier / ONNX）
 * 以及数据回流训练提供完全一致的 [T=32, F=44] 特征张量。
 *
 * 特征布局（每帧 44 维）：
 * - [0..35]  12 根关键骨骼在人体局部坐标系下的 3D 单位方向向量（12 × 3 = 36）
 * - [36..43] 8 个关键关节角归一化值（angle / 180，范围 [0, 1]）：
 *            左膝、右膝、左髋、右髋、左肘、右肘、左大臂外展、右大臂外展
 */

import { LM, TRIPLES } from '../constants/landmarks';
import { hasValidWorldLandmarks, type Landmark } from '../types/pose';
import { calcJointAngle, getVideoAspectRatio } from './angleCalculator';
import { calcJointAngle3D, extractUnitBoneVectors } from './pose3d';

/** 重采样后的固定时序长度 */
export const SEQ_LEN = 32;

/** 单帧特征维度（36 单位骨骼向量 + 8 归一化关节角） */
export const FEAT_DIM = 44;

/** 本阶段聚焦精调的 5 个核心动作 ID */
export const PRIORITY_FIVE_IDS = new Set<string>([
  'wide-pulldown',
  'barbell-squat',
  'db-lateral-raise',
  'benchpress',
  'db-curl',
]);

/** 8 个用于特征向量的核心关节三元组 */
export const FEATURE_ANGLE_TRIPLES = [
  TRIPLES.LEFT_KNEE,
  TRIPLES.RIGHT_KNEE,
  TRIPLES.LEFT_HIP,
  TRIPLES.RIGHT_HIP,
  TRIPLES.LEFT_ELBOW,
  TRIPLES.RIGHT_ELBOW,
  TRIPLES.LEFT_ARM_TORSO,
  TRIPLES.RIGHT_ARM_TORSO,
] as const;

/** 单次动作样本记录（可用于一键导出 JSONL 反哺端侧模型训练） */
export interface RepSampleRecord {
  exerciseId: string;
  timestamp: number;
  coordinateSpace: '3d' | '2d';
  durationMs: number;
  /** 扁平化 [32, 44] 特征张量（长度 1408） */
  tensor: number[];
  ruleFlags: Array<{ ruleId: string; label: string; message: string }>;
  dtwScore?: number;
  vlmVerdict?: {
    hasIssue: boolean;
    severity: string;
    summary: string;
    aspects: string[];
  };
}

/** 将 2D 归一化坐标兜底转换为伪 3D 坐标（使用当前真实视频宽高比，兼容手机竖屏与桌面横屏） */
function toPseudo3D(landmarks: Landmark[]): Landmark[] {
  const aspect = getVideoAspectRatio();
  const lh = landmarks[LM.LEFT_HIP];
  const rh = landmarks[LM.RIGHT_HIP];
  const ox = lh && rh ? ((lh.x + rh.x) * 0.5) * aspect : 0.5 * aspect;
  const oy = lh && rh ? (lh.y + rh.y) * 0.5 : 0.5;
  return landmarks.map((p) => ({
    x: p.x * aspect - ox,
    y: p.y - oy,
    z: p.z ?? 0,
    visibility: p.visibility,
  }));
}

/**
 * 提取单帧 44 维特征向量。
 * 优先使用 MediaPipe 3D worldLandmarks；无 3D 时自动从 2D 构造兜底特征。
 */
export function extractFrameFeature(
  landmarks: Landmark[],
  worldLandmarks?: Landmark[],
): Float32Array {
  const feat = new Float32Array(FEAT_DIM);
  if (landmarks.length < 33) {
    return feat;
  }

  const use3D = hasValidWorldLandmarks(worldLandmarks);
  const src3D = use3D ? worldLandmarks : toPseudo3D(landmarks);
  const boneVecs = extractUnitBoneVectors(src3D);
  feat.set(boneVecs, 0);

  for (let i = 0; i < FEATURE_ANGLE_TRIPLES.length; i += 1) {
    const triple = FEATURE_ANGLE_TRIPLES[i];
    const angle = use3D
      ? calcJointAngle3D(worldLandmarks, triple)
      : calcJointAngle(landmarks, triple);
    feat[36 + i] = Math.min(1, Math.max(0, angle / 180));
  }

  return feat;
}

/**
 * 将变长动作帧序列线性插值重采样为固定 [targetLen, FEAT_DIM] 扁平张量。
 */
export function resampleSequence(
  frames: ReadonlyArray<Float32Array>,
  targetLen: number = SEQ_LEN,
): Float32Array {
  const out = new Float32Array(targetLen * FEAT_DIM);
  const n = frames.length;
  if (n === 0) {
    return out;
  }
  if (n === 1) {
    for (let t = 0; t < targetLen; t += 1) {
      out.set(frames[0].subarray(0, FEAT_DIM), t * FEAT_DIM);
    }
    return out;
  }

  for (let t = 0; t < targetLen; t += 1) {
    const pos = (t / (targetLen - 1)) * (n - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(n - 1, lo + 1);
    const w = pos - lo;
    const fLo = frames[lo];
    const fHi = frames[hi];
    const base = t * FEAT_DIM;
    for (let d = 0; d < FEAT_DIM; d += 1) {
      const a = fLo[d] ?? 0;
      const b = fHi[d] ?? 0;
      const val = a * (1 - w) + b * w;
      out[base + d] = Number.isFinite(val) ? val : 0;
    }
  }
  return out;
}
