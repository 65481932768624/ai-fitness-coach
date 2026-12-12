/**
 * PoseDetector —— 封装 MediaPipe PoseLandmarker（多镜像竞速 + Brotli 压缩 + CacheStorage 永久缓存 + 单例复用）。
 *
 * 彻底解决国内手机端加载慢/卡死根因：
 * 1. GitHub Pages 对 .wasm/.task 不启用压缩（11.15MB + 5.78MB = 17MB 裸传，国内常卡死）；
 *    jsDelivr 多节点（testingcf / gcore / fastly / cdn）启用 Brotli 压缩：
 *    WASM 仅 2.0MB（缩小 5.6 倍）、模型 4.9MB，且多节点竞速自动选出当前运营商最快线路；
 * 2. WASM JS、WASM 二进制与 .task 模型三路并行拉取，带实时下载进度回调与超时/卡顿自动切源；
 * 3. 下载完成后直接写入 CacheStorage（fitness-pose-assets-v1），绕开 SW 克隆大流内存翻倍/超时风险，
 *    二次访问从本地缓存 <100ms 秒开，切换动作复用内存热态单例 0ms 秒开；
 * 4. 通过 blob: URL + modelAssetBuffer 喂给 MediaPipe，GPU 失败自动降级 CPU。
 */

import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import {
  LOCAL_MODEL_PATH,
  MEDIAPIPE_WASM_ROOT,
} from '../constants/config';
import type { Landmark, PoseResult } from '../types/pose';
import { createEmptyPoseResult } from '../types/pose';

const ASSET_CACHE_NAME = 'fitness-pose-assets-v1';
const TASKS_VISION_VERSION = '0.10.14';
const GH_REPO_PREFIX = '65481932768624/ai-fitness-coach@main/public/models';

export interface PoseLoadProgress {
  /** 0-100 综合加载进度 */
  percent: number;
  /** 面向用户的简短状态文字 */
  stage: string;
}

type ProgressListener = (p: PoseLoadProgress) => void;

/* ------------------------------------------------------------------ */
/* 全局单例状态与加载进度广播                                           */
/* ------------------------------------------------------------------ */

let sharedLandmarker: PoseLandmarker | null = null;
let sharedModelPath = '';
let sharedNumPoses = 1;
let sharedInitPromise: Promise<PoseLandmarker> | null = null;
let sharedInitKey = '';
let sharedLastTimestampMs = -1;
let lastProgress: PoseLoadProgress = { percent: 0, stage: '正在准备姿态识别引擎…' };
const progressListeners = new Set<ProgressListener>();

function emitProgress(percent: number, stage: string): void {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  lastProgress = { percent: clamped, stage };
  for (const cb of progressListeners) {
    try {
      cb(lastProgress);
    } catch {
      // 忽略单个监听异常
    }
  }
}

/** 订阅姿态模型实时加载进度（用于训练页展示百分比，不再盲等） */
export function onPoseLoadProgress(cb: ProgressListener): () => void {
  progressListeners.add(cb);
  cb(lastProgress);
  return () => {
    progressListeners.delete(cb);
  };
}

/** 获取当前最新加载进度 */
export function getPoseLoadProgress(): PoseLoadProgress {
  return lastProgress;
}

function isLocalhost(): boolean {
  if (typeof location === 'undefined') {
    return false;
  }
  return (
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === '[::1]'
  );
}

function getWasmMirrors(filename: string): string[] {
  const localUrl = `${MEDIAPIPE_WASM_ROOT}/${filename}`;
  const cdnUrls = [
    `https://testingcf.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm/${filename}`,
    `https://gcore.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm/${filename}`,
    `https://fastly.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm/${filename}`,
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm/${filename}`,
  ];
  return isLocalhost() ? [localUrl, ...cdnUrls] : [...cdnUrls, localUrl];
}

function getModelMirrors(modelPath: string): string[] {
  if (modelPath.startsWith('http')) {
    return [modelPath];
  }
  const filename = modelPath.split('/').pop() || 'pose_landmarker_lite.task';
  const cdnUrls = [
    `https://testingcf.jsdelivr.net/gh/${GH_REPO_PREFIX}/${filename}`,
    `https://gcore.jsdelivr.net/gh/${GH_REPO_PREFIX}/${filename}`,
    `https://fastly.jsdelivr.net/gh/${GH_REPO_PREFIX}/${filename}`,
    `https://cdn.jsdelivr.net/gh/${GH_REPO_PREFIX}/${filename}`,
  ];
  return isLocalhost() ? [modelPath, ...cdnUrls] : [...cdnUrls, modelPath];
}

