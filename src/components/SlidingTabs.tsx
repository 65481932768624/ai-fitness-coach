/**
 * SlidingTabs —— iOS / Linear 风格物理滑动胶囊分段控制器。
 * 底部白色高亮胶囊随选中项用弹簧贝塞尔曲线平滑横滑，彻底告别死板瞬切。
 */
import { triggerHaptic } from '../utils/haptics';

export interface SlidingTabOption<T extends string> {
  key: T;
  label: string;
}

export function SlidingTabs<T extends string>({
  options,
  value,
  onChange,
  className = '',
}: {
  options: Array<SlidingTabOption<T>>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
}): JSX.Element {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.key === value),
  );
  const count = options.length;

  return (
    <div
      role="tablist"
      className={`relative grid rounded-2xl bg-[#E8EEF5] p-1 ${className}`}
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
    >
      {/* 弹簧物理滑动高亮底座 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-1 left-1 top-1 rounded-xl bg-white shadow-[0_4px_14px_-4px_rgba(15,35,65,0.16)]"
        style={{
          width: `calc((100% - 8px) / ${count})`,
          transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
          transition: 'transform 320ms cubic-bezier(0.34, 1.38, 0.64, 1)',
          willChange: 'transform',
        }}
      />
      {options.map((opt) => {
        const active = opt.key === value;
        return (
          <button
            key={opt.key}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => {
              if (!active) {
                triggerHaptic('light');
                onChange(opt.key);
              }
            }}
            className={`relative z-10 rounded-xl px-2.5 py-2 text-[12.5px] transition-colors duration-200 active:scale-[0.97] ${
              active ? 'font-bold text-ink-900' : 'font-medium text-ink-500 hover:text-ink-800'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
