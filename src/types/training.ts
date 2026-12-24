/**
 * 训练数据结构定义。
 */

import type { ExerciseId } from './exercise';

/** 一次规则违规记录 */
export interface RuleViolation {
  /** 触发规则 id */
  ruleId: string;
  /** 规则中文名 */
  label: string;
  /** 严重度 */
  severity: 'error' | 'warn';
  /** 提示文案 */
  message: string;
  /** 实测角度 */
  actualAngle: number;
  /** 目标区间 */
  targetRange: [number, number];
  /** 实际判定的三个关键点索引（已按检测边解析），供画布高亮 */
  triple?: [number, number, number];
  /** 时间戳（performance.now()，ms） */
  timestampMs: number;
}

/** 单次计次动作记录 */
export interface RepRecord {
  /** 第几次（从 1 开始） */
  index: number;
  /** 该次得分 0-100 */
  score: number;
  /** 是否达标（score >= PASS_SCORE） */
  pass: boolean;
  /** 该次触发的违规列表 */
  violations: RuleViolation[];
  /** 该次耗时（ms） */
  durationMs: number;
  /** 完成时间戳（performance.now()，ms） */
  timestampMs: number;
}

/** 静态动作的一次采样 */
export interface HoldSample {
  /** 采样时间戳（performance.now()，ms） */
  timestampMs: number;
  /** 该时刻姿势是否达标 */
  pass: boolean;
  /** 该时刻违规列表 */
  violations: RuleViolation[];
}

/** 一次训练的汇总结果 */
export interface SessionSummary {
  /** 会话唯一 id（uuid） */
  sessionId: string;
  /** 动作 id */
  exerciseId: ExerciseId;
  /** 动作中文名 */
  exerciseName: string;
  /** 开始时间（ISO 8601 UTC） */
  startedAt: string;
  /** 结束时间（ISO 8601 UTC） */
  endedAt: string;
  /** 总时长（ms） */
  durationMs: number;
  /** 模式 */
  mode: 'reps' | 'hold' | 'cardio';
  /** reps 模式：总次数 */
  totalReps: number;
  /** reps 模式：达标次数 */
  passReps: number;
  /** 平均分 */
  avgScore: number;
  /** hold 模式：总保持时长（ms） */
  holdDurationMs?: number;
  /** hold 模式：姿势达标率 0-1 */
  passRate?: number;
  /** 主要问题 Top3 */
  topIssues: Array<{ ruleId: string; label: string; count: number }>;
  /**
   * 归因结论（C 方案）。
   *
   * 不是罗列错误，而是告诉用户「这次主要是哪类问题」。
   * 例：「主要是幅度问题（8 次）」「有 3 次安全风险，先降重量」。
   */
  errorVerdict?: string;
  /** 各错误分类的计数，用于结果页画分类条形图 */
  categoryBreakdown?: Record<string, number>;
}

/** 开练前/监测中的实时机位取景状态 */
export interface FramingStatus {
  /** 头部与双肩完整入画 */
  upperBodyOk: boolean;
  /** 髋部完整入画（确保耸肩与摇晃检测不漂移） */
  hipsOk: boolean;
  /** 人体水平居中 */
  centeredOk: boolean;
  /** 当前识别机位 */
  viewLabel: '正面' | '斜45°' | '侧面';
  /** 当前朝向是否符合该动作推荐拍摄方向 */
  viewMatched: boolean;
  /** 3D 实测人体偏航角（0°=正面，90°=正侧） */
  yawDeg?: number;
  /** 是否全部达标 */
  ready: boolean;
  /** 一句话机位调整提示 */
  hint: string;
}

/** 引擎每帧对外快照（供 React HUD 消费） */
export interface FrameSnapshot {
  /** 是否检测到人体 */
  detected: boolean;
  /** 当前状态机阶段 */
  phase: string;
  /** 已计数 */
  repCount: number;
  /** 当前 / 最近一次评分 */
  currentScore: number;
  /** hold 模式已保持时长（ms） */
  holdElapsedMs?: number;
  /** hold 模式当前达标率 0-1 */
  passRate?: number;
  /** 当前底部提示文案 */
  lastFeedback: string | null;
  /** 本帧违规（供 HUD 标红） */
  violations: RuleViolation[];
  /** 当前帧是否使用 3D worldLandmarks 进行角度与模型评估 */
  is3D?: boolean;
  /** 最近一次动作的 3D DTW 模板匹配度（0-100，仅 5 个核心动作提供） */
  dtwScore?: number;
  /** 端侧轻量模型高置信度检出的动作问题标签 */
  mlAlerts?: string[];
  /** 实时取景框与机位校准状态 */
  framing?: FramingStatus;
  /** 5 秒个人 ROM 标定进度（0-1；未在标定中时为 undefined） */
  romCalibrationProgress?: number;
  /** 当前生效的体型/个人 ROM 规则适配说明 */
  adaptationNotes?: Array<{
    ruleId: string;
    label: string;
    originalRange: [number, number];
    adaptedRange: [number, number];
    reason: string;
  }>;
}

/** 主循环帧回调类型 */
export type FrameSnapshotCallback = (snapshot: FrameSnapshot) => void;
