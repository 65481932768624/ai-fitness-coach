/**
 * PoseEngine —— 主循环编排器（纯 TS，零 React 依赖）。
 *
 * 用 requestAnimationFrame 自跑，串联：
 * PoseDetector → LandmarkSmoother → ConfidenceGate → RepCounter / RuleEngine
 * → ScoringEngine → FeedbackManager → CanvasRenderer
 *
 * 主循环内任何环节异常都会被捕获并降级为「跳过本帧」，绝不抛出未捕获异常。
 */

import { PASS_SCORE, TARGET_FRAME_INTERVAL_MS } from '../constants/config';
import type { ExerciseConfig, RepCounterState } from '../types/exercise';
import { hasValidWorldLandmarks, type Landmark } from '../types/pose';
import type {
  FrameSnapshot,
  FrameSnapshotCallback,
  FramingStatus,
  HoldSample,
  RepRecord,
  RuleViolation,
  SessionSummary,
} from '../types/training';
import { generateId } from '../utils/format';
import { triggerHaptic } from '../utils/mobileFeedback';
import { calcJointAngle, getVideoAspectRatio, setVideoAspectRatio } from './angleCalculator';
import { detectCameraView } from './pose3d';
import { CanvasRenderer } from './canvasRenderer';
import { CoachingManager } from './coachingManager';
import { ConfidenceGate } from './confidenceGate';
import { FeedbackManager } from './feedbackManager';
import { PoseDetector } from './poseDetector';
import { RepCounter } from './repCounter';
import { RuleEngine } from './ruleEngine';
import { inferTempoConfig, TempoMonitor } from './tempoMonitor';
import { inferShapeConfig, pickDominantTriple, ShapeMonitor } from './shapeMonitor';
import { SwayMonitor } from './swayMonitor';
import { ShrugMonitor } from './shrugMonitor';
import { CalibrationEngine, applyCalibration } from './calibrationEngine';
import { categorize, CATEGORY_META, sortByPriority, summarize } from './errorTaxonomy';
import { decideCue, inferFatigue, inferPhase, CueTracker } from './cueSelector';
import { RepBuffer } from './repAnalyzer';
import { judgeRep, JudgeScheduler } from './llmJudge';
import type { JudgeConfig, JudgeResult } from './llmJudge';
import type { CategorizedViolation } from './errorTaxonomy';
import { ScoringEngine } from './scoringEngine';
import { OneEuroLandmarkSmoother } from './smoother';
import {
  extractFrameFeature,
  PRIORITY_FIVE_IDS,
  resampleSequence,
  type RepSampleRecord,
} from './featureExtractor';
import { DtwFormEvaluator } from './dtwEvaluator';
import { FormModelClassifier } from './modelClassifier';
import { KeyframeCapturer } from './keyframeCapturer';
import { RepQualityAnalyzer } from './repQualityAnalyzer';

/** 引擎运行状态 */
type EngineStatus = 'idle' | 'running' | 'paused' | 'stopped';

export class PoseEngine {
  private detector: PoseDetector;
  private smoother2D: OneEuroLandmarkSmoother;
  private smoother3D: OneEuroLandmarkSmoother;
  private gate: ConfidenceGate;
  private ruleEngine: RuleEngine | null = null;
  private repCounter: RepCounter | null = null;
  private scoring: ScoringEngine | null = null;
  private feedback: FeedbackManager;
  private coaching: CoachingManager;
  private tempo: TempoMonitor | null = null;
  private shape: ShapeMonitor | null = null;
  /**
   * 摇晃检测。与 ShapeMonitor 分工不同：
   * ShapeMonitor 看主导关节的运动曲线抖不抖，
   * SwayMonitor 看躯干有没有左右来回晃 —— 后者不在任何三点夹角里体现，
   * 所以必须单独一个监控器。
   */
  private readonly sway = new SwayMonitor({
    repeatCooldownFrames: 90,
    useGlobalAspectRatio: true,
  });
  /**
   * 耸肩检测（增强双条件抗点头误报版）。
   */
  private readonly shrug = new ShrugMonitor();
  /** 5 动作折返半程 + 周期综合质量评估器 */
  private readonly repQuality = new RepQualityAnalyzer();
  /**
   * 摇晃/耸肩的待播报违规。
   */
  private pendingPostureViolations: RuleViolation[] = [];
  /** 最近一次屏幕上应保持可见的反馈文案及时间（防止 33ms 后闪退） */
  private stickyFeedbackText: string | null = null;
  private stickyFeedbackUntilMs = 0;
  /** 同一 ruleId 在 cueTracker 侧的 6 秒冷却记录（防止 0.1 秒耗尽 3 次额度） */
  private cueLastSpokenAtMs = new Map<string, number>();

  /*
   * ============ C 方案：自校准 / 分类 / 话术 ============
   */
  private calibration = new CalibrationEngine();
  private calibrationApplied = false;
  private readonly cueTracker = new CueTracker();
  private lastSummary: import('./errorTaxonomy').ErrorSummary | null = null;
  /** 是否启用自校准（可由设置关闭） */
  private calibrationEnabled = true;

  /*
   * ============ L1 端侧模型 + L2 VLM 关键帧 ============
   */
  private readonly dtwEvaluator = new DtwFormEvaluator();
  private readonly modelClassifier = new FormModelClassifier();
  private readonly keyframeCapturer = new KeyframeCapturer();
  private repFeatureFrames: Float32Array[] = [];
  /** 仅保留最近 2 帧起始位缓冲，防止组间静止等待拉偏 32 帧 DTW 轨迹 */
  private topFeatureRing: Float32Array[] = [];
  private inActiveRepTrace = false;
  private lastDtwScore: number | undefined = undefined;
  private lastMlAlerts: string[] = [];
  private recordedSamples: RepSampleRecord[] = [];
  private isCoreFive = false;

  /*
   * ============ L2 层：大模型实时判定 ============
   */
  private repBuffer: RepBuffer | null = null;
  private judgeScheduler = new JudgeScheduler();
  private judgeConfig: JudgeConfig | null = null;
  /** 最近一次大模型判定结果 */
  private lastJudge: JudgeResult | null = null;
  /** 大模型判定回调（供 UI 展示） */
  private judgeCallback: ((r: JudgeResult) => void) | null = null;
  /** 是否正在等大模型返回 */
  private judgeInFlight = false;
  /** 形态监控用的主导关节三点，初始化时从规则推断 */
  private shapeTriple: { a: number; b: number; c: number } | null = null;
  private renderer: CanvasRenderer;

