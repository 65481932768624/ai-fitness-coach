/**
 * mobileFeedback —— 手机端原生体感增强（触觉震动 + 屏幕常亮 Wake Lock）。
 *
 * 全部能力做渐进增强检测，在桌面端或不支持的浏览器里静默降级。
 */

export type HapticKind = 'rep' | 'fault' | 'ready';

/** 触发手机端轻量触觉反馈 */
export function triggerHaptic(kind: HapticKind): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return;
  }
  try {
    if (kind === 'rep') {
      navigator.vibrate(25);
    } else if (kind === 'ready') {
      navigator.vibrate([35, 30, 35]);
    } else {
      // 耸肩/摇晃等错误提示采用双脉冲震动，拿在手里或放支架上都有清晰反馈
      navigator.vibrate([65, 45, 65]);
    }
  } catch {
    // 静默忽略
  }
}

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

/**
 * 训练期间保持手机屏幕常亮（防止路演或长时间跟练自动息屏）。
 * 返回清理函数，在暂停/结束训练或卸载组件时调用。
 */
export function acquireScreenWakeLock(): () => void {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  const nav = navigator as unknown as {
    wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
  };
  if (!nav.wakeLock?.request) {
    return () => {};
  }

  let sentinel: WakeLockSentinelLike | null = null;
  let active = true;

  const requestLock = () => {
    if (!active || document.visibilityState !== 'visible') {
      return;
    }
    void nav.wakeLock
      ?.request('screen')
      .then((s) => {
        if (!active) {
          void s.release().catch(() => {});
          return;
        }
        sentinel = s;
      })
      .catch(() => {
        // 低电量模式或权限拒绝时静默降级
      });
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      requestLock();
    }
  };

  requestLock();
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    active = false;
    document.removeEventListener('visibilitychange', onVisibility);
    if (sentinel) {
      void sentinel.release().catch(() => {});
      sentinel = null;
    }
  };
}
