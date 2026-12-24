# 给 Antigravity 的执行指令 · 移动端落地 + 大模型动作判定

> 由「需求理解与指令编排器」转译，2026-12-10
> 对应仓库：`E:\dev-tools\fitness-coach\source-code`
> 现状文档：`docs/project-status.md`（同目录，必读）

---

## 【任务目标】

把现有纯前端 Web 版 AI 健身教练（React 18 + Vite 5 + MediaPipe PoseLandmarker WASM）做成**可安装的手机 App（Android 优先）**，并让「动作是否正确」的判定在**手机端实时可用、可被大模型增强**。

---

## 【上下文】

**项目现状**（详见 `docs/project-status.md`）

- 代码规模：75 个 TS/TSX，18,911 行；测试 195/195 通过（`node tests/run-tests.mjs`）
- 动作库：155 个动作 / 334 条规则；知识块 1331
- 线上：https://65481932768624.github.io/ai-fitness-coach/ （main `b958403`）
- 技术栈：Vite 5 + React 18.3 + TS 5.5 + Tailwind 3.4 + `@mediapipe/tasks-vision` 0.10.14 + HashRouter
- 模型：`public/models/pose_landmarker_lite.task`（5.6MB，自托管）

**三层架构（物理限制决定，不要推翻）**

| 层 | 频率 | 执行者 | 现状 |
|---|---|---|---|
| L1 逐帧 | 33ms | 规则引擎（334 条） | 在用 |
| L2 每次动作 | ~2s | 大模型（OpenAI 兼容） | 链路通，质量未实测 |
| L3 每组 | ~30s | 大模型归因 | 未实现 |

**已知缺口**（不要在本次任务里顺手扩范围）

- IndexedDB `storage.ts` 写完但无页面调用
- 自校准 `importCalibrationProfile`/`exportCalibrationProfile` 从未被调用
- L3 归因总结未开始
- Capacitor 打包未开始
- 耸肩检测已停用（耳肩距无法区分真耸肩）

**用户原话（润色后）**

> 我要一个能实时检测动作是否正确的**手机软件**，最好能接入大模型帮助判断动作是否正确。

---

## 【交付物】

1. **移动端选型对比（≤1 页）**：3 条路线的成本/性能/风险对比 + 推荐 + 明确标注「需用户决策」
   - A：Capacitor 包壳 + WebView 内跑现有 MediaPipe WASM（复用全部现有代码）
   - B：Capacitor + `@capawesome-team/capacitor-mlkit` 的 `pose-detection` 子包（原生 MLKit，检测层需替换）
   - C：React Native + `react-native-vision-camera` + MediaPipe（重写前端）
2. **Android 可运行链路**：`npx cap run android` 或 debug APK 可跑通 摄像头 → 33 点 → 现有引擎 → 实时骨架叠加 + 计数 + 语音纠正
3. **手机端实测数据**：帧率、单帧耗时（ms）、内存、连续 3 分钟发热情况——给真实数字，不接受「应该很快」
4. **代码改动**（最小必要）：Capacitor 配置、Android 相机权限、模型资源路径、WebView 性能开关（硬件加速 / `webContentsDebuggingEnabled`）、后台与锁屏行为
5. **变更说明 + 验证步骤 + 剩余风险**

---

## 【执行约束】

### 默认约束

- 直接围绕任务目标执行，不要过度防御性思考。
- 不要反复确认已经明确的事项；不要输出泛化风险清单；不要因一般不确定性停止执行。
- 先给出不超过 5 步的简短计划，然后立即执行；仅当操作不可逆、高成本、涉及安全合规或存在多个互斥方向时暂停，并一次性说明原因和默认建议。
- 采用最小必要改动，不擅自扩大范围、重构无关代码或增加未要求功能。
- 遇到不确定选择时，采用最小可逆默认方案，并在结果中标注假设。
- 不替用户做项目决策；发现需决策项时列入「需用户决策项」。
- 完成后说明改了什么、如何验证、剩余风险，不要长篇自我辩护。

### 本任务专项约束

**1. 行动前先看 GitHub，能照搬就照搬，不要从零写**

