/**
 * LiveTrainingPage —— 实时训练页（核心）。
 *
 * 集成：useCamera（摄像头）+ usePoseEngine（引擎桥接）+ useSpeech（语音设置）。
 * v4：按参考稿的排法——标题只留动作名，视频框是页面的主角（青绿辉光的深色玻璃），
 * 下面紧跟三枚白色数据胶囊；右侧是两张白卡（动作要点 / 实时反馈）与一条深色控制条。
 * 深浅分工很清楚：画面与控件是深的，信息是白的。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Download, Gauge, Repeat, Volume2, Wrench, XCircle } from 'lucide-react';
import { CameraView } from '../components/CameraView';
import { ControlBar } from '../components/ControlBar';
import { FeedbackBar } from '../components/FeedbackBar';
import { FramingGuideOverlay } from '../components/FramingGuideOverlay';
import { Layout } from '../components/Layout';
import { StatusBanner, type StatusBannerKind } from '../components/StatusBanner';
import { TrainingHUD } from '../components/TrainingHUD';
import { getExercise, isExerciseId } from '../exercises';
import type { ExerciseConfig } from '../types/exercise';
import { useCamera } from '../hooks/useCamera';
import { loadModelTier, saveModelTier, usePoseEngine, type PoseModelTier } from '../hooks/usePoseEngine';
import { loadConfig as loadLlmConfig } from '../services/coachChat';
import { isVisionModelName, type JudgeResult } from '../engine/llmJudge';
import {
  isGlobalAudioUnlocked,
  onAudioUnlockChange,
  unlockGlobalAudio,
} from '../engine/audioCuePlayer';
import { getPoseLoadProgress, onPoseLoadProgress, type PoseLoadProgress } from '../engine/poseDetector';
import { startPoseWarmupNow } from '../utils/poseWarmup';
import { PRIORITY_FIVE_IDS } from '../engine/featureExtractor';
import { makeSessionId, storage } from '../services/storage';
import { useSpeech } from '../hooks/useSpeech';
import { formatDuration, formatPercent } from '../utils/format';
import { acquireScreenWakeLock } from '../utils/mobileFeedback';

/** 模式中文名 */
const MODE_TEXT: Record<ExerciseConfig['mode'], string> = {
  reps: '计次',
  hold: '静态保持',
  cardio: '计时',
};

