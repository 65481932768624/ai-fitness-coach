/**
 * AudioCuePlayer —— 基于全局单例 Web Audio AudioContext 的预录中文纠错语音 + 提示音引擎。
 *
 * 专精「实时犯错精准提示」：
 * 1. 全局单例 AudioContext 持续监听用户手势与页面恢复，不因首次点击而永久移除；
 * 2. 预加载队列限流（并发 ≤2），绝不在 MediaPipe 启动时抢占手机 CPU/主线程导致掉帧；
 * 3. 命中已解码的预录 WAV 时零延迟（<5ms）立即播报；未解码时只后台预取不延迟播放，
 *    交由调用方当场发出 Web Audio 警示短音 + TTS，彻底杜绝「滞后 1–2 秒错位播报」；
 * 4. 仅匹配精准的犯错纠错口令与机位/计次状态，绝不为「动作要领」发出提示音。
 */

export type ToneKind = 'rep' | 'fault' | 'ready';

/** 精确文案 → public/audio/cues/<id>.wav 映射表 */
const CUE_AUDIO_MAP: Record<string, string> = {
  // 耸肩 / 摇晃 / 侧平举 / 弯举（首批 12 条核心语音）
  '耸肩借力了，把肩膀沉下去，远离耳朵': 'shrug-both',
  '左肩耸起来了，沉肩再发力': 'shrug-left',
  '右肩耸起来了，沉肩再发力': 'shrug-right',
  '身体前后晃动借力了，收紧核心站稳': 'sway-bf',
  '身体歪了，站直，重心放正': 'sway-offset',
  '身体在晃动借力了，收紧核心稳住': 'sway-dyn',
  '身体在左右晃，收紧核心稳住，把动作放慢': 'sway-dyn',
  '没抬到与肩平行，再抬一点到肩高': 'lat-low',
  '没抬到与肩平行': 'lat-low',
  '抬太高了，超过肩线斜方肌就抢力了': 'lat-high',
  '抬太高了，到肩高就停': 'lat-high',
  '没弯到位，再收一点，把小臂收到大臂上': 'curl-low',
  '没弯到位，再收一点': 'curl-low',
  '大臂往前甩了，夹紧身侧别抬肘借力': 'curl-drift',
  '机位已就绪，开始训练': 'ready',
  '动作很标准，继续保持': 'rep-good',

  // 深蹲 / 腿臀精确纠错
  '没蹲到位，再往下坐，让大腿接近平行': 'squat-shallow',
  '没蹲到位，大腿到平行': 'squat-shallow',
  '前腿没蹲到位': 'squat-shallow',
  '蹲太深了，先到大腿平行': 'squat-deep',
  '蹲太深了，到大腿平行就够，再深腰椎吃力': 'squat-deep',
  '蹲太深了，前腿到平行即可': 'squat-deep',
  '膝盖内扣了，沿脚尖方向推开': 'knee-valgus',
  '膝盖内扣了，沿脚尖方向推': 'knee-valgus',
  '刚才底部膝盖内扣了，沿脚尖方向往外推开': 'knee-valgus',
  '前倾太多了，胸口抬起来': 'torso-lean',
  '前倾太多了，胸口立起来': 'torso-lean',
  '前倾太多了，胸口抬起来，杠铃对准足中': 'torso-lean',
  '髋折太多了，上身别趴下去': 'hip-fold',
  '太直立了，髋部往后坐': 'hip-back',
  '太直立了，髋部往后坐，让躯干自然前倾': 'hip-back',
  '髋没折够，屁股往后坐': 'hip-back',

  // 卧推 / 推胸 / 肘肩保护精确纠错
  '没下到位，下放到下胸、大臂略低于水平': 'bench-shallow',
  '下太深了，肩前侧吃不住，下胸就够': 'bench-deep',
  '下太深，肩会吃力': 'bench-deep',
  '下太深，肘会吃力': 'bench-deep',
  '大臂摊太开，肩关节压力大，收到约 60°': 'bench-flare',
  '别锁死，留一点微屈': 'elbow-lock',
  '别锁死，留一点角度': 'elbow-lock',
  '别超伸，留一点微屈': 'elbow-lock',
  '完全伸直了，留一点微屈': 'elbow-lock',
  '完全伸直了，留一点微屈保护肘关节': 'elbow-lock',
  '肘伸太直了，留一点角度别锁死': 'elbow-lock',
  '肘伸太直了，留一点角度': 'elbow-lock',
  '肘别完全打直，留一点微曲护关节': 'elbow-lock',
  '肘别完全打直，留一点微曲，护关节': 'elbow-lock',
  '肘别锁死，留一点微屈护关节': 'elbow-lock',
  '肘弯太多了，保持微屈固定住': 'elbow-bend',
  '肘别弯，保持微屈': 'elbow-bend',

  // 高位下拉 / 划船 / 推伸 / 下放 / 节奏 / 不对称精确纠错
  '没拉到上胸，手肘再往下往后收': 'pulldown-low',
  '手臂没伸直，先让背阔肌完全拉长再下拉': 'pulldown-top',
  '没推到位，再推到接近伸直': 'push-short',
  '推得不够，手臂接近伸直再还原': 'push-short',
  '没蹬到位，再推起来': 'push-short',
  '没伸到位': 'push-short',
  '没伸直，三头没收紧': 'push-short',
  '没伸直，股四还没顶到位': 'push-short',
  '下放不够，接近伸直才能充分拉长': 'lower-short',
  '下放不够，接近伸直': 'lower-short',
  '下放不够，到手肘约90度': 'lower-short',
  '下放不够，小臂到垂直': 'lower-short',
  '下放不够，腹肌保持张力': 'lower-short',
  '回落太浅，行程不够': 'lower-short',
  '左右手弯举幅度不对称，弱侧先做、强侧配合弱侧节奏': 'asymmetry',
  '左右手腕下拉高度不对称，弱侧注意同步收背': 'asymmetry',
  '左右膝角差太多，重心歪了，注意双脚均衡发力': 'asymmetry',
  '左右臂抬起高度不一致，放轻重量保持同步': 'asymmetry',
  '杠铃推起左右不平衡，检查弱侧发力与握距': 'asymmetry',
  '幅度不够，再走深一点': 'half-rep',
  '下放太快了，用两到三秒控制住': 'tempo-fast',
  '下放太快了，用二头肌控制慢放两秒': 'tempo-fast',
  '下放太快了，离心慢放两秒控制住': 'tempo-fast',
  '后半程明显变快了，稳住节奏别靠惯性': 'tempo-fast',
  '这一下停太久了，保持连贯的节奏': 'tempo-stall',
  '动作停住了，继续走完整个行程': 'tempo-stall',
  '动作在发抖，放慢一点，控制住全程': 'shape-shake',
  '身体后仰借力了，收紧核心站直，别靠甩腰举起来': 'lean-back',
  '后仰太多了，腰别反弓，收到 15° 以内': 'lean-back',
  '别后仰，坐稳': 'lean-back',
  '别后仰，躯干保持直立': 'lean-back',
  '腹肌没卷起来，用腹部发力': 'core-brace',
  '卷太多，腰别离垫': 'core-brace',

  // 会话状态
  '已暂停': 'paused',
  '继续加油': 'resumed',
};

