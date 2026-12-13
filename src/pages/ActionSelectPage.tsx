/**
 * ActionSelectPage —— 动作库（参考第 3 张图样式）。
 *
 * 布局结构：
 * - 顶部：搜索动作入口（跳 /search）+ 计划/自建快捷图标按钮；
 * - 左侧：竖向部位分类栏（胸 / 背 / 腿 / 臀部 / 肩 / 二头 / 三头 / 核心，带蓝色选中指示条）；
 * - 右侧：上方横向器材筛选胶囊（全部 / 器械 / 哑铃 / 杠铃 / 绳索 / 徒手）+ 两列纯白底解剖插图卡片网格；
 * - 交互：点击任意动作卡片 → 跳转到「动作演示页」(/exercise/:exerciseId) → 再点击「去训练」进入训练页。
 */

import { useMemo, useState } from 'react';
import { Compass, Plus, Search } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { ExerciseAnatomicalIllustration } from '../components/ExerciseAnatomicalIllustration';
import { Layout } from '../components/Layout';
import { EXERCISE_LIST } from '../exercises';
import type { ExerciseConfig } from '../types/exercise';
import {
  EQUIPMENT_TABS,
  getExerciseMedia,
  LIBRARY_PART_TABS,
  resolveEquipmentKey,
  resolveLibraryPart,
  type EquipmentKey,
  type LibraryPartKey,
} from '../utils/exerciseMedia';

