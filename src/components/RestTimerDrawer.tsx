/**
 * RestTimerDrawer —— 借鉴 Hevy / Strong 的悬浮组间休息计时 + 负重与 1RM 速记抽屉。
 *
 * 特点：
 * - 45s / 60s / 90s / 120s 一键开启组间倒计时，到点自动 Web Audio 轻柔蜂鸣+震动提醒；
 * - 实时记录当前动作的 负重(kg) × 次数，秒算预估 1RM 并高亮突破 PR！
 */

import { useEffect, useRef, useState } from 'react';
import { Award, Play, Plus, RotateCcw, Timer, X, Zap } from 'lucide-react';
import type { ExerciseConfig } from '../types/exercise';
import { AudioCuePlayer, unlockGlobalAudio } from '../engine/audioCuePlayer';
import { calcEpley1RM, wellnessStore, type WeightSetLog } from '../store/wellnessStore';
import { triggerHaptic } from '../utils/mobileFeedback';
import { useBackClose } from '../utils/backStack';

const PRESETS = [45, 60, 90, 120];
const sharedCuePlayer = new AudioCuePlayer();

function playDoneChime(): void {
  try {
    // 复用全局单例 Web Audio 上下文，彻底杜绝每次计时结束 new AudioContext 造成资源上限泄漏
    sharedCuePlayer.playTone('ready', 0.85);
  } catch {
    // 忽略音频限制
  }
}

interface Props {
  exercise: ExerciseConfig;
  open: boolean;
  onClose: () => void;
  defaultReps?: number;
}