/** 首次解锁时优先轻载预解码的核心 12 条语音 */
const CORE_PRELOAD_IDS = [
  'ready',
  'rep-good',
  'shrug-both',
  'shrug-left',
  'shrug-right',
  'sway-bf',
  'sway-offset',
  'sway-dyn',
  'lat-low',
  'lat-high',
  'curl-low',
  'curl-drift',
];

/**
 * 精确解析文案对应的预录 WAV ID。
 * - 「动作要领：...」一律返回 null（不再为要领播报任何提示音）；
 * - 犯错文案先走精确表，再走严格无歧义短语匹配，避免误配错语音。
 */
export function resolveCueId(text: string): string | null {
  if (!text || text.startsWith('动作要领')) {
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(CUE_AUDIO_MAP, text)) {
    return CUE_AUDIO_MAP[text];
  }

  // 1. 机位/标准/暂停/恢复状态
  if (text.includes('机位已就绪')) return 'ready';
  if (text.includes('动作很标准')) return 'rep-good';
  if (text === '已暂停') return 'paused';
  if (text === '继续加油') return 'resumed';

  // 2. 耸肩与摇晃（精确区分左右/前后/侧倾）
  if (text.includes('左肩耸')) return 'shrug-left';
  if (text.includes('右肩耸')) return 'shrug-right';
  if (text.includes('耸肩')) return 'shrug-both';
  if (text.includes('前后晃动')) return 'sway-bf';
  if (text.includes('身体歪') || text.includes('身体侧倾') || text.includes('身体前扑')) return 'sway-offset';
  if (text.includes('晃动') || text.includes('左右晃') || text.includes('摆荡')) return 'sway-dyn';
  if (
    text.includes('后仰借力') ||
    text.includes('后仰太多') ||
    text.includes('别后仰') ||
    text.includes('后仰幅度过大') ||
    text.includes('腰反弓') ||
    text.includes('腰后仰反弓') ||
    text.includes('胸离垫')
  ) {
    return 'lean-back';
  }

  // 3. 左右不对称
  if (
    text.includes('不对称') ||
    text.includes('左右不平衡') ||
    text.includes('高度不一致') ||
    text.includes('幅度不一致') ||
    text.includes('膝角差太多') ||
    text.includes('不同步')
  ) {
    return 'asymmetry';
  }

  // 4. 侧平举 / 弯举 / 大臂固定
  if (text.includes('与肩平行') || text.includes('抬到肩高') || text.includes('外展轨迹偏离') || text.includes('没展开到位')) return 'lat-low';
  if (text.includes('超过肩线') || text.includes('抬太高') || text.includes('打开过头') || text.includes('大臂抬太高')) return 'lat-high';
  if (
    text.includes('大臂往前甩') ||
    text.includes('大臂前后摆动') ||
    text.includes('肘部离垫') ||
    text.includes('大臂往前掉') ||
    text.includes('大臂滑落')
  ) {
    return 'curl-drift';
  }
  if (text.includes('没弯到位')) return 'curl-low';

  // 5. 深蹲 / 腿部 / 躯干 / 脊柱保护
  if (text.includes('膝盖内扣') || text.includes('膝内扣')) return 'knee-valgus';
  if (text.includes('没蹲到位') || text.includes('下蹲深度或双膝')) return 'squat-shallow';
  if (text.includes('蹲太深')) return 'squat-deep';
  if (
    text.includes('前倾太多') ||
    text.includes('俯身太多') ||
    text.includes('前倾过多') ||
    text.includes('弯腰弓背') ||
    text.includes('趴太低') ||
    text.includes('别用体重往下压')
  ) {
    return 'torso-lean';
  }
  if (text.includes('髋折太多') || text.includes('骨盆后倾') || text.includes('腰离垫')) return 'hip-fold';
  if (text.includes('太直立了') || text.includes('髋没折够') || text.includes('站太直了')) return 'hip-back';

  // 6. 卧推 / 推举 / 肘关节与膝关节锁死保护
  if (text.includes('大臂摊太开') || text.includes('大臂夹角偏离')) return 'bench-flare';
  if (text.includes('下太深') || text.includes('蹬太深') || text.includes('下放过深')) return 'bench-deep';
  if (text.includes('没下到位') || text.includes('下放深度或双臂')) return 'bench-shallow';
  if (
    text.includes('别锁死') ||
    text.includes('别超伸') ||
    text.includes('完全打直') ||
    text.includes('伸太直了') ||
    text.includes('完全伸直了') ||
    text.includes('别完全锁死')
  ) {
    return 'elbow-lock';
  }
  if (text.includes('肘弯太多') || text.includes('肘别弯') || text.includes('肘角度变化过大') || text.includes('别靠弯手臂')) return 'elbow-bend';

  // 7. 高位下拉 / 划船 / 推伸 / 下放
  if (
    text.includes('没拉到上胸') ||
    text.includes('下拉不到位') ||
    text.includes('拉太低') ||
    text.includes('没拉到位') ||
    text.includes('肘部掉下去') ||
    text.includes('没压到位')
  ) {
    return 'pulldown-low';
  }
  if (text.includes('手臂没伸直')) return 'pulldown-top';
  if (
    text.includes('没推到位') ||
    text.includes('推得不够') ||
    text.includes('没蹬到位') ||
    text.includes('没伸到位') ||
    text.includes('没伸直') ||
    text.includes('推出幅度太短')
  ) {
    return 'push-short';
  }
  if (text.includes('下放不够') || text.includes('回落太浅') || text.includes('下放太浅') || text.includes('回放不够')) return 'lower-short';

  // 8. 节奏 / 形态 / 半程 / 核心塌腰
  if (text.includes('下放太快') || text.includes('明显变快')) return 'tempo-fast';
  if (text.includes('停太久') || text.includes('动作停住了')) return 'tempo-stall';
  if (text.includes('动作在发抖')) return 'shape-shake';
  if (text.includes('幅度不够')) return 'half-rep';
  if (
    text.includes('腹肌没卷起来') ||
    text.includes('腰别离垫') ||
    text.includes('塌腰了') ||
    text.includes('腰离地反弓') ||
    text.includes('别撅屁股')
  ) {
    return 'core-brace';
  }

  return null;
}

