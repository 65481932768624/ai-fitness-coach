/**
 * BottomTabBar —— 全局常驻底部导航（手机端 < 768px）。
 *
 * 挂在路由容器之外、只渲染一次：
 *  - 不受页面切换动画影响，始终固定在屏幕底部，任何滚动位置都能直接切换；
 *  - 切换 Tab 时组件不重建，高亮胶囊能连续地弹簧滑动到新位置。
 * 实时训练页和动作演示页是全屏沉浸页，不显示底栏。
 */
import { Bot, Calendar, Coffee, Home, Layers } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { triggerHaptic } from '../utils/haptics';

export const NAV_ITEMS = [
  { to: '/', label: '首页', icon: Home, end: true },
  { to: '/exercises', label: '动作库', icon: Layers, end: false },
  { to: '/nutrition', label: '饮食', icon: Coffee, end: false },
  { to: '/plans', label: '计划', icon: Calendar, end: false },
  { to: '/coach', label: '教练', icon: Bot, end: false },
];

/** 沉浸式页面不显示底栏 */
export function isImmersiveRoute(pathname: string): boolean {
  return pathname.startsWith('/training/') || pathname.startsWith('/exercise/');
}

export function BottomTabBar(): JSX.Element | null {
  const { pathname } = useLocation();
  if (isImmersiveRoute(pathname)) return null;

  const activeTabIndex = NAV_ITEMS.findIndex((item) =>
    item.end ? pathname === item.to : pathname.startsWith(item.to),
  );

  return (
    <nav
      aria-label="底部导航"
      className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-slate-900/[.06] bg-white/95 shadow-[0_-12px_32px_-16px_rgba(15,35,65,0.12)] backdrop-blur-xl md:hidden"
    >
      <div className="relative mx-auto grid h-[64px] max-w-md grid-cols-5 items-center px-1.5">
        {activeTabIndex >= 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1.5 top-[9px] flex h-[30px] items-center justify-center"
            style={{
              width: 'calc((100% - 12px) / 5)',
              transform: `translate3d(${activeTabIndex * 100}%, 0, 0)`,
              transition: 'transform 340ms cubic-bezier(0.34, 1.45, 0.64, 1)',
            }}
          >
            <span className="h-full w-12 rounded-full bg-gradient-to-r from-[#56B8FF]/[.22] to-[#3EE8BC]/[.32] shadow-[0_4px_14px_-4px_rgba(62,232,188,0.55)]" />
          </span>
        )}
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            replace
            onClick={() => triggerHaptic('light')}
            className={({ isActive }) =>
              `relative z-10 flex flex-col items-center justify-center gap-0.5 py-1 transition-transform duration-150 active:scale-90 ${
                isActive ? 'text-[#0A8A6E]' : 'text-ink-400 active:text-ink-900'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <span
                  className={`flex h-7 w-11 items-center justify-center rounded-full transition-transform duration-300 ${
                    isActive ? 'scale-110' : 'scale-100'
                  }`}
                >
                  <Icon size={19} strokeWidth={isActive ? 2.4 : 1.9} />
                </span>
                <span
                  className={`text-[10.5px] leading-none transition-colors ${
                    isActive ? 'font-bold text-ink-900' : 'font-normal'
                  }`}
                >
                  {label}
                </span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
