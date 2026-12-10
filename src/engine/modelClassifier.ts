/**
 * modelClassifier —— 端侧轻量神经网络动作质量分类器（L1 模型层）。
 *
 * 双引擎可插拔设计：
 * 1. **零依赖纯 TS 1D-CNN + GlobalAvgMaxPool + MLP（TinyTemporalClassifier）**：
 *    加载 `public/models/classifiers/<exerciseId>.json`（由 `tools/train_5_exercises.py` 导出），
 *    单次推理 < 1ms，无外部 WASM 依赖，首屏包零膨胀。
 * 2. **ONNX Runtime Web 适配器（可选动态加载）**：
 *    通过 dynamic `import('onnxruntime-web')` 加载 `.onnx` 模型，仅在显式调用且环境可用时加载。
 *
 * 降级保证：未部署训练权重文件时 ready=false，静默退回 DTW + 3D 规则引擎。
 */

import { FEAT_DIM, PRIORITY_FIVE_IDS, SEQ_LEN } from './featureExtractor';

export interface FaultLabelSpec {
  id: string;
  label: string;
  severity: 'error' | 'warn';
  advice: string;
  /** 触发阈值，默认 0.65（宁可放过，不可错杀） */
  threshold?: number;
}

/** 5 大核心动作的多标签错误定义（与 Python 训练脚本严格对齐） */
export const EXERCISE_FAULT_LABELS: Record<string, FaultLabelSpec[]> = {
  'barbell-squat': [
    { id: 'shallow_depth', label: '下蹲深度不足', severity: 'error', advice: '再往下坐一点，让大腿接近平行地面' },
    { id: 'knee_valgus', label: '膝盖内扣', severity: 'error', advice: '膝盖沿脚尖方向往外推，不要内扣' },
    { id: 'excessive_lean', label: '躯干过度前倾', severity: 'warn', advice: '胸口抬起，核心收紧，防止塌腰俯身' },
    { id: 'butt_wink', label: '底部骨盆后倾', severity: 'warn', advice: '控制在可控深度，底部保持下背平直' },
    { id: 'asymmetry', label: '左右发力不均', severity: 'warn', advice: '重心放在足中，双腿均衡发力起身' },
  ],
  'db-curl': [
    { id: 'upper_arm_swing', label: '大臂晃动借力', severity: 'error', advice: '大臂夹紧躯干固定不动，只有小臂向上弯' },
    { id: 'torso_lean_back', label: '身体后仰甩腰', severity: 'error', advice: '收紧核心站直，减一点重量别靠惯性甩' },
    { id: 'weak_contraction', label: '弯举顶峰不足', severity: 'warn', advice: '再向上多收一点，充分挤压二头肌' },
    { id: 'incomplete_extension', label: '下放不到底', severity: 'warn', advice: '下放接近伸直保留微屈，把肌肉拉长' },
    { id: 'asymmetry', label: '左右手不同步', severity: 'warn', advice: '弱侧先做定节奏，双臂保持同步' },
  ],
  'db-lateral-raise': [
    { id: 'shrug_trap', label: '耸肩斜方肌抢力', severity: 'error', advice: '先沉肩再外展，肩膀远离耳朵' },
    { id: 'body_swing', label: '身体甩动借力', severity: 'error', advice: '收紧腹部站稳，不要靠甩腰把哑铃甩上去' },
    { id: 'insufficient_height', label: '抬起高度不够', severity: 'warn', advice: '抬到大臂与肩接近平齐再停住' },
    { id: 'elbow_straight', label: '肘部过度锁死', severity: 'warn', advice: '肘部保持固定微屈，不要直臂硬扛' },
    { id: 'fast_lowering', label: '下落失控过快', severity: 'warn', advice: '离心慢放两秒，用三角肌中束托住哑铃' },
  ],
  benchpress: [
    { id: 'shallow_depth', label: '下放深度不足', severity: 'error', advice: '稳稳下放到下胸位置再推起' },
    { id: 'elbow_flare', label: '大臂外展过大', severity: 'error', advice: '手肘微微内收约 45-65°，保护肩前侧' },
    { id: 'scapula_loss', label: '推起耸肩送肩', severity: 'warn', advice: '肩胛骨贴紧凳面不要往前送肩' },
    { id: 'bounce_chest', label: '底部弹震借力', severity: 'warn', advice: '触胸前控制住速度，不要用胸骨弹起' },
    { id: 'asymmetry', label: '推起左右不平', severity: 'warn', advice: '检查握距对称，弱侧主动发力推平' },
  ],
  'wide-pulldown': [
    { id: 'shrug_trap', label: '耸肩代偿', severity: 'error', advice: '先下沉肩胛再下拉，把肩膀远离耳朵' },
    { id: 'excessive_lean', label: '后仰幅度过大', severity: 'error', advice: '躯干微后倾即可，不要大幅仰躺靠体重拽' },
    { id: 'shallow_pull', label: '下拉幅度不够', severity: 'warn', advice: '用背阔肌带动手肘往下拉至上胸' },
    { id: 'incomplete_stretch', label: '顶端未充分拉长', severity: 'warn', advice: '回放时让手臂接近伸直（留微屈）' },
    { id: 'asymmetry', label: '左右拉偏不对称', severity: 'warn', advice: '双侧均匀收背，避免单手代偿拉偏' },
  ],
};

