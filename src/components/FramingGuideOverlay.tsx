/**
 * FramingGuideOverlay —— 开练前 3 秒智能机位与取景框校准遮罩。
 *
 * 手机竖屏 / 路演演示痛点：
 * - 离摄像头太近导致髋部出画 → 摇晃与耸肩基线失准；
 * - 机位偏斜导致侧平举/弯举角度偏差。
 *
 * 本组件基于实时 33 关键点输出三个即时绿/黄状态灯：
 * 1) 头部与双肩入画
 * 2) 髋部完整入画（防近景漂移）
 * 3) 推荐机位（正面 / 侧45°）
 * 连续达标 1.2 秒自动消失并播报「机位已就绪，开始训练」，也支持一键「直接开练」。
 */

import { CheckCircle2, Scan } from 'lucide-react';
import type { FramingStatus } from '../types/training';

interface FramingGuideOverlayProps {
  visible: boolean;
  framing?: FramingStatus;
  recommendedViewText: string;
  placementHint?: string;
  readyProgress: number;
  onSkip: () => void;
}

export function FramingGuideOverlay({
  visible,
  framing,
  recommendedViewText,
  placementHint,
  readyProgress,
  onSkip,
}: FramingGuideOverlayProps): JSX.Element | null {
  if (!visible) {
    return null;
  }

  const checks = [
    { label: '头肩入画', ok: Boolean(framing?.upperBodyOk) },
    { label: '髋部入画', ok: Boolean(framing?.hipsOk) },
    { label: '居中站稳', ok: Boolean(framing?.centeredOk) },
    { label: '朝向匹配', ok: Boolean(framing?.viewMatched) },
  ];

  const isReady = Boolean(framing?.ready);

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-between p-3 sm:p-4">
      {/* 取景框四角引导线 */}
      <div
        className={`pointer-events-none absolute inset-4 rounded-2xl border transition-colors duration-300 sm:inset-6 ${
          isReady ? 'border-[#9FE855]/85 shadow-[0_0_24px_rgba(159,232,85,0.28)]' : 'border-white/35'
        }`}
      >
        <span className="absolute -left-px -top-px h-5 w-5 rounded-tl-xl border-l-2 border-t-2 border-[#9FE855]" />
        <span className="absolute -right-px -top-px h-5 w-5 rounded-tr-xl border-r-2 border-t-2 border-[#9FE855]" />
        <span className="absolute -bottom-px -left-px h-5 w-5 rounded-bl-xl border-b-2 border-l-2 border-[#9FE855]" />
        <span className="absolute -bottom-px -right-px h-5 w-5 rounded-br-xl border-b-2 border-r-2 border-[#9FE855]" />
      </div>

      {/* 顶部推荐机位胶囊 */}
      <div className="relative z-10 mt-10 flex flex-wrap items-center justify-center gap-1.5 rounded-full bg-black/75 px-3.5 py-1.5 text-[11px] text-white backdrop-blur-md">
        <Scan size={13} className="text-[#9FE855]" />
        <span>推荐：{recommendedViewText}</span>
        {framing?.viewLabel ? (
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              framing.viewMatched
                ? 'bg-[#9FE855]/25 text-[#D7F5A6]'
                : 'bg-[#FFC94D]/25 text-[#FDE047]'
            }`}
          >
            当前：{framing.viewLabel}
            {typeof framing.yawDeg === 'number' ? ` (${framing.yawDeg}°)` : ''}
          </span>
        ) : null}
      </div>

      {/* 底部实时校准状态卡 */}
      <div className="pointer-events-auto relative z-10 mb-1 w-full max-w-[350px] rounded-2xl border border-white/15 bg-black/80 p-3.5 text-white backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[12px] font-medium">
            {isReady ? (
              <CheckCircle2 size={14} className="shrink-0 text-[#9FE855]" />
            ) : (
              <Scan size={14} className="shrink-0 text-[#FFC94D]" />
            )}
            <span>{framing?.hint ?? '请按推荐方向入画，露出头肩至髋部'}</span>
          </div>
          <button
            type="button"
            onClick={onSkip}
            className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[10.5px] font-medium text-white/90 transition hover:bg-white/25"
          >
            直接开练
          </button>
        </div>

        {placementHint ? (
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-white/65">{placementHint}</p>
        ) : null}

        <div className="mt-2.5 grid grid-cols-4 gap-1">
          {checks.map((c) => (
            <div
              key={c.label}
              className={`flex items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[10px] ${
                c.ok
                  ? 'bg-[#9FE855]/20 text-[#D7F5A6]'
                  : 'bg-white/10 text-white/65'
              }`}
            >
              <CheckCircle2
                size={10}
                className={c.ok ? 'shrink-0 text-[#9FE855]' : 'shrink-0 text-white/35'}
              />
              <span className="truncate">{c.label}</span>
            </div>
          ))}
        </div>

        {/* 就绪进度条 */}
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full rounded-full bg-[#9FE855] transition-all duration-150"
            style={{ width: `${Math.round(Math.min(1, Math.max(0, readyProgress)) * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}
