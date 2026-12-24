/**
 * BodyMetricsEditor —— 彻底修复“身高/体重/年龄无法输入修改”问题的高交互身体档案编辑器。
 *
 * 解决旧版受控输入框按键即刻强制 clamp 导致无法退格/重输的硬伤：
 * 1. 输入框采用独立草稿态字符串 + inputMode="numeric"，可自由清空、退格、输入任意数字；
 *    有效范围内实时联动重算热量与家常食谱克重，仅在失焦/回车时温和校验边界；
 * 2. 每个数值均配「- / + 微调按钮」+「天青薄荷液态滑条」，手机单手一滑即改；
 * 3. 内置 4 组常见体型一键速选预设（娇小女生 / 标准女生 / 标准男生 / 壮实男生）。
 */
import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { ACTIVITY_OPTIONS, type UserBodyProfile } from '../data/nutritionData';
import { triggerHaptic } from '../utils/haptics';

interface MetricFieldProps {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  ariaName: string;
  onChange: (next: number) => void;
}

function MetricRow({
  label,
  unit,
  value,
  min,
  max,
  step = 1,
  ariaName,
  onChange,
}: MetricFieldProps): JSX.Element {
  const [draft, setDraft] = useState<string>(String(value));
  const [focused, setFocused] = useState(false);

  // 当外部通过预设或另一处更新数值时，同步草稿（非聚焦状态下）
  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const commit = (rawStr: string) => {
    const cleaned = rawStr.replace(/[^\d.]/g, '');
    const parsed = Math.round(Number(cleaned));
    if (!cleaned || Number.isNaN(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, parsed));
    setDraft(String(clamped));
    if (clamped !== value) {
      onChange(clamped);
    }
  };

  const handleInputChange = (rawStr: string) => {
    // 只允许数字，绝不在输入中途强制把“17”弹回“135”！
    const cleaned = rawStr.replace(/[^\d]/g, '').slice(0, 3);
    setDraft(cleaned);
    if (cleaned !== '') {
      const n = Number(cleaned);
      if (n >= min && n <= max) {
        onChange(n);
      }
    }
  };

  const bump = (delta: number) => {
    triggerHaptic('light');
    const next = Math.max(min, Math.min(max, value + delta));
    setDraft(String(next));
    onChange(next);
  };

  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));

  return (
    <div className="rounded-2xl border border-slate-900/[.05] bg-paper-soft/90 p-3 transition-colors focus-within:border-azure/45 focus-within:bg-white">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-ink-600">{label}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`减少${ariaName}`}
            onClick={() => bump(-step)}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-900/[.08] bg-white text-ink-700 shadow-sm transition hover:border-azure/40 active:scale-90"
          >
            <Minus size={13} strokeWidth={2.5} />
          </button>

          <div className="flex items-baseline rounded-xl border border-slate-900/[.08] bg-white px-2.5 py-1">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label={ariaName}
              value={draft}
              onFocus={(e) => {
                setFocused(true);
                e.currentTarget.select();
              }}
              onChange={(e) => handleInputChange(e.target.value)}
              onBlur={() => {
                setFocused(false);
                commit(draft);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              className="num w-[42px] bg-transparent text-center text-[16px] font-bold text-ink-900 focus:outline-none"
            />
            <span className="ml-0.5 text-[11px] font-medium text-ink-400">{unit}</span>
          </div>

          <button
            type="button"
            aria-label={`增加${ariaName}`}
            onClick={() => bump(step)}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-900/[.08] bg-white text-ink-700 shadow-sm transition hover:border-azure/40 active:scale-90"
          >
            <Plus size={13} strokeWidth={2.5} />
          </button>
        </div>
      </div>

      {/* 天青薄荷交互滑条：手机端单指拖动丝滑调参 */}
      <div className="mt-2.5 flex items-center gap-2">
        <span className="num text-[10px] text-ink-400">{min}</span>
        <input
          type="range"
          aria-label={`${ariaName}滑条`}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const next = Number(e.target.value);
            setDraft(String(next));
            onChange(next);
          }}
          className="aero-slider flex-1"
          style={{
            background: `linear-gradient(90deg, #4B8BF5 0%, #3EE8BC ${pct}%, #DCE6F2 ${pct}%, #DCE6F2 100%)`,
          }}
        />
        <span className="num text-[10px] text-ink-400">{max}</span>
      </div>
    </div>
  );
}

