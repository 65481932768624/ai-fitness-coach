# AI 健身教练 · 源码与进展文档

> **项目路径**：`E:\dev-tools\fitness-coach\source-code`（git 仓库）
> **线上地址**：https://65481932768624.github.io/ai-fitness-coach/
> **当前版本**：main `b958403` / gh-pages `14fee59` / 线上包 `assets/index-BXdJcaO_.js`
> **文档更新**：2026-12-10
> **代码规模**：75 个 TS/TSX 文件，18,911 行；测试 195/195 通过

---

## 一、项目定位

纯前端的实时健身动作纠正应用。浏览器内 WASM 跑 MediaPipe BlazePose 检测 33 个关键点，逐帧判定动作质量，不标准时语音纠正。没有后端，所有数据留在本地。

### 设计原则

| 原则 | 含义 |
|---|---|
| **宁可放过，不可错杀** | 不确定时不报警。一次误报比十次漏报更伤害信任 |
| **AI 是增强，不是依赖** | 大模型挂了、没配 key、超时 → 静默退回纯规则，训练不中断 |
| **纯前端** | 无服务器、无账号、无上传。隐私由架构保证，不靠承诺 |
| **配置驱动** | 加动作只写配置，不改引擎代码 |

---

## 二、技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 构建 | Vite 5 + TypeScript 5.5 | `target: es2020` |
| 框架 | React 18.3 | 函数组件 + Hooks，无状态管理库 |
| 路由 | react-router-dom 6.26 | **HashRouter**（见 §6.1） |
| 样式 | Tailwind 3.4 | 自定义色板 `ink/paper/brand/lime/line` |
| 图标 | lucide-react 0.44 | |
| 姿态检测 | @mediapipe/tasks-vision 0.10.14 | BlazePose 33 点，`pose_landmarker_lite.task`（5.6MB，自托管） |
| 大模型 | OpenAI 兼容接口 | 不绑定厂商，5 家预设 |

**没有的依赖**：无状态管理库、无 UI 组件库、无图表库、无 i18n 库、无测试框架（自写 runner）。

---

## 三、目录结构

```
source-code/
├── public/
│   ├── models/pose_landmarker_lite.task   5.6MB 姿态模型（自托管）
│   ├── sw.js                              Service Worker
│   └── manifest.webmanifest               PWA 清单
├── scripts/build-pages.mjs                gh-pages 构建脚本
├── src/
│   ├── engine/          21 文件 / 5068 行   检测与判定核心
│   ├── exercises/       动作库（155 个动作 / 334 条规则）
│   ├── pages/           8 页面 / 3017 行
│   ├── components/      12 组件 / 1281 行
│   ├── services/        storage.ts / coachChat.ts / coachRag.ts
│   ├── hooks/           useCamera / usePoseEngine / useSpeech
│   ├── types/           类型定义
│   ├── constants/       landmarks.ts（33 点索引 + PAIRS/TRIPLES）
│   └── data/            coachKnowledge.ts（1331 知识块）
└── tests/engine.test.ts 195 条测试
```

---

## 四、引擎架构（核心）

### 4.1 三层检测架构

这是整个系统的骨架。**为什么必须分层**——物理限制决定：

```
摄像头 30fps  →  每帧 33ms
大模型一次调用 →  300-2000ms（慢 10-60 倍）
```

逐帧问大模型物理上不可能。所以：

| 层 | 频率 | 执行者 | 职责 |
|---|---|---|---|
| **L1 逐帧** | 33ms | 规则引擎 | 硬条件判定，保证不漏帧 |
| **L2 每次动作** | ~2 秒 | 大模型 | 看完整轨迹做语义判断 |
| **L3 每组** | ~30 秒 | 大模型 | 归因总结（**未实现**） |

### 4.2 单帧处理流水线

`PoseEngine.processFrame()` 的实际顺序：

```
video frame
   ↓
PoseDetector.detect()            MediaPipe 推理，得 33 点
   ↓
LandmarkSmoother.smooth()        指数平滑 α=0.4
   ↓
pushPostureMonitors(RAW, now)    ← 注意：用未平滑的原始点
   ├─ SwayMonitor.push()         摇晃判定
   └─ ShrugMonitor.push()        耸肩判定（已停用，见 §5.4）
   ↓
processRepFrame(smoothed, now)
   ├─ RepCounter.update()        状态机定相位
   ├─ RuleEngine.evaluate()      334 条规则判定
   ├─ 合并 pendingPostureViolations
   ├─ categorize()               七类归类
   ├─ 校准抑制                   校准期内屏蔽 range/symmetry
   ├─ decideCue()                话术过滤
   ├─ sortByPriority()           安全类排最前
   ├─ FeedbackManager.submit()   语音播报
   └─ triggerJudge()             L2：异步调大模型
   ↓
emitSnapshot() → React HUD
```

