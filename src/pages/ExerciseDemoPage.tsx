/**
 * ExerciseDemoPage —— 动作演示与要领预览页（/exercise/:exerciseId）。
 *
 * 交互闭环：动作库选动作 → 进入本页观看零卡顿 3D 解剖演示动画 + 动作要点 → 点击底部「去训练」直达 /training/:exerciseId。
 *
 * 零卡顿策略：
 * - 优先播放硬件解码超轻 H.264 静音循环 MP4（<video autoplay loop muted playsInline>）；
 * - 若 MP4 尚未放入但存在 3D 起始/顶峰关键帧，自动降级为纯 GPU 合成 opacity 往返关键帧演示；
 * - 零 WebGL 上下文，绝不与紧接着打开的训练页 MediaPipe 争抢显存。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Pause,
  Play,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { ExerciseAnatomicalIllustration } from '../components/ExerciseAnatomicalIllustration';
import { Layout } from '../components/Layout';
import { getExercise } from '../exercises';
import {
  getEquipmentLabel,
  getExerciseMedia,
  resolveEquipmentKey,
} from '../utils/exerciseMedia';

type InfoTab = 'steps' | 'tips' | 'camera';

const CAMERA_ANGLE_LABELS: Record<string, string> = {
  front: '正面拍摄',
  'side-45': '侧 45° 拍摄（推荐）',
  'side-left': '正侧面拍摄',
  'side-45-back': '后侧 45° 拍摄',
  overhead: '斜上方拍摄',
};

export function ExerciseDemoPage(): JSX.Element {
  const { exerciseId } = useParams<{ exerciseId: string }>();
  const navigate = useNavigate();

  const exercise = useMemo(
    () => (exerciseId ? getExercise(exerciseId) : null),
    [exerciseId],
  );
  const media = exercise ? getExerciseMedia(exercise.id) : null;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [playbackRate, setPlaybackRate] = useState<0.75 | 1>(1);
  const [keyframePhase, setKeyframePhase] = useState<'start' | 'peak'>('start');
  const [activeTab, setActiveTab] = useState<InfoTab>('steps');

  // 切换动作时重置播放状态
  useEffect(() => {
    setVideoFailed(false);
    setIsPlaying(true);
    setPlaybackRate(1);
    setKeyframePhase('start');
    setActiveTab('steps');
  }, [exerciseId]);

  const useVideo = Boolean(media?.demoVideo && !videoFailed);
  const useKeyframeLoop = Boolean(!useVideo && media?.startFrame && media?.peakFrame);

  // 关键帧演示模式：仅切换 CSS opacity，纯 GPU 合成层零卡顿
  useEffect(() => {
    if (!useKeyframeLoop || !isPlaying) {
      return;
    }
    const intervalMs = playbackRate === 0.75 ? 1900 : 1400;
    const timer = window.setInterval(() => {
      setKeyframePhase((prev) => (prev === 'start' ? 'peak' : 'start'));
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [useKeyframeLoop, isPlaying, playbackRate]);

  // 同步视频倍速
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, useVideo]);

  const togglePlay = (): void => {
    if (useVideo && videoRef.current) {
      if (videoRef.current.paused) {
        void videoRef.current.play();
        setIsPlaying(true);
      } else {
        videoRef.current.pause();
        setIsPlaying(false);
      }
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  if (!exercise) {
    return (
      <Layout>
        <div className="mx-auto max-w-[520px] py-20 text-center">
          <p className="text-[15px] font-medium text-ink-800">没有找到这个动作</p>
          <button
            type="button"
            onClick={() => navigate('/exercises')}
            className="mt-5 rounded-full bg-deep px-6 py-2.5 text-[13px] font-medium text-white"
          >
            返回动作库
          </button>
        </div>
      </Layout>
    );
  }

  const eqLabel = getEquipmentLabel(resolveEquipmentKey(exercise));
  const muscles = exercise.guidance?.muscles ?? exercise.description;
  const steps = exercise.guidance?.steps ?? [];
  const keyPoints = exercise.guidance?.keyPoints ?? exercise.tips;
  const mistakes = exercise.guidance?.mistakes ?? [];
  const primaryCamera = exercise.camera?.primary
    ? CAMERA_ANGLE_LABELS[exercise.camera.primary] ?? exercise.camera.primary
    : '侧 45° / 正面清晰入镜';

  return (
    <Layout>
      <div className="mx-auto max-w-[760px] pb-24">
        {/* 顶栏返回 + 标题 */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate('/exercises')}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-[12.5px] font-medium text-ink-700 transition hover:border-ink-300 hover:text-ink-900"
          >
            <ArrowLeft size={15} strokeWidth={2.2} />
            返回动作库
          </button>

          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-[#EEF2FF] px-3 py-1 text-[11.5px] font-medium text-[#1D3E8F]">
              {eqLabel}
            </span>
            {media?.has3DDemo && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF2EC] px-2.5 py-1 text-[11px] font-semibold text-[#E05224]">
                <Activity size={11} />
                3D 解剖演示
              </span>
            )}
          </div>
        </div>

        {/* 动作名称与发力肌群 */}
        <div className="mt-4">
          <h1 className="text-[24px] font-semibold tracking-tight text-ink-900 sm:text-[30px]">
            {exercise.name}
          </h1>
          <p className="mt-1 text-[13px] text-ink-500">
            目标肌群：<span className="font-medium text-[#D94F21]">{muscles}</span>
          </p>
        </div>

        {/* 3D 演示舞台（纯白底、硬件解码零卡顿） */}
        <div className="relative mt-4 overflow-hidden rounded-[22px] bg-white shadow-[0_8px_30px_-14px_rgba(15,23,42,.15)] ring-1 ring-black/[.06]">
          <div className="relative mx-auto flex aspect-[4/4.3] max-h-[400px] w-full items-center justify-center bg-white p-3">
            {useVideo && media?.demoVideo ? (
              <video
                ref={videoRef}
                src={media.demoVideo}
                poster={media.startFrame}
                autoPlay
                loop
                muted
                playsInline
                preload="metadata"
                onError={() => setVideoFailed(true)}
                className="h-full w-full object-contain"
              />
            ) : useKeyframeLoop && media?.startFrame && media?.peakFrame ? (
              <div className="relative h-full w-full">
                <img
                  src={media.startFrame}
                  alt={`${exercise.name} 起始姿势`}
                  className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-500 ${
                    keyframePhase === 'start' ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                <img
                  src={media.peakFrame}
                  alt={`${exercise.name} 顶峰发力姿势`}
                  className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-500 ${
                    keyframePhase === 'peak' ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                {/* 起始 / 顶峰 阶段指示胶囊 */}
                <div className="absolute left-3 top-3 flex items-center gap-1 rounded-full bg-black/[.05] p-1 backdrop-blur-sm">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setKeyframePhase('start');
                    }}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                      keyframePhase === 'start'
                        ? 'bg-white text-ink-900 shadow-sm'
                        : 'text-ink-500'
                    }`}
                  >
                    起始位
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setKeyframePhase('peak');
                    }}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                      keyframePhase === 'peak'
                        ? 'bg-[#F06535] text-white shadow-sm'
                        : 'text-ink-500'
                    }`}
                  >
                    顶峰收缩
                  </button>
                </div>
              </div>
            ) : (
              <ExerciseAnatomicalIllustration exercise={exercise} className="h-full w-full p-4" />
            )}

            {/* 播放/暂停 & 慢放控制条（有视频或 3D 关键帧时展示） */}
            {(useVideo || useKeyframeLoop) && (
              <div className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full bg-[#111827]/80 px-2.5 py-1.5 text-white backdrop-blur-md">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? '暂停演示' : '继续演示'}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 transition hover:bg-white/25"
                >
                  {isPlaying ? <Pause size={12} /> : <Play size={12} className="translate-x-[0.5px]" />}
                </button>
                <button
                  type="button"
                  onClick={() => setPlaybackRate((r) => (r === 1 ? 0.75 : 1))}
                  className="rounded-full px-2 py-0.5 text-[11px] font-medium text-white/90 transition hover:bg-white/15"
                >
                  {playbackRate === 1 ? '1.0x' : '0.75x 慢放'}
                </button>
              </div>
            )}
          </div>

          {/* 演示说明底条 */}
          <div className="flex items-center justify-between border-t border-black/[.05] bg-[#FAFBFD] px-4 py-2.5 text-[12px] text-ink-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#F06535]" />
              橙红区域为主要发力肌群
            </span>
            <span>{useVideo ? '3D 循环演示 · 硬件加速' : '清晰解剖姿势示意'}</span>
          </div>
        </div>

        {/* 动作讲解标签页 */}
        <div className="mt-5 rounded-[20px] bg-white p-4 shadow-[0_2px_12px_-6px_rgba(15,23,42,.1)] ring-1 ring-black/[.05] sm:p-5">
          <div className="flex items-center gap-2 border-b border-line pb-3" role="tablist">
            {(
              [
                { key: 'steps', label: '动作步骤' },
                { key: 'tips', label: '要点与防错' },
                { key: 'camera', label: '拍摄机位' },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.key)}
                  className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition ${
                    active
                      ? 'bg-deep text-white'
                      : 'bg-[#F4F5F8] text-ink-600 hover:text-ink-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {activeTab === 'steps' && (
            <div className="mt-4 space-y-3">
              {steps.length > 0 ? (
                steps.map((step, idx) => (
                  <div key={step.title} className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EEF2FF] text-[11px] font-semibold text-[#1D3E8F]">
                      {idx + 1}
                    </span>
                    <div className="text-[13px] leading-[1.7] text-ink-600">
                      <span className="mr-1.5 font-semibold text-ink-900">{step.title}：</span>
                      {step.detail}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-[13px] leading-[1.7] text-ink-500">
                  {exercise.tips.join('；')}
                </p>
              )}
            </div>
          )}

          {activeTab === 'tips' && (
            <div className="mt-4 space-y-4">
              {keyPoints.length > 0 && (
                <div>
                  <p className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-800">
                    <CheckCircle2 size={14} className="text-emerald-600" />
                    动作要点
                  </p>
                  <ul className="space-y-1.5 pl-1 text-[13px] leading-[1.65] text-ink-600">
                    {keyPoints.map((kp) => (
                      <li key={kp}>• {kp}</li>
                    ))}
                  </ul>
                </div>
              )}

              {mistakes.length > 0 && (
                <div className="rounded-xl bg-[#FFF6F3] p-3.5 ring-1 ring-[#F06535]/15">
                  <p className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-[#C2410C]">
                    <AlertTriangle size={14} />
                    AI 实时重点纠错项
                  </p>
                  <ul className="space-y-1.5 text-[12.5px] leading-[1.65] text-[#9A3412]">
                    {mistakes.map((m) => (
                      <li key={m}>• {m}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeTab === 'camera' && (
            <div className="mt-4 space-y-3 text-[13px] leading-[1.7] text-ink-600">
              <div className="flex items-center gap-2 rounded-xl bg-[#F4F6FB] px-3.5 py-2.5 text-ink-800">
                <Camera size={16} className="shrink-0 text-[#1D3E8F]" />
                <span>
                  推荐机位：<strong className="font-semibold">{primaryCamera}</strong>
                </span>
              </div>
              {exercise.camera?.primarySees && exercise.camera.primarySees.length > 0 && (
                <p>
                  该机位可清晰识别：{exercise.camera.primarySees.join('、')}。
                </p>
              )}
              <p className="text-[12.5px] text-ink-400">
                手机与胸口大致齐平、距离 2–3 米，保持身体关键关节完整入镜，姿态识别全程在本机完成，不上传视频。
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 底部固定「去训练」主按钮 */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-black/[.06] bg-white/95 px-4 pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-lg">
        <div className="mx-auto flex max-w-[760px] items-center gap-3">
          <button
            type="button"
            onClick={() => navigate(`/training/${exercise.id}`)}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-deep text-[15px] font-semibold text-white shadow-[0_8px_20px_-6px_rgba(14,26,27,.45)] transition hover:bg-deep/90 active:scale-[0.99]"
          >
            <Camera size={18} strokeWidth={2.2} />
            去训练 · 开启 AI 实时监测
          </button>
        </div>
      </div>
    </Layout>
  );
}

export default ExerciseDemoPage;
