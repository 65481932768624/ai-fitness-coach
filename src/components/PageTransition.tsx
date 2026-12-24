/**
 * PageTransition —— 路由切换淡入。
 *
 * 只动画 opacity：transform / filter / will-change:transform 会让祖先成为
 * position:fixed 的包含块，导致页面内的固定底栏、抽屉、弹窗被"钉"在内容底部
 * （这正是之前"必须滑到最底才能切换页面"的原因）。opacity 不会产生这个问题。
 */
import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

export function PageTransition({ children }: { children: ReactNode }): JSX.Element {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div key={pathname} className="animate-page-fade">
      {children}
    </div>
  );
}
