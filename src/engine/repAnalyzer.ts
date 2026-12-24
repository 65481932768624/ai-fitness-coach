/**
 * repAnalyzer —— 大模型实时动作分析（L2 层）。
 *
 * ============ 为什么需要它 ============
 *
 * 手写规则的死穴是「覆盖不全」：
 *
 * - 规则只能表达「某个关节角度在某个区间内」这类硬条件
 * - 但真实动作的问题是**语义性**的：「这次下蹲看起来在犹豫」、
 *   「左右腿发力明显不一样」、「这个动作像是在硬撑」
 * - 这些问题写不成阈值，写出来也是拍脑袋
 *
 * 大模型能理解上下文：给它一次完整动作的轨迹数据，
 * 它能说出「第 3 次动作到最低点时膝盖有轻微内扣，但很快就修正了，
 * 不算问题」这种判断，规则做不到。
 *
 * ============ 为什么不能逐帧调用 ============
 *
 * 物理限制：
 *   摄像头 30fps → 每帧 33ms
 *   大模型一次调用 300-2000ms → 慢 10-60 倍
 *
 * 所以必须分层：
 *   L1 逐帧（33ms）  规则引擎抓候选异常
 *   L2 每次动作（~2s）大模型看完整轨迹做语义判断  ← 本文件
 *   L3 每组（~30s）  大模型做归因总结
 *
 * ============ 怎么把轨迹喂给模型 ============
 *
 * 一次动作 45-90 帧 × 33 关键点 × 4 个数 = 6000-12000 个数字。
 * 直接塞给模型太贵（约 3 万 token），而且信息密度极低。
 *
 * 压缩策略：
 * 1. 只保留**相关的**关键点（深蹲只要髋/膝/踝/肩，不要手指和脸）
 * 2. 按**相位**聚合：把一次动作分成 5 个关键节点
 *    （起始 → 下放 25% → 最低点 → 上升 25% → 结束）
 * 3. 每个节点记录**角度**而不是原始坐标
 * 4. 附加**统计特征**：最大速度、停留时长、左右差值
 *
 * 压缩后约 300-500 token，成本可接受，信息足够判断。
 *
 * ============ 失败降级 ============
 *
 * 大模型不可用（没配 key、网络断、超时）时，
 * 静默退回纯规则判定，不影响训练。AI 是增强，不是依赖。
 */

import { hasValidWorldLandmarks, type Landmark } from '../types/pose';
import { LM } from '../constants/landmarks';
import { calcJointAngle, calcJointAngle3D } from './angleCalculator';

/** 一次动作的采样节点 */
export interface RepPhaseSample {
  /** 相位标签 */
  label: string;
  /** 该相位的时间点（相对动作开始的 ms） */
  tMs: number;
  /** 该相位的关节角度快照 */
  angles: Record<string, number>;
}

/** 压缩后的一次动作轨迹 */
export interface CompressedRep {
  /** 动作 id */
  exerciseId: string;
  /** 动作中文名 */
  exerciseName: string;
  /** 第几次动作 */
  repIndex: number;
  /** 总时长 ms */
  durationMs: number;
  /** 相位采样点 */
  phases: RepPhaseSample[];
  /** 统计特征 */
  stats: {
    /** 主关节活动范围（最大 - 最小） */
    rangeOfMotion: number;
    /** 最低点停留时长 ms（有没有卡住） */
    bottomStallMs: number;
    /** 下放耗时 / 上升耗时 */
    eccentricMs: number;
    concentricMs: number;
    /** 左右对称差值（有双侧数据时） */
    asymmetry: number | null;
  };
  /** L1 规则引擎本次抓到的候选问题 */
  ruleFlags: Array<{ ruleId: string; label: string; message: string }>;
  /** 本次轨迹采集的坐标空间（3d=worldLandmarks，2d=归一化兜底） */
  coordinateSpace?: '3d' | '2d';
  /** 极值点在动作帧中的占比（0..1），供关键帧拼图锚定 */
  extremeRatio?: number;
  /** L1 DTW 3D 模板匹配得分（0-100） */
  dtwScore?: number;
  /** L1 DTW 偏离最多的区域 */
  dtwRegion?: string | null;
  /** L1 端侧神经网络分类器检出的候选错误 */
  mlFaults?: Array<{ id: string; label: string; prob: number }>;
}

