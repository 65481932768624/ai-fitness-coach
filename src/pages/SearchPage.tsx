/**
 * SearchPage —— 独立动作搜索页（/search）。
 *
 * 交互流：先跳转到本搜索界面 → 输入或点选关键词查看匹配动作 → 点击具体动作卡片进入实时训练。
 */

import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, Search, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ExerciseCard } from '../components/ExerciseCard';
import { Layout } from '../components/Layout';
import { EXERCISE_LIST } from '../exercises';
import type { ExerciseConfig } from '../types/exercise';
import { HOT_SEARCH_KEYWORDS, matchExerciseKeyword } from '../utils/exerciseSearch';
import { goBackSafely } from '../utils/backStack';

export function SearchPage(): JSX.Element {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const inputRef = useRef<HTMLInputElement>(null);

  const query = searchParams.get('q') ?? '';
  const trimmed = query.trim();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const setQuery = (value: string): void => {
    if (value) {
      setSearchParams({ q: value }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const results = useMemo(
    () => EXERCISE_LIST.filter((ex) => matchExerciseKeyword(ex, trimmed)),
    [trimmed],
  );

  const handleSelect = (exercise: ExerciseConfig): void => {
    if (!exercise.supported) {
      return;
    }
    navigate(`/exercise/${exercise.id}`);
  };

  return (
    <Layout>
      <div className="mx-auto max-w-[820px] pt-3 sm:pt-6">
        {/* 顶栏返回 + 搜索输入框 */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => goBackSafely(navigate, '/exercises')}
            aria-label="返回上一页"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-paper-pure text-ink-600 transition hover:border-ink-300 hover:text-ink-900"
          >
            <ArrowLeft size={17} strokeWidth={2} />
          </button>

          <div className="relative flex flex-1 items-center">
            <Search
              size={16}
              className="pointer-events-none absolute left-4 text-ink-400"
              strokeWidth={2}
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  inputRef.current?.blur();
                }
              }}
              placeholder="输入动作关键词，如：深蹲、划船、哑铃、胸…"
              aria-label="搜索训练动作"
              className="h-11 w-full rounded-full border border-line bg-paper-pure pl-11 pr-10 text-[14px] text-ink-900 shadow-[0_2px_12px_-6px_rgba(14,26,27,.14)] transition placeholder:text-ink-300 focus:border-ink-400 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="清空搜索"
                className="absolute right-3 flex h-6 w-6 items-center justify-center rounded-full text-ink-400 transition hover:bg-paper-soft hover:text-ink-800"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* 热门搜索关键词 */}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11.5px] text-ink-400">热门搜索</span>
          {HOT_SEARCH_KEYWORDS.map((kw) => {
            const active = trimmed === kw;
            return (
              <button
                key={kw}
                type="button"
                onClick={() => setQuery(active ? '' : kw)}
                className={`rounded-full px-3 py-1 text-[12px] transition ${
                  active
                    ? 'bg-aero-cta font-semibold text-[#0A1B2E] shadow-soft'
                    : 'border border-line bg-paper-pure text-ink-600 hover:border-azure/35 hover:text-ink-900'
                }`}
              >
                {kw}
              </button>
            );
          })}
        </div>
      </div>

      {/* 结果统计与动作选择区 */}
      <div className="mt-8 flex items-center justify-between border-b border-line pb-3.5">
        <p className="text-[13px] font-medium text-ink-800">
          {trimmed ? `找到 ${results.length} 个相关动作` : `全部可选动作（${results.length}）`}
        </p>
        <span className="text-[11.5px] text-ink-400">点击查看动作演示并开始训练</span>
      </div>

      {results.length > 0 ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {results.map((exercise) => (
            <ExerciseCard key={exercise.id} exercise={exercise} onSelect={handleSelect} />
          ))}
        </div>
      ) : (
        <div className="mt-8 rounded-card border border-line-soft bg-paper-soft py-16 text-center">
          <p className="text-[13.5px] text-ink-500">
            没有找到与「<span className="font-medium text-ink-900">{trimmed}</span>」匹配的动作
          </p>
          <p className="mt-1.5 text-[12px] text-ink-400">
            可以试试搜索部位或器械关键词，如：胸、背、哑铃、器械、深蹲
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            className="mt-5 rounded-full border border-line bg-paper-pure px-5 py-2 text-[12.5px] text-ink-700 transition hover:border-ink-300"
          >
            清空关键词
          </button>
        </div>
      )}
    </Layout>
  );
}

export default SearchPage;
