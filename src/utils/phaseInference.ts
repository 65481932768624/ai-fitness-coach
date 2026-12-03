/**
 * phaseInference —— 从计数状态机反推规则该在哪个阶段生效。
 *
 * 背景（为什么需要这个）：
 *
 * 一次动作里，「顶端」和「底端」的关节角度天然相反。推胸顶端肘角约 165°，
 * 底端约 70°。如果一条规则要求 [145,172]（顶端），另一条要求 [50,100]（底端），
 * 而两条都不声明 activePhases，那么它们在**每一帧都同时生效**——
 * 数学上不可能同时满足，于是每一帧必有一条报错。
 *
 * 结果就是：用户动作做得完全标准，引擎依然 100% 的帧在骂人。
 *
 * 手写的 5 个旗舰动作（深蹲/卧推/俯卧撑/下拉/平板）都正确声明了
 * activePhases，所以它们表现正常；而生成器产出的 149 个动作丢了这一层，
 * 于是「有的动作准、有的动作像瞎骂」——这就是体感「检测不准」的真正来源。
 *
 * 推断规则（保守，宁可不过滤也不能误过滤）：
 *
 * 1. 规则已声明 activePhases → 原样保留，不动。
 * 2. 找与规则同一组关键点、且同一度量方式的所有计数阶段。
 *    没有匹配阶段（例如「身体一条直线」这种全程姿态规则）→ 不过滤。
 * 3. 规则的 targetRange 若被某个阶段的区间**基本包含**（重叠 ≥ 90%），
 *    就认为它属于该阶段。
 * 4. 若区间横跨多个阶段（例如「肘部恒定微曲」要求全程 120–165），
 *    说明它是全程约束，**不**过滤。
 *
 * 第 4 条是关键：飞鸟类的「肘部微曲」必须全程生效，误加阶段过滤
 * 会让真正的错误漏报。所以宁可放过，不可错杀。
 */

import type { ExercisePhase, JointRule, JointPoints, RepCounterConfig } from '../types/exercise';

/** 判定「区间被阶段包含」的阈值：重叠占规则区间跨度的比例 */
const CONTAIN_RATIO = 0.9;

/** 三点/两点组合转成可比较的键 */
function tripleKey(t: JointPoints): string {
  return `${t.a}-${t.b}-${'c' in t ? t.c : 'x'}`;
}

/**
 * 推断单条规则应生效的阶段。
 *
 * @param rule 规则
 * @param repCounter 该动作的计数状态机（可能为空，如静态动作）
 * @returns 阶段名数组；返回 undefined 表示「全程生效」
 */
export function inferActivePhases(
  rule: JointRule,
  repCounter?: RepCounterConfig | null,
): ExercisePhase[] | undefined {
  // 已显式声明：尊重作者意图
  if (rule.activePhases && rule.activePhases.length > 0) {
    return rule.activePhases;
  }
  if (!repCounter || repCounter.phases.length === 0) {
    return undefined;
  }

  const metric = rule.metric ?? 'angle';
  // 只有 angle 度量能和阶段条件（也是 angle）比较；
  // vAngle / hDist 与阶段区间不同量纲，不能拿来推断。
  if (metric !== 'angle') {
    return undefined;
  }

  const [low, high] = rule.targetRange;
  const span = high - low;
  if (!Number.isFinite(span) || span <= 0) {
    return undefined;
  }

  const key = tripleKey(rule.triple);

  /** 每个同三元组阶段与规则区间的重叠比例 */
  const overlaps: Array<{ phase: ExercisePhase; ratio: number }> = [];
  for (const def of repCounter.phases) {
    if (tripleKey(def.condition.triple) !== key) {
      continue;
    }
    const [phaseLow, phaseHigh] = def.condition.range;
    const overlap = Math.min(high, phaseHigh) - Math.max(low, phaseLow);
    overlaps.push({ phase: def.phase, ratio: overlap > 0 ? overlap / span : 0 });
  }

  // 没有同三元组的阶段：这是全程姿态规则，不能过滤
  if (overlaps.length === 0) {
    return undefined;
  }

  const best = overlaps.reduce((a, b) => (b.ratio > a.ratio ? b : a));
  if (best.ratio < CONTAIN_RATIO) {
    // 区间横跨多阶段（全程约束），或与任何阶段都不贴合
    return undefined;
  }

  // 只保留确实被包含的阶段（通常就一个）
  const phases = overlaps
    .filter((o) => o.ratio >= CONTAIN_RATIO)
    .map((o) => o.phase);

  return phases.length > 0 ? phases : undefined;
}

/**
 * 批量补全一组规则的 activePhases。
 *
 * 返回新数组，不修改入参——配置对象在注册表里是共享的，
 * 原地改会污染其他引用。
 *
 * @param rules 原始规则
 * @param repCounter 计数状态机
 * @returns 补全后的规则
 */
export function withInferredPhases(
  rules: JointRule[],
  repCounter?: RepCounterConfig | null,
): JointRule[] {
  return rules.map((rule) => {
    const phases = inferActivePhases(rule, repCounter);
    if (!phases) {
      return rule;
    }
    return { ...rule, activePhases: phases };
  });
}