**关键设计点：为什么摇晃/耸肩用原始点**

`LandmarkSmoother` 用指数平滑 `α=0.4`，对快速振荡衰减极强。实测保留率：

| 振荡相位 | 平滑后保留 |
|---|---|
| 0.3 | 87% |
| 0.5 | 72% |
| 0.9 | **51%** |
| 1.2 | 42% |
| 1.5 | **35%** |

摇晃是快速振荡，正好落在衰减最狠的区间。受控实验（同样摆幅，平滑 vs 原始）：

| 摆幅 | 平滑后 | 原始 |
|---|---|---|
| 2 单位 | 漏报 | 漏报 |
| 3 单位 | 漏报 | **触发** |
| 4 单位 | 漏报 | **触发** |
| 6 单位 | 漏报 | **触发** |

这就是「摇晃怎么都检测不到」的真根因——不是阈值问题，是信号被削掉了。

### 4.3 引擎模块清单

| 文件 | 行数 | 职责 |
|---|---|---|
| `poseEngine.ts` | 1062 | 总调度：流水线、快照、校准、L2 触发 |
| `repAnalyzer.ts` | 385 | L2 轨迹压缩（5 相位 + 统计特征） |
| `calibrationEngine.ts` | 340 | 个人活动范围自校准 |
| `ruleEngine.ts` | 337 | 规则判定 + 方向门控 + 停留检测 |
| `shrugMonitor.ts` | 312 | 耸肩检测（**已停用**） |
| `errorTaxonomy.ts` | 282 | 七类错误分类 + 归因 |
| `swayMonitor.ts` | 275 | 摇晃检测（**在用**） |
| `shapeMonitor.ts` | 271 | 动作形态 |
| `llmJudge.ts` | 271 | L2 大模型判定 + 频率控制 |
| `cueSelector.ts` | 245 | 状态感知话术 |
| `tempoMonitor.ts` | 187 | 节奏判定 |
| `feedbackManager.ts` | 164 | 语音去重与排队 |
| `repCounter.ts` | 148 | 计数状态机 |
| `canvasRenderer.ts` | 135 | 骨架绘制 |
| `scoringEngine.ts` | 126 | 评分 |
| `angleCalculator.ts` | 125 | 角度/距离计算 |
| `coachingManager.ts` | 111 | 周期要领播报 |
| `poseDetector.ts` | 105 | MediaPipe 封装 |
| `smoother.ts` | 64 | 关键点平滑 |

---

## 五、判定机制详解

### 5.1 规则系统（334 条 / 155 动作）

规则结构（`JointRule`）：

```ts
{
  id: 'knee-depth',
  label: '下蹲深度',
  triple: TRIPLES.LEFT_KNEE,      // 三点：髋-膝-踝
  targetRange: [45, 115],          // 合法区间（度）
  messageLow: '蹲太深了...',        // 低于下限
  messageHigh: '没蹲到位...',       // 高于上限
  severity: 'error',
  weight: 35,
  activePhases: ['moving', 'bottom'],  // 只在特定相位判
  activeDirection: 'down',             // 只在特定方向判
  requireStallMs: 400,                 // 停住 400ms 才提示
  tempo: { maxMs: 3000, message: '...' },
}
```

**度量类型**：

| metric | 含义 | 用途 |
|---|---|---|
| `angle` | 三点夹角 | 绝大多数规则 |
| `vAngle` | 两点与竖直方向夹角 | 躯干前倾、大臂固定 |
| `hDist` | 两点水平距离（%） | 膝盖内扣 |
| `vDist` | 两点垂直距离（%） | 耸肩（已废弃） |

**方向门控**（`activeDirection`）——解决一个具体误报：

侧平举下落时，手臂必然经过低位。如果规则挂「所有相位」，下落过程就会喊「没抬到肩高」。实测下落占整个动作 **39%** 的时间，误报窗口极大。

所以引入方向门控：只在「上举」时判高度，下落时不判。

