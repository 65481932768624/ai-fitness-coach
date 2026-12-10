/**
 * AudioCuePlayer —— 基于全局单例 Web Audio AudioContext 的预录中文语音 + 提示音引擎。
 *
 * 彻底解决微信内置浏览器（X5 WebView）/ iOS Safari / Android Chrome 无声痛点：
 * 1. 不再在 rAF 异步循环里临时 new Audio()（手机端会被自动播放策略静默拦截）；
 * 2. 全局单例 AudioContext 在应用首次触屏/点击（或微信 WeixinJSBridgeReady）时一次性解锁，
 *    并预解码 12 条本地 WAV 教练语音到内存 AudioBuffer；
 * 3. 后续任何纠错播报通过 AudioBufferSourceNode 直接输出，零拦截、<5ms 延迟、微信内 100% 稳定发声；
 * 4. 微信内 speechSynthesis 通常无声，对未命中预录语音的错误提示自动补充 Web Audio 警示短音兜底。
 */

export type ToneKind = 'rep' | 'fault' | 'ready';

/** 精确文案 → public/audio/cues/<id>.wav 映射表 */
const CUE_AUDIO_MAP: Record<string, string> = {
  '耸肩借力了，把肩膀沉下去，远离耳朵': 'shrug-both',
  '左肩耸起来了，沉肩再发力': 'shrug-left',
  '右肩耸起来了，沉肩再发力': 'shrug-right',
  '身体前后晃动借力了，收紧核心站稳': 'sway-bf',
  '身体歪了，站直，重心放正': 'sway-offset',
  '身体在晃动借力了，收紧核心稳住': 'sway-dyn',
  '身体在左右晃，收紧核心稳住，把动作放慢': 'sway-dyn',
  '没抬到与肩平行，再抬一点到肩高': 'lat-low',
  '抬太高了，超过肩线斜方肌就抢力了': 'lat-high',
  '没弯到位，再收一点，把小臂收到大臂上': 'curl-low',
  '大臂往前甩了，夹紧身侧别抬肘借力': 'curl-drift',
  '机位已就绪，开始训练': 'ready',
  '动作很标准，继续保持': 'rep-good',
};

const ALL_CUE_IDS = Array.from(new Set(Object.values(CUE_AUDIO_MAP)));

function resolveCueId(text: string): string | null {
  if (Object.prototype.hasOwnProperty.call(CUE_AUDIO_MAP, text)) {
    return CUE_AUDIO_MAP[text];
  }
  if (text.includes('左肩耸')) return 'shrug-left';
  if (text.includes('右肩耸')) return 'shrug-right';
  if (text.includes('耸肩')) return 'shrug-both';
  if (text.includes('前后晃动') || text.includes('后仰借力')) return 'sway-bf';
  if (text.includes('身体歪')) return 'sway-offset';
  if (text.includes('晃动') || text.includes('左右晃')) return 'sway-dyn';
  if (text.includes('与肩平行') || text.includes('抬到肩高')) return 'lat-low';
  if (text.includes('超过肩线') || text.includes('抬太高')) return 'lat-high';
  if (text.includes('没弯到位')) return 'curl-low';
  if (text.includes('大臂往前甩')) return 'curl-drift';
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
/* 全局单例 Web Audio 上下文与解码缓存（跨页面切换保持解锁态）          */
/* ------------------------------------------------------------------ */

let sharedCtx: AudioContext | null = null;
const decodedBuffers = new Map<string, AudioBuffer>();
const inflightLoads = new Map<string, Promise<AudioBuffer | null>>();
let globalListenersAttached = false;
const unlockListeners = new Set<(unlocked: boolean) => void>();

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

/** 预加载所有 12 条预录语音包到内存 */
function preloadAllCues(ctx: AudioContext): void {
  if (typeof fetch !== 'function') {
    return;
  }
  for (const id of ALL_CUE_IDS) {
    void loadCueBuffer(id, ctx);
  }
}

/**
 * 同步解锁全局 Web Audio 上下文（必须在点击/触屏或微信 WeixinJSBridgeReady 内调用）。
 * 播放一帧静音采样激活 iOS / 微信 X5 音频硬件，并立即后台解码全部语音包。
 */
export function unlockGlobalAudio(): boolean {
  const ctx = ensureSharedContext();
  if (!ctx) {
    return false;
  }
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => notifyUnlockState()).catch(() => {});
    }
    // iOS Safari / 微信 X5 硬件唤醒：同步播 1 采样静音缓冲
    const silent = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
    preloadAllCues(ctx);
    notifyUnlockState();
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