function getBaseUrl(): string {
  try {
    const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL;
    if (base) {
      return base.endsWith('/') ? base : `${base}/`;
    }
  } catch {
    // Node 测试环境
  }
  return '/';
}

/* ------------------------------------------------------------------ */
/* 全局单例 Web Audio 上下文、解码缓存与温和预加载队列                  */
/* ------------------------------------------------------------------ */

let sharedCtx: AudioContext | null = null;
const decodedBuffers = new Map<string, AudioBuffer>();
const inflightLoads = new Map<string, Promise<AudioBuffer | null>>();
const preloadQueue: string[] = [];
const queuedIds = new Set<string>();
let activePreloads = 0;
const MAX_CONCURRENT_PRELOADS = 2;

let globalListenersAttached = false;
let speechPrimed = false;
const unlockListeners = new Set<(unlocked: boolean) => void>();
const lastToneAt = new Map<ToneKind, number>();

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function ensureSharedContext(): AudioContext | null {
  const Ctx = getAudioContextCtor();
  if (!Ctx) {
    return null;
  }
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctx();
      sharedCtx.addEventListener?.('statechange', () => {
        notifyUnlockState();
      });
    } catch {
      return null;
    }
  }
  return sharedCtx;
}

function notifyUnlockState(): void {
  const unlocked = isGlobalAudioUnlocked();
  for (const cb of unlockListeners) {
    try {
      cb(unlocked);
    } catch {
      // 忽略单个监听器异常
    }
  }
}

