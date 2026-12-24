/**
 * SafetyCheckModal —— 练前 60 秒生物力学安全自检清单（源自教学手册附录）。
 *
 * 借鉴顶级运动科学 App 仪式感，5 条硬核底线一键勾查，保护肩/腰/膝零受伤开练。
 */

import { useState } from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import { wellnessStore } from '../store/wellnessStore';
import { useBackClose } from '../utils/backStack';

const CHECKLIST = [
  {
    id: 'shoulder',
    title: '沉肩远离耳朵，肩胛先稳再动',
    desc: '推胸、拉背、侧平举全程沉肩，酸痛应在目标肌群而非斜方肌脖子。',
  },
  {
    id: 'core',
    title: '大重量前吸气撑腹建立腹内压',
    desc: '深蹲、划船、推肩核心先绷硬，腰椎绝不反弓或圆背塌腰。',
  },
  {
    id: 'knee',
    title: '所有下肢动作膝盖严格沿脚尖方向',
    desc: '深蹲、蹬腿、保加利亚蹲主动外展推膝，杜绝膝内扣剪切力。',
  },
  {
    id: 'setup',
    title: '先调器械座椅与转轴，再加配重',
    desc: '腿屈伸转轴对准膝关节，推胸握把对准胸线，牧师凳腋窝压实。',
  },
  {
    id: 'eccentric',
    title: '全幅度动作 + 离心慢放 2–3 秒',
    desc: '配重不砸底、关节不锁死；最后 2 次动作变形立刻减重。',
  },
];

interface Props {
  open: boolean;
  onClose: () => void;
}

export function SafetyCheckModal({ open, onClose }: Props): JSX.Element | null {
  const [checked, setChecked] = useState<string[]>([]);
  useBackClose(open, onClose);

  if (!open) return null;

  const toggle = (id: string) => {
    setChecked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const allDone = checked.length === CHECKLIST.length;

  const handleConfirm = () => {
    wellnessStore.markSafetyCheckedToday();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/35 p-3 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="练前 60 秒安全自检"
    >
      <div className="animate-slide-up w-full max-w-md rounded-block border border-slate-900/[.07] bg-white p-5 shadow-block">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-mint/[.12] text-mint">
              <ShieldCheck size={20} />
            </span>
            <div>
              <h2 className="text-[16px] font-bold text-ink-900">练前 60 秒安全自检</h2>
              <p className="text-[12px] text-ink-500">源自 33 动作教学手册 · 5 条防伤底线</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="icon-btn" aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 space-y-2">
          {CHECKLIST.map((item) => {
            const on = checked.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggle(item.id)}
                className={`flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition ${
                  on
                    ? 'border-mint-bright/60 bg-mint/[.08]'
                    : 'border-slate-900/[.06] bg-paper-soft hover:border-azure/30'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                    on
                      ? 'border-mint bg-mint text-white'
                      : 'border-slate-300 bg-white text-transparent'
                  }`}
                >
                  <Check size={13} strokeWidth={3} />
                </span>
                <div className="min-w-0">
                  <div className={`text-[13.5px] font-semibold ${on ? 'text-mint' : 'text-ink-900'}`}>
                    {item.title}
                  </div>
                  <div className="mt-0.5 text-[11.5px] leading-relaxed text-ink-500">
                    {item.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex items-center gap-2.5">
          {!allDone && (
            <button
              type="button"
              onClick={() => setChecked(CHECKLIST.map((x) => x.id))}
              className="btn-ghost flex-1 text-[13px]"
            >
              全部确认
            </button>
          )}
          <button
            type="button"
            onClick={handleConfirm}
            className="btn-aero flex-1 text-[13.5px]"
          >
            {allDone ? '状态就绪 · 开始训练' : `已自检 ${checked.length}/5 · 继续`}
          </button>
        </div>
      </div>
    </div>
  );
}
