/**
 * 引擎层统一导出入口。
 */

export { PoseDetector } from './poseDetector';
export { LandmarkSmoother } from './smoother';
export {
  calcAngle,
  calcJointAngle,
  calcVerticalAngle,
  calcHorizontalDistance,
  setVideoAspectRatio,
} from './angleCalculator';
export { ConfidenceGate } from './confidenceGate';
export { RuleEngine } from './ruleEngine';
export { RepCounter } from './repCounter';
export { ScoringEngine } from './scoringEngine';
export { FeedbackManager } from './feedbackManager';
export { CanvasRenderer } from './canvasRenderer';
export { PoseEngine } from './poseEngine';

/* ---------------- C 方案新增模块 ---------------- */
export {
  CalibrationEngine,
  applyCalibration,
  calibrateExercise,
  isCalibratable,
} from './calibrationEngine';
export type { CalibrationProfile, MetricObservation, CalibrationConfig } from './calibrationEngine';

export {
  CATEGORY_META,
  categorize,
  summarize,
  sortByPriority,
} from './errorTaxonomy';
export type {
  ErrorCategory,
  CategoryMeta,
  CategorizedViolation,
  ErrorSummary,
} from './errorTaxonomy';

export {
  decideCue,
  inferFatigue,
  inferPhase,
  CueTracker,
} from './cueSelector';
export type {
  TrainingPhase,
  FatigueLevel,
  CueContext,
  CueDecision,
} from './cueSelector';

export { SwayMonitor } from './swayMonitor';
export type { SwayVerdict } from './swayMonitor';
export { ShrugMonitor } from './shrugMonitor';
export type { ShrugVerdict } from './shrugMonitor';