const BODY_PRESETS: Array<{
  label: string;
  gender: 'male' | 'female';
  heightCm: number;
  weightKg: number;
  age: number;
}> = [
  { label: '娇小女生 158/48', gender: 'female', heightCm: 158, weightKg: 48, age: 23 },
  { label: '标准女生 165/55', gender: 'female', heightCm: 165, weightKg: 55, age: 25 },
  { label: '标准男生 175/70', gender: 'male', heightCm: 175, weightKg: 70, age: 25 },
  { label: '高大男生 183/85', gender: 'male', heightCm: 183, weightKg: 85, age: 27 },
];

export function BodyMetricsEditor({
  profile,
  onChange,
  compact = false,
}: {
  profile: UserBodyProfile;
  onChange: (patch: Partial<UserBodyProfile>, hint?: string) => void;
  compact?: boolean;
}): JSX.Element {
  return (
    <div className="space-y-3">
      {/* 性别双态弹簧切换 */}
      <div className="relative grid grid-cols-2 rounded-2xl bg-[#E8EEF5] p-1">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1 left-1 top-1 w-[calc(50%-4px)] rounded-xl bg-aero-cta shadow-soft"
          style={{
            transform: `translate3d(${profile.gender === 'female' ? '100%' : '0%'}, 0, 0)`,
            transition: 'transform 300ms cubic-bezier(0.34, 1.38, 0.64, 1)',
          }}
        />
        {(
          [
            { k: 'male' as const, label: '男性（BMR +5）' },
            { k: 'female' as const, label: '女性（BMR -161）' },
          ]
        ).map((g) => (
          <button
            key={g.k}
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onChange({ gender: g.k }, `已切换为${g.k === 'male' ? '男性' : '女性'}代谢模型`);
            }}
            className={`relative z-10 rounded-xl py-2 text-[12.5px] font-semibold transition-colors ${
              profile.gender === g.k ? 'text-[#0A1B2E]' : 'text-ink-500'
            }`}
          >
            {g.label}
          </button>
        ))}
      </div>

      {/* 常见体型 1 秒快选 */}
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
        {BODY_PRESETS.map((p) => {
          const matched =
            profile.gender === p.gender &&
            profile.heightCm === p.heightCm &&
            profile.weightKg === p.weightKg;
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                triggerHaptic('medium');
                onChange(
                  { gender: p.gender, heightCm: p.heightCm, weightKg: p.weightKg, age: p.age },
                  `已套用 ${p.label}，全部家常食谱已重算`,
                );
              }}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 ${
                matched
                  ? 'border-mint-bright/60 bg-mint/[.14] text-mint'
                  : 'border-slate-900/[.07] bg-white text-ink-600 hover:border-azure/35'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {/* 身高 / 体重 / 年龄：自由键入 + 加减按钮 + 滑动条三合一 */}
      <div className="space-y-2">
        <MetricRow
          label="身高"
          unit="cm"
          ariaName="身高"
          value={profile.heightCm}
          min={135}
          max={220}
          onChange={(heightCm) => onChange({ heightCm })}
        />
        <MetricRow
          label="体重"
          unit="kg"
          ariaName="体重"
          value={profile.weightKg}
          min={35}
          max={160}
          onChange={(weightKg) => onChange({ weightKg })}
        />
        <MetricRow
          label="年龄"
          unit="岁"
          ariaName="年龄"
          value={profile.age}
          min={14}
          max={80}
          onChange={(age) => onChange({ age })}
        />
      </div>

      {/* 活动量选择 */}
      {compact && (
        <div className="grid grid-cols-4 gap-1.5">
          {ACTIVITY_OPTIONS.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onChange({ activity: a.id }, `已切换活动量：${a.label}`);
              }}
              className={`rounded-xl py-2 text-[11px] font-semibold transition active:scale-95 ${
                profile.activity === a.id
                  ? 'bg-deep text-[#5CF2C4] shadow-soft'
                  : 'bg-paper-soft text-ink-500 hover:bg-[#E4ECF5]'
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
