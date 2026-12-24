/**
 * pose3d —— 3D 空间生物力学计算与人体局部坐标系模块。
 *
 * 借鉴开源项目：
 * - lguibr/Mimeflow：基于 MediaPipe worldLandmarks 计算尺度/视角无关的 3D 单位骨骼向量
 * - NgoQuocBao1010/Exercise-Correction：使用膝距/踝距比值替代绝对像素距离
 *
 * 坐标系约定（MediaPipe worldLandmarks）：
 * - 原点位于髋中点，单位为米
 * - x 向右为正，y 向下为正（与图像 y 一致，重力方向为 +y），z 远离摄像头为正
 */

import { LM, VISIBILITY_THRESHOLD_DEFAULT } from './pose3dConstants';
import type { JointPoints, JointTriple } from '../types/exercise';
import type { Landmark } from '../types/pose';

/** 三维向量 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 人体正交局部坐标系（消除机位朝向偏角） */
export interface BodyFrame {
  origin: Vec3;
  /** 从右髋/右肩指向左肩方向的正交右轴（人体横向） */
  right: Vec3;
  /** 从髋中点指向肩中点的向上轴（人体纵轴） */
  up: Vec3;
  /** 人体正前方轴 = cross(right, up) */
  forward: Vec3;
}

/** 用于提取 12 根关键骨骼向量的起止关键点索引 */
export const BONE_SEGMENTS: ReadonlyArray<readonly [number, number, string]> = [
  [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, '左大臂'],
  [LM.LEFT_ELBOW, LM.LEFT_WRIST, '左小臂'],
  [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, '右大臂'],
  [LM.RIGHT_ELBOW, LM.RIGHT_WRIST, '右小臂'],
  [LM.LEFT_HIP, LM.LEFT_KNEE, '左大腿'],
  [LM.LEFT_KNEE, LM.LEFT_ANKLE, '左小腿'],
  [LM.RIGHT_HIP, LM.RIGHT_KNEE, '右大腿'],
  [LM.RIGHT_KNEE, LM.RIGHT_ANKLE, '右小腿'],
  [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER, '肩线'],
  [LM.LEFT_HIP, LM.RIGHT_HIP, '髋线'],
  [LM.LEFT_HIP, LM.LEFT_SHOULDER, '左躯干'],
  [LM.RIGHT_HIP, LM.RIGHT_SHOULDER, '右躯干'],
] as const;

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale3(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function norm3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function normalize3(v: Vec3, fallback: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  const n = norm3(v);
  if (n < 1e-6 || !Number.isFinite(n)) {
    return fallback;
  }
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}

/**
 * 计算三点 3D 空间夹角（顶点为 b），返回 0-180°（四舍五入整数）。
 * 与相机俯仰角、左右偏角、距离完全无关。
 */
export function calcAngle3D(a: Landmark, b: Landmark, c: Landmark): number {
  const v1 = sub3(a, b);
  const v2 = sub3(c, b);
  const len1 = norm3(v1);
  const len2 = norm3(v2);
  if (len1 < 1e-6 || len2 < 1e-6) {
    return 0;
  }
  const cos = dot3(v1, v2) / (len1 * len2);
  const clamped = Math.min(1, Math.max(-1, cos));
  return Math.round((Math.acos(clamped) * 180) / Math.PI);
}

/** 从 3D 关键点数组与三点索引计算夹角 */
export function calcJointAngle3D(world: Landmark[], triple: JointPoints): number {
  const a = world[triple.a];
  const b = world[triple.b];
  const c = 'c' in triple ? world[triple.c] : undefined;
  if (!a || !b || !c) {
    return 0;
  }
  return calcAngle3D(a, b, c);
}

/**
 * 计算 3D 两点连线与竖直方向的夹角（0-180°）。
 * 无论摄像头放在正面还是侧 45°，躯干前倾/后仰均按真实空间竖直轴计算。
 */
export function calcVerticalAngle3D(a: Landmark, b: Landmark): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) {
    return 0;
  }
  // 图像/世界坐标系中竖直方向为 |dy| 对水平平面投影 hypot(dx, dz) 的夹角
  const horiz = Math.hypot(dx, dz);
  const angle = (Math.atan2(horiz, Math.abs(dy)) * 180) / Math.PI;
  return Math.round(angle);
}

