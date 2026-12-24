/**
 * 动作注册表 —— 统一管理 33 个实测精校动作（完全对齐 D:\健身视频 33 段标准视频）。
 *
 * 旗舰动作杠铃卧推（benchpress.ts）与 32 个 MediaPipe 实测标定动作（library.generated.ts）
 * 统一注册并叠加 5 大核心动作真人实测覆盖层（refined-5.ts），零冗余、零幽灵动作。
 */

import type { ExerciseConfig, ExerciseId } from '../types/exercise';
import type { LibraryEntry } from './library-types';
import { benchPressConfig } from './benchpress';
import { LIBRARY } from './library.generated';
import { withInferredPhases } from '../utils/phaseInference';
import { CAMERA_GUIDE_BY_EXERCISE } from '../utils/cameraGuide';
import { applyRefinement } from './refined-5';
export type { LibraryEntry } from './library-types';

/** 动作注册表：id → 完整配置 */
export const EXERCISE_REGISTRY: Record<ExerciseId, ExerciseConfig> = {
  benchpress: (() => {
    const refined = applyRefinement(benchPressConfig);
    return {
      ...refined,
      camera: CAMERA_GUIDE_BY_EXERCISE.benchpress ?? refined.camera,
    };
  })(),
};

export function buildExercise(entry: LibraryEntry): ExerciseConfig {
  const base: ExerciseConfig = {
    id: entry.id,
    name: entry.name,
    nameEn: entry.nameEn,
    bodyPart: entry.bodyPart,
    difficulty: entry.difficulty,
    supported: entry.supported,
    icon: entry.family,
    description: entry.description,
    tips: entry.tips,
    camera: entry.camera,
    guidance: {
      muscles: entry.muscles,
      equipment: entry.equipment,
      steps: entry.steps,
      keyPoints: entry.keyPoints,
      mistakes: entry.mistakes,
      setupCues: entry.setupCues,
      coachingCues: entry.coachingCues,
      source: { video: entry.sourceVideo, number: entry.sourceNumber },
    },
    family: entry.family,
    side: entry.motion?.side ?? 'auto',
    mode: entry.mode,
    rules: withInferredPhases(entry.rules, entry.repCounter),
    repCounter: entry.repCounter ?? null,
    hold: entry.hold,
    scoring: entry.scoring ?? { baseScore: 100, errorPenalty: 12, warnPenalty: 6, minScore: 0 },
  };
  const refined = applyRefinement(base);
  return {
    ...refined,
    camera: CAMERA_GUIDE_BY_EXERCISE[refined.id] ?? refined.camera,
  };
}

for (const entry of LIBRARY) {
  if (entry.id in EXERCISE_REGISTRY) {
    continue;
  }
  EXERCISE_REGISTRY[entry.id] = buildExercise(entry);
}

/** 精调优先展示区：3D 演示与 5 大真人实测标定动作置前 */
export const PRIORITY_EXERCISE_IDS = [
  'db-curl',
  'db-lateral-raise',
  'barbell-squat',
  'benchpress',
  'wide-pulldown',
] as const;

export const EXERCISE_LIST: ExerciseConfig[] = (() => {
  const priority: ExerciseConfig[] = [];
  for (const id of PRIORITY_EXERCISE_IDS) {
    const cfg = EXERCISE_REGISTRY[id as ExerciseId];
    if (cfg) {
      priority.push(cfg);
    }
  }
  const pinned = new Set(priority.map((e) => e.id));
  const rest = Object.values(EXERCISE_REGISTRY).filter((e) => !pinned.has(e.id));
  return [...priority, ...rest];
})();

export function getExercise(id: string): ExerciseConfig | null {
  return Object.prototype.hasOwnProperty.call(EXERCISE_REGISTRY, id)
    ? EXERCISE_REGISTRY[id as ExerciseId]
    : null;
}

export function isExerciseId(id: string): id is ExerciseId {
  return Object.prototype.hasOwnProperty.call(EXERCISE_REGISTRY, id);
}

export { LIBRARY };
