/**
 * 全局常量与阈值。
 */

/** 关键点置信度门控阈值：低于此值的点视为不可信 */
export const VISIBILITY_THRESHOLD = 0.5;

/** 指数平滑系数（0-1，越小越平滑、越滞后） */
export const SMOOTH_ALPHA = 0.4;

/** React HUD 更新节流间隔（ms，约 5fps） */
export const UI_UPDATE_INTERVAL_MS = 200;

/** 同文案语音去重间隔（ms） */
export const FEEDBACK_MIN_INTERVAL_MS = 3000;

/**
 * 周期性动作要领的播报间隔（ms）。
 *
 * 8000 是实测手感：一句话念完约 2–2.5s，间隔太短（<6s）会连着念、听不出
 * 呼吸节奏；太长（>12s）一组动作练完都听不到一次提醒。8 秒留出约 5.5s
 * 静默，大约对应 2 次动作循环，能听清也不吵。
 */
export const COACHING_INTERVAL_MS = 8000;

/** 纠错播报后，要领顺延多久再说（ms），避免抢话 */
export const COACHING_RESUME_AFTER_ERROR_MS = 4000;

/** 判定「检测到人体」所需的最少有效关键点数 */
export const BODY_MIN_VISIBLE_LANDMARKS = 8;

/** 单次动作达标分数线 */
export const PASS_SCORE = 70;

/** 引擎目标帧率上限 */
export const TARGET_FPS = 30;

/** 目标帧间隔（ms） */
export const TARGET_FRAME_INTERVAL_MS = 1000 / TARGET_FPS;

/** 站点部署根路径（GitHub Pages 子路径时自动带前缀，如 /ai-fitness-coach/） */
const BASE_URL: string =
  (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

/** 静态资源目录（public/media 下的实拍图，跟随部署子路径） */
export const MEDIA_BASE = `${BASE_URL}media/`;

/** 拼一张实拍图的地址，例如 media('hero-field.jpg') */
export function media(file: string): string {
  return `${MEDIA_BASE}${file}`;
}

/** 默认模型路径（本地优先，跟随部署子路径） */
export const LOCAL_MODEL_PATH = `${BASE_URL}models/pose_landmarker_lite.task`;

/** 高精度模型本地路径（若未自托管则自动回退到 CDN 或 lite） */
export const LOCAL_FULL_MODEL_PATH = `${BASE_URL}models/pose_landmarker_full.task`;

/** 官方 CDN 模型兜底地址（本地模型缺失时使用） */
export const CDN_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

/** 官方 CDN 高精度模型地址（3D worldLandmarks 与遮挡抗性显著优于 lite） */
export const CDN_FULL_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

/** MediaPipe WASM 默认目录（Brotli 压缩 2.0MB，支持原生流式编译与 GPU 加速） */
export const MEDIAPIPE_WASM_ROOT =
  'https://testingcf.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';

/** MediaPipe WASM 备用镜像列表（按优先级自动回退，含同源兜底） */
export const MEDIAPIPE_WASM_MIRRORS = [
  'https://testingcf.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
  'https://gcore.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
  `${BASE_URL}mediapipe`,
] as const;

/** 国内高速镜像的轻量姿态模型（Brotli 压缩 4.9MB） */
export const MIRROR_MODEL_PATH =
  'https://testingcf.jsdelivr.net/gh/65481932768624/ai-fitness-coach@main/public/models/pose_landmarker_lite.task';

/** localStorage key 前缀 */
export const STORAGE_PREFIX = 'fitness_coach.';

/** 姿态模型精度偏好 key（'full' | 'lite'） */
export const STORAGE_MODEL_TIER_KEY = `${STORAGE_PREFIX}modelTier.v1`;

/** 训练记录存储 key（带版本号） */
export const STORAGE_SESSIONS_KEY = `${STORAGE_PREFIX}sessions.v1`;

/** 语音偏好存储 key */
export const STORAGE_SPEECH_KEY = `${STORAGE_PREFIX}speech.v1`;

/** 用户自建训练计划存储 key */
export const STORAGE_CUSTOM_PLANS_KEY = `${STORAGE_PREFIX}customPlans.v1`;
