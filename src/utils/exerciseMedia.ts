/**
 * exerciseMedia —— 动作库媒体资源与细分部位归类工具（已清理移除多余的顶部器材筛选常量）。
 */

import type { ExerciseConfig } from '../types/exercise';

const BASE_URL =
  (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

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

export interface ExerciseMediaAsset {
  cardImage?: string;
  startFrame?: string;
  peakFrame?: string;
  demoVideo?: string;
  has3DDemo?: boolean;
}

function build3DDemoAsset(id: string): ExerciseMediaAsset {
  return {
    cardImage: `${BASE_URL}images/exercises/${id}-peak.webp`,
    startFrame: `${BASE_URL}images/exercises/${id}-start.webp`,
    peakFrame: `${BASE_URL}images/exercises/${id}-peak.webp`,
    demoVideo: `${BASE_URL}videos/demos/${id}.mp4`,
    has3DDemo: true,
  };
}

/** 已上线 3D 解剖无缝循环演示视频的 24 个动作（原 2 条 + 新增 22 条 Omni 1.2 Flash 720p） */
export const DEMO_VIDEO_3D_IDS = [
  'db-press',
  'benchpress',
  'bb-incline-press',
  'db-incline-press',
  'wide-pulldown',
  'close-pulldown',
  'seated-close-row',
  'seated-wide-row',
  't-bar-wide-row',
  'bb-bent-row',
  'bb-reverse-row',
  'straight-arm-pushdown',
  'leg-extension',
  'leg-press',
  'hip-abduction-machine',
  'hip-adduction-machine',
  'seated-leg-press',
  'bulgarian-split-squat',
  'barbell-squat',
  'machine-shoulder-press',
  'db-lateral-raise',
  'face-pull',
  'preacher-curl',
  'db-curl',
] as const;

const EXERCISE_MEDIA_MAP: Record<string, ExerciseMediaAsset> = Object.fromEntries(
  DEMO_VIDEO_3D_IDS.map((id) => [id, build3DDemoAsset(id)]),
);

export function getExerciseMedia(exerciseId: string): ExerciseMediaAsset | null {
  return EXERCISE_MEDIA_MAP[exerciseId] ?? null;
}