  private config: ExerciseConfig | null = null;
  private video: HTMLVideoElement | null = null;
  /** 上一次同步给角度计算的宽高比，避免每帧重复写入 */
  private lastAspectRatio = 0;

  private rafId = 0;
  private status: EngineStatus = 'idle';
  private frameCallback: FrameSnapshotCallback | null = null;
  private lastFrameTs = 0;

  // 会话统计
  private startedAtMs = 0;
  private startedAtIso = '';
  private repRecords: RepRecord[] = [];
  private holdSamples: HoldSample[] = [];
  private accumulatedViolations: RuleViolation[] = [];
  private currentRepViolations: RuleViolation[] = [];
  private lastRepEndMs = 0;
  private holdElapsedMs = 0;
  private lastHoldSampleMs = 0;
  private lastSnapshot: FrameSnapshot = PoseEngine.emptySnapshot();
  private stoppedSummary: SessionSummary | null = null;
  private lastErrorFeedbackAtMs = -Infinity;

  // 暂停累计：暂停时间不计入训练时长（否则挂机 10 分钟会污染记录）
  private pausedTotalMs = 0;
  private pausedAtMs = 0;

  constructor() {
    this.detector = new PoseDetector();
    this.smoother2D = new OneEuroLandmarkSmoother({ minCutoff: 1.2, beta: 0.02 });
    this.smoother3D = new OneEuroLandmarkSmoother({ minCutoff: 1.4, beta: 0.03 });
    this.gate = new ConfidenceGate();
    this.feedback = new FeedbackManager();
    this.coaching = new CoachingManager();
    this.renderer = new CanvasRenderer();
  }

  /** 空快照工厂 */
  private static emptySnapshot(): FrameSnapshot {
    return {
      detected: false,
      phase: '',
      repCount: 0,
      currentScore: 0,
      lastFeedback: null,
      violations: [],
    };
  }

  /**
   * 初始化引擎。
   * @param video 视频元素
   * @param canvas 叠加 canvas
   * @param config 动作配置
   * @param modelPath 模型路径（本地或 CDN）
   */
  async init(
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    config: ExerciseConfig,
    modelPath: string,
  ): Promise<void> {
    this.config = config;
    this.video = video;

    // 更新全局宽高比，保证角度计算准确。
    // 若此刻元数据还没就绪（videoWidth 为 0），留给 syncAspectRatio() 在
    // 后续帧里补上，不要在这里用默认值蒙一个。
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      const ratio = video.videoWidth / video.videoHeight;
      this.lastAspectRatio = ratio;
      setVideoAspectRatio(ratio);
    } else {
      this.lastAspectRatio = 0;
    }

    this.renderer.attach(canvas);
    this.smoother2D.reset();
    this.smoother3D.reset();
    this.feedback.reset();
    this.isCoreFive = PRIORITY_FIVE_IDS.has(config.id);

    const side = config.side ?? 'auto';
    this.ruleEngine = new RuleEngine(config, this.gate, side);
    // 传入 rules 启用权重扣分：越重要的规则错了扣得越多
    this.scoring = new ScoringEngine(config.scoring, config.rules);
    this.repCounter = config.mode === 'reps' && config.repCounter
      ? new RepCounter(config.repCounter, this.gate, side)
      : null;
    /*
     * 节奏监控：角度规则抓不到「甩、弹、失控」，只有时间维度能抓。
     * 只在计次动作里启用，静态动作没有节奏概念。
     */
    this.tempo = config.mode === 'reps'
      ? new TempoMonitor(inferTempoConfig(config.repCounter?.minRepIntervalMs))
      : null;
    /*
     * 形态监控：角度规则只看单帧是否合规，抓不到「抖、半程、卡住」——
     * 这三类错误的单帧角度可能全程合法，错的是整条曲线的形状。
     * 主导关节从规则里自动挑（区间最宽的三点规则）。
     */
    const dominant = pickDominantTriple(config.rules);
    this.shapeTriple = dominant && 'c' in dominant ? dominant : null;
    this.shape = this.shapeTriple ? new ShapeMonitor(inferShapeConfig()) : null;

    // 为 5 个核心动作预先尝试异步加载端侧轻量神经网络权重（若无权重文件则静默用 DTW + 3D 规则）
    if (this.isCoreFive) {
      const baseUrl =
        (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
      void this.modelClassifier.tryLoad(config.id, baseUrl);
    }

    this.resetSessionStats();
    await this.detector.init(modelPath);
  }

  /** 重置会话统计 */
  private resetSessionStats(): void {
    this.repRecords = [];
    this.holdSamples = [];
    this.accumulatedViolations = [];
    this.currentRepViolations = [];
    this.lastRepEndMs = 0;
    this.holdElapsedMs = 0;
    this.lastHoldSampleMs = 0;
    this.stoppedSummary = null;
    this.lastErrorFeedbackAtMs = -Infinity;
    this.lastSnapshot = PoseEngine.emptySnapshot();
    this.repCounter?.reset();
    this.coaching.reset();
    this.tempo?.reset();
    this.shape?.reset();
    this.sway.reset();
    this.repBuffer?.reset();
    this.judgeScheduler.reset();
    this.lastJudge = null;
    this.shrug.reset();
    this.repQuality.reset();
    this.ruleEngine?.resetDirection();
    this.calibration.reset();
    this.calibrationApplied = false;
    this.repFeatureFrames = [];
    this.topFeatureRing = [];
    this.inActiveRepTrace = false;
    this.keyframeCapturer.reset();
    this.lastDtwScore = undefined;
    this.lastMlAlerts = [];
    this.recordedSamples = [];
    this.pendingPostureViolations = [];
    this.stickyFeedbackText = null;
    this.stickyFeedbackUntilMs = 0;
    this.cueTracker.reset();
    this.cueLastSpokenAtMs.clear();
  }

  /**
   * 注册帧回调（供 React Hook 消费）。
   */
  onFrame(cb: FrameSnapshotCallback): void {
    this.frameCallback = cb;
  }

