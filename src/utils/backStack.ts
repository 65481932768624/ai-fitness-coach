/**
 * backStack —— 安卓返回键的弹层优先级栈。
 *
 * 打开的弹窗 / 抽屉在这里登记关闭函数；按下系统返回键时先关最上层弹层，
 * 没有弹层时才交给路由后退（见 components/BackButtonBridge.tsx）。
 */
import { useEffect, useRef } from 'react';
import type { NavigateFunction } from 'react-router-dom';

type Closer = () => void;

const stack: Closer[] = [];

/** 关闭最上层弹层；有弹层被关闭时返回 true */
export function popTopOverlay(): boolean {
  const top = stack.pop();
  if (!top) return false;
  top();
  return true;
}

/** 弹层处于 open 状态时登记到返回栈，关闭或卸载时自动移除 */
export function useBackClose(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const closer: Closer = () => closeRef.current();
    stack.push(closer);
    return () => {
      const idx = stack.lastIndexOf(closer);
      if (idx >= 0) stack.splice(idx, 1);
    };
  }, [open]);
}

/**
 * 安全返回上一页：有应用内路由历史时后退一步，
 * 冷启动/替换跳转导致历史栈为空时直接回到指定兜底路由（默认首页），避免跌出 WebView。
 */
export function goBackSafely(navigate: NavigateFunction, fallback = '/'): void {
  const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
  if (idx > 0) {
    navigate(-1);
  } else {
    navigate(fallback, { replace: true });
  }
}
