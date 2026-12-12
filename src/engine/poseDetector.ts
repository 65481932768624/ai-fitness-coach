/**
 * PoseDetector —— 封装 MediaPipe PoseLandmarker。
 *
 * 保持 3ce1232 的原生流畅架构（原生流式加载 + GPU 加速 + 离开释放 WebGL 上下文，绝不冻结视频流），
 * 仅补上 WASM 多节点自动回退与单次初始化超时，兼顾加载速度与 30fps 流畅度。
 */

import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { MEDIAPIPE_WASM_MIRRORS, MEDIAPIPE_WASM_ROOT } from '../constants/config';
import type { Landmark, PoseResult } from '../types/pose';
import { createEmptyPoseResult } from '../types/pose';

/** 记录上次成功初始化的 WASM 节点，后续直接命中避免重复试错 */
let preferredWasmRoot: string | null = null;

function getOrderedWasmRoots(): string[] {
  const isLocal =
    typeof location !== 'undefined' &&
    (location.hostname === 'localhost' || location.hostname === '127.0.0.1');

  const list: string[] = [...MEDIAPIPE_WASM_MIRRORS];
  if (isLocal) {
    // 本地开发/预览优先用同源 /mediapipe
    const localRoot = list[list.length - 1];
    return [localRoot, ...list.slice(0, -1)];
  }
  if (preferredWasmRoot && list.includes(preferredWasmRoot)) {
    return [preferredWasmRoot, ...list.filter((r) => r !== preferredWasmRoot)];
  }
  return list.length > 0 ? list : [MEDIAPIPE_WASM_ROOT];
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timeout (${ms}ms)`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export class PoseDetector {
  private landmarker: PoseLandmarker | null = null;
  private lastTimestampMs = -1;
  private initialized = false;
  private activeModelPath = '';

  /**
   * 初始化检测器（加载 WASM + 模型，保持原生 GPU delegate 确保手机端 30fps 流畅度）。
   * @param modelPath 模型文件地址（本地 `/models/...` 或镜像 https 地址）
   * @param numPoses 同时检测的人体数量，默认 1
   */
  async init(modelPath: string, numPoses = 1): Promise<void> {
    if (this.initialized && this.activeModelPath === modelPath) {
      return;
    }
    if (this.initialized) {
      this.close();
    }

    const roots = getOrderedWasmRoots();
    let lastErr: unknown = null;

    for (const root of roots) {
      try {
        const vision = await FilesetResolver.forVisionTasks(root);
        this.landmarker = await withTimeout(
          PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelPath,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numPoses,
            minPoseDetectionConfidence: 0.5,
            minPosePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
            outputSegmentationMasks: false,
          }),
          12000,
          `PoseLandmarker(${root})`,
        );
        preferredWasmRoot = root;
        this.initialized = true;
        this.activeModelPath = modelPath;
        return;
      } catch (err) {
        lastErr = err;
        console.warn(`[PoseDetector] WASM 节点 ${root} 初始化失败，尝试下一节点`, err);
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('PoseLandmarker init failed');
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

    // MediaPipe 要求时间戳严格递增
    let ts = timestampMs;
    if (ts <= this.lastTimestampMs) {
      ts = this.lastTimestampMs + 1;
    }
    this.lastTimestampMs = ts;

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

  /** 释放 WebGL 与 WASM 资源（防止跨页面残留导致手机端视频帧冻结） */
  close(): void {
    try {
      this.landmarker?.close();
    } catch (error) {
      console.warn('[PoseDetector] 关闭失败', error);
    }
    this.landmarker = null;
    this.initialized = false;
    this.activeModelPath = '';
    this.lastTimestampMs = -1;
  }
}