**关键点**：`activeDirection` 是**数值变化方向**，不是动作语义。
- `'down'` 对弯举意味着「肘角在变小 = 正在弯起」
- `'up'` 对弯举意味着「肘角在变大 = 正在下放」

### 5.2 五个精调动作的规则明细

这 5 个动作全部用真人视频重标定过，规则最完整。

#### 宽距高位下拉（3 条）

| 规则 | 区间 | 相位 | 方向 | 说明 |
|---|---|---|---|---|
| `arms-extended` 顶端伸展 | [150,175] | top | up | 回位时手臂要伸直 |
| `elbow-contraction` 下拉幅度 | [65,95] | bottom | down | 拉到肘角 65-95° |
| `torso-lean` 躯干后仰 | [0,20] | bottom | — | 别靠后仰借力 |

#### 杠铃深蹲（4 条）

| 规则 | 区间 | 相位 | 方向 | 说明 |
|---|---|---|---|---|
| `knee-depth` 下蹲深度 | [45,115] | moving+bottom | down | 实测 39.5-175.9°，p10=44.8 |
| `hip-depth` 髋部折叠 | [55,145] | bottom | — | 上身别趴下去 |
| `torso-lean` 躯干前倾 | [10,40] | bottom | — | 自然前倾 10-40° |
| `knee-align` 膝盖轨迹 | [0,7] | bottom | — | 内扣检测，ACL 风险 |
| `knee-symmetry` 左右腿对称 | [20,178] | bottom | — | **C 方案新增** |

#### 哑铃侧平举（2 条）

| 规则 | 区间 | 相位 | 方向 | 说明 |
|---|---|---|---|---|
| `arm-height` 抬起高度 | [80,105] | moving+bottom | up | 抬到肩高，下落不判 |
| `elbow-fixed` 肘部微屈 | [150,180] | — | — | 实测 p50=175.6° |

#### 杠铃卧推（3 条）

| 规则 | 区间 | 相位 | 方向 | 说明 |
|---|---|---|---|---|
| `bar-depth` 下放深度 | [45,105] | lowering+bottom | down | 实测 35.6-149.8° |
| `lockout` 推起幅度 | [135,165] | lowering+top | up | 顶端别锁死 |
| `shoulder-angle` 大臂夹角 | [45,80] | bottom | — | 护肩 |

#### 哑铃弯举（4 条）

| 规则 | 区间 | 相位 | 方向 | 说明 |
|---|---|---|---|---|
| `curl-top` 弯举幅度 | [28,100] | moving+bottom | down | 停 400ms 才判 |
| `curl-bottom` 下放幅度 | [120,178] | moving+top | up | 下放要到位 |
| `elbow-drift` 大臂固定 | [0,15] | bottom | — | 实测 max=15.9° |
| `curl-symmetry` 左右手对称 | [15,178] | moving+bottom | — | **C 方案新增** |

### 5.3 摇晃检测（SwayMonitor）

**指标**：躯干侧倾角

```
tilt = atan2(shX - hipX, |shY - hipY|) × 180/π
```

其中 shX/shY 是肩中点，hipX/hipY 是髋中点。

**为什么不用肩高差**：初版用 `shoulderY - hipY`，结果合成左右摆动时两项代数抵消，指标对左右摇晃**结构性失明**。换成侧倾角才对。

**三个判据（OR 关系）**：

| 判据 | 阈值 | 含义 |
|---|---|---|
| `offset` | ≥8° | 偏离自身基线 |
| `amplitude` + `velocity` | ≥9° 且 ≥1.2°/帧 | 摆幅够大且在动 |
| `velocity` | ≥3.0°/帧 | 快速抖动 |

**参数**：窗口 24 帧、基线 30 帧、确认 3 帧、噪声底 0.3°。

**真实数据标定**（5 个视频，30 帧窗口）：

| 动作 | 最大偏移 | 最大摆幅 | 最大角速度 |
|---|---|---|---|
| 下拉 | 6.9° | 9.4° | 0.77 |
| 侧平举 | 1.2° | 1.6° | 0.55 |
| 弯举 | 11.6° | 13.1° | 1.39 |
| 卧推 | 3.8° | 9.6° | 0.98 |
| 深蹲 | 6.1° | 7.1° | 0.70 |

结论：5 个真实视频 **0 误报**，5 个合成摇晃全部触发（4 个走 amplitude，1 个走 velocity）。

