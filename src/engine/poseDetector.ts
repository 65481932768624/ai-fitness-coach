/**
 * PoseDetector —— 封装 MediaPipe PoseLandmarker（全局单例复用 + 本地自托管 WASM + 后台预热）。
 *
 * 性能优化要点：
 * 1. FilesetResolver 优先从同源 `/mediapipe/` 加载（由 Service Worker cache-first 永久缓存），
 *    仅在本地缺失时才回退远程 CDN；
 * 2. PoseLandmarker 实例与 WASM 运行时在模块级单例复用，切换动作或重新进入训练页时 0ms 秒开；
 * 3. 并发调用 init()/warmupPoseDetector() 自动复用同一个 in-flight Promise，不重复加载；
 * 4. GPU 加速失败时自动平滑降级 CPU，兼容老旧安卓 WebView。
 */

import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import {
  LOCAL_MODEL_PATH,
  MEDIAPIPE_WASM_CDN_FALLBACK,
  MEDIAPIPE_WASM_ROOT,
} from '../constants/config';
import type { Landmark, PoseResult } from '../types/pose';
import { createEmptyPoseResult } from '../types/pose';

type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

/* ------------------------------------------------------------------ */
/* 全局单例缓存（跨动作切换/页面进出保持热态，避免反复重载 17MB 运行时） */
/* ------------------------------------------------------------------ */

let sharedVisionPromise: Promise<VisionFileset> | null = null;
let sharedLandmarker: PoseLandmarker | null = null;
let sharedModelPath = '';
let sharedNumPoses = 1;
let sharedInitPromise: Promise<PoseLandmarker> | null = null;
let sharedInitKey = '';
let sharedLastTimestampMs = -1;

function getVisionFileset(): Promise<VisionFileset> {
  if (!sharedVisionPromise) {
    sharedVisionPromise = FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT).catch((err) => {
      console.warn('[PoseDetector] 本地 WASM 加载失败，回退 CDN', err);
      return FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_CDN_FALLBACK);
    }).catch((err) => {
      sharedVisionPromise = null;
      throw err;
    });
  }
  return sharedVisionPromise;
}

async function createLandmarkerWithFallback(
  vision: VisionFileset,
  modelPath: string,
  numPoses: number,
): Promise<PoseLandmarker> {
  const baseOpts = {
    runningMode: 'VIDEO' as const,
    numPoses,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  };
  try {
    return await PoseLandmarker.createFromOptions(vision, {
      ...baseOpts,
      baseOptions: {
        modelAssetPath: modelPath,
        delegate: 'GPU',
      },
    });
  } catch (gpuErr) {
    console.warn('[PoseDetector] GPU delegate 初始化失败，降级 CPU', gpuErr);
    return await PoseLandmarker.createFromOptions(vision, {
      ...baseOpts,
      baseOptions: {
        modelAssetPath: modelPath,
        delegate: 'CPU',
      },
    });
  }
}

async function acquireSharedLandmarker(
  modelPath: string,
  numPoses = 1,
): Promise<PoseLandmarker> {
  if (sharedLandmarker && sharedModelPath === modelPath && sharedNumPoses === numPoses) {
    return sharedLandmarker;
  }

  const key = `${modelPath}|${numPoses}`;
  if (sharedInitPromise && sharedInitKey === key) {
    return sharedInitPromise;
  }

  const task = (async () => {
    const vision = await getVisionFileset();
    const next = await createLandmarkerWithFallback(vision, modelPath, numPoses);
    if (sharedLandmarker && sharedLandmarker !== next) {
      try {
        sharedLandmarker.close();
      } catch {
        // 忽略旧实例关闭异常
      }
    }
    sharedLandmarker = next;
    sharedModelPath = modelPath;
    sharedNumPoses = numPoses;
    return next;
  })();

  sharedInitPromise = task;
  sharedInitKey = key;
  try {
    return await task;
  } finally {
    if (sharedInitPromise === task) {
      sharedInitPromise = null;
      sharedInitKey = '';
    }
  }
}

/**
 * 后台预热姿态识别模型（幂等、防重、失败静默）。
 * 可在浏览动作列表或打开摄像头的同时并行执行，让进入训练页瞬间就绪。
 */
export function warmupPoseDetector(modelPath: string = LOCAL_MODEL_PATH): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.resolve();
  }
  return acquireSharedLandmarker(modelPath, 1)
    .then(() => undefined)
    .catch(() => undefined);
}

export class PoseDetector {
  private landmarker: PoseLandmarker | null = null;
  private initialized = false;
  private activeModelPath = '';

  /**
   * 初始化检测器（优先复用热态单例，0ms 完成；冷启动时加载本地自托管 WASM + 模型）。
   * @param modelPath 模型文件地址（本地 `/models/...` 或 CDN https 地址）
   * @param numPoses 同时检测的人体数量，默认 1
   */
  async init(modelPath: string, numPoses = 1): Promise<void> {
    if (this.initialized && this.activeModelPath === modelPath && this.landmarker) {
      return;
    }
    this.landmarker = await acquireSharedLandmarker(modelPath, numPoses);
    this.initialized = true;
    this.activeModelPath = modelPath;
  }

  /** 是否已就绪 */
  isReady(): boolean {
    return this.initialized && this.landmarker !== null;
  }

  /** 当前加载的模型路径 */
  getModelPath(): string {
    return this.activeModelPath;
  }

  /**
   * 对一帧视频做姿态识别。
   * @param video 视频元素（需 readyState >= 2）
   * @param timestampMs 时间戳（ms，必须单调递增）
   * @returns PoseResult；异常时返回 detected=false 的空结果
   */
  detect(video: HTMLVideoElement, timestampMs: number): PoseResult {
    if (!this.landmarker || video.readyState < 2) {
      return createEmptyPoseResult(timestampMs);
    }

    // MediaPipe VIDEO 模式要求全局时间戳严格递增（跨动作复用实例时同样保持单调）
    let ts = timestampMs;
    if (ts <= sharedLastTimestampMs) {
      ts = sharedLastTimestampMs + 1;
    }
    sharedLastTimestampMs = ts;

    try {
      const result = this.landmarker.detectForVideo(video, ts);
      const raw = result.landmarks;
      if (!raw || raw.length === 0 || raw[0].length === 0) {
        return createEmptyPoseResult(timestampMs);
      }

      const landmarks: Landmark[] = raw[0].map((lm) => ({
        x: lm.x,
        y: lm.y,
        z: lm.z ?? 0,
        // MediaPipe NormalizedLandmark 仅提供 visibility；缺失时退回 0
        visibility: lm.visibility ?? 0,
      }));

      // 同步提取 3D 米制 worldLandmarks（缺失 visibility 时继承 2D 同索引可见度）
      const rawWorld = result.worldLandmarks?.[0];
      const worldLandmarks: Landmark[] | undefined =
        rawWorld && rawWorld.length >= 33
          ? rawWorld.map((wlm, i) => ({
              x: wlm.x,
              y: wlm.y,
              z: wlm.z ?? 0,
              visibility: wlm.visibility ?? landmarks[i]?.visibility ?? 0,
            }))
          : undefined;

      return {
        landmarks,
        worldLandmarks,
        timestampMs,
        detected: landmarks.length >= 33,
      };
    } catch (error) {
      console.warn('[PoseDetector] 推理失败，跳过本帧', error);
      return createEmptyPoseResult(timestampMs);
    }
  }

  /** 解绑当前引用（保留全局单例热态，切换动作时无需重新编译 WASM 与模型） */
  close(): void {
    this.landmarker = null;
    this.initialized = false;
    this.activeModelPath = '';
  }
}