| 参考项目 | 星 | 协议 | 为什么看它 |
|---|---|---|---|
| [`max79855/reppy`](https://github.com/max79855/reppy)（举举） | 1 | MIT | **最接近的完整实现**：Capacitor 6 + `@mediapipe/tasks-vision` 0.10.22 + 10 个哑铃动作端侧纠错 + 188 条中英双语纠错配音 + 15 家大模型 BYO key + 单通道串行语音队列 + 3 帧确认后冷却的规则引擎。它的 `capacitor.config.json`、Android 权限配置、WebView 调优、APK 侧 CDP 验证脚本（`cdp_run.mjs` / `apk_live_check.mjs`）可直接照搬。 |
| [`capawesome-team/capacitor-mlkit`](https://github.com/capawesome-team/capacitor-mlkit)（`pose-detection` 子包） | 217 | Apache-2.0 | Capacitor 官方生态的原生 MLKit Pose Detection 封装，Android + iOS 双端。如果 WebView 帧率不达标，路线 B 就用它替换 `poseDetector.ts`。 |
| [`EndLess728/react-native-mediapipe-posedetection`](https://github.com/EndLess728/react-native-mediapipe-posedetection) | 31 | MIT | 仅当用户选路线 C 时参考：VisionCamera frame processor + MediaPipe，33 点、GPU 加速、Expo config plugin、New Architecture。 |
| [`gymcoach-app/gymcoach`](https://github.com/gymcoach-app/gymcoach) | 208 | — | 自托管 + BYO LLM 的 TS 参考实现，看它的 PWA 离线策略与 LLM 抽象层即可，不涉及姿态检测。 |

**2. 不许动的部分**

- 不改 `src/engine/` 里任何规则阈值与判定逻辑（334 条规则、平滑 α=0.4、摇晃 8°/9°/1.2、方向门控）
- 不改 155 动作库与 `refined-5.ts` 覆盖层
- 不改 L2 的 JSON 输出契约（`hasIssue/severity/issues/summary`）与 `JudgeScheduler` 频率控制
- 不动 HashRouter（GitHub Pages 静态托管的硬要求）

**3. 大模型接入方式不变**

沿用现有 OpenAI 兼容协议 + `localStorage` 存 key + 2.5s 超时静默降级。手机端只解决「网络与 CORS」问题，不换协议、不加后端。

**4. 手机端的已知硬约束（必须先解决再谈优化）**

- Android WebView 里 `getUserMedia` 需要 `android.permission.CAMERA` + 运行时授权 + `android:usesCleartextTraffic` 视情况
- 本地 `file://` 或 `https://localhost` 下 MediaPipe 的 WASM 与 `.task` 路径必须重设（现有代码假设站点根目录）
- WebView 默认不开 `SharedArrayBuffer`（缺 COOP/COEP），MediaPipe 会退化为单线程——这正是线上 GitHub Pages 的既有问题，手机端可以修掉
- iOS 需要 `NSCameraUsageDescription`，若本次只做 Android 就明确写出来

**5. 验证必须走完整链路**

`processFrame` 的完整顺序（含 `LandmarkSmoother`）不能绕过——早期验证直接调 `monitor.push()` 导致「测试通过但用户检测不到」。

---

## 【验收标准】

| # | 条件 | 判定方式 |
|---|---|---|
| 1 | `npm run build` 通过 | 命令退出码 0 |
| 2 | `node tests/run-tests.mjs` 仍 195/195 | 输出「总计: 195 \| 通过: 195 \| 失败: 0」 |
| 3 | Android 真机或模拟器能启动、能授权相机、能看到 33 点骨架叠加 | 截图或录屏 |
| 4 | 做一次深蹲被正确计数 1 次，违规时出语音/文字提示 | 截图 + 日志 |
| 5 | 给出实测帧率与单帧耗时（ms），含对比：WebView vs 浏览器 | 数字表格 |
| 6 | 配 key 后手机端 L2 面板有模型返回；不配 key / 断网 / 超时 → 静默降级，训练不中断 | 两种状态各测一次 |
| 7 | 一页选型对比，3 条路线 + 推荐 + 需决策项 | 文档 |

---

## 【需用户决策项】

| # | 决策 | 选项 | 影响 | 默认建议（不替用户拍板） |
|---|---|---|---|---|
| 1 | 打包路线 | A 包壳复用 / B 原生 MLKit 替换检测层 / C RN 重写 | A 最快（1–2 天）但受 WebView 帧率限制；B 中（3–5 天）性能好但要重写 `poseDetector.ts` 与坐标系；C 最慢（2 周+）最彻底 | 先 A 跑通拿实测数据，再按数据决定是否切 B |
| 2 | 平台优先级 | Android 优先 / iOS 同步 / 双端 | iOS 需 Apple 开发者账号与签名，周期不可控 | Android 优先 |
| 3 | 大模型 key 归属 | 用户自备（现有方案）/ 内置代理服务 | 自备零成本但要用户配置；代理要服务器与费用 | 用户自备 |
| 4 | 是否本次接 L3 归因总结 | 接 / 不接 | 接则范围扩大，需先有 IndexedDB 落库 | 不接，先把手机端跑通 |
| 5 | IndexedDB 与自校准是否本次接线 | 接 / 不接 | 不接则手机端关掉 App 数据全丢，体验残缺 | 只接 `saveSession`（最小一行），自校准仍留缺口 |
