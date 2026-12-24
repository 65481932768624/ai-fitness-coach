/**
 * angleGuards —— 2D 透视缩短（foreshortening）与异常躯干翻转防护工具。
 *
 * 供 RepCounter、RuleEngine、RepQualityAnalyzer 共享同一套几何判据：
 * 1. 正面弯举前臂朝向镜头时（fLen / uLen < 0.78），2D 肘角会在手腕经过手肘瞬间剧烈翻转 175°↔1°，
 *    且顶峰收缩 3D=49° 会被压扁成 2D=10°。利用上臂近似竖直的三角投影关系，从 `(el.y - wr.y) / uLen`
 *    平滑恢复等效肘角，彻底消除翻转跳变与假「弯得太紧/没弯到位」。
 * 2. 侧平举/前平举/飞鸟等「肘微屈固定」规则，当前臂或大臂严重朝向镜头（min/max < 0.55）时，
 *    单目 2D/3D 肘角均严重失真，应跳过避免误报。
 * 3. 躯干竖直倾角（vAngle）遇到坐姿出画/遮挡导致髋点被 MediaPipe 误估到肩部上方（hp.y <= sh.y）
 *    时，拒绝 150°–179° 的非物理倒立读数。
 */

import { LM } from '../constants/landmarks';
import type { JointPoints, JointTriple } from '../types/exercise';
import type { Landmark } from '../types/pose';
import type { CameraViewAngle } from './pose3d';

/** 判断三元组是否为肘关节（左 11-13-15 或右 12-14-16） */
export function isElbowTriple(t: JointPoints): t is JointTriple {
  if (!('c' in t)) return false;
  return (
    (t.a === LM.LEFT_SHOULDER && t.b === LM.LEFT_ELBOW && t.c === LM.LEFT_WRIST) ||
    (t.a === LM.RIGHT_SHOULDER && t.b === LM.RIGHT_ELBOW && t.c === LM.RIGHT_WRIST)
  );
}

/** 判断三元组是否为膝关节（左 23-25-27 或右 24-26-28） */
export function isKneeTriple(t: JointPoints): t is JointTriple {
  if (!('c' in t)) return false;
  return (
    (t.a === LM.LEFT_HIP && t.b === LM.LEFT_KNEE && t.c === LM.LEFT_ANKLE) ||
    (t.a === LM.RIGHT_HIP && t.b === LM.RIGHT_KNEE && t.c === LM.RIGHT_ANKLE)
  );
}

/** 判断两点是否为躯干轴（左 11-23 或右 12-24） */
export function isTorsoAxisPair(t: JointPoints): boolean {
  return (
    (t.a === LM.LEFT_SHOULDER && t.b === LM.LEFT_HIP) ||
    (t.a === LM.RIGHT_SHOULDER && t.b === LM.RIGHT_HIP) ||
    (t.a === LM.LEFT_HIP && t.b === LM.LEFT_SHOULDER) ||
    (t.a === LM.RIGHT_HIP && t.b === LM.RIGHT_SHOULDER)
  );
}

/** 计算三元组两段骨骼的等比 2D 长度及比值 */
export function measureSegmentRatio2D(
  landmarks: Landmark[],
  triple: JointTriple,
  aspect: number,
): { len1: number; len2: number; ratio: number; secondOverFirst: number } {
  const pa = landmarks[triple.a];
  const pb = landmarks[triple.b];
  const pc = landmarks[triple.c];
  if (!pa || !pb || !pc) {
    return { len1: 0, len2: 0, ratio: 0, secondOverFirst: 0 };
  }
  const len1 = Math.hypot((pb.x - pa.x) * aspect, pb.y - pa.y);
  const len2 = Math.hypot((pc.x - pb.x) * aspect, pc.y - pb.y);
  const maxLen = Math.max(len1, len2);
  if (maxLen < 1e-6) {
    return { len1, len2, ratio: 0, secondOverFirst: 0 };
  }
  return {
    len1,
    len2,
    ratio: Math.min(len1, len2) / maxLen,
    secondOverFirst: len1 >= 1e-6 ? len2 / len1 : 0,
  };
}

/**
 * 正面机位弯举的防透视缩短等效肘角恢复。
 *
 * 仅在 `view === 'front'`、上臂基本向下且前臂 2D 投影明显缩短（`fLen / uLen < 0.78`）时启用；
 * 侧拍/斜 45° 以及平面 2D 合成单测（`fLen / uLen = 1.0`）一律返回 null，保持精确 2D 夹角。
 */
export function calcFrontCurlProxyAngle(
  landmarks: Landmark[],
  triple: JointPoints,
  aspect: number,
  view: CameraViewAngle,
): number | null {
  if (view !== 'front' || !isElbowTriple(triple)) {
    return null;
  }
  const sh = landmarks[triple.a];
  const el = landmarks[triple.b];
  const wr = landmarks[triple.c];
  if (!sh || !el || !wr) {
    return null;
  }
  const uLen = Math.hypot((el.x - sh.x) * aspect, el.y - sh.y);
  const fLen = Math.hypot((wr.x - el.x) * aspect, wr.y - el.y);
  const uDy = el.y - sh.y; // y 向下为正，上臂自然下垂时 uDy > 0
  if (uLen < 0.04 || uDy <= uLen * 0.5) {
    return null;
  }
  if (fLen / uLen >= 0.78) {
    return null;
  }
  // 解剖前臂/上臂投影比约 0.88；wrist 在 elbow 正下方 -> -1 (180°)，水平 -> 0 (90°)，上方 -> +0.88 (0°)
  const cosVal = Math.max(-1, Math.min(1, (el.y - wr.y) / (uLen * 0.88)));
  const deg = Math.round((Math.acos(cosVal) * 180) / Math.PI);
  // 钳位在 [32, 176]，避免正面投影把正常顶峰/自然微屈误判为「弯太紧(<28°)」或「完全锁死(>178°)」
  return Math.max(32, Math.min(176, deg));
}

/**
 * 校验直立/坐姿/俯身动作的躯干轴几何是否合理（肩在髋上方且长度非退化），
 * 拦截坐姿出画时髋点被 MediaPipe 误估到肩上方的 150°–179° 假倒立读数。
 */
export function isUprightTorsoValid(
  landmarks: Landmark[],
  pair: JointPoints,
  aspect: number,
  minDy = 0.03,
  minLen = 0.07,
): boolean {
  if (!isTorsoAxisPair(pair)) {
    return true;
  }
  const isShFirst = pair.a === LM.LEFT_SHOULDER || pair.a === LM.RIGHT_SHOULDER;
  const sh = landmarks[isShFirst ? pair.a : pair.b];
  const hp = landmarks[isShFirst ? pair.b : pair.a];
  if (!sh || !hp) {
    return false;
  }
  const dy = hp.y - sh.y;
  const len = Math.hypot((hp.x - sh.x) * aspect, dy);
  return dy >= minDy && len >= minLen;
}

/** 计算数组的中位数（不修改原数组） */
export function medianOf(values: readonly number[]): number {
  const n = values.length;
  if (n === 0) return 0;
  if (n === 1) return values[0];
  if (n === 2) return (values[0] + values[1]) * 0.5;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(n / 2);
  return n % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) * 0.5 : sorted[mid];
}
