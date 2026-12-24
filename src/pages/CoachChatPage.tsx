/**
 * CoachChatPage —— 健身教练问答（C 方案：本地检索 + 大模型）。
 *
 * 三种工作模式：
 *
 * 1. **未配置 API Key** —— 走本地检索兜底，直接把知识库原文整理成答案。
 *    零成本、零延迟，但只能回答知识库里有的内容。
 *
 * 2. **已配置 API Key** —— 检索 5 个知识块 → 拼进系统提示词 → 流式回答。
 *    这是推荐模式，能理解复杂问法（「我肩膀有旧伤能卧推吗」）。
 *
 * 3. **本地模型** —— baseUrl 填 http://localhost:11434/v1（Ollama），
 *    完全离线，隐私最好。
 *
 * 设计原则：
 * - API Key 只存 localStorage，不上传任何服务器
 * - 回答下方展示「依据」，让用户知道答案从哪来，能自己判断可信度
 * - 知识库没有的问题明确说不知道，不编造
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Bot, Check, Key, Loader2, MessageCircle, Send,
  Settings, Trash2, X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Layout } from '../components/Layout';
import {
  askCoach, clearConfig, LLM_PRESETS, loadConfig, localAnswer, saveConfig,
  type ChatMessage, type LlmConfig,
} from '../services/coachChat';
import { kbStats } from '../services/coachRag';
import { isVisionModelName } from '../engine/llmJudge';
import { goBackSafely, useBackClose } from '../utils/backStack';

/** 展示用的消息 */
interface DisplayMessage {
  role: 'user' | 'assistant';
  content: string;
  /** 回答依据（仅 assistant） */
  sources?: string[];
  /** 是否来自本地兜底 */
  local?: boolean;
}

/** 推荐问题 */
const SUGGESTIONS = [
  '高位下拉耸肩怎么办',
  '深蹲膝盖内扣怎么改',
  '我腰突能做硬拉吗',
  '侧平举抬多高合适',
  '卧推肩膀疼要注意什么',
];

