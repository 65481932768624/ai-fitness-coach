/**
 * 动作关键词匹配工具（供搜索页与测试复用）。
 */

import type { ExerciseConfig } from '../types/exercise';

export const BODY_PART_LABEL: Record<ExerciseConfig['bodyPart'], string> = {
  legs: '下肢',
  glutes: '臀部',
  chest: '胸',
  back: '背部',
  shoulders: '肩部',
  arms: '手臂',
  core: '核心',
  calves: '小腿',
  forearms: '前臂',
  cardio: '有氧',
};

export const HOT_SEARCH_KEYWORDS = [
  '深蹲',
  '卧推',
  '划船',
  '侧平举',
  '弯举',
  '高位下拉',
  '推胸',
  '俯卧撑',
  '推肩',
  '核心',
] as const;

/** 判断动作是否匹配搜索关键词（支持多词空格分词，匹配名称、英文名、部位、肌群与器械） */
export function matchExerciseKeyword(exercise: ExerciseConfig, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return true;
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  const haystack = [
    exercise.name,
    exercise.nameEn,
    BODY_PART_LABEL[exercise.bodyPart] ?? '',
    exercise.description,
    exercise.guidance?.muscles ?? '',
    exercise.guidance?.equipment ?? '',
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((t) => haystack.includes(t));
}
