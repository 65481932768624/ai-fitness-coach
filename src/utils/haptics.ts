/**
 * haptics.ts —— 轻量原生触觉反馈与指针按压光波工具。
 * 在 Android APK (Capacitor WebView) 下自动触发细腻短震动；
 * 在所有端上提供零布局抖动（GPU transform/opacity）的点击涟漪光波。
 */
import type React from 'react';

export function triggerHaptic(type: 'light' | 'medium' | 'success' = 'light'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (type === 'light') navigator.vibrate(8);
      else if (type === 'medium') navigator.vibrate(14);
      else navigator.vibrate([10, 35, 14]);
    }
  } catch {
    // 非支持设备静默跳过
  }
}

export function spawnTapRipple(
  event: React.MouseEvent<HTMLElement> | React.PointerEvent<HTMLElement>,
  tone: 'aqua' | 'light' | 'mint' = 'aqua',
): void {
  const target = event.currentTarget;
  if (!target) return;
  const rect = target.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 1.4;
  const x = (event.clientX || rect.left + rect.width / 2) - rect.left - size / 2;
  const y = (event.clientY || rect.top + rect.height / 2) - rect.top - size / 2;

  const wave = document.createElement('span');
  wave.className = `tap-ripple-wave tap-ripple-${tone}`;
  wave.style.width = `${size}px`;
  wave.style.height = `${size}px`;
  wave.style.left = `${x}px`;
  wave.style.top = `${y}px`;

  if (getComputedStyle(target).position === 'static') {
    target.style.position = 'relative';
  }
  target.appendChild(wave);
  window.setTimeout(() => {
    wave.remove();
  }, 520);
}
