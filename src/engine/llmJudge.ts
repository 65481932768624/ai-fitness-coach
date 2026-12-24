/**
 * llmJudge —— 大模型动作判定（L2 层）。
 *
 * ============ 它解决什么 ============
 *
 * 规则只能表达硬条件，覆盖不全。大模型的优势是：
 *
 * - **理解语义**：「这次下蹲看起来在犹豫」规则写不出来
 * - **看上下文**：结合前几次动作判断「是不是重量太大了」
 * - **容忍模糊**：「膝盖有轻微内扣但很快修正，不算问题」规则做不到
 * - **发现新问题**：规则没定义的错误，模型能指出来
 *
 * ============ 关键设计：结构化输出 ============
 *
 * 不能直接让模型「说一段话」，因为：
 * 1. 前端要解析出「有没有问题」来决定要不要报警
 * 2. 自由文本没法做统计和归档
 * 3. 模型容易啰嗦，训练时没人有耐心读长文
 *
 * 所以要求模型返回严格 JSON：
 *   { hasIssue: boolean, severity: 'none'|'warn'|'error',
 *     issues: [{ aspect, detail, advice }], summary: string }
 *
 * ============ 成本与延迟控制 ============
 *
 * - 每次动作只调一次（约 2 秒一次），不是每帧
 * - 输入压缩到 300-500 token
 * - 输出限制 200 token
 * - 超时 2.5 秒，超时就放弃（不能拖累训练）
 * - 同一个动作连续 3 次都判无问题 → 降低调用频率（每 3 次调 1 次）
 *
 * ============ 失败必须静默 ============
 *
 * 没配 key、网络断、超时、模型返回乱码 —— 全部静默退回纯规则。
 * AI 是增强，不是依赖。训练不能因为 AI 挂了而中断。
 */

import type { CompressedRep } from './repAnalyzer';
import { serializeRep } from './repAnalyzer';

/** 模型判定结果 */
export interface JudgeResult {
  /** 有没有问题 */
  hasIssue: boolean;
  /** 严重度 */
  severity: 'none' | 'warn' | 'error';
  /** 具体问题列表 */
  issues: Array<{
    /** 哪个方面（如「下蹲深度」「膝盖轨迹」） */
    aspect: string;
    /** 具体描述 */
    detail: string;
    /** 改进建议 */
    advice: string;
  }>;
  /** 一句话总结 */
  summary: string;
  /** 这次判定是否来自缓存/降级 */
  degraded?: boolean;
  /** 判定模式（VLM 视觉关键帧 vs 纯文本轨迹） */
  mode?: 'vision' | 'text';
}

/** 判定器配置 */
export interface JudgeConfig {
  /** 接口地址 */
  baseUrl: string;
  /** 模型名 */
  model: string;
  /** API Key */
  apiKey: string;
  /** 温度，判定任务要稳定，建议 0.1-0.3 */
  temperature?: number;
  /** 超时 ms，纯文本默认 2500，视觉默认 5000 */
  timeoutMs?: number;
  /** 是否开启 VLM 关键帧拼图直判 */
  enableVision?: boolean;
}

/** 判断模型名称是否为支持图像输入的视觉大模型 */
export function isVisionModelName(model: string): boolean {
  const m = model.toLowerCase();
  return /vl|4v|vision|gemini|gpt-4o|gpt-4\.1|claude|doubao|qwen2\.5-vl|qwen-vl/.test(m);
}

