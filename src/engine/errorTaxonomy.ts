/**
 * errorTaxonomy —— 训练错误分类体系（七类）。
 *
 * ============ 为什么需要分类 ============
 *
 * 现在所有提示都是一条条独立的规则，用户听到的是一堆零散的话：
 * 「膝盖角度不够」「下放太快」「身体歪了」……
 *
 * 但这些错误在**训练学意义**上完全不同：
 *
 * - 幅度不够 → 训练量不足，影响增肌效果
 * - 节奏失控 → 肌肉张力时间不够，且有受伤风险
 * - 稳定性差 → 核心没参与，力量传导断裂
 * - 代偿 → 目标肌肉没发力，别的肌肉在替它干活
 *
 * 分类之后能做到三件现在做不到的事：
 *
 * 1. **归因**：一组动作做完，告诉用户「你这次主要是稳定性问题」，
 *    而不是罗列 8 条错误
 * 2. **优先级**：安全问题永远先说，效果问题后面说
 * 3. **针对性建议**：不同类别给不同的改进方向，不是笼统的「注意动作」
 *
 * ============ 七类定义 ============
 *
 * 按「对训练目标的影响 + 对安全的威胁」排序：
 *
 * 1. SAFETY      安全风险   —— 关节/脊柱可能受伤，最高优先级
 * 2. COMPENSATION 代偿      —— 目标肌肉没发力，别的肌肉代劳
 * 3. RANGE       幅度      —— 没做到位或超范围
 * 4. TEMPO       节奏      —— 太快/太慢/失控
 * 5. STABILITY   稳定      —— 身体晃动、重心不稳
 * 6. SYMMETRY    对称      —— 左右不一致
 * 7. BREATH      呼吸      —— 憋气/呼吸节奏错
 */

/** 七类训练错误 */
export type ErrorCategory =
  | 'safety'
  | 'compensation'
  | 'range'
  | 'tempo'
  | 'stability'
  | 'symmetry'
  | 'breath';

/** 分类元信息 */
export interface CategoryMeta {
  /** 分类 id */
  id: ErrorCategory;
  /** 中文名 */
  label: string;
  /** 一句话说明这类问题意味着什么 */
  meaning: string;
  /** 优先级（数字越小越先说） */
  priority: number;
  /** 给用户的改进方向 */
  advice: string;
  /** 严重度 */
  severity: 'error' | 'warn';
}

/** 七类的元信息表 */
export const CATEGORY_META: Record<ErrorCategory, CategoryMeta> = {
  safety: {
    id: 'safety',
    label: '安全风险',
    meaning: '关节或脊柱处于容易受伤的位置',
    priority: 1,
    advice: '先把重量降下来，把动作做标准再加负荷',
    severity: 'error',
  },
  compensation: {
    id: 'compensation',
    label: '代偿',
    meaning: '目标肌肉没发上力，别的部位在替它干活',
    priority: 2,
    advice: '减轻重量，把注意力放在目标肌肉的收缩上',
    severity: 'error',
  },
  range: {
    id: 'range',
    label: '幅度',
    meaning: '动作没做到位，或超出了关节舒适范围',
    priority: 3,
    advice: '放慢速度，把每一次都做满全程',
    severity: 'warn',
  },
  tempo: {
    id: 'tempo',
    label: '节奏',
    meaning: '速度失控，肌肉受力时间不够',
    priority: 4,
    advice: '下放数三秒，别让重量带着你走',
    severity: 'warn',
  },
  stability: {
    id: 'stability',
    label: '稳定',
    meaning: '身体晃动，力量传导被打断',
    priority: 5,
    advice: '收紧核心，把动作放慢，先稳住再发力',
    severity: 'warn',
  },
  symmetry: {
    id: 'symmetry',
    label: '对称',
    meaning: '左右两侧发力不一致',
    priority: 6,
    advice: '弱侧先做，强侧只做到和弱侧一样多',
    severity: 'warn',
  },
  breath: {
    id: 'breath',
    label: '呼吸',
    meaning: '呼吸节奏和动作不匹配',
    priority: 7,
    advice: '发力时呼气，还原时吸气，别憋气',
    severity: 'warn',
  },
};

/**
 * 规则 id → 分类的映射规则。
 *
 * 用关键词匹配而不是逐条枚举，这样新加的规则也能自动归类。
 * 顺序很重要：先匹配到的赢，所以安全类关键词放最前面。
 */
