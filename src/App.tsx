/**
 * App —— 路由表（全部按需加载）。
 *
 * ============ 为什么要全量分包 ============
 *
 * 之前只有问答页是 lazy 的，其余 7 个页面全部打进首屏 bundle。
 * 首屏 bundle 674 KB（gzip 204 KB），其中：
 *
 * - LiveTrainingPage 带着 MediaPipe 调用、画布渲染、规则引擎
 * - ActionSelectPage 带着 155 个动作的完整配置
 * - PlanBuilderPage 带着计划生成逻辑
 *
 * 但用户打开首页时**一个都用不到**。首屏只需要 HomePage。
 *
 * 分包后：
 * - 首屏只加载 Home + 路由框架，预计降到 200 KB 以内
 * - 点「开始训练」才加载 MediaPipe 那套
 * - 移动端弱网下首屏快 3 倍以上
 *
 * ============ 为什么 HomePage 也分包 ============
 *
 * 虽然它是首屏页，但分包后主 bundle 只剩路由框架，
 * HomePage 作为独立 chunk 可以并行加载，总时间更短，
 * 而且缓存粒度更细（改 Home 不会让整个 bundle 失效）。
 */

import { Navigate, Route, Routes } from 'react-router-dom';
import { lazy, Suspense } from 'react';

/** 统一的加载占位 */
function PageFallback(): JSX.Element {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="text-center">
        <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-ink-200 border-t-brand-500" />
        <div className="text-[13px] text-ink-400">加载中…</div>
      </div>
    </div>
  );
}

const HomePage = lazy(() =>
  import('./pages/HomePage').then((m) => ({ default: m.HomePage })),
);
const ActionSelectPage = lazy(() =>
  import('./pages/ActionSelectPage').then((m) => ({ default: m.ActionSelectPage })),
);
const SearchPage = lazy(() =>
  import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })),
);
const LiveTrainingPage = lazy(() =>
  import('./pages/LiveTrainingPage').then((m) => ({ default: m.LiveTrainingPage })),
);
const ResultPage = lazy(() =>
  import('./pages/ResultPage').then((m) => ({ default: m.ResultPage })),
);
const ContraindicationPage = lazy(() =>
  import('./pages/ContraindicationPage').then((m) => ({ default: m.ContraindicationPage })),
);
const CoachChatPage = lazy(() =>
  import('./pages/CoachChatPage').then((m) => ({ default: m.CoachChatPage })),
);
const PlanPage = lazy(() =>
  import('./pages/PlanPage').then((m) => ({ default: m.PlanPage })),
);
const PlanBuilderPage = lazy(() =>
  import('./pages/PlanBuilderPage').then((m) => ({ default: m.PlanBuilderPage })),
);

export function App(): JSX.Element {
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/exercises" element={<ActionSelectPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/training/:exerciseId" element={<LiveTrainingPage />} />
        <Route path="/result" element={<ResultPage />} />
        <Route path="/contraindications" element={<ContraindicationPage />} />
        <Route path="/coach" element={<CoachChatPage />} />
        <Route path="/plans" element={<PlanPage />} />
        <Route path="/plan-builder" element={<PlanBuilderPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default App;
