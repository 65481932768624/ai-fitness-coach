/**
 * useCamera —— 摄像头权限与视频流管理。
 *
 * 负责 getUserMedia、把流绑定到 video 元素、错误态与清理。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isMirroredFacing,
  resolveFacing,
  type CameraFacing,
} from '../utils/cameraFacing';

/** 摄像头错误态 */
export interface CameraError {
  /** 错误码：denied / notfound / insecure / busy / unknown */
  code: 'denied' | 'notfound' | 'insecure' | 'busy' | 'unknown';
  /** 面向用户的错误提示 */
  message: string;
}

export interface UseCameraResult {
  /** 绑定到 <video> 的 ref */
  videoRef: React.RefObject<HTMLVideoElement>;
  /** 视频流是否已就绪（元数据加载完成） */
  ready: boolean;
  /** 是否正在请求 */
  loading: boolean;
  /** 错误态 */
  error: CameraError | null;
  /** 设备列表（已授权后可见 label） */
  devices: MediaDeviceInfo[];
  /** 当前使用的设备 id */
  deviceId: string | null;
  /** 当前摄像头朝向 */
  facing: CameraFacing;
  /** 画面是否需要水平镜像（后置摄像头为 false） */
  mirrored: boolean;
  /** 主动开启摄像头 */
  start: () => Promise<void>;
  /** 切换到指定设备并重启 */
  selectDevice: (deviceId: string) => Promise<void>;
  /** 关闭摄像头并释放流 */
  stop: () => void;
}

/** 将原生错误映射为友好提示 */
function mapError(error: unknown): CameraError {
  const err = error as { name?: string; message?: string };
  if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') {
    return { code: 'denied', message: '摄像头权限被拒绝，请在浏览器设置中允许访问' };
  }
  if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
    return { code: 'notfound', message: '未检测到可用摄像头，请检查设备连接' };
  }
  if (err?.name === 'NotReadableError' || err?.name === 'TrackStartError') {
    return {
      code: 'busy',
      message: '摄像头被其他程序占用或抓取了无效设备，请关闭占用程序（QQ/微信/相机等）后重试，或切换到其他摄像头',
    };
  }
  if (err?.name === 'OverconstrainedError') {
    return { code: 'unknown', message: '指定的摄像头不可用，请切换到其他摄像头重试' };
  }
  return { code: 'unknown', message: '摄像头启动失败，请刷新页面重试' };
}

/**
 * 启动策略：逐个设备尝试。
 *
 * 本机可能存在「已拔出但残留在系统中的幽灵设备」（PnP 状态 IsPresent=false），
 * 浏览器会在枚举列表里列出它，但打开时会抛 NotReadableError。
 * 因此这里做两件事：
 *   1. 优先用调用方指定的 deviceId；
 *   2. 失败后按枚举顺序逐个 deviceId 重试，跳过打不开的设备。
 */
function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || window.innerWidth < 768;
}

async function acquireStream(targetDeviceId?: string): Promise<MediaStream> {
  // MediaPipe 内部推理分辨率为 256×256；手机端请求 640×480@30fps 可把每帧纹理上传与推理延迟压降 2-3 倍，
  // 彻底消除 APK 骨架连线跟不上人体运动速度的迟钝感；桌面端保留 1280×720。
  const mobile = isMobileViewport();
  const idealWidth = mobile ? 640 : 1280;
  const idealHeight = mobile ? 480 : 720;
  const frameRate = { ideal: 30, max: 30 };

  const baseConstraints: MediaStreamConstraints = {
    video: { width: { ideal: idealWidth }, height: { ideal: idealHeight }, frameRate, facingMode: 'user' },
    audio: false,
  };

  // 已指定具体设备：直接尝试；失败则回退到逐个尝试
  if (targetDeviceId) {
    return navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: targetDeviceId }, width: { ideal: idealWidth }, height: { ideal: idealHeight }, frameRate },
      audio: false,
    });
  }

  // 先尝试默认（facingMode: user），这是大多数情况的最优解
  try {
    return await navigator.mediaDevices.getUserMedia(baseConstraints);
  } catch (firstErr) {
    const e = firstErr as { name?: string };
    // 只有「设备打不开」类错误才继续逐个试；权限被拒就直接抛
    if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') {
      throw firstErr;
    }

    // 枚举设备，逐个用 exact deviceId 试
    let devices = await navigator.mediaDevices.enumerateDevices();
    devices = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);

    // 优先非 facingMode 约束逐试（部分幽灵设备用 exact 能跳过）
    for (const d of devices) {
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: d.deviceId }, width: { ideal: idealWidth }, height: { ideal: idealHeight }, frameRate },
          audio: false,
        });
      } catch {
        // 这个设备不可用，继续下一个
      }
    }

    // 全部失败：抛出原始错误
    throw firstErr;
  }
}