/**
 * 确认 AudioContext 处于 running 时同步执行；若挂起则尝试 resume，
 * 并在 250ms 新鲜窗口内补发，超时则丢弃避免滞后误报。
 */
function runWhenContextRunning(ctx: AudioContext, fn: (c: AudioContext) => void): void {
  if (ctx.state === 'running') {
    fn(ctx);
    return;
  }
  const requestedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const p = ctx.resume();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        notifyUnlockState();
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - requestedAt;
        if (ctx.state === 'running' && elapsed <= 250) {
          fn(ctx);
        }
      }).catch(() => {});
    }
  } catch {
    // 静默降级
  }
}

/** 当前全局音频引擎是否已通过用户手势解锁 */
export function isGlobalAudioUnlocked(): boolean {
  return sharedCtx !== null && sharedCtx.state === 'running';
}

/** 订阅音频解锁状态变化（用于控制「点一下开启语音」悬浮按钮显隐） */
export function onAudioUnlockChange(cb: (unlocked: boolean) => void): () => void {
  unlockListeners.add(cb);
  return () => {
    unlockListeners.delete(cb);
  };
}

/** 拉取并解码单条预录 WAV 到内存 AudioBuffer */
function loadCueBuffer(id: string, ctx: AudioContext): Promise<AudioBuffer | null> {
  const cached = decodedBuffers.get(id);
  if (cached) {
    return Promise.resolve(cached);
  }
  const existing = inflightLoads.get(id);
  if (existing) {
    return existing;
  }
  const url = `${getBaseUrl()}audio/cues/${id}.wav`;
  const task = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((arr) => ctx.decodeAudioData(arr))
    .then((buf) => {
      decodedBuffers.set(id, buf);
      inflightLoads.delete(id);
      return buf;
    })
    .catch(() => {
      inflightLoads.delete(id);
      return null;
    });
  inflightLoads.set(id, task);
  return task;
}

