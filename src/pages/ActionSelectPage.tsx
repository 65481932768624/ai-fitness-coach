/**
 * ActionSelectPage —— 《态界 · FormEdge》v2.1 冰晶瓷白动作库（严格对齐 33 个实测精校动作）。
 *
 * 设计亮点：
 * 1. 严格保留「删除顶部横向器械选择栏」要求，视觉更通透聚焦；
 * 2. 3D 白色背景解剖人物图与纯白瓷白卡片零边框无缝融为一体，旗舰 3D 动作配薄荷冰晶微光边框；
 * 3. 左侧竖向部位导航（全部 / 胸 / 背 / 腿 / 臀部 / 肩 / 二头 / 三头 / 核心）+ 天青薄荷指示条；
 * 4. 60fps content-visibility: auto 零卡顿滚动。
 */

import { useEffect, useMemo, useState } from 'react';
import { Compass, Plus, Search, Zap } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ExerciseAnatomicalIllustration } from '../components/ExerciseAnatomicalIllustration';
import { Layout } from '../components/Layout';
import { EXERCISE_LIST } from '../exercises';
import type { ExerciseConfig } from '../types/exercise';
import {
  getExerciseMedia,
  LIBRARY_PART_TABS,
  resolveLibraryPart,
  type LibraryPartKey,
} from '../utils/exerciseMedia';
import { spawnTapRipple, triggerHaptic } from '../utils/haptics';