/**
 * 各动作关心的关键点与角度定义。
 *
 * 只算相关的角度，不把 33 个点全传上去。
 */
interface AngleSpec {
  /** 角度名 */
  name: string;
  /** 三点定义 */
  triple: [number, number, number];
}

interface ExerciseAnalysisSpec {
  /** 主关节角度名（用于算活动范围、找最低点） */
  primary: string;
  /** 要计算的角度 */
  angles: AngleSpec[];
  /** 这个动作在最低点/最高点应该关注什么（给模型的提示） */
  focus: string;
}

const ANALYSIS_SPECS: Record<string, ExerciseAnalysisSpec> = {
  'barbell-squat': {
    primary: '左膝角',
    focus: '下蹲深度、膝盖轨迹是否内扣、躯干是否过度前倾、重心是否偏移',
    angles: [
      { name: '左膝角', triple: [LM.LEFT_HIP, LM.LEFT_KNEE, LM.LEFT_ANKLE] },
      { name: '右膝角', triple: [LM.RIGHT_HIP, LM.RIGHT_KNEE, LM.RIGHT_ANKLE] },
      { name: '左髋角', triple: [LM.LEFT_SHOULDER, LM.LEFT_HIP, LM.LEFT_KNEE] },
      { name: '右髋角', triple: [LM.RIGHT_SHOULDER, LM.RIGHT_HIP, LM.RIGHT_KNEE] },
    ],
  },
  'db-lateral-raise': {
    primary: '左臂外展',
    focus: '抬到肩高没有、肘部是否锁定、有没有耸肩借力、下放是否控制',
    angles: [
      { name: '左臂外展', triple: [LM.LEFT_HIP, LM.LEFT_SHOULDER, LM.LEFT_ELBOW] },
      { name: '右臂外展', triple: [LM.RIGHT_HIP, LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW] },
      { name: '左肘角', triple: [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST] },
      { name: '右肘角', triple: [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST] },
    ],
  },
  'db-curl': {
    primary: '左肘角',
    focus: '弯举幅度、肘部是否前移、有没有靠腰部借力、下放是否控制',
    angles: [
      { name: '左肘角', triple: [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST] },
      { name: '右肘角', triple: [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST] },
      { name: '左肩角', triple: [LM.LEFT_HIP, LM.LEFT_SHOULDER, LM.LEFT_ELBOW] },
    ],
  },
  benchpress: {
    primary: '左肘角',
    focus: '下放深度、肩肘角度、左右是否同步、有没有弹震',
    angles: [
      { name: '左肘角', triple: [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST] },
      { name: '右肘角', triple: [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST] },
      { name: '左肩角', triple: [LM.LEFT_HIP, LM.LEFT_SHOULDER, LM.LEFT_ELBOW] },
    ],
  },
  'wide-pulldown': {
    primary: '左肘角',
    focus: '下拉幅度、肘部是否下沉、有没有靠后仰借力、回位是否控制',
    angles: [
      { name: '左肘角', triple: [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST] },
      { name: '右肘角', triple: [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST] },
      { name: '坐姿髋角', triple: [LM.LEFT_SHOULDER, LM.LEFT_HIP, LM.LEFT_KNEE] },
    ],
  },
};

/** 默认规格（未知动作时用） */
const DEFAULT_SPEC: ExerciseAnalysisSpec = {
  primary: '左肘角',
  focus: '动作幅度、节奏控制、身体稳定性',
  angles: [
    { name: '左肘角', triple: [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST] },
    { name: '右肘角', triple: [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST] },
  ],
};

/**
 * 收集一次动作的帧数据，压缩成模型可读的轨迹。
 *
 * 用法：
 *   const buf = new RepBuffer('barbell-squat', '杠铃深蹲');
 *   // 每帧
 *   buf.push(landmarks, now);
 *   // 动作完成
 *   const compressed = buf.finish(ruleFlags);
 */
export class RepBuffer {
  private frames: Array<{ lm: Landmark[]; world?: Landmark[]; t: number }> = [];
  private startMs = 0;
  private readonly spec: ExerciseAnalysisSpec;

  constructor(
    private readonly exerciseId: string,
    private readonly exerciseName: string,
  ) {
    this.spec = ANALYSIS_SPECS[exerciseId] ?? DEFAULT_SPEC;
  }

