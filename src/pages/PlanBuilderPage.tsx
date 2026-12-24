/**
 * PlanBuilderPage —— 自建训练计划。
 *
 * 左：动作库（按部位筛选 + 搜索），点一下加到右侧计划
 * 右：当前计划，可改组数、次数、上下移动、删除
 * 底部：保存 / 另存 / 清空
 *
 * 设计取舍：
 * - 用「行」而不是「动作集合」：同一动作可加两次（如不同次数），符合实际训练习惯；
 * - 组数用 +/- 而不是自由输入：避免手滑输入 300 组；
 * - 顺序用上下箭头而不是拖拽：移动端拖拽易误触，箭头更稳。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, Plus, Save, Search,
  Trash2, X,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { EXERCISE_LIST } from '../exercises';
import type { ExerciseConfig } from '../types/exercise';
import {
  createEmptyPlan, loadCustomPlans, makeRowId, removeCustomPlan,
  totalSets, upsertCustomPlan, type CustomPlan, type CustomPlanItem,
} from '../store/customPlanStore';

const PART_CN: Record<string, string> = {
  legs: '下肢', glutes: '臀部', chest: '胸', back: '背部', shoulders: '肩部',
  arms: '手臂', core: '核心', calves: '小腿', forearms: '前臂', cardio: '有氧',
};

const PART_ORDER = ['chest', 'back', 'shoulders', 'arms', 'legs', 'glutes', 'core', 'calves', 'forearms'];

export function PlanBuilderPage(): JSX.Element {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = params.get('edit');

  const [plan, setPlan] = useState<CustomPlan>(() => createEmptyPlan());
  const [saved, setSaved] = useState<CustomPlan[]>([]);
  const [dirty, setDirty] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [part, setPart] = useState<string>('all');
  const [q, setQ] = useState('');
  /** 动作库折叠状态 */
  const [openPart, setOpenPart] = useState<string | null>('chest');

  // 加载已存计划
  useEffect(() => {
    const list = loadCustomPlans();
    setSaved(list);
    if (editId) {
      const found = list.find((p) => p.id === editId);
      if (found) {
        setPlan(found);
        setDirty(false);
      }
    }
  }, [editId]);

  // toast 自动消失
  useEffect(() => {
    if (!toast) return undefined;
    const t = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  /** 可添加的动作（只含有判定规则、可训练的） */
  const pool = useMemo(
    () => EXERCISE_LIST.filter((e) => e.supported && e.rules.length > 0),
    [],
  );

  const filtered = useMemo(() => {
    const kw = q.trim();
    return pool.filter((e) => {
      if (part !== 'all' && e.bodyPart !== part) return false;
      if (kw && !e.name.includes(kw) && !e.nameEn.toLowerCase().includes(kw.toLowerCase())) return false;
      return true;
    });
  }, [pool, part, q]);

  const grouped = useMemo(() => {
    const g = new Map<string, ExerciseConfig[]>();
    for (const e of filtered) {
      if (!g.has(e.bodyPart)) g.set(e.bodyPart, []);
      g.get(e.bodyPart)!.push(e);
    }
    return Array.from(g.entries()).sort(
      (a, b) => PART_ORDER.indexOf(a[0]) - PART_ORDER.indexOf(b[0]),
    );
  }, [filtered]);

  const patch = useCallback((fn: (p: CustomPlan) => CustomPlan) => {
    setPlan((prev) => ({ ...fn(prev), updatedAt: new Date().toISOString() }));
    setDirty(true);
  }, []);

  const addExercise = (e: ExerciseConfig): void => {
    patch((p) => {
      if (p.items.length >= 40) {
        setToast('最多 40 行，先删掉一些');
        return p;
      }
      const item: CustomPlanItem = {
        rowId: makeRowId(),
        exerciseId: e.id,
        sets: 3,
        reps: e.mode === 'hold' ? '30–40 秒' : e.mode === 'cardio' ? '20 分钟' : '10–12',
      };
      return { ...p, items: [...p.items, item] };
    });
  };

  const updateItem = (rowId: string, patchItem: Partial<CustomPlanItem>): void => {
    patch((p) => ({
      ...p,
      items: p.items.map((it) => (it.rowId === rowId ? { ...it, ...patchItem } : it)),
    }));
  };

  const removeItem = (rowId: string): void => {
    patch((p) => ({ ...p, items: p.items.filter((it) => it.rowId !== rowId) }));
  };

  const moveItem = (rowId: string, dir: -1 | 1): void => {
    patch((p) => {
      const i = p.items.findIndex((it) => it.rowId === rowId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= p.items.length) return p;
      const items = [...p.items];
      [items[i], items[j]] = [items[j], items[i]];
      return { ...p, items };
    });
  };

  const doSave = (): void => {
    if (plan.items.length === 0) {
      setToast('先添加几个动作');
      return;
    }
    const next = upsertCustomPlan(plan);
    setSaved(next);
    setDirty(false);
    setToast('已保存到本机');
  };

  const doSaveAs = (): void => {
    if (plan.items.length === 0) {
      setToast('先添加几个动作');
      return;
    }
    const copy = createEmptyPlan(`${plan.name} 副本`);
    const next = upsertCustomPlan({ ...copy, items: plan.items, note: plan.note });
    setSaved(next);
    setPlan(next.find((p) => p.id === copy.id) ?? copy);
    setDirty(false);
    setToast('已另存为新计划');
  };

  const doDelete = (id: string): void => {
    setSaved(removeCustomPlan(id));
    if (plan.id === id) {
      setPlan(createEmptyPlan());
      setDirty(false);
      navigate('/plan-builder', { replace: true });
    }
    setToast('已删除');
  };

  const sets = totalSets(plan);
  const estMinutes = Math.max(1, Math.round(sets * 2.2));

  return (
    <Layout>
      <div className="mx-auto max-w-[1180px] pt-4">
        <button
          type="button"
          onClick={() => navigate('/plans')}
          className="inline-flex items-center gap-1.5 text-[12px] text-ink-400 transition-colors hover:text-ink-900"
        >
          <ArrowLeft size={13} strokeWidth={2.2} />
          返回训练计划
        </button>

        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">自建计划</p>
            <h1 className="display mt-4 text-[26px] leading-tight sm:text-[32px]">
              自己搭配，存成你的计划
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {dirty && (
              <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2.5 py-1 text-[10.5px] text-amber-300">
                有未保存修改
              </span>
            )}
            <button
              type="button"
              onClick={doSave}
              className="btn-lime px-4 py-2 text-[12px]"
            >
              <Save size={12} strokeWidth={2.4} />
              保存
            </button>
            <button
              type="button"
              onClick={doSaveAs}
              className="rounded-full border border-line px-3.5 py-2 text-[12px] text-ink-600 transition-colors hover:border-azure/35 hover:text-ink-900"
            >
              另存为
            </button>
          </div>
        </div>

        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          {/* ---------------- 左：动作库 ---------------- */}
          <div className="rounded-card border border-line bg-paper-pure">
            <div className="border-b border-line-soft px-4 py-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[12px] font-medium text-ink-900">
                  动作库
                  <span className="ml-1.5 text-[11px] font-normal text-ink-400">
                    {filtered.length} 个可选
                  </span>
                </h2>
              </div>
              <div className="mt-2.5 flex items-center gap-2 rounded-full border border-line bg-paper-soft px-3 py-1.5">
                <Search size={12} className="shrink-0 text-ink-300" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="搜动作名，如 深蹲 / 划船"
                  className="w-full bg-transparent text-[12px] text-ink-800 placeholder:text-ink-300 focus:outline-none"
                />
              </div>
              <div className="no-scrollbar mt-2.5 flex gap-1.5 overflow-x-auto">
                {[{ k: 'all', l: '全部' }, ...PART_ORDER.map((p) => ({
                  k: p,
                  l: PART_CN[p] ?? p,
                }))].map((f) => (
                  <button
                    key={f.k}
                    type="button"
                    onClick={() => setPart(f.k)}
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                      part === f.k
                        ? 'border-transparent bg-aero-cta font-semibold text-[#0A1B2E] shadow-soft'
                        : 'border-line text-ink-500 hover:border-azure/35 hover:text-ink-900'
                    }`}
                  >
                    {f.l}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[560px] overflow-y-auto px-2 py-2">
              {grouped.map(([p, list]) => {
                const open = openPart === p || !!q || part !== 'all';
                return (
                  <div key={p} className="mb-0.5">
                    <button
                      type="button"
                      onClick={() => setOpenPart(openPart === p ? null : p)}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[11.5px] font-medium text-ink-700 hover:bg-paper-soft"
                    >
                      <span>{PART_CN[p] ?? p}</span>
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
                        {list.map((e) => (
                          <li key={e.id}>
                            <button
                              type="button"
                              onClick={() => addExercise(e)}
                              className="group flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-paper-soft"
                            >
                              <span className="truncate text-[12px] text-ink-600 group-hover:text-ink-900">
                                {e.name}
                              </span>
                              <Plus
                                size={11}
                                className="shrink-0 text-ink-300 group-hover:text-lime-deep"
                                strokeWidth={2.6}
                              />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
              {grouped.length === 0 && (
                <p className="px-3 py-8 text-center text-[12px] text-ink-400">
                  没有匹配的动作。
                </p>
              )}
            </div>
          </div>

          {/* ---------------- 右：当前计划 ---------------- */}
          <div className="rounded-card border border-line bg-paper-pure">
            <div className="border-b border-line-soft px-4 py-3">
              <input
                value={plan.name}
                onChange={(e) => patch((p) => ({ ...p, name: e.target.value.slice(0, 40) }))}
                placeholder="给计划起个名字"
                className="w-full bg-transparent text-[14px] font-medium text-ink-900 placeholder:text-ink-300 focus:outline-none"
              />
              <input
                value={plan.note}
                onChange={(e) => patch((p) => ({ ...p, note: e.target.value.slice(0, 120) }))}
                placeholder="备注（可选）：目标、周期、注意事项"
                className="mt-1.5 w-full bg-transparent text-[11.5px] text-ink-500 placeholder:text-ink-300 focus:outline-none"
              />
              <div className="mt-2.5 flex items-center gap-3 text-[10.5px] text-ink-400">
                <span>{plan.items.length} 个动作</span>
                <span>{sets} 组</span>
                <span>约 {estMinutes} 分钟</span>
                {sets > 30 && (
                  <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2 py-[1px] text-amber-300">
                    组数偏多
                  </span>
                )}
              </div>
            </div>

            {plan.items.length === 0 ? (
              <div className="flex min-h-[300px] flex-col items-center justify-center px-6 text-center">
                <Plus size={20} className="text-ink-300" strokeWidth={1.8} />
                <p className="mt-3 text-[12.5px] text-ink-500">从左边点动作添加</p>
                <p className="mt-1.5 max-w-[300px] text-[11px] leading-relaxed text-ink-400">
                  同一动作可以加多次；加完用上下箭头调顺序，改数字调组数和次数。
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line-soft">
                {plan.items.map((it, idx) => {
                  const cfg = pool.find((e) => e.id === it.exerciseId);
                  return (
                    <li key={it.rowId} className="flex items-center gap-2 px-4 py-2.5">
                      <span className="w-4 shrink-0 text-right text-[10.5px] text-ink-300">
                        {idx + 1}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium text-ink-900">
                            {cfg?.name ?? it.exerciseId}
                          </span>
                          <span className="rounded-full bg-paper-soft px-1.5 py-[1px] text-[10px] text-ink-400">
                            {cfg ? PART_CN[cfg.bodyPart] ?? cfg.bodyPart : '—'}
                          </span>
                        </div>
                      </div>

                      {/* 组数 */}
                      <div className="flex shrink-0 items-center gap-1 rounded-full border border-line px-1.5 py-0.5">
                        <button
                          type="button"
                          aria-label="减少组数"
                          onClick={() => updateItem(it.rowId, { sets: Math.max(1, it.sets - 1) })}
                          className="text-ink-400 hover:text-ink-900"
                        >
                          <X size={9} strokeWidth={3} />
                        </button>
                        <span className="num w-5 text-center text-[11.5px] text-ink-800">
                          {it.sets}
                        </span>
                        <button
                          type="button"
                          aria-label="增加组数"
                          onClick={() => updateItem(it.rowId, { sets: Math.min(12, it.sets + 1) })}
                          className="text-ink-400 hover:text-ink-900"
                        >
                          <Plus size={9} strokeWidth={3} />
                        </button>
                      </div>

                      {/* 次数 */}
                      <input
                        value={it.reps}
                        onChange={(e) => updateItem(it.rowId, { reps: e.target.value.slice(0, 16) })}
                        className="w-[86px] shrink-0 rounded-full border border-line bg-paper-soft px-2 py-1 text-center text-[11.5px] text-ink-800 focus:border-azure/50 focus:outline-none"
                        placeholder="10–12"
                      />

                      {/* 排序 */}
                      <div className="flex shrink-0 flex-col">
                        <button
                          type="button"
                          aria-label="上移"
                          disabled={idx === 0}
                          onClick={() => moveItem(it.rowId, -1)}
                          className="text-ink-300 hover:text-ink-900 disabled:opacity-25"
                        >
                          <ArrowUp size={11} strokeWidth={2.6} />
                        </button>
                        <button
                          type="button"
                          aria-label="下移"
                          disabled={idx === plan.items.length - 1}
                          onClick={() => moveItem(it.rowId, 1)}
                          className="text-ink-300 hover:text-ink-900 disabled:opacity-25"
                        >
                          <ArrowDown size={11} strokeWidth={2.6} />
                        </button>
                      </div>

                      <button
                        type="button"
                        aria-label="删除"
                        onClick={() => removeItem(it.rowId)}
                        className="shrink-0 text-ink-300 hover:text-[#B42318]"
                      >
                        <Trash2 size={12} strokeWidth={2.2} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {plan.items.length > 0 && (
              <div className="flex items-center justify-between border-t border-line-soft px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => {
                    patch((p) => ({ ...p, items: [] }));
                    setToast('已清空，未保存前不影响已存计划');
                  }}
                  className="text-[11px] text-ink-400 hover:text-ink-900"
                >
                  清空列表
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/training/${plan.items[0].exerciseId}`)}
                  className="text-[11px] text-lime-deep hover:underline"
                >
                  先练第一个 →
                </button>
              </div>
            )}
          </div>
        </div>

        {/* ---------------- 已存计划 ---------------- */}
        <div className="mt-6 rounded-card border border-line bg-paper-pure p-4">
          <h2 className="text-[12px] font-medium text-ink-900">
            我的计划
            <span className="ml-1.5 text-[11px] font-normal text-ink-400">
              {saved.length} / 30
            </span>
          </h2>
          {saved.length === 0 ? (
            <p className="mt-2.5 text-[11.5px] text-ink-400">
              还没有保存的计划。搭好之后点右上角「保存」，会存在本机浏览器。
            </p>
          ) : (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {saved.map((p) => (
                <li
                  key={p.id}
                  className={`rounded-lg border px-3 py-2.5 ${
                    p.id === plan.id ? 'border-lime/40 bg-lime/10' : 'border-line-soft'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-medium text-ink-900">
                        {p.name}
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-ink-400">
                        {p.items.length} 动作 · {totalSets(p)} 组
                      </p>
                    </div>
                    {p.id === plan.id && (
                      <span className="shrink-0 rounded-full bg-lime/20 px-1.5 py-[1px] text-[9.5px] font-medium text-lime">
                        当前
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPlan(p);
                        setDirty(false);
                      }}
                      className="text-[10.5px] text-lime-deep hover:underline"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => doDelete(p.id)}
                      className="text-[10.5px] text-ink-400 hover:text-[#B42318]"
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mx-auto mt-8 max-w-[660px] rounded-card border border-line-soft bg-paper-soft px-4 py-3.5">
          <p className="text-[11px] leading-[1.8] text-ink-400">
            计划存在本机浏览器，清除缓存会丢失。同一动作可以添加多次以安排不同组次；
            组数上限 12 组、总行数上限 40 行，避免误操作产生无法执行的计划。
          </p>
        </div>
      </div>

      {toast && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 lg:bottom-6">
          <div className="flex items-center gap-2 rounded-full bg-deep px-4 py-2 text-[12px] font-semibold text-[#5CF2C4] shadow-lg">
            <Check size={12} strokeWidth={3} />
            {toast}
          </div>
        </div>
      )}
    </Layout>
  );
}

export default PlanBuilderPage;
