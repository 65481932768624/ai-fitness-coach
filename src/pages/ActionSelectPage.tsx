/**
 * ActionSelectPage —— 动作库。
 *
 * 简约目录页：居中标题 + 搜索入口（跳转至独立搜索页）+ 部位胶囊筛选 + 动作卡片网格。
 */

import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { ExerciseCard } from '../components/ExerciseCard';
import { ExerciseSearchTrigger } from '../components/ExerciseSearchTrigger';
import { EXERCISE_LIST } from '../exercises';
import type { ExerciseConfig } from '../types/exercise';
import { scheduleIdlePoseWarmup } from '../utils/poseWarmup';

type Filter = 'all' | ExerciseConfig['bodyPart'];

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'chest', label: '胸' },
  { key: 'back', label: '背部' },
  { key: 'legs', label: '下肢' },
  { key: 'glutes', label: '臀部' },
  { key: 'shoulders', label: '肩部' },
  { key: 'arms', label: '手臂' },
  { key: 'core', label: '核心' },
];

export function ActionSelectPage(): JSX.Element {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    scheduleIdlePoseWarmup();
  }, []);

  const list = useMemo(
    () => (filter === 'all' ? EXERCISE_LIST : EXERCISE_LIST.filter((e) => e.bodyPart === filter)),
    [filter],
  );

  const handleSelect = (exercise: ExerciseConfig): void => {
    if (!exercise.supported) {
      return;
    }
    navigate(`/training/${exercise.id}`);
  };

  return (
    <Layout>
      <div className="mx-auto max-w-[760px] pt-5 text-center sm:pt-8">
        <p className="eyebrow justify-center">动作库</p>
        <h1 className="display mt-4 text-[30px] leading-[1.15] sm:text-[42px]">选择训练动作</h1>
        <p className="mx-auto mt-3 max-w-[500px] text-[13px] leading-[1.8] text-ink-500 sm:text-[14px]">
          保持全身入镜，相对镜头 45° 最能拍摄到清晰的关节角度。
        </p>

        <ExerciseSearchTrigger className="mx-auto mt-6 max-w-[520px]" />
      </div>

      <div className="mt-8 flex flex-col items-center gap-3 border-b border-line pb-4 sm:flex-row sm:justify-between">
        <div
          className="no-scrollbar -mx-4 flex w-[calc(100%+2rem)] items-center gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:w-auto sm:px-0"
          role="tablist"
          aria-label="按部位筛选"
        >
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.key)}
                className={`tab-pill shrink-0 ${active ? 'tab-pill-active' : ''}`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <span className="shrink-0 text-[11.5px] text-ink-400">共 {list.length} 个动作</span>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((exercise) => (
          <ExerciseCard key={exercise.id} exercise={exercise} onSelect={handleSelect} />
        ))}
      </div>

      {list.length === 0 && (
        <div className="mt-6 rounded-card border border-line-soft bg-paper-soft py-14 text-center">
          <p className="text-[13px] text-ink-400">这个部位还没有动作，换一个筛选试试。</p>
        </div>
      )}

      <div className="mx-auto mt-12 flex max-w-[520px] items-start gap-3 rounded-card border border-line-soft bg-paper-soft px-5 py-3.5">
        <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-lime-deep" />
        <p className="text-[11.5px] leading-[1.85] text-ink-400">
          镜头与胸口齐平、距离 2–3 米，所有姿态识别均在本机完成，不上传任何视频。
        </p>
      </div>
    </Layout>
  );
}

export default ActionSelectPage;