async function readFromAssetCache(cacheKey: string): Promise<ArrayBuffer | null> {
  if (typeof caches === 'undefined') {
    return null;
  }
  try {
    const cache = await caches.open(ASSET_CACHE_NAME);
    const hit = await cache.match(cacheKey);
    if (!hit || !hit.ok) {
      return null;
    }
    const buf = await hit.arrayBuffer();
    return buf.byteLength > 1024 ? buf : null;
  } catch {
    return null;
  }
}

async function writeToAssetCache(
  cacheKey: string,
  buf: ArrayBuffer,
  contentType: string,
): Promise<void> {
  if (typeof caches === 'undefined') {
    return;
  }
  try {
    const cache = await caches.open(ASSET_CACHE_NAME);
    const res = new Response(buf.slice(0), {
      headers: { 'Content-Type': contentType },
    });
    await cache.put(cacheKey, res);
  } catch {
    // 隐私模式或空间不足静默忽略
  }
}

/** 带卡顿检测的流式读取（15 秒无新字节即中止，触发自动切源） */
async function readResponseWithProgress(
  res: Response,
  expectedBytes: number,
  onBytes: (loaded: number, total: number) => void,
  stallTimeoutMs = 15000,
): Promise<ArrayBuffer> {
  const headerLen = Number(res.headers.get('content-length') || 0);
  const total = headerLen > 0 ? headerLen : expectedBytes;

  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength, buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const next = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void reader.cancel().catch(() => {});
          reject(new Error('stream stall timeout'));
        }, stallTimeoutMs);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    if (next.done) {
      break;
    }
    if (next.value && next.value.byteLength > 0) {
      chunks.push(next.value);
      loaded += next.value.byteLength;
      onBytes(loaded, Math.max(total, loaded));
    }
  }

  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  onBytes(loaded, loaded);
  return out.buffer;
}

/**
 * 多镜像竞速拉取：
 * - 先并行发起前 2 个高速镜像，谁先返回 HTTP 200 就立即使用它并取消其余连接；
 * - 若前 2 个 2.5 秒无响应则补发剩余镜像；若流传输中途卡顿/断流自动切到下一批镜像。
 */
