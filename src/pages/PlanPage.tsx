/**
 * PlanPage —— 训练计划推荐。
 *
 * 与外面通用计划的区别：这里每个动作都能一键进训练页，
 * 直接复用姿态判定与语音提示，不存在「计划里写了但产品做不了」的情况。
 */

import { useMemo, useState } from 'react';
import { ArrowLeft, Clock, Layers, Lightbulb, Play, Target } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { PLAN_OPTIONS } from '../data/trainingPlans';
import { getExercise } from '../exercises';
import { goBackSafely } from '../utils/backStack';

const PART_CN: Record<string, string> = {
  legs: '下肢', glutes: '臀部', chest: '胸', back: '背部', shoulders: '肩部',
  arms: '手臂', core: '核心', calves: '小腿', forearms: '前臂', cardio: '有氧',
};

export function PlanPage(): JSX.Element {
  const navigate = useNavigate();
  const [activeId, setActiveId] = useState<string>(PLAN_OPTIONS[0].id);
  const plan = useMemo(
    () => PLAN_OPTIONS.find((p) => p.id === activeId) ?? PLAN_OPTIONS[0],
    [activeId],
  );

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
          <p className="eyebrow">训练计划</p>
          <h1 className="display mt-4 text-[28px] leading-tight sm:text-[36px]">
            按你的水平，从一个能做完的计划开始
          </h1>
          <p className="mt-3 max-w-[640px] text-[13px] leading-[1.85] text-ink-500">
            计划里的每个动作都来自本站动作库，点「去训练」直接进实时判定页。
            体态与康复建议单列在最后，不计入训练量。
          </p>
        </div>

        {/* 自建入口 */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-paper-pure px-4 py-3">
          <div>
            <p className="text-[12.5px] font-medium text-ink-900">不想按推荐来？</p>
            <p className="mt-0.5 text-[11px] text-ink-400">
              从动作库里自己挑动作，调组数、次数和顺序，存成自己的计划。
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/plan-builder')}
            className="btn-lime shrink-0 px-4 py-2 text-[12px]"
          >
            自建计划
          </button>
        </div>

        {/* 方案切换 */}
        <div className="mt-7 flex flex-wrap gap-2">
          {PLAN_OPTIONS.map((p) => {
            const on = p.id === plan.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setActiveId(p.id)}
                className={`rounded-full border px-4 py-2 text-[12.5px] transition-all ${
                  on
                    ? 'border-transparent bg-aero-cta font-semibold text-[#0A1B2E] shadow-soft'
                    : 'border-line bg-paper-pure text-ink-600 hover:border-azure/35 hover:text-ink-900'
                }`}
              >
                {p.name}
              </button>
            );
          })}
        </div>

        {/* 方案概览 */}
        <div className="mt-5 rounded-card border border-line bg-paper-pure p-5">
          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className="text-[17px] font-semibold text-ink-900">{plan.name}</h2>
            <span className="text-[11.5px] text-ink-400">{plan.audience}</span>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Metric icon={<Target size={13} />} label="频率" value={plan.frequency} />
            <Metric icon={<Layers size={13} />} label="强度" value={plan.intensity} />
            <Metric
              icon={<Clock size={13} />}
              label="单次量"
              value={(() => {
                const ms = plan.days.map((d) => d.minutes);
                const lo = Math.min(...ms);
                const hi = Math.max(...ms);
                return `${plan.totalSets} 组 · ${lo === hi ? `${lo} 分钟` : `${lo}–${hi} 分钟`}`;
              })()}
            />
          </div>
        </div>

        {/* 训练日 */}
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          {plan.days.map((day, di) => {
            const daySets = day.items.reduce((s, it) => s + it.sets, 0);
            return (
              <div key={day.name} className="rounded-card border border-line bg-paper-pure">
                <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-lime/15 text-[10.5px] font-semibold text-lime">
                      {di + 1}
                    </span>
                    <div>
                      <p className="text-[13px] font-medium text-ink-900">{day.name}</p>
                      <p className="text-[10.5px] text-ink-400">{day.focus}</p>
                    </div>
                  </div>
                  <span className="text-[10.5px] text-ink-400">
                    {day.items.length} 动作 · {daySets} 组 · {day.minutes} 分
                  </span>
                </div>

                <ul className="divide-y divide-line-soft">
                  {day.items.map((item) => {
                    const cfg = getExercise(item.id);
                    return (
                      <li key={item.id} className="px-4 py-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[12.5px] font-medium text-ink-900">
                                {cfg?.name ?? item.id}
                              </span>
                              <span className="rounded-full bg-paper-soft px-1.5 py-[1px] text-[10px] text-ink-400">
                                {cfg ? PART_CN[cfg.bodyPart] ?? cfg.bodyPart : '—'}
                              </span>
                            </div>
                            {item.cue && (
                              <p className="mt-1 text-[11px] leading-[1.6] text-ink-400">
                                {item.cue}
                              </p>
                            )}
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="num text-[12px] font-medium text-ink-800">
                              {item.sets} × {item.reps}
                            </p>
                            {cfg?.supported && (
                              <button
                                type="button"
                                onClick={() => navigate(`/exercise/${item.id}`)}
                                className="mt-1 inline-flex items-center gap-1 rounded-full bg-lime/15 px-2.5 py-0.5 text-[10.5px] font-medium text-lime transition hover:bg-lime/25"
                              >
                                <Play size={9} strokeWidth={2.6} />
                                演示与开练
                              </button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>

        {/* 体态建议 */}
        {plan.posture && plan.posture.length > 0 && (
          <div className="mt-6 rounded-card border border-line bg-paper-pure p-5">
            <div className="flex items-center gap-2">
              <Lightbulb size={14} className="text-lime-deep" strokeWidth={2.2} />
              <h2 className="text-[13px] font-medium text-ink-900">体态与康复建议</h2>
              <span className="text-[10.5px] text-ink-400">不计入训练量</span>
            </div>
            <ul className="mt-3 space-y-2.5">
              {plan.posture.map((p) => (
                <li key={p.issue} className="flex flex-wrap items-start gap-2">
                  <span className="mt-[2px] rounded-full border border-lime/25 bg-lime/15 px-2.5 py-[1px] text-[10.5px] font-medium text-lime">
                    {p.issue}
                  </span>
                  <span className="flex-1 text-[11.5px] leading-[1.7] text-ink-500">
                    {p.advice.join('；')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* 说明 */}
        <div className="mx-auto mt-8 max-w-[660px] rounded-card border border-line-soft bg-paper-soft px-4 py-3.5">
          <p className="text-[11px] leading-[1.8] text-ink-400">
            组数为单日总量，不含热身。同一次训练里组间休息 60–90 秒，主项 2–3 分钟。
            连续两周无法完成计划标注的组次，说明重量偏大，先降重量再加量。
            身体有明确诊断或术后恢复期，请先看「禁忌查询」筛选一遍。
          </p>
        </div>
      </div>
    </Layout>
  );
}

function Metric({
  icon,
  label,
  value,
}: {
  icon: JSX.Element;
  label: string;
  value: string;
}): JSX.Element {
  return (
    <div className="rounded-lg border border-line-soft px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[10.5px] text-ink-400">
        {icon}
        {label}
      </div>
      <p className="mt-1 text-[11.5px] leading-[1.6] text-ink-700">{value}</p>
    </div>
  );
}

export default PlanPage;