export function ActionSelectPage(): JSX.Element {
  const navigate = useNavigate();
  const [part, setPart] = useState<LibraryPartKey>('all');
  const [equipment, setEquipment] = useState<EquipmentKey>('all');

  /** 当前部位下的动作列表（用于动态计算该部位可用器材胶囊，避免点到空列表） */
  const partExercises = useMemo(() => {
    const base =
      part === 'all'
        ? EXERCISE_LIST
        : EXERCISE_LIST.filter((e) => resolveLibraryPart(e) === part);
    // 有专属 3D 演示的动作（哑铃侧平举、哑铃弯举）置前展示，方便快速体验
    return [...base].sort((a, b) => {
      const a3d = getExerciseMedia(a.id)?.has3DDemo ? 1 : 0;
      const b3d = getExerciseMedia(b.id)?.has3DDemo ? 1 : 0;
      return b3d - a3d;
    });
  }, [part]);

  /** 当前部位中实际存在的器材标签 */
  const availableEquipments = useMemo(() => {
    const present = new Set<EquipmentKey>(['all']);
    for (const ex of partExercises) {
      present.add(resolveEquipmentKey(ex));
    }
    return EQUIPMENT_TABS.filter((tab) => present.has(tab.key));
  }, [partExercises]);

  /** 切换部位时若当前器材在新部位不存在则自动回退到「全部」 */
  const effectiveEquipment: EquipmentKey = availableEquipments.some((t) => t.key === equipment)
    ? equipment
    : 'all';

  const list = useMemo(() => {
    if (effectiveEquipment === 'all') {
      return partExercises;
    }
    return partExercises.filter((e) => resolveEquipmentKey(e) === effectiveEquipment);
  }, [partExercises, effectiveEquipment]);

  const activePartLabel =
    LIBRARY_PART_TABS.find((t) => t.key === part)?.label ?? '全部';
  const activeEqLabel =
    EQUIPMENT_TABS.find((t) => t.key === effectiveEquipment)?.label ?? '全部';

  const handleSelect = (exercise: ExerciseConfig): void => {
    if (!exercise.supported) {
      return;
    }
    navigate(`/exercise/${exercise.id}`);
  };

  return (
    <Layout>
      <div className="-mx-4 -mt-4 flex min-h-[calc(100vh-56px)] flex-col bg-[#F5F6FA] sm:mx-0 sm:mt-0 sm:min-h-[calc(100vh-140px)] sm:overflow-hidden sm:rounded-[22px] sm:border sm:border-black/[.06]">
        {/* 顶部搜索行（对齐参考图顶栏） */}
        <div className="flex items-center gap-2.5 bg-white px-3.5 py-3 shadow-[0_1px_0_rgba(15,23,42,.05)] sm:px-5">
          <button
            type="button"
            onClick={() => navigate('/search')}
            aria-label="前往搜索动作"
            className="flex h-10 flex-1 items-center justify-between rounded-xl bg-[#F4F5F8] px-3.5 text-left text-[14px] text-[#9AA0AC] transition active:bg-[#EBEEF4]"
          >
            <span>搜索动作</span>
            <Search size={18} className="text-[#3A3F4B]" strokeWidth={2} />
          </button>

          <Link
            to="/plans"
            aria-label="训练计划"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F5F8] text-[#2246C4] transition hover:bg-[#EAEFF9]"
          >
            <Compass size={19} strokeWidth={2} />
          </Link>
          <Link
            to="/plan-builder"
            aria-label="自建训练计划"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F4F5F8] text-[#3A3F4B] transition hover:bg-[#EAECEF]"
          >
            <Plus size={19} strokeWidth={2} />
          </Link>
        </div>

        {/* 主体左右分栏：左侧部位导航 + 右侧器材筛选与双列卡片 */}
        <div className="flex flex-1 items-stretch">
          {/* 左侧竖向部位栏 */}
          <aside
            aria-label="按部位筛选"
            className="w-[74px] shrink-0 bg-[#F5F6FA] py-2 sm:w-[96px]"
          >
            <nav className="sticky top-[68px] flex flex-col">
              {LIBRARY_PART_TABS.map((tab) => {
                const active = part === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setPart(tab.key)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex h-12 items-center justify-center px-2 text-[13.5px] transition-colors sm:text-[14px] ${
                      active
                        ? 'bg-white font-semibold text-[#1E40AF]'
                        : 'font-normal text-[#565D6D] hover:text-[#1D2433]'
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2.5 bottom-2.5 w-[3.5px] rounded-r-full bg-[#1E40AF]"
                      />
                    )}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* 右侧器材胶囊 + 两列白底卡片网格 */}
          <section className="min-w-0 flex-1 bg-[#F7F8FC] px-3 pb-10 pt-3 sm:px-5 sm:pt-4">
            {/* 横向器材筛选条 */}
            <div
              className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-2"
              role="tablist"
              aria-label="按器材筛选"
            >
              {availableEquipments.map((tab) => {
                const active = effectiveEquipment === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setEquipment(tab.key)}
                    className={`shrink-0 rounded-lg px-3.5 py-1.5 text-[12.5px] transition sm:text-[13px] ${
                      active
                        ? 'bg-[#1D3E8F] font-medium text-white shadow-[0_2px_8px_-2px_rgba(29,62,143,.45)]'
                        : 'bg-white font-normal text-[#525A6A] ring-1 ring-black/[.05] hover:text-[#1D2433]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* 当前分组小标题 */}
            <div className="mt-1.5 mb-2.5 flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-[#7B8394]">
                {effectiveEquipment === 'all' ? activePartLabel : activeEqLabel}
              </span>
              <span className="text-[11.5px] text-[#9AA2B2]">共 {list.length} 个</span>
            </div>

            {/* 两列纯白圆角卡片（手机 2 列，大屏 3-4 列） */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4">
              {list.map((exercise) => {
                const media = getExerciseMedia(exercise.id);
                return (
                  <button
                    key={exercise.id}
                    type="button"
                    onClick={() => handleSelect(exercise)}
                    className="group relative flex flex-col items-center rounded-2xl bg-white px-2.5 pb-3 pt-2.5 text-center shadow-[0_2px_10px_-6px_rgba(15,23,42,.12)] ring-1 ring-black/[.04] transition hover:-translate-y-0.5 hover:shadow-[0_8px_20px_-10px_rgba(15,23,42,.18)] active:scale-[0.98]"
                  >
                    {media?.has3DDemo && (
                      <span className="absolute right-2 top-2 z-10 rounded-full bg-[#FFF2EC] px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[#E05224] ring-1 ring-[#F06535]/20">
                        3D演示
                      </span>
                    )}

                    <div className="flex aspect-[4/4.2] w-full items-center justify-center overflow-hidden rounded-xl bg-white p-1">
                      <ExerciseAnatomicalIllustration
                        exercise={exercise}
                        className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    </div>

                    <span className="mt-2 line-clamp-1 w-full text-[13px] font-medium text-[#222834] sm:text-[13.5px]">
                      {exercise.name}
                    </span>
                  </button>
                );
              })}
            </div>

            {list.length === 0 && (
              <div className="mt-4 rounded-2xl bg-white py-14 text-center ring-1 ring-black/[.04]">
                <p className="text-[13px] text-[#7B8394]">当前筛选下暂无动作，切换部位或器材试试。</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </Layout>
  );
}

export default ActionSelectPage;