export function ActionSelectPage(): JSX.Element {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialPart = (searchParams.get('part') as LibraryPartKey | null) ?? 'all';
  const validInitial: LibraryPartKey = LIBRARY_PART_TABS.some((t) => t.key === initialPart)
    ? initialPart
    : 'all';

  const [part, setPart] = useState<LibraryPartKey>(validInitial);

  // 同步外部跳转（例如从首页肌群热力图跳转 /exercises?part=chest）
  useEffect(() => {
    setPart(validInitial);
  }, [validInitial]);

  const partCounts = useMemo(() => {
    const counts: Record<string, number> = { all: EXERCISE_LIST.length };
    for (const ex of EXERCISE_LIST) {
      const p = resolveLibraryPart(ex);
      counts[p] = (counts[p] ?? 0) + 1;
    }
    return counts;
  }, []);

  const filtered = useMemo(() => {
    const list =
      part === 'all'
        ? EXERCISE_LIST
        : EXERCISE_LIST.filter((ex) => resolveLibraryPart(ex) === part);

    return [...list].sort((a, b) => {
      const a3d = getExerciseMedia(a.id)?.has3DDemo ? 2 : getExerciseMedia(a.id)?.cardImage ? 1 : 0;
      const b3d = getExerciseMedia(b.id)?.has3DDemo ? 2 : getExerciseMedia(b.id)?.cardImage ? 1 : 0;
      if (b3d !== a3d) return b3d - a3d;
      return 0;
    });
  }, [part]);

  const handleSelect = (exercise: ExerciseConfig): void => {
    if (!exercise.supported) return;
    navigate(`/exercise/${exercise.id}`);
  };

  const activePartLabel = LIBRARY_PART_TABS.find((t) => t.key === part)?.label ?? '全部';

  return (
    <Layout flush>
      <div className="mx-auto flex min-h-[calc(100vh-116px)] max-w-[1160px] flex-col">
        {/* 顶部轻柔冰晶搜索栏（仿参考图 Explore exercises...，无器械栏！） */}
        <div className="flex items-center gap-2 border-b border-slate-900/[.06] bg-[#F4F7FB]/95 px-3.5 py-2.5 sm:px-5">
          <button
            type="button"
            onClick={() => navigate('/search')}
            aria-label="前往搜索动作"
            className="flex h-10 flex-1 items-center gap-2.5 rounded-2xl bg-[#E8EFF6] px-3.5 text-left text-[13.5px] text-ink-500 transition hover:bg-[#E0E9F3] active:scale-[0.99]"
          >
            <Search size={16} className="shrink-0 text-ink-400" strokeWidth={2.2} />
            <span className="truncate">搜索 {EXERCISE_LIST.length} 个精校动作…</span>
          </button>

          <Link
            to="/plans"
            aria-label="分化训练计划"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-slate-900/[.07] bg-white text-azure shadow-soft transition active:scale-95"
          >
            <Compass size={18} />
          </Link>
          <Link
            to="/plan-builder"
            aria-label="自建训练计划"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-slate-900/[.07] bg-white text-ink-800 shadow-soft transition active:scale-95"
          >
            <Plus size={18} />
          </Link>
        </div>

        {/* 主体左右分栏（已彻底移除顶部器械选择栏！） */}
        <div className="flex flex-1 items-stretch">
          {/* 左侧竖向部位导航栏 */}
          <aside
            aria-label="按部位筛选"
            className="w-[74px] shrink-0 border-r border-slate-900/[.06] bg-[#EEF3F9]/80 py-2 sm:w-[96px]"
          >
            <nav className="sticky top-[62px] flex flex-col gap-1 px-1.5">
              {LIBRARY_PART_TABS.map((tab) => {
                const active = part === tab.key;
                const count = partCounts[tab.key] ?? 0;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setPart(tab.key);
                    }}
                    className={`relative flex flex-col items-center justify-center rounded-2xl px-1.5 py-2.5 text-center transition-all ${
                      active
                        ? 'bg-white font-bold text-ink-900 shadow-soft'
                        : 'text-ink-500 hover:bg-white/60 hover:text-ink-800'
                    }`}
                  >
                    {active && (
                      <span
                        className="absolute bottom-2 left-0 top-2 w-[3.5px] rounded-r-full"
                        style={{ backgroundImage: 'linear-gradient(180deg, #4B8BF5 0%, #3EE8BC 100%)' }}
                      />
                    )}
                    <span className="text-[13px] leading-tight">{tab.label}</span>
                    <span className={`num mt-0.5 text-[10px] ${active ? 'font-bold text-mint' : 'text-ink-400'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* 右侧纯白冰晶动作网格 */}
          <div className="min-w-0 flex-1 px-3 py-3.5 sm:px-5 sm:py-5">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h1 className="text-[16px] font-bold text-ink-900">
                  {activePartLabel === '全部' ? '全部动作' : `${activePartLabel}动作`}
                </h1>
                <span className="rounded-full bg-mint/[.12] px-2.5 py-0.5 text-[10.5px] font-semibold text-mint">
                  MediaPipe 实测标定
                </span>
              </div>
              <span className="num text-[12px] font-medium text-ink-400">共 {filtered.length} 个</span>
            </div>

            <div key={part} className="animate-card-in grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {filtered.map((exercise) => {
                const media = getExerciseMedia(exercise.id);
                const is3D = Boolean(media?.has3DDemo);
                const hasImg = Boolean(media?.cardImage);
                const muscleLabel = exercise.guidance?.muscles.split(/[、，,]/)[0] ?? '目标肌群';
                return (
                  <button
                    key={exercise.id}
                    type="button"
                    onClick={(e) => {
                      spawnTapRipple(e, 'aqua');
                      triggerHaptic('light');
                      handleSelect(exercise);
                    }}
                    className={`cv-auto card-interactive group relative flex flex-col overflow-hidden p-2.5 text-left ${
                      is3D ? 'border-mint-bright/55 shadow-mintring' : ''
                    }`}
                  >
                    {/* 纯白无缝解剖视窗：与瓷白卡片自然融合无割裂白块 */}
                    <div className="relative aspect-[4/3.6] w-full overflow-hidden rounded-2xl bg-[#F8FAFD]">
                      <ExerciseAnatomicalIllustration exercise={exercise} />
                      {is3D ? (
                        <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-full bg-deep px-2 py-0.5 text-[9.5px] font-bold text-[#5CF2C4]">
                          <Zap size={9} />
                          3D演示
                        </span>
                      ) : hasImg ? (
                        <span className="absolute right-1.5 top-1.5 rounded-full bg-deep/90 px-2 py-0.5 text-[9.5px] font-semibold text-white">
                          高精解剖
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-2.5 px-1 pb-0.5">
                      <h2 className="truncate text-[13.5px] font-bold text-ink-900 transition-colors group-hover:text-azure">
                        {exercise.name}
                      </h2>
                      <div className="mt-1 flex items-center justify-between gap-1 text-[11px]">
                        <span className="truncate text-ink-400">{muscleLabel}</span>
                        <span className="num shrink-0 font-semibold text-mint">
                          {exercise.rules.length}项纠错
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
}

export default ActionSelectPage;
