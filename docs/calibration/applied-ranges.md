# 标定结果应用记录（V3）

- 生成时间：2026-12-03
- 数据来源：App 演示窗口标定（145 个动作 / 307 条规则）
- 应用方式：按动作族聚合后改族级模板，同族动作统一继承
- 应用范围：19 个动作族、20 条规则区间

## 为什么按族应用

同一族动作共用一套模板区间。逐动作改会让 155 个配置各说各话，
而族级调整只动 20 个数字，所有同族动作自动继承，也便于统一回滚。

## 安全护栏

演示模型幅度普遍大于真人，因此不是全量采用，而是加了四道限制：

1. **上限是安全线的规则不改**：lockout、knee-lock、tri-extend、arm-open、
   arm-height、lift-height、pull-up —— 这些上限代表「别锁死 / 别超伸 / 别耸肩」，
   因演示没做到而下调，会让正常动作被误判。
2. **底端最多下移 20°**：再宽就失去判别力。
3. **躯干带宽（vAngle）**：下限接近 0 的「保持直立」类只放宽上限；
   有明确俯身角的动作上下限可微调，但不许倒置。
4. **区间必须有效**：调整后 lo ≥ hi 或跨度 <5° 的，回退原值。
5. **低置信度不参与**：检测率 <0.55 或额状面动作（髋外展/内收、托肘侧平举）不产生调整。

## 实际改动（20 条）

| 动作族 | 规则 | 旧区间 | 新区间 | 变化 |
|---|---|---|---|---|
| bridge | shin-vertical | [80, 100] | [60, 100] | -20 / +0 |
| crunch | crunch-up | [90, 125] | [110, 145] | +20 / +20 |
| curl | curl-top | [40, 70] | [26, 70] | -14 / +0 |
| dip | bottom-depth | [70, 100] | [50, 100] | -20 / +0 |
| front-raise | arm-height | [80, 100] | [60, 100] | -20 / +0 |
| hinge | hip-hinge | [70, 110] | [50, 110] | -20 / +0 |
| lateral-raise | arm-height | [80, 100] | [60, 100] | -20 / +0 |
| leg-press | knee-depth | [70, 100] | [50, 100] | -20 / +0 |
| lunge | front-knee | [75, 105] | [55, 105] | -20 / +0 |
| lunge | torso-upright | [0, 20] | [0, 30] | +0 / +10 |
| press | arm-angle | [45, 75] | [25, 75] | -20 / +0 |
| press | bottom-depth | [70, 100] | [50, 100] | -20 / +0 |
| pullup-curl | pull-up | [30, 80] | [10, 80] | -20 / +0 |
| rear-delt | arm-open | [80, 100] | [60, 100] | -20 / +0 |
| rear-delt | torso-hinge | [40, 65] | [30, 51] | -10 / -14 |
| shoulder-press | press-bottom | [80, 100] | [60, 100] | -20 / +0 |
| squat | knee-depth | [60, 100] | [43, 100] | -17 / +0 |
| squat | torso-lean | [10, 35] | [5, 40] | -5 / +5 |
| upright-row | arm-open | [80, 100] | [60, 100] | -20 / +0 |
| upright-row | lift-height | [80, 110] | [60, 110] | -20 / +0 |

## 影响面

这 20 条覆盖 155 个动作中的约 120 个（其余是 5 个旗舰动作与 30 个低置信度动作）。
调整方向以「放宽底端」为主，目的是降低误报——原配置的底端阈值偏严，
真人蹲/拉/弯到正常幅度就被判「没到位」。

## 回滚

`source-code/docs/data/calibrated-ranges.json` 是唯一开关：
删除该文件后重跑两个生成器，配置即回到标定前的值。

```bash
python tools/gen_library.py
python tools/gen_library2.py
```

## 复核

```bash
cd source-code
npm run typecheck && node tests/run-tests.mjs   # 81 项
node scripts/export-config.mjs > docs/data/actions-config.json
```
