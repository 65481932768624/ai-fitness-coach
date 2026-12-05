/**
 * App —— 路由表。
 *
 * 路由：
 * - `/`                    首页
 * - `/exercises`           动作选择
 * - `/training/:exerciseId` 实时训练
 * - `/result`              成绩页
 * - `/contraindications`   动作禁忌查询
 * - `/plans`               训练计划推荐
 * - `/plan-builder`        自建训练计划
 * - `*`                    兜底重定向首页
 */

import { Navigate, Route, Routes } from 'react-router-dom';
import { ActionSelectPage } from './pages/ActionSelectPage';
import { HomePage } from './pages/HomePage';
import { LiveTrainingPage } from './pages/LiveTrainingPage';
import { ResultPage } from './pages/ResultPage';
import { ContraindicationPage } from './pages/ContraindicationPage';
import { lazy, Suspense } from 'react';

/*
 * 问答页按需加载。
 * 它带着 1331 个知识块（约 130 KB），进首屏会让 bundle 涨 126 KB。
 * 用户不点问答就不该付这个代价。
 */
const CoachChatPage = lazy(() =>
  import('./pages/CoachChatPage').then((m) => ({ default: m.CoachChatPage })),
);
import { PlanPage } from './pages/PlanPage';
import { PlanBuilderPage } from './pages/PlanBuilderPage';

export function App(): JSX.Element {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/exercises" element={<ActionSelectPage />} />
      <Route path="/training/:exerciseId" element={<LiveTrainingPage />} />
      <Route path="/result" element={<ResultPage />} />
      <Route path="/contraindications" element={<ContraindicationPage />} />
      <Route
        path="/coach"
        element={
          <Suspense fallback={<div className="p-8 text-center text-[13px] text-ink-400">加载中…</div>}>
            <CoachChatPage />
          </Suspense>
        }
      />
      <Route path="/plans" element={<PlanPage />} />
      <Route path="/plan-builder" element={<PlanBuilderPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default App;