export function RestTimerDrawer({ exercise, open, onClose, defaultReps = 10 }: Props): JSX.Element | null {
  const [totalSec, setTotalSec] = useState(90);
  const [remainSec, setRemainSec] = useState(0);
  const [running, setRunning] = useState(false);

  const [weight, setWeight] = useState('20');
  const [reps, setReps] = useState(String(defaultReps));
  const [logs, setLogs] = useState<WeightSetLog[]>(() => wellnessStore.getWeightLogs(exercise.id).slice(0, 5));
  const [justPR, setJustPR] = useState(false);
  const wasOpenRef = useRef(false);
  const deadlineMsRef = useRef<number | null>(null);
  const completedRef = useRef(false);

  useEffect(() => {
    setLogs(wellnessStore.getWeightLogs(exercise.id).slice(0, 5));
    if (open && !wasOpenRef.current) {
      setReps(String(defaultReps));
    }
    wasOpenRef.current = open;
  }, [exercise.id, open, defaultReps]);

  useEffect(() => {
    if (!running) {
      deadlineMsRef.current = null;
      return;
    }
    if (deadlineMsRef.current === null) {
      deadlineMsRef.current = Date.now() + remainSec * 1000;
    }
    completedRef.current = false;

    const tick = () => {
      const deadline = deadlineMsRef.current;
      if (deadline === null) return;
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemainSec(left);
      if (left <= 0 && !completedRef.current) {
        completedRef.current = true;
        deadlineMsRef.current = null;
        setRunning(false);
        playDoneChime();
        triggerHaptic('rep');
      }
    };

    const id = window.setInterval(tick, 250);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  useBackClose(open, onClose);

  if (!open) return null;

  const startTimer = (sec: number) => {
    unlockGlobalAudio();
    deadlineMsRef.current = Date.now() + sec * 1000;
    completedRef.current = false;
    setTotalSec(sec);
    setRemainSec(sec);
    setRunning(true);
  };

  const wNum = parseFloat(weight) || 0;
  const rNum = parseInt(reps, 10) || 0;
  const preview1RM = calcEpley1RM(wNum, rNum);
  const prevBest = wellnessStore.getBest1RM(exercise.id);

  const handleLogSet = () => {
    if (wNum <= 0 || rNum <= 0) return;
    const isPR = preview1RM > prevBest && prevBest > 0;
    wellnessStore.addWeightLog({
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      bodyPart: exercise.bodyPart,
      weightKg: wNum,
      reps: rNum,
    });
    setLogs(wellnessStore.getWeightLogs(exercise.id).slice(0, 5));
    setJustPR(isPR);
    triggerHaptic('rep');
    // 记录完一组自动开启组间休息计时（Hevy 标志性零摩擦体验）
    startTimer(totalSec);
  };

  const pct = totalSec > 0 ? (remainSec / totalSec) * 100 : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/35 p-3 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="组间计时与负重记录"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-slide-up w-full max-w-md rounded-block border border-slate-900/[.07] bg-white p-5 shadow-block">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Timer size={18} className="text-mint" />
            <h3 className="text-[15.5px] font-bold text-ink-900">组间计时 · 负重速记</h3>
          </div>
          <button type="button" onClick={onClose} className="icon-btn" aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        {/* 组间倒计时面板 */}
        <div className="mt-4 rounded-2xl bg-paper-soft p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11.5px] text-ink-500">组间休息倒计时</div>
              <div className="num mt-1 text-[34px] font-bold leading-none text-ink-900">
                {String(Math.floor(remainSec / 60)).padStart(2, '0')}:
                {String(remainSec % 60).padStart(2, '0')}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (running ? setRunning(false) : startTimer(remainSec || totalSec))}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-aero-cta text-[#0A1B2E] shadow-glow transition active:scale-95"
                aria-label={running ? '暂停计时' : '开始计时'}
              >
                <Play size={16} className={running ? 'opacity-60' : 'translate-x-0.5'} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setRunning(false);
                  setRemainSec(0);
                }}
                className="icon-btn"
                aria-label="重置"
              >
                <RotateCcw size={15} />
              </button>
            </div>
          </div>

          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#DCE6F2]">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${pct}%`,
                backgroundImage: 'linear-gradient(90deg, #4B8BF5 0%, #3EE8BC 100%)',
              }}
            />
          </div>

          <div className="mt-3 grid grid-cols-4 gap-2">
            {PRESETS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => startTimer(s)}
                className={`num rounded-xl py-1.5 text-[12.5px] font-semibold transition ${
                  totalSec === s && running
                    ? 'bg-aero-cta text-[#0A1B2E] shadow-soft'
                    : 'bg-white text-ink-700 shadow-[0_1px_4px_rgba(15,35,65,0.06)] hover:text-ink-900'
                }`}
              >
                {s}s
              </button>
            ))}
          </div>
        </div>

        {/* 负重与预估 1RM 速记 */}
        <div className="mt-3.5 rounded-2xl bg-paper-soft p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-ink-900">
              <Zap size={14} className="text-azure" />
              {exercise.name} · 记一组
            </span>
            {preview1RM > 0 && (
              <span className="num rounded-full bg-azure/[.12] px-2.5 py-0.5 text-[11px] font-semibold text-azure">
                预估 1RM {preview1RM} kg
              </span>
            )}
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <label className="block">
              <span className="text-[11px] text-ink-500">负重 (kg)</span>
              <input
                type="number"
                inputMode="decimal"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                className="num mt-1 w-full rounded-xl border border-slate-900/[.08] bg-white px-3 py-2 text-[15px] font-bold text-ink-900 outline-none focus:border-azure"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-ink-500">完成次数 (次)</span>
              <input
                type="number"
                inputMode="numeric"
                value={reps}
                onChange={(e) => setReps(e.target.value)}
                className="num mt-1 w-full rounded-xl border border-slate-900/[.08] bg-white px-3 py-2 text-[15px] font-bold text-ink-900 outline-none focus:border-azure"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={handleLogSet}
            className="btn-aero mt-3 w-full py-2.5 text-[13.5px]"
          >
            <Plus size={15} />
            记录本组并自动开始休息计时
          </button>

          {justPR && (
            <div className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-mint/[.12] px-3 py-2 text-[12px] font-semibold text-mint">
              <Award size={15} />
              恭喜刷新个人预估 1RM 纪录！
            </div>
          )}

          {logs.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-slate-900/[.06] pt-2.5">
              <div className="text-[11px] text-ink-500">最近记录</div>
              {logs.map((l) => (
                <div key={l.id} className="flex items-center justify-between text-[12px]">
                  <span className="num font-medium text-ink-700">
                    {l.weightKg} kg × {l.reps} 次
                  </span>
                  <span className="num font-semibold text-azure">1RM {l.estimated1RM} kg</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
