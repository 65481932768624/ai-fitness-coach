/**
 * 引擎层统一导出入口。
 */

export { PoseDetector } from './poseDetector';
export { LandmarkSmoother, OneEuroLandmarkSmoother } from './smoother';
export {
  calcAngle,
  calcJointAngle,
  calcVerticalAngle,
  calcHorizontalDistance,
  setVideoAspectRatio,
  getVideoAspectRatio,
} from './angleCalculator';
export {
  calcAngle3D,
  calcJointAngle3D,
  calcVerticalAngle3D,
  calcDist3D,
  calcKneeValgusRatio,
  calcKneeValgusRatio2D,
  calcBilateralAngleDiff,
  buildBodyFrame,
  extractUnitBoneVectors,
  calcShoulderElevation3D,
  detectCameraView,
} from './pose3d';
export type { CameraViewAngle } from './pose3d';
export { RepQualityAnalyzer } from './repQualityAnalyzer';
export type { RepQualityIssue, RepCycleAssessment } from './repQualityAnalyzer';
export {
  SEQ_LEN,
  FEAT_DIM,
  PRIORITY_FIVE_IDS,
  extractFrameFeature,
  resampleSequence,
} from './featureExtractor';
export type { RepSampleRecord } from './featureExtractor';
export { DtwFormEvaluator } from './dtwEvaluator';
export type { DtwEvaluation } from './dtwEvaluator';
export { REAL_5_DTW_TEMPLATES } from './templates/real5Templates';
export {
  TinyTemporalClassifier,
  FormModelClassifier,
  EXERCISE_FAULT_LABELS,
  isValidCnnWeights,
} from './modelClassifier';
export type {
  TemporalCnnJsonWeights,
  ClassifierEvaluation,
  MlFaultPrediction,
  FaultLabelSpec,
} from './modelClassifier';
export { KeyframeCapturer } from './keyframeCapturer';
export { ConfidenceGate } from './confidenceGate';
export { RuleEngine } from './ruleEngine';
export { RepCounter } from './repCounter';
export { ScoringEngine } from './scoringEngine';
export { FeedbackManager } from './feedbackManager';
export { AudioCuePlayer } from './audioCuePlayer';
export type { ToneKind } from './audioCuePlayer';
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
