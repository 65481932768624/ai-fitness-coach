/**
 * library-types —— 批量动作库条目类型与共享规则模板。
 *
 * 类型与 ExerciseConfig 字段一一对应，但规则用「模板 + 区间」声明，
 * 避免每个动作重复抄 triple 定义。
 */

import type {
  BodyPart,
  CameraGuide,
  ExerciseFamily,
  ExerciseMotionProfile,
  HoldConfig,
  JointRule,
  RepCounterConfig,
  ScoringConfig,
} from '../types/exercise';
import { TRIPLES } from '../constants/landmarks';

export interface LibraryEntry {
  id: string;
  name: string;
  nameEn: string;
  bodyPart: BodyPart;
  difficulty: 1 | 2 | 3;
  supported: boolean;
  family: ExerciseFamily;
  description: string;
  tips: string[];
  muscles: string;
  equipment: string;
  tempo?: string;
  breathing?: string;
  regression?: string;
  camera?: CameraGuide;
  steps: Array<{ title: string; detail: string }>;
  keyPoints: string[];
  mistakes: string[];
  setupCues: string[];
  coachingCues: string[];
  sourceVideo: string;
  sourceNumber: number;
  mode: 'reps' | 'hold' | 'cardio';
  rules: JointRule[];
  repCounter?: RepCounterConfig | null;
  hold?: HoldConfig;
  scoring?: ScoringConfig;
  motion?: ExerciseMotionProfile;
}

/** 通用计次状态机：肘角三段 */
export function elbowRepCounter(
  profile: ExerciseMotionProfile,
): RepCounterConfig {
  const labels = profile.labels ?? ['伸直', '移动中', '收紧'];
  return {
    phases: [
      { phase: 'top', label: labels[0], condition: { triple: TRIPLES.LEFT_ELBOW, range: [...profile.primary] as [number, number] } },
      { phase: 'moving', label: labels[1], condition: { triple: TRIPLES.LEFT_ELBOW, range: [...profile.middle] as [number, number] } },
      { phase: 'bottom', label: labels[2], condition: { triple: TRIPLES.LEFT_ELBOW, range: [...profile.target] as [number, number] } },
    ],
    completePhase: 'top',
    requiredIntermediatePhase: 'bottom',
    minRepIntervalMs: profile.minRepIntervalMs ?? 900,
  };
}