/** 温和限流预解码队列（最多同时 2 条，避免抢占 MediaPipe 推理帧率） */
function drainPreloadQueue(ctx: AudioContext): void {
  if (typeof fetch !== 'function') {
    return;
  }
  while (activePreloads < MAX_CONCURRENT_PRELOADS && preloadQueue.length > 0) {
    const id = preloadQueue.shift()!;
    queuedIds.delete(id);
    if (decodedBuffers.has(id)) {
      continue;
    }
    activePreloads += 1;
    void loadCueBuffer(id, ctx).finally(() => {
      activePreloads -= 1;
      drainPreloadQueue(ctx);
    });
  }
}

function enqueuePreloadIds(ids: string[], ctx: AudioContext): void {
  for (const id of ids) {
    if (!decodedBuffers.has(id) && !queuedIds.has(id) && !inflightLoads.has(id)) {
      queuedIds.add(id);
      preloadQueue.push(id);
    }
  }
  drainPreloadQueue(ctx);
}

/** 按当前动作的规则纠错文案温和预加载对应 WAV（仅限纠错，不抢占推理帧率） */
export function preloadCuesForTexts(texts: string[]): void {
  if (typeof fetch !== 'function') {
    return;
  }
  const ctx = ensureSharedContext();
  if (!ctx) {
    return;
  }
  const ids: string[] = [];
  for (const t of texts) {
    const id = resolveCueId(t);
    if (id && !ids.includes(id)) {
      ids.push(id);
    }
  }
  if (ids.length > 0) {
    enqueuePreloadIds(ids, ctx);
  }
}

/** 挑选设备上的中文语音（解决部分手机默认非中文导致 TTS 无声） */
export function pickChineseVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return null;
  }
  try {
    const voices = window.speechSynthesis.getVoices?.() ?? [];
    if (voices.length === 0) {
      return null;
    }
    const isNativeApk = Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
    );
    const localZh =
      voices.find((v) => v.localService && /^zh[-_]cn$/i.test(v.lang)) ??
      voices.find((v) => v.localService && /^zh/i.test(v.lang)) ??
      null;
    if (isNativeApk) {
      return localZh;
    }
    return (
      localZh ??
      voices.find((v) => /^zh[-_]cn$/i.test(v.lang)) ??
      voices.find((v) => /^zh/i.test(v.lang)) ??
      null
    );
  } catch {
    return null;
  }
}

/** 在真实用户手势内预热原生 speechSynthesis（iOS Safari 必须经手势预热才允许异步播报） */
function primeSpeechSynthesis(): void {
  if (speechPrimed || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return;
  }
  speechPrimed = true;
  try {
    window.speechSynthesis.getVoices?.();
    window.speechSynthesis.resume?.();
    if (isMobileBrowser() && !isWeChatBrowser() && typeof SpeechSynthesisUtterance !== 'undefined') {
      const silentUtter = new SpeechSynthesisUtterance('');
      silentUtter.lang = 'zh-CN';
      silentUtter.volume = 0;
      window.speechSynthesis.speak(silentUtter);
    }
  } catch {
    // 忽略不支持的 WebView
  }
}