/** 导出的 JSON Conv1D 层权重结构 */
export interface Conv1dLayerWeights {
  /** 卷积核权重 [outC, inC, kernelSize] 展平为一维数组 */
  weight: number[];
  bias: number[];
  inChannels: number;
  outChannels: number;
  kernelSize: number;
}

/** 导出的 JSON Linear 层权重结构 */
export interface LinearLayerWeights {
  /** 权重 [outDim, inDim] 展平为一维数组 */
  weight: number[];
  bias: number[];
  inDim: number;
  outDim: number;
}

/** 完整轻量 1D-CNN + MLP 模型 JSON 契约 */
export interface TemporalCnnJsonWeights {
  version: number;
  exerciseId: string;
  seqLen: number;
  featDim: number;
  labels: string[];
  thresholds?: number[];
  conv1: Conv1dLayerWeights;
  conv2: Conv1dLayerWeights;
  fc1: LinearLayerWeights;
  fc2: LinearLayerWeights;
}

export interface MlFaultPrediction {
  id: string;
  label: string;
  prob: number;
  severity: 'error' | 'warn';
  advice: string;
}

export interface ClassifierEvaluation {
  modelType: 'tiny-cnn' | 'onnx';
  /** 动作总体标准度置信度（0-100） */
  cleanConfidence: number;
  faults: MlFaultPrediction[];
}

function conv1dSameRelu(
  input: Float32Array,
  seqLen: number,
  layer: Conv1dLayerWeights,
): Float32Array {
  const { inChannels, outChannels, kernelSize, weight, bias } = layer;
  const pad = Math.floor(kernelSize / 2);
  const out = new Float32Array(seqLen * outChannels);

  for (let t = 0; t < seqLen; t += 1) {
    for (let oc = 0; oc < outChannels; oc += 1) {
      let sum = bias[oc] ?? 0;
      const wOcOffset = oc * inChannels * kernelSize;
      for (let ic = 0; ic < inChannels; ic += 1) {
        const wIcOffset = wOcOffset + ic * kernelSize;
        for (let k = 0; k < kernelSize; k += 1) {
          const ti = t + k - pad;
          if (ti >= 0 && ti < seqLen) {
            sum += input[ti * inChannels + ic] * weight[wIcOffset + k];
          }
        }
      }
      out[t * outChannels + oc] = sum > 0 ? sum : 0; // ReLU
    }
  }
  return out;
}

function globalAvgMaxPool(
  input: Float32Array,
  seqLen: number,
  channels: number,
): Float32Array {
  const pooled = new Float32Array(channels * 2);
  for (let c = 0; c < channels; c += 1) {
    let sum = 0;
    let maxVal = -Infinity;
    for (let t = 0; t < seqLen; t += 1) {
      const v = input[t * channels + c];
      sum += v;
      if (v > maxVal) maxVal = v;
    }
    pooled[c] = sum / seqLen;
    pooled[channels + c] = maxVal === -Infinity ? 0 : maxVal;
  }
  return pooled;
}

