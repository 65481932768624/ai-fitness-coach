/**
 * ActionSelectPage —— 动作库。
 *
 * 简约目录页：居中标题 + 关键词搜索栏（实时弹出匹配动作）+ 部位胶囊筛选 + 动作卡片网格。
 */

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { ExerciseCard } from '../components/ExerciseCard';
import { ExerciseSearchBar, matchExerciseKeyword } from '../components/ExerciseSearchBar';
import { EXERCISE_LIST } from '../exercises';
import type { ExerciseConfig } from '../types/exercise';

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
  const [query, setQuery] = useState('');

  const list = useMemo(
    () =>
      EXERCISE_LIST.filter(
        (e) =>
          (filter === 'all' || e.bodyPart === filter) &&
          matchExerciseKeyword(e, query),
      ),
    [filter, query],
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

        <ExerciseSearchBar
          exercises={EXERCISE_LIST}
          query={query}
          onQueryChange={setQuery}
          onSelect={handleSelect}
          className="mx-auto mt-6 max-w-[520px] text-left"
        />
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

        <span className="shrink-0 text-[11.5px] text-ink-400">
          {query.trim() ? `匹配 ${list.length} 个` : `共 ${list.length} 个动作`}
        </span>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((exercise) => (
          <ExerciseCard key={exercise.id} exercise={exercise} onSelect={handleSelect} />
        ))}
      </div>

      {list.length === 0 && (
        <div className="mt-6 rounded-card border border-line-soft bg-paper-soft py-14 text-center">
          <p className="text-[13px] text-ink-400">没有找到匹配的动作，换个关键词或部位试试。</p>
          {(query.trim() || filter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
              className="mt-3 rounded-full border border-line bg-paper-pure px-4 py-1.5 text-[12px] text-ink-700 transition hover:border-ink-300"
            >
              重置筛选
            </button>
          )}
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
