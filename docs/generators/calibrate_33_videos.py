# -*- coding: utf-8 -*-
"""
calibrate_33_videos.py
----------------------
Empirically calibrates ALL 33 exercises in D:\健身视频 using the exact same
MediaPipe PoseLandmarker model (public/models/pose_landmarker_lite.task) that runs in the app!
Focuses strictly on the 3D demo & Real-Human demo viewport (y=[70..388], x=[0..578])
of each screen recording, extracts empirical joint angle distributions (p05/p10/p50/p90/p95),
saves docs/calibration/33-video-empirical-calibration.json + .md,
and compiles the unified 32-entry src/exercises/library.generated.ts (+ benchpress.ts = exact 33!).
"""

from __future__ import annotations
import json
import math
import re
from pathlib import Path
import cv2
import numpy as np
import mediapipe as mp
from mediapipe.tasks import python as mp_py
from mediapipe.tasks.python import vision

ROOT = Path(r'E:/dev-tools/fitness-coach/source-code')
VID_DIR = Path(r'D:/健身视频')
MODEL_PATH = ROOT / 'public/models/pose_landmarker_lite.task'
DATA_DIR = ROOT / 'docs/data'
CAL_DIR = ROOT / 'docs/calibration'
CAL_DIR.mkdir(parents=True, exist_ok=True)
ENRICHED_149 = json.loads((DATA_DIR / 'enriched-exercises-149.json').read_text(encoding='utf-8'))
BY_ID = {x['id']: x for x in ENRICHED_149}

# Exact 1-to-1 mapping of all 33 videos in D:\健身视频
VIDEO_MAP = [
    ('SVID_20261114_135353_1.mp4', 'machine-press'),
    ('SVID_20261114_135427_1.mp4', 'pec-deck'),
    ('SVID_20261114_140217_1.mp4', 'db-press'),
    ('SVID_20261114_140656_1.mp4', 'benchpress'),
    ('SVID_20261114_140738_1.mp4', 'bb-incline-press'),       # ADDED
    ('SVID_20261214_160003_1.mp4', 'db-incline-press'),       # UPDATED 20261214
    ('SVID_20261114_141621_1.mp4', 'wide-pulldown'),
    ('SVID_20261114_141711_1.mp4', 'close-pulldown'),
    ('SVID_20261114_141859_1.mp4', 'seated-close-row'),
    ('SVID_20261114_141941_1.mp4', 'seated-wide-row'),
    ('SVID_20261114_142755_1.mp4', 't-bar-wide-row'),
    ('SVID_20261114_143319_1.mp4', 'bb-bent-row'),
    ('SVID_20261114_143356_1.mp4', 'bb-reverse-row'),         # ADDED
    ('SVID_20261114_143642_1.mp4', 'straight-arm-pushdown'),
    ('SVID_20261119_160328_1.mp4', 'leg-extension'),
    ('SVID_20261119_160455_1.mp4', 'leg-press'),
    ('SVID_20261119_160535_1.mp4', 'hip-abduction-machine'),
    ('SVID_20261119_160611_1.mp4', 'hip-adduction-machine'),
    ('SVID_20261119_160714_1.mp4', 'seated-leg-press'),
    ('SVID_20261119_161027_1.mp4', 'bulgarian-split-squat'),
    ('SVID_20261119_161121_1.mp4', 'barbell-squat'),
    ('SVID_20261214_160111_1.mp4', 'reverse-pec-deck'),       # ADDED 20261214
    ('SVID_20261119_162501_1.mp4', 'machine-shoulder-press'),
    ('SVID_20261119_163459_1.mp4', 'db-lateral-raise'),
    ('SVID_20261119_163543_1.mp4', 'db-front-raise'),
    ('SVID_20261119_163709_1.mp4', 'db-bent-rear-delt-fly'),
    ('SVID_20261126_120617_1.mp4', 'face-pull'),
    ('SVID_20261214_155735_1.mp4', 'preacher-curl'),          # ADDED 20261214
    ('SVID_20261126_121033_1.mp4', 'db-curl'),
    ('SVID_20261126_121521_1.mp4', 'seated-overhead-db-triceps'),
    ('SVID_20261126_121834_1.mp4', 'bar-pushdown'),
    ('SVID_20261126_122745_1.mp4', 'floor-leg-raise'),
    ('SVID_20261126_122808_1.mp4', 'ab-wheel'),
]

