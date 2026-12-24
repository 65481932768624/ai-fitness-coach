/**
 * ToastProvider —— 灵感源自 GitHub 高赞开源组件 Sonner (emilkowalski/sonner)
 * 顶部居中悬浮冰晶磨砂轻量气泡，任何关键交互（改身高体重 / 喝水 / 打卡 / 切换方案）
 * 都有清脆利落的弹簧回弹确认感，零阻塞操作。
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Check, Droplets, Zap } from 'lucide-react';

export type ToastTone = 'mint' | 'azure' | 'dark';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  leaving?: boolean;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }): JSX.Element {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const timerRef = useRef<number | null>(null);
  const leaveRef = useRef<number | null>(null);
  const idRef = useRef(0);

  const showToast = useCallback((message: string, tone: ToastTone = 'mint') => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (leaveRef.current) window.clearTimeout(leaveRef.current);
    const id = ++idRef.current;
    setToast({ id, message, tone, leaving: false });

    timerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? { ...prev, leaving: true } : prev));
      leaveRef.current = window.setTimeout(() => {
        setToast((prev) => (prev && prev.id === id ? null : prev));
      }, 220);
    }, 1850);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-[62px] z-[90] flex justify-center px-4"
        >
          <div
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-[12.5px] font-semibold shadow-[0_14px_34px_-10px_rgba(12,30,54,0.28)] backdrop-blur-xl transition-all duration-200 ${
              toast.leaving
                ? '-translate-y-2 scale-95 opacity-0'
                : 'animate-toast-in translate-y-0 scale-100 opacity-100'
            } ${
              toast.tone === 'azure'
                ? 'border-azure/40 bg-[#0F223A]/95 text-white'
                : toast.tone === 'dark'
                  ? 'border-white/15 bg-[#0E1929]/95 text-white'
                  : 'border-mint/40 bg-white/95 text-ink-900'
            }`}
          >
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full ${
                toast.tone === 'azure'
                  ? 'bg-azure/25 text-[#7CC4FF]'
                  : toast.tone === 'dark'
                    ? 'bg-mint/25 text-[#5CF2C4]'
                    : 'bg-gradient-to-br from-[#56B8FF] to-[#3EE8BC] text-[#0A1B2E]'
              }`}
            >
              {toast.tone === 'azure' ? (
                <Droplets size={11} strokeWidth={2.6} />
              ) : toast.tone === 'dark' ? (
                <Zap size={11} strokeWidth={2.6} />
              ) : (
                <Check size={11} strokeWidth={3} />
              )}
            </span>
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