**注意**：初版阈值是 12°/12°/1.5，视觉上要把肩膀横移半个肩宽才够，用户日常测试根本触发不了——所以调到了 8°/9°/1.2。

### 5.4 耸肩检测（已停用）

**代码保留，但不启用。** 原因必须说清楚。

**做了什么**：耳肩垂直距离相对滑动中位数基线的收缩比例，左右分别判。基线冻结（耸肩时不更新基线），避免持续耸肩把基线拖下去。

**为什么失败**：用 5 个真实视频 2300+ 帧验证，**6 个候选指标的区分度全部不达标**：

| 指标 | 正常数据最大偏离 | 真耸肩幅度 | 结果 |
|---|---|---|---|
| 耳肩距绝对值 | 51.5% | 39.5% | 噪声更大 |
| 肩高/躯干长度 | 151.6% | 31.0% | 差 122 |
| 耳肩比 | 55.5% | 33.4% | 差 22 |
| 耳肩/肩髋 | 78.6% | 41.7% | 差 37 |
| 肩在耳髋连线位置 | 0.127 | 0.043 | 信号更小 |
| 耳肩距变化速度 | −0.535 | −0.385 | 卧推更快 |

**根因**：MediaPipe 的耳点长在头上。做任何动作，头都会相对肩膀移动，这个噪声比真耸肩信号大 **2-3 倍**，把信号完全盖住。

**产品取舍**：宁可少一个提示，不要错误提示。等有真实耸肩素材（需要用户拍一段「故意耸肩做弯举」的视频）再重新标定。

### 5.5 自校准（CalibrationEngine）

**解决的问题**：所有规则区间都是「人群平均」标定的，但人和人差异巨大——肩关节活动度、腿长比例、柔韧性、肌肉量。固定区间导致柔韧性差的人每次都被说「幅度不够」（其实已到极限）。

**做法**：前 3 次动作只观测不评判，记录每个指标实际达到的 p10/p50/p90，之后有界缩放区间。

| 参数 | 值 | 含义 |
|---|---|---|
| `repsToCalibrate` | 3 | 校准用几次动作 |
| `minSamples` | 12 | 指标可信的最少样本 |
| `maxWidenRatio` | 1.3 | 最多放宽 30% |
| `maxTightenRatio` | 0.7 | 最多收紧 30% |

**关键约束**：**安全类规则绝不校准**。

用关键词识别（`align`/`lean`/`drift`/`scapula`/`lumbar`/`spine`/`valgus`）。膝盖内扣是 ACL 损伤风险，不是柔韧性问题，活动度再大也不能放宽。

### 5.6 七类错误分类（ErrorTaxonomy）

按「对训练目标的影响 + 对安全的威胁」排序：

| 优先级 | 类别 | 含义 | 改进方向 |
|---|---|---|---|
| 1 | `safety` 安全风险 | 关节/脊柱可能受伤 | 先降重量把动作做对 |
| 2 | `compensation` 代偿 | 目标肌肉没发力 | 减重量，专注目标肌肉 |
| 3 | `range` 幅度 | 没做到位或超范围 | 放慢，每次做满全程 |
| 4 | `tempo` 节奏 | 速度失控 | 下放数三秒 |
| 5 | `stability` 稳定 | 身体晃动 | 收紧核心 |
| 6 | `symmetry` 对称 | 左右不一致 | 弱侧先做 |
| 7 | `breath` 呼吸 | 憋气/节奏错 | 发力呼气 |

**用关键词映射而非逐条枚举**，新规则能自动归类。

**价值**：一组做完给用户一句归因（「主要是幅度问题，8 次」），而不是罗列 8 条零散错误。

**诚实说明**：分类框架是七类，但**实际能触发的类别远少于七类**。目前有规则的：
- `range` — 绝大多数规则
- `stability` — 只有 `sway`
- `symmetry` — 只有 `knee-symmetry` / `curl-symmetry`
- `safety` / `compensation` — 有规则但触发频率低
- `tempo` / `breath` — **几乎没有规则会触发**

### 5.7 状态感知话术（CueSelector）

**问题**：同一条规则永远说同一句话，很快变成噪音，用户就不听了。

**情境与语气的映射**：