function linear(input: Float32Array, layer: LinearLayerWeights, relu: boolean): Float32Array {
  const { inDim, outDim, weight, bias } = layer;
  const out = new Float32Array(outDim);
  for (let o = 0; o < outDim; o += 1) {
    let sum = bias[o] ?? 0;
    const row = o * inDim;
    for (let i = 0; i < inDim; i += 1) {
      sum += input[i] * weight[row + i];
    }
    out[o] = relu ? (sum > 0 ? sum : 0) : sum;
  }
  return out;
}

function sigmoid(x: number): number {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}

/**
 * 纯 TS 零依赖轻量时序卷积分类器。
 */
export class TinyTemporalClassifier {
  constructor(private readonly weights: TemporalCnnJsonWeights) {}

  getExerciseId(): string {
    return this.weights.exerciseId;
  }

  /** 前向推理，返回每个标签的概率 [0..1] */
  predictProbs(sequence: Float32Array): Float32Array | null {
    if (sequence.length !== this.weights.seqLen * this.weights.featDim) {
      return null;
    }
    const h1 = conv1dSameRelu(sequence, this.weights.seqLen, this.weights.conv1);
    const h2 = conv1dSameRelu(h1, this.weights.seqLen, this.weights.conv2);
    const pooled = globalAvgMaxPool(h2, this.weights.seqLen, this.weights.conv2.outChannels);
    const hidden = linear(pooled, this.weights.fc1, true);
    const logits = linear(hidden, this.weights.fc2, false);
    const probs = new Float32Array(logits.length);
    for (let i = 0; i < logits.length; i += 1) {
      probs[i] = sigmoid(logits[i]);
    }
    return probs;
  }

  /** 推理并按阈值过滤高置信度错误标签 */
  evaluate(sequence: Float32Array): ClassifierEvaluation | null {
    const probs = this.predictProbs(sequence);
    if (!probs) return null;

    const catalog = EXERCISE_FAULT_LABELS[this.weights.exerciseId] ?? [];
    const faults: MlFaultPrediction[] = [];
    let maxFaultProb = 0;

    for (let i = 0; i < this.weights.labels.length && i < probs.length; i += 1) {
      const labelId = this.weights.labels[i];
      const p = probs[i];
      if (p > maxFaultProb) maxFaultProb = p;
      const spec = catalog.find((c) => c.id === labelId);
      const threshold = this.weights.thresholds?.[i] ?? spec?.threshold ?? 0.65;
      if (p >= threshold) {
        faults.push({
          id: labelId,
          label: spec?.label ?? labelId,
          prob: Math.round(p * 1000) / 1000,
          severity: spec?.severity ?? 'warn',
          advice: spec?.advice ?? `检测到${spec?.label ?? labelId}风险，注意控制动作`,
        });
      }
    }

    faults.sort((a, b) => b.prob - a.prob);
    return {
      modelType: 'tiny-cnn',
      cleanConfidence: Math.round((1 - maxFaultProb) * 100),
      faults,
    };
  }
}

/** 校验 JSON 权重契约是否完整 */
export function isValidCnnWeights(obj: unknown): obj is TemporalCnnJsonWeights {
  if (!obj || typeof obj !== 'object') return false;
  const w = obj as Partial<TemporalCnnJsonWeights>;
  return (
    typeof w.exerciseId === 'string' &&
    w.seqLen === SEQ_LEN &&
    w.featDim === FEAT_DIM &&
    Array.isArray(w.labels) &&
    !!w.conv1 &&
    !!w.conv2 &&
    !!w.fc1 &&
    !!w.fc2
  );
}

/** 可选 ONNX Runtime 推理会话接口（零静态依赖） */
interface OnnxSessionLike {
  inputNames: string[];
  outputNames: string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array }>>;
}

/**
 * 端侧模型管理器：支持同步注册 JSON 权重、异步按需加载 /models/classifiers/<id>.json
 * 以及可选 ONNX Runtime Web 动态推理。
 */
export class FormModelClassifier {
  private cnnModels = new Map<string, TinyTemporalClassifier>();
  private onnxSessions = new Map<string, { session: OnnxSessionLike; ort: unknown }>();
  private loading = new Set<string>();

