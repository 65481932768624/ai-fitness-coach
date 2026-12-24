/**
 * CameraView —— 视频 + 骨架 canvas 叠加容器。
 *
 * 移动端竖屏自适应：
 * - 自动读取摄像头真实分辨率比例（videoWidth / videoHeight）；
 * - 手机竖屏流（9:16 / 3:4）自动切换大尺寸竖屏画框，彻底消除左右黑边；
 * - 视频采用 object-cover 铺满画框，并与 CanvasRenderer 共享同口径 cover 投影矩阵，
 *   保证横竖屏、任意比例下 33 个关节点与人体像素级对齐。
 */

import { useEffect, useState, type RefObject } from 'react';
import { SkeletonCanvas } from './SkeletonCanvas';

export interface CameraViewProps {
  /** video ref */
  videoRef: RefObject<HTMLVideoElement>;
  /** canvas ref */
  canvasRef: RefObject<HTMLCanvasElement>;
  /** 画布基准宽度（px），默认 1280（竖屏时自动取 720 降低移动端开销） */
  renderWidth?: number;
  /** 画布最小高度（px），默认 720 */
  renderHeight?: number;
  /**
   * 桌面横屏默认画面框宽高比（默认 4/3）。
   * 检测到手机竖屏摄像头流时会自动切换为竖屏比例，不留黑边。
   */
  aspectRatio?: number;
  /**
   * 画面是否水平镜像。
   * 视频与骨架 canvas 必须用同一个值，否则骨架会跟画面左右反转。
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
  const [streamAspect, setStreamAspect] = useState<number | null>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      return 3 / 4;
    }
    return null;
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    const syncAspect = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setStreamAspect(video.videoWidth / video.videoHeight);
      }
    };
    syncAspect();
    video.addEventListener('loadedmetadata', syncAspect);
    video.addEventListener('resize', syncAspect);
    return () => {
      video.removeEventListener('loadedmetadata', syncAspect);
      video.removeEventListener('resize', syncAspect);
    };
  }, [videoRef]);

  // 竖屏摄像头流（ar < 0.95）自动使用大画幅竖屏框（0.62~0.80），铺满手机屏且不留黑边；
  // 桌面横屏流保持 aspectRatio（默认 4/3）。
  const isPortraitStream = streamAspect !== null && streamAspect < 0.95;
  const effectiveAspect = isPortraitStream
    ? Math.max(0.62, Math.min(0.8, streamAspect))
    : aspectRatio;

  // 移动端竖屏 480px、移动端横屏 640px（相对 1280×960 减少 75% 像素填充开销），骨架零延迟跟手
  const isMobileDevice =
    typeof window !== 'undefined' &&
    (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') || window.innerWidth < 768);
  const canvasWidth = isPortraitStream
    ? Math.min(renderWidth, 480)
    : isMobileDevice
      ? Math.min(renderWidth, 640)
      : renderWidth;
  const canvasHeight = isPortraitStream
    ? Math.round(canvasWidth / effectiveAspect)
    : isMobileDevice
      ? Math.round(canvasWidth / effectiveAspect)
      : Math.max(renderHeight, Math.round(canvasWidth / effectiveAspect));

  return (
    <div className="relative">
      {/* 边缘辉光（仅桌面端显示，避免 Android WebView 视频叠加 blur 合成回读降帧） */}
      <div className="pointer-events-none absolute -inset-px hidden rounded-panel bg-aqua/25 blur-[16px] sm:block" />

      <div
        className="relative w-full overflow-hidden rounded-panel border border-aqua/35 bg-deep-800 shadow-frame"
        style={{
          aspectRatio: String(effectiveAspect),
          maxHeight: isPortraitStream ? '74vh' : undefined,
        }}
      >
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-cover"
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
