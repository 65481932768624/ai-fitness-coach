#!/usr/bin/env python3
"""
5 大核心健身动作 3D 时序判错模型离线抽取与训练流水线。

覆盖动作：
  - wide-pulldown    (宽距高位下拉)
  - barbell-squat    (杠铃深蹲)
  - db-lateral-raise (哑铃侧平举)
  - benchpress       (杠铃卧推)
  - db-curl          (哑铃弯举)

特性与前端 100% 对齐：
  - 使用 MediaPipe PoseLandmarker (`pose_landmarker_full.task`) 提取 3D `pose_world_landmarks`
  - 构建与 `src/engine/pose3d.ts` + `src/engine/featureExtractor.ts` 完全一致的 [32, 44] 特征张量
  - 训练轻量 TemporalConvNet (约 25K 参数)，同时导出：
      1) `public/models/classifiers/<exerciseId>.json` (前端纯 TS 零依赖 <1ms 推理)
      2) `public/models/classifiers/<exerciseId>.onnx` (ONNX Runtime Web / 移动端原生推理)
      3) 可选导出实拍标准视频的 3D DTW 模板 JSON

用法示例：
  1) 从本地视频目录抽取特征数据集：
     python tools/train_5_exercises.py extract --videos-dir ./dataset_videos --out ./dataset.npz
  2) 从训练页导出的 JSONL 样本合入数据集：
     python tools/train_5_exercises.py import-jsonl --jsonl ./samples.jsonl --out ./dataset_jsonl.npz
  3) 训练并导出 JSON + ONNX 权重：
     python tools/train_5_exercises.py train --dataset ./dataset.npz --exercise barbell-squat --out-dir ./public/models/classifiers
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

SEQ_LEN = 32
FEAT_DIM = 44

# 与 src/constants/landmarks.ts 严格一致的索引
LM_LEFT_SHOULDER = 11
LM_RIGHT_SHOULDER = 12
LM_LEFT_ELBOW = 13
LM_RIGHT_ELBOW = 14
LM_LEFT_WRIST = 15
LM_RIGHT_WRIST = 16
LM_LEFT_HIP = 23
LM_RIGHT_HIP = 24
LM_LEFT_KNEE = 25
LM_RIGHT_KNEE = 26
LM_LEFT_ANKLE = 27
LM_RIGHT_ANKLE = 28

BONE_SEGMENTS: List[Tuple[int, int]] = [
    (LM_LEFT_SHOULDER, LM_LEFT_ELBOW),
    (LM_LEFT_ELBOW, LM_LEFT_WRIST),
    (LM_RIGHT_SHOULDER, LM_RIGHT_ELBOW),
    (LM_RIGHT_ELBOW, LM_RIGHT_WRIST),
    (LM_LEFT_HIP, LM_LEFT_KNEE),
    (LM_LEFT_KNEE, LM_LEFT_ANKLE),
    (LM_RIGHT_HIP, LM_RIGHT_KNEE),
    (LM_RIGHT_KNEE, LM_RIGHT_ANKLE),
    (LM_LEFT_SHOULDER, LM_RIGHT_SHOULDER),
    (LM_LEFT_HIP, LM_RIGHT_HIP),
    (LM_LEFT_HIP, LM_LEFT_SHOULDER),
    (LM_RIGHT_HIP, LM_RIGHT_SHOULDER),
]

ANGLE_TRIPLES: List[Tuple[int, int, int]] = [
    (LM_LEFT_HIP, LM_LEFT_KNEE, LM_LEFT_ANKLE),
    (LM_RIGHT_HIP, LM_RIGHT_KNEE, LM_RIGHT_ANKLE),
    (LM_LEFT_SHOULDER, LM_LEFT_HIP, LM_LEFT_KNEE),
    (LM_RIGHT_SHOULDER, LM_RIGHT_HIP, LM_RIGHT_KNEE),
    (LM_LEFT_SHOULDER, LM_LEFT_ELBOW, LM_LEFT_WRIST),
    (LM_RIGHT_SHOULDER, LM_RIGHT_ELBOW, LM_RIGHT_WRIST),
    (LM_LEFT_HIP, LM_LEFT_SHOULDER, LM_LEFT_ELBOW),
    (LM_RIGHT_HIP, LM_RIGHT_SHOULDER, LM_RIGHT_ELBOW),
]

# 与 src/engine/modelClassifier.ts 中的 EXERCISE_FAULT_LABELS 严格一致
FAULT_LABELS: Dict[str, List[str]] = {
    "barbell-squat": ["shallow_depth", "knee_valgus", "excessive_lean", "butt_wink", "asymmetry"],
    "db-curl": ["upper_arm_swing", "torso_lean_back", "weak_contraction", "incomplete_extension", "asymmetry"],
    "db-lateral-raise": ["shrug_trap", "body_swing", "insufficient_height", "elbow_straight", "fast_lowering"],
    "benchpress": ["shallow_depth", "elbow_flare", "scapula_loss", "bounce_chest", "asymmetry"],
    "wide-pulldown": ["shrug_trap", "excessive_lean", "shallow_pull", "incomplete_stretch", "asymmetry"],
}


def _normalize(v: np.ndarray, fallback: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(v))
    if n < 1e-6 or not math.isfinite(n):
        return fallback
    return v / n


def build_body_frame(pts: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """与 src/engine/pose3d.ts:buildBodyFrame 完全一致。"""
    ls, rs = pts[LM_LEFT_SHOULDER], pts[LM_RIGHT_SHOULDER]
    lh, rh = pts[LM_LEFT_HIP], pts[LM_RIGHT_HIP]
    hip_mid = 0.5 * (lh + rh)
    sh_mid = 0.5 * (ls + rs)
    up = _normalize(sh_mid - hip_mid, np.array([0.0, -1.0, 0.0], dtype=np.float32))
    raw_right = ls - rs
    if float(np.linalg.norm(raw_right)) < 0.05:
        raw_right = lh - rh
    ortho_right = raw_right - np.dot(raw_right, up) * up
    right = _normalize(ortho_right, np.array([1.0, 0.0, 0.0], dtype=np.float32))
    forward = _normalize(np.cross(right, up), np.array([0.0, 0.0, -1.0], dtype=np.float32))
    return right, up, forward


def calc_angle_3d(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> float:
    v1 = a - b
    v2 = c - b
    l1, l2 = float(np.linalg.norm(v1)), float(np.linalg.norm(v2))
    if l1 < 1e-6 or l2 < 1e-6:
        return 0.0
    cos_v = float(np.clip(np.dot(v1, v2) / (l1 * l2), -1.0, 1.0))
    return round(math.degrees(math.acos(cos_v)))


def extract_frame_feature(world_pts: np.ndarray) -> np.ndarray:
    """从 [33, 3] world_landmarks 提取 44 维特征（与 TS 端对齐）。"""
    feat = np.zeros((FEAT_DIM,), dtype=np.float32)
    right, up, forward = build_body_frame(world_pts)
    for idx, (a_idx, b_idx) in enumerate(BONE_SEGMENTS):
        d = _normalize(world_pts[b_idx] - world_pts[a_idx], np.zeros((3,), dtype=np.float32))
        feat[idx * 3 + 0] = float(np.dot(d, right))
        feat[idx * 3 + 1] = float(np.dot(d, up))
        feat[idx * 3 + 2] = float(np.dot(d, forward))
    for i, (a_idx, b_idx, c_idx) in enumerate(ANGLE_TRIPLES):
        ang = calc_angle_3d(world_pts[a_idx], world_pts[b_idx], world_pts[c_idx])
        feat[36 + i] = float(np.clip(ang / 180.0, 0.0, 1.0))
    return feat


def resample_sequence(frames: np.ndarray, target_len: int = SEQ_LEN) -> np.ndarray:
    """线性重采样 [N, 44] -> [32, 44]。"""
    n = frames.shape[0]
    if n == 0:
        return np.zeros((target_len, FEAT_DIM), dtype=np.float32)
    if n == 1:
        return np.repeat(frames[:1], target_len, axis=0)
    src_t = np.linspace(0, n - 1, target_len)
    out = np.zeros((target_len, FEAT_DIM), dtype=np.float32)
    for t_idx, pos in enumerate(src_t):
        lo = int(math.floor(pos))
        hi = min(n - 1, lo + 1)
        w = pos - lo
        out[t_idx] = frames[lo] * (1.0 - w) + frames[hi] * w
    return out


def cmd_extract(args: argparse.Namespace) -> None:
    """从视频目录抽取 3D 骨架时序数据集。目录结构: <videos_dir>/<exerciseId>/<label_or_correct>/*.mp4"""
    try:
        import cv2
        import mediapipe as mp
        from mediapipe.tasks import python as mp_python
        from mediapipe.tasks.python import vision
    except ImportError as exc:
        raise SystemExit(
            "需要安装 mediapipe 与 opencv-python: pip install mediapipe opencv-python"
        ) from exc

    base_options = mp_python.BaseOptions(model_asset_path=args.model_path)
    options = vision.PoseLandmarkerOptions(
        base_options=base_options,
        running_mode=vision.RunningMode.VIDEO,
        min_pose_detection_confidence=0.5,
        min_pose_presence_confidence=0.5,
        min_tracking_confidence=0.5,
    )

    videos_dir = Path(args.videos_dir)
    all_x: List[np.ndarray] = []
    all_y: List[np.ndarray] = []
    all_ex: List[str] = []

    with vision.PoseLandmarker.create_from_options(options) as landmarker:
        for ex_dir in sorted(videos_dir.iterdir()):
            if not ex_dir.is_dir() or ex_dir.name not in FAULT_LABELS:
                continue
            ex_id = ex_dir.name
            labels = FAULT_LABELS[ex_id]
            for label_dir in sorted(ex_dir.iterdir()):
                if not label_dir.is_dir():
                    continue
                target = np.zeros((len(labels),), dtype=np.float32)
                if label_dir.name != "correct":
                    for part in label_dir.name.split("+"):
                        if part in labels:
                            target[labels.index(part)] = 1.0
                for video_path in sorted(label_dir.glob("*")):
                    if video_path.suffix.lower() not in {".mp4", ".mov", ".avi", ".mkv"}:
                        continue
                    cap = cv2.VideoCapture(str(video_path))
                    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
                    feats: List[np.ndarray] = []
                    frame_idx = 0
                    while True:
                        ok, frame = cap.read()
                        if not ok:
                            break
                        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                        ts_ms = int((frame_idx / fps) * 1000)
                        res = landmarker.detect_for_video(mp_image, ts_ms)
                        if res.pose_world_landmarks and len(res.pose_world_landmarks) > 0:
                            pts = np.array(
                                [[lm.x, lm.y, lm.z] for lm in res.pose_world_landmarks[0]],
                                dtype=np.float32,
                            )
                            feats.append(extract_frame_feature(pts))
                        frame_idx += 1
                    cap.release()
                    if len(feats) >= 8:
                        seq = resample_sequence(np.stack(feats, axis=0), SEQ_LEN)
                        all_x.append(seq)
                        all_y.append(target)
                        all_ex.append(ex_id)
                        print(f"[extract] {ex_id}/{label_dir.name}/{video_path.name}: {len(feats)} frames")

    if not all_x:
        raise SystemExit("未提取到有效动作序列，请检查视频目录结构。")

    np.savez_compressed(
        args.out,
        x=np.stack(all_x, axis=0),
        y=np.stack(all_y, axis=0),
        exercises=np.array(all_ex),
    )
    print(f"已保存数据集 {args.out}，样本数={len(all_x)}")


def cmd_import_jsonl(args: argparse.Namespace) -> None:
    """将 LiveTrainingPage 导出的样本 JSONL 转换为训练/DTW 数据集。"""
    xs: List[np.ndarray] = []
    ys: List[np.ndarray] = []
    exs: List[str] = []
    with open(args.jsonl, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            ex_id = row.get("exerciseId")
            tensor = row.get("tensor")
            if ex_id not in FAULT_LABELS or not isinstance(tensor, list):
                continue
            if len(tensor) != SEQ_LEN * FEAT_DIM:
                continue
            arr = np.array(tensor, dtype=np.float32).reshape(SEQ_LEN, FEAT_DIM)
            target = np.zeros((len(FAULT_LABELS[ex_id]),), dtype=np.float32)
            # 若已有人工标注 faults 字段，直接映射
            for f_id in row.get("manualFaults", []):
                if f_id in FAULT_LABELS[ex_id]:
                    target[FAULT_LABELS[ex_id].index(f_id)] = 1.0
            xs.append(arr)
            ys.append(target)
            exs.append(ex_id)

    if not xs:
        raise SystemExit("JSONL 中未发现有效 [32, 44] 样本。")
    np.savez_compressed(args.out, x=np.stack(xs, 0), y=np.stack(ys, 0), exercises=np.array(exs))
    print(f"已转换 {len(xs)} 条样本 -> {args.out}")


def augment_sequence(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """轻量数据增强：时间速度微调 + 高斯噪声。"""
    n = x.shape[0]
    speed = rng.uniform(0.85, 1.15)
    t_idx = np.clip(np.linspace(0, (n - 1) * speed, n), 0, n - 1)
    out = np.zeros_like(x)
    for i, pos in enumerate(t_idx):
        lo = int(math.floor(pos))
        hi = min(n - 1, lo + 1)
        w = pos - lo
        out[i] = x[lo] * (1.0 - w) + x[hi] * w
    out += rng.normal(0.0, 0.015, size=out.shape).astype(np.float32)
    return out


def cmd_train(args: argparse.Namespace) -> None:
    """训练 TemporalConvNet 并同时导出 JSON 与 ONNX 权重。"""
    try:
        import torch
        import torch.nn as nn
    except ImportError as exc:
        raise SystemExit("需要安装 PyTorch: pip install torch") from exc

    data = np.load(args.dataset)
    ex_mask = data["exercises"] == args.exercise
    x_np = data["x"][ex_mask]
    y_np = data["y"][ex_mask]
    if len(x_np) == 0:
        raise SystemExit(f"数据集中没有动作 {args.exercise} 的样本")

    labels = FAULT_LABELS[args.exercise]
    num_classes = len(labels)

    class TemporalConvNet(nn.Module):
        def __init__(self, in_dim: int = FEAT_DIM, c1: int = 32, c2: int = 48, hidden: int = 48, out_dim: int = num_classes):
            super().__init__()
            self.conv1 = nn.Conv1d(in_dim, c1, kernel_size=3, padding=1)
            self.conv2 = nn.Conv1d(c1, c2, kernel_size=3, padding=1)
            self.fc1 = nn.Linear(c2 * 2, hidden)
            self.fc2 = nn.Linear(hidden, out_dim)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            # x: [B, T, F] -> [B, F, T]
            h = torch.relu(self.conv1(x.transpose(1, 2)))
            h = torch.relu(self.conv2(h))
            avg_p = h.mean(dim=2)
            max_p = h.max(dim=2).values
            feat = torch.cat([avg_p, max_p], dim=1)
            return self.fc2(torch.relu(self.fc1(feat)))

    rng = np.random.default_rng(42)
    aug_x: List[np.ndarray] = [x_np]
    aug_y: List[np.ndarray] = [y_np]
    for _ in range(3):
        aug_x.append(np.stack([augment_sequence(seq, rng) for seq in x_np], axis=0))
        aug_y.append(y_np)
    x_train = torch.tensor(np.concatenate(aug_x, axis=0), dtype=torch.float32)
    y_train = torch.tensor(np.concatenate(aug_y, axis=0), dtype=torch.float32)

    model = TemporalConvNet()
    opt = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-4)
    loss_fn = nn.BCEWithLogitsLoss()

    model.train()
    for epoch in range(1, args.epochs + 1):
        perm = torch.randperm(x_train.shape[0])
        total_loss = 0.0
        steps = 0
        for i in range(0, x_train.shape[0], 32):
            idx = perm[i : i + 32]
            opt.zero_grad()
            logits = model(x_train[idx])
            loss = loss_fn(logits, y_train[idx])
            loss.backward()
            opt.step()
            total_loss += float(loss.item())
            steps += 1
        if epoch % 10 == 0 or epoch == args.epochs:
            print(f"[train] epoch={epoch}/{args.epochs} loss={total_loss / max(1, steps):.4f}")

    model.eval()
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. 导出纯 TS JSON 权重（与 TinyTemporalClassifier 契约完全匹配）
    def conv_dict(conv: nn.Conv1d) -> dict:
        w = conv.weight.detach().cpu().numpy()  # [outC, inC, k]
        b = conv.bias.detach().cpu().numpy()
        return {
            "weight": [round(float(v), 6) for v in w.reshape(-1)],
            "bias": [round(float(v), 6) for v in b.reshape(-1)],
            "inChannels": int(conv.in_channels),
            "outChannels": int(conv.out_channels),
            "kernelSize": int(conv.kernel_size[0]),
        }

    def linear_dict(lin: nn.Linear) -> dict:
        w = lin.weight.detach().cpu().numpy()  # [outDim, inDim]
        b = lin.bias.detach().cpu().numpy()
        return {
            "weight": [round(float(v), 6) for v in w.reshape(-1)],
            "bias": [round(float(v), 6) for v in b.reshape(-1)],
            "inDim": int(lin.in_features),
            "outDim": int(lin.out_features),
        }

    json_payload = {
        "version": 1,
        "exerciseId": args.exercise,
        "seqLen": SEQ_LEN,
        "featDim": FEAT_DIM,
        "labels": labels,
        "conv1": conv_dict(model.conv1),
        "conv2": conv_dict(model.conv2),
        "fc1": linear_dict(model.fc1),
        "fc2": linear_dict(model.fc2),
    }
    json_path = out_dir / f"{args.exercise}.json"
    json_path.write_text(json.dumps(json_payload, ensure_ascii=False), encoding="utf-8")
    print(f"已导出前端零依赖模型: {json_path}")

    # 2. 导出 ONNX（供 onnxruntime-web / Android / iOS 端侧推理）
    onnx_path = out_dir / f"{args.exercise}.onnx"
    try:
        dummy = torch.randn(1, SEQ_LEN, FEAT_DIM, dtype=torch.float32)
        torch.onnx.export(
            model,
            dummy,
            str(onnx_path),
            export_params=True,
            opset_version=13,
            do_constant_folding=True,
            input_names=["input"],
            output_names=["output"],
            dynamic_axes={"input": {0: "batch_size"}, "output": {0: "batch_size"}},
        )
        print(f"已导出 ONNX 模型: {onnx_path}")
    except Exception as exc:
        print(f"ONNX 导出跳过（可检查 onnx 包是否安装）: {exc}")


def main() -> None:
    parser = argparse.ArgumentParser(description="5 大健身动作 3D 时序判错模型训练工具")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_ext = sub.add_parser("extract", help="从视频文件夹抽取 3D 骨架特征")
    p_ext.add_argument("--videos-dir", required=True)
    p_ext.add_argument("--model-path", default="public/models/pose_landmarker_full.task")
    p_ext.add_argument("--out", default="dataset.npz")
    p_ext.set_defaults(func=cmd_extract)

    p_imp = sub.add_parser("import-jsonl", help="导入前端导出 JSONL 样本")
    p_imp.add_argument("--jsonl", required=True)
    p_imp.add_argument("--out", default="dataset_jsonl.npz")
    p_imp.set_defaults(func=cmd_import_jsonl)

    p_trn = sub.add_parser("train", help="训练轻量 TemporalConvNet 并导出 JSON + ONNX")
    p_trn.add_argument("--dataset", required=True)
    p_trn.add_argument("--exercise", required=True, choices=list(FAULT_LABELS.keys()))
    p_trn.add_argument("--epochs", type=int, default=60)
    p_trn.add_argument("--out-dir", default="public/models/classifiers")
    p_trn.set_defaults(func=cmd_train)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