/** 三维欧氏距离（米） */
export function calcDist3D(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * 膝内扣比例（%）：双膝 3D 间距 / 双踝 3D 间距 × 100。
 * 完全不随拍摄距离变化：正常深蹲 ≥ 85，明显膝内扣 < 82。
 */
export function calcKneeValgusRatio(world: Landmark[]): number {
  const lk = world[LM.LEFT_KNEE];
  const rk = world[LM.RIGHT_KNEE];
  const la = world[LM.LEFT_ANKLE];
  const ra = world[LM.RIGHT_ANKLE];
  if (!lk || !rk || !la || !ra) {
    return 100;
  }
  const kneeDist = calcDist3D(lk, rk);
  const ankleDist = Math.max(calcDist3D(la, ra), 0.06);
  return Math.round((kneeDist / ankleDist) * 1000) / 10;
}

/**
 * 2D 兜底版膝内扣比例（%）：当无有效 3D worldLandmarks 时使用。
 */
export function calcKneeValgusRatio2D(landmarks: Landmark[], aspectRatio = 16 / 9): number {
  const lk = landmarks[LM.LEFT_KNEE];
  const rk = landmarks[LM.RIGHT_KNEE];
  const la = landmarks[LM.LEFT_ANKLE];
  const ra = landmarks[LM.RIGHT_ANKLE];
  if (!lk || !rk || !la || !ra) {
    return 100;
  }
  const kneeDist = Math.hypot((lk.x - rk.x) * aspectRatio, lk.y - rk.y);
  const ankleDist = Math.max(Math.hypot((la.x - ra.x) * aspectRatio, la.y - ra.y), 0.04);
  return Math.round((kneeDist / ankleDist) * 1000) / 10;
}

/**
 * 计算左右对称夹角差（|左角 - 右角|，单位度）。
 * 若任一侧关键点不可信，返回 null（宁可放过，不可错杀）。
 */
export function calcBilateralAngleDiff(
  landmarks: Landmark[],
  leftTriple: JointTriple,
  rightTriple: JointTriple,
  world?: Landmark[],
  visThreshold = VISIBILITY_THRESHOLD_DEFAULT,
): number | null {
  const idxs = [
    leftTriple.a,
    leftTriple.b,
    leftTriple.c,
    rightTriple.a,
    rightTriple.b,
    rightTriple.c,
  ];
  for (const idx of idxs) {
    const p = landmarks[idx];
    if (!p || p.visibility < visThreshold) {
      return null;
    }
  }
  if (world && world.length >= 33) {
    const la = calcJointAngle3D(world, leftTriple);
    const ra = calcJointAngle3D(world, rightTriple);
    return Math.abs(la - ra);
  }
  return null;
}

/**
 * 以髋中点为原点构建正交人体局部坐标系。
 * 使骨骼向量完全脱离摄像头朝向（正面 / 侧 45° / 侧面）的影响。
 */
export function buildBodyFrame(points: Landmark[]): BodyFrame {
  const ls = points[LM.LEFT_SHOULDER];
  const rs = points[LM.RIGHT_SHOULDER];
  const lh = points[LM.LEFT_HIP];
  const rh = points[LM.RIGHT_HIP];

  if (!ls || !rs || !lh || !rh) {
    return {
      origin: { x: 0, y: 0, z: 0 },
      right: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: -1, z: 0 },
      forward: { x: 0, y: 0, z: -1 },
    };
  }

  const hipMid = scale3(add3(lh, rh), 0.5);
  const shMid = scale3(add3(ls, rs), 0.5);

  // up 轴：髋中点 → 肩中点
  const up = normalize3(sub3(shMid, hipMid), { x: 0, y: -1, z: 0 });
  // rawRight：右肩 → 左肩（若侧拍两肩重叠则回退两髋）
  let rawRight = sub3(ls, rs);
  if (norm3(rawRight) < 0.05) {
    rawRight = sub3(lh, rh);
  }
  // Gram-Schmidt 正交化，保证 right 严格垂直于 up
  const proj = dot3(rawRight, up);
  const orthoRight = sub3(rawRight, scale3(up, proj));
  const right = normalize3(orthoRight, { x: 1, y: 0, z: 0 });
  const forward = normalize3(cross3(right, up), { x: 0, y: 0, z: -1 });

  return { origin: hipMid, right, up, forward };
}

