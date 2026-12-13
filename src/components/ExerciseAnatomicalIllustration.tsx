/**
 * ExerciseAnatomicalIllustration —— 动作解剖肌群插图组件。
 *
 * 视觉风格统一对齐参考图（纯白底 + 灰阶雕塑人体轮廓 + 橙红 #F06535 目标发力肌群高亮）：
 * - 已配置高清 3D 解剖图的动作（哑铃侧平举、哑铃弯举等）直接渲染 WebP 成品图；
 * - 其余动作渲染轻量内联 SVG 灰阶解剖图（正/背面自动切换 + 对应部位橙红高亮），
 *   零额外网络请求、0ms 瞬开、手机端绝不卡顿。
 */

import type { ExerciseConfig } from '../types/exercise';
import {
  getExerciseMedia,
  resolveLibraryPart,
  type LibraryPartKey,
} from '../utils/exerciseMedia';

interface Props {
  exercise: ExerciseConfig;
  className?: string;
}

const MUSCLE_ORANGE = '#F06535';
const MUSCLE_ORANGE_SOFT = '#F68D67';

function isBackFacing(part: Exclude<LibraryPartKey, 'all'>): boolean {
  return part === 'back' || part === 'glutes' || part === 'triceps';
}

export function ExerciseAnatomicalIllustration({
  exercise,
  className = 'h-full w-full',
}: Props): JSX.Element {
  const media = getExerciseMedia(exercise.id);
  if (media?.cardImage) {
    return (
      <img
        src={media.cardImage}
        alt={exercise.name}
        loading="lazy"
        decoding="async"
        className={`${className} object-contain`}
      />
    );
  }

  const part = resolveLibraryPart(exercise);
  const backView = isBackFacing(part);

  return (
    <svg
      viewBox="0 0 180 210"
      className={`${className} select-none`}
      role="img"
      aria-label={`${exercise.name} 目标肌群示意图`}
    >
      <defs>
        <linearGradient id={`body-${exercise.id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ECEEF1" />
          <stop offset="55%" stopColor="#D5D9DF" />
          <stop offset="100%" stopColor="#B8BFC9" />
        </linearGradient>
        <linearGradient id={`muscle-${exercise.id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={MUSCLE_ORANGE} />
          <stop offset="100%" stopColor={MUSCLE_ORANGE_SOFT} />
        </linearGradient>
      </defs>

      {/* 头部与颈部 */}
      <ellipse cx="90" cy="24" rx="11.5" ry="13.5" fill={`url(#body-${exercise.id})`} stroke="#9AA3AE" strokeWidth="1" />
      <rect x="84.5" y="36" width="11" height="8" rx="3" fill="#CFD4DC" />

      {/* 躯干轮廓 */}
      <path
        d="M66 47 C74 42, 106 42, 114 47 L119 64 L111 102 L106 112 L74 112 L69 102 L61 64 Z"
        fill={`url(#body-${exercise.id})`}
        stroke="#9AA3AE"
        strokeWidth="1"
      />

      {/* 黑色压缩短裤 */}
      <path
        d="M73 108 L107 108 L112 135 L93 135 L90 124 L87 135 L68 135 Z"
        fill="#272B30"
      />

      {/* 双臂（大臂 + 前臂 + 手） */}
      <path
        d="M62 50 C55 54, 52 72, 50 86 L46 114 C45 118, 51 120, 53 115 L59 88 L64 66 Z"
        fill={`url(#body-${exercise.id})`}
        stroke="#9AA3AE"
        strokeWidth="0.9"
      />
      <path
        d="M118 50 C125 54, 128 72, 130 86 L134 114 C135 118, 129 120, 127 115 L121 88 L116 66 Z"
        fill={`url(#body-${exercise.id})`}
        stroke="#9AA3AE"
        strokeWidth="0.9"
      />

      {/* 双腿（大腿 + 小腿 + 足部） */}
      <path
        d="M70 135 L87 135 L85 168 L83 196 C83 199, 75 200, 74 196 L72 168 Z"
        fill={`url(#body-${exercise.id})`}
        stroke="#9AA3AE"
        strokeWidth="0.9"
      />
      <path
        d="M93 135 L110 135 L108 168 L106 196 C105 200, 97 199, 97 196 L95 168 Z"
        fill={`url(#body-${exercise.id})`}
        stroke="#9AA3AE"
        strokeWidth="0.9"
      />

      {/* 灰阶解剖线条细节 */}
      <g stroke="#AEB6C0" strokeWidth="0.8" fill="none" opacity="0.7">
        <line x1="90" y1="47" x2="90" y2="106" />
        {!backView ? (
          <>
            <path d="M72 64 Q81 69 89 65" />
            <path d="M108 64 Q99 69 91 65" />
            <path d="M81 78 L99 78 M82 88 L98 88 M83 98 L97 98" />
          </>
        ) : (
          <>
            <path d="M72 55 Q81 68 88 64" />
            <path d="M108 55 Q99 68 92 64" />
            <path d="M76 80 L90 92 L104 80" />
          </>
        )}
      </g>

      {/* ============ 橙红发力肌群高亮 ============ */}
      {part === 'chest' && (
        <g fill={`url(#muscle-${exercise.id})`} opacity="0.92">
          <path d="M68 52 C74 49, 86 50, 89 54 L89 67 C82 70, 72 68, 67 62 Z" />
          <path d="M112 52 C106 49, 94 50, 91 54 L91 67 C98 70, 108 68, 113 62 Z" />
        </g>
      )}

      {part === 'back' && (
        <g fill={`url(#muscle-${exercise.id})`} opacity="0.92">
          <path d="M66 52 L89 48 L89 88 L73 96 L65 72 Z" />
          <path d="M114 52 L91 48 L91 88 L107 96 L115 72 Z" />
        </g>
      )}

      {part === 'shoulders' && (
        <g fill={`url(#muscle-${exercise.id})`} opacity="0.94">
          <path d="M60 48 C65 44, 72 47, 72 56 C70 63, 62 65, 57 60 C55 56, 56 51, 60 48 Z" />
          <path d="M120 48 C115 44, 108 47, 108 56 C110 63, 118 65, 123 60 C125 56, 124 51, 120 48 Z" />
        </g>
      )}

      {part === 'biceps' && (
        <g fill={`url(#muscle-${exercise.id})`} opacity="0.94">
          <ellipse cx="57" cy="74" rx="5.5" ry="12" transform="rotate(8 57 74)" />
          <ellipse cx="123" cy="74" rx="5.5" ry="12" transform="rotate(-8 123 74)" />
        </g>
      )}

      {part === 'triceps' && (
        <g fill={`url(#muscle-${exercise.id})`} opacity="0.94">
          <path d="M55 60 C61 60, 63 74, 59 86 C54 85, 51 73, 55 60 Z" />
          <path d="M125 60 C119 60, 117 74, 121 86 C126 85, 129 73, 125 60 Z" />
        </g>
      )}

      {part === 'legs' && (
        <g fill={`url(#muscle-${exercise.id})`} opacity="0.9">
          <path d="M71 135 L86 135 L84 167 L73 167 Z" />
          <path d="M94 135 L109 135 L107 167 L96 167 Z" />
        </g>
      )}

      {part === 'glutes' && (
        <g fill={`url(#muscle-${exercise.id})`} opacity="0.92">
          <ellipse cx="81" cy="121" rx="9.5" ry="11" />
          <ellipse cx="99" cy="121" rx="9.5" ry="11" />
        </g>
      )}

      {part === 'core' && (
        <g fill={`url(#muscle-${exercise.id})`} opacity="0.92">
          <rect x="81" y="72" width="7.5" height="8" rx="2.5" />
          <rect x="91.5" y="72" width="7.5" height="8" rx="2.5" />
          <rect x="81" y="82.5" width="7.5" height="8" rx="2.5" />
          <rect x="91.5" y="82.5" width="7.5" height="8" rx="2.5" />
          <rect x="82" y="93" width="6.5" height="9" rx="2.5" />
          <rect x="91.5" y="93" width="6.5" height="9" rx="2.5" />
        </g>
      )}
    </svg>
  );
}

export default ExerciseAnatomicalIllustration;
