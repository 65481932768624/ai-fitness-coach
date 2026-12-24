/**
 * coachChat —— 健身教练问答（C 方案：检索 + 大模型）。
 *
 * 架构：
 *
 *   用户问题
 *      ↓
 *   coachRag.retrieve()  ← 本地 1331 个知识块，字符 n-gram 检索，< 5ms
 *      ↓ 取 top 4-6 块
 *   buildPrompt()        ← 系统提示词 + 检索到的资料 + 问题
 *      ↓
 *   LLM（OpenAI 兼容接口，用户自配）
 *      ↓
 *   流式返回
 *
 * 为什么走 OpenAI 兼容接口而不是绑定某一家：
 * DeepSeek、通义、智谱、Moonshot、本地 Ollama 全都支持这个格式。
 * 换模型只改 baseURL 和 model 两个配置项。
 *
 * 隐私：API Key 只存在浏览器 localStorage，不经过任何中间服务器。
 */

import { buildContext, retrieve, type RetrievalHit } from './coachRag';

/** LLM 配置 */
export interface LlmConfig {
  /** 接口地址，如 https://api.deepseek.com/v1 */
  baseUrl: string;
  /** 模型名，如 deepseek-chat */
  model: string;
  /** API Key */
  apiKey: string;
  /** 温度，0-2，健身问答建议 0.3-0.5（要稳，不要发散） */
  temperature?: number;
  /** 是否在实时训练 L2 阶段发送 2×2 关键帧拼图进行 VLM 视觉纠错 */
  enableVision?: boolean;
}

const STORAGE_KEY = 'fitness-coach.llm-config';

/** 常见服务商的预设（含 VLM 视觉模型预设） */
export const LLM_PRESETS: { label: string; baseUrl: string; model: string; vision?: boolean }[] = [
  {
    label: '通义千问 VL（视觉）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-vl-plus',
    vision: true,
  },
  {
    label: '智谱 GLM-4V-Flash（免费视觉）',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4v-flash',
    vision: true,
  },
  {
    label: 'Gemini 2.5 Flash（视觉）',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    vision: true,
  },
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { label: 'Moonshot', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { label: '本地 Ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
];

/** 读取保存的配置 */
export function loadConfig(): LlmConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const cfg = JSON.parse(raw) as LlmConfig;
    return cfg.baseUrl && cfg.model ? cfg : null;
  } catch {
    return null;
  }
}

