/**
 * Layout —— 《态界 · FormEdge》v2.1 冰晶瓷白原生手机端骨架。
 *
 * 手机端（<768px）：顶部轻盈磨砂栏 + 底部纯白悬浮 5 键 TabBar（首页 / 动作库 / 饮食 / 计划 / 教练）；
 * 桌面端（>=768px）：顶部通透玻璃导航胶囊，无冗余占屏。
 */

import { useState, type ReactNode } from 'react';
import { Activity, Search, ShieldCheck } from 'lucide-react';
import { Link, NavLink } from 'react-router-dom';
import { NAV_ITEMS } from './BottomTabBar';
import { SafetyCheckModal } from './SafetyCheckModal';
import { StorageNotice } from './StorageNotice';
import { wellnessStore } from '../store/wellnessStore';

export interface LayoutProps {
  children: ReactNode;
  /** 沉浸式页面（实时训练 / 动作演示）不显示全局底栏，底部留白更少 */
  hideBottomNav?: boolean;
  /** 顶部是否悬浮透明 */
  overlayHeader?: boolean;
  /** 紧凑无外边距容器（如动作库左右分栏） */
  flush?: boolean;
}

export function Layout({
  children,
  hideBottomNav = false,
  overlayHeader = false,
  flush = false,
}: LayoutProps): JSX.Element {
  const [safetyOpen, setSafetyOpen] = useState(false);
  const checkedToday = wellnessStore.isSafetyCheckedToday();

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink-900">
      {/* 顶部通透瓷白导航栏 */}
      <header
        className={`safe-top sticky top-0 z-40 transition-colors ${
          overlayHeader
            ? 'bg-transparent'
            : 'border-b border-slate-900/[.06] bg-[#F4F7FB]/85 backdrop-blur-xl'
        }`}
      >
        <div className="mx-auto flex max-w-[1160px] items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <Link to="/" className="group flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-[13px] text-[#0A1B2E] shadow-glow transition-transform group-active:scale-95"
              style={{
                backgroundImage: 'linear-gradient(135deg, #56B8FF 0%, #3EE8BC 100%)',
              }}
            >
              <Activity size={18} strokeWidth={2.6} />
            </span>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="text-[15.5px] font-bold tracking-tight text-ink-900">态界</span>
                <span className="bg-aqua-bar bg-clip-text text-[12.5px] font-bold tracking-wide text-transparent">
                  FormEdge
                </span>
              </div>
              <div className="text-[10px] text-ink-400">端侧 AI 姿态矫正 · 个性化饮食</div>
            </div>
          </Link>

          {/* 桌面端玻璃导航胶囊 */}
          <nav
            aria-label="主导航"
            className="hidden items-center gap-1 rounded-full border border-slate-900/[.06] bg-white/90 p-1 shadow-soft md:flex"
          >
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-all ${
                    isActive
                      ? 'bg-aero-cta font-semibold text-[#0A1B2E] shadow-soft'
                      : 'text-ink-500 hover:bg-paper-soft hover:text-ink-900'
                  }`
                }
              >
                <Icon size={14} strokeWidth={2.2} />
                {label}
              </NavLink>
            ))}
          </nav>

          {/* 右侧快捷搜索 + 练前 60 秒自检 */}
          <div className="flex items-center gap-2">
            <Link
              to="/search"
              aria-label="搜索动作"
              className="icon-btn"
            >
              <Search size={16} strokeWidth={2.2} />
            </Link>
            <button
              type="button"
              onClick={() => setSafetyOpen(true)}
              aria-label="练前60秒安全自检"
              className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold transition active:scale-95 ${
                checkedToday
                  ? 'border-mint/35 bg-mint/10 text-mint'
                  : 'border-slate-900/[.07] bg-white text-ink-700 shadow-soft hover:border-azure/35'
              }`}
            >
              <ShieldCheck size={15} strokeWidth={2.3} />
              <span className="hidden sm:inline">{checkedToday ? '今日已自检' : '安全自检'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* 本地离线安全存储提醒（已关闭时不占位） */}
      <StorageNotice />

      {/* 页面主体内容 */}
      <main
        className={`flex-1 ${
          flush
            ? 'w-full'
            : 'mx-auto w-full max-w-[1160px] px-4 pt-3 sm:px-6 sm:pt-5'
        } ${hideBottomNav ? 'pb-8' : 'pb-[88px] md:pb-12'}`}
      >
        {children}
      </main>

      {/* 手机端底部导航由 App 层的 BottomTabBar 全局常驻渲染（不受页面切换动画影响） */}

      <SafetyCheckModal open={safetyOpen} onClose={() => setSafetyOpen(false)} />
    </div>
  );
}

export default Layout;
