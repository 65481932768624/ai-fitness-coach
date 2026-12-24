/**
 * FeedbackManager —— 语音播报管理（专精犯错精准纠错提示 + 机位/计次提示音）。
 *
 * 特性：
 * - 同文案 3s 内去重，避免「复读机」；
 * - error 优先级高于 warn，严重错误抢播；
 * - 动作要领不再发出任何提示音，确保所有声音都对应真实犯错或明确状态；
 * - 犯错时即刻响起精准警示音 + 预录中文教练语音（已解码零延迟；未解码立即回退中文 TTS，不滞后错位）；
 * - 可开关 / 调音量 / 调语速；支持重播上一条。
 */

import { FEEDBACK_MIN_INTERVAL_MS } from '../constants/config';
import type { RuleViolation } from '../types/training';
import {
  AudioCuePlayer,
  isMobileBrowser,
  isWeChatBrowser,
  pickChineseVoice,
  type ToneKind,
} from './audioCuePlayer';

export type SpeechKind = 'fault' | 'status';

function kindToTone(kind: SpeechKind): ToneKind {
  return kind === 'status' ? 'ready' : 'fault';
}

export class FeedbackManager {
  private minIntervalMs: number;
  private lastSpokenAt: Map<string, number>;
  private enabled: boolean;
  private volume: number;
  private rate: number;
  private lastText: string | null;
  private lastKind: SpeechKind;
  private lang: string;
  private cuePlayer: AudioCuePlayer;
  private ttsTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * @param minIntervalMs 同文案去重间隔（ms），默认 FEEDBACK_MIN_INTERVAL_MS
   */
  constructor(minIntervalMs: number = FEEDBACK_MIN_INTERVAL_MS) {
    this.minIntervalMs = minIntervalMs;
    this.lastSpokenAt = new Map<string, number>();
    this.enabled = true;
    this.volume = 1;
    this.rate = 1.05;
    this.lastText = null;
    this.lastKind = 'fault';
    this.lang = 'zh-CN';
    this.cuePlayer = new AudioCuePlayer();
  }