export function CoachChatPage(): JSX.Element {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<LlmConfig | null>(() => loadConfig());
  const [showSettings, setShowSettings] = useState(false);
  const [stats] = useState(() => kbStats());

  // 设置表单
  const [formUrl, setFormUrl] = useState(config?.baseUrl ?? LLM_PRESETS[0].baseUrl);
  const [formModel, setFormModel] = useState(config?.model ?? LLM_PRESETS[0].model);
  const [formKey, setFormKey] = useState(config?.apiKey ?? '');
  const [formVision, setFormVision] = useState<boolean>(
    config?.enableVision ?? isVisionModelName(config?.model ?? LLM_PRESETS[0].model),
  );

  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 离开页面时中止进行中的流式请求，防止卸载后写入状态
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // 按系统返回键优先关闭设置面板
  useBackClose(showSettings, () => setShowSettings(false));

  // 新消息时滚到底
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const handleSaveConfig = useCallback(() => {
    const cfg: LlmConfig = {
      baseUrl: formUrl.trim(),
      model: formModel.trim(),
      apiKey: formKey.trim(),
      temperature: 0.4,
      enableVision: formVision,
    };
    if (!cfg.baseUrl || !cfg.model) {
      setError('接口地址和模型名不能为空');
      return;
    }
    saveConfig(cfg);
    setConfig(cfg);
    setShowSettings(false);
    setError(null);
  }, [formUrl, formModel, formKey, formVision]);

  const handleClearConfig = useCallback(() => {
    clearConfig();
    setConfig(null);
    setShowSettings(false);
  }, []);

  const handlePreset = useCallback((p: (typeof LLM_PRESETS)[number]) => {
    setFormUrl(p.baseUrl);
    setFormModel(p.model);
    setFormVision(Boolean(p.vision) || isVisionModelName(p.model));
  }, []);

  const send = useCallback(
    async (text: string) => {
      const q = text.trim();
      if (!q || busy) return;

      setError(null);
      setInput('');
      const history: ChatMessage[] = messages.map((m) => ({ role: m.role, content: m.content }));
      setMessages((prev) => [...prev, { role: 'user', content: q }]);
      setBusy(true);

      // 未配置 API Key：走本地兜底
      if (!config || !config.apiKey) {
        const r = localAnswer(q);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: r.answer,
            sources: r.hits.map((h) => h.chunk.text.slice(0, 60) + '…'),
            local: true,
          },
        ]);
        setBusy(false);
        return;
      }

      // 已配置：流式调用
      const controller = new AbortController();
      abortRef.current = controller;
      let acc = '';
      setMessages((prev) => [...prev, { role: 'assistant', content: '' }]);

      try {
        const r = await askCoach(
          q,
          config,
          history,
          (delta) => {
            acc += delta;
            setMessages((prev) => {
              const next = [...prev];
              next[next.length - 1] = { role: 'assistant', content: acc };
              return next;
            });
          },
          controller.signal,
        );
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = {
            role: 'assistant',
            content: r.answer || acc,
            sources: r.hits.map((h) => h.chunk.text.slice(0, 60) + '…'),
          };
          return next;
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setError(msg.includes('abort') ? '已取消' : msg);
        // 失败时用本地兜底补一个答案，不让用户空手而归
        const fallback = localAnswer(q);
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = {
            role: 'assistant',
            content: fallback.answer,
            sources: fallback.hits.map((h) => h.chunk.text.slice(0, 60) + '…'),
            local: true,
          };
          return next;
        });
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, config, messages],
  );

  return (
    <Layout>
      <div className="mx-auto flex h-[calc(100dvh-132px)] max-w-[820px] flex-col px-1 sm:px-4 lg:h-[calc(100dvh-96px)]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-line py-3">
          <button
            type="button"
            onClick={() => goBackSafely(navigate)}
            className="flex items-center gap-1.5 text-[13px] text-ink-500 transition-colors hover:text-ink-900"
          >
            <ArrowLeft size={15} />
            返回
          </button>
          <div className="flex items-center gap-2 text-[13px]">
            <Bot size={15} className="text-mint" />
            <span className="font-bold text-ink-900">AI 教练问答</span>
            {config?.apiKey ? (
              <span className="rounded-full border border-mint/30 bg-mint/[.12] px-2.5 py-0.5 text-[11px] font-semibold text-mint">
                {config.model}
              </span>
            ) : (
              <span className="rounded-full border border-azure/25 bg-azure/10 px-2.5 py-0.5 text-[11px] font-semibold text-azure">
                本地知识库
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            className="flex items-center gap-1.5 text-[13px] text-ink-500 transition-colors hover:text-ink-900"
          >
            <Settings size={15} />
            设置
          </button>
        </div>

        {/* 设置面板 */}
        {showSettings && (
          <div className="card-paper mt-3 p-4">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-bold text-ink-900">接入大模型</p>
              <button type="button" onClick={() => setShowSettings(false)}>
                <X size={15} className="text-ink-400 hover:text-ink-900" />
              </button>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-500">
              不填也能用，走本地知识库检索。填入后能理解更复杂的问法。
              Key 只存在你的手机/浏览器里，绝不上传。
            </p>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {LLM_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => handlePreset(p)}
                  className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    formUrl === p.baseUrl
                      ? 'border-transparent bg-aero-cta font-semibold text-[#0A1B2E] shadow-soft'
                      : 'border-line bg-paper-soft text-ink-600 hover:border-azure/35 hover:text-ink-900'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="mt-3 space-y-2">
              <label className="block">
                <span className="text-[11.5px] text-ink-500">接口地址</span>
                <input
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                  className="mt-1 w-full rounded-xl border border-line bg-paper-soft px-3 py-2 text-[12.5px] text-ink-900 outline-none focus:border-azure"
                />
              </label>
              <label className="block">
                <span className="text-[11.5px] text-ink-500">模型名</span>
                <input
                  value={formModel}
                  onChange={(e) => setFormModel(e.target.value)}
                  placeholder="deepseek-chat"
                  className="mt-1 w-full rounded-xl border border-line bg-paper-soft px-3 py-2 text-[12.5px] text-ink-900 outline-none focus:border-azure"
                />
              </label>
              <label className="block">
                <span className="text-[11.5px] text-ink-500">API Key</span>
                <input
                  value={formKey}
                  onChange={(e) => setFormKey(e.target.value)}
                  type="password"
                  placeholder="sk-..."
                  className="mt-1 w-full rounded-xl border border-line bg-paper-soft px-3 py-2 text-[12.5px] text-ink-900 outline-none focus:border-azure"
                />
              </label>
              <label className="flex items-center gap-2 pt-1 text-[12px] text-ink-700">
                <input
                  type="checkbox"
                  checked={formVision}
                  onChange={(e) => setFormVision(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-line accent-mint"
                />
                <span>训练时启用 VLM 视觉关键帧纠错（需模型支持图片输入，如 Qwen-VL / GLM-4V）</span>
              </label>
            </div>

            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveConfig}
                className="flex items-center gap-1.5 rounded-xl bg-aero-cta px-3.5 py-1.5 text-[12.5px] font-semibold text-[#0A1B2E] shadow-soft"
              >
                <Check size={13} />
                保存
              </button>
              {config && (
                <button
                  type="button"
                  onClick={handleClearConfig}
                  className="flex items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-[12.5px] text-ink-600 hover:text-ink-900"
                >
                  <Trash2 size={13} />
                  清除
                </button>
              )}
              <span className="ml-auto text-[11px] text-ink-400">
                知识库 {stats.chunks} 块
              </span>
            </div>
          </div>
        )}

        {/* 消息列表 */}
        <div ref={listRef} className="no-scrollbar flex-1 overflow-y-auto py-4">
          {messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-aero-cta text-[#0A1B2E] shadow-glow">
                <MessageCircle size={22} />
              </div>
              <p className="mt-4 text-[16px] font-bold text-ink-900">随时问你的 AI 健身与体态教练</p>
              <p className="mt-1.5 max-w-[380px] text-[12.5px] leading-relaxed text-ink-500">
                内置 {stats.chunks} 个运动医学知识块，涵盖 33 个精校实训动作及 149 项教学要领、常见错误与 63 类禁忌。
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="rounded-full border border-slate-900/[.07] bg-white px-3.5 py-1.5 text-[12px] font-medium text-ink-700 shadow-soft transition-colors hover:border-azure/40 hover:text-azure"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <div
              key={i}
              className={`mb-4 flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[86%] rounded-2xl px-4 py-2.5 text-[13.5px] leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-aero-cta font-medium text-[#0A1B2E] shadow-soft'
                    : 'border border-slate-900/[.06] bg-white text-ink-800 shadow-soft'
                }`}
              >
                <p className="whitespace-pre-wrap">{m.content || (busy ? '…' : '')}</p>
                {m.sources && m.sources.length > 0 && (
                  <div className="mt-2 border-t border-line pt-2">
                    <p className="text-[10.5px] text-ink-400">
                      {m.local ? '本地知识库' : '参考'}：
                    </p>
                    {m.sources.map((s, j) => (
                      <p key={j} className="mt-0.5 text-[10.5px] leading-relaxed text-ink-400">
                        · {s}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}

          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-50 px-3 py-2">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600" />
              <p className="text-[11.5px] leading-relaxed text-amber-800">{error}</p>
            </div>
          )}
        </div>

        {/* 输入框 */}
        <div className="border-t border-line py-3">
          <div className="flex items-end gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              rows={1}
              placeholder="问动作要领、常见错误、身体状况能不能练…"
              className="max-h-32 flex-1 resize-none rounded-2xl border border-slate-900/[.08] bg-white px-3.5 py-2.5 text-[13px] text-ink-900 shadow-soft outline-none placeholder:text-ink-400 focus:border-azure/50"
            />
            <button
              type="button"
              onClick={() => void send(input)}
              disabled={busy || !input.trim()}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-aero-cta text-[#0A1B2E] shadow-glow transition active:scale-95 disabled:opacity-35"
            >
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </div>
          {!config?.apiKey && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="mt-2 flex items-center gap-1 text-[11px] text-ink-400 transition-colors hover:text-azure"
            >
              <Key size={11} />
              接入大模型可获得更深入的个性化答疑
            </button>
          )}
        </div>
      </div>
    </Layout>
  );
}
