# 5 大核心动作端侧模型训练指南

本项目已打通 **「手机端采集样本 / 本地视频抽取 -> PyTorch 轻量 TemporalConvNet 训练 -> 零依赖 JSON / ONNX 端侧毫秒级推理」** 全链路，专门针对以下 5 个动作：

1. `wide-pulldown`（宽距高位下拉）
2. `barbell-squat`（杠铃深蹲）
3. `db-lateral-raise`（哑铃侧平举）
4. `benchpress`（杠铃卧推）
5. `db-curl`（哑铃弯举）

## 方式一：用你手头的真人视频（或录制的正误动作视频）训练

按如下目录整理视频：
```
videos/
  barbell-squat/
    correct/           # 标准深蹲视频
    shallow_depth/     # 下蹲不够深
    knee_valgus/       # 膝盖内扣
    excessive_lean/    # 过度前倾
  db-curl/
    correct/
    upper_arm_swing/   # 大臂摆动
    torso_lean_back/   # 后仰借力
```

执行抽取与训练：
```bash
pip install mediapipe opencv-python torch onnx
python tools/train_5_exercises.py extract --videos-dir ./videos --model-path public/models/pose_landmarker_lite.task --out dataset.npz
python tools/train_5_exercises.py train --dataset dataset.npz --exercise barbell-squat --out-dir public/models/classifiers
```

导出完成后，`public/models/classifiers/barbell-squat.json` 会自动被前端实时引擎加载并参与判错，无需任何代码改动或后端服务器。

## 方式二：从实时训练页导出样本反哺训练

在训练这 5 个动作时，侧边栏提供 **「导出 3D 样本（JSONL）」** 按钮，可将带有 32×44 局部坐标系 3D 张量与 VLM 判定结论的数据直接下载下来，再通过 `import-jsonl` 转成训练集：
```bash
python tools/train_5_exercises.py import-jsonl --jsonl samples.jsonl --out dataset_jsonl.npz
```