/** 针对 5 个核心动作的 VLM 视觉重点核查清单 */
export const EXERCISE_VISION_RUBRICS: Record<string, string> = {
  'barbell-squat':
    '视觉重点看拼图第2/3格：1) 脚跟是否离开地面；2) 下蹲最低点是否明显弓背或骨盆后倾（屁股眨眼）；3) 膝盖是否向内塌陷内扣；4) 大腿是否蹲到接近平行地面；5) 杠铃或重心是否严重偏离足中。',
  'db-curl':
    '视觉重点看拼图第2/3/4格：1) 大臂是否明显往前甩动抬起（肘前移借力）；2) 身体是否后仰甩腰借力；3) 顶峰弯举是否到位、底端是否接近伸直；4) 双侧手臂是否明显一高一低。',
  'db-lateral-raise':
    '视觉重点看拼图第2/3格：1) 是否明显耸肩（斜方肌代偿）；2) 躯干是否前后甩动借力；3) 手腕位置是否高于手肘或手臂直臂锁死；4) 是否抬到接近肩高。',
  benchpress:
    '视觉重点看拼图第2/3格：1) 大臂是否外展接近 90° 夹角过大；2) 推起时是否耸肩送肩；3) 下放是否接近下胸位置；4) 杠铃两端是否明显左右倾斜。',
  'wide-pulldown':
    '视觉重点看拼图第2/3格：1) 是否明显耸肩缩脖子；2) 身体是否大幅度后仰靠体重拽；3) 是否拉到上胸位置；4) 双手是否一侧拉得更低明显歪斜。',
};

const SYSTEM_PROMPT = `你是一位有十年经验的健身教练，正在观察学员的实时训练。

你会收到一次完整动作的轨迹数据（关键节点角度、时长、对称性）以及规则引擎已经标记的候选问题。

你的任务是判断这次动作有没有问题，并给出针对性建议。

判断原则：
1. **宁可放过，不可错杀**。轻微偏差不算问题，明显错误才指出。
2. 规则引擎的标记可能误报，你要独立判断——如果数据显示规则误报了，直接说没问题。
3. 也可能存在规则没覆盖的问题，你要指出来。
4. 结合数据说话，不要说空话。「下蹲深度不够」比「注意动作标准」有用。
5. 一次最多指出 2 个问题，抓最主要的。

只返回 JSON，不要任何解释文字。格式：
{
  "hasIssue": true/false,
  "severity": "none" | "warn" | "error",
  "issues": [
    {"aspect": "问题方面", "detail": "具体描述（引用数据）", "advice": "怎么改"}
  ],
  "summary": "一句话总结，20字以内"
}

severity 判定：
- "error"：有受伤风险（膝盖内扣、腰椎超伸、关节锁死）
- "warn"：影响训练效果（幅度不够、节奏失控、左右不均）
- "none"：动作没问题`;

const VISION_EXTRA_PROMPT = `
若附带 2×2 动作关键帧拼图（1.起始 2.去程 3.极值 4.回程），请优先以画面真实人体姿态为准核查规则难以测准的问题（如耸肩、弓背、脚跟离地、甩腰借力、杠铃歪斜），再结合 3D 角度数据交叉确认。如果画面遮挡看不清，切勿凭空猜测，遵守「宁可放过，不可错杀」。`;

async function requestCompletion(
  url: string,
  cfg: JudgeConfig,
  messages: unknown[],
  timeoutMs: number,
): Promise<{ status: number; content: string | null }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: cfg.temperature ?? 0.2,
        max_tokens: 300,
        response_format: { type: 'json_object' },
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { status: res.status, content: null };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return { status: res.status, content: data.choices?.[0]?.message?.content ?? null };
  } catch {
    return { status: 0, content: null };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * 调用大模型判定一次动作（支持 VLM 视觉拼图直判，并在不支持图片的模型上自动降级为纯文本）。
 *
 * @param rep 压缩后的动作轨迹
 * @param focus 这个动作该关注什么
 * @param cfg 模型配置
 * @param keyframeDataUrl 可选 2×2 关键帧 JPEG DataURL
 * @returns 判定结果；失败时返回 null（调用方应退回规则）
 */
export async function judgeRep(
  rep: CompressedRep,
  focus: string,
  cfg: JudgeConfig,
  keyframeDataUrl?: string | null,
): Promise<JudgeResult | null> {
  // 原生 APK 严格执行端侧零上传原则：不向任何云端接口发送动作数据或摄像头关键帧
  const isNativeApk =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
  if (isNativeApk) {
    return null;
  }

  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const rubric = EXERCISE_VISION_RUBRICS[rep.exerciseId];
  const repText = serializeRep(rep, focus) + (rubric ? `\n视觉核查重点：${rubric}` : '');

  const wantVision = Boolean(
    keyframeDataUrl && (cfg.enableVision ?? isVisionModelName(cfg.model)),
  );

  if (wantVision && keyframeDataUrl) {
    const visionMsgs = [
      { role: 'system', content: `${SYSTEM_PROMPT}${VISION_EXTRA_PROMPT}` },
      {
        role: 'user',
        content: [
          { type: 'text', text: repText },
          { type: 'image_url', image_url: { url: keyframeDataUrl, detail: 'low' } },
        ],
      },
    ];
    const res = await requestCompletion(url, cfg, visionMsgs, cfg.timeoutMs ?? 5000);
    if (res.content) {
      const parsed = parseJudgeResult(res.content);
      if (parsed) {
        return { ...parsed, mode: 'vision' };
      }
    }
    // 400/422 通常表示所选模型不支持 image_url，自动降级纯文本再判一次
    if (res.status !== 400 && res.status !== 422) {
      return null;
    }
  }

  const textMsgs = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: repText },
  ];
  const textRes = await requestCompletion(url, cfg, textMsgs, cfg.timeoutMs ?? 2500);
  if (!textRes.content) {
    return null;
  }
  const parsed = parseJudgeResult(textRes.content);
  return parsed ? { ...parsed, mode: 'text' } : null;
}

