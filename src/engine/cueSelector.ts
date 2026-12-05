/**
 * cueSelector —— 状态感知的提示话术选择。
 *
 * ============ 为什么需要它 ============
 *
 * 现在的问题是：同一条规则永远说同一句话。
 *
 * 但真实训练里，同一个错误在不同情境下该说的话完全不同：
 *
 * | 情境 | 该说什么 |
 * |---|---|
 * | 第一次犯 | 「下蹲不够深，再往下一点」—— 解释性 |
 * | 连续犯 3 次 | 「深度一直不够，是不是重量太大了？」—— 归因性 |
 * | 后半组疲劳时犯 | 「累了就慢点，别为了完成次数牺牲幅度」—— 共情性 |
 * | 第 8 次还在犯 | 闭嘴，别再说了 —— 说了也没用 |
 * | 刚开始热身 | 少说，让人找感觉 |
 * | 最后一次冲刺 | 鼓励为主，不纠错 |
 *
 * 固定话术会变成噪音，用户很快就不听了。
 *
 * ============ 状态维度 ============
 *
 * 1. **阶段**（phase）：热身 / 主组 / 收尾
 * 2. **疲劳度**（fatigue）：由节奏变化和错误率推断
 * 3. **重复度**（repetition）：同一错误连续犯了几次
 * 4. **进度**（progress）：本组第几次 / 共几次
 *
 * ============ 设计原则 ============
 *
 * - 同一错误同一组最多说 3 次（第一次解释、第二次提醒、第三次归因，之后闭嘴）
 * - 疲劳后降低纠错频率，提高鼓励频率
 * - 热身期只说安全类
 */

import type { ErrorCategory } from './errorTaxonomy';

/** 训练阶段 */
export type TrainingPhase = 'warmup' | 'main' | 'finish';

/** 疲劳程度 */
export type FatigueLevel = 'fresh' | 'moderate' | 'tired';

/** 话术选择上下文 */
export interface CueContext {
  /** 当前是第几次动作（从 1 开始） */
  repIndex: number;
  /** 本组计划次数 */
  totalReps: number;
  /** 同一错误在本组已说过的次数 */
  timesSaid: number;
  /** 同一错误连续出现的次数 */
  consecutiveCount: number;
  /** 疲劳程度 */
  fatigue: FatigueLevel;
  /** 训练阶段 */
  phase: TrainingPhase;
  /** 错误分类 */
  category: ErrorCategory;
}

/** 话术选择结果 */
export interface CueDecision {
  /** 是否应该说 */
  shouldSpeak: boolean;
  /** 说话的语气/类型 */
  tone: 'explain' | 'remind' | 'attribute' | 'encourage' | 'empathize' | 'silent';
  /** 建议的文案（可能为空，由调用方决定用哪句） */
  hint: string;
}

/** 同一错误在同一组最多说几次 */
const MAX_TIMES_PER_ERROR = 3;

/**
 * 决定这一刻该不该说话、用什么语气说。
 *
 * 这是整个话术系统的核心决策点。
 */
export function decideCue(ctx: CueContext): CueDecision {
  // 已经说过 3 次了，闭嘴。继续说只会变成噪音。
  if (ctx.timesSaid >= MAX_TIMES_PER_ERROR) {
    return { shouldSpeak: false, tone: 'silent', hint: '同一问题已提示多次，停止打扰' };
  }

  // 热身阶段：只说安全类，其他一概不说
  if (ctx.phase === 'warmup' && ctx.category !== 'safety') {
    return { shouldSpeak: false, tone: 'silent', hint: '热身阶段不纠错，让人找感觉' };
  }

  // 最后一次动作：鼓励为主，不纠错（除非安全）
  if (ctx.repIndex >= ctx.totalReps && ctx.category !== 'safety') {
    return {
      shouldSpeak: true,
      tone: 'encourage',
      hint: '最后一次了，坚持住，做完这组',
    };
  }

  // 疲劳 + 幅度问题：用共情语气，而不是指责
  if (ctx.fatigue === 'tired' && ctx.category === 'range') {
    return {
      shouldSpeak: true,
      tone: 'empathize',
      hint: '累了幅度就会掉，宁可少做两次也要做满',
    };
  }

  // 疲劳时其他问题：降低频率（只在连续 3 次以上才说）
  if (ctx.fatigue === 'tired' && ctx.consecutiveCount < 3) {
    return { shouldSpeak: false, tone: 'silent', hint: '疲劳时减少干扰' };
  }

  // 连续犯 3 次以上：转为归因，帮用户找原因
  if (ctx.consecutiveCount >= 3) {
    return {
      shouldSpeak: true,
      tone: 'attribute',
      hint: '一直犯同一个错，帮用户找根本原因（重量/姿态/注意力）',
    };
  }

  // 第一次犯：解释性提示
  if (ctx.timesSaid === 0) {
    return {
      shouldSpeak: true,
      tone: 'explain',
      hint: '第一次出现，说清楚是什么问题',
    };
  }

  // 第二次：简短提醒
  return {
    shouldSpeak: true,
    tone: 'remind',
    hint: '已经提醒过，简短再说一次',
  };
}