  /** 获取最近一次快照 */
  getSnapshot(): FrameSnapshot {
    return this.lastSnapshot;
  }

  /**
   * 开始主循环并播报入场提示。
   */
  start(): void {
    if (this.status === 'running') {
      return;
    }
    this.startedAtMs = performance.now();
    this.pausedTotalMs = 0;
    this.pausedAtMs = 0;
    this.lastFrameTs = 0;
    this.lastHoldSampleMs = this.startedAtMs;
    this.startedAtIso = new Date().toISOString();
    this.status = 'running';

    // 入场先预解码本动作相关语音包，再讲准备信息并启动周期性动作要领
    if (this.config) {
      const preloadTexts: string[] = [];
      for (const r of this.config.rules) {
        if (r.messageLow) preloadTexts.push(r.messageLow);
        if (r.messageHigh) preloadTexts.push(r.messageHigh);
        if (r.tempo?.message) preloadTexts.push(r.tempo.message);
      }
      for (const c of this.config.guidance?.coachingCues ?? []) {
        preloadTexts.push(`动作要领：${c}`);
      }
      this.feedback.preloadForTexts(preloadTexts);

      const setup = this.config.guidance?.setupCues[0];
      const intro = this.config.mode === 'hold'
        ? `${this.config.name}开始，坚持住`
        : `开始${this.config.name}`;
      this.feedback.forceSpeak(setup ? `${intro}。${setup}` : intro, this.startedAtMs, 'status');
      this.coaching.start(this.startedAtMs);
    }

    this.loop();
  }

  /** 暂停主循环 */
  pause(): void {
    if (this.status !== 'running') {
      return;
    }
    this.status = 'paused';
    this.pausedAtMs = performance.now();
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.feedback.speak('已暂停', performance.now(), 'status');
    this.coaching.pause();
  }

  /** 恢复主循环 */
  resume(): void {
    if (this.status !== 'paused') {
      return;
    }
    this.status = 'running';
    this.lastFrameTs = 0;
    if (this.pausedAtMs > 0) {
      this.pausedTotalMs += performance.now() - this.pausedAtMs;
      this.pausedAtMs = 0;
    }
    this.feedback.speak('继续加油', performance.now(), 'status');
    this.coaching.resume(performance.now());
    this.loop();
  }

  /**
   * 停止并返回会话汇总（幂等）。
   */
  stop(): SessionSummary {
    if (this.stoppedSummary) {
      return this.stoppedSummary;
    }
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.status = 'stopped';
    const summary = this.buildSummary();
    this.stoppedSummary = summary;
    this.feedback.reset();
    return summary;
  }

  /** 释放资源 */
  destroy(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.status = 'stopped';
    this.detector.close();
    this.renderer.detach();
    this.feedback.reset();
    this.video = null;
  }

  /** 语音开关透传 */
  setSpeechEnabled(enabled: boolean): void {
    this.feedback.setEnabled(enabled);
  }

  /** 语音音量透传 */
  setSpeechVolume(volume: number): void {
    this.feedback.setVolume(volume);
  }

  /** 动作要领播报间隔（ms）透传 */
  setCoachingInterval(ms: number): void {
    this.coaching.setInterval(ms);
  }

  /** 解锁移动端音频上下文并预热高频语音包 */
  unlockAudio(): void {
    this.feedback.unlockAudio();
  }

  /** 播报机位就绪提示音与预录语音 */
  announceFramingReady(): void {
    const now = performance.now();
    this.feedback.playTone('ready');
    triggerHaptic('ready');
    this.feedback.forceSpeak('机位已就绪，开始训练', now, 'status');
  }

  /** 重播上一条提示 */
  replayLastFeedback(): boolean {
    return this.feedback.replayLast(performance.now());
  }