/**
 * 解析模型返回的 JSON。
 *
 * 模型经常不老实：可能包 ```json 代码块、可能带前后废话。
 * 这里做容错提取。
 */
export function parseJudgeResult(raw: string): JudgeResult | null {
  let text = raw.trim();

  // 剥掉 ```json ... ``` 包裹
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) {
    text = fence[1].trim();
  }

  // 提取第一个完整 JSON 对象
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) {
    return null;
  }
  text = text.slice(start, end + 1);

  try {
    const obj = JSON.parse(text) as Partial<JudgeResult>;
    if (typeof obj.hasIssue !== 'boolean') {
      return null;
    }
    const severity =
      obj.severity === 'error' || obj.severity === 'warn' || obj.severity === 'none'
        ? obj.severity
        : obj.hasIssue
          ? 'warn'
          : 'none';

    return {
      hasIssue: obj.hasIssue,
      severity,
      issues: Array.isArray(obj.issues)
        ? obj.issues
            .filter((i) => i && typeof i === 'object')
            .slice(0, 2)
            .map((i) => ({
              aspect: String((i as { aspect?: unknown }).aspect ?? ''),
              detail: String((i as { detail?: unknown }).detail ?? ''),
              advice: String((i as { advice?: unknown }).advice ?? ''),
            }))
        : [],
      summary: String(obj.summary ?? ''),
    };
  } catch {
    return null;
  }
}

/**
 * 调用频率控制。
 *
 * 目的：省钱 + 减少延迟影响。
 *
 * 规则：
 * - 前 3 次动作每次都调（要建立基线）
 * - 之后如果连续 3 次都判无问题 → 降到每 3 次调 1 次
 * - 一旦发现问题 → 恢复每次都调
 */
export class JudgeScheduler {
  private repCount = 0;
  private consecutiveClean = 0;
  private skipCounter = 0;

  /** 这次动作要不要调模型 */
  shouldJudge(): boolean {
    this.repCount += 1;

    // 前 3 次必调
    if (this.repCount <= 3) {
      return true;
    }

    // 一直很干净 → 降低频率
    if (this.consecutiveClean >= 3) {
      this.skipCounter += 1;
      if (this.skipCounter < 3) {
        return false;
      }
      this.skipCounter = 0;
    }
    return true;
  }

  /** 记录判定结果 */
  record(result: JudgeResult | null): void {
    if (!result) {
      return;
    }
    if (result.hasIssue) {
      this.consecutiveClean = 0;
    } else {
      this.consecutiveClean += 1;
    }
  }

  reset(): void {
    this.repCount = 0;
    this.consecutiveClean = 0;
    this.skipCounter = 0;
  }
}
