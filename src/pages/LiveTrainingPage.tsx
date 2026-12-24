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
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Download, Gauge, Repeat, Timer, Volume2, Wrench, XCircle } from 'lucide-react';
import { CameraView } from '../components/CameraView';
import { ControlBar } from '../components/ControlBar';
import { FeedbackBar } from '../components/FeedbackBar';
import { FramingGuideOverlay } from '../components/FramingGuideOverlay';
import { Layout } from '../components/Layout';
import { RestTimerDrawer } from '../components/RestTimerDrawer';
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
import { PRIORITY_FIVE_IDS } from '../engine/featureExtractor';
import {
  PRIORITY_ADAPTATION_SPECS,
  supportsPersonalRomCalibration,
} from '../engine/bodyAdaptation';
import { makeSessionId, storage } from '../services/storage';
import { wellnessStore } from '../store/wellnessStore';
import { useSpeech } from '../hooks/useSpeech';
import { getCameraGuideMeta } from '../utils/cameraGuide';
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
  /** 动作要领播报间隔（秒）：默认 0（仅精准播报纠错提示音，不念要领） */
  const [cueInterval, setCueInterval] = useState<number>(0);
  const [restOpen, setRestOpen] = useState<boolean>(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState<boolean>(false);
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
  const [stickyAlert, setStickyAlert] = useState<{
    ruleId: string;
    label: string;
    message: string;
  } | null>(null);
  const stickyAlertTimerRef = useRef<number | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isGlobalAudioUnlocked());
  const isCoreFive = Boolean(config && PRIORITY_FIVE_IDS.has(config.id));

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
  const isFramingReady = Boolean(engine.snapshot.framing?.ready);
  useEffect(() => {
    if (framingDismissed || !engine.isRunning || !engine.isReady) {
      return;
    }
    if (engine.snapshot.repCount > 0) {
      setFramingDismissed(true);
      return;
    }
    if (!isFramingReady) {
      framingReadySinceRef.current = null;
      setFramingProgress(0);
      return;
    }
    if (framingReadySinceRef.current === null) {
      framingReadySinceRef.current = performance.now();
    }
    const tick = () => {
      if (framingReadySinceRef.current === null) return;
      const progress = Math.min(1, (performance.now() - framingReadySinceRef.current) / 1200);
      setFramingProgress(progress);
      if (progress >= 1) {
        setFramingDismissed(true);
        engine.engineRef.current?.announceFramingReady();
      }
    };
    tick();
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [
    framingDismissed,
    engine.isRunning,
    engine.isReady,
    isFramingReady,
    engine.snapshot.repCount,
    engine.engineRef,
  ]);

  // 路演高对比度核心预警条（耸肩 / 摇晃 / 关键动作错误驻留 2.2s；一旦引擎清掉去程滞留提示或无违规立即秒消）
  useEffect(() => {
    const postureFault =
      engine.snapshot.violations.find((v) => v.ruleId === 'shrug' || v.ruleId === 'sway') ??
      engine.snapshot.violations.find((v) => v.severity === 'error');
    if (!postureFault) {
      if (engine.snapshot.lastFeedback === null) {
        setStickyAlert((prev) => (prev ? null : prev));
        if (stickyAlertTimerRef.current !== null) {
          window.clearTimeout(stickyAlertTimerRef.current);
          stickyAlertTimerRef.current = null;
        }
      }
      return;
    }
    setStickyAlert((prev) => {
      if (
        prev &&
        prev.ruleId === postureFault.ruleId &&
        prev.message === postureFault.message
      ) {
        return prev;
      }
      return {
        ruleId: postureFault.ruleId,
        label: postureFault.label,
        message: postureFault.message,
      };
    });
    if (stickyAlertTimerRef.current !== null) {
      window.clearTimeout(stickyAlertTimerRef.current);
    }
    stickyAlertTimerRef.current = window.setTimeout(() => {
      setStickyAlert(null);
      stickyAlertTimerRef.current = null;
    }, 2200);
  }, [engine.snapshot.violations, engine.snapshot.lastFeedback]);

  useEffect(() => {
    return () => {
      if (stickyAlertTimerRef.current !== null) {
        window.clearTimeout(stickyAlertTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const eng = engine.engineRef.current;
    if (!eng) {
      return;
    }
    const isNativeApk = Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
    );
    if (isNativeApk) {
      eng.setJudgeConfig(null);
      setAiEnabled(false);
      return;
    }
    const cfg = loadLlmConfig();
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

  // 接入 IndexedDB & 个人体型：同步用户 BMI、自校准开关与历史校准档案
  useEffect(() => {
    const eng = engine.engineRef.current;
    if (!eng || !engine.isReady || !config) {
      return;
    }
    const body = wellnessStore.getBodyProfile();
    if (body.heightCm > 100 && body.weightKg > 25) {
      const hM = body.heightCm / 100;
      eng.setUserBodyBmi(Math.round((body.weightKg / (hM * hM)) * 10) / 10);
    }
    // 必须先等待设置读取完成，仅在用户开启自校准时才导入历史校准档案
    let cancelled = false;
    void (async () => {
      try {
        const s = await storage.getSettings();
        if (cancelled) return;
        eng.setCalibrationEnabled(s.calibrationEnabled);
        if (!s.calibrationEnabled) return;
        const side: 'left' | 'right' = config.side === 'right' ? 'right' : 'left';
        const profile = await storage.getProfile(config.id, side);
        if (!cancelled && profile) {
          eng.importCalibrationProfile(profile);
        }
      } catch {
        // 静默降级
      }
    })();
    return () => {
      cancelled = true;
    };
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

  // 自动请求摄像头（仅在动作有效且挂载时请求一次，避免无效深链误开摄像头）
  useEffect(() => {
    if (!config) {
      return;
    }
    void camera.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(config)]);

  // 切后台时自动暂停训练、停播提示音并释放摄像头；回前台保持暂停等待用户继续
  const engineIsRunningRef = useRef<boolean>(engine.isRunning);
  const enginePauseRef = useRef(engine.pause);
  const cameraStopRef = useRef(camera.stop);
  const resumeAfterCameraRef = useRef<boolean>(false);
  engineIsRunningRef.current = engine.isRunning;
  enginePauseRef.current = engine.pause;
  cameraStopRef.current = camera.stop;

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        resumeAfterCameraRef.current = false;
        if (engineIsRunningRef.current) {
          enginePauseRef.current();
        }
        try {
          window.speechSynthesis?.cancel?.();
        } catch {
          // 忽略
        }
        cameraStopRef.current();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // 摄像头重连失败时取消自动恢复意图
  useEffect(() => {
    if (camera.error) {
      resumeAfterCameraRef.current = false;
    }
  }, [camera.error]);

  // 摄像头就绪后自动启动引擎（首次）或恢复暂停中的训练（切后台返回点继续时只需点一次）
  const startedRef = useRef<boolean>(false);
  const startPoseEngine = useCallback(
    async (exerciseConfig: ExerciseConfig): Promise<void> => {
      setEngineStarting(true);
      elapsedBaseRef.current = 0;
      runStartedAtRef.current = 0;
      setElapsedMs(0);
      await engine.start(exerciseConfig);
      setEngineStarting(false);
    },
    [engine],
  );

  useEffect(() => {
    if (!config || !camera.ready) {
      return;
    }
    if (!startedRef.current) {
      startedRef.current = true;
      void startPoseEngine(config);
    } else if (resumeAfterCameraRef.current) {
      resumeAfterCameraRef.current = false;
      if (engine.isReady && !engine.isRunning) {
        engine.resume();
      } else if (!engine.isReady && !engineStarting) {
        void startPoseEngine(config);
      }
    }
  }, [config, camera.ready, engine, engineStarting, startPoseEngine]);

  const handleRetryModel = useCallback((): void => {
    if (!config) return;
    resumeAfterCameraRef.current = true;
    if (!camera.ready) {
      void (camera.deviceId ? camera.selectDevice(camera.deviceId) : camera.start());
      return;
    }
    resumeAfterCameraRef.current = false;
    startedRef.current = true;
    void startPoseEngine(config);
  }, [config, camera, startPoseEngine]);

  const handleToggleRun = useCallback((): void => {
    engine.engineRef.current?.unlockAudio();
    if (engine.isRunning) {
      resumeAfterCameraRef.current = false;
      engine.pause();
    } else {
      if (!camera.ready) {
        resumeAfterCameraRef.current = true;
        void (camera.deviceId ? camera.selectDevice(camera.deviceId) : camera.start());
        return;
      }
      if (!engine.isReady && config) {
        void startPoseEngine(config);
        return;
      }
      engine.resume();
    }
  }, [engine, camera, config, startPoseEngine]);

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

  const handleDiscardAndExit = useCallback((): void => {
    resumeAfterCameraRef.current = false;
    setExitConfirmOpen(false);
    try {
      engine.engineRef.current?.destroy();
    } catch {
      // 忽略
    }
    camera.stop();
    navigate('/exercises');
  }, [engine.engineRef, camera, navigate]);

  const hasMeaningfulProgress =
    elapsedMs >= 5000 ||
    engine.snapshot.repCount > 0 ||
    (engine.snapshot.holdElapsedMs ?? 0) > 3000;

  const requestExitTraining = useCallback((): void => {
    if (exitConfirmOpen) {
      setExitConfirmOpen(false);
      return;
    }
    if (hasMeaningfulProgress) {
      if (engine.isRunning) {
        engine.pause();
      }
      setExitConfirmOpen(true);
    } else {
      handleDiscardAndExit();
    }
  }, [exitConfirmOpen, hasMeaningfulProgress, engine, handleDiscardAndExit]);

  // 接管安卓物理返回键：训练中有有效进度时弹出确认框，防止误退丢失训练记录
  useEffect(() => {
    window.__formedgeTrainingBack = () => {
      if (exitConfirmOpen) {
        setExitConfirmOpen(false);
        return true;
      }
      if (hasMeaningfulProgress) {
        if (engine.isRunning) {
          engine.pause();
        }
        setExitConfirmOpen(true);
        return true;
      }
      return false;
    };
    return () => {
      delete window.__formedgeTrainingBack;
    };
  }, [exitConfirmOpen, hasMeaningfulProgress, engine]);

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
    bannerMessage = '正在加载姿态识别模型…';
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
    <Layout hideBottomNav>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2 sm:mb-6 sm:gap-4">
        <div>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-400 transition-colors hover:text-ink-900"
            onClick={requestExitTraining}
          >
            <ArrowLeft size={12} strokeWidth={2.2} />
            返回动作库
          </button>
          <h1 className="display mt-1.5 text-[24px] leading-tight sm:mt-3 sm:text-[34px]">{config.name}</h1>
          <p className="mt-1 text-[11px] text-ink-400 sm:mt-1.5 sm:text-[11.5px]">
            {config.nameEn} · {MODE_TEXT[config.mode]} · 难度 {config.difficulty}/3
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRestOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-lime/35 bg-lime/15 px-3 py-1.5 text-[11.5px] font-medium text-lime transition active:scale-95 hover:bg-lime/25"
          >
            <Timer size={13} strokeWidth={2.2} />
            休息 · 负重
          </button>
          <div className="flex items-center gap-2 rounded-full border border-line bg-paper-pure px-3 py-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                engine.isRunning ? 'animate-pulse bg-lime' : 'bg-ink-300'
              }`}
            />
            <span className="text-[11.5px] text-ink-600">
              {engine.isRunning ? '监测中' : engine.isReady ? '已暂停' : '准备中'}
            </span>
          </div>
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
                {engine.error && !engineStarting ? (
                  <div className="pointer-events-auto absolute inset-x-0 bottom-14 z-30 flex justify-center">
                    <button
                      type="button"
                      onClick={handleRetryModel}
                      className="rounded-full border border-lime/60 bg-deep/90 px-4 py-2 text-[12px] font-semibold text-lime shadow-lg backdrop-blur-md active:scale-95"
                    >
                      重试加载姿态模型
                    </button>
                  </div>
                ) : null}
                {/* 开练前 3 秒智能机位与取景框校准引导 */}
                {(() => {
                  const camMeta = getCameraGuideMeta(config.camera?.primary);
                  return (
                    <FramingGuideOverlay
                      visible={engine.isReady && engine.isRunning && !framingDismissed}
                      framing={engine.snapshot.framing}
                      recommendedViewText={camMeta.shortLabel}
                      placementHint={camMeta.placement}
                      readyProgress={framingProgress}
                      onSkip={() => {
                        engine.engineRef.current?.unlockAudio();
                        setFramingDismissed(true);
                      }}
                    />
                  );
                })()}
                {/* 5 秒有监督个人幅度（ROM）标定进度浮层 */}
                {typeof engine.snapshot.romCalibrationProgress === 'number' ? (
                  <div className="pointer-events-auto absolute inset-x-3 top-14 z-30 flex justify-center sm:top-16">
                    <div className="w-full max-w-[340px] rounded-2xl border border-[#38BDF8]/55 bg-[#0A1B2E]/90 px-4 py-3 text-white shadow-[0_10px_28px_rgba(10,27,46,0.5)] backdrop-blur-md">
                      <div className="flex items-center justify-between text-[12px] font-semibold">
                        <span className="text-[#5CF2C4]">个人幅度标定中（5秒）</span>
                        <button
                          type="button"
                          onClick={() => engine.engineRef.current?.cancelPersonalRomCalibration()}
                          className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] text-white/85"
                        >
                          取消
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-white/80">
                        {PRIORITY_ADAPTATION_SPECS[config.id]?.guideText ??
                          '请缓慢完整做一次你的自然极限幅度'}
                      </p>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#38BDF8] to-[#5CF2C4] transition-all duration-100"
                          style={{
                            width: `${Math.round(Math.min(1, Math.max(0, engine.snapshot.romCalibrationProgress)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ) : null}
                {/* 高对比度实时姿态纠错预警条（前后/左右摇晃、耸肩、关键动作错误即时弹窗，不因取景框未关闭而被遮挡） */}
                {stickyAlert ? (
                  <div className="pointer-events-none absolute inset-x-3 top-14 z-30 flex justify-center sm:top-16">
                    <div className="flex max-w-[92%] items-center gap-2 rounded-full border border-[#FF6B6B]/60 bg-[#B91C1C]/95 px-4 py-2 text-white shadow-[0_8px_24px_rgba(185,28,28,0.45)] backdrop-blur-md">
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
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-lime/15 text-lime">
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
              {(() => {
                const swayHit = engine.snapshot.violations.find((v) => v.ruleId === 'sway');
                return (
                  <li className="flex items-center justify-between py-2.5">
                    <span className="text-[12.5px] text-ink-600">前后 / 左右身体稳定</span>
                    <span
                      className={`num text-[11.5px] ${
                        swayHit ? 'font-medium text-danger' : 'text-ink-400'
                      }`}
                    >
                      {swayHit ? `${swayHit.label} ${swayHit.actualAngle}°` : '稳定'}
                    </span>
                  </li>
                );
              })()}
              {config.rules.map((rule) => {
                const hit = engine.snapshot.violations.find((v) => v.ruleId === rule.id);
                return (
                  <li
                    key={rule.id}
                    className="flex items-center justify-between border-t border-line-soft py-2.5"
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

            {supportsPersonalRomCalibration(config.id) && (
              <div className="mt-3 border-t border-line-soft pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-ink-700">个人体型与幅度适配</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!engine.isRunning}
                      onClick={() => {
                        setFramingDismissed(true);
                        engine.engineRef.current?.unlockAudio();
                        engine.engineRef.current?.startPersonalRomCalibration();
                      }}
                      className="rounded-full border border-azure/35 bg-azure/10 px-2.5 py-1 text-[10.5px] font-semibold text-azure transition active:scale-95 disabled:opacity-40"
                    >
                      5秒个人标定
                    </button>
                    {engine.snapshot.adaptationNotes && engine.snapshot.adaptationNotes.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          engine.engineRef.current?.resetPersonalRomCalibration();
                          void storage.deleteProfile(config.id, 'left').catch(() => {});
                          void storage.deleteProfile(config.id, 'right').catch(() => {});
                        }}
                        className="rounded-full border border-line bg-paper-soft px-2 py-1 text-[10px] text-ink-500 transition hover:text-ink-800"
                      >
                        恢复标准
                      </button>
                    ) : null}
                  </div>
                </div>
                {engine.snapshot.adaptationNotes && engine.snapshot.adaptationNotes.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-[10.5px] leading-relaxed text-ink-500">
                    {engine.snapshot.adaptationNotes.map((n) => (
                      <li key={n.ruleId}>
                        • {n.label}：{n.originalRange[0]}–{n.originalRange[1]}° →{' '}
                        <span className="font-semibold text-azure">
                          {n.adaptedRange[0]}–{n.adaptedRange[1]}°
                        </span>
                        （{n.reason}）
                      </li>
                    ))}
                    <li className="text-[10px] text-mint">✓ 安全红线（摇晃/耸肩/锁死/内扣）严格锁定不放宽</li>
                  </ul>
                ) : (
                  <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-400">
                    已开启 3D 骨骼比例自动适配；可点「5秒个人标定」按你的真实关节极限定制目标幅度。
                  </p>
                )}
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
                          ? 'border-transparent bg-aero-cta font-semibold text-[#0A1B2E] shadow-soft'
                          : 'border-line bg-paper-soft text-ink-500 hover:border-azure/35 hover:text-ink-900'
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
                          ? 'border-transparent bg-aero-cta font-semibold text-[#0A1B2E] shadow-soft'
                          : 'border-line bg-paper-soft text-ink-500 hover:border-azure/35 hover:text-ink-900'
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
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-paper-soft px-3 py-2 text-[11.5px] font-medium text-ink-700 transition-colors hover:border-azure/35 hover:bg-white"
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
                  className="mt-2 w-full rounded-xl border border-line bg-paper-soft px-3 py-2 text-[12.5px] text-ink-800 outline-none transition focus:border-azure"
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
      <RestTimerDrawer
        exercise={config}
        open={restOpen}
        onClose={() => setRestOpen(false)}
        defaultReps={Math.max(1, engine.snapshot.repCount || 10)}
      />
      {exitConfirmOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => setExitConfirmOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-line bg-paper-pure p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[16px] font-bold text-ink-900">结束本次训练？</h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-500">
              当前已记录 {isHold ? formatDuration(engine.snapshot.holdElapsedMs ?? 0) : `${engine.snapshot.repCount} 次`} · 用时 {formatDuration(elapsedMs)}。
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setExitConfirmOpen(false);
                  handleStop();
                }}
                className="w-full rounded-2xl bg-deep px-4 py-2.5 text-[13px] font-semibold text-lime active:scale-[0.99]"
              >
                结束并保存记录
              </button>
              <button
                type="button"
                onClick={() => setExitConfirmOpen(false)}
                className="w-full rounded-2xl border border-line bg-white px-4 py-2.5 text-[13px] font-semibold text-ink-800 active:scale-[0.99]"
              >
                继续训练
              </button>
              <button
                type="button"
                onClick={handleDiscardAndExit}
                className="w-full rounded-2xl px-4 py-2 text-[12.5px] font-medium text-danger active:scale-[0.99]"
              >
                放弃本次并退出
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Layout>
  );
}

export default LiveTrainingPage;