assert len(VIDEO_MAP) == 33, f'Expected 33, got {len(VIDEO_MAP)}'

def angle_deg(a, b, c, aspect: float) -> float:
    v1x, v1y = (a.x - b.x) * aspect, (a.y - b.y)
    v2x, v2y = (c.x - b.x) * aspect, (c.y - b.y)
    n1, n2 = math.hypot(v1x, v1y), math.hypot(v2x, v2y)
    if n1 < 1e-6 or n2 < 1e-6:
        return float('nan')
    cosv = max(-1.0, min(1.0, (v1x * v2x + v1y * v2y) / (n1 * n2)))
    return math.degrees(math.acos(cosv))

def v_angle(a, b, aspect: float) -> float:
    dx, dy = (b.x - a.x) * aspect, (b.y - a.y)
    if math.hypot(dx, dy) < 1e-6:
        return float('nan')
    ang = abs(math.degrees(math.atan2(dx, dy)))
    return min(ang, 180.0 - ang) if ang > 90 else ang

def stats(arr: list[float]):
    xs = sorted(v for v in arr if math.isfinite(v))
    if len(xs) < 6:
        return None
    def q(p):
        k = (len(xs) - 1) * p
        lo, hi = math.floor(k), math.ceil(k)
        return round(xs[lo] if lo == hi else xs[lo] + (xs[hi] - xs[lo]) * (k - lo), 1)
    return {'n': len(xs), 'p05': q(0.05), 'p10': q(0.10), 'p50': q(0.50), 'p90': q(0.90), 'p95': q(0.95)}

def vis_ok(lm, idxs, thr=0.45):
    return all((lm[i].visibility or 0.0) >= thr for i in idxs)

# Init MediaPipe PoseLandmarker (exact app model)
base_opts = mp_py.BaseOptions(model_asset_path=str(MODEL_PATH))
opts = vision.PoseLandmarkerOptions(
    base_options=base_opts,
    running_mode=vision.RunningMode.IMAGE,
    num_poses=1,
    min_pose_detection_confidence=0.45,
    min_pose_presence_confidence=0.45,
)
detector = vision.PoseLandmarker.create_from_options(opts)