| 情境 | 语气 | 说什么 |
|---|---|---|
| 第一次犯 | `explain` | 解释性说明 |
| 第二次 | `remind` | 简短提醒 |
| 连续犯 3 次 | `attribute` | 帮找根本原因 |
| 疲劳时（幅度问题） | `empathize` | 「累了幅度会掉，宁可少做两次」 |
| 说满 3 次 | `silent` | 闭嘴 |
| 热身期（非安全类） | `silent` | 不纠错 |
| 最后一次（非安全类） | `encourage` | 鼓励 |

**实测效果**（真实视频）：

| 动作 | 有违规帧 | 修复前显示提示 | 修复后 |
|---|---|---|---|
| 深蹲 | 68 | 157 帧 | **3 帧** |
| 卧推 | 194 | 174 帧 | **3 帧** |

顺带修掉一个真 bug：原写法 `lastFeedback: feedbackText ?? lastSnapshot.lastFeedback` 会在违规消失后继续显示旧文案。深蹲 68 帧违规却有 157 帧显示——多出的 89 帧全是残留。

### 5.8 L2 大模型判定

**目的**：规则覆盖不全。模型能理解语义（「这次下蹲在犹豫」）、看上下文（「结合前几次判断是不是重量太大」）、容忍模糊（「轻微内扣但很快修正，不算问题」）、发现新问题。

**轨迹压缩**（`repAnalyzer.ts`）：

一次动作 45-90 帧 × 33 点 × 4 个数 = 6000-12000 个数字。直接塞给模型约 3 万 token，太贵且信息密度低。

压缩策略：
1. 只保留相关关键点（深蹲不要手指和脸）
2. 按相位聚合 5 个节点
3. 每节点记角度而非原始坐标
4. 附加统计特征

**实测压缩结果**：

| 动作 | 活动范围 | 极值停留 | 离心 | 向心 | 左右差 |
|---|---|---|---|---|---|
| 深蹲 | 112° | 396ms | 1019ms | 651ms | 37° |
| 弯举 | 131° | 227ms | 993ms | 681ms | 47° |
| 侧平举 | 89° | 333ms | 970ms | 665ms | 9° |
| 下拉 | 96° | 271ms | 1301ms | 298ms | 59° |
| 卧推 | 111° | 283ms | 878ms | 793ms | 78° |

压缩后 380-450 字符 ≈ **250-270 token**。

**发给模型的实际内容**（深蹲真实数据）：

```
动作：杠铃深蹲（第 0 次）
总时长：1670ms

相位数据：
  起始（0ms）：左膝角 153°，右膝角 171°，左髋角 144°，右髋角 166°
  去程中（510ms）：左膝角 74°，右膝角 97°，左髋角 74°，右髋角 98°
  极值点（1019ms）：左膝角 41°，右膝角 57°，左髋角 49°，右髋角 69°
  回程中（1359ms）：左膝角 53°，右膝角 73°，左髋角 61°，右髋角 81°
  结束（1670ms）：左膝角 83°，右膝角 114°，左髋角 83°，右髋角 111°

统计：
  活动范围 112°
  极值点停留 396ms
  离心 1019ms / 向心 651ms
  左右最大差值 37°

这个动作要关注：下蹲深度、膝盖轨迹是否内扣、躯干是否过度前倾、重心是否偏移

规则引擎已标记：
  - 髋部折叠：髋折太多了
```

**结构化输出**：要求严格 JSON，不用自由文本——前端要解析出「有没有问题」来决定报警，自由文本没法统计归档。

```json
{
  "hasIssue": true,
  "severity": "warn",
  "issues": [{"aspect":"髋部折叠","detail":"底部髋角仅 70°","advice":"胸口抬起"}],
  "summary": "髋折过多"
}
```

解析容错：剥 markdown 代码块、从废话里提取 JSON、缺字段按 `hasIssue` 推断、issues 超 2 条截断。

**成本控制**（`JudgeScheduler`）：

| 阶段 | 策略 |
|---|---|
| 前 3 次动作 | 每次都调（建立基线） |
| 连续 3 次无问题 | 降到每 3 次调 1 次 |
| 一旦发现问题 | 恢复每次都调 |

实测：20 次动作只调 **8 次**，省 60% API 调用。

**失败静默**：没配 key / 网络断 / 超时 2.5s / 返回乱码 → 全部退回纯规则。

---

## 六、前端结构

### 6.1 路由（HashRouter）

**为什么用 Hash 而不是 BrowserRouter**：