  /** 推入一帧（优先附带 3D worldLandmarks） */
  push(landmarks: Landmark[], nowMs: number, worldLandmarks?: Landmark[]): void {
    if (this.frames.length === 0) {
      this.startMs = nowMs;
    }
    const world = hasValidWorldLandmarks(worldLandmarks) ? worldLandmarks : undefined;
    // 只保留最近 180 帧（约 6 秒），防止内存膨胀
    this.frames.push({ lm: landmarks, world, t: nowMs });
    if (this.frames.length > 180) {
      this.frames.shift();
    }
  }

  /** 是否攒够数据 */
  hasEnough(): boolean {
    return this.frames.length >= 8;
  }

  /** 清空（开始新一次动作） */
  reset(): void {
    this.frames = [];
    this.startMs = 0;
  }

  /**
   * 压缩成模型可读的轨迹。
   *
   * @param ruleFlags L1 规则引擎抓到的候选问题
   */
  finish(ruleFlags: Array<{ ruleId: string; label: string; message: string }> = []): CompressedRep | null {
    if (this.frames.length < 8) {
      return null;
    }

    // 1. 逐帧算所有关心的角度（优先用 3D worldLandmarks）
    let framesWith3D = 0;
    const series: Array<{ t: number; angles: Record<string, number> }> = [];
    for (const f of this.frames) {
      const use3D = !!f.world;
      if (use3D) framesWith3D += 1;
      const angles: Record<string, number> = {};
      for (const spec of this.spec.angles) {
        const triple = {
          a: spec.triple[0],
          b: spec.triple[1],
          c: spec.triple[2],
        };
        const rawAngle = use3D && f.world
          ? calcJointAngle3D(f.world, triple)
          : calcJointAngle(f.lm, triple);
        angles[spec.name] = Math.round(rawAngle);
      }
      series.push({ t: f.t - this.startMs, angles });
    }
    const coordinateSpace: '3d' | '2d' =
      framesWith3D >= Math.ceil(this.frames.length * 0.5) ? '3d' : '2d';

    /*
     * 2. 找极值点。
     *
     * 注意：主关节角度在不同动作里含义相反 ——
     *   深蹲：膝角越小 = 蹲得越深（找最小值）
     *   弯举：肘角越小 = 举得越高（找最小值）
     *   侧平举：外展角越大 = 抬得越高（找最大值）
     *
     * 用「相对起始值的偏离最大」来找极值，两种方向都对。
     */
    /*
     * 取主关节角度序列。
     * 保险：如果 spec.primary 键名对不上（写错了或动作配置变了），
     * 退回用第一个角度，避免整段统计变成 0。
     */
    const primaryKey = series[0]?.angles[this.spec.primary] !== undefined
      ? this.spec.primary
      : this.spec.angles[0]?.name;
    const primaryValues = series.map((s) =>
      primaryKey ? (s.angles[primaryKey] ?? 0) : 0,
    );
    const startVal = primaryValues[0];
    let extremeIdx = 0;
    let maxDeviation = 0;
    for (let i = 0; i < primaryValues.length; i += 1) {
      const dev = Math.abs(primaryValues[i] - startVal);
      if (dev > maxDeviation) {
        maxDeviation = dev;
        extremeIdx = i;
      }
    }
    const minIdx = extremeIdx;


    // 3. 采 5 个相位：起始、极值点前后、结束
    //    用极值点做锚，比固定百分比更能反映真实动作结构
    const n = series.length;
    const pickIdxs = [
      0,
      Math.max(1, Math.round(extremeIdx * 0.5)),
      extremeIdx,
      Math.min(n - 2, Math.round(extremeIdx + (n - 1 - extremeIdx) * 0.5)),
      n - 1,
    ];
    const labels = ['起始', '去程中', '极值点', '回程中', '结束'];
    const phases: RepPhaseSample[] = pickIdxs.map((idx, i) => ({
      label: labels[i],
      tMs: Math.round(series[Math.max(0, Math.min(n - 1, idx))].t),
      angles: series[Math.max(0, Math.min(n - 1, idx))].angles,
    }));

    // 4. 统计特征
    const durationMs = Math.round(series[n - 1].t - series[0].t);
    const rangeOfMotion =
      Math.max(...primaryValues) - Math.min(...primaryValues);

    // 最低点停留：主关节角度在极值 ±5° 内持续的时长
    const extremeVal = primaryValues[minIdx];
    let stallCount = 0;
    for (const v of primaryValues) {
      if (Math.abs(v - extremeVal) <= 5) {
        stallCount += 1;
      }
    }
    const avgFrameMs = n > 1 ? durationMs / (n - 1) : 33;
    const bottomStallMs = Math.round(stallCount * avgFrameMs);

    // 区分离心优先（深蹲/卧推）与向心优先（弯举/下拉/侧平举）的发力与回放阶段耗时
    const firstHalfMs = series[minIdx].t - series[0].t;
    const secondHalfMs = series[n - 1].t - series[minIdx].t;
    const concentricFirst =
      this.exerciseId === 'db-curl' ||
      this.exerciseId === 'wide-pulldown' ||
      this.exerciseId === 'db-lateral-raise';
    const eccentricMs = concentricFirst ? secondHalfMs : firstHalfMs;
    const concentricMs = concentricFirst ? firstHalfMs : secondHalfMs;

    // 左右对称（如果有双侧角度）
    let asymmetry: number | null = null;
    const leftKey = this.spec.angles.find((a) => a.name.startsWith('左'));
    const rightKey = this.spec.angles.find((a) => a.name.startsWith('右'));
    if (leftKey && rightKey) {
      const leftVals = series.map((s) => s.angles[leftKey.name] ?? 0);
      const rightVals = series.map((s) => s.angles[rightKey.name] ?? 0);
      const maxDiff = Math.max(
        ...leftVals.map((v, i) => Math.abs(v - rightVals[i])),
      );
      asymmetry = Math.round(maxDiff);
    }

    return {
      exerciseId: this.exerciseId,
      exerciseName: this.exerciseName,
      repIndex: 0,
      durationMs,
      phases,
      stats: {
        rangeOfMotion: Math.round(rangeOfMotion),
        bottomStallMs,
        eccentricMs: Math.round(eccentricMs),
        concentricMs: Math.round(concentricMs),
        asymmetry,
      },
      ruleFlags,
      coordinateSpace,
      extremeRatio: n > 1 ? extremeIdx / (n - 1) : 0.5,
    };
  }