/**
 * 提取 12 根关键骨骼在人体局部坐标系下的单位方向向量（12 × 3 = 36 维）。
 * 具备：身高/体型缩放不变性、机位距离不变性、相机偏航角不变性。
 */
export function extractUnitBoneVectors(points: Landmark[]): Float32Array {
  const out = new Float32Array(BONE_SEGMENTS.length * 3);
  if (points.length < 33) {
    return out;
  }
  const frame = buildBodyFrame(points);

  for (let i = 0; i < BONE_SEGMENTS.length; i += 1) {
    const [aIdx, bIdx] = BONE_SEGMENTS[i];
    const pa = points[aIdx];
    const pb = points[bIdx];
    if (!pa || !pb) {
      continue;
    }
    const dir = normalize3(sub3(pb, pa));
    out[i * 3] = dot3(dir, frame.right);
    out[i * 3 + 1] = dot3(dir, frame.up);
    out[i * 3 + 2] = dot3(dir, frame.forward);
  }
  return out;
}

/** 机位朝向分类 */
export type CameraViewAngle = 'front' | 'oblique' | 'side';

/**
 * 基于 3D worldLandmarks（优先）或等比 2D 关键点计算人体相对镜头的水平偏航角（0°=正对/正背，90°=正侧面）。
 * 若 3D 点不可用返回 null。
 */
export function calcBodyYawDeg3D(worldLandmarks?: Landmark[]): number | null {
  if (!worldLandmarks || worldLandmarks.length < 33) {
    return null;
  }
  const wls = worldLandmarks[LM.LEFT_SHOULDER];
  const wrs = worldLandmarks[LM.RIGHT_SHOULDER];
  const wlh = worldLandmarks[LM.LEFT_HIP];
  const wrh = worldLandmarks[LM.RIGHT_HIP];
  if (!wls || !wrs || !wlh || !wrh) {
    return null;
  }
  const shLen = Math.hypot(wls.x - wrs.x, wls.z - wrs.z);
  const hpLen = Math.hypot(wlh.x - wrh.x, wlh.z - wrh.z);
  if (shLen < 0.12) {
    return null;
  }
  const shYaw = (Math.atan2(Math.abs(wls.z - wrs.z), Math.max(Math.abs(wls.x - wrs.x), 1e-4)) * 180) / Math.PI;
  if (hpLen >= 0.08) {
    const hpYaw = (Math.atan2(Math.abs(wlh.z - wrh.z), Math.max(Math.abs(wlh.x - wrh.x), 1e-4)) * 180) / Math.PI;
    return Math.round(shYaw * 0.65 + hpYaw * 0.35);
  }
  return Math.round(shYaw);
}

/**
 * 自动识别当前拍摄机位（front / oblique / side）。
 *
 * - 传入有效 3D worldLandmarks 时：直接用肩线+髋线的真实 3D 水平偏航角判定
 *   （0–24° 正面/正背，25–62° 斜45°，63–90° 正侧面），彻底消除胖瘦/肩宽差异导致的误判；
 * - 无 3D 点时自动回退至 2D 肩宽/躯干长比值（12 段实拍视频标定）。
 */
export function detectCameraView(
  landmarks: Landmark[],
  aspectRatio = 16 / 9,
  worldLandmarks?: Landmark[],
): CameraViewAngle {
  const yaw3D = calcBodyYawDeg3D(worldLandmarks);
  if (yaw3D !== null) {
    if (yaw3D <= 24) {
      return 'front';
    }
    if (yaw3D <= 62) {
      return 'oblique';
    }
    return 'side';
  }

  if (landmarks.length < 33) {
    return 'oblique';
  }
  const ls = landmarks[LM.LEFT_SHOULDER];
  const rs = landmarks[LM.RIGHT_SHOULDER];
  const lh = landmarks[LM.LEFT_HIP];
  const rh = landmarks[LM.RIGHT_HIP];
  if (!ls || !rs || !lh || !rh) {
    return 'oblique';
  }
  const vis = Math.min(ls.visibility, rs.visibility, lh.visibility, rh.visibility);
  if (vis < 0.4) {
    return 'oblique';
  }
  const shW = Math.abs(ls.x - rs.x) * aspectRatio;
  const shMidX = ((ls.x + rs.x) * 0.5) * aspectRatio;
  const shMidY = (ls.y + rs.y) * 0.5;
  const hpMidX = ((lh.x + rh.x) * 0.5) * aspectRatio;
  const hpMidY = (lh.y + rh.y) * 0.5;
  const torsoLen = Math.hypot(shMidX - hpMidX, shMidY - hpMidY);
  if (torsoLen < 0.05) {
    return 'oblique';
  }
  const ratio = shW / torsoLen;
  if (ratio >= 0.56) {
    return 'front';
  }
  if (ratio >= 0.42) {
    return 'oblique';
  }
  return 'side';
}