GitHub Pages 是纯静态托管。`BrowserRouter` 用真实路径（`/exercises`），服务器上没有对应文件 → 直接访问或刷新返回 **404**，控制台看到 `exercises:1 Failed to load resource: 404`。

`HashRouter` 把路由放 `#` 后面（`/#/exercises`），`#` 之后不发给服务器，永远是同一个 index.html。刷新、分享链接、前进后退都正常。

### 6.2 八个页面（全部按需加载）

| 路由 | 页面 | 行数 | 说明 |
|---|---|---|---|
| `/` | HomePage | 385 | 首页 |
| `/exercises` | ActionSelectPage | 109 | 155 个动作选择 |
| `/training/:id` | LiveTrainingPage | 549 | 实时训练（含 L2 面板） |
| `/result` | ResultPage | 250 | 成绩 + 归因结论 |
| `/contraindications` | ContraindicationPage | 538 | 动作禁忌查询 |
| `/coach` | CoachChatPage | 411 | 大模型问答 |
| `/plans` | PlanPage | 234 | 训练计划 |
| `/plan-builder` | PlanBuilderPage | 541 | 自建计划 |

### 6.3 分包效果

全部路由改为 `lazy()` 后：

| | 之前 | 之后 |
|---|---|---|
| 首屏 bundle | 674 KB | **170 KB** |
| 减少 | — | **−75%** |

按需加载的大块：

| chunk | 大小 | 何时加载 |
|---|---|---|
| `LiveTrainingPage` | 195 KB | 点「开始训练」 |
| `CoachChatPage` | 126 KB | 点「问答」 |
| `ContraindicationPage` | 35 KB | 点「禁忌查询」 |

### 6.4 持久化（IndexedDB）

**为什么不用 localStorage**：5MB 容量、同步阻塞主线程、只能存字符串。

三个 store：

| store | 内容 | 索引 |
|---|---|---|
| `sessions` | 训练会话记录 | `startedAt`、`exerciseId` |
| `profiles` | 校准档案（按动作+侧别） | — |
| `settings` | 用户偏好 | — |

失败自动降级为内存（隐私模式可用，只是重启丢数据）。

**诚实说明**：`storage.ts` 的 300 行代码写完了、三个 store 都能用，但**目前没有任何页面调用它**。训练记录不落库、校准档案不保存。这是半成品。

### 6.5 离线支持（Service Worker）

三类缓存策略：

| 资源 | 策略 | 理由 |
|---|---|---|
| 应用外壳 | stale-while-revalidate | 秒开 + 后台更新 |
| 模型/WASM | cache-first | 5.6MB 大且不变，首次下载后永久可用 |
| 带 hash 产物 | cache-first | 内容变文件名就变，不会过期 |

`CACHE_VERSION` 变更时旧缓存自动清理。

---

## 七、大模型问答（`/coach`）

**架构**：检索 + 大模型

```
用户问题
   ↓
coachRag.retrieve()      1331 知识块，字符 n-gram 检索，<5ms
   ↓ 取 top 5
buildMessages()          系统提示词 + 检索资料 + 问题
   ↓
LLM（OpenAI 兼容）        流式返回
```

**为什么走 OpenAI 兼容接口**：DeepSeek、通义、智谱、Moonshot、本地 Ollama 全都支持这个格式，换模型只改 `baseUrl` 和 `model`。

**预设**：

| 服务商 | baseUrl |
|---|---|
| DeepSeek | `https://api.deepseek.com/v1` |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` |
| Moonshot | `https://api.moonshot.cn/v1` |
| 本地 Ollama | `http://localhost:11434/v1` |

**隐私**：API Key 只存浏览器 localStorage，不经过任何中间服务器。

**复用**：问答页配一次，训练页的 L2 判定自动读取同一份配置。

---

## 八、真实数据标定记录

所有阈值来自 11 段真人视频（`D:\document\SVID_*.mp4`），1280×578，MediaPipe 检测率 100%。

### 8.1 关键实测值

| 动作 | 指标 | 范围 | 备注 |
|---|---|---|---|
| 深蹲 | 膝角 | 39.5–175.9° | 7 次，p10=44.8 |
| 深蹲 | 髋角 | 47.3–159.2° | |
| 深蹲 | 躯干倾角 | 15.0–32.9° | |
| 卧推 | 肘角 | 35.6–149.8° | 3 次 |
| 下拉 | 肘角 | 69.0–168.7° | 7 次 |
| 侧平举 | 外展 | 13.0–106.5° | 9 次 |
| 侧平举 | 肘角 | p50=175.6° | 23.9% 帧 >178° |
| 弯举 | 肘角 | 15.9–170.6° | 6 次，顶端平台 163.1° |