  /** 当前规格的关注点（给模型的提示） */
  getFocus(): string {
    return this.spec.focus;
  }
}

/**
 * 把压缩轨迹转成给大模型的文本。
 *
 * 目标：300-500 token，信息密度高，模型能直接判断。
 */
export function serializeRep(rep: CompressedRep, focus: string): string {
  const lines: string[] = [];
  lines.push(`动作：${rep.exerciseName}（第 ${rep.repIndex} 次）`);
  lines.push(`总时长：${rep.durationMs}ms`);
  lines.push('');
  lines.push('相位数据：');
  for (const p of rep.phases) {
    const angleStr = Object.entries(p.angles)
      .map(([k, v]) => `${k} ${v}°`)
      .join('，');
    lines.push(`  ${p.label}（${p.tMs}ms）：${angleStr}`);
  }
  lines.push('');
  lines.push('统计：');
  lines.push(`  活动范围 ${rep.stats.rangeOfMotion}°`);
  lines.push(`  极值点停留 ${rep.stats.bottomStallMs}ms`);
  lines.push(`  离心 ${rep.stats.eccentricMs}ms / 向心 ${rep.stats.concentricMs}ms`);
  if (rep.stats.asymmetry !== null) {
    lines.push(`  左右最大差值 ${rep.stats.asymmetry}°`);
  }
  if (rep.dtwScore !== undefined) {
    const region = rep.dtwRegion ? `（偏离：${rep.dtwRegion}）` : '';
    lines.push(`  3D模板匹配度 ${rep.dtwScore}分${region}`);
  }
  if (rep.mlFaults && rep.mlFaults.length > 0) {
    const mlText = rep.mlFaults.map((m) => `${m.label}(${Math.round(m.prob * 100)}%)`).join('、');
    lines.push(`  端侧模型提示：${mlText}`);
  }
  lines.push('');
  lines.push(`这个动作要关注：${focus}`);
  if (rep.ruleFlags.length > 0) {
    lines.push('');
    lines.push('规则引擎已标记：');
    for (const f of rep.ruleFlags) {
      lines.push(`  - ${f.label}：${f.message}`);
    }
  } else {
    lines.push('');
    lines.push('规则引擎未标记任何问题。');
  }
  return lines.join('\n');
}