  /** 主循环 */
  private loop = (): void => {
    if (this.status !== 'running') {
      return;
    }
    const now = performance.now();

    // 帧率上限控制
    if (now - this.lastFrameTs < TARGET_FRAME_INTERVAL_MS) {
      this.rafId = requestAnimationFrame(this.loop);
      return;
    }
    this.lastFrameTs = now;

    try {
      this.processFrame(now);
    } catch (error) {
      console.warn('[PoseEngine] 帧处理异常，跳过本帧', error);
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  /**
   * 校验并同步视频宽高比。
   *
   * videoWidth 在元数据就绪前是 0，切换摄像头时也会短暂变化，
   * 所以不能只在 init() 里读一次。这里每帧比对，只在真正变化时写入，
   * 避免无意义的全局赋值。
   */
  private syncAspectRatio(): void {
    const video = this.video;
    if (!video) {
      return;
    }
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w <= 0 || h <= 0) {
      return;
    }
    const ratio = w / h;
    if (Math.abs(ratio - this.lastAspectRatio) < 1e-3) {
      return;
    }
    this.lastAspectRatio = ratio;
    setVideoAspectRatio(ratio);
  }

  /** 处理单帧 */
  private processFrame(now: number): void {
    if (!this.video || !this.config) {
      return;
    }

    /*
     * 宽高比必须在每帧校验，不能只在 init() 时读一次。
     *
     * 原因：init() 可能在 video 元数据就绪前就被调用（videoWidth 为 0），
     * 那时会退回默认的 16/9。而手机前置摄像头常见是 4:3，
     * 用错比例会让 vAngle（躯干前倾）出现 5–8° 的系统性偏差，
     * 切换摄像头后也不会自动纠正。这里每帧比对，变了就更新。
     */
    this.syncAspectRatio();

    const result = this.detector.detect(this.video, now);

    if (!result.detected || !this.gate.isBodyDetected(result.landmarks)) {
      this.renderer.clear();
      this.emitSnapshot({
        ...PoseEngine.emptySnapshot(),
        phase: this.repCounter?.getPhaseLabel() ?? '',
        repCount: this.repCounter?.getCount() ?? 0,
        holdElapsedMs: this.config.mode === 'hold' ? this.holdElapsedMs : undefined,
      });
      return;
    }

    const smoothed2D = this.smoother2D.smooth(result.landmarks, now, { is3D: false });
    const rawWorld = hasValidWorldLandmarks(result.worldLandmarks)
      ? result.worldLandmarks
      : undefined;
    const smoothed3D = rawWorld
      ? this.smoother3D.smooth(rawWorld, now, { is3D: true })
      : undefined;

    /*
     * 摇晃/耸肩检测必须用**未平滑**的原始关键点。
     */
    this.pushPostureMonitors(result.landmarks, now, rawWorld);

    if (this.config.mode === 'reps') {
      this.processRepFrame(smoothed2D, now, smoothed3D);
    } else {
      this.processHoldFrame(smoothed2D, now, smoothed3D);
    }
  }

  /**
   * 摇晃与双条件耸肩检测。必须传入**未平滑**的原始关键点。
   */
  private pushPostureMonitors(raw: Landmark[], now: number, rawWorld?: Landmark[]): void {
    const exId = this.config?.id;
    const swayVerdict = this.sway.push(raw, {
      exerciseId: exId,
      worldLandmarks: rawWorld,
      timestampMs: now,
    });
    if (swayVerdict) {
      this.feedback.playTone('fault');
      triggerHaptic('fault');
      this.pendingPostureViolations.push({
        ruleId: 'sway',
        label: '身体摇晃',
        severity: 'error',
        message: swayVerdict.message,
        actualAngle: Math.round(Math.max(swayVerdict.offset, swayVerdict.amplitude)),
        targetRange: [0, 12],
        timestampMs: now,
      });
    }

    const shrugVerdict = this.shrug.pushEnhanced(raw, {
      exerciseId: exId,
      phase: this.repCounter?.getPhase(),
      aspectRatio: getVideoAspectRatio(),
      timestampMs: now,
      repeatCooldownMs: 2400,
    });
    if (shrugVerdict) {
      this.feedback.playTone('fault');
      triggerHaptic('fault');
      this.pendingPostureViolations.push({
        ruleId: 'shrug',
        label: '耸肩借力',
        severity: 'error',
        message: shrugVerdict.message,
        actualAngle: Math.abs(shrugVerdict.deltaL),
        targetRange: [0, 15],
        timestampMs: now,
      });
    }
  }

  /** reps 模式单帧处理 */
  private processRepFrame(
    landmarks: Landmark[],
    now: number,
    worldLandmarks?: Landmark[],
  ): void {
    if (!this.repCounter || !this.ruleEngine || !this.scoring || !this.config) {
      return;
    }

    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;

    /*
     * 形态监控：每帧喂一次主导关节角度（使用宽高比校正后的 2D 关键点，实测与真实角度一致）。
     */
    if (this.shape && this.shapeTriple) {
      const angle = calcJointAngle(landmarks, this.shapeTriple);
      const shapeVerdict = this.shape.push(angle);
      if (shapeVerdict) {
        this.speakAndStick(shapeVerdict.message, now);
      }
    }

    const state: RepCounterState = this.repCounter.update(landmarks, now, validWorld);
    const violations = this.ruleEngine.evaluate(landmarks, state.phase, now, validWorld);

    // 5 动作折返半程 & 周期质量评估（捕捉不停顿 400ms 就折返的半程错误）
    const cycleAssess = this.isCoreFive
      ? this.repQuality.push(this.config.id, landmarks, now)
      : null;
    if (cycleAssess && cycleAssess.issues.length > 0) {
      for (const issue of cycleAssess.issues) {
        violations.push({
          ruleId: issue.ruleId,
          label: issue.label,
          severity: issue.severity,
          message: issue.message,
          actualAngle: issue.actualValue,
          targetRange: issue.targetRange,
          timestampMs: now,
        });
      }
    }

    /*
     * 修复自校准采样：必须在每帧采集全程范围值，
     * 以前只在 repJustCompleted（顶点那一帧）采一次，根本学不到最低点分布。
     */
    if (this.calibrationEnabled && this.calibration.isCalibrating()) {
      for (const m of this.ruleEngine.getLastMeasurements()) {
        this.calibration.observe(m.ruleId, m.value);
      }
    }

    // 5 个核心动作：收集 L1 端侧模型时序特征帧（剔除起始位静止等待帧，保证与模板严格对齐） + VLM 关键帧拼图缩略图
    if (this.isCoreFive) {
      const feat = extractFrameFeature(landmarks, validWorld);
      if (state.phase === 'top') {
        if (this.inActiveRepTrace && state.repJustCompleted) {
          this.repFeatureFrames.push(feat);
        } else if (this.inActiveRepTrace) {
          // 折返未计次：清空缓冲等待下一次真正发力
          this.repFeatureFrames = [];
          this.inActiveRepTrace = false;
        }
        this.topFeatureRing.push(feat);
        if (this.topFeatureRing.length > 2) {
          this.topFeatureRing.shift();
        }
      } else {
        if (!this.inActiveRepTrace) {
          this.inActiveRepTrace = true;
          this.repFeatureFrames = [...this.topFeatureRing];
        }
        this.repFeatureFrames.push(feat);
        if (this.repFeatureFrames.length > 180) {
          this.repFeatureFrames.shift();
        }
      }
      if (this.video && this.judgeConfig) {
        this.keyframeCapturer.capture(this.video, now);
      }
    }

    /*
     * 推入轨迹缓冲：给大模型准备数据（优先带 3D worldLandmarks）。
     */
    if (this.repBuffer) {
      this.repBuffer.push(landmarks, now, validWorld);
    }

    /*
     * 合并本帧由 pushPostureMonitors 产生的摇晃/耸肩违规。
     * 它们必须进 violations 数组，否则：
     *   - 界面文字区（读 lastFeedback）看不到
     *   - 语音依赖 speechSynthesis，静音时不响
     */
    if (this.pendingPostureViolations.length > 0) {
      violations.push(...this.pendingPostureViolations);
      this.pendingPostureViolations = [];
    }

    /*
     * ============ 分类 + 话术冷却过滤（前 3 次动作绝不静默错误） ============
     */
    const categorized: CategorizedViolation[] = violations.map((v) => {
      const category = categorize(v.ruleId);
      return {
        ruleId: v.ruleId,
        category,
        meta: CATEGORY_META[category],
        message: v.message,
        timestampMs: v.timestampMs,
      };
    });

    // 话术过滤：仅做优先级排序与冷却控制，绝不在校准期或热身期静音摇晃/耸肩/半程错误
    const cueCtx = this.cueTracker.observe(categorized.map((v) => v.ruleId));
    const phase = inferPhase(Math.max(3, state.repCount), 10);
    const fatigue = inferFatigue(
      state.repCount,
      10,
      this.currentRepViolations.length,
      Math.max(1, state.repCount),
    );
    const speakable = categorized.filter((v) => {
      // 摇晃、耸肩与半程质量违规由各自周期/冷却门控，不二次静音
      if (v.ruleId === 'sway' || v.ruleId === 'shrug' || cycleAssess?.issues.some((i) => i.ruleId === v.ruleId)) {
        return true;
      }
      const info = cueCtx.get(v.ruleId);
      const lastSpoken = this.cueLastSpokenAtMs.get(v.ruleId) ?? -Infinity;
      // 6 秒冷却期内不再重复刷同一条，防止 0.1 秒内把 3 次额度耗尽
      if (now - lastSpoken < 6000) {
        return false;
      }
      const decision = decideCue({
        repIndex: Math.max(3, state.repCount),
        totalReps: 10,
        timesSaid: (info?.timesSaid ?? 0) % 3,
        consecutiveCount: info?.consecutiveCount ?? 1,
        fatigue,
        phase,
        category: v.category,
      });
      return decision.shouldSpeak;
    });

    // 按优先级排序：安全类永远排最前，决定先说什么
    const ordered = sortByPriority(speakable);
    const orderedViolations: RuleViolation[] = ordered
      .map((c) => violations.find((v) => v.ruleId === c.ruleId))
      .filter((v): v is RuleViolation => v !== undefined);

    // 累计本次 rep 的违规（去重：每规则每 rep 只记一次）
    for (const v of violations) {
      if (!this.currentRepViolations.some((x) => x.ruleId === v.ruleId)) {
        this.currentRepViolations.push(v);
      }
    }

    let currentScore = this.lastSnapshot.currentScore;

    // 完成一次 rep
    if (state.repJustCompleted) {
      const durationMs =
        this.lastRepEndMs > 0 ? now - this.lastRepEndMs : now - this.startedAtMs;

      // 5 个核心动作：运行 L1 端侧 3D DTW 与轻量 CNN 判错模型
      let dtwRes: ReturnType<DtwFormEvaluator['evaluate']> = null;
      let mlRes: ReturnType<FormModelClassifier['evaluateSync']> = null;
      let resampledTensor: Float32Array | null = null;
      if (this.isCoreFive && this.repFeatureFrames.length >= 8) {
        resampledTensor = resampleSequence(this.repFeatureFrames);
        dtwRes = this.dtwEvaluator.evaluate(this.config.id, resampledTensor);
        mlRes = this.modelClassifier.evaluateSync(this.config.id, resampledTensor);
        if (dtwRes) {
          this.lastDtwScore = dtwRes.similarityScore;
        }
        if (mlRes && mlRes.faults.length > 0) {
          this.lastMlAlerts = mlRes.faults.slice(0, 2).map((f) => f.label);
          // 把高置信度端侧模型警报融入本次 rep 违规与语音纠错
          const topFault = mlRes.faults[0];
          if (!this.currentRepViolations.some((x) => x.ruleId === topFault.id)) {
            const mlViolation: RuleViolation = {
              ruleId: topFault.id,
              label: topFault.label,
              severity: topFault.severity,
              message: topFault.advice,
              actualAngle: Math.round(topFault.prob * 100),
              targetRange: [0, 65],
              timestampMs: now,
            };
            this.currentRepViolations.push(mlViolation);
            this.speakAndStick(topFault.advice, now);
          }
        } else {
          this.lastMlAlerts = [];
          if (dtwRes?.advice && this.currentRepViolations.length === 0) {
            this.speakAndStick(dtwRes.advice, now);
          }
        }
      }
      this.repFeatureFrames = [];
      this.inActiveRepTrace = false;

      let score = this.scoring.scoreRep(this.currentRepViolations);
      // 若规则与模型都没报具体错，但 DTW 匹配度偏低，适当柔和融合 DTW 评分
      if (dtwRes && this.currentRepViolations.length === 0 && dtwRes.similarityScore < 80) {
        score = Math.round(score * 0.65 + dtwRes.similarityScore * 0.35);
      }

      const record: RepRecord = {
        index: state.repCount,
        score,
        pass: score >= PASS_SCORE,
        violations: [...this.currentRepViolations],
        durationMs,
        timestampMs: now,
      };
      this.repRecords.push(record);
      this.accumulatedViolations.push(...this.currentRepViolations);
      this.currentRepViolations = [];
      this.lastRepEndMs = now;

      // 计次轻音效 + 手机触觉反馈
      this.feedback.playTone('rep');
      triggerHaptic('rep');

      /*
       * 喂校准器并自动应用：前 3 次完成时生成个人校准档案并更新规则区间。
       */
      if (this.calibrationEnabled) {
        this.calibration.countRep();
        if (!this.calibrationApplied && this.calibration.canFinalize()) {
          const profile = this.calibration.finish(
            this.config.id,
            this.config.side === 'right' ? 'right' : 'left',
          );
          const adjusted = applyCalibration(this.config.rules, profile);
          this.ruleEngine.setRules(adjusted);
          this.calibrationApplied = true;
        }
      }
      currentScore = score;

      /*
       * 节奏判定
       */
      const tempoVerdict = this.tempo?.record(durationMs);
      if (tempoVerdict) {
        this.speakAndStick(tempoVerdict.message, now);
      }

      // 缓存结构化 3D 动作样本（供导出后训练/微调端侧模型）
      let sampleIdx = -1;
      if (this.isCoreFive && resampledTensor) {
        const rec: RepSampleRecord = {
          exerciseId: this.config.id,
          timestamp: Date.now(),
          coordinateSpace: validWorld ? '3d' : '2d',
          durationMs: Math.round(durationMs),
          tensor: Array.from(resampledTensor, (v) => Math.round(v * 10000) / 10000),
          ruleFlags: record.violations.map((v) => ({
            ruleId: v.ruleId,
            label: v.label,
            message: v.message,
          })),
          dtwScore: dtwRes?.similarityScore,
        };
        this.recordedSamples.push(rec);
        if (this.recordedSamples.length > 50) {
          this.recordedSamples.shift();
        }
        sampleIdx = this.recordedSamples.length - 1;
      }

      /*
       * ============ L2：大模型判定（支持 VLM 2×2 关键帧拼图） ============
       */
      this.triggerJudge(
        state.repCount,
        record.violations,
        dtwRes ?? undefined,
        mlRes?.faults,
        sampleIdx,
      );
    }

    // 语音反馈：只播报通过话术过滤后的（按优先级排序），并且**真正播报成功才 markSaid**
    const spoken = this.feedback.submit(orderedViolations, now);
    if (spoken && orderedViolations.length > 0) {
      this.lastErrorFeedbackAtMs = now;
      const topRuleId = orderedViolations[0].ruleId;
      this.cueTracker.markSaid(topRuleId);
      this.cueLastSpokenAtMs.set(topRuleId, now);
      this.stickyFeedbackText = spoken;
      this.stickyFeedbackUntilMs = now + 2800;
    } else if (orderedViolations.length > 0 && !this.stickyFeedbackText) {
      // 即使语音去重静音了，屏幕文案也要可见
      this.stickyFeedbackText = orderedViolations[0].message;
      this.stickyFeedbackUntilMs = now + 2400;
    }
    const coached = this.deliverCoaching(spoken, now);
    const feedbackText = spoken ?? coached;
    if (feedbackText && !spoken) {
      this.stickyFeedbackText = feedbackText;
      this.stickyFeedbackUntilMs = now + 2400;
    }

    // 屏幕提示停留 2.8 秒，防止 33ms 闪退导致 200ms 节流 HUD 根本看不到提示
    if (this.stickyFeedbackText && now > this.stickyFeedbackUntilMs && violations.length === 0) {
      this.stickyFeedbackText = null;
    }
    const displayFeedback = feedbackText ?? (now <= this.stickyFeedbackUntilMs ? this.stickyFeedbackText : null);

    // 绘制（传入真实视频流分辨率与 cover 模式，保证手机竖屏骨架与人体像素级对齐）
    // 画布仍然画出所有违规（用户要看到全部问题），只是语音有取舍
    const videoInfo =
      this.video && this.video.videoWidth > 0 && this.video.videoHeight > 0
        ? {
            videoWidth: this.video.videoWidth,
            videoHeight: this.video.videoHeight,
            fitMode: 'cover' as const,
          }
        : undefined;
    this.renderer.render(landmarks, violations, this.config, videoInfo);

    this.emitSnapshot({
      detected: true,
      phase: state.phaseLabel,
      repCount: state.repCount,
      currentScore,
      lastFeedback: displayFeedback,
      violations,
      is3D: Boolean(validWorld),
      dtwScore: this.lastDtwScore,
      mlAlerts: this.lastMlAlerts.length > 0 ? [...this.lastMlAlerts] : undefined,
      framing: computeFramingStatus(landmarks, getVideoAspectRatio()),
    });
  }

  /** hold 模式单帧处理 */
  private processHoldFrame(
    landmarks: Landmark[],
    now: number,
    worldLandmarks?: Landmark[],
  ): void {
    if (!this.ruleEngine || !this.config) {
      return;
    }
    const validWorld = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;
    const hold = this.config.hold;
    const sampleInterval = hold ? hold.sampleIntervalMs : 500;

    // 累计保持时长
    this.holdElapsedMs = now - this.startedAtMs;

    let violations = this.ruleEngine.evaluateAll(landmarks, now, validWorld);

    /*
     * 合并摇晃/耸肩违规。
     * 之前这里漏了 —— 只有 processRepFrame 消费 pendingPostureViolations，
     * 所以 hold 模式（平板支撑等）下这两个检测器跑了但结果被丢弃。
     */
    if (this.pendingPostureViolations.length > 0) {
      violations = violations.concat(this.pendingPostureViolations);
      this.pendingPostureViolations = [];
    }

    let passRate = this.computePassRate();

    if (now - this.lastHoldSampleMs >= sampleInterval) {
      this.lastHoldSampleMs = now;
      const pass = violations.length === 0;
      this.holdSamples.push({ timestampMs: now, pass, violations: [...violations] });
      this.accumulatedViolations.push(...violations);
      passRate = this.computePassRate();
    }

    const spoken = this.feedback.submit(violations, now);
    if (violations.length > 0) {
      this.lastErrorFeedbackAtMs = now;
    }
    const coached = this.deliverCoaching(spoken, now);
    const feedbackText = spoken ?? coached;
    const holdVideoInfo =
      this.video && this.video.videoWidth > 0 && this.video.videoHeight > 0
        ? {
            videoWidth: this.video.videoWidth,
            videoHeight: this.video.videoHeight,
            fitMode: 'cover' as const,
          }
        : undefined;
    this.renderer.render(landmarks, violations, this.config, holdVideoInfo);

    this.emitSnapshot({
      detected: true,
      phase: this.config.mode === 'cardio' ? '计时中' : '保持中',
      repCount: 0,
      currentScore: this.scoring ? this.scoring.scoreHold(passRate) : 0,
      holdElapsedMs: this.holdElapsedMs,
      passRate,
      lastFeedback: feedbackText ?? this.lastSnapshot.lastFeedback,
      violations,
    });
  }

  /** 播报并保持屏幕显示 2.8 秒（供周期质量、DTW、VLM 共用） */
  private speakAndStick(text: string, now: number): void {
    this.feedback.speak(text, now, 'fault');
    this.stickyFeedbackText = text;
    this.stickyFeedbackUntilMs = now + 2800;
  }

  /** 投递一条周期性动作要领（沉肩/挺胸/呼吸等）。 */
  private deliverCoaching(errorSpoken: string | null, now: number): string | null {
    const cues = this.config?.guidance?.coachingCues ?? [];
    if (cues.length === 0 || errorSpoken) {
      return null;
    }
    const tick = this.coaching.tick(now, cues, this.lastErrorFeedbackAtMs);
    if (!tick) {
      return null;
    }
    return this.feedback.speak(tick.text, now, 'coaching') ? tick.text : null;
  }

  /** 计算 hold 模式达标率 */
  private computePassRate(): number {
    if (this.holdSamples.length === 0) {
      return 1;
    }
    const passCount = this.holdSamples.filter((s) => s.pass).length;
    return passCount / this.holdSamples.length;
  }

  /** 发出快照（Hook 侧负责节流） */
  private emitSnapshot(snapshot: FrameSnapshot): void {
    this.lastSnapshot = snapshot;
    if (this.frameCallback) {
      try {
        this.frameCallback(snapshot);
      } catch (error) {
        console.warn('[PoseEngine] 帧回调异常', error);
      }
    }
  }

  /** 汇总会话结果 */
  private buildSummary(): SessionSummary {
    const config = this.config;
    const endedAtMs = performance.now();
    const endedAtIso = new Date().toISOString();
    // 暂停中的时段不计入时长：以「进入暂停的时刻」作为有效结束点
    const activeEndMs =
      this.status === 'paused' && this.pausedAtMs > 0 ? this.pausedAtMs : endedAtMs;
    const durationMs = Math.max(0, activeEndMs - this.startedAtMs - this.pausedTotalMs);

    const topIssues = this.buildTopIssues();

    /*
     * 生成归因结论：告诉用户「这次主要是哪类问题」，
     * 而不是罗列 8 条零散的错误。
     */
    this.lastSummary = summarize(
      this.accumulatedViolations.map((v) => {
        const category = categorize(v.ruleId);
        return {
          ruleId: v.ruleId,
          category,
          meta: CATEGORY_META[category],
          message: v.message,
          timestampMs: v.timestampMs,
        };
      }),
    );

    if (!config) {
      return {
        sessionId: generateId(),
        exerciseId: 'squat',
        exerciseName: '未知动作',
        startedAt: this.startedAtIso || endedAtIso,
        endedAt: endedAtIso,
        durationMs,
        mode: 'reps',
        totalReps: 0,
        passReps: 0,
        avgScore: 0,
        topIssues,
        errorVerdict: this.lastSummary?.verdict,
        categoryBreakdown: this.lastSummary?.byCategory as unknown as Record<string, number>,
      };
    }

    if (config.mode !== 'reps') {
      const passRate = this.computePassRate();
      const avgScore = this.scoring ? this.scoring.scoreHold(passRate) : 0;
      return {
        sessionId: generateId(),
        exerciseId: config.id,
        exerciseName: config.name,
        startedAt: this.startedAtIso || endedAtIso,
        endedAt: endedAtIso,
        durationMs,
        mode: config.mode === 'cardio' ? 'cardio' : 'hold',
        totalReps: 0,
        passReps: 0,
        avgScore,
        holdDurationMs: this.holdElapsedMs,
        passRate,
        topIssues,
        errorVerdict: this.lastSummary?.verdict,
        categoryBreakdown: this.lastSummary?.byCategory as unknown as Record<string, number>,
      };
    }

    const totalReps = this.repRecords.length;
    const passReps = this.repRecords.filter((r) => r.pass).length;
    const avgScore =
      totalReps > 0
        ? Math.round(this.repRecords.reduce((sum, r) => sum + r.score, 0) / totalReps)
        : 0;

    return {
      sessionId: generateId(),
      exerciseId: config.id,
      exerciseName: config.name,
      startedAt: this.startedAtIso || endedAtIso,
      endedAt: endedAtIso,
      durationMs,
      mode: 'reps',
      totalReps,
      passReps,
      avgScore,
      topIssues,
      errorVerdict: this.lastSummary?.verdict,
      categoryBreakdown: this.lastSummary?.byCategory as unknown as Record<string, number>,
    };
  }

  /** 统计 Top3 问题 */
  private buildTopIssues(): Array<{ ruleId: string; label: string; count: number }> {
    const counter = new Map<string, { label: string; count: number }>();
    for (const v of this.accumulatedViolations) {
      const entry = counter.get(v.ruleId);
      if (entry) {
        entry.count += 1;
      } else {
        counter.set(v.ruleId, { label: v.label, count: 1 });
      }
    }
    return Array.from(counter.entries())
      .map(([ruleId, info]) => ({ ruleId, label: info.label, count: info.count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
  }

  /**
   * 本组的归因结论（「这次主要是稳定性问题」）。
   *
   * 由 buildSummary 在结束时生成，UI 可在结果页展示，
   * 比罗列一堆错误更有指导意义。
   */
  getErrorSummary(): import('./errorTaxonomy').ErrorSummary | null {
    return this.lastSummary;
  }

  /**
   * 导出当前校准档案（供持久化保存）。
   * 没有足够数据时返回 null。
   */
  exportCalibrationProfile(): import('./calibrationEngine').CalibrationProfile | null {
    if (!this.config || !this.calibration.canFinalize()) {
      return null;
    }
    return this.calibration.finish(this.config.id, this.config.side === 'right' ? 'right' : 'left');
  }

  /**
   * 导入已保存的校准档案，把规则区间调整到这个人的活动范围。
   * 在 init 之后调用。
   */
  importCalibrationProfile(profile: import('./calibrationEngine').CalibrationProfile | null): void {
    if (!profile || !this.ruleEngine) {
      return;
    }
    if (!this.config) {
      return;
    }
    const adjusted = applyCalibration(this.config.rules, profile);
    this.ruleEngine.setRules(adjusted);
  }

  /* ------------------------------------------------------------------ */
  /* L2 层：大模型实时判定                                               */
  /* ------------------------------------------------------------------ */

  /**
   * 配置大模型判定。
   *
   * @param cfg 模型配置；传 null 关闭 AI 判定
   */
  setJudgeConfig(cfg: JudgeConfig | null): void {
    this.judgeConfig = cfg;
    if (cfg && this.config && !this.repBuffer) {
      this.repBuffer = new RepBuffer(this.config.id, this.config.name);
    }
    if (!cfg) {
      this.repBuffer = null;
      this.lastJudge = null;
    }
  }

  /** 注册大模型判定结果回调 */
  onJudge(cb: ((r: JudgeResult) => void) | null): void {
    this.judgeCallback = cb;
  }

  /** 最近一次大模型判定 */
  getLastJudge(): JudgeResult | null {
    return this.lastJudge;
  }

  /** 获取最近一次导出的 3D 动作样本（供训练页下载 JSONL 反哺端侧模型） */
  getRecordedRepSamples(): RepSampleRecord[] {
    return [...this.recordedSamples];
  }

  /** 获取当前 5 动作端侧模型与底层感知状态 */
  getModelStatus(): {
    poseModelPath: string;
    isCoreFive: boolean;
    mlClassifierReady: boolean;
    dtwReady: boolean;
  } {
    const id = this.config?.id ?? '';
    return {
      poseModelPath: this.detector.getModelPath(),
      isCoreFive: this.isCoreFive,
      mlClassifierReady: id ? this.modelClassifier.isReady(id) : false,
      dtwReady: id ? this.dtwEvaluator.supports(id) : false,
    };
  }

  /**
   * 触发一次大模型判定（动作完成时调用）。
   *
   * 异步执行，不阻塞主循环。失败静默降级。
   */
  private triggerJudge(
    repIndex: number,
    ruleViolations: RuleViolation[],
    dtwRes?: { similarityScore: number; deviatedRegion: string | null },
    mlFaults?: Array<{ id: string; label: string; prob: number }>,
    sampleIdx = -1,
  ): void {
    // 没配置、没缓冲、或上一次还没返回 → 跳过
    if (!this.judgeConfig || !this.repBuffer || this.judgeInFlight) {
      this.keyframeCapturer.reset();
      return;
    }
    // 智能事件触发策略：
    // - 端侧检出错误 / DTW 偏低(<78) / 模型预警 → 立即抽检复核；
    // - 全程干净时仅在第 1 次和每 3 次抽检（节省约 70% VLM Token，不拖慢动作节奏）
    const hasLocalIssue =
      ruleViolations.length > 0 ||
      (dtwRes !== undefined && dtwRes.similarityScore < 78) ||
      Boolean(mlFaults && mlFaults.length > 0);
    const periodicCheck = repIndex === 1 || repIndex % 3 === 0;
    if ((!hasLocalIssue && !periodicCheck) || !this.judgeScheduler.shouldJudge()) {
      this.repBuffer.reset();
      this.keyframeCapturer.reset();
      return;
    }
    if (!this.repBuffer.hasEnough()) {
      this.repBuffer.reset();
      this.keyframeCapturer.reset();
      return;
    }

    const flags = ruleViolations.map((v) => ({
      ruleId: v.ruleId,
      label: v.label ?? v.ruleId,
      message: v.message,
    }));
    const compressed = this.repBuffer.finish(flags);
    this.repBuffer.reset();

    if (!compressed) {
      this.keyframeCapturer.reset();
      return;
    }
    compressed.repIndex = repIndex;
    if (dtwRes) {
      compressed.dtwScore = dtwRes.similarityScore;
      compressed.dtwRegion = dtwRes.deviatedRegion;
    }
    if (mlFaults && mlFaults.length > 0) {
      compressed.mlFaults = mlFaults.slice(0, 2);
    }

    const collage = this.keyframeCapturer.buildCollage(compressed.extremeRatio ?? 0.5);
    this.keyframeCapturer.reset();

    const focus = this.repBuffer.getFocus();
    const cfg = this.judgeConfig;
    this.judgeInFlight = true;

    // 异步调用，不 await —— 训练主循环不能等网络
    void judgeRep(compressed, focus, cfg, collage)
      .then((result) => {
        this.judgeScheduler.record(result);
        if (!result) {
          return;
        }
        this.lastJudge = result;

        // 同步回填到样本缓存，便于后续自动标注训练端侧小模型
        if (sampleIdx >= 0 && this.recordedSamples[sampleIdx]) {
          this.recordedSamples[sampleIdx].vlmVerdict = {
            hasIssue: result.hasIssue,
            severity: result.severity,
            summary: result.summary,
            aspects: result.issues.map((i) => i.aspect),
          };
        }

        /*
         * 只有模型认为有问题时才播报。
         * 模型说「没问题」但规则报了 —— 相信模型（规则可能误报）。
         */
        if (result.hasIssue && result.issues.length > 0) {
          const first = result.issues[0];
          const text = first.advice || first.detail || result.summary;
          if (text) {
            this.speakAndStick(text, performance.now());
          }
        }

        if (this.judgeCallback) {
          try {
            this.judgeCallback(result);
          } catch (err) {
            console.warn('[PoseEngine] 大模型回调异常', err);
          }
        }
      })
      .catch(() => {
        // 完全静默：AI 挂了不能影响训练
      })
      .finally(() => {
        this.judgeInFlight = false;
      });
  }
}

/** 评估当前 33 点在画面中的取景与机位健康度（开练前 3 秒引导使用） */
function computeFramingStatus(landmarks: Landmark[], aspectRatio: number): FramingStatus {
  const nose = landmarks[0];
  const ls = landmarks[11];
  const rs = landmarks[12];
  const lh = landmarks[23];
  const rh = landmarks[24];

  const upperBodyOk = Boolean(
    nose &&
      ls &&
      rs &&
      Math.min(nose.visibility, ls.visibility, rs.visibility) >= 0.5 &&
      nose.y >= 0.06 &&
      ls.y <= 0.82 &&
      rs.y <= 0.82,
  );
  const hipsOk = Boolean(
    lh &&
      rh &&
      Math.min(lh.visibility, rh.visibility) >= 0.5 &&
      lh.y <= 0.88 &&
      rh.y <= 0.88,
  );
  const centerX = ls && rs ? (ls.x + rs.x) * 0.5 : 0.5;
  const centeredOk = upperBodyOk && centerX >= 0.22 && centerX <= 0.78;

  const view = detectCameraView(landmarks, aspectRatio);
  const viewLabel: FramingStatus['viewLabel'] =
    view === 'front' ? '正面' : view === 'side' ? '侧面' : '斜45°';

  const ready = upperBodyOk && hipsOk && centeredOk;
  let hint = '机位完美，准备开练！';
  if (!upperBodyOk) {
    hint = '请将头部和双肩完整放入取景框内';
  } else if (!hipsOk) {
    hint = '请向后退半步，让髋部完整入画';
  } else if (!centeredOk) {
    hint = '请往画面中央微调站位';
  }

  return { upperBodyOk, hipsOk, centeredOk, viewLabel, ready, hint };
}