const KEYWORD_MAP: Array<{ keywords: string[]; category: ErrorCategory }> = [
  // 安全类优先：关节位置、脊柱、膝盖轨迹
  {
    keywords: ['align', 'valgus', 'lumbar', 'spine', 'hyperextend', 'lockout-joint'],
    category: 'safety',
  },
  // 代偿：肩胛、耸肩、躯干借力
  {
    keywords: ['shrug', 'scapula', 'compensat', 'drift', 'swing', 'momentum', 'lean'],
    category: 'compensation',
  },
  // 稳定：摇晃、重心
  { keywords: ['sway', 'wobble', 'balance', 'stable', 'shake'], category: 'stability' },
  // 节奏：速度相关
  { keywords: ['tempo', 'speed', 'fast', 'slow', 'pause', 'control'], category: 'tempo' },
  // 对称
  { keywords: ['symmetr', 'asymm', 'left-right', 'unilateral'], category: 'symmetry' },
  // 呼吸
  { keywords: ['breath', 'inhale', 'exhale', 'breathe'], category: 'breath' },
  // 幅度：depth、range、height、extension、contraction 等
  {
    keywords: [
      'depth', 'range', 'height', 'extend', 'extension', 'contract', 'contraction',
      'amplitude', 'top', 'bottom', 'lockout', 'raise', 'curl', 'press', 'squat',
    ],
    category: 'range',
  },
];

/**
 * 根据规则 id 推断分类。
 *
 * 匹配不到时归为 range —— 因为绝大多数规则都是幅度类。
 */
export function categorize(ruleId: string): ErrorCategory {
  const lower = ruleId.toLowerCase();
  for (const entry of KEYWORD_MAP) {
    if (entry.keywords.some((k) => lower.includes(k))) {
      return entry.category;
    }
  }
  return 'range';
}

/** 一条带分类的违规 */
export interface CategorizedViolation {
  /** 规则 id */
  ruleId: string;
  /** 分类 */
  category: ErrorCategory;
  /** 分类元信息 */
  meta: CategoryMeta;
  /** 原始提示文案 */
  message: string;
  /** 时间戳 */
  timestampMs: number;
}

/**
 * 一组动作的错误汇总。
 *
 * 用途：一次动作/一组做完后，给用户一个「归因结论」，
 * 而不是罗列所有错误。
 */
export interface ErrorSummary {
  /** 总错误数 */
  total: number;
  /** 按分类统计 */
  byCategory: Record<ErrorCategory, number>;
  /** 最主要的分类（数量最多的） */
  dominant: ErrorCategory | null;
  /** 最严重的分类（优先级最高的） */
  mostSevere: ErrorCategory | null;
  /** 归因结论（给用户看的一句话） */
  verdict: string;
}

/**
 * 汇总一组错误，生成归因结论。
 *
 * 归因逻辑：
 * 1. 有安全问题 → 说安全，不说别的
 * 2. 没有安全问题但有代偿 → 说代偿
 * 3. 都没有 → 说数量最多的那类
 */
export function summarize(violations: CategorizedViolation[]): ErrorSummary {
  const byCategory = {
    safety: 0,
    compensation: 0,
    range: 0,
    tempo: 0,
    stability: 0,
    symmetry: 0,
    breath: 0,
  } as Record<ErrorCategory, number>;

  for (const v of violations) {
    byCategory[v.category] += 1;
  }

  let dominant: ErrorCategory | null = null;
  let maxCount = 0;
  for (const [cat, count] of Object.entries(byCategory) as Array<[ErrorCategory, number]>) {
    if (count > maxCount) {
      maxCount = count;
      dominant = cat;
    }
  }

  // 按优先级找最严重的
  let mostSevere: ErrorCategory | null = null;
  let bestPriority = Infinity;
  for (const [cat, count] of Object.entries(byCategory) as Array<[ErrorCategory, number]>) {
    if (count > 0 && CATEGORY_META[cat].priority < bestPriority) {
      bestPriority = CATEGORY_META[cat].priority;
      mostSevere = cat;
    }
  }

  let verdict = '';
  if (violations.length === 0) {
    verdict = '这一组动作很标准，继续保持';
  } else if (byCategory.safety > 0) {
    verdict = `有 ${byCategory.safety} 次安全风险，先把重量降下来把动作做对`;
  } else if (byCategory.compensation > 0) {
    verdict = `主要是代偿问题（${byCategory.compensation} 次），目标肌肉没发上力`;
  } else if (dominant) {
    verdict = `主要是${CATEGORY_META[dominant].label}问题（${maxCount} 次）`;
  }

  return {
    total: violations.length,
    byCategory,
    dominant,
    mostSevere,
    verdict,
  };
}

/**
 * 给违规排序：安全类在前，然后按分类优先级。
 *
 * 用于决定「先说哪一条」——用户一次只能听一句话，
 * 要说最要紧的那条。
 */
export function sortByPriority(violations: CategorizedViolation[]): CategorizedViolation[] {
  return [...violations].sort((a, b) => {
    const pa = a.meta.priority;
    const pb = b.meta.priority;
    if (pa !== pb) {
      return pa - pb;
    }
    return a.timestampMs - b.timestampMs;
  });
}
