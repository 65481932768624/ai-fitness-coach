/**
 * BackButtonBridge —— 把安卓系统返回键接到应用内导航。
 *
 * 原生 MainActivity 拦截返回键后调用 window.__formedgeBack()：
 *   1. 有弹窗 / 抽屉 → 关闭最上层，停留在当前页；
 *   2. 不在首页 → 有应用内历史就后退一步，没有（例如冷启动直达深链）就回首页；
 *   3. 已在首页 → 返回 'unhandled'，由原生层执行「再按一次退出」。
 */
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { popTopOverlay } from '../utils/backStack';

declare global {
  interface Window {
    __formedgeBack?: () => 'handled' | 'unhandled';
    __formedgeTrainingBack?: () => boolean;
  }
}

export function BackButtonBridge(): null {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    window.__formedgeBack = () => {
      if (popTopOverlay()) return 'handled';
      if (window.__formedgeTrainingBack?.()) return 'handled';
      if (pathname === '/') return 'unhandled';

      const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
      if (idx > 0) {
        navigate(-1);
      } else {
        navigate('/', { replace: true });
      }
      return 'handled';
    };
    return () => {
      delete window.__formedgeBack;
    };
  }, [navigate, pathname]);

  return null;
}
