/**
 * keyframeCapturer —— 关键帧采集与 2×2 拼图生成器（供 L2 视觉大模型直判）。
 *
 * 为什么需要拼图：
 * 纯骨骼点永远看不出耸肩细节、脚跟离地、底部弓背、手腕遮挡与杠铃倾斜。
 * 每次动作以 ~180ms 间隔缓存缩略帧（最多 16 帧），动作结束时挑出
 * 「起始 / 去程 / 极值 / 回程」4 帧拼成一张 512×512 JPEG（约 25-45KB），
 * 只发一张图给 VLM，成本极低且时序与姿态一目了然。
 *
 * 严格环境防御：Node 测试环境（无 document）或视频未就绪时返回 null，绝不抛错。
 */

interface CapturedThumb {
  tMs: number;
  canvas: HTMLCanvasElement;
}

const CELL_SIZE = 256;
const GRID_SIZE = CELL_SIZE * 2; // 512×512
const MIN_INTERVAL_MS = 180;
const MAX_BUFFER_FRAMES = 16;

export class KeyframeCapturer {
  private frames: CapturedThumb[] = [];
  private lastCaptureMs = -Infinity;

  /**
   * 尝试从视频采集一帧缩略图（受节流间隔控制）。
   */
  capture(video: HTMLVideoElement, nowMs: number): void {
    if (typeof document === 'undefined' || !video || video.readyState < 2) {
      return;
    }
    if (video.videoWidth <= 0 || video.videoHeight <= 0) {
      return;
    }
    if (nowMs - this.lastCaptureMs < MIN_INTERVAL_MS) {
      return;
    }
    this.lastCaptureMs = nowMs;

    try {
      const thumb = document.createElement('canvas');
      thumb.width = CELL_SIZE;
      thumb.height = CELL_SIZE;
      const ctx = thumb.getContext('2d');
      if (!ctx) return;

      // 保持居中裁剪为正方形，避免人体被拉伸变形误导 VLM
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const side = Math.min(vw, vh);
      const sx = (vw - side) / 2;
      const sy = (vh - side) / 2;
      ctx.drawImage(video, sx, sy, side, side, 0, 0, CELL_SIZE, CELL_SIZE);

      this.frames.push({ tMs: nowMs, canvas: thumb });
      if (this.frames.length > MAX_BUFFER_FRAMES) {
        this.frames.shift();
      }
    } catch {
      // 忽略离屏画布异常
    }
  }

  /**
   * 根据极值点占比挑选 4 个关键帧，拼成 512×512 JPEG DataURL。
   * @param extremeRatio 极值帧在动作中的位置占比（0..1，默认 0.5）
   */
  buildCollage(extremeRatio = 0.5): string | null {
    if (typeof document === 'undefined' || this.frames.length < 3) {
      return null;
    }
    const n = this.frames.length;
    const mid = Math.max(1, Math.min(n - 2, Math.round((n - 1) * extremeRatio)));
    const picks = [
      0,
      Math.max(0, Math.round(mid * 0.5)),
      mid,
      Math.min(n - 1, Math.round(mid + (n - 1 - mid) * 0.5)),
    ];
    const labels = ['1.起始', '2.去程', '3.极值', '4.回程'];

    try {
      const grid = document.createElement('canvas');
      grid.width = GRID_SIZE;
      grid.height = GRID_SIZE;
      const ctx = grid.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#111';
      ctx.fillRect(0, 0, GRID_SIZE, GRID_SIZE);

      for (let i = 0; i < 4; i += 1) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = col * CELL_SIZE;
        const y = row * CELL_SIZE;
        const thumb = this.frames[picks[i]];
        if (thumb) {
          ctx.drawImage(thumb.canvas, x, y, CELL_SIZE, CELL_SIZE);
        }
        // 半透明标签徽章
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fillRect(x + 6, y + 6, 72, 22);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(labels[i], x + 12, y + 21);
      }

      return grid.toDataURL('image/jpeg', 0.72);
    } catch {
      return null;
    }
  }

  /** 当前已缓冲帧数 */
  size(): number {
    return this.frames.length;
  }

  reset(): void {
    this.frames = [];
    this.lastCaptureMs = -Infinity;
  }
}