export function useCamera(): UseCameraResult {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef<boolean>(true);
  const startSeqRef = useRef<number>(0);
  const [ready, setReady] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<CameraError | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [facing, setFacing] = useState<CameraFacing>('unknown');

  /** 刷新设备列表（需已有权限才能拿到 label） */
  const refreshDevices = useCallback(async (): Promise<MediaDeviceInfo[]> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    const cams = all.filter((d) => d.kind === 'videoinput');
    setDevices(cams);
    return cams;
  }, []);

  const releaseStream = useCallback((target?: MediaStream | null): void => {
    const stream = target ?? streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
    }
    if (!target || streamRef.current === target) {
      streamRef.current = null;
      const video = videoRef.current;
      if (video) {
        video.srcObject = null;
      }
      setReady(false);
    }
  }, []);

  const stop = useCallback((): void => {
    startSeqRef.current += 1;
    releaseStream();
    setLoading(false);
  }, [releaseStream]);

  const start = useCallback(
    async (targetId?: string): Promise<void> => {
      // 环境检查：需要 https 或 localhost
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError({ code: 'insecure', message: '当前环境不支持摄像头，请使用 https 或 localhost 访问' });
        return;
      }

      const reqSeq = ++startSeqRef.current;
      setLoading(true);
      setError(null);
      let ownedStream: MediaStream | null = null;
      try {
        // 先释放旧流，避免「自己占用自己」
        releaseStream();

        const stream = await acquireStream(targetId);
        ownedStream = stream;

        // 防止组件卸载或被更新的请求覆盖后残留摄像头轨道（Android WebView 会持续占锁）
        if (!mountedRef.current || reqSeq !== startSeqRef.current) {
          releaseStream(stream);
          return;
        }
        streamRef.current = stream;

        // 记录实际生效的设备与朝向；系统回收轨道时同步下线状态
        const track = stream.getVideoTracks()[0];
        if (track) {
          track.addEventListener(
            'ended',
            () => {
              if (streamRef.current === stream && mountedRef.current) {
                releaseStream(stream);
                setError({ code: 'unknown', message: '摄像头已中断，请点击重试恢复画面' });
              }
            },
            { once: true },
          );
        }
        const settings = track?.getSettings?.();
        if (settings?.deviceId) {
          setDeviceId(settings.deviceId);
        }
        setFacing(resolveFacing(settings?.facingMode, track?.label));

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.muted = true;
          video.playsInline = true;
          await video.play();
          if (!mountedRef.current || reqSeq !== startSeqRef.current) {
            releaseStream(stream);
            return;
          }
          setReady(true);
        } else {
          releaseStream(stream);
          return;
        }

        // 拿到权限后刷新设备列表（此时 label 才可读）
        await refreshDevices();
      } catch (err) {
        if (ownedStream) {
          releaseStream(ownedStream);
        }
        if (!mountedRef.current || reqSeq !== startSeqRef.current) {
          return;
        }
        console.warn('[useCamera] 启动失败', err);
        setError(mapError(err));
        setReady(false);
      } finally {
        if (mountedRef.current && reqSeq === startSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [releaseStream, refreshDevices],
  );

  /** 切换到指定摄像头并重启 */
  const selectDevice = useCallback(
    async (id: string): Promise<void> => {
      await start(id);
    },
    [start],
  );

  // 监听设备插拔，自动刷新列表
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) {
      return;
    }
    const onChange = (): void => {
      void refreshDevices();
    };
    navigator.mediaDevices.addEventListener('devicechange', onChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', onChange);
    };
  }, [refreshDevices]);

  // 卸载时标记失效并释放摄像头流
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startSeqRef.current += 1;
      stop();
    };
  }, [stop]);

  return {
    videoRef,
    ready,
    loading,
    error,
    devices,
    deviceId,
    facing,
    mirrored: isMirroredFacing(facing),
    start: () => start(),
    selectDevice,
    stop,
  };
}
