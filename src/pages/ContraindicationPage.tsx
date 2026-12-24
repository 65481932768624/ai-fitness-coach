/**
 * ContraindicationPage —— 动作禁忌查询工具。
 *
 * 两件事：
 * 1. 勾选自身情况（63 类人群/体态问题），自动筛出「需避开」与「可做」的动作；
 * 2. 不勾选也能当查询手册用：按问题或动作名反查。
 *
 * 数据来自《特殊人群与体态问题健身动作指南》修订版，
 * 经 tools/export_contraindication.py 转成 JSON。
 */

import { useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Check, ChevronDown, Info, Search,
  ShieldAlert, Lightbulb, X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Layout } from '../components/Layout';
import raw from '../data/contraindications.json';
import type { ExerciseConfig } from '../types/exercise';
import { getExercise } from '../exercises';
import { goBackSafely } from '../utils/backStack';

interface BanAction {
  issue: string;
  actionId: string;
  actionName: string;
  grade: string;
  reasons: string[];
}
interface RecAction {
  actionId: string;
  actionName: string;
}
interface IssueEntry {
  issue: string;
  category: string;
  banActions: BanAction[];
  recActions: RecAction[];
  missingActions: string[];
}
interface Payload {
  totalIssues: number;
  categories: string[];
  issues: IssueEntry[];
  allActionIds: string[];
}

const DATA = raw as unknown as Payload;

/** 部位中文名 */
const PART_CN: Record<string, string> = {
  legs: '下肢', glutes: '臀部', chest: '胸', back: '背部', shoulders: '肩部',
  arms: '手臂', core: '核心', calves: '小腿', forearms: '前臂', cardio: '有氧',
};

/** 禁忌等级排序与配色 */
const GRADE_ORDER = ['绝对禁忌', '需监护', '限制条件'];
const GRADE_STYLE: Record<string, { bg: string; text: string; ring: string; label: string }> = {
  绝对禁忌: { bg: 'bg-coral/[.12]', text: 'text-coral', ring: 'ring-coral/30', label: '避开' },
  需监护: { bg: 'bg-amber-500/[.12]', text: 'text-amber-700', ring: 'ring-amber-500/30', label: '需监护' },
  限制条件: { bg: 'bg-azure/[.12]', text: 'text-azure', ring: 'ring-azure/30', label: '限制' },
};

/** 优先级：同一动作被多条问题命中时取最严 */
function severityRank(grade: string): number {
  return GRADE_ORDER.indexOf(grade) === -1 ? 99 : GRADE_ORDER.indexOf(grade);
}

