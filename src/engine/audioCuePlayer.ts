/**
 * AudioCuePlayer —— 预录高清中文教练语音包 + Web Audio 轻提示音引擎。
 *
 * 为什么替代纯 Web Speech API：
 * - 手机浏览器 / WebView / 蓝牙耳机下 speechSynthesis 常出现延迟、音质机械或偶发哑音；
 * - 训练核心纠错口令高度收敛，将最高频 12 句预录为本地 16kHz WAV，实现 <30ms 零延迟播放；
 * - 动态长文案（如大模型复盘）仍无缝回退到 Web Speech API。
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
  '没抬到与肩平行，再抬一点到肩高': 'lat-low',
  '抬太高了，超过肩线斜方肌就抢力了': 'lat-high',
  '没弯到位，再收一点，把小臂收到大臂上': 'curl-low',
  '大臂往前甩了，夹紧身侧别抬肘借力': 'curl-drift',
  '机位已就绪，开始训练': 'ready',
  '动作很标准，继续保持': 'rep-good',
};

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

export class AudioCuePlayer {
  private cache = new Map<string, HTMLAudioElement>();
  private currentAudio: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;

  static isAudioAvailable(): boolean {
    return typeof window !== 'undefined' && typeof Audio !== 'undefined';
  }

  /** 是否命中预录高清语音包 */
  hasCue(text: string): boolean {
    return Object.prototype.hasOwnProperty.call(CUE_AUDIO_MAP, text);
  }

  /**
   * 移动端用户手势解锁音频上下文（iOS Safari / Android WebView 必须由点击触发）。
   */
  unlock(): void {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        if (!this.audioCtx) {
          this.audioCtx = new Ctx();
        }
        if (this.audioCtx.state === 'suspended') {
          void this.audioCtx.resume().catch(() => {});
        }
      }
      // 预热最核心的耸肩与摇晃音频，保证路演现场零卡顿
      if (AudioCuePlayer.isAudioAvailable()) {
        for (const id of ['shrug-both', 'sway-bf', 'sway-dyn', 'sway-offset', 'ready']) {
          this.getOrCreateAudio(id);
        }
      }
    } catch {
      // 静默忽略
    }
  }

  private getOrCreateAudio(id: string): HTMLAudioElement | null {
    if (!AudioCuePlayer.isAudioAvailable()) {
      return null;
    }
    let audio = this.cache.get(id);
    if (!audio) {
      const url = `${getBaseUrl()}audio/cues/${id}.wav`;
      audio = new Audio(url);
      audio.preload = 'auto';
      this.cache.set(id, audio);
    }
    return audio;
  }

  /**
   * 尝试播放预录高清语音。命中并启动播放返回 true；否则返回 false 交由 TTS 回退。
   */
  playCue(text: string, volume: number, rate: number): boolean {
    const id = CUE_AUDIO_MAP[text];
    if (!id || !AudioCuePlayer.isAudioAvailable()) {
      return false;
    }
    const audio = this.getOrCreateAudio(id);
    if (!audio) {
      return false;
    }
    try {
      this.stop();
      audio.currentTime = 0;
      audio.volume = Math.min(1, Math.max(0, volume));
      audio.playbackRate = Math.min(1.5, Math.max(0.75, rate));
      this.currentAudio = audio;
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // 自动播放受限时静默忽略
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 播放极短轻量 Web Audio 提示音（不依赖网络与外部音频文件）。
   */
  playTone(kind: ToneKind, volume = 0.6): void {
    if (typeof window === 'undefined' || volume <= 0) {
      return;
    }
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) {
        return;
      }
      if (!this.audioCtx) {
        this.audioCtx = new Ctx();
      }
      const ctx = this.audioCtx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;
      const gainLevel = Math.min(0.28, Math.max(0.04, volume * 0.22));
      const notes: Array<[number, number, number]> =
        kind === 'rep'
          ? [
              [880, 0, 0.07],
              [1174.66, 0.065, 0.09],
            ]
          : kind === 'ready'
            ? [
                [659.25, 0, 0.08],
                [987.77, 0.08, 0.12],
              ]
            : [
                [523.25, 0, 0.075],
                [415.3, 0.09, 0.11],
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
        osc.stop(now + offset + dur + 0.01);
      }
    } catch {
      // 静默降级
    }
  }

  /** 停止当前正在播放的预录语音 */
  stop(): void {
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
      } catch {
        // 忽略
      }
      this.currentAudio = null;
    }
  }
}
