/**
 * coachRag —— 健身教练知识检索（C 方案的核心）。
 *
 * 设计取舍：
 *
 * 1. **不用向量库**。
 *    语料只有 1331 个知识块、约 9 万字符。全部装进内存做字符级
 *    n-gram 匹配，单次检索 < 5ms，比加载 embedding 模型（几十 MB）
 *    或调用向量 API（一次几百 ms）都快得多。等语料涨到上万块
 *    再考虑换。
 *
 * 2. **字符级 2-gram 而不是分词**。
 *    中文没有空格，浏览器里也没有可靠的分词器（jieba 是 Python 的）。
 *    2-gram 对「膝内扣」「耸肩」这类术语的召回很好，而且零依赖。
 *
 * 3. **术语同义词扩展**。
 *    实测发现用户说「肩疼」，语料里只有「肩关节压力大」，
 *    匹配度只有 33%。加一张同义词表把口语映射到术语。
 */

import { COACH_KB, type KnowledgeChunk } from '../data/coachKnowledge';

/** 检索结果 */
export interface RetrievalHit {
  chunk: KnowledgeChunk;
  /** 0-1 的匹配度 */
  score: number;
}

/**
 * 口语 → 术语的同义词表。
 *
 * 来源：实测中发现的召回失败案例。
 * 用户不会说「肩峰下撞击」，只会说「肩疼」。
 */
const SYNONYMS: Record<string, string[]> = {
  疼: ['压力', '不适', '风险', '受伤'],
  痛: ['压力', '不适', '风险', '受伤'],
  酸: ['发力', '代偿', '紧张'],
  难受: ['不适', '压力'],
  没感觉: ['代偿', '抢力', '发力'],
  借力: ['代偿', '抢力', '惯性'],
  甩: ['惯性', '借力', '快'],
  塌腰: ['骨盆后倾', '腰椎', '弓背'],
  圆肩: ['肩胛', '前伸', '驼背'],
  驼背: ['胸椎', '圆肩', '前倾'],
  探颈: ['头前倾', '颈椎'],
  屁股眨眼: ['骨盆后倾', '底部'],
  内扣: ['膝内扣', '膝盖轨迹'],
  外翻: ['膝外展'],
  举不高: ['抬不到位', '幅度'],
  蹲不下: ['深度', '活动度'],
  手腕: ['腕'],
  // 身体状况的俗称 → 正式名（来自实测的召回失败案例）
  腰突: ['腰椎间盘突出', '腰椎'],
  腰间盘: ['腰椎间盘突出', '腰椎'],
  腰椎间盘: ['腰椎间盘突出'],
  颈椎: ['颈椎病'],
  侧弯: ['脊柱侧弯'],
  长短腿: ['骨盆侧倾'],
  骨盆前倾: ['骨盆前倾'],
  妈妈臀: ['骨盆前倾', '产后'],
  产后: ['产后', '骶髂'],
  肩周炎: ['肩关节', '肩峰'],
  五十肩: ['肩关节', '肩峰'],
  膝盖疼: ['膝', '髌骨', '膝内扣'],
  髌骨: ['髌骨', '膝'],
  半月板: ['半月板', '膝'],
  跟腱: ['跟腱', '踝'],
  网球肘: ['肘', '肱骨外上髁'],
  鼠标手: ['腕', '腱鞘'],
  腰疼: ['腰椎', '腰痛'],
  腰痛: ['腰椎', '腰痛'],
};

/** 停用词：这些词在任何语境下都无区分度 */
const STOPWORDS = new Set([
  '的', '了', '是', '我', '在', '有', '和', '就', '不', '人', '都', '一',
  '做', '怎么', '什么', '为什么', '如何', '可以', '应该', '需要', '这个',
  '那个', '时候', '问题', '请问', '告诉', '帮', '能', '会', '要', '吗',
  '呢', '啊', '吧', '呀', '着', '过', '得', '地', '很', '太', '还', '也',
]);

/** 把文本切成字符 2-gram 集合 */
function grams(text: string, n = 2): Set<string> {
  const clean = text.replace(/[，。？！、；：""''（）\s\-—…·]/g, '');
  const out = new Set<string>();
  for (let i = 0; i <= clean.length - n; i += 1) {
    const g = clean.slice(i, i + n);
    // 两个字符都是停用词时跳过，减少噪声
    if (STOPWORDS.has(g[0]) && STOPWORDS.has(g[1])) continue;
    out.add(g);
  }
  return out;
}

/** 预处理：把口语同义词展开进查询 */
function expandQuery(query: string): string {
  let expanded = query;
  for (const [colloquial, terms] of Object.entries(SYNONYMS)) {
    if (query.includes(colloquial)) {
      expanded += ' ' + terms.join(' ');
    }
  }
  return expanded;
}

/** 预建索引：启动时算一次，之后每次检索复用 */
interface IndexedChunk {
  chunk: KnowledgeChunk;
  grams: Set<string>;
  /** 动作名单独存，命中时加权 */
  nameGrams: Set<string>;
}

let INDEX: IndexedChunk[] | null = null;

function buildIndex(): IndexedChunk[] {
  return COACH_KB.map((chunk) => ({
    chunk,
    grams: grams(chunk.text),
    nameGrams: grams(chunk.exerciseName),
  }));
}

function getIndex(): IndexedChunk[] {
  if (!INDEX) {
    INDEX = buildIndex();
  }
  return INDEX;
}

/**
 * 检索最相关的知识块。
 *
 * 打分逻辑：
 * - 基础分：查询 gram 在知识块中的命中比例
 * - 动作名加权：查询里出现动作名，该动作的块大幅加分
 * - 禁忌加权：查询里出现身体状况词，禁忌块加分
 *
 * @param query 用户问题
 * @param topK 返回条数
 */
export function retrieve(query: string, topK = 4): RetrievalHit[] {
  if (!query || !query.trim()) {
    return [];
  }
  const qGrams = grams(expandQuery(query));
  if (qGrams.size === 0) {
    return [];
  }
  const idx = getIndex();

  const scored: RetrievalHit[] = idx.map((item) => {
    let hit = 0;
    for (const g of qGrams) {
      if (item.grams.has(g)) hit += 1;
    }
    let score = hit / qGrams.size;

    // 动作名命中：强信号，直接加权
    let nameHit = 0;
    for (const g of qGrams) {
      if (item.nameGrams.has(g)) nameHit += 1;
    }
    if (nameHit > 0) {
      score += 0.35 * (nameHit / Math.max(1, item.nameGrams.size));
    }

    // 禁忌块：问题里提到身体状况时加权
    if (item.chunk.kind === 'contraindication' && /疼|痛|伤|病|突|炎|综合征|不适/.test(query)) {
      score += 0.2;
    }

    return { chunk: item.chunk, score };
  });

  return scored
    .filter((x) => x.score > 0.08)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * 把检索结果组装成给大模型的上下文。
 *
 * 明确标注来源，让模型知道哪些是知识库内容，
 * 避免它把检索内容和自己的猜测混在一起。
 */
export function buildContext(hits: RetrievalHit[]): string {
  if (hits.length === 0) {
    return '（知识库中没有找到相关内容）';
  }
  return hits
    .map((h, i) => `[资料${i + 1}] ${h.chunk.text}`)
    .join('\n\n');
}

/** 知识库规模（调试用） */
export function kbStats(): { chunks: number; byKind: Record<string, number> } {
  const byKind: Record<string, number> = {};
  for (const c of COACH_KB) {
    byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
  }
  return { chunks: COACH_KB.length, byKind };
}
