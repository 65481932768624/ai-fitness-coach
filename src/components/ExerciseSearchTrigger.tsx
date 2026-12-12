/**
 * ExerciseSearchTrigger —— 搜索入口栏（点击跳转至独立搜索页 /search）。
 */

import { Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

export interface ExerciseSearchTriggerProps {
  placeholder?: string;
  className?: string;
}

export function ExerciseSearchTrigger({
  placeholder = '搜索动作关键词，如：深蹲、划船、哑铃…',
  className = '',
}: ExerciseSearchTriggerProps): JSX.Element {
  const navigate = useNavigate();

  return (
    <button
      type="button"
      onClick={() => navigate('/search')}
      aria-label="进入动作搜索页面"
      className={`group flex h-11 w-full items-center gap-3 rounded-full border border-line bg-paper-pure px-4 text-left shadow-[0_2px_10px_-6px_rgba(14,26,27,.14)] transition hover:border-ink-300 hover:shadow-[0_6px_18px_-10px_rgba(14,26,27,.2)] ${className}`}
    >
      <Search
        size={16}
        className="shrink-0 text-ink-400 transition group-hover:text-ink-700"
        strokeWidth={2}
      />
      <span className="truncate text-[13.5px] text-ink-300 transition group-hover:text-ink-500">
        {placeholder}
      </span>
    </button>
  );
}

export default ExerciseSearchTrigger;
