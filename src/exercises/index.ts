/**
 * 动作注册表 —— 扩展性核心。
 *
 * v7：新增「批量动作库」通道。练练健身 71 段录屏 + 教学手册合并后的动作，
 * 以声明式条目存放在 library.ts，经 buildExercise() 生成 ExerciseConfig，
 * 与手写的 5 个旗舰动作（深蹲/俯卧撑/平板/下拉/卧推）并存注册。
 *
 * 新增手写动作仍然只需三步：
 * 1. 新建 `src/exercises/<id>.ts`，导出 ExerciseConfig 对象；
 * 2. 在下方 EXERCISE_REGISTRY 加一行；
 * 3. 完成 —— 无需改动任何引擎代码。
 */

import type { ExerciseConfig, ExerciseId } from '../types/exercise';
import type { LibraryEntry } from './library-types';
import { plankConfig } from './plank';
import { pulldownConfig } from './pulldown';
import { benchPressConfig } from './benchpress';
import { pushupConfig } from './pushup';
import { squatConfig } from './squat';
import { LIBRARY } from './library.generated';
import { LIBRARY2 } from './library2.generated';
import { withInferredPhases } from '../utils/phaseInference';
import { applyRefinement } from './refined-5';
export type { LibraryEntry } from './library-types';

/** 动作注册表：id → 配置（手写旗舰动作优先） */
export const EXERCISE_REGISTRY: Record<ExerciseId, ExerciseConfig> = {
  squat: squatConfig,
  pushup: pushupConfig,
  plank: plankConfig,
  pulldown: pulldownConfig,
  /*
   * 卧推是手写旗舰动作，不走 buildExercise，
   * 但同样要套精调覆盖层（真人视频实测的规则与文案）。
   */
  benchpress: applyRefinement(benchPressConfig),
};

/** 生成动作 id：标题转拼音式 ASCII，冲突时带编号 */
function toId(entry: LibraryEntry): string {
  return entry.id;
}

/** 库条目转完整配置 */
export function buildExercise(entry: LibraryEntry): ExerciseConfig {
  const base: ExerciseConfig = {
    id: toId(entry),
    name: entry.name,
    nameEn: entry.nameEn,
    bodyPart: entry.bodyPart,
    difficulty: entry.difficulty,
    supported: entry.supported,
    icon: entry.family,
    description: entry.description,
    tips: entry.tips,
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
    /*
     * 补全规则的生效阶段。
     *
     * 生成器产出的规则没写 activePhases，导致「顶端」和「底端」两条
     * 互斥区间的规则每帧同时生效，标准动作也被判违规。
     * 这里从 repCounter 的阶段区间反推，只给确实属于某阶段的规则加过滤，
     * 全程姿态规则（如身体直线、肘部恒定微曲）保持不过滤。
     */
    rules: withInferredPhases(entry.rules, entry.repCounter),
    repCounter: entry.repCounter ?? null,
    hold: entry.hold,
    scoring: entry.scoring ?? { baseScore: 100, errorPenalty: 12, warnPenalty: 6, minScore: 0 },
  };
  /*
   * 应用精调覆盖层。
   * 5 个旗舰动作的规则/文案已按真人视频实测重标，
   * 覆盖生成库里的估算值。未覆盖的动作原样返回。
   */
  return applyRefinement(base);
}

// 注册第一批库动作（跳过与手写动作重复的 id）
for (const entry of LIBRARY) {
  if (entry.id in EXERCISE_REGISTRY) {
    continue;
  }
  EXERCISE_REGISTRY[entry.id] = buildExercise(entry);
}

// 注册第二批（腿臀肩臂核心）；同 id 时覆盖第一批，
// 因为手册版内容更完整（含五步拆解、关键要点与常见错误）
for (const entry of LIBRARY2) {
  EXERCISE_REGISTRY[entry.id] = buildExercise(entry);
}

/** 按顺序导出的动作列表（供首页 / 选择页遍历渲染） */
/**
 * 精调优先区 —— 置顶到动作库最前面的动作。
 *
 * 顺序即展示顺序，用户正在逐个打磨这 5 个动作的语音播报，
 * 放在最前面便于反复进入调参，不用每次翻找。
 *
 * 注意：这里只影响**展示顺序**，不影响动作本身配置。
 * 加新动作到最前面时，直接往数组末尾追加即可。
 */
export const PRIORITY_EXERCISE_IDS = [
  'wide-pulldown',    // 宽距高位下拉（库生成，8 条要领）
  'barbell-squat',    // 杠铃深蹲（库生成，难度3，名实相符）
  'db-lateral-raise', // 哑铃侧平举（库生成）
  'benchpress',       // 杠铃卧推（手写旗舰版）
  'db-curl',          // 哑铃弯举（库生成）
] as const;

/**
 * 按顺序导出的动作列表（供首页 / 选择页遍历渲染）。
 *
 * 置顶逻辑：先按 PRIORITY_EXERCISE_IDS 的顺序取出手写/指定动作，
 * 再按原有注册顺序补上其余动作。用 Set 去重，避免置顶项重复出现。
 */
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

/**
 * 按 id 获取动作配置。
 * @param id 动作 id
 * @returns 配置对象；未知 id 返回 null
 */
export function getExercise(id: string): ExerciseConfig | null {
  return (id in EXERCISE_REGISTRY) ? EXERCISE_REGISTRY[id as ExerciseId] : null;
}

/**
 * 判断是否支持的动作用户端 id。
 */
export function isExerciseId(id: string): id is ExerciseId {
  return id in EXERCISE_REGISTRY;
}

/** 库条目导出（测试与文档用） */
export { LIBRARY };
