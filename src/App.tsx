/**
 * App —— 路由表。
 *
 * 核心高频页面（首页、动作库、搜索页、训练页、结果页、训练计划）全部同步打入主包：
 * 精简为 37 个动作后主包极轻，一次加载后所有核心页面切换 0ms 瞬开、零「加载中…」等待、
 * 零多余 HTTP 往返（彻底解决手机端/弱网切换页面卡顿，也不再被后台 17MB WASM 预热阻塞）。
 *
 * 仅大体积次级资料页（教练问答 286KB 知识库、禁忌查询、自建计划）保持按需加载。
 */

import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ActionSelectPage } from './pages/ActionSelectPage';
import { ExerciseDemoPage } from './pages/ExerciseDemoPage';
import { HomePage } from './pages/HomePage';
import { LiveTrainingPage } from './pages/LiveTrainingPage';
import { PlanPage } from './pages/PlanPage';
import { ResultPage } from './pages/ResultPage';
import { SearchPage } from './pages/SearchPage';

/** 次级懒加载页面的统一占位 */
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

const ContraindicationPage = lazy(() =>
  import('./pages/ContraindicationPage').then((m) => ({ default: m.ContraindicationPage })),
);
const CoachChatPage = lazy(() =>
  import('./pages/CoachChatPage').then((m) => ({ default: m.CoachChatPage })),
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
        <Route path="/exercise/:exerciseId" element={<ExerciseDemoPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/training/:exerciseId" element={<LiveTrainingPage />} />
        <Route path="/result" element={<ResultPage />} />
        <Route path="/plans" element={<PlanPage />} />
        <Route path="/contraindications" element={<ContraindicationPage />} />
        <Route path="/coach" element={<CoachChatPage />} />
        <Route path="/plan-builder" element={<PlanBuilderPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default App;