/**
 * 根据连续错误数推断疲劳程度。
 *
 * 疲劳的信号：
 * - 同一错误反复出现（动作变形）
 * - 错误种类变多（控制力下降）
 * - 节奏变快（甩）
 */
export function inferFatigue(
  repIndex: number,
  totalReps: number,
  recentErrorCount: number,
  recentRepCount: number,
): FatigueLevel {
  if (recentRepCount === 0) {
    return 'fresh';
  }
  const errorRate = recentErrorCount / recentRepCount;
  const progress = totalReps > 0 ? repIndex / totalReps : 0;

  // 进度过半且错误率高 → 疲劳
  if (progress >= 0.6 && errorRate >= 0.5) {
    return 'tired';
  }
  if (progress >= 0.4 && errorRate >= 0.3) {
    return 'moderate';
  }
  return 'fresh';
}

/**
 * 根据本组进度推断训练阶段。
 */
export function inferPhase(repIndex: number, totalReps: number): TrainingPhase {
  if (totalReps <= 0) {
    return 'main';
  }
  const progress = repIndex / totalReps;
  if (progress <= 0.2) {
    return 'warmup';
  }
  if (progress >= 0.9) {
    return 'finish';
  }
  return 'main';
}

/**
 * 追踪每个错误的出现情况，供 decideCue 使用。
 */
export class CueTracker {
  /** 每个规则 id 已说过几次 */
  private saidCount = new Map<string, number>();
  /** 每个规则 id 连续出现几次 */
  private consecutive = new Map<string, number>();
  /** 上一帧出现的规则集合 */
  private lastFrameRules = new Set<string>();

  /**
   * 记录一帧的违规，更新统计。
   * @returns 每个规则当前的上下文数据
   */
  observe(ruleIds: string[]): Map<string, { timesSaid: number; consecutiveCount: number }> {
    const current = new Set(ruleIds);

    // 更新连续计数：本帧没出现的规则，连续计数归零
    for (const [id, count] of this.consecutive.entries()) {
      if (!current.has(id)) {
        this.consecutive.set(id, 0);
      } else {
        this.consecutive.set(id, count + 1);
      }
    }
    // 新出现的规则
    for (const id of current) {
      if (!this.consecutive.has(id)) {
        this.consecutive.set(id, 1);
      }
    }
    this.lastFrameRules = current;

    const out = new Map<string, { timesSaid: number; consecutiveCount: number }>();
    for (const id of current) {
      out.set(id, {
        timesSaid: this.saidCount.get(id) ?? 0,
        consecutiveCount: this.consecutive.get(id) ?? 1,
      });
    }
    return out;
  }

  /** 记录某个规则已经说过了 */
  markSaid(ruleId: string): void {
    this.saidCount.set(ruleId, (this.saidCount.get(ruleId) ?? 0) + 1);
  }

  /** 当前帧出现的规则（调试用） */
  getLastFrameRules(): string[] {
    return [...this.lastFrameRules];
  }

  reset(): void {
    this.saidCount.clear();
    this.consecutive.clear();
    this.lastFrameRules.clear();
  }
}