  /** 同步注册预训练 JSON 权重（测试或内置权重直接注入） */
  registerJsonWeights(weights: TemporalCnnJsonWeights): boolean {
    if (!isValidCnnWeights(weights)) {
      return false;
    }
    this.cnnModels.set(weights.exerciseId, new TinyTemporalClassifier(weights));
    return true;
  }

  /** 是否已就绪可用模型 */
  isReady(exerciseId: string): boolean {
    return this.cnnModels.has(exerciseId) || this.onnxSessions.has(exerciseId);
  }

  /**
   * 尝试从静态资源加载 JSON 权重（如 `/models/classifiers/barbell-squat.json`）。
   * 404 / 未部署时静默返回 false，不抛出异常。
   */
  async tryLoad(exerciseId: string, baseUrl = '/'): Promise<boolean> {
    if (!PRIORITY_FIVE_IDS.has(exerciseId)) {
      return false;
    }
    if (this.cnnModels.has(exerciseId)) {
      return true;
    }
    if (this.loading.has(exerciseId) || typeof fetch === 'undefined') {
      return false;
    }
    this.loading.add(exerciseId);
    try {
      const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
      const url = `${normalizedBase}models/classifiers/${exerciseId}.json`;
      const res = await fetch(url);
      if (!res.ok) {
        return false;
      }
      const data: unknown = await res.json();
      return this.registerJsonWeights(data as TemporalCnnJsonWeights);
    } catch {
      return false;
    } finally {
      this.loading.delete(exerciseId);
    }
  }

  /**
   * 预留 ONNX Runtime Web 动态加载适配器（仅当用户显式引入 onnxruntime-web 时使用）。
   */
  async loadOnnxClassifier(exerciseId: string, onnxUrl: string): Promise<boolean> {
    try {
      const modName = 'onnxruntime-web';
      // 保持动态路径字符串，防止无 onnxruntime-web 时打包失败
      const ort = (await import(/* @vite-ignore */ modName)) as {
        InferenceSession: { create(url: string): Promise<OnnxSessionLike> };
      };
      const session = await ort.InferenceSession.create(onnxUrl);
      this.onnxSessions.set(exerciseId, { session, ort });
      return true;
    } catch {
      return false;
    }
  }

  /** 同步端侧推理（首选 TinyTemporalClassifier，耗时 < 1ms） */
  evaluateSync(exerciseId: string, sequence: Float32Array): ClassifierEvaluation | null {
    const model = this.cnnModels.get(exerciseId);
    if (!model) {
      return null;
    }
    return model.evaluate(sequence);
  }

  /** 异步推理（优先 TinyCNN，若有 ONNX 会话可运行 ONNX） */
  async evaluateAsync(
    exerciseId: string,
    sequence: Float32Array,
  ): Promise<ClassifierEvaluation | null> {
    const syncRes = this.evaluateSync(exerciseId, sequence);
    if (syncRes) {
      return syncRes;
    }
    const onnx = this.onnxSessions.get(exerciseId);
    if (!onnx) {
      return null;
    }
    try {
      const ort = onnx.ort as {
        Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
      };
      const inputName = onnx.session.inputNames[0] ?? 'input';
      const outputName = onnx.session.outputNames[0] ?? 'output';
      const tensor = new ort.Tensor('float32', sequence, [1, SEQ_LEN, FEAT_DIM]);
      const outputs = await onnx.session.run({ [inputName]: tensor });
      const logits = outputs[outputName]?.data;
      if (!logits) return null;

      const catalog = EXERCISE_FAULT_LABELS[exerciseId] ?? [];
      const faults: MlFaultPrediction[] = [];
      let maxFaultProb = 0;
      for (let i = 0; i < catalog.length && i < logits.length; i += 1) {
        const p = sigmoid(logits[i]);
        if (p > maxFaultProb) maxFaultProb = p;
        const spec = catalog[i];
        if (p >= (spec.threshold ?? 0.65)) {
          faults.push({
            id: spec.id,
            label: spec.label,
            prob: Math.round(p * 1000) / 1000,
            severity: spec.severity,
            advice: spec.advice,
          });
        }
      }
      faults.sort((a, b) => b.prob - a.prob);
      return {
        modelType: 'onnx',
        cleanConfidence: Math.round((1 - maxFaultProb) * 100),
        faults,
      };
    } catch {
      return null;
    }
  }
}
