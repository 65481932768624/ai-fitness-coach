/**
 * ExerciseDemoPage —— 《态界 · FormEdge》v2.1 冰晶瓷白 3D 动作演示与开练准备页。
 *
 * 3D 解剖视频与首尾帧无缝融于纯白冰晶舞台，底部配参考图同款「天青薄荷液态渐变」开始训练主按钮，
 * 并集成组间休息倒计时与 1RM 负重速记抽屉。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Pause,
  Play,
  ScanLine,
  Timer,
  XCircle,
  Zap,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { ExerciseAnatomicalIllustration } from '../components/ExerciseAnatomicalIllustration';
import { Layout } from '../components/Layout';
import { RestTimerDrawer } from '../components/RestTimerDrawer';
import { SlidingTabs } from '../components/SlidingTabs';
import { getExercise, isExerciseId } from '../exercises';
import { getExerciseMedia } from '../utils/exerciseMedia';
import { getCameraGuideMeta } from '../utils/cameraGuide';
import { spawnTapRipple, triggerHaptic } from '../utils/haptics';

export function ExerciseDemoPage(): JSX.Element {
  const { exerciseId = '' } = useParams<{ exerciseId: string }>();
  const navigate = useNavigate();

  const exercise = useMemo(
    () => (isExerciseId(exerciseId) ? getExercise(exerciseId) : null),
    [exerciseId],
  );
  const media = exercise ? getExerciseMedia(exercise.id) : null;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [playbackRate, setPlaybackRate] = useState<0.75 | 1>(1);
  const [videoFailed, setVideoFailed] = useState(false);
  const [framePhase, setFramePhase] = useState<'start' | 'peak'>('start');
  const [infoTab, setInfoTab] = useState<'steps' | 'mistakes' | 'camera'>('steps');
  const [timerOpen, setTimerOpen] = useState(false);

  const hasVideo = Boolean(media?.demoVideo) && !videoFailed;
  const hasStartPeak = Boolean(media?.startFrame && media?.peakFrame);

  useEffect(() => {
    setVideoFailed(false);
    setIsPlaying(true);
    setFramePhase('start');
  }, [exerciseId]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !hasVideo) return;
    v.playbackRate = playbackRate;
    if (isPlaying) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [hasVideo, isPlaying, playbackRate]);

  useEffect(() => {
    if (hasVideo || !hasStartPeak || !isPlaying) return;
    const ms = playbackRate === 0.75 ? 1600 : 1150;
    const id = window.setInterval(() => {
      setFramePhase((prev) => (prev === 'start' ? 'peak' : 'start'));
    }, ms);
    return () => window.clearInterval(id);
  }, [hasVideo, hasStartPeak, isPlaying, playbackRate]);

  if (!exercise) {
    return (
      <Layout>
        <div className="card-paper mx-auto mt-16 max-w-md p-8 text-center">
          <AlertTriangle className="mx-auto text-warn" size={28} />
          <h1 className="mt-4 text-[18px] font-bold text-ink-900">未找到该动作</h1>
          <button
            type="button"
            onClick={() => navigate('/exercises')}
            className="btn-aero mt-6 px-6"
          >
            返回动作库
          </button>
        </div>
      </Layout>
    );
  }

  const togglePlay = () => {
    const v = videoRef.current;
    if (hasVideo && v) {
      if (v.paused) {
        v.play().catch(() => {});
        setIsPlaying(true);
      } else {
        v.pause();
        setIsPlaying(false);
      }
      return;
    }
    setIsPlaying((p) => !p);
  };

  return (
    <Layout hideBottomNav>
      <div className="mx-auto max-w-[780px] pb-[92px]">
        {/* 顶部返回与标题 */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigate('/exercises')}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-900/[.07] bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-ink-700 shadow-soft transition active:scale-95"
          >
            <ArrowLeft size={14} />
            动作库
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTimerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-azure/25 bg-azure/[.08] px-3 py-1.5 text-[12px] font-semibold text-azure transition active:scale-95"
            >
              <Timer size={13} />
              计时 / 记重
            </button>
            <span className="inline-flex items-center gap-1 rounded-full bg-deep px-3 py-1.5 text-[11px] font-bold text-[#5CF2C4]">
              <Zap size={11} />
              {hasVideo ? '3D 演示' : hasStartPeak ? '首尾帧演示' : '解剖演示'}
            </span>
          </div>
        </div>

        <div className="mt-3.5">
          <h1 className="text-[23px] font-bold tracking-tight text-ink-900 sm:text-[28px]">
            {exercise.name}
          </h1>
          <p className="mt-1 text-[12.5px] text-ink-500">
            目标肌群：<span className="font-semibold text-mint">{exercise.guidance?.muscles ?? '核心目标肌群'}</span>
            {exercise.guidance?.equipment ? ` · 器材：${exercise.guidance.equipment}` : ''}
          </p>
        </div>

        {/* 3D 动画演示主舞台（纯白冰晶发光卡，与白色 3D 视频零边界无缝融合！） */}
        <div className="card-aero-glow mt-4 overflow-hidden p-2">
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[20px] bg-white">
            {hasVideo && media?.demoVideo ? (
              <video
                ref={videoRef}
                src={media.demoVideo}
                poster={media.cardImage}
                autoPlay
                loop
                muted
                playsInline
                preload="auto"
                onError={() => setVideoFailed(true)}
                className="h-full w-full object-contain"
              />
            ) : hasStartPeak && media?.startFrame && media?.peakFrame ? (
              <div className="relative h-full w-full">
                <img
                  src={media.startFrame}
                  alt={`${exercise.name} 起始位`}
                  className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-500 ${
                    framePhase === 'start' ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                <img
                  src={media.peakFrame}
                  alt={`${exercise.name} 顶峰位`}
                  className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-500 ${
                    framePhase === 'peak' ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                <span className="absolute left-3 top-3 rounded-full bg-deep px-2.5 py-1 text-[10.5px] font-semibold text-[#5CF2C4]">
                  {framePhase === 'start' ? '起始位' : '顶峰收缩位'}
                </span>
              </div>
            ) : (
              <ExerciseAnatomicalIllustration exercise={exercise} className="p-4" />
            )}

            {(hasVideo || hasStartPeak) && (
              <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPlaybackRate((r) => (r === 1 ? 0.75 : 1))}
                  className="num rounded-full bg-deep/90 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-soft"
                >
                  {playbackRate}x
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? '暂停' : '播放'}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-deep/90 text-[#5CF2C4] shadow-soft"
                >
                  {isPlaying ? <Pause size={14} /> : <Play size={14} />}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 本动作 AI 实时监测维度徽章 */}
        <section className="mt-4 rounded-2xl border border-mint/25 bg-mint/[.06] p-3.5">
          <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-ink-900">
            <ScanLine size={15} className="text-mint" />
            AI 实时姿态纠错将同时监测 {exercise.rules.length + 3} 个维度
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {exercise.rules.map((r) => (
              <span
                key={r.id}
                className="rounded-xl border border-slate-900/[.07] bg-white px-2.5 py-1 text-[11.5px] font-medium text-ink-800 shadow-[0_2px_6px_-2px_rgba(15,35,65,0.06)]"
              >
                {r.label}
              </span>
            ))}
            <span className="rounded-xl border border-azure/25 bg-azure/10 px-2.5 py-1 text-[11.5px] font-semibold text-azure">
              双侧耸肩监测
            </span>
            <span className="rounded-xl border border-azure/25 bg-azure/10 px-2.5 py-1 text-[11.5px] font-semibold text-azure">
              前后+左右晃动
            </span>
            <span className="rounded-xl border border-azure/25 bg-azure/10 px-2.5 py-1 text-[11.5px] font-semibold text-azure">
              离心节奏控制
            </span>
          </div>
        </section>

        {/* Apple 风格物理弹簧滑动分段信息卡 */}
        <SlidingTabs
          className="mt-4"
          value={infoTab}
          onChange={setInfoTab}
          options={[
            { key: 'steps', label: '标准步骤' },
            { key: 'mistakes', label: `常见错误 (${exercise.guidance?.mistakes.length ?? 0})` },
            { key: 'camera', label: '最佳机位' },
          ]}
        />

        <section key={infoTab} className="animate-card-in card-paper mt-3 p-4 sm:p-5">
          {infoTab === 'steps' && (
            <div className="space-y-3">
              {(exercise.guidance?.steps ?? []).map((step, i) => (
                <div key={step.title} className="flex items-start gap-3">
                  <span className="num flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-mint/15 text-[11.5px] font-bold text-mint">
                    {i + 1}
                  </span>
                  <div>
                    <div className="text-[13.5px] font-bold text-ink-900">{step.title}</div>
                    <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-600">{step.detail}</p>
                  </div>
                </div>
              ))}
              {exercise.guidance?.keyPoints && exercise.guidance.keyPoints.length > 0 && (
                <div className="mt-3 border-t border-slate-900/[.06] pt-3">
                  <div className="text-[12px] font-bold text-mint">核心要领</div>
                  <ul className="mt-2 space-y-1.5">
                    {exercise.guidance.keyPoints.map((kp) => (
                      <li key={kp} className="flex items-start gap-2 text-[12.5px] text-ink-700">
                        <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-mint" />
                        <span>{kp}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {infoTab === 'mistakes' && (
            <ul className="space-y-2.5">
              {(exercise.guidance?.mistakes ?? []).map((m) => (
                <li
                  key={m}
                  className="flex items-start gap-2.5 rounded-xl border border-coral/20 bg-coral/[.06] p-3 text-[12.5px] text-ink-800"
                >
                  <XCircle size={15} className="mt-0.5 shrink-0 text-coral" />
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          )}

          {infoTab === 'camera' && (() => {
            const camMeta = getCameraGuideMeta(exercise.camera?.primary);
            return (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-[13.5px] font-bold text-ink-900">
                  <Camera size={16} className="text-azure" />
                  推荐机位：{camMeta.displayLabel}
                </div>
                <p className="rounded-xl border border-azure/20 bg-azure/[.06] px-3 py-2 text-[12px] leading-relaxed text-ink-700">
                  摆放指引：{camMeta.placement}
                </p>
                {exercise.camera?.primarySees && (
                  <div>
                    <div className="text-[12px] font-bold text-mint">该机位可精准检测：</div>
                    <ul className="mt-1.5 space-y-1 text-[12.5px] text-ink-700">
                      {exercise.camera.primarySees.map((x) => (
                        <li key={x}>• {x}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {exercise.camera?.blindSpots && exercise.camera.blindSpots.length > 0 && (
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/[.08] p-3 text-[12px] text-amber-800">
                    盲区提示：{exercise.camera.blindSpots.join('；')}
                  </div>
                )}
              </div>
            );
          })()}
        </section>

        {/* 底部纯白冰晶悬浮操作栏（参考图同款液态天青薄荷 Start Workout 按钮！） */}
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-slate-900/[.07] bg-white/95 px-4 py-3 shadow-[0_-10px_28px_-14px_rgba(15,35,65,0.12)] backdrop-blur-xl">
          <div className="mx-auto flex max-w-[780px] items-center gap-2.5">
            <button
              type="button"
              onClick={(e) => {
                spawnTapRipple(e, 'aqua');
                triggerHaptic('light');
                setTimerOpen(true);
              }}
              className="btn-glass relative shrink-0 overflow-hidden whitespace-nowrap px-4 py-3 text-[13px]"
            >
              <Timer size={16} className="text-azure" />
              记重/计时
            </button>
            <button
              type="button"
              onClick={(e) => {
                spawnTapRipple(e, 'light');
                triggerHaptic('medium');
                navigate(`/training/${exercise.id}`);
              }}
              className="btn-aero flex-1 whitespace-nowrap py-3 text-[14.5px]"
            >
              <Play size={16} className="fill-[#0B1B2E]" />
              开始 AI 实时纠错
            </button>
          </div>
        </div>
      </div>

      <RestTimerDrawer exercise={exercise} open={timerOpen} onClose={() => setTimerOpen(false)} />
    </Layout>
  );
}

export default ExerciseDemoPage;