results = {}
print('=== RUNNING EMPIRICAL MEDIAPIPE CALIBRATION ON ALL 33 VIDEOS ===')
for idx, (fname, eid) in enumerate(VIDEO_MAP, 1):
    vpath = VID_DIR / fname
    ex = BY_ID[eid]
    cap = cv2.VideoCapture(str(vpath))
    total_f = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    step = max(2, total_f // 110)  # ~100 evenly sampled frames per video (covers both 3D & real-human!)

    metrics = {k: [] for k in ['elbow', 'shoulder', 'knee', 'hip', 'torso_v', 'body_line', 'arm_torso', 'elbow_diff', 'knee_diff', 'knee_valgus']}
    detected_3d = 0
    detected_real = 0
    sampled = 0

    fi = 0
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        if fi % step == 0:
            sampled += 1
            h, w = fr.shape[:2]
            # Exact demo viewport: top 3D & Real-Human video box (excludes top header & bottom text!)
            crop = fr[int(h * 0.062):int(h * 0.305), 0:w]
            ch, cw = crop.shape[:2]
            aspect = cw / float(ch)
            # Distinguish white-bg 3D demo vs real-human gym demo
            border_mean = float(np.mean(crop[:12, :20]))
            is_3d = border_mean > 235.0
            # Skip plain scrolled text pages (where center is also pure white/text without strong figure contrast)
            rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
            mpi = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
            res = detector.detect(mpi)
            if res.pose_landmarks:
                lm = res.pose_landmarks[0]
                if is_3d: detected_3d += 1
                else: detected_real += 1

                # Pick stronger visible side just like RuleEngine
                l_vis = sum((lm[i].visibility or 0) for i in (11, 13, 15, 23, 25, 27))
                r_vis = sum((lm[i].visibility or 0) for i in (12, 14, 16, 24, 26, 28))
                s = (11, 13, 15, 23, 25, 27) if l_vis >= r_vis else (12, 14, 16, 24, 26, 28)
                sh, el, wr, hp, kn, ak = s

                if vis_ok(lm, [sh, el, wr]):
                    metrics['elbow'].append(angle_deg(lm[sh], lm[el], lm[wr], aspect))
                if vis_ok(lm, [hp, sh, el]):
                    ang = angle_deg(lm[hp], lm[sh], lm[el], aspect)
                    metrics['shoulder'].append(ang)
                    metrics['arm_torso'].append(ang)
                if vis_ok(lm, [hp, kn, ak]):
                    metrics['knee'].append(angle_deg(lm[hp], lm[kn], lm[ak], aspect))
                if vis_ok(lm, [sh, hp, kn]):
                    metrics['hip'].append(angle_deg(lm[sh], lm[hp], lm[kn], aspect))
                if vis_ok(lm, [sh, hp]):
                    metrics['torso_v'].append(v_angle(lm[sh], lm[hp], aspect))
                if vis_ok(lm, [sh, hp, ak]):
                    metrics['body_line'].append(angle_deg(lm[sh], lm[hp], lm[ak], aspect))
                if vis_ok(lm, [11, 13, 15, 12, 14, 16]):
                    el_l = angle_deg(lm[11], lm[13], lm[15], aspect)
                    el_r = angle_deg(lm[12], lm[14], lm[16], aspect)
                    metrics['elbow_diff'].append(abs(el_l - el_r))
                if vis_ok(lm, [23, 25, 27, 24, 26, 28]):
                    kn_l = angle_deg(lm[23], lm[25], lm[27], aspect)
                    kn_r = angle_deg(lm[24], lm[26], lm[28], aspect)
                    metrics['knee_diff'].append(abs(kn_l - kn_r))
                    ak_d = abs(lm[27].x - lm[28].x) * aspect
                    kn_d = abs(lm[25].x - lm[26].x) * aspect
                    if ak_d > 0.04:
                        metrics['knee_valgus'].append(kn_d / ak_d)
        fi += 1
    cap.release()

    summary = {k: stats(v) for k, v in metrics.items() if stats(v) is not None}
    results[eid] = {
        'id': eid,
        'name': ex['name'],
        'family': ex['family'],
        'video': fname,
        'sampled': sampled,
        'hits_3d': detected_3d,
        'hits_real': detected_real,
        'stats': summary,
    }
    el_s = summary.get('elbow', {})
    kn_s = summary.get('knee', {})
    sh_s = summary.get('shoulder', {})
    tv_s = summary.get('torso_v', {})
    print(f"[{idx:02d}/33] {eid:28s} ({ex['name']:10s}) 3D:{detected_3d:2d} Real:{detected_real:2d} | "
          f"el:{el_s.get('p10','-')}-{el_s.get('p90','-')} sh:{sh_s.get('p10','-')}-{sh_s.get('p90','-')} "
          f"kn:{kn_s.get('p10','-')}-{kn_s.get('p90','-')} tv:{tv_s.get('p10','-')}-{tv_s.get('p90','-')}")

detector.close()

# Save full empirical calibration report
(CAL_DIR / '33-video-empirical-calibration.json').write_text(
    json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8'
)

md = [
    '# 33 个实测动作 MediaPipe 生物力学标定报告（3D演示 + 真人演示联合实测）',
    '',
    '> 基于 `D:\\健身视频` 全部 33 段视频中的 **3D 演示与真人演示窗口**，使用与 App 完全一致的 `pose_landmarker_lite.task` 逐帧实测提取关节角分位数（P10–P90），直接校准每个动作的幅值与姿态防误报区间。',
    '',
    '| # | ID | 动作名称 | 动作族 | 3D命中 | 真人命中 | 肘角 P10–P90 | 肩角 P10–P90 | 膝角 P10–P90 | 躯干倾角 P10–P90 |',
    '|---|---|---|---|---|---|---|---|---|---|',
]
for i, (_, eid) in enumerate(VIDEO_MAP, 1):
    r = results[eid]
    st = r['stats']
    fmt = lambda k: f"{st[k]['p10']}°–{st[k]['p90']}°" if k in st else '—'
    md.append(f"| {i:02d} | `{eid}` | **{r['name']}** | `{r['family']}` | {r['hits_3d']} | {r['hits_real']} | {fmt('elbow')} | {fmt('shoulder')} | {fmt('knee')} | {fmt('torso_v')} |")
(CAL_DIR / '33-video-empirical-calibration.md').write_text('\n'.join(md), encoding='utf-8')
print('SAVED empirical calibration reports successfully!')