/**
 * 带迟滞（±6° 偏航角 / ±0.06 肩躯比）的机位朝向追踪器，
 * 防止人体站在 24° 或 62° 临界角附近时每帧在 front↔oblique↔side 之间来回翻转。
 */
export class CameraViewTracker {
  private current: CameraViewAngle | null = null;

  resolve(
    landmarks: Landmark[],
    aspectRatio = 16 / 9,
    worldLandmarks?: Landmark[],
  ): CameraViewAngle {
    const yaw3D = calcBodyYawDeg3D(worldLandmarks);
    if (yaw3D !== null) {
      if (this.current === null) {
        this.current = yaw3D <= 24 ? 'front' : yaw3D <= 62 ? 'oblique' : 'side';
        return this.current;
      }
      if (this.current === 'front') {
        if (yaw3D > 68) this.current = 'side';
        else if (yaw3D > 30) this.current = 'oblique';
      } else if (this.current === 'oblique') {
        if (yaw3D <= 18) this.current = 'front';
        else if (yaw3D > 68) this.current = 'side';
      } else {
        if (yaw3D <= 18) this.current = 'front';
        else if (yaw3D <= 56) this.current = 'oblique';
      }
      return this.current;
    }

    const raw = detectCameraView(landmarks, aspectRatio, undefined);
    if (this.current === null) {
      this.current = raw;
      return raw;
    }
    const ls = landmarks[LM.LEFT_SHOULDER];
    const rs = landmarks[LM.RIGHT_SHOULDER];
    const lh = landmarks[LM.LEFT_HIP];
    const rh = landmarks[LM.RIGHT_HIP];
    if (!ls || !rs || !lh || !rh || Math.min(ls.visibility, rs.visibility, lh.visibility, rh.visibility) < 0.4) {
      return this.current;
    }
    const shW = Math.abs(ls.x - rs.x) * aspectRatio;
    const torsoLen = Math.hypot(
      ((ls.x + rs.x) * 0.5 - (lh.x + rh.x) * 0.5) * aspectRatio,
      (ls.y + rs.y) * 0.5 - (lh.y + rh.y) * 0.5,
    );
    if (torsoLen < 0.05) {
      return this.current;
    }
    const ratio = shW / torsoLen;
    if (this.current === 'front') {
      if (ratio < 0.36) this.current = 'side';
      else if (ratio < 0.5) this.current = 'oblique';
    } else if (this.current === 'oblique') {
      if (ratio >= 0.62) this.current = 'front';
      else if (ratio < 0.36) this.current = 'side';
    } else {
      if (ratio >= 0.62) this.current = 'front';
      else if (ratio >= 0.48) this.current = 'oblique';
    }
    return this.current;
  }

  reset(): void {
    this.current = null;
  }
}

/**
 * 3D 耸肩相对高度指标：肩中点沿人体纵轴相对躯干长度的位置比例。
 */
export function calcShoulderElevation3D(world: Landmark[]): number {
  const ls = world[LM.LEFT_SHOULDER];
  const rs = world[LM.RIGHT_SHOULDER];
  const lh = world[LM.LEFT_HIP];
  const rh = world[LM.RIGHT_HIP];
  const le = world[LM.LEFT_EAR];
  const re = world[LM.RIGHT_EAR];
  if (!ls || !rs || !lh || !rh || !le || !re) {
    return 0;
  }
  const frame = buildBodyFrame(world);
  const shMid = scale3(add3(ls, rs), 0.5);
  const hipMid = scale3(add3(lh, rh), 0.5);
  const earMid = scale3(add3(le, re), 0.5);
  const torsoLen = Math.max(dot3(sub3(shMid, hipMid), frame.up), 0.15);
  const earShoulder = dot3(sub3(earMid, shMid), frame.up);
  return earShoulder / torsoLen;
}
