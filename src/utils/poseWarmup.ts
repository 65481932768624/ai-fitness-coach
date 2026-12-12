/**
 * poseWarmup —— 轻量懒加载后台预热工具。
 *
 * 通过动态 import 触发 MediaPipe WASM 与本地姿态模型预热，
 * 不会把 @mediapipe/tasks-vision 打进首页/动作库首屏包。
 */

import { LOCAL_MODEL_PATH } from '../constants/config';

let warmupScheduled = false;

/** 在浏览器空闲时后台静默预热姿态识别模型（全局只触发一次） */
export function scheduleIdlePoseWarmup(): void {
  if (warmupScheduled || typeof window === 'undefined') {
    return;
  }
  warmupScheduled = true;

  const trigger = () => {
    void import('../engine/poseDetector')
      .then((m) => m.warmupPoseDetector(LOCAL_MODEL_PATH))
      .catch(() => {
        // 预热失败静默忽略，进入训练页时再正常加载
      });
  };

  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === 'function') {
    ric(trigger, { timeout: 1500 });
  } else {
    window.setTimeout(trigger, 800);
  }
}

/** 立即启动姿态识别模型预热（用于进入训练页时与摄像头授权并行执行） */
export function startPoseWarmupNow(): void {
  if (typeof window === 'undefined') {
    return;
  }
  warmupScheduled = true;
  void import('../engine/poseDetector')
    .then((m) => m.warmupPoseDetector(LOCAL_MODEL_PATH))
    .catch(() => {});
}