### 8.2 耳肩距实测（耸肩标定用）

| 动作 | min | p10 | p50 | p90 | max |
|---|---|---|---|---|---|
| 下拉 | 5.7 | 6.5 | 9.1 | 10.4 | 10.8 |
| 侧平举 | 9.6 | 10.1 | 13.1 | 14.1 | 14.4 |
| 弯举 | 8.5 | 9.6 | 11.5 | 12.7 | 13.2 |
| 卧推 | 9.6 | 10.9 | 12.2 | 14.6 | 15.9 |
| 深蹲 | 7.8 | 8.2 | 9.0 | 10.0 | 10.9 |

自然波动 3–7 单位，真耸肩 3–5 单位——**完全重叠，只有持续时间能区分**。

### 8.3 标定方法

用 `tools/extract_full.py` 提取完整 33 点数据到 `reports/v3-new/real_landmarks.json`，再用 `/tmp/*.mts` 脚本跑真实引擎链路验证。

**关键教训**：所有验证必须走**完整 `processFrame` 顺序**（含平滑器）。早期验证直接调 `monitor.push()`，绕过了平滑器，所以「测试通过但实际检测不到」。

---

## 九、测试

**运行**：`npx tsx tests/engine.test.ts`（没有 `npm test`）

**结果**：195/195 通过

**覆盖的套件**：

| 套件 | 内容 |
|---|---|
| 基础数学 | 角度计算、距离、边界情况 |
| T2.17 方向门控 | `activeDirection` 正确性 |
| T2.19 五动作完整周期 | 5 个精调动作全流程 |
| T2.20 耸肩与摇晃检测 | 阈值与触发 |
| T2.21 进 violations | 必须出现在 `lastFeedback` |
| T2.22 用原始关键点 | 防止回归到平滑后的点 |
| T3 自校准/分类/话术 | C 方案 |
| T4 大模型 L2 | 轨迹压缩、JSON 解析、频率控制 |

---

## 十、构建与部署

### 10.1 本地开发

```bash
cd E:/dev-tools/fitness-coach/source-code
npm run dev          # http://localhost:5173
npm run build        # tsc -b && vite build
npx tsx tests/engine.test.ts
```

### 10.2 部署流程

```bash
npm run build
node scripts/build-pages.mjs ai-fitness-coach
git add -A && git commit -m "..."
git worktree add .gh-pages gh-pages --force
cd .gh-pages && git rm -r --quiet . ; cp -r ../dist/. .
git add -A && git commit -m "deploy: ..."
git push origin HEAD:gh-pages
cd .. && git worktree remove .gh-pages
git push origin main
```

**注意**：`git worktree remove` 不要加 `--force`（有安全检查拦截）。推送偶发 `Connection was reset`，重试即可。

### 10.3 当前状态

| 项 | 值 |
|---|---|
| main | `b958403` |
| gh-pages | `14fee59` |
| 线上包 | `assets/index-BXdJcaO_.js` |
| 路由实测 | 6 个路由 0 个 404、0 个 JS 异常 |

---

## 十一、已知问题与未完成项

### 11.1 真实缺口

| 项 | 状态 | 说明 |
|---|---|---|
| **耸肩检测** | 已停用 | 耳肩距无法区分真耸肩与头部自然移动，6 个指标全失败 |
| **IndexedDB 未接线** | 半成品 | `storage.ts` 写完但无页面调用，数据不落库 |
| **自校准未打通** | 半成品 | 引擎内采集数据，但 `importCalibrationProfile`/`exportCalibrationProfile` 从未被调用，下次打开重新学 |
| **L3 归因总结** | 未开始 | 每组结束后的大模型总结 |
| **七类只覆盖四类** | 部分 | `tempo`/`breath` 几乎没有规则会触发 |
| **L2 判断质量未实测** | 未知 | 无 API Key，只验证到链路通，模型判得准不准未知 |
| **CameraGuide 未补** | 未开始 | 耸肩/摇晃的拍摄角度说明缺失 |
| **Capacitor 打包** | 未开始 | 移动 App |

### 11.2 已知行为（非 bug）

