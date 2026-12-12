/**
 * Layout —— 全局骨架（深色顶栏 + 内容区 + 页脚）。
 *
 * v4：顶栏整条压成深墨绿，与首页 Hero、训练视频框同色系，
 * 于是"深色"成了品牌的上半身，纸白是下半身；导航项收进一枚深色玻璃胶囊，
 * 选中态用白实心反色——这是深色条上最省力的层级表达。
 */

import { Activity, Search, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { StorageNotice } from './StorageNotice';

export interface LayoutProps {
  /** 内容 */
  children: ReactNode;
  /** 顶栏浮在页面上（首页首屏用，照片要顶到窗口最上沿） */
  overlayHeader?: boolean;
}

/** 顶栏导航项 */
function navClass({ isActive }: { isActive: boolean }): string {
  return [
    'shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] transition-colors sm:px-3.5 sm:py-1.5 sm:text-[13px]',
    isActive ? 'bg-white font-medium text-deep' : 'text-white/65 hover:text-white',
  ].join(' ');
}

export function Layout({ children, overlayHeader = false }: LayoutProps): JSX.Element {
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip">
      <header
        className={
          overlayHeader
            ? 'safe-top absolute inset-x-0 top-0 z-40'
            : 'safe-top sticky top-0 z-40 border-b border-white/[.06] bg-deep/95 backdrop-blur-xl'
        }
      >
        <div className="relative mx-auto flex h-[56px] w-full max-w-[1180px] items-center justify-between gap-2 px-3 sm:h-[64px] sm:gap-3 sm:px-8">
          <Link to="/" className="group flex shrink-0 items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-lime text-deep transition-transform duration-300 group-hover:scale-[1.06]">
              <Activity size={15} strokeWidth={2.4} />
            </span>
            <span className="hidden flex-col leading-none sm:flex">
              <span className="text-[13.5px] font-semibold tracking-tight text-white">
                AI 健身教练
              </span>
              <span className="mt-[5px] text-[8px] font-medium uppercase tracking-[.26em] text-white/35">
                Posture Coach
              </span>
            </span>
          </Link>

          <nav
            aria-label="主导航"
            className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-full border border-white/[.08] bg-white/[.06] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <NavLink to="/" end className={navClass}>
              首页
            </NavLink>
            <NavLink to="/exercises" className={navClass}>
              动作库
            </NavLink>
            <NavLink to="/plans" className={navClass}>
              训练计划
            </NavLink>
            <NavLink to="/contraindications" className={navClass}>
              禁忌查询
            </NavLink>
            <NavLink to="/coach" className={navClass}>
              教练问答
            </NavLink>
          </nav>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <Link
              to="/search"
              aria-label="搜索动作"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[.12] bg-white/[.08] text-white/80 transition hover:bg-white/[.16] hover:text-white"
            >
              <Search size={14} strokeWidth={2.2} />
            </Link>
            <span className="hidden items-center gap-1.5 text-[11px] text-white/40 lg:flex">
              <ShieldCheck size={13} className="text-lime" strokeWidth={2} />
              本地运行 · 不上传
            </span>
            <Link
              to="/exercises"
              className="hidden rounded-full bg-white px-4 py-2 text-[12.5px] font-medium text-deep transition hover:bg-white/90 sm:block"
            >
              开始训练
            </Link>
          </div>
        </div>
      </header>

      {/* 存储失败提示：粘在顶栏下方，不占用内容流 */}
      <StorageNotice />

      <main
        className={`mx-auto w-full max-w-[1180px] flex-1 px-4 pb-20 sm:px-8 ${
          overlayHeader ? '' : 'pt-4 sm:pt-6'
        }`}
      >
        {children}
      </main>

      <footer className="border-t border-line/80">
        <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-3 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-deep text-lime">
              <Activity size={11} strokeWidth={2.4} />
            </span>
            <p className="text-[11.5px] text-ink-400">
              姿态识别与画面处理全部在本机完成，不上传服务器
            </p>
          </div>
          <p className="text-[11.5px] text-ink-300">
            训练记录仅存本机浏览器 · 清除缓存会丢失
          </p>
        </div>
      </footer>
    </div>
  );
}

export default Layout;
