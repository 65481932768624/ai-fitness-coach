/**
 * sw.js —— Service Worker（离线可用）。
 *
 * ============ 缓存策略 ============
 *
 * 分三类资源，用不同策略：
 *
 * 1. **应用外壳**（index.html、JS、CSS）
 *    → stale-while-revalidate：先用缓存秒开，后台静默更新
 *    训练中网络断不断都不影响，下次打开自动用新版
 *
 * 2. **MediaPipe 模型和 WASM**（.task、.wasm、.data）
 *    → cache-first：这些文件大（5.6MB）且几乎不变，优先用缓存
 *    首次下载后永久可用，离线也能检测
 *
 * 3. **其他**（图标、字体）
 *    → cache-first，带过期清理
 *
 * ============ 为什么不用 Workbox ============
 *
 * Workbox 会增加约 40 KB 的运行时开销，而这个应用的缓存逻辑
 * 简单到不需要框架。手写 100 行足够，且完全可控。
 *
 * ============ 版本管理 ============
 *
 * CACHE_VERSION 变更时，旧缓存会在 activate 阶段清理。
 * 部署新版本时改这个常量即可。
 */

const CACHE_VERSION = 'v26';
const SHELL_CACHE = `shell-${CACHE_VERSION}`;
const MODEL_CACHE = `model-${CACHE_VERSION}`;
const STATIC_CACHE = `static-${CACHE_VERSION}`;

/** 需要预缓存的入口文件 */
const SHELL_ASSETS = ['./', './index.html'];

/**
 * 判断是否是模型/WASM 资源。
 * 这些文件大且不变，用 cache-first。
 */
function isModelAsset(url) {
  return (
    url.pathname.endsWith('.task') ||
    url.pathname.endsWith('.wasm') ||
    url.pathname.endsWith('.data') ||
    url.pathname.includes('/mediapipe/') ||
    url.pathname.includes('/models/')
  );
}

/** 判断是否是构建产物或预录语音包（可长期缓存） */
function isHashedAsset(url) {
  return (
    /\/assets\/.+-[A-Za-z0-9_-]{8}\.(js|css|woff2?)$/.test(url.pathname) ||
    url.pathname.includes('/audio/cues/') ||
    url.pathname.includes('/images/exercises/')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch((err) => {
        // 预缓存失败不阻塞安装：网络问题时仍可运行
        console.warn('[sw] 预缓存失败', err);
        return self.skipWaiting();
      }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                k.startsWith('shell-') ||
                k.startsWith('model-') ||
                k.startsWith('static-'),
            )
            .filter(
              (k) => k !== SHELL_CACHE && k !== MODEL_CACHE && k !== STATIC_CACHE,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // 只处理 GET；POST 等直接放行
  if (req.method !== 'GET') {
    return;
  }
  const url = new URL(req.url);
  // 跨域资源或带 Range 的视频流不接管（防止 iOS/微信 206 Partial Content 视频播放异常）
  if (
    url.origin !== self.location.origin ||
    req.headers.has('range') ||
    url.pathname.endsWith('.mp4') ||
    url.pathname.endsWith('.webm')
  ) {
    return;
  }

  // 模型与 WASM：cache-first（首次下载后永久走本地缓存，与 3ce1232 一致）
  if (isModelAsset(url)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(MODEL_CACHE).then((c) => c.put(req, clone));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // 带 hash 的构建产物：cache-first（内容变了文件名就变，不会过期）
  if (isHashedAsset(url)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(STATIC_CACHE).then((c) => c.put(req, clone));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // 应用外壳与其他：stale-while-revalidate
  event.respondWith(
    caches.match(req).then((hit) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, clone));
          }
          return res;
        })
        .catch(() => hit);
      return hit || network;
    }),
  );
});