async function fetchWithMirrorRace(
  urls: string[],
  expectedBytes: number,
  onBytes: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  if (urls.length === 0) {
    throw new Error('No mirror URLs provided');
  }

  // 分两轮：优先竞速快节点，失败再兜底全部剩余节点
  const batches: string[][] =
    urls.length <= 2 ? [urls] : [urls.slice(0, 3), urls.slice(3)];

  let lastErr: unknown = null;

  for (const batch of batches) {
    try {
      const controllers = batch.map(() => new AbortController());
      const winner = await new Promise<{ res: Response; idx: number }>((resolve, reject) => {
        let settled = false;
        let failedCount = 0;
        const connectTimer = setTimeout(() => {
          if (!settled) {
            settled = true;
            controllers.forEach((c) => c.abort());
            reject(new Error('mirror connect timeout'));
          }
        }, 10000);

        batch.forEach((url, idx) => {
          fetch(url, { signal: controllers[idx].signal, mode: 'cors', cache: 'default' })
            .then((res) => {
              if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
              }
              if (!settled) {
                settled = true;
                clearTimeout(connectTimer);
                controllers.forEach((c, j) => {
                  if (j !== idx) c.abort();
                });
                resolve({ res, idx });
              } else {
                controllers[idx].abort();
              }
            })
            .catch((err) => {
              failedCount += 1;
              if (!settled && failedCount >= batch.length) {
                settled = true;
                clearTimeout(connectTimer);
                reject(err);
              }
            });
        });
      });

      const buf = await readResponseWithProgress(winner.res, expectedBytes, onBytes);
      if (buf.byteLength < 1024) {
        throw new Error('Downloaded asset too small');
      }
      return buf;
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('All mirrors failed');
}

async function loadCachedOrFetchAsset(
  cacheKey: string,
  urls: string[],
  contentType: string,
  expectedBytes: number,
  onBytes: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  const cached = await readFromAssetCache(cacheKey);
  if (cached) {
    onBytes(cached.byteLength, cached.byteLength);
    return cached;
  }
  const buf = await fetchWithMirrorRace(urls, expectedBytes, onBytes);
  void writeToAssetCache(cacheKey, buf, contentType);
  return buf;
}

async function createLandmarkerWithFallback(
  wasmLoaderUrl: string,
  wasmBinaryUrl: string,
  modelBuffer: Uint8Array,
  numPoses: number,
): Promise<PoseLandmarker> {
  const vision = {
    wasmLoaderPath: wasmLoaderUrl,
    wasmBinaryPath: wasmBinaryUrl,
  };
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
        // 传入副本，防止 GPU 失败重试 CPU 时原 buffer 被底层转移/消费
        modelAssetBuffer: modelBuffer.slice(),
        delegate: 'GPU',
      },
    });
  } catch (gpuErr) {
    console.warn('[PoseDetector] GPU delegate 初始化失败，降级 CPU', gpuErr);
    return await PoseLandmarker.createFromOptions(vision, {
      ...baseOpts,
      baseOptions: {
        modelAssetBuffer: modelBuffer.slice(),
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
    emitProgress(100, '姿态识别已就绪');
    return sharedLandmarker;
  }

  const key = `${modelPath}|${numPoses}`;
  if (sharedInitPromise && sharedInitKey === key) {
    return sharedInitPromise;
  }

  const task = (async () => {
    emitProgress(5, '正在检测设备加速能力…');
    const simd = await FilesetResolver.isSimdSupported().catch(() => true);
    const stem = simd ? 'vision_wasm_internal' : 'vision_wasm_nosimd_internal';
    const wasmJsName = `${stem}.js`;
    const wasmBinName = `${stem}.wasm`;

    const progressMap = { js: 0, jsTot: 322000, wasm: 0, wasmTot: 11150000, model: 0, modelTot: 5777000 };
    const reportCombined = () => {
      const loaded = progressMap.js + progressMap.wasm + progressMap.model;
      const total = Math.max(1, progressMap.jsTot + progressMap.wasmTot + progressMap.modelTot);
      const pct = Math.min(88, 8 + Math.round((loaded / total) * 80));
      emitProgress(pct, `正在加载姿态识别模型 ${pct}%…`);
    };

    const cacheOrigin = typeof location !== 'undefined' ? location.origin : 'https://local.invalid';
    const [wasmJsBuf, wasmBinBuf, modelBuf] = await Promise.all([
      loadCachedOrFetchAsset(
        `${cacheOrigin}/__pose_cache__/${TASKS_VISION_VERSION}/${wasmJsName}`,
        getWasmMirrors(wasmJsName),
        'application/javascript; charset=utf-8',
        322000,
        (l, t) => {
          progressMap.js = l;
          progressMap.jsTot = t;
          reportCombined();
        },
      ),
      loadCachedOrFetchAsset(
        `${cacheOrigin}/__pose_cache__/${TASKS_VISION_VERSION}/${wasmBinName}`,
        getWasmMirrors(wasmBinName),
        'application/wasm',
        11150000,
        (l, t) => {
          progressMap.wasm = l;
          progressMap.wasmTot = t;
          reportCombined();
        },
      ),
      loadCachedOrFetchAsset(
        `${cacheOrigin}/__pose_cache__/models/${modelPath.split('/').pop() || 'pose_landmarker_lite.task'}`,
        getModelMirrors(modelPath),
        'application/octet-stream',
        5777000,
        (l, t) => {
          progressMap.model = l;
          progressMap.modelTot = t;
          reportCombined();
        },
      ),
    ]);

    emitProgress(92, '正在初始化识别引擎…');

    const wasmJsUrl = URL.createObjectURL(
      new Blob([wasmJsBuf], { type: 'application/javascript' }),
    );
    const wasmBinUrl = URL.createObjectURL(
      new Blob([wasmBinBuf], { type: 'application/wasm' }),
    );

    try {
      const next = await createLandmarkerWithFallback(
        wasmJsUrl,
        wasmBinUrl,
        new Uint8Array(modelBuf),
        numPoses,
      );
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
      emitProgress(100, '姿态识别已就绪');
      return next;
    } finally {
      URL.revokeObjectURL(wasmJsUrl);
      URL.revokeObjectURL(wasmBinUrl);
    }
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
   * 初始化检测器（优先复用热态单例 0ms 完成；冷启动时多镜像 Brotli 并行拉取并永久缓存）。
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
   */
  detect(video: HTMLVideoElement, timestampMs: number): PoseResult {
    if (!this.landmarker || video.readyState < 2) {
      return createEmptyPoseResult(timestampMs);
    }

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
        visibility: lm.visibility ?? 0,
      }));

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