/**
 * 同步解锁全局 Web Audio 上下文与原生语音合成（必须在点击/触屏或微信 WeixinJSBridgeReady 内调用）。
 */
export function unlockGlobalAudio(): boolean {
  primeSpeechSynthesis();
  const ctx = ensureSharedContext();
  if (!ctx) {
    return false;
  }
  try {
    if (ctx.state !== 'running') {
      void ctx.resume().then(() => notifyUnlockState()).catch(() => {});
    }
    // iOS Safari / 微信 X5 硬件唤醒：同步播 1 采样静音缓冲
    const silent = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
    enqueuePreloadIds(CORE_PRELOAD_IDS, ctx);
    notifyUnlockState();
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

/**
 * 在应用启动时挂载全局触屏/微信桥接/页面切回解锁监听：
 * 即使打开摄像头（getUserMedia）或切后台挂起 AudioContext，轻触屏幕也能自动恢复。
 */
export function initGlobalAudioUnlock(): void {
  if (globalListenersAttached || typeof document === 'undefined') {
    return;
  }
  globalListenersAttached = true;

  const tryUnlock = () => {
    if (isGlobalAudioUnlocked() && speechPrimed) {
      return;
    }
    unlockGlobalAudio();
  };

  document.addEventListener('touchstart', tryUnlock, { capture: true, passive: true });
  document.addEventListener('pointerdown', tryUnlock, { capture: true, passive: true });
  document.addEventListener('click', tryUnlock, { capture: true, passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && sharedCtx && sharedCtx.state !== 'running') {
      void sharedCtx.resume().then(() => notifyUnlockState()).catch(() => {});
    }
  });

  document.addEventListener(
    'WeixinJSBridgeReady',
    () => {
      unlockGlobalAudio();
    },
    false,
  );
}

/** 判断当前是否在微信内置浏览器中（微信 Android X5 的 speechSynthesis 基本无声） */
export function isWeChatBrowser(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  return /micromessenger/i.test(navigator.userAgent);
}

/** 判断当前是否在手机端浏览器（iOS / Android / HarmonyOS 等） */
export function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  return /android|iphone|ipad|ipod|harmonyos|mobile|micromessenger/i.test(navigator.userAgent);
}

export class AudioCuePlayer {
  private currentSource: AudioBufferSourceNode | null = null;
  private fallbackAudio: HTMLAudioElement | null = null;
  private playSeq = 0;

  static isAudioAvailable(): boolean {
    return getAudioContextCtor() !== null || (typeof window !== 'undefined' && typeof Audio !== 'undefined');
  }

  /** 是否命中预录高清语音包 */
  hasCue(text: string): boolean {
    return resolveCueId(text) !== null;
  }

  /** 解锁移动端音频上下文并预热高频语音包 */
  unlock(): boolean {
    return unlockGlobalAudio();
  }

  /** 温和预加载指定纠错文案列表对应的预录语音 */
  preloadForTexts(texts: string[]): void {
    preloadCuesForTexts(texts);
  }

