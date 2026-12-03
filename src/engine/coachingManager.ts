import { COACHING_INTERVAL_MS, COACHING_RESUME_AFTER_ERROR_MS } from '../constants/config';

/**
 * CoachingManager —— 周期性动作要领播报。
 *
 * 独立于违规反馈：即使姿势正确，也按间隔轮换播报沉肩、挺胸、核心、
 * 器材摆放、握距和呼吸。与错误反馈共享播放通道，错误优先、不打断当前语句。
 */

export interface CoachingTickResult {
  text: string;
  kind: 'coaching';
  cueIndex: number;
}

export class CoachingManager {
  private cueIndex = 0;
  private nextCueAtMs = 0;
  private introSpoken = false;
  private intervalMs: number;
  private pauseAfterErrorMs: number;
  /** 上一轮播过的文案，用于避免短时间内重复同一句 */
  private lastText: string | null = null;

  constructor(
    intervalMs: number = COACHING_INTERVAL_MS,
    pauseAfterErrorMs: number = COACHING_RESUME_AFTER_ERROR_MS,
  ) {
    this.intervalMs = intervalMs;
    this.pauseAfterErrorMs = pauseAfterErrorMs;
  }

  /**
   * 运行时调整间隔（设置项用）。
   * 传 0 表示关闭周期性要领；其余合法区间 3000–30000ms。
   */
  setInterval(ms: number): void {
    if (!Number.isFinite(ms)) return;
    if (ms === 0) {
      this.intervalMs = 0;
      return;
    }
    if (ms >= 3000 && ms <= 30000) {
      this.intervalMs = ms;
    }
  }

  /** 当前间隔，供 UI 显示 */
  getInterval(): number {
    return this.intervalMs;
  }

  /** 开始训练时播报准备提示，并启动周期计时 */
  start(now: number): string {
    this.cueIndex = 0;
    this.introSpoken = true;
    this.nextCueAtMs = now + this.intervalMs;
    return '准备开始';
  }

  /**
   * 取当前应该播报的要领。
   * @param now 当前时刻
   * @param cues 动作配置的要领列表
   * @param lastErrorAtMs 最近一次纠错播报时刻
   */
  tick(now: number, cues: string[], lastErrorAtMs: number): CoachingTickResult | null {
    // intervalMs 为 0 表示用户关掉了要领播报
    if (this.intervalMs === 0) {
      return null;
    }
    if (!this.introSpoken || cues.length === 0 || now < this.nextCueAtMs) {
      return null;
    }
    if (now - lastErrorAtMs < this.pauseAfterErrorMs) {
      // 延后而不是直接吞掉，确保纠错后仍有要领播报
      this.nextCueAtMs = now + this.pauseAfterErrorMs;
      return null;
    }
    // 轮换到下一条；若与上一句相同（要领只有 1–2 条时很常见），
    // 再跳过一条，避免连续两次念同一句话
    let idx = this.cueIndex % cues.length;
    let text = cues[idx];
    if (cues.length > 1 && text === this.lastText) {
      idx = (idx + 1) % cues.length;
      text = cues[idx];
    }
    this.cueIndex = (idx + 1) % cues.length;
    this.lastText = text;
    this.nextCueAtMs = now + this.intervalMs;
    return { text: `动作要领：${text}`, kind: 'coaching', cueIndex: idx };
  }

  /** 暂停时停止推进周期 */
  pause(): void {
    this.introSpoken = false;
  }

  /** 恢复时重新计时 */
  resume(now: number): void {
    this.introSpoken = true;
    this.nextCueAtMs = now + this.intervalMs;
  }

  reset(): void {
    this.cueIndex = 0;
    this.nextCueAtMs = 0;
    this.introSpoken = false;
    this.lastText = null;
  }
}
