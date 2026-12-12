/**
 * poseWarmup —— 轻量后台姿态模型预热工具。
 *
 * 在页面首屏完全加载完成（window.onload）且空闲后再于后台静默下载/编译 WASM 与模型，
 * 绝不与首屏资源抢占手机端网络带宽。
 */

import { LOCAL_MODEL_PATH } from '../constants/config';
import { warmupPoseDetector } from '../engine/poseDetector';

let warmupScheduled = false;

/** 在首屏 load 完毕且浏览器空闲后后台静默预热姿态识别模型（全局只触发一次） */
export function scheduleIdlePoseWarmup(): void {
  if (warmupScheduled || typeof window === 'undefined') {
    return;
  }
  warmupScheduled = true;

  const scheduleAfterLoad = () => {
    const trigger = () => {
      void warmupPoseDetector(LOCAL_MODEL_PATH);
    };
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (typeof ric === 'function') {
      ric(trigger, { timeout: 2500 });
    } else {
      window.setTimeout(trigger, 1200);
    }
  };

  if (document.readyState === 'complete') {
    scheduleAfterLoad();
  } else {
    window.addEventListener('load', scheduleAfterLoad, { once: true });
  }
}

/** 立即启动姿态识别模型预热（进入训练页时与摄像头授权并行执行） */
export function startPoseWarmupNow(): void {
  if (typeof window === 'undefined') {
    return;
  }
  warmupScheduled = true;
  void warmupPoseDetector(LOCAL_MODEL_PATH);
}
