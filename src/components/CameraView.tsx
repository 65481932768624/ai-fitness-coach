/**
 * CameraView —— 视频 + 骨架 canvas 叠加容器。
 *
 * v4：参考稿里视频框是一块"通电的深色玻璃"——深墨绿底 + 边缘一圈青绿辉光。
 * 做法：外层一条极淡的青绿光晕（blur），内层 1px 青绿描边 + 顶部内高光，
 * 画面本身仍是纯深色承载，所以白色玻璃 HUD 在上面始终读得清。
 */

import type { RefObject } from 'react';
import { SkeletonCanvas } from './SkeletonCanvas';

export interface CameraViewProps {
  /** video ref */
  videoRef: RefObject<HTMLVideoElement>;
  /** canvas ref */
  canvasRef: RefObject<HTMLCanvasElement>;
  /** 画布渲染分辨率宽（px），默认 1280 */
  renderWidth?: number;
  /** 画布渲染分辨率高（px），默认 720 */
  renderHeight?: number;
  /**
   * 画面框宽高比。默认 4/3，比 16/9 更高，方便看全身。
   *
   * 视频与 canvas 都用 object-contain：容器比例和画面比例不一致时
   * 按比例留边而不是裁切，保证骨架不会和画面对错位。
   */
  aspectRatio?: number;
  /**
   * 画面是否水平镜像。
   *
   * 前置摄像头镜像更符合「照镜子」，后置摄像头必须不镜像，
   * 否则用户看到的左右与实际相反。视频与骨架 canvas 必须用同一个值，
   * 否则骨架会跟画面错位。
   */
  mirrored?: boolean;
  /** 叠加层内容（HUD / 状态提示） */
  overlay?: React.ReactNode;
}

export function CameraView({
  videoRef,
  canvasRef,
  renderWidth = 1280,
  renderHeight = 720,
  aspectRatio = 4 / 3,
  mirrored = true,
  overlay,
}: CameraViewProps): JSX.Element {
  const flip = mirrored ? 'scaleX(-1)' : undefined;

  /*
   * canvas 的内部像素比例必须和容器一致，否则骨架会被 CSS 拉伸变形。
   * 保持宽度 1280，按容器比例反推高度；同时不低于 720，避免分辨率下降。
   */
  const canvasWidth = renderWidth;
  const canvasHeight = Math.max(renderHeight, Math.round(renderWidth / aspectRatio));

  return (
    <div className="relative">
      {/* 边缘辉光 */}
      <div className="pointer-events-none absolute -inset-px rounded-panel bg-aqua/25 blur-[16px]" />

      <div
        className="relative w-full overflow-hidden rounded-panel border border-aqua/35 bg-deep-800 shadow-frame"
        style={{ aspectRatio: String(aspectRatio) }}
      >
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-contain"
          style={{ transform: flip }}
          playsInline
          muted
          autoPlay
        />
        <div style={{ transform: flip }} className="absolute inset-0">
          <SkeletonCanvas canvasRef={canvasRef} width={canvasWidth} height={canvasHeight} />
        </div>

        {/* 顶部内高光：让边框看起来是"通电"的 */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-aqua/[.14] to-transparent" />
        <div className="pointer-events-none absolute inset-0 rounded-panel ring-1 ring-inset ring-white/[.06]" />

        {overlay}
      </div>
    </div>
  );
}

export default CameraView;