  /**
   * 尝试零延迟播放预录高清语音。
   * - 若 WAV 已解码在内存中：立即播报并返回 true；
   * - 若尚未解码（例如冷启动首次命中某动作专属纠错）：后台触发加载供下次零延迟使用，
   *   本次返回 false 交由调用方当场发警示短音 + TTS，彻底杜绝滞后 1–2 秒才错位响起！
   * - 例外：机位就绪（ready）允许 450ms 内异步补播。
   */
  playCue(text: string, volume: number, rate: number): boolean {
    const id = resolveCueId(text);
    if (!id || !AudioCuePlayer.isAudioAvailable()) {
      return false;
    }

    const vol = Math.min(1, Math.max(0, volume));
    const spd = Math.min(1.45, Math.max(0.8, rate));

    const ctx = ensureSharedContext();
    if (ctx) {
      const seq = ++this.playSeq;
      const playBuf = (buf: AudioBuffer) => {
        if (seq !== this.playSeq) {
          return;
        }
        runWhenContextRunning(ctx, (runningCtx) => {
          if (seq !== this.playSeq) {
            return;
          }
          try {
            this.stop(false);
            const src = runningCtx.createBufferSource();
            const gain = runningCtx.createGain();
            src.buffer = buf;
            src.playbackRate.value = spd;
            gain.gain.value = vol;
            src.connect(gain);
            gain.connect(runningCtx.destination);
            this.currentSource = src;
            src.onended = () => {
              if (this.currentSource === src) {
                this.currentSource = null;
              }
            };
            src.start(0);
          } catch {
            // 忽略播放异常
          }
        });
      };

      const cached = decodedBuffers.get(id);
      if (cached) {
        playBuf(cached);
        return true;
      }

      // 后台预取供下一次零延迟播放
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      void loadCueBuffer(id, ctx).then((buf) => {
        if (!buf || id !== 'ready') {
          return;
        }
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
        if (elapsed <= 450) {
          playBuf(buf);
        }
      });
      return id === 'ready';
    }

    // 极老环境回退 HTMLAudioElement
    if (typeof Audio !== 'undefined') {
      try {
        this.stop();
        const audio = new Audio(`${getBaseUrl()}audio/cues/${id}.wav`);
        audio.volume = vol;
        audio.playbackRate = spd;
        this.fallbackAudio = audio;
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * 播放极短轻量 Web Audio 提示音（不依赖网络与外部音频文件）。
   * 120ms 同类防重：避免同一帧姿态监测 + 规则反馈叠出双音，同时不影响连续犯错精准提示。
   */
  playTone(kind: ToneKind, volume = 0.7): void {
    if (volume <= 0) {
      return;
    }
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prevMs = lastToneAt.get(kind) ?? -Infinity;
    if (nowMs - prevMs < 120) {
      return;
    }
    lastToneAt.set(kind, nowMs);

    const ctx = ensureSharedContext();
    if (!ctx) {
      return;
    }
    runWhenContextRunning(ctx, (runningCtx) => {
      try {
        const now = runningCtx.currentTime;
        const gainLevel = Math.min(0.42, Math.max(0.08, volume * 0.34));
        const notes: Array<[number, number, number]> =
          kind === 'rep'
            ? [
                [880, 0, 0.08],
                [1174.66, 0.075, 0.11],
              ]
            : kind === 'ready'
              ? [
                  [659.25, 0, 0.09],
                  [987.77, 0.09, 0.14],
                ]
              : [
                  [587.33, 0, 0.09],
                  [440, 0.105, 0.13],
                ];

        for (const [freq, offset, dur] of notes) {
          const osc = runningCtx.createOscillator();
          const gain = runningCtx.createGain();
          osc.type = kind === 'fault' ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(freq, now + offset);
          gain.gain.setValueAtTime(0.001, now + offset);
          gain.gain.exponentialRampToValueAtTime(gainLevel, now + offset + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
          osc.connect(gain);
          gain.connect(runningCtx.destination);
          osc.start(now + offset);
          osc.stop(now + offset + dur + 0.015);
        }
      } catch {
        // 静默降级
      }
    });
  }

  /** 停止当前正在播放的预录语音 */
  stop(bumpSeq = true): void {
    if (bumpSeq) {
      this.playSeq += 1;
    }
    if (this.currentSource) {
      try {
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch {
        // 忽略已结束节点
      }
      this.currentSource = null;
    }
    if (this.fallbackAudio) {
      try {
        this.fallbackAudio.pause();
        this.fallbackAudio.currentTime = 0;
      } catch {
        // 忽略
      }
      this.fallbackAudio = null;
    }
  }
}