export function LiveTrainingPage(): JSX.Element {
  const { exerciseId = '' } = useParams<{ exerciseId: string }>();
  const navigate = useNavigate();

  const config = useMemo(
    () => (isExerciseId(exerciseId) ? getExercise(exerciseId) : null),
    [exerciseId],
  );

  const camera = useCamera();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [engineStarting, setEngineStarting] = useState<boolean>(false);
  /** 动作要领播报间隔（秒），可在训练中调整 */
  const [cueInterval, setCueInterval] = useState<number>(8);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  // 已累计的运行时长 + 本次运行的起点（暂停时冻结，避免计时器把暂停时间算进去）
  const elapsedBaseRef = useRef<number>(0);
  const runStartedAtRef = useRef<number>(0);
  const speech = useSpeech();

  // camera.videoRef 是绑定到 <video> 的唯一 ref，引擎复用同一个 ref
  const videoRef = camera.videoRef;

  const engine = usePoseEngine(videoRef, canvasRef);

  /*
   * ============ 大模型实时判定（L2 层） ============
   *
   * 复用问答页已保存的 LLM 配置（localStorage 里的同一份）。
   * 用户在问答页配过一次，训练时自动生效，不用重复配置。
   *
   * 没配置时自动关闭 AI，纯规则工作，不报错不打扰。
   */
  const [aiEnabled, setAiEnabled] = useState<boolean>(false);
  const [aiResult, setAiResult] = useState<JudgeResult | null>(null);
  const [modelTier, setModelTier] = useState<PoseModelTier>(() => loadModelTier());
  const [sampleExportNotice, setSampleExportNotice] = useState<string | null>(null);
  const [framingDismissed, setFramingDismissed] = useState<boolean>(false);
  const [framingProgress, setFramingProgress] = useState<number>(0);
  const framingReadySinceRef = useRef<number | null>(null);
  const [stickyAlert, setStickyAlert] = useState<{ label: string; message: string } | null>(null);
  const stickyAlertTimerRef = useRef<number | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isGlobalAudioUnlocked());
  const [poseProgress, setPoseProgress] = useState<PoseLoadProgress>(() => getPoseLoadProgress());
  const isCoreFive = Boolean(config && PRIORITY_FIVE_IDS.has(config.id));

  // 订阅姿态识别模型实时下载/初始化进度
  useEffect(() => onPoseLoadProgress((p) => setPoseProgress(p)), []);

  // 订阅全局 Web Audio 解锁状态（微信/iOS 需手势解锁后才会发声）
  useEffect(() => {
    setAudioUnlocked(isGlobalAudioUnlocked());
    return onAudioUnlockChange((unlocked) => setAudioUnlocked(unlocked));
  }, []);

  // 手机端训练常亮锁屏保护 + 摄像头启动后/触屏时持续恢复 Web Audio 上下文
  useEffect(() => {
    if (!engine.isRunning) {
      return;
    }
    const releaseWakeLock = acquireScreenWakeLock();
    const onPointer = () => {
      if (!isGlobalAudioUnlocked()) {
        engine.engineRef.current?.unlockAudio();
      }
    };
    window.addEventListener('pointerdown', onPointer, { passive: true });
    return () => {
      releaseWakeLock();
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [engine.isRunning, engine.engineRef]);

  // 摄像头就绪后仅检查音频解锁态（不在非手势回调中假解锁，若被摄像头挂起则弹出明确解锁按钮）
  useEffect(() => {
    if (camera.ready) {
      setAudioUnlocked(isGlobalAudioUnlocked());
    }
  }, [camera.ready]);

  // 开练前 3 秒取景框自动就绪计时（连续 1.2s 达标自动放行并播报）
  useEffect(() => {
    if (framingDismissed || !engine.isRunning || !engine.isReady) {
      return;
    }
    if (engine.snapshot.repCount > 0) {
      setFramingDismissed(true);
      return;
    }
    if (engine.snapshot.framing?.ready) {
      const now = performance.now();
      if (framingReadySinceRef.current === null) {
        framingReadySinceRef.current = now;
      }
      const progress = Math.min(1, (now - framingReadySinceRef.current) / 1200);
      setFramingProgress(progress);
      if (progress >= 1) {
        setFramingDismissed(true);
        engine.engineRef.current?.announceFramingReady();
      }
    } else {
      framingReadySinceRef.current = null;
      setFramingProgress(0);
    }
  }, [
    framingDismissed,
    engine.isRunning,
    engine.isReady,
    engine.snapshot.framing?.ready,
    engine.snapshot.repCount,
    engine.engineRef,
  ]);

  // 路演高对比度核心预警条（耸肩 / 摇晃 / 关键动作错误驻留 2.2s，方便台下评委一眼看清）
  useEffect(() => {
    const postureFault =
      engine.snapshot.violations.find((v) => v.ruleId === 'shrug' || v.ruleId === 'sway') ??
      engine.snapshot.violations.find((v) => v.severity === 'error');
    if (!postureFault) {
      return;
    }
    setStickyAlert({ label: postureFault.label, message: postureFault.message });
    if (stickyAlertTimerRef.current !== null) {
      window.clearTimeout(stickyAlertTimerRef.current);
    }
    stickyAlertTimerRef.current = window.setTimeout(() => {
      setStickyAlert(null);
      stickyAlertTimerRef.current = null;
    }, 2200);
  }, [engine.snapshot.violations]);

  useEffect(() => {
    return () => {
      if (stickyAlertTimerRef.current !== null) {
        window.clearTimeout(stickyAlertTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const cfg = loadLlmConfig();
    const eng = engine.engineRef.current;
    if (!eng) {
      return;
    }
    if (cfg && cfg.apiKey) {
      const enableVision = cfg.enableVision ?? isVisionModelName(cfg.model);
      eng.setJudgeConfig({
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        apiKey: cfg.apiKey,
        temperature: 0.2,
        timeoutMs: enableVision ? 5000 : 2500,
        enableVision,
      });
      eng.onJudge((r: JudgeResult) => setAiResult(r));
      setAiEnabled(true);
    } else {
      eng.setJudgeConfig(null);
      setAiEnabled(false);
    }
  }, [engine.engineRef, engine.isRunning]);

  // 接入 IndexedDB：训练启动后自动加载历史个人校准档案
  useEffect(() => {
    const eng = engine.engineRef.current;
    if (!eng || !engine.isReady || !config) {
      return;
    }
    const side: 'left' | 'right' = config.side === 'right' ? 'right' : 'left';
    void storage
      .getProfile(config.id, side)
      .then((profile) => {
        if (profile) {
          eng.importCalibrationProfile(profile);
        }
      })
      .catch(() => {
        // 静默降级
      });
  }, [engine.engineRef, engine.isReady, config]);

  // 计时器（只累计真正在跑的时间）
  useEffect(() => {
    const now = performance.now();
    if (engine.isRunning) {
      runStartedAtRef.current = now;
    } else if (runStartedAtRef.current > 0) {
      elapsedBaseRef.current += now - runStartedAtRef.current;
      runStartedAtRef.current = 0;
    }
    const timer = window.setInterval(() => {
      const extra =
        runStartedAtRef.current > 0 ? performance.now() - runStartedAtRef.current : 0;
      setElapsedMs(elapsedBaseRef.current + extra);
    }, 500);
    return () => window.clearInterval(timer);
  }, [engine.isRunning]);

  // 应用要领播报间隔
  useEffect(() => {
    engine.engineRef.current?.setCoachingInterval(cueInterval * 1000);
  }, [engine.engineRef, cueInterval, engine.isRunning]);

  // 应用语音设置到引擎
  useEffect(() => {
    engine.engineRef.current?.setSpeechEnabled(speech.settings.enabled);
    engine.engineRef.current?.setSpeechVolume(speech.settings.volume);
  }, [engine.engineRef, speech.settings.enabled, speech.settings.volume, engine.isRunning]);

  // 挂载即并行启动摄像头授权 + 姿态识别模型预热（不再干等摄像头就绪后再开始加载模型）
  useEffect(() => {
    startPoseWarmupNow();
    void camera.start();
    // 仅在挂载时请求一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 摄像头就绪后自动启动引擎（仅一次）
  const startedRef = useRef<boolean>(false);
  useEffect(() => {
    if (!config || !camera.ready || startedRef.current) {
      return;
    }
    startedRef.current = true;
    const run = async (): Promise<void> => {
      setEngineStarting(true);
      elapsedBaseRef.current = 0;
      runStartedAtRef.current = 0;
      setElapsedMs(0);
      await engine.start(config);
      setEngineStarting(false);
    };
    void run();
  }, [config, camera.ready, engine]);

  const handleToggleRun = useCallback((): void => {
    engine.engineRef.current?.unlockAudio();
    if (engine.isRunning) {
      engine.pause();
    } else {
      engine.resume();
    }
  }, [engine]);

  const handleStop = useCallback((): void => {
    const eng = engine.engineRef.current;
    if (eng && config) {
      try {
        const profile = eng.exportCalibrationProfile();
        if (profile) {
          void storage.saveProfile(profile).catch(() => {});
        }
      } catch {
        // 忽略校准档案保存错误
      }
    }
    const summary = engine.stop();
    camera.stop();
    if (summary) {
      try {
        const violationCounts: Record<string, number> = {};
        for (const issue of summary.topIssues) {
          violationCounts[issue.ruleId] = issue.count;
        }
        let dominantCategory: string | null = null;
        if (summary.categoryBreakdown) {
          let maxC = 0;
          for (const [k, v] of Object.entries(summary.categoryBreakdown)) {
            if (v > maxC) {
              maxC = v;
              dominantCategory = k;
            }
          }
        }
        void storage
          .saveSession({
            id: makeSessionId(summary.exerciseId),
            exerciseId: summary.exerciseId,
            exerciseName: summary.exerciseName,
            startedAt: Date.now() - summary.durationMs,
            endedAt: Date.now(),
            totalReps: summary.totalReps,
            averageScore: summary.avgScore,
            passedReps: summary.passReps,
            violations: violationCounts,
            dominantCategory,
            durationMs: summary.durationMs,
          })
          .catch(() => {});
      } catch {
        // 忽略历史记录写入错误
      }
      navigate('/result', { state: summary });
    } else {
      navigate('/exercises');
    }
  }, [engine, camera, navigate, config]);

  const handleExportSamples = useCallback((): void => {
    const samples = engine.engineRef.current?.getRecordedRepSamples() ?? [];
    if (samples.length === 0 || !config) {
      setSampleExportNotice('请先完成至少 1 次动作再导出样本');
      return;
    }
    const jsonl = samples.map((s) => JSON.stringify(s)).join('\n') + '\n';
    const blob = new Blob([jsonl], { type: 'application/x-ndjson;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${config.id}-samples-${Date.now()}.jsonl`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setSampleExportNotice(`已导出 ${samples.length} 条 3D 动作样本`);
  }, [engine.engineRef, config]);

  const handleChangeModelTier = useCallback((tier: PoseModelTier): void => {
    setModelTier(tier);
    saveModelTier(tier);
  }, []);

  const handleToggleSpeech = useCallback((): void => {
    speech.toggleEnabled();
    const nextEnabled = !speech.settings.enabled;
    engine.engineRef.current?.setSpeechEnabled(nextEnabled);
  }, [speech, engine.engineRef]);

  const handleReplay = useCallback((): void => {
    engine.replay();
  }, [engine]);

  // 未找到动作
  if (!config) {
    return (
      <Layout>
        <div className="mx-auto mt-16 max-w-md rounded-panel border border-line bg-paper-pure p-10 text-center">
          <AlertTriangle className="mx-auto text-warn" size={26} strokeWidth={1.8} />
          <h1 className="display mt-5 text-[22px]">未找到该动作</h1>
          <p className="mt-2.5 text-[13px] text-ink-500">请返回动作列表重新选择。</p>
          <button
            type="button"
            className="btn-dark mt-7"
            onClick={() => navigate('/exercises')}
          >
            返回动作列表
          </button>
        </div>
      </Layout>
    );
  }

  // 状态提示计算
  let bannerVisible = false;
  let bannerKind: StatusBannerKind = 'info';
  let bannerMessage = '';

  if (camera.error) {
    bannerVisible = true;
    bannerKind = 'error';
    bannerMessage = camera.error.message;
  } else if (camera.loading) {
    bannerVisible = true;
    bannerKind = 'loading';
    bannerMessage = '正在启动摄像头…';
  } else if (!engine.isReady && engineStarting) {
    bannerVisible = true;
    bannerKind = 'loading';
    bannerMessage = poseProgress.stage || '正在加载姿态识别模型…';
  } else if (engine.error) {
    bannerVisible = true;
    bannerKind = 'error';
    bannerMessage = engine.error;
  } else if (engine.isReady && !engine.snapshot.detected) {
    bannerVisible = true;
    bannerKind = 'warn';
    bannerMessage = '请站到画面中央，保持全身入镜';
  }

  const isHold = config.mode !== 'reps';
  const hasError = engine.snapshot.violations.some((v) => v.severity === 'error');

  const quickStats = [
    {
      icon: Repeat,
      value: isHold ? formatDuration(engine.snapshot.holdElapsedMs ?? 0) : `${engine.snapshot.repCount}`,
      unit: isHold ? '' : '次',
    },
    { icon: Clock, value: formatDuration(elapsedMs), unit: '' },
    {
      icon: Gauge,
      value: formatPercent(engine.snapshot.passRate ?? 0),
      unit: '',
    },
  ];

  return (
    <Layout>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2 sm:mb-6 sm:gap-4">
        <div>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-400 transition-colors hover:text-ink-900"
            onClick={() => navigate('/exercises')}
          >
            <ArrowLeft size={12} strokeWidth={2.2} />
            返回动作库
          </button>
          <h1 className="display mt-1.5 text-[24px] leading-tight sm:mt-3 sm:text-[34px]">{config.name}</h1>
          <p className="mt-1 text-[11px] text-ink-400 sm:mt-1.5 sm:text-[11.5px]">
            {config.nameEn} · {MODE_TEXT[config.mode]} · 难度 {config.difficulty}/3
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-full border border-line bg-paper-pure px-3.5 py-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              engine.isRunning ? 'animate-breathe bg-lime-deep' : 'bg-ink-200'
            }`}
          />
          <span className="text-[11.5px] text-ink-600">
            {engine.isRunning ? '监测中' : engine.isReady ? '已暂停' : '准备中'}
          </span>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div>
          <CameraView
            videoRef={videoRef}
            canvasRef={canvasRef}
            mirrored={camera.mirrored}
            overlay={
              <>
                <TrainingHUD
                  exerciseName={config.name}
                  phase={engine.snapshot.phase}
                  repCount={engine.snapshot.repCount}
                  currentScore={engine.snapshot.currentScore}
                  elapsedMs={elapsedMs}
                  holdElapsedMs={engine.snapshot.holdElapsedMs}
                  passRate={engine.snapshot.passRate}
                  isHold={isHold}
                />
                <StatusBanner
                  visible={bannerVisible}
                  kind={bannerKind}
                  message={bannerMessage}
                />
                {/* 开练前 3 秒智能机位与取景框校准引导 */}
                <FramingGuideOverlay
                  visible={engine.isReady && engine.isRunning && !framingDismissed}
                  framing={engine.snapshot.framing}
                  recommendedViewText={
                    config.camera?.primary === 'front'
                      ? '正面'
                      : config.camera?.primary === 'side-45'
                        ? '斜45° / 正面'
                        : '侧面'
                  }
                  readyProgress={framingProgress}
                  onSkip={() => {
                    engine.engineRef.current?.unlockAudio();
                    setFramingDismissed(true);
                  }}
                />
                {/* 路演高对比度实时姿态纠错预警条（耸肩 / 摇晃即时弹窗） */}
                {stickyAlert && framingDismissed ? (
                  <div className="pointer-events-none absolute inset-x-3 top-14 z-20 flex justify-center sm:top-16">
                    <div className="flex max-w-[92%] items-center gap-2 rounded-full border border-[#FF6B6B]/60 bg-[#B91C1C]/92 px-4 py-2 text-white shadow-[0_8px_24px_rgba(185,28,28,0.45)] backdrop-blur-md">
                      <AlertTriangle size={15} className="shrink-0 text-[#FDE047]" strokeWidth={2.4} />
                      <span className="text-[12.5px] font-semibold tracking-wide sm:text-[13.5px]">
                        {stickyAlert.label} · {stickyAlert.message}
                      </span>
                    </div>
                  </div>
                ) : null}
                {/* 3D 感知与 L1 模板匹配状态徽章（固定左下角，避免遮挡右上角评分卡片） */}
                {engine.snapshot.detected && framingDismissed && (
                  <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-1.5">
                    {engine.snapshot.is3D ? (
                      <span className="rounded-full bg-black/65 px-2.5 py-1 text-[10px] font-medium text-lime backdrop-blur-sm">
                        3D 空间姿态
                      </span>
                    ) : null}
                    {engine.snapshot.dtwScore !== undefined ? (
                      <span className="rounded-full bg-black/65 px-2.5 py-1 text-[10px] font-medium text-white backdrop-blur-sm">
                        轨迹匹配 {engine.snapshot.dtwScore}%
                      </span>
                    ) : null}
                  </div>
                )}
                {/* 微信 / 手机端未解锁音频时的明显一键开启语音按钮 */}
                {engine.isRunning && !audioUnlocked && speech.settings.enabled ? (
                  <div className="absolute inset-x-0 bottom-12 z-30 flex justify-center sm:bottom-14">
                    <button
                      type="button"
                      onClick={() => {
                        unlockGlobalAudio();
                        setAudioUnlocked(true);
                        engine.engineRef.current?.announceFramingReady();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-lime/60 bg-deep/90 px-4 py-2 text-[12.5px] font-semibold text-lime shadow-[0_6px_20px_rgba(0,0,0,0.55)] backdrop-blur-md active:scale-95"
                    >
                      <Volume2 size={15} strokeWidth={2.4} />
                      点一下开启语音播报
                    </button>
                  </div>
                ) : null}
                {/*
                  * AI 判定面板（L2 层）。
                  */}
                {aiEnabled && aiResult ? (
                  <div className="pointer-events-none absolute inset-x-3 bottom-3 rounded-xl bg-black/70 px-3.5 py-2.5 backdrop-blur-sm">
                    <div className="mb-1 flex items-center gap-1.5">
                      <span
                        className={`inline-block h-1.5 w-1.5 rounded-full ${
                          aiResult.severity === 'error'
                            ? 'bg-[#FF6B6B]'
                            : aiResult.severity === 'warn'
                              ? 'bg-[#FFC94D]'
                              : 'bg-[#8FD44A]'
                        }`}
                      />
                      <span className="text-[10px] font-medium tracking-wide text-white/60">
                        {aiResult.mode === 'vision' ? 'VLM 视觉判定' : 'AI 轨迹判定'}
                      </span>
                    </div>
                    {aiResult.hasIssue && aiResult.issues.length > 0 ? (
                      <>
                        <div className="text-[12px] font-medium leading-snug text-white">
                          {aiResult.issues[0].detail}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-white/70">
                          {aiResult.issues[0].advice}
                        </div>
                      </>
                    ) : (
                      <div className="text-[12px] font-medium leading-snug text-white">
                        {aiResult.summary || '这次动作没问题'}
                      </div>
                    )}
                  </div>
                ) : null}
              </>
            }
          />

          {/* 三枚数据胶囊：参考稿放在视频正下方，读起来像"这一刻的三个数" */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
            {quickStats.map((s, index) => (
              <div
                key={index}
                className="flex items-center justify-center gap-2 rounded-full border border-line bg-paper-pure px-4 py-2.5 shadow-soft sm:gap-2.5 sm:px-5"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-lime-tint text-[#6E8A2E]">
                  <s.icon size={12} strokeWidth={2.2} />
                </span>
                <span className="num text-[15px] font-semibold leading-none text-ink-900 sm:text-[17px]">
                  {s.value}
                </span>
                {s.unit && <span className="text-[10.5px] text-ink-400">{s.unit}</span>}
              </div>
            ))}
          </div>

          <div className="mt-3">
            <FeedbackBar message={engine.snapshot.lastFeedback} isError={hasError} />
          </div>
        </div>

        <aside className="flex flex-col gap-3">
          <div className="rounded-card border border-line bg-paper-pure p-5">
            <h2 className="text-[9.5px] uppercase tracking-[.2em] text-ink-400">动作要点</h2>
            <ul className="mt-3.5 space-y-2.5">
              {config.tips.map((tip) => (
                <li key={tip} className="flex items-start gap-2.5">
                  <CheckCircle2
                    size={13}
                    className="mt-[3px] shrink-0 text-lime-deep"
                    strokeWidth={2.2}
                  />
                  <span className="text-[12.5px] leading-[1.7] text-ink-600">{tip}</span>
                </li>
              ))}
            </ul>
          </div>

          {config.guidance && (
            <>
              <div className="rounded-card border border-line bg-paper-pure p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-[9.5px] uppercase tracking-[.2em] text-ink-400">动作教学</h2>
                  <span className="inline-flex items-center gap-1 text-[9.5px] text-ink-300">
                    <Wrench size={10} strokeWidth={2.2} />
                    {config.guidance.equipment}
                  </span>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-400">
                  {config.guidance.muscles}
                </p>
                <ol className="mt-3 space-y-2.5">
                  {config.guidance.steps.map((step) => (
                    <li key={step.title} className="flex items-start gap-2.5">
                      <span className="mt-[1px] shrink-0 rounded-full bg-deep px-2 py-[2px] text-[9.5px] font-medium text-lime">
                        {step.title}
                      </span>
                      <span className="text-[12px] leading-[1.7] text-ink-600">{step.detail}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="rounded-card border border-line bg-paper-pure p-5">
                <h2 className="text-[9.5px] uppercase tracking-[.2em] text-ink-400">关键要点 / 常见错误</h2>
                <ul className="mt-3 space-y-2">
                  {config.guidance.keyPoints.map((kp) => (
                    <li key={kp} className="flex items-start gap-2.5">
                      <CheckCircle2 size={13} className="mt-[3px] shrink-0 text-lime-deep" strokeWidth={2.2} />
                      <span className="text-[12px] leading-[1.7] text-ink-600">{kp}</span>
                    </li>
                  ))}
                </ul>
                <ul className="mt-3 space-y-2 border-t border-line-soft pt-3">
                  {config.guidance.mistakes.map((m) => (
                    <li key={m} className="flex items-start gap-2.5">
                      <XCircle size={13} className="mt-[3px] shrink-0 text-danger/70" strokeWidth={2.2} />
                      <span className="text-[12px] leading-[1.7] text-ink-500">{m}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}

          <div className="rounded-card border border-line bg-paper-pure p-5">
            <h2 className="text-[9.5px] uppercase tracking-[.2em] text-ink-400">实时姿态反馈</h2>
            <ul className="mt-2">
              {config.rules.map((rule, index) => {
                const hit = engine.snapshot.violations.find((v) => v.ruleId === rule.id);
                return (
                  <li
                    key={rule.id}
                    className={`flex items-center justify-between py-2.5 ${
                      index > 0 ? 'border-t border-line-soft' : ''
                    }`}
                  >
                    <span className="text-[12.5px] text-ink-600">{rule.label}</span>
                    <span
                      className={`num text-[11.5px] ${
                        hit
                          ? hit.severity === 'error'
                            ? 'font-medium text-danger'
                            : 'font-medium text-warn'
                          : 'text-ink-400'
                      }`}
                    >
                      {hit
                        ? rule.metric === 'kneeValgusRatio' || rule.metric === 'hDist' || rule.metric === 'vDist'
                          ? `${hit.actualAngle}%`
                          : rule.metric === 'bilateralDiff'
                            ? `差 ${hit.actualAngle}°`
                            : `${hit.actualAngle}°`
                        : '正常'}
                    </span>
                  </li>
                );
              })}
            </ul>
            {engine.snapshot.mlAlerts && engine.snapshot.mlAlerts.length > 0 && (
              <div className="mt-2.5 border-t border-line-soft pt-2.5 text-[11.5px] text-warn">
                模型提示：{engine.snapshot.mlAlerts.join('、')}
              </div>
            )}
          </div>

          <div className="rounded-card border border-line bg-paper-pure p-5">
            <h2 className="text-[9.5px] uppercase tracking-[.2em] text-ink-400">摄像头</h2>

            {camera.error ? (
              <div className="mt-3 space-y-3">
                <p className="text-[12px] leading-relaxed text-danger">{camera.error.message}</p>
                <button
                  type="button"
                  className="btn-dark w-full py-2.5 text-[13px]"
                  onClick={() => void camera.start()}
                  disabled={camera.loading}
                >
                  {camera.loading ? '重试中…' : '重新连接摄像头'}
                </button>
              </div>
            ) : (
              <p className="mt-3 text-[12.5px] text-ink-500">
                {camera.ready ? '已连接，画面正常。' : '正在连接…'}
              </p>
            )}

            <div className="mt-4 border-t border-line-soft pt-3.5">
              <label className="text-[10px] uppercase tracking-[.14em] text-ink-400">
                动作要领播报频率
              </label>
              <div className="mt-2 flex gap-1.5">
                {[
                  { s: 5, l: '密' },
                  { s: 8, l: '标准' },
                  { s: 12, l: '疏' },
                  { s: 0, l: '关' },
                ].map((o) => {
                  const on = cueInterval === o.s;
                  return (
                    <button
                      key={o.s}
                      type="button"
                      onClick={() => setCueInterval(o.s)}
                      className={`flex-1 rounded-lg border py-1.5 text-[11.5px] transition-colors ${
                        on
                          ? 'border-deep bg-deep text-lime'
                          : 'border-line bg-paper-soft text-ink-500 hover:border-ink-300'
                      }`}
                    >
                      {o.l}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-400">
                {cueInterval === 0
                  ? '只播报纠错，不念动作要领。'
                  : `每 ${cueInterval} 秒念一条要领，纠错优先，念完纠错会顺延。`}
              </p>
            </div>

            {isCoreFive && (
              <div className="mt-4 border-t border-line-soft pt-3.5">
                <label className="text-[10px] uppercase tracking-[.14em] text-ink-400">
                  3D 姿态模型精度
                </label>
                <div className="mt-2 flex gap-1.5">
                  {[
                    { id: 'full' as const, label: 'Full 高精度' },
                    { id: 'lite' as const, label: 'Lite 极速' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleChangeModelTier(opt.id)}
                      className={`flex-1 rounded-lg border py-1.5 text-[11.5px] transition-colors ${
                        modelTier === opt.id
                          ? 'border-deep bg-deep text-lime'
                          : 'border-line bg-paper-soft text-ink-500 hover:border-ink-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-400">
                  Full 模型抗遮挡与 3D 深度更准（重新进入训练生效）；若离线或无本地文件将自动回退 Lite。
                </p>

                <button
                  type="button"
                  onClick={handleExportSamples}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-paper-soft px-3 py-2 text-[11.5px] font-medium text-ink-700 transition-colors hover:border-ink-400 hover:bg-white"
                >
                  <Download size={13} strokeWidth={2} />
                  导出 3D 样本（JSONL）
                </button>
                {sampleExportNotice && (
                  <p className="mt-1.5 text-[10.5px] text-ink-500">{sampleExportNotice}</p>
                )}
              </div>
            )}

            {camera.devices.length > 0 && (
              <div className="mt-4">
                <label className="text-[10px] uppercase tracking-[.14em] text-ink-400">
                  画面来源
                </label>
                <select
                  className="mt-2 w-full rounded-xl border border-line bg-paper-soft px-3 py-2 text-[12.5px] text-ink-700 outline-none transition focus:border-lime-deep/60 focus:bg-white"
                  value={camera.deviceId ?? ''}
                  onChange={(e) => void camera.selectDevice(e.target.value)}
                >
                  {camera.devices.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `摄像头 ${i + 1}`}
                    </option>
                  ))}
                </select>
                <p className="mt-2 text-[11px] leading-[1.7] text-ink-400">
                  若提示「被占用」，切到另一个摄像头试试。
                </p>
              </div>
            )}
          </div>

          <ControlBar
            running={engine.isRunning}
            speechEnabled={speech.settings.enabled}
            onToggleRun={handleToggleRun}
            onStop={handleStop}
            onToggleSpeech={handleToggleSpeech}
            onReplay={handleReplay}
          />

          {!speech.supported && (
            <p className="px-1 text-[11px] leading-relaxed text-ink-400">
              当前浏览器不支持语音合成，将只显示文字提示。
            </p>
          )}
        </aside>
      </div>
    </Layout>
  );
}

export default LiveTrainingPage;