/** 保存配置 */
export function saveConfig(cfg: LlmConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

/** 清除配置 */
export function clearConfig(): void {
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * 系统提示词。
 *
 * 三个硬约束：
 * 1. 只依据资料回答，资料没有就说不知道 —— 防止编造动作名和禁忌
 * 2. 不诊断、不治疗 —— 这是产品合规红线（应用商店审核）
 * 3. 简短口语化 —— 用户在练，没空读长段落
 */
const SYSTEM_PROMPT = `你是一个中文健身教练助手，回答要简短、具体、可执行。

规则：
1. 只依据下面提供的「资料」回答。资料里没有的内容，直接说「动作库里没有这个信息」，不要编造。
2. 涉及身体疼痛、伤病、慢性病时，只说明「这个动作对你有风险/需要注意什么」，不给诊断结论，不说「你这是XX病」。
3. 回答控制在 3 句话以内，像教练在旁边说话，不要用列表和标题。
4. 用词口语化，不用「综上所述」「值得注意的是」这类书面语。

示例：
问：高位下拉耸肩怎么办
答：先沉肩再拉，把肩膀从耳朵旁边放下去。用手肘往下带，别用二头肌抢力。

问：我腰突能做硬拉吗
答：硬拉对腰椎压力大，不建议做。可以换成坐姿划船，腰有支撑更安全。`;

/** 一次问答的消息 */
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** 问答结果 */
export interface ChatResult {
  /** 模型回答 */
  answer: string;
  /** 本次检索到的资料（用于展示依据） */
  hits: RetrievalHit[];
}

/**
 * 组装完整请求体。
 *
 * 把检索到的资料放在 system 里而不是 user 里，
 * 因为很多模型对 system 的遵循度更高，能减少「忽略资料自己编」。
 */
function buildMessages(
  question: string,
  hits: RetrievalHit[],
  history: ChatMessage[],
): { role: string; content: string }[] {
  const context = buildContext(hits);
  const msgs: { role: string; content: string }[] = [
    {
      role: 'system',
      content: `${SYSTEM_PROMPT}\n\n===== 资料 =====\n${context}\n===== 资料结束 =====`,
    },
  ];
  // 只带最近 4 轮，控制 token
  for (const h of history.slice(-8)) {
    msgs.push({ role: h.role, content: h.content });
  }
  msgs.push({ role: 'user', content: question });
  return msgs;
}

/**
 * 提问（流式）。
 *
 * @param question 用户问题
 * @param config LLM 配置
 * @param history 之前的对话
 * @param onDelta 每收到一段文本就回调
 * @param signal 用于取消
 */
export async function askCoach(
  question: string,
  config: LlmConfig,
  history: ChatMessage[] = [],
  onDelta?: (text: string) => void,
  signal?: AbortSignal,
): Promise<ChatResult> {
  // 1. 先检索
  const hits = retrieve(question, 5);

  // 2. 资料为空时，直接给出提示，不浪费一次 API 调用
  if (hits.length === 0) {
    const fallback = '动作库里没有找到相关信息。可以换个说法，或者告诉我具体是哪个动作。';
    onDelta?.(fallback);
    return { answer: fallback, hits: [] };
  }

  // 原生 APK 严格执行端侧零上传原则：仅使用本地动作库检索回答，不向云端发送对话内容
  const isNativeApk =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
  if (isNativeApk) {
    const localAnswer = hits
      .slice(0, 3)
      .map((h) => `• ${h.chunk.exerciseName}：${h.chunk.text.trim().slice(0, 140)}`)
      .join('\n');
    const offlineReply = `当前处于离线端侧保护模式，以下为你整理本地动作库要点：\n${localAnswer}`;
    onDelta?.(offlineReply);
    return { answer: offlineReply, hits };
  }

  // 3. 调用大模型
  const url = config.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: buildMessages(question, hits, history),
      temperature: config.temperature ?? 0.4,
      stream: true,
    }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`接口返回 ${res.status}${text ? '：' + text.slice(0, 200) : ''}`);
  }

  // 4. 解析 SSE 流
  if (!res.body) {
    throw new Error('接口没有返回内容');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let answer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // SSE 事件以空行分隔
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      for (const line of part.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload);
          const delta = json.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            answer += delta;
            onDelta?.(delta);
          }
        } catch {
          // 单个事件解析失败不影响整体
        }
      }
    }
  }

  return { answer: answer.trim(), hits };
}

/**
 * 不走大模型的本地兜底回答。
 *
 * 用户没配 API Key 时用它，直接把检索到的资料整理成答案。
 * 虽然不如模型自然，但保证功能可用、零成本。
 */
export function localAnswer(question: string): ChatResult {
  const hits = retrieve(question, 4);
  if (hits.length === 0) {
    return {
      answer: '动作库里没有找到相关信息。可以换个说法，或者告诉我具体是哪个动作。',
      hits: [],
    };
  }

  /*
   * 按问题类型挑最有用的那一条，而不是无脑取第一条。
   *
   * 为什么需要这个：
   * 实测「我腰突能做硬拉吗」时，第一条命中的是「骨盆前倾」的禁忌块
   * （因为都含「腰」字），直接返回它等于答非所问。
   * 这里做一次意图判断，优先取对得上的类型。
   */
  const asksRisk = /疼|痛|伤|病|突|炎|综合征|不适|能做|能不能|可以练|禁忌/.test(question);
  const asksMistake = /怎么办|怎么改|为什么|不对|错误|做错/.test(question);

  let pick = hits[0];

  if (asksRisk) {
    // 优先取禁忌块
    const contra = hits.find((h) => h.chunk.kind === 'contraindication');
    if (contra) pick = contra;
  } else if (asksMistake) {
    // 优先取错误块
    const mis = hits.find((h) => h.chunk.kind === 'mistakes');
    if (mis) pick = mis;
  }

  // 去掉【xxx】标记，让答案读起来像人话
  const body = pick.chunk.text.replace(/^【[^】]*】\s*/, '').trim();
  return { answer: body, hits };
}
