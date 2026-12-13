/**
 * exerciseMedia —— 动作库媒体资源、细分肌群归类与器材分类工具。
 *
 * 为第 3 张图风格的动作库（左侧部位导航 + 顶部器材筛选 + 两列解剖卡片）
 * 以及独立动作演示页（/exercise/:exerciseId）提供统一元数据与零卡顿媒体映射。
 */

import type { ExerciseConfig } from '../types/exercise';

const BASE_URL =
  (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

/** 动作库左侧细分部位 key（与参考图保持一致，将手臂拆为二头 / 三头） */
export type LibraryPartKey =
  | 'all'
  | 'chest'
  | 'back'
  | 'legs'
  | 'glutes'
  | 'shoulders'
  | 'biceps'
  | 'triceps'
  | 'core';

/** 动作库顶部器材筛选 key */
export type EquipmentKey = 'all' | 'machine' | 'dumbbell' | 'barbell' | 'cable' | 'bodyweight';

export const LIBRARY_PART_TABS: ReadonlyArray<{ key: LibraryPartKey; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'chest', label: '胸' },
  { key: 'back', label: '背' },
  { key: 'legs', label: '腿' },
  { key: 'glutes', label: '臀部' },
  { key: 'shoulders', label: '肩' },
  { key: 'biceps', label: '二头' },
  { key: 'triceps', label: '三头' },
  { key: 'core', label: '核心' },
];

export const EQUIPMENT_TABS: ReadonlyArray<{ key: EquipmentKey; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'machine', label: '器械' },
  { key: 'dumbbell', label: '哑铃' },
  { key: 'barbell', label: '杠铃' },
  { key: 'cable', label: '绳索' },
  { key: 'bodyweight', label: '徒手' },
];

/** 判断动作属于左侧哪个细分部位 */
export function resolveLibraryPart(exercise: ExerciseConfig): Exclude<LibraryPartKey, 'all'> {
  if (exercise.bodyPart === 'arms') {
    const text = `${exercise.id} ${exercise.name} ${exercise.guidance?.muscles ?? ''}`;
    if (text.includes('三头') || text.includes('triceps') || text.includes('下压') || text.includes('臂屈伸')) {
      return 'triceps';
    }
    return 'biceps';
  }
  if (exercise.bodyPart === 'calves') return 'legs';
  if (exercise.bodyPart === 'forearms') return 'biceps';
  if (exercise.bodyPart === 'cardio') return 'core';
  return exercise.bodyPart;
}

/** 根据器材文案与动作名推断标准器材分类 */
export function resolveEquipmentKey(exercise: ExerciseConfig): Exclude<EquipmentKey, 'all'> {
  const eq = `${exercise.guidance?.equipment ?? ''} ${exercise.name} ${exercise.id}`;
  if (eq.includes('龙门架') || eq.includes('绳索') || eq.includes('三头绳') || eq.includes('cable')) {
    return 'cable';
  }
  if (eq.includes('哑铃') || eq.includes('db-') || eq.includes('goblet') || eq.includes('bulgarian')) {
    return 'dumbbell';
  }
  if (eq.includes('杠铃') || eq.includes('奥杆') || eq.includes('benchpress') || eq.includes('bb-')) {
    return 'barbell';
  }
  if (eq.includes('徒手') || eq.includes('健腹轮') || eq.includes('ab-wheel') || eq.includes('floor-')) {
    return 'bodyweight';
  }
  return 'machine';
}

export function getEquipmentLabel(key: Exclude<EquipmentKey, 'all'>): string {
  return EQUIPMENT_TABS.find((t) => t.key === key)?.label ?? '器械';
}

export interface ExerciseMediaAsset {
  /** 动作库卡片解剖插图（纯白底 + 灰阶肌肉 + 橙红发力肌群） */
  cardImage?: string;
  /** 3D 起始关键帧（用于卡片/海报以及视频未就绪时的零卡顿动画演示） */
  startFrame?: string;
  /** 3D 顶峰关键帧 */
  peakFrame?: string;
  /** 硬件解码循环 3D 演示 MP4（Gemini Flow 生成并压缩后放入 public/videos/demos/） */
  demoVideo?: string;
  /** 是否有专属 3D 演示资源 */
  has3DDemo?: boolean;
}

const EXERCISE_MEDIA_MAP: Record<string, ExerciseMediaAsset> = {
  'db-lateral-raise': {
    cardImage: `${BASE_URL}images/exercises/db-lateral-raise-peak.webp`,
    startFrame: `${BASE_URL}images/exercises/db-lateral-raise-start.webp`,
    peakFrame: `${BASE_URL}images/exercises/db-lateral-raise-peak.webp`,
    demoVideo: `${BASE_URL}videos/demos/db-lateral-raise.mp4`,
    has3DDemo: true,
  },
  'db-curl': {
    cardImage: `${BASE_URL}images/exercises/db-curl-peak.webp`,
    startFrame: `${BASE_URL}images/exercises/db-curl-start.webp`,
    peakFrame: `${BASE_URL}images/exercises/db-curl-peak.webp`,
    demoVideo: `${BASE_URL}videos/demos/db-curl.mp4`,
    has3DDemo: true,
  },
};

export function getExerciseMedia(exerciseId: string): ExerciseMediaAsset | null {
  return EXERCISE_MEDIA_MAP[exerciseId] ?? null;
}