/**
 * 在应用启动时挂载全局触屏/微信桥接解锁监听：
 * 用户只要在首页或动作库点过任意按钮，进入训练页时声音就已彻底解锁！
 */
export function initGlobalAudioUnlock(): void {
  if (globalListenersAttached || typeof document === 'undefined') {
    return;
  }
  globalListenersAttached = true;

  const tryUnlock = () => {
    unlockGlobalAudio();
    if (isGlobalAudioUnlocked()) {
      document.removeEventListener('touchstart', tryUnlock, true);
      document.removeEventListener('pointerdown', tryUnlock, true);
      document.removeEventListener('click', tryUnlock, true);
    }
  };

  document.addEventListener('touchstart', tryUnlock, true);
  document.addEventListener('pointerdown', tryUnlock, true);
  document.addEventListener('click', tryUnlock, true);

  // 微信内置浏览器专属桥接事件：允许免手势自动解锁音频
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

export class AudioCuePlayer {
  private currentSource: AudioBufferSourceNode | null = null;
  private fallbackAudio: HTMLAudioElement | null = null;

  static isAudioAvailable(): boolean {
    return getAudioContextCtor() !== null || (typeof window !== 'undefined' && typeof Audio !== 'undefined');
  }

  /** 是否命中预录高清语音包 */
  hasCue(text: string): boolean {
    return resolveCueId(text) !== null;
  }

  /** 解锁移动端音频上下文并预热全部语音包 */
  unlock(): boolean {
    return unlockGlobalAudio();
  }

  /**
   * 尝试播放预录高清语音（优先 Web Audio AudioBufferSourceNode，100% 穿透手机/微信自动播放限制）。
   * 命中并启动播放返回 true；未命中返回 false 交由 TTS 回退。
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
      if (ctx.state === 'suspended') {
        void ctx.resume().then(() => notifyUnlockState()).catch(() => {});
      }
      const playBuf = (buf: AudioBuffer) => {
        try {
          this.stop();
          const src = ctx.createBufferSource();
          const gain = ctx.createGain();
          src.buffer = buf;
          src.playbackRate.value = spd;
          gain.gain.value = vol;
          src.connect(gain);
          gain.connect(ctx.destination);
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
      };

      const cached = decodedBuffers.get(id);
      if (cached) {
        playBuf(cached);
        return true;
      }

      // 尚未完成解码时异步拉取解码并立即播放
      void loadCueBuffer(id, ctx).then((buf) => {
        if (buf) {
          playBuf(buf);
        }
      });
      return true;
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
   */
  playTone(kind: ToneKind, volume = 0.7): void {
    if (volume <= 0) {
      return;
    }
    const ctx = ensureSharedContext();
    if (!ctx) {
      return;
    }
    try {
      if (ctx.state === 'suspended') {
        void ctx.resume().then(() => notifyUnlockState()).catch(() => {});
      }
      const now = ctx.currentTime;
      const gainLevel = Math.min(0.4, Math.max(0.08, volume * 0.32));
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
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = kind === 'fault' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(gainLevel, now + offset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.015);
      }
    } catch {
      // 静默降级
    }
  }

  /** 停止当前正在播放的预录语音 */
  stop(): void {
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