export function ContraindicationPage(): JSX.Element {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [openCat, setOpenCat] = useState<string | null>(DATA.categories[0] ?? null);
  const [tab, setTab] = useState<'result' | 'browse'>('result');

  const byIssue = useMemo(() => {
    const m = new Map<string, IssueEntry>();
    for (const it of DATA.issues) m.set(it.issue, it);
    return m;
  }, []);

  /** 勾选后汇总：动作 → 命中的问题与理由（取最严等级） */
  const analysis = useMemo(() => {
    const banMap = new Map<string, { actionId: string; actionName: string; grade: string; hits: Array<{ issue: string; reasons: string[] }> }>();
    const recScore = new Map<string, { actionId: string; actionName: string; score: number; byIssues: string[] }>();

    for (const issue of selected) {
      const entry = byIssue.get(issue);
      if (!entry) continue;
      for (const b of entry.banActions) {
        const cur = banMap.get(b.actionId);
        if (!cur) {
          banMap.set(b.actionId, {
            actionId: b.actionId,
            actionName: b.actionName,
            grade: b.grade,
            hits: [{ issue, reasons: b.reasons }],
          });
        } else {
          if (severityRank(b.grade) < severityRank(cur.grade)) cur.grade = b.grade;
          cur.hits.push({ issue, reasons: b.reasons });
        }
      }
      for (const r of entry.recActions) {
        const cur = recScore.get(r.actionId) ?? {
          actionId: r.actionId, actionName: r.actionName, score: 0, byIssues: [],
        };
        cur.score += 1;
        if (!cur.byIssues.includes(issue)) cur.byIssues.push(issue);
        recScore.set(r.actionId, cur);
      }
    }

    // 可做 = 被推荐 且 未被任一所选问题判禁止
    const safe = Array.from(recScore.values())
      .filter((r) => !banMap.has(r.actionId))
      .sort((a, b) => b.score - a.score || a.actionName.localeCompare(b.actionName, 'zh'));

    const banned = Array.from(banMap.values()).sort(
      (a, b) => severityRank(a.grade) - severityRank(b.grade) || a.actionName.localeCompare(b.actionName, 'zh'),
    );

    return { banned, safe };
  }, [selected, byIssue]);

  /** 内部动作链接：能进训练页的才给链接 */
  const resolve = (id: string): ExerciseConfig | null => getExercise(id);

  const toggleIssue = (issue: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(issue)) next.delete(issue);
      else next.add(issue);
      return next;
    });
  };

  const filteredIssues = useMemo(() => {
    const q = query.trim();
    if (!q) return DATA.issues;
    return DATA.issues.filter((it) =>
      it.issue.includes(q) ||
      it.banActions.some((b) => b.actionName.includes(q)) ||
      it.recActions.some((r) => r.actionName.includes(q)),
    );
  }, [query]);

  const grouped = useMemo(() => {
    const g = new Map<string, IssueEntry[]>();
    for (const it of filteredIssues) {
      if (!g.has(it.category)) g.set(it.category, []);
      g.get(it.category)!.push(it);
    }
    return g;
  }, [filteredIssues]);

  return (
    <Layout>
      <div className="mx-auto max-w-[1080px] pt-4">
        <button
          type="button"
          onClick={() => goBackSafely(navigate)}
          className="inline-flex items-center gap-1.5 text-[12px] text-ink-400 transition-colors hover:text-ink-900"
        >
          <ArrowLeft size={13} strokeWidth={2.2} />
          返回
        </button>

        <div className="mt-5">
          <p className="eyebrow">动作禁忌查询</p>
          <h1 className="display mt-4 text-[28px] leading-tight sm:text-[36px]">
            先告诉我你的情况，再决定练什么
          </h1>
          <p className="mt-3 max-w-[620px] text-[13px] leading-[1.85] text-ink-500">
            勾选身体问题或特殊人群类别，系统会从动作库里筛出需避开的动作和适合你的动作。
            本工具只做筛选与提示，不替代医生或康复师诊断。
          </p>
        </div>

        <div className="mt-7 grid gap-5 lg:grid-cols-[380px_minmax(0,1fr)]">
          {/* ---------- 左：勾选 ---------- */}
          <div className="rounded-card border border-line bg-paper-pure">
            <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
              <h2 className="text-[12px] font-medium text-ink-900">
                身体问题 / 特殊人群
                <span className="ml-1.5 text-[11px] font-normal text-ink-400">
                  {DATA.totalIssues} 项
                </span>
              </h2>
              {selected.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="inline-flex items-center gap-1 text-[11px] text-ink-400 hover:text-ink-900"
                >
                  <X size={11} /> 清空
                </button>
              )}
            </div>

            <div className="border-b border-line-soft px-4 py-2.5">
              <div className="flex items-center gap-2 rounded-full border border-line bg-paper-soft px-3 py-1.5">
                <Search size={12} className="shrink-0 text-ink-300" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜问题或动作名，如 圆肩 / 深蹲"
                  className="w-full bg-transparent text-[12px] text-ink-800 placeholder:text-ink-300 focus:outline-none"
                />
              </div>
            </div>

            <div className="max-h-[440px] overflow-y-auto px-2 py-2">
              {Array.from(grouped.entries()).map(([cat, list]) => {
                const open = openCat === cat || !!query;
                return (
                  <div key={cat} className="mb-1">
                    <button
                      type="button"
                      onClick={() => setOpenCat(openCat === cat ? null : cat)}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[11.5px] font-medium text-ink-700 hover:bg-paper-soft"
                    >
                      <span>{cat}</span>
                      <span className="flex items-center gap-1.5 text-[10.5px] text-ink-300">
                        {list.length}
                        <ChevronDown
                          size={12}
                          className={`transition-transform ${open ? 'rotate-180' : ''}`}
                        />
                      </span>
                    </button>
                    {open && (
                      <ul className="pb-1">
                        {list.map((it) => {
                          const on = selected.has(it.issue);
                          return (
                            <li key={it.issue}>
                              <button
                                type="button"
                                onClick={() => toggleIssue(it.issue)}
                                className={`flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors ${
                                  on ? 'bg-lime/15' : 'hover:bg-paper-soft'
                                }`}
                              >
                                <span
                                  className={`mt-[2px] flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-[3px] border ${
                                    on ? 'border-mint bg-mint text-white' : 'border-line bg-paper-pure'
                                  }`}
                                >
                                  {on && <Check size={9} strokeWidth={3.2} />}
                                </span>
                                <span className="text-[12px] leading-[1.5] text-ink-600">
                                  {it.issue}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
              {grouped.size === 0 && (
                <p className="px-3 py-8 text-center text-[12px] text-ink-400">
                  没有匹配的条目，换个关键词试试。
                </p>
              )}
            </div>
          </div>

          {/* ---------- 右：结果 ---------- */}
          <div>
            {selected.size === 0 ? (
              <div className="flex h-full min-h-[320px] flex-col items-center justify-center rounded-card border border-dashed border-line bg-paper-soft px-6 text-center">
                <Lightbulb size={22} className="text-ink-300" strokeWidth={1.6} />
                <p className="mt-3 text-[13px] text-ink-500">左侧勾选你的情况</p>
                <p className="mt-1.5 max-w-[340px] text-[11.5px] leading-relaxed text-ink-400">
                  可以多选。比如同时勾「圆肩驼背」和「腰椎间盘突出」，
                  系统会取两者的交集来筛动作。
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 rounded-t-card border border-b-0 border-line bg-paper-pure px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setTab('result')}
                    className={`tab-pill ${tab === 'result' ? 'tab-pill-active' : ''}`}
                  >
                    筛选结果
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('browse')}
                    className={`tab-pill ${tab === 'browse' ? 'tab-pill-active' : ''}`}
                  >
                    按动作查
                  </button>
                  <span className="ml-auto text-[11px] text-ink-400">
                    已选 {selected.size} 项
                  </span>
                </div>

                {tab === 'result' ? (
                  <div className="rounded-b-card border border-line bg-paper-pure p-4">
                    {/* 需避开 */}
                    <section>
                      <div className="flex items-center gap-2">
                        <ShieldAlert size={14} className="text-coral" strokeWidth={2.2} />
                        <h3 className="text-[12.5px] font-medium text-ink-900">需避开</h3>
                        <span className="rounded-full bg-coral/15 px-2 py-[1px] text-[10.5px] text-coral-soft">
                          {analysis.banned.length}
                        </span>
                      </div>

                      {analysis.banned.length === 0 ? (
                        <p className="mt-3 rounded-lg bg-paper-soft px-3 py-3 text-[12px] text-ink-400">
                          在你所选的情况里，没有动作被标记为禁忌。
                        </p>
                      ) : (
                        <ul className="mt-3 space-y-2">
                          {analysis.banned.map((b) => {
                            const st = GRADE_STYLE[b.grade] ?? GRADE_STYLE['限制条件'];
                            const cfg = resolve(b.actionId);
                            return (
                              <li
                                key={b.actionId}
                                className="rounded-lg border border-line-soft px-3 py-2.5"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`rounded-full px-2 py-[1px] text-[10.5px] ring-1 ${st.bg} ${st.text} ${st.ring}`}>
                                    {st.label}
                                  </span>
                                  <span className="text-[12.5px] font-medium text-ink-900">
                                    {b.actionName}
                                  </span>
                                  {cfg && (
                                    <span className="text-[10.5px] text-ink-300">
                                      {PART_CN[cfg.bodyPart] ?? cfg.bodyPart}
                                    </span>
                                  )}
                                </div>
                                <ul className="mt-1.5 space-y-1">
                                  {b.hits.map((h) => (
                                    <li key={h.issue} className="text-[11.5px] leading-[1.6] text-ink-500">
                                      <span className="text-ink-400">〔{h.issue}〕</span>
                                      {h.reasons.join('；') || '该人群不建议做此动作'}
                                    </li>
                                  ))}
                                </ul>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>

                    {/* 可做 */}
                    <section className="mt-5 border-t border-line-soft pt-4">
                      <div className="flex items-center gap-2">
                        <Check size={14} className="text-lime" strokeWidth={2.6} />
                        <h3 className="text-[12.5px] font-medium text-ink-900">适合你的动作</h3>
                        <span className="rounded-full bg-lime/15 px-2 py-[1px] text-[10.5px] text-lime">
                          {analysis.safe.length}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-ink-400">
                        取自指南的「推荐改善」列，已排除与所选项冲突的动作；按命中你情况的次数排序。
                      </p>

                      {analysis.safe.length === 0 ? (
                        <p className="mt-3 rounded-lg bg-paper-soft px-3 py-3 text-[12px] text-ink-400">
                          指南里暂无与所选情况匹配的推荐动作。
                        </p>
                      ) : (
                        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                          {analysis.safe.map((r) => {
                            const cfg = resolve(r.actionId);
                            return (
                              <li
                                key={r.actionId}
                                className="flex items-start gap-2 rounded-lg border border-line-soft px-3 py-2.5"
                              >
                                <span className="mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-lime/15">
                                  <Check size={9} className="text-lime" strokeWidth={3.2} />
                                </span>
                                <div className="min-w-0">
                                  <p className="truncate text-[12.5px] font-medium text-ink-900">
                                    {r.actionName}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-ink-400">
                                    命中 {r.score} 项 · {cfg ? (PART_CN[cfg.bodyPart] ?? cfg.bodyPart) : '—'}
                                  </p>
                                  {cfg?.supported && (
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/training/${r.actionId}`)}
                                      className="mt-1 text-[11px] text-lime-deep hover:underline"
                                    >
                                      去训练 →
                                    </button>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>

                    {/* 产品缺失提醒 */}
                    <section className="mt-5 border-t border-line-soft pt-4">
                      <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-50 px-3 py-2.5">
                        <Info size={13} className="mt-[2px] shrink-0 text-amber-600" strokeWidth={2.2} />
                        <p className="text-[11.5px] leading-[1.7] text-amber-900">
                          当前实训库已接入 33 个经实拍精校的高频动作；如需查阅更广泛康复条目，请结合医学指南与康复师意见。
                        </p>
                      </div>
                    </section>
                  </div>
                ) : (
                  <BrowseByAction
                    issues={DATA.issues}
                    selected={selected}
                    onPickIssue={toggleIssue}
                  />
                )}
              </>
            )}
          </div>
        </div>

        {/* 免责声明 */}
        <div className="mx-auto mt-10 flex max-w-[640px] items-start gap-2.5 rounded-card border border-line-soft bg-paper-soft px-4 py-3.5">
          <AlertTriangle size={13} className="mt-[2px] shrink-0 text-ink-300" strokeWidth={2.2} />
          <p className="text-[11px] leading-[1.8] text-ink-400">
            本工具依据公开教学与康复资料整理，仅用于训练动作的初步筛选。
            有明确诊断、术后恢复期或急性疼痛，请以医生与康复师意见为准。
          </p>
        </div>
      </div>
    </Layout>
  );
}

/** 反向查询：按动作名看它被哪些问题列为禁忌 */
function BrowseByAction({
  issues,
  selected,
  onPickIssue,
}: {
  issues: IssueEntry[];
  selected: Set<string>;
  onPickIssue: (issue: string) => void;
}): JSX.Element {
  const [q, setQ] = useState('');

  /** 动作 → 命中问题 */
  const index = useMemo(() => {
    const m = new Map<string, { actionName: string; entries: Array<{ issue: string; grade: string; reasons: string[] }> }>();
    for (const it of issues) {
      for (const b of it.banActions) {
        const cur = m.get(b.actionId) ?? { actionName: b.actionName, entries: [] };
        cur.entries.push({ issue: it.issue, grade: b.grade, reasons: b.reasons });
        m.set(b.actionId, cur);
      }
    }
    return Array.from(m.entries())
      .map(([actionId, v]) => ({ actionId, ...v }))
      .sort((a, b) => b.entries.length - a.entries.length || a.actionName.localeCompare(b.actionName, 'zh'));
  }, [issues]);

  const list = q.trim()
    ? index.filter((x) => x.actionName.includes(q.trim()))
    : index;

  return (
    <div className="rounded-b-card border border-line bg-paper-pure p-4">
      <div className="flex items-center gap-2 rounded-full border border-line bg-paper-soft px-3 py-1.5">
        <Search size={12} className="shrink-0 text-ink-300" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="输入动作名，如 深蹲 / 卧推"
          className="w-full bg-transparent text-[12px] text-ink-800 placeholder:text-ink-300 focus:outline-none"
        />
      </div>
      <p className="mt-2 text-[11px] text-ink-400">
        共 {index.length} 个动作有禁忌记录，按「被多少人群列为禁忌」排序。
      </p>

      <ul className="mt-3 max-h-[460px] space-y-2 overflow-y-auto pr-1">
        {list.map((x) => {
          const worst = x.entries.some((e) => e.grade === '绝对禁忌') ? '绝对禁忌' : '限制条件';
          const st = GRADE_STYLE[worst];
          return (
            <li key={x.actionId} className="rounded-lg border border-line-soft px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-[1px] text-[10.5px] ring-1 ${st.bg} ${st.text} ${st.ring}`}>
                  被 {x.entries.length} 类问题列为禁忌
                </span>
                <span className="text-[12.5px] font-medium text-ink-900">{x.actionName}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {x.entries.slice(0, 8).map((e) => (
                  <button
                    key={e.issue}
                    type="button"
                    onClick={() => onPickIssue(e.issue)}
                    className={`rounded-full border px-2 py-[1px] text-[10.5px] transition-colors ${
                      selected.has(e.issue)
                        ? 'border-mint/40 bg-mint/[.12] text-mint'
                        : 'border-line text-ink-500 hover:border-azure/35 hover:text-ink-900'
                    }`}
                  >
                    {e.issue}
                  </button>
                ))}
                {x.entries.length > 8 && (
                  <span className="px-1 text-[10.5px] text-ink-300">
                    +{x.entries.length - 8}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {list.length === 0 && (
        <p className="py-8 text-center text-[12px] text-ink-400">没有找到这个动作的禁忌记录。</p>
      )}
    </div>
  );
}

export default ContraindicationPage;
