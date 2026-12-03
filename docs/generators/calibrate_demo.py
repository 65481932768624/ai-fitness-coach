# -*- coding: utf-8 -*-
"""calibrate_demo.py —— 用 App 录屏里的演示窗口标定动作角度区间。

思路：
  录屏里同时有 3D 演示和真人演示，窗口位置固定。取该区域跑 MediaPipe，
  得到演示模型的关节角时序，统计分位数，与配置里的 targetRange 对比：
    - 配置的「底端」区间应能覆盖实测最小值（动作确实做到了这个幅度）
    - 配置的「顶端」区间应能覆盖实测最大值（没有锁死或幅度不足）

输出：
  reports/calibration/demo-calibration.json   逐动作实测分布与判定
  reports/calibration/demo-calibration.md     可读报告

用法：
  python tools/calibrate_demo.py --config docs/data/actions-config.json \
      --videos D:/document --out reports/calibration
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import sys
from pathlib import Path

import cv2
import numpy as np
import mediapipe as mp
from mediapipe.tasks import python as mp_py
from mediapipe.tasks.python import vision


def angle_deg(a, b, c, aspect: float) -> float:
    ax, ay = a[0] * aspect, a[1]
    bx, by = b[0] * aspect, b[1]
    cx, cy = c[0] * aspect, c[1]
    v1x, v1y = ax - bx, ay - by
    v2x, v2y = cx - bx, cy - by
    n1, n2 = math.hypot(v1x, v1y), math.hypot(v2x, v2y)
    if n1 < 1e-6 or n2 < 1e-6:
        return float("nan")
    cos = max(-1.0, min(1.0, (v1x * v2x + v1y * v2y) / (n1 * n2)))
    return math.degrees(math.acos(cos))


def vertical_deg(a, b, aspect: float) -> float:
    ax, ay = a[0] * aspect, a[1]
    bx, by = b[0] * aspect, b[1]
    dx, dy = bx - ax, by - ay
    if math.hypot(dx, dy) < 1e-6:
        return float("nan")
    return abs(math.degrees(math.atan2(dx, dy)))


def hdist(a, b) -> float:
    return abs(a[0] - b[0]) * 100.0


def mirror_index(i: int) -> int:
    if 11 <= i <= 32:
        return i + 1 if i % 2 == 1 else i - 1
    return i


def pick_side(lm) -> str:
    """与网页端一致的选边：比较两侧成对关键点平均可见度。"""
    pairs = [11, 13, 15, 23, 25, 27]
    left = sum(lm[i][2] for i in pairs) / len(pairs)
    right = sum(lm[mirror_index(i)][2] for i in pairs) / len(pairs)
    return 'left' if left >= right else 'right'


def side_triple(triple, side: str):
    pts = [i for i in triple if isinstance(i, int)]
    return pts if side == 'left' else [mirror_index(i) for i in pts]


def phase_of(lm, rep: dict, side: str, aspect: float):
    """按计数状态机判定当前阶段（与网页端同口径）。"""
    if not rep:
        return None
    pts = [(p[0], p[1]) for p in lm]
    for ph in rep['phases']:
        t = side_triple(ph['triple'], side)
        v = measure(pts, t, 'angle', aspect)
        lo, hi = ph['range']
        if v == v and lo <= v <= hi:
            return ph['phase']
    return None


def measure(lm, triple, metric: str, aspect: float) -> float:
    a, b = lm[triple[0]], lm[triple[1]]
    if metric == "vAngle":
        return vertical_deg(a, b, aspect)
    if metric == "hDist":
        return hdist(a, b)
    if len(triple) < 3:
        return float("nan")
    return angle_deg(a, b, lm[triple[2]], aspect)


def quantiles(values):
    xs = sorted(v for v in values if v == v)
    if not xs:
        return None

    def q(p):
        k = (len(xs) - 1) * p
        lo, hi = math.floor(k), math.ceil(k)
        return round(xs[lo] if lo == hi else xs[lo] + (xs[hi] - xs[lo]) * (k - lo), 1)

    return {"min": round(xs[0], 1), "p10": q(0.10), "p50": q(0.50),
            "p90": q(0.90), "max": round(xs[-1], 1), "n": len(xs)}


# 候选裁剪区：不同动作详情页的演示窗口位置略有差异，
# 逐段用少量探测帧挑检测数最多的一个。
CROPS = [
    (0.30, 0.06, 0.98, 0.60),   # 右侧演示区（多数）
    (0.00, 0.06, 0.70, 0.62),   # 左侧演示区
    (0.10, 0.08, 0.92, 0.68),   # 宽幅
    (0.00, 0.00, 1.00, 1.00),   # 全画面兜底
]


def crop_at(frame, box):
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = box
    return frame[int(h * y1):int(h * y2), int(w * x1):int(w * x2)]


def pick_crop(path: Path, detector, probes: int = 5):
    """用少量探测帧挑检测成功率最高的裁剪区。"""
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        return CROPS[0]
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    idxs = [int(total * k / (probes + 1)) for k in range(1, probes + 1)]
    frames = []
    for i in idxs:
        cap.set(cv2.CAP_PROP_POS_FRAMES, i)
        good, f = cap.read()
        if good:
            frames.append(f)
    cap.release()
    best, best_hits = CROPS[0], -1
    for box in CROPS:
        hits = 0
        for f in frames:
            img = crop_at(f, box)
            if img.size == 0:
                continue
            rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
            mpi = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
            try:
                if detector.detect(mpi).pose_landmarks:
                    hits += 1
            except Exception:
                pass
        if hits > best_hits:
            best, best_hits = box, hits
    return best


def build_detector(model: str):
    base = mp_py.BaseOptions(model_asset_path=model)
    opts = vision.PoseLandmarkerOptions(
        base_options=base, running_mode=vision.RunningMode.IMAGE,
        num_poses=1, min_pose_detection_confidence=0.3,
    )
    return vision.PoseLandmarker.create_from_options(opts)


def analyze_video(path: Path, actions, detector, samples: int, min_detect: float, box):
    """返回 {action_id: {rule_id: [values]}} 与检测率。"""
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        return {}, 0.0, 0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    step = max(1, total // samples) if samples else 1

    series = {a["id"]: {r["id"]: [] for r in a["rules"]} for a in actions}
    trials = ok = 0

    for idx in range(0, max(1, total), step):
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        good, frame = cap.read()
        if not good:
            continue
        img = crop_at(frame, box)
        if img.size == 0:
            continue
        h, w = img.shape[:2]
        aspect = (w / h) if h else 1
        rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        mpi = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
        trials += 1
        try:
            res = detector.detect(mpi)
        except Exception:
            continue
        if not res.pose_landmarks:
            continue
        ok += 1
        lm = [(p.x, p.y, p.visibility) for p in res.pose_landmarks[0]]
        pts = [(p[0], p[1]) for p in lm]
        side = pick_side(lm)
        for a in actions:
            rep = a.get("repCounter")
            cur = phase_of(lm, rep, side, aspect)
            for r in a["rules"]:
                # 有 activePhases 的规则只统计目标阶段，避免把起始位算成底端
                phases = r.get("phases") or []
                if phases and cur not in phases:
                    continue
                t = side_triple(r["triple"], side)
                v = measure(pts, t, r.get("metric", "angle"), aspect)
                if v == v:
                    series[a["id"]][r["id"]].append(v)
    cap.release()
    rate = (ok / trials) if trials else 0.0
    return series, rate, ok


def judge(rule, stats):
    """按度量方式与区间位置判定，避免按规则名猜测。

    - hDist：约束是「别超出上限」，看实测 p90
    - vAngle：约束是「落在带宽内」，看实测中位
    - angle：区间偏高看最大值（能否伸到位），偏低看最小值（能否屈到位），
      中间区间看中位数
    """
    if not stats:
        return "no_data", "未取到有效姿态"
    lo, hi = rule["range"]
    metric = rule.get("metric", "angle")
    tol = 8.0

    if metric == "hDist":
        gap = stats["p90"] - hi
        if gap > 3:
            return "tighten", f"实测 p90 {stats['p90']} 超出上限 {hi}，阈值偏松"
        return "ok", f"实测 p90 {stats['p90']} 未超上限 {hi}"

    if metric == "vAngle":
        if lo <= stats["p50"] <= hi:
            return "ok", f"实测中位 {stats['p50']} 落在带宽 [{lo},{hi}] 内"
        return "shift", f"实测中位 {stats['p50']} 偏离带宽 [{lo},{hi}]"

    if lo >= 130:
        gap = stats["max"] - hi
        if gap > tol:
            return "widen_high", f"实测最高 {stats['max']} 超过上限 {hi}，演示幅度更大"
        if gap < -tol:
            return "narrow_high", f"实测最高 {stats['max']} 低于上限 {hi}，演示没到位"
        return "ok", f"实测最高 {stats['max']} 与上限 {hi} 相符"

    if hi <= 110:
        gap = stats["min"] - lo
        if gap < -tol:
            return "widen_low", f"实测最低 {stats['min']} 低于下限 {lo}，演示幅度更大"
        if gap > tol:
            return "narrow_low", f"实测最低 {stats['min']} 高于下限 {lo}，演示没做到位"
        return "ok", f"实测最低 {stats['min']} 与下限 {lo} 相符"

    if lo <= stats["p50"] <= hi:
        return "ok", f"实测中位 {stats['p50']} 落在区间内"
    return "shift", f"实测中位 {stats['p50']} 偏离区间 [{lo},{hi}]"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--videos", required=True, help="录屏所在目录")
    ap.add_argument("--model", default=r"E:/dev-tools/fitness-coach/source-code/public/models/pose_landmarker_lite.task")
    ap.add_argument("--out", default=r"E:/dev-tools/fitness-coach/reports/calibration")
    ap.add_argument("--samples", type=int, default=28)
    ap.add_argument("--min-detect", type=float, default=0.25)
    ap.add_argument("--only", default="", help="只跑逗号分隔的动作 id")
    args = ap.parse_args()

    config = json.loads(Path(args.config).read_text(encoding="utf-8"))
    vdir = Path(args.videos)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    # 按录屏文件名分组：同一个视频里通常只有一个动作
    by_video: dict[str, list] = {}
    only = {x for x in args.only.split(",") if x}
    for a in config:
        vid = a.get("sourceVideo") or ""
        name = vid.split("（")[0].strip()
        if not name or not a["rules"]:
            continue
        if only and a["id"] not in only:
            continue
        by_video.setdefault(name, []).append(a)

    detector = build_detector(args.model)
    results = []
    for name, actions in sorted(by_video.items()):
        path = vdir / name
        if not path.exists():
            results.append({"video": name, "actions": [a["id"] for a in actions],
                            "status": "video_missing"})
            print(f"[skip] 缺视频 {name}", flush=True)
            continue
        box = pick_crop(path, detector)
        series, rate, ok = analyze_video(path, actions, detector, args.samples, args.min_detect, box)
        if rate < args.min_detect:
            results.append({"video": name, "actions": [a["id"] for a in actions],
                            "status": "low_detection", "detectRate": round(rate, 2)})
            print(f"[low ] {name} 检测率 {rate:.2f}", flush=True)
            continue
        for a in actions:
            rule_rows = []
            for r in a["rules"]:
                st = quantiles(series[a["id"]][r["id"]])
                verdict, note = judge(r, st)
                rule_rows.append({"ruleId": r["id"], "label": r["label"],
                                  "configured": r["range"], "stats": st,
                                  "verdict": verdict, "note": note})
            results.append({"video": name, "actionId": a["id"], "actionName": a["name"],
                            "family": a.get("family"), "detectRate": round(rate, 2),
                            "crop": [round(v, 2) for v in box],
                            "rules": rule_rows})
            print(f"[ok  ] {a['name']} 检测率 {rate:.2f}", flush=True)

    (out / "demo-calibration.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")

    # 报告
    okv = [r for r in results if r.get("actionId")]
    lines = ["# 演示窗口标定报告", "",
             f"- 参与动作：{len(okv)}",
             f"- 有效判定规则：{sum(len(r['rules']) for r in okv)}",
             f"- 采样：每段 {args.samples} 帧，检测率阈值 {args.min_detect}", "",
             "> 数据来源是 App 内演示窗口（3D/真人示范），不是真人用户样本。",
             "> 它能验证「演示动作的幅度是否与配置区间自洽」，但不能替代真实用户的机位标定。", "",
             "## 逐动作结果", "",
             "| 动作 | 规则 | 配置区间 | 实测 min/p50/max | 判定 | 说明 |",
             "|---|---|---|---|---|---|"]
    for r in okv:
        for rr in r["rules"]:
            st = rr["stats"] or {}
            span = f"{st.get('min','-')} / {st.get('p50','-')} / {st.get('max','-')}"
            lines.append(f"| {r['actionName']} | {rr['label']} | {rr['configured']} | {span} | {rr['verdict']} | {rr['note']} |")

    skipped = [r for r in results if r.get("status")]
    if skipped:
        lines += ["", "## 未能标定", "", "| 视频 | 动作 | 原因 |", "|---|---|---|"]
        for s in skipped:
            lines.append(f"| {s['video']} | {', '.join(s['actions'])} | {s['status']} {s.get('detectRate','')} |")

    (out / "demo-calibration.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\n完成：{len(okv)} 个动作 -> {out}", flush=True)


if __name__ == "__main__":
    main()