| 现象 | 原因 |
|---|---|
| 卧推 `shoulder-angle` 194 帧违规 | 真实数据里肩角持续超出 [45,80]，可能是拍摄角度或规则区间偏严 |
| 深蹲 `hip-depth` 68 帧违规 | 同上 |
| 控制台 `exercises:1 404` | 已用 HashRouter 修复 |

---

## 十二、扩展指南

### 12.1 加一个新动作

1. 在 `src/exercises/library2.generated.ts` 加条目，或在 `refined-5.ts` 的 overlay 里加规则
2. 定义 `repCounter.phases`（状态机：`top` → `moving` → `bottom`）
3. 写规则，**必须指定** `activePhases` 和 `activeDirection`，否则会误报
4. 用真实视频验证（`tools/extract_full.py` + 完整链路脚本）

**规则阈值怎么定**：不要拍脑袋。拍一段真人视频，用 `extract_full.py` 提数据，看实际分布，取 p10/p90 作为区间边界。

### 12.2 加一个新检测器（类似 SwayMonitor）

1. 写一个类，暴露 `push(landmarks): Verdict | null` 和 `reset()`
2. 在 `poseEngine.pushPostureMonitors()` 里调用，**传原始关键点**
3. 把 Verdict 转成 `RuleViolation` 塞进 `pendingPostureViolations`
4. 用真实视频标定阈值，确保 0 误报
5. 加测试套件，覆盖「正常不报」和「异常必报」

**血的教训**：验证必须走完整 `processFrame` 顺序，不能直接调 `monitor.push()`——平滑器会削掉信号。

### 12.3 调整 L2 提示词

改 `src/engine/llmJudge.ts` 的 `SYSTEM_PROMPT`。

如果模型判得不准，通常是两个地方：
- **提示词**：判断原则太松/太严
- **压缩粒度**：现在 5 个相位点，可以加到 8 个（`repAnalyzer.ts` 的 `pickIdxs`）

### 12.4 接通 IndexedDB

在 `LiveTrainingPage.handleStop()` 里：

```ts
const summary = engine.stop();
await storage.saveSession({
  id: makeSessionId(config.id),
  exerciseId: config.id,
  exerciseName: config.name,
  startedAt: Date.now() - summary.durationMs,
  endedAt: Date.now(),
  totalReps: summary.totalReps,
  averageScore: summary.avgScore,
  passedReps: summary.passReps,
  violations: /* 从 accumulatedViolations 统计 */,
  dominantCategory: summary.categoryBreakdown ? /* 取最大 */ : null,
  durationMs: summary.durationMs,
});
```

---

## 十三、关键数字速查

| 指标 | 值 |
|---|---|
| 动作总数 | 155 |
| 规则总数 | 334 |
| 有规则的动作 | 154 |
| 3 条以上规则的动作 | 42 |
| 知识块 | 1331 |
| 代码行数 | 18,911 |
| TS/TSX 文件 | 75 |
| 测试 | 195/195 |
| 首屏 bundle | 170 KB（原 674 KB） |
| 模型文件 | 5.6MB |
| 平滑 α | 0.4 |
| 可见度阈值 | 0.5 |
| 最少可见关键点 | 8 |
| L2 超时 | 2500ms |
| L2 输入 token | ~250-270 |
| L2 省调用 | 60% |

---

## 十四、经验教训

这些是踩过的坑，写下来避免重复。

1. **合成数据通过 ≠ 真实数据通过**。所有阈值必须用真人视频标定。早期用 App 3D 动画标定，平移 1px 差 144°，读数完全不可信。

2. **验证必须走完整链路**。直接调检测器会绕过平滑器，导致「测试通过但用户检测不到」。

3. **指标选错，调阈值救不回来**。耸肩试了 6 个指标全失败，不是阈值问题，是指标本身在 2D 视频上无效。该放弃时放弃。

4. **提示残留会被误认为「一直在报错」**。`?? lastSnapshot.lastFeedback` 看起来无害，实际让 68 帧违规显示成 157 帧。

5. **宁可放过，不可错杀**。一次误报的伤害大于十次漏报。用户被误报骂几次就不用了。

6. **诚实标注半成品**。IndexedDB 和自校准都是「代码写完但没接线」，文档里必须写清楚，否则下一个人会以为能用。

7. **物理限制决定架构**。大模型 300ms+ vs 摄像头 33ms/帧，这个 10 倍差距不是优化能解决的，只能分层。
