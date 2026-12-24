/**
 * CanvasRenderer —— 骨架绘制（HTML Canvas 2D）。
 *
 * 绘制内容：
 * - 按与 CSS `object-cover` / `object-contain` 严格一致的投影矩阵映射归一化坐标，
 *   消除手机竖屏/桌面横屏比例不一致导致的骨架偏移拉伸；
 * - 骨架连线（低可见度点连线淡化）；
 * - 关键点圆点；
 * - 违规相关关节标红（支持规则关节 + 耸肩双肩标红 + 摇晃躯干标红）。
 */

import { SKELETON_CONNECTIONS } from '../constants/landmarks';
import { VISIBILITY_THRESHOLD } from '../constants/config';
import type { ExerciseConfig } from '../types/exercise';
import type { Landmark } from '../types/pose';
import type { RuleViolation } from '../types/training';

export interface VideoProjectionInfo {
  /** 摄像头视频流原始宽（px） */
  videoWidth: number;
  /** 摄像头视频流原始高（px） */
  videoHeight: number;
  /** 与 <video> CSS 保持一致的裁切/留边模式，默认 'cover' */
  fitMode?: 'cover' | 'contain';
}

export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D | null = null;
  private canvas: HTMLCanvasElement | null = null;

  /**
   * 绑定 canvas 节点。
   * @param canvas HTMLCanvasElement
   */
  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true, desynchronized: true }) ?? canvas.getContext('2d');
  }

  /**
   * 绘制一帧。
   * @param landmarks 平滑后关键点
   * @param violations 本帧违规（用于关节标红）
   * @param config 当前动作配置（用于解析违规依赖的关键点）
   * @param videoInfo 原始视频流宽高与适配模式（用于像素级对齐骨架）
   */
  render(
    landmarks: Landmark[],
    violations: RuleViolation[],
    config: ExerciseConfig,
    videoInfo?: VideoProjectionInfo,
  ): void {
    if (!this.ctx || !this.canvas) {
      return;
    }
    const { width, height } = this.canvas;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, width, height);

    if (landmarks.length < 33) {
      return;
    }

    // 计算与 CSS object-cover / object-contain 完全一致的归一化坐标映射参数
    let scaleX = 1;
    let scaleY = 1;
    if (videoInfo && videoInfo.videoWidth > 0 && videoInfo.videoHeight > 0) {
      const videoAR = videoInfo.videoWidth / videoInfo.videoHeight;
      const containerAR =
        this.canvas.clientWidth > 0 && this.canvas.clientHeight > 0
          ? this.canvas.clientWidth / this.canvas.clientHeight
          : width / Math.max(height, 1);
      const fitMode = videoInfo.fitMode ?? 'cover';
      if (fitMode === 'cover') {
        if (videoAR > containerAR) {
          scaleX = videoAR / containerAR;
        } else {
          scaleY = containerAR / videoAR;
        }
      } else {
        if (videoAR > containerAR) {
          scaleY = containerAR / videoAR;
        } else {
          scaleX = videoAR / containerAR;
        }
      }
    }

    const projectX = (nx: number) => (0.5 + (nx - 0.5) * scaleX) * width;
    const projectY = (ny: number) => (0.5 + (ny - 0.5) * scaleY) * height;

    // 收集需要标红的关键点索引（覆盖规则关节 + 耸肩/摇晃专项预警）
    const highlight = new Set<number>();
    for (const v of violations) {
      if (v.ruleId === 'shrug') {
        highlight.add(11);
        highlight.add(12);
        continue;
      }
      if (v.ruleId === 'sway') {
        highlight.add(11);
        highlight.add(12);
        highlight.add(23);
        highlight.add(24);
        continue;
      }
      const rule = config.rules.find((r) => r.id === v.ruleId);
      if (rule) {
        const t: [number, number, number] = v.triple ?? [
          rule.triple.a,
          rule.triple.b,
          'c' in rule.triple ? rule.triple.c : rule.triple.b,
        ];
        highlight.add(t[0]);
        highlight.add(t[1]);
        highlight.add(t[2]);
      }
    }

    // 1. 分组批量绘制骨架连线（把每帧 ~130 次 draw call 压缩为 6 次，显著提升 Android WebView 绘制帧率）
    const baseSize = Math.min(width, height);
    const lineWidth = Math.max(2.2, baseSize / 210);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const visibleEdges: Array<[number, number, number, number]> = [];
    const faintEdges: Array<[number, number, number, number]> = [];
    const badEdges: Array<[number, number, number, number]> = [];

    for (const [i, j] of SKELETON_CONNECTIONS) {
      const p1 = landmarks[i];
      const p2 = landmarks[j];
      if (!p1 || !p2) {
        continue;
      }
      const x1 = projectX(p1.x);
      const y1 = projectY(p1.y);
      const x2 = projectX(p2.x);
      const y2 = projectY(p2.y);
      const visible = p1.visibility >= VISIBILITY_THRESHOLD && p2.visibility >= VISIBILITY_THRESHOLD;
      if (highlight.has(i) && highlight.has(j)) {
        badEdges.push([x1, y1, x2, y2]);
      } else if (visible) {
        visibleEdges.push([x1, y1, x2, y2]);
      } else {
        faintEdges.push([x1, y1, x2, y2]);
      }
    }

    const strokeBatch = (
      edges: Array<[number, number, number, number]>,
      lw: number,
      style: string,
    ): void => {
      if (edges.length === 0) return;
      ctx.lineWidth = lw;
      ctx.strokeStyle = style;
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of edges) {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    };

    // 暗边阴影 + 亮白主线 + 违规红线
    strokeBatch(faintEdges, lineWidth + 2, 'rgba(5, 14, 16, 0.16)');
    strokeBatch(faintEdges, lineWidth, 'rgba(255, 255, 255, 0.22)');
    strokeBatch(visibleEdges, lineWidth + 2.4, 'rgba(5, 14, 16, 0.45)');
    strokeBatch(visibleEdges, lineWidth, 'rgba(255, 255, 255, 0.94)');
    strokeBatch(badEdges, lineWidth + 3, 'rgba(5, 14, 16, 0.5)');
    strokeBatch(badEdges, lineWidth + 1.2, 'rgba(255, 107, 107, 0.96)');

    // 2. 分组批量绘制关键点：正常态用青柠，违规关节转红并加光环
    const radius = Math.max(3.2, baseSize / 135);
    const normalPts: Array<[number, number]> = [];
    const badPts: Array<[number, number]> = [];
    for (let i = 0; i < landmarks.length; i += 1) {
      const p = landmarks[i];
      if (p.visibility < VISIBILITY_THRESHOLD) {
        continue;
      }
      const pt: [number, number] = [projectX(p.x), projectY(p.y)];
      if (highlight.has(i)) {
        badPts.push(pt);
      } else {
        normalPts.push(pt);
      }
    }

    if (normalPts.length > 0) {
      ctx.beginPath();
      for (const [cx, cy] of normalPts) {
        ctx.moveTo(cx + radius, cy);
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      }
      ctx.fillStyle = '#C9F26B';
      ctx.fill();
      ctx.strokeStyle = 'rgba(5, 14, 16, 0.4)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }

    if (badPts.length > 0) {
      const badR = radius * 1.7;
      ctx.beginPath();
      for (const [cx, cy] of badPts) {
        ctx.moveTo(cx + badR, cy);
        ctx.arc(cx, cy, badR, 0, Math.PI * 2);
      }
      ctx.fillStyle = '#FF6B6B';
      ctx.fill();
      ctx.strokeStyle = 'rgba(185, 28, 28, 0.95)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      const haloR = radius * 3.0;
      ctx.beginPath();
      for (const [cx, cy] of badPts) {
        ctx.moveTo(cx + haloR, cy);
        ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      }
      ctx.strokeStyle = 'rgba(255, 107, 107, 0.6)';
      ctx.lineWidth = Math.max(2, baseSize / 200);
      ctx.stroke();
    }
  }

  /** 清空画布 */
  clear(): void {
    if (!this.ctx || !this.canvas) {
      return;
    }
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /** 解绑 */
  detach(): void {
    this.ctx = null;
    this.canvas = null;
  }
}
