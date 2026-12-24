/**
 * sideResolver —— 左右侧判定与三点镜像。
 *
 * 背景：单侧动作（单腿硬拉、单臂侧平举、单侧臂屈伸）如果固定读左侧，
 * 用户练右臂时引擎会盯着静止的那只手，判定全错。
 *
 * 做法：
 * 1. MediaPipe 的成对关键点编号相邻，左侧为奇数、右侧为偶数（11/12、23/24…），
 *    因此「镜像」就是索引 ±1；
 * 2. 每帧统计两侧关键点的平均可见度，选更高的一侧；
 * 3. 两侧差距不大时沿用上一帧的选择，避免在临界点来回跳。
 */

import { LM } from '../constants/landmarks';
import type { JointPoints } from '../types/exercise';
import type { Landmark } from '../types/pose';

/** 实际检测边 */
export type ResolvedSide = 'left' | 'right';

/** 参与选边统计的成对关键点：肩、肘、腕、髋、膝、踝 */
const PAIRED = [
  LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST,
  LM.LEFT_HIP, LM.LEFT_KNEE, LM.LEFT_ANKLE,
] as const;

const PAIRED_UPPER = [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST] as const;
const PAIRED_LOWER = [LM.LEFT_HIP, LM.LEFT_KNEE, LM.LEFT_ANKLE] as const;

export type SideFocus = 'all' | 'upper' | 'lower';

/**
 * 关键点索引镜像：左侧（奇数）→ 右侧（偶数），反之亦然。
 * 面部 0—10 无成对关系，原样返回。
 */
export function mirrorIndex(index: number): number {
  if (index >= 11 && index <= 32) {
    return index % 2 === 1 ? index + 1 : index - 1;
  }
  return index;
}

/** 关键点组合镜像（三点或两点） */
export function mirrorTriple<T extends JointPoints>(triple: T): T {
  const out: JointPoints = { a: mirrorIndex(triple.a), b: mirrorIndex(triple.b) };
  if ('c' in triple) {
    (out as unknown as { c: number }).c = mirrorIndex(triple.c);
  }
  return out as T;
}

/** 按指定边取关节组合 */
export function tripleForSide<T extends JointPoints>(triple: T, side: ResolvedSide): T {
  return side === 'left' ? triple : mirrorTriple(triple);
}

/** 两侧可见度得分 */
export function sideScores(
  landmarks: Landmark[],
  focus: SideFocus = 'all',
): { left: number; right: number } {
  const list = focus === 'upper' ? PAIRED_UPPER : focus === 'lower' ? PAIRED_LOWER : PAIRED;
  let left = 0;
  let right = 0;
  let n = 0;
  for (const idx of list) {
    const l = landmarks[idx];
    const r = landmarks[mirrorIndex(idx)];
    if (!l || !r) {
      continue;
    }
    left += l.visibility;
    right += r.visibility;
    n += 1;
  }
  if (n === 0) {
    return { left: 0, right: 0 };
  }
  return { left: left / n, right: right / n };
}

/** 选边迟滞阈值：两侧差距小于该值时不切换 */
const HYSTERESIS = 0.15;

/**
 * 带迟滞的选边器。
 *
 * 只在一侧明显更可信时才切换，避免身体轻微转动导致左右反复跳。
 */
export class SideSelector {
  private current: ResolvedSide = 'left';

  /** 当前边 */
  get(): ResolvedSide {
    return this.current;
  }

  /**
   * 根据本帧可见度更新并返回选边。
   * @param landmarks 平滑后关键点
   */
  resolve(landmarks: Landmark[], focus: SideFocus = 'all'): ResolvedSide {
    const { left, right } = sideScores(landmarks, focus);
    if (left === 0 && right === 0) {
      return this.current;
    }
    if (this.current === 'left') {
      if (right - left > HYSTERESIS) {
        this.current = 'right';
      }
    } else if (left - right > HYSTERESIS) {
      this.current = 'left';
    }
    return this.current;
  }

  /** 重置为左侧 */
  reset(): void {
    this.current = 'left';
  }
}
