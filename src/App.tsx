/**
 * App —— 《态界 · FormEdge》v2.0 路由表。
 *
 * 所有高频主链路（首页 / 动作库 / 演示页 / 饮食营养 / 实时训练 / 战报 / 计划 / 搜索）全部同步打包，
 * 手机端与 Android APK 内切换 0ms 瞬开零卡顿；仅大体积资料页（教练问答 286KB、禁忌库、自建计划）懒加载。
 */

import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { BackButtonBridge } from './components/BackButtonBridge';
import { BottomTabBar } from './components/BottomTabBar';
import { PageTransition } from './components/PageTransition';
import { ToastProvider } from './components/ToastProvider';
import { ActionSelectPage } from './pages/ActionSelectPage';
import { ExerciseDemoPage } from './pages/ExerciseDemoPage';
import { HomePage } from './pages/HomePage';
import { LiveTrainingPage } from './pages/LiveTrainingPage';
import { NutritionPage } from './pages/NutritionPage';
import { PlanPage } from './pages/PlanPage';
import { ResultPage } from './pages/ResultPage';
import { SearchPage } from './pages/SearchPage';

function PageFallback(): JSX.Element {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-paper">
      <div className="text-center">
        <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-azure/20 border-t-mint" />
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
    <ToastProvider>
      <Suspense fallback={<PageFallback />}>
        <PageTransition>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/exercises" element={<ActionSelectPage />} />
            <Route path="/exercise/:exerciseId" element={<ExerciseDemoPage />} />
            <Route path="/nutrition" element={<NutritionPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/training/:exerciseId" element={<LiveTrainingPage />} />
            <Route path="/result" element={<ResultPage />} />
            <Route path="/plans" element={<PlanPage />} />
            <Route path="/contraindications" element={<ContraindicationPage />} />
            <Route path="/coach" element={<CoachChatPage />} />
            <Route path="/plan-builder" element={<PlanBuilderPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </PageTransition>
      </Suspense>
      <BottomTabBar />
      <BackButtonBridge />
    </ToastProvider>
  );
}

export default App;