  /** 检测浏览器是否支持语音播报（原生 speechSynthesis 或预录 Audio 任一可用） */
  static isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      ('speechSynthesis' in window || AudioCuePlayer.isAudioAvailable())
    );
  }

  /** 解锁移动端音频上下文并预热高频语音包 */
  unlockAudio(): void {
    this.cuePlayer.unlock();
  }

  /** 温和预加载当前动作纠错语音包到内存 */
  preloadForTexts(texts: string[]): void {
    this.cuePlayer.preloadForTexts(texts);
  }

  /** 播放极短轻量音效（计次成功 / 错误提醒 / 机位就绪） */
  playTone(kind: ToneKind): void {
    if (!this.enabled) {
      return;
    }
    this.cuePlayer.playTone(kind, this.volume);
  }

  /**
   * 提交本帧违规，按优先级选出候选文案并尝试播报。
   * - error 优先于 warn；
   * - 同文案在 minIntervalMs 内跳过；
   * @param violations 本帧违规列表
   * @param timestampMs 时间戳（ms）
   * @returns 实际播报的文案；未播报返回 null
   */
  submit(violations: RuleViolation[], timestampMs: number): string | null {
    if (violations.length === 0) {
      return null;
    }

    // 优先级排序：error 在前，其次按时间
    const sorted = [...violations].sort((a, b) => {
      if (a.severity === b.severity) {
        return a.timestampMs - b.timestampMs;
      }
      return a.severity === 'error' ? -1 : 1;
    });

    for (const v of sorted) {
      if (this.speak(v.message, timestampMs, 'fault')) {
        return v.message;
      }
    }
    return null;
  }

  /**
   * 直接播报一段文案（带去重）。
   * 动作要领（以「动作要领」开头）静默跳过，避免干扰犯错提示。
   * @param text 文案
   * @param timestampMs 时间戳（ms）
   * @param kind 语义类型（fault / status）
   * @returns 是否实际播报
   */
  speak(text: string, timestampMs: number, kind: SpeechKind = 'fault'): boolean {
    if (!text || text.startsWith('动作要领') || !this.enabled || !FeedbackManager.isSupported()) {
      return false;
    }

    const last = this.lastSpokenAt.get(text);
    if (last !== undefined && timestampMs - last < this.minIntervalMs) {
      return false;
    }

    const toneKind = kindToTone(kind);

    try {
      this.clearTimers();

      // 1. 优先命中已解码的预录中文教练语音包（手机/微信零延迟、零 TTS 兼容坑）
      if (this.cuePlayer.playCue(text, this.volume, this.rate)) {
        if (kind === 'fault') {
          this.cuePlayer.playTone('fault', this.volume * 0.78);
        }
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
        this.lastSpokenAt.set(text, timestampMs);
        this.lastText = text;
        this.lastKind = kind;
        this.pruneMap(timestampMs);
        return true;
      }

      // 2. 无 speechSynthesis 环境（部分手机 WebView）：直接发出对应 Web Audio 提示音
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        this.cuePlayer.playTone(toneKind, this.volume);
        this.lastSpokenAt.set(text, timestampMs);
        this.lastText = text;
        this.lastKind = kind;
        this.pruneMap(timestampMs);
        return true;
      }

      // 3. 未命中或尚未解码的动态纠错文案：
      //    手机/微信端先当场发一记精准提示音，再走安全中文 TTS，绝不静默也不滞后
      const mobileFallbackPlayed = isWeChatBrowser() || isMobileBrowser();
      if (mobileFallbackPlayed) {
        this.cuePlayer.playTone(toneKind, this.volume);
      }

      this.cuePlayer.stop();
      const synth = window.speechSynthesis;
      const wasBusy = Boolean(synth.speaking || synth.pending);
      synth.cancel();
      synth.resume?.();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = this.lang;
      utterance.volume = this.volume;
      utterance.rate = this.rate;
      const zhVoice = pickChineseVoice();
      const isNativeApk = Boolean(
        (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
      );
      // 原生 APK 若系统未标记本地离线中文 TTS 声音，绝不放行未指定 voice 的云端 TTS；保留即时提示音与文字
      if (isNativeApk && !zhVoice) {
        if (!mobileFallbackPlayed) {
          this.cuePlayer.playTone(toneKind, this.volume);
        }
        this.lastSpokenAt.set(text, timestampMs);
        this.lastText = text;
        this.lastKind = kind;
        this.pruneMap(timestampMs);
        return true;
      }
      if (zhVoice) {
        utterance.voice = zhVoice;
      }

      let ttsStarted = false;
      let fallbackTriggered = mobileFallbackPlayed;
      const triggerFallbackTone = () => {
        if (!fallbackTriggered && this.enabled) {
          fallbackTriggered = true;
          this.cuePlayer.playTone(toneKind, this.volume);
        }
      };

      utterance.onstart = () => {
        ttsStarted = true;
        if (this.watchdogTimer) {
          clearTimeout(this.watchdogTimer);
          this.watchdogTimer = null;
        }
      };
      utterance.onerror = () => {
        triggerFallbackTone();
      };

      const doSpeak = () => {
        try {
          synth.resume?.();
          synth.speak(utterance);
          if (!fallbackTriggered && typeof setTimeout === 'function') {
            this.watchdogTimer = setTimeout(() => {
              this.watchdogTimer = null;
              if (!ttsStarted) {
                triggerFallbackTone();
              }
            }, 400);
          }
        } catch {
          triggerFallbackTone();
        }
      };

      // 修复 Android Chrome / iOS Safari 同 tick cancel() 后立即 speak() 被静默吞掉的坑
      if (isMobileBrowser() && wasBusy && typeof setTimeout === 'function') {
        this.ttsTimer = setTimeout(() => {
          this.ttsTimer = null;
          doSpeak();
        }, 35);
      } else {
        doSpeak();
      }

      this.lastSpokenAt.set(text, timestampMs);
      this.lastText = text;
      this.lastKind = kind;
      this.pruneMap(timestampMs);
      return true;
    } catch (error) {
      console.warn('[FeedbackManager] 语音播报失败', error);
      return false;
    }
  }

  /** 强制播报（忽略去重，用于机位就绪 / 重播） */
  forceSpeak(text: string, timestampMs: number, kind: SpeechKind = 'status'): boolean {
    this.lastSpokenAt.delete(text);
    return this.speak(text, timestampMs, kind);
  }

  /**
   * 重播上一条文案。
   * @param timestampMs 当前时间戳（ms）
   */
  replayLast(timestampMs: number): boolean {
    if (!this.lastText) {
      return false;
    }
    return this.forceSpeak(this.lastText, timestampMs, this.lastKind);
  }

  private clearTimers(): void {
    if (this.ttsTimer) {
      clearTimeout(this.ttsTimer);
      this.ttsTimer = null;
    }
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  /** 清空过期去重记录，避免 Map 无限增长 */
  private pruneMap(timestampMs: number): void {
    for (const [key, ts] of this.lastSpokenAt.entries()) {
      if (timestampMs - ts > this.minIntervalMs * 4) {
        this.lastSpokenAt.delete(key);
      }
    }
  }

  /** 语音开关 */
  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!value) {
      this.clearTimers();
      this.cuePlayer.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    }
  }

  /** 是否启用 */
  isEnabled(): boolean {
    return this.enabled;
  }

  /** 设置音量 0-1 */
  setVolume(value: number): void {
    this.volume = Math.min(1, Math.max(0, value));
  }

  /** 设置语速 0.5-2 */
  setRate(value: number): void {
    this.rate = Math.min(2, Math.max(0.5, value));
  }

  /** 重置状态 */
  reset(): void {
    this.clearTimers();
    this.lastSpokenAt.clear();
    this.lastText = null;
    this.lastKind = 'fault';
    this.cuePlayer.stop();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }
}
