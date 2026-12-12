/**
 * ExerciseSearchBar —— 动作关键词搜索栏（带实时弹出候选列表）。
 *
 * 支持按中文名、英文名、部位、目标肌群或器械关键词实时检索，
 * 输入后即在下方弹出匹配动作，点击直接进入训练页。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import type { ExerciseConfig } from '../types/exercise';
import { BODY_TONE, ExerciseGlyph } from './ExerciseGlyph';

const BODY_PART_LABEL: Record<ExerciseConfig['bodyPart'], string> = {
  legs: '下肢',
  glutes: '臀部',
  chest: '胸',
  back: '背部',
  shoulders: '肩部',
  arms: '手臂',
  core: '核心',
  calves: '小腿',
  forearms: '前臂',
  cardio: '有氧',
};

/** 判断动作是否匹配搜索关键词（支持多词空格分词） */
export function matchExerciseKeyword(exercise: ExerciseConfig, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return true;
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  const haystack = [
    exercise.name,
    exercise.nameEn,
    BODY_PART_LABEL[exercise.bodyPart] ?? '',
    exercise.description,
    exercise.guidance?.muscles ?? '',
    exercise.guidance?.equipment ?? '',
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((t) => haystack.includes(t));
}

export interface ExerciseSearchBarProps {
  /** 可搜索的动作列表 */
  exercises: ExerciseConfig[];
  /** 当前输入值 */
  query: string;
  /** 输入变化回调 */
  onQueryChange: (value: string) => void;
  /** 选中某个动作（跳转训练） */
  onSelect: (exercise: ExerciseConfig) => void;
  /** 占位提示 */
  placeholder?: string;
  /** 最多弹出几条候选 */
  maxSuggestions?: number;
  /** 额外容器样式 */
  className?: string;
}

export function ExerciseSearchBar({
  exercises,
  query,
  onQueryChange,
  onSelect,
  placeholder = '搜索动作关键词，如：深蹲、划船、哑铃、胸…',
  maxSuggestions = 6,
  className = '',
}: ExerciseSearchBarProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const trimmed = query.trim();

  const suggestions = useMemo(() => {
    if (!trimmed) {
      return [];
    }
    return exercises
      .filter((ex) => matchExerciseKeyword(ex, trimmed))
      .slice(0, maxSuggestions);
  }, [exercises, trimmed, maxSuggestions]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (ex: ExerciseConfig) => {
    setOpen(false);
    onSelect(ex);
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <Search
          size={16}
          className="pointer-events-none absolute left-4 text-ink-400"
          strokeWidth={2}
        />
        <input
          type="search"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onQueryChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
            } else if (e.key === 'Enter' && suggestions.length > 0) {
              e.preventDefault();
              handleSelect(suggestions[0]);
            }
          }}
          placeholder={placeholder}
          aria-label="搜索训练动作"
          className="h-11 w-full rounded-full border border-line bg-paper-pure pl-11 pr-10 text-[13.5px] text-ink-900 shadow-[0_2px_10px_-6px_rgba(14,26,27,.14)] transition placeholder:text-ink-300 focus:border-ink-400 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              onQueryChange('');
              setOpen(false);
            }}
            aria-label="清空搜索"
            className="absolute right-3 flex h-6 w-6 items-center justify-center rounded-full text-ink-400 transition hover:bg-paper-soft hover:text-ink-800"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {open && trimmed.length > 0 && (
        <div
          role="listbox"
          aria-label="匹配的训练动作"
          className="absolute inset-x-0 top-[calc(100%+8px)] z-30 overflow-hidden rounded-2xl border border-line bg-paper-pure/95 shadow-[0_20px_48px_-18px_rgba(11,21,23,.24)] backdrop-blur-xl"
        >
          {suggestions.length > 0 ? (
            <ul className="divide-y divide-line-soft py-1">
              {suggestions.map((ex) => {
                const tone = BODY_TONE[ex.bodyPart] ?? BODY_TONE.legs;
                return (
                  <li key={ex.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(ex)}
                      className="group flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-paper-soft"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone.bg} ${tone.text}`}
                        >
                          <ExerciseGlyph id={ex.family ?? ex.id} size={20} />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-baseline gap-2">
                            <span className="truncate text-[13.5px] font-semibold text-ink-900">
                              {ex.name}
                            </span>
                            <span className="hidden truncate text-[10px] uppercase tracking-[.12em] text-ink-300 sm:inline">
                              {ex.nameEn}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-[11.5px] text-ink-400">
                            {BODY_PART_LABEL[ex.bodyPart]}
                            {ex.guidance?.muscles ? ` · ${ex.guidance.muscles}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-paper-soft text-ink-400 transition group-hover:bg-deep group-hover:text-lime">
                        <ArrowUpRight size={13} strokeWidth={2.2} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-4 py-5 text-center text-[12.5px] text-ink-400">
              未找到与「<span className="font-medium text-ink-700">{trimmed}</span>」相关的动作
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ExerciseSearchBar;
