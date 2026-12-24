import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initGlobalAudioUnlock } from './engine/audioCuePlayer';
import './index.css';

// 全局首触解锁 Web Audio 上下文（覆盖微信内置浏览器与 iOS Safari）
initGlobalAudioUnlock();

/*
 * ============ 为什么用 HashRouter 而不是 BrowserRouter ============
 *
 * 部署在 GitHub Pages 项目页（/ai-fitness-coach/）时，
 * BrowserRouter 有硬伤：它用真实路径（/exercises、/training/xxx），
 * 但 GitHub Pages 是纯静态托管，服务器上没有这些路径对应的文件。
 *
 * 后果：
 * - 直接访问 /exercises 或刷新该页面 → 服务器返回 404
 * - 控制台看到 `exercises:1 Failed to load resource: 404`
 * - 只能靠 404.html 复制一份 index.html 兜底，多一次请求且有闪烁
 *
 * HashRouter 把路由放在 `#` 后面（/#/exercises）：
 * - `#` 之后的内容不会发给服务器，永远是同一个 index.html
 * - 刷新、直接分享链接、前进后退都正常
 * - 不需要 404.html 兜底，没有额外请求
 *
 * 代价是 URL 里多一个 `#`，对训练类工具没有影响。
 */

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('未找到 #root 挂载节点，请检查 index.html');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <HashRouter>
        <App />
      </HashRouter>
    </ErrorBoundary>
  </React.StrictMode>,
);

/*
 * ============ Service Worker 注册 ============
 *
 * 只在生产环境注册：开发时 SW 会缓存模块导致热更新失效。
 *
 * 策略：
 * - 不阻塞首屏渲染（load 之后再注册）
 * - 失败静默：SW 不可用不影响功能，只是不能离线
 * - 不主动 skipWaiting 打断训练：新版本在下次打开时生效
 */
const viteEnv = (import.meta as unknown as { env?: { PROD?: boolean; BASE_URL?: string } }).env;
const isNativeApk = Boolean(
  (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
);
if ('serviceWorker' in navigator && viteEnv?.PROD && !isNativeApk) {
  window.addEventListener('load', () => {
    const base = viteEnv.BASE_URL || '/';
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .catch((err) => {
        console.warn('[sw] 注册失败，离线功能不可用', err);
      });
  });
}
