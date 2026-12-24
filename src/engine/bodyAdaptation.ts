/**
 * bodyAdaptation —— 基于 3D 骨骼比例 + 体型先验 + 5 秒有监督 ROM 标定的个性化动作阈值适配。
 *
 * 借鉴开源项目：
 * - Foruman/SquatLab：股骨/躯干比决定深蹲重心平衡所需的自然躯干前倾角；
 * - DarshitaBhagat/PRAXIS：利用 p10/p90 分位数建立个体有效活动范围（ROM）基线；
 * - colaweb-pt/mediapipe-exercise-rep-counter：动态阈值严格受限于解剖安全边界，防止错误动作污染。
 *
 * 核心原则：
 * 1. 只调整「幅度类 ROM 规则」（弯举顶峰/底端、深蹲深度/正常前倾、卧推下放深度、侧平举舒适高度、下拉深度）；
 * 2. 绝不放宽任何「安全红线」（膝内扣、塌腰反弓、超伸锁死、前后左右摇晃、耸肩代偿）；
 * 3. 所有偏移均采用硬钳位（bounded adaptation），并在 UI 透明展示具体适配项与一键恢复标准。
 */

import type { JointRule } from '../types/exercise';
import type { Landmark } from '../types/pose';
import { calcDist3D } from './pose3d';
import { LM } from './pose3dConstants';

/** 3D 实时估算的人体相对肢段比例（尺度与拍摄距离无关） */
export interface BodyProportions {
  /** 股骨（大腿）/ 躯干长度比（人群均值约 0.80；>0.86 为长股骨） */
  femurToTorso: number | null;
  /** 臂长（上臂+前臂）/ 躯干长度比（人群均值约 1.05；>1.13 为长臂） */
  armToTorso: number | null;
  /** BMI（来自用户身高体重档案，可选） */
  bmi: number | null;
  /** 有效采样帧数 */
  samples: number;
}

/** 单项规则的个人适配说明（供 UI 透明展示与答辩演示） */
export interface RuleAdaptationNote {
  ruleId: string;
  label: string;
  originalRange: [number, number];
  adaptedRange: [number, number];
  reason: string;
}

/** 一次 5 秒有监督空手 ROM 标定的结果 */
export interface SupervisedRomProfile {
  exerciseId: string;
  /** 标定采集到的主导关节极小角（如弯举顶峰、深蹲底端） */
  minAngle: number;
  /** 标定采集到的主导关节极大角（如弯举底端、侧平举顶峰） */
  maxAngle: number;
  /** 采集帧数 */
  samples: number;
  /** 完成时间戳 */
  calibratedAt: number;
}

/** 优先支持「体型先验 + 5 秒个人 ROM 标定」的核心动作配置 */
export interface PriorityAdaptationSpec {
  /** 主导 ROM 规则（小角度端，如弯举顶峰 / 深蹲深度 / 卧推下放 / 下拉深度） */
  flexionRuleId?: string;
  /** 主导 ROM 规则（大角度端，如弯举底端 / 侧平举抬高） */
  extensionRuleId?: string;
  /** 简短的 5 秒标定引导语 */
  guideText: string;
  /** 允许对小角度端（屈曲极限）上调的最大安全上限（度），如大臂粗壮导致弯举只能到 58° */
  maxFlexionRelaxDeg?: number;
  /** 允许对大角度端下调的最大安全上限（度），如肩活动度受限导致侧平举舒适高度在 78° */
  maxExtensionRelaxDeg?: number;
}

export const PRIORITY_ADAPTATION_SPECS: Readonly<Record<string, PriorityAdaptationSpec>> = {
  'db-curl': {
    flexionRuleId: 'curl-top',
    extensionRuleId: 'curl-bottom',
    guideText: '空手或轻重量：夹紧大臂，慢慢弯举到你的自然极限停 1 秒，再缓慢下放留微屈',
    maxFlexionRelaxDeg: 14,
    maxExtensionRelaxDeg: 10,
  },
  'preacher-curl': {
    flexionRuleId: 'curl-top',
    extensionRuleId: 'curl-bottom',
    guideText: '轻重量：大臂贴稳斜垫，慢慢弯举到顶峰停 1 秒，再缓慢下放到微屈',
    maxFlexionRelaxDeg: 12,
    maxExtensionRelaxDeg: 10,
  },
  'barbell-squat': {
    flexionRuleId: 'knee-depth',
    guideText: '徒手深蹲：保持背部挺直与脚跟不离地，慢蹲到你的舒适最深点停 1 秒再站起',
    maxFlexionRelaxDeg: 14,
  },
  benchpress: {
    flexionRuleId: 'bar-depth',
    extensionRuleId: 'lockout',
    guideText: '空杆/徒手模拟：慢放至下胸位置停 1 秒，再推起至微屈顶端',
    maxFlexionRelaxDeg: 12,
    maxExtensionRelaxDeg: 8,
  },
  'db-press': {
    flexionRuleId: 'press-depth',
    extensionRuleId: 'press-lockout',
    guideText: '轻重量/徒手模拟：下放至大臂略低于水平停 1 秒，再推起至顶端微屈',
    maxFlexionRelaxDeg: 12,
    maxExtensionRelaxDeg: 8,
  },
  'db-lateral-raise': {
    extensionRuleId: 'arm-height',
    guideText: '空手/轻重量：沉肩不耸肩，双臂向两侧慢抬到你的肩部舒适高点停 1 秒再放下',
    maxExtensionRelaxDeg: 12,
  },
  'wide-pulldown': {
    flexionRuleId: 'elbow-contraction',
    extensionRuleId: 'arms-extended',
    guideText: '轻重量/空手模拟：沉肩下拉到锁骨位置停 1 秒，再慢放伸展到顶端',
    maxFlexionRelaxDeg: 12,
    maxExtensionRelaxDeg: 8,
  },
};

export function supportsPersonalRomCalibration(exerciseId: string): boolean {
  return exerciseId in PRIORITY_ADAPTATION_SPECS;
}

/**
 * 3D 人体骨骼比例在线估算器（前 20–40 帧自动收敛，零手动测量）。
 */
export class BodyProportionEstimator {
  private femurRatios: number[] = [];
  private armRatios: number[] = [];

  observe(worldLandmarks?: Landmark[]): void {
    if (!worldLandmarks || worldLandmarks.length < 33) {
      return;
    }
    const ls = worldLandmarks[LM.LEFT_SHOULDER];
    const rs = worldLandmarks[LM.RIGHT_SHOULDER];
    const lh = worldLandmarks[LM.LEFT_HIP];
    const rh = worldLandmarks[LM.RIGHT_HIP];
    if (!ls || !rs || !lh || !rh) {
      return;
    }
    const torsoL = ls.visibility >= 0.5 && lh.visibility >= 0.5 ? calcDist3D(ls, lh) : 0;
    const torsoR = rs.visibility >= 0.5 && rh.visibility >= 0.5 ? calcDist3D(rs, rh) : 0;
    const torso =
      torsoL > 0.25 && torsoR > 0.25
        ? (torsoL + torsoR) * 0.5
        : Math.max(torsoL, torsoR);
    if (torso < 0.28 || torso > 0.85) {
      return;
    }

    // 股骨 / 躯干比
    const lk = worldLandmarks[LM.LEFT_KNEE];
    const rk = worldLandmarks[LM.RIGHT_KNEE];
    const thighL = lh.visibility >= 0.5 && lk && lk.visibility >= 0.5 ? calcDist3D(lh, lk) : 0;
    const thighR = rh.visibility >= 0.5 && rk && rk.visibility >= 0.5 ? calcDist3D(rh, rk) : 0;
    const thigh =
      thighL > 0.2 && thighR > 0.2 ? (thighL + thighR) * 0.5 : Math.max(thighL, thighR);
    if (thigh >= 0.22 && thigh <= 0.72) {
      const r = thigh / torso;
      if (r >= 0.55 && r <= 1.25) {
        this.femurRatios.push(r);
        if (this.femurRatios.length > 60) this.femurRatios.shift();
      }
    }

    // 臂长 / 躯干比
    const le = worldLandmarks[LM.LEFT_ELBOW];
    const lw = worldLandmarks[LM.LEFT_WRIST];
    const re = worldLandmarks[LM.RIGHT_ELBOW];
    const rw = worldLandmarks[LM.RIGHT_WRIST];
    const armL =
      ls.visibility >= 0.5 && le && le.visibility >= 0.5 && lw && lw.visibility >= 0.5
        ? calcDist3D(ls, le) + calcDist3D(le, lw)
        : 0;
    const armR =
      rs.visibility >= 0.5 && re && re.visibility >= 0.5 && rw && rw.visibility >= 0.5
        ? calcDist3D(rs, re) + calcDist3D(re, rw)
        : 0;
    const arm = armL > 0.3 && armR > 0.3 ? (armL + armR) * 0.5 : Math.max(armL, armR);
    if (arm >= 0.35 && arm <= 0.95) {
      const r = arm / torso;
      if (r >= 0.75 && r <= 1.55) {
        this.armRatios.push(r);
        if (this.armRatios.length > 60) this.armRatios.shift();
      }
    }
  }

  getProportions(bmi: number | null = null): BodyProportions {
    return {
      femurToTorso: this.femurRatios.length >= 10 ? median(this.femurRatios) : null,
      armToTorso: this.armRatios.length >= 10 ? median(this.armRatios) : null,
      bmi: bmi !== null && Number.isFinite(bmi) && bmi > 10 && bmi < 60 ? bmi : null,
      samples: Math.max(this.femurRatios.length, this.armRatios.length),
    };
  }

  reset(): void {
    this.femurRatios = [];
    this.armRatios = [];
  }
}

/**
 * 5 秒有监督个人 ROM 标定采集器（防把负重偷懒当个人极限）。
 */
export class SupervisedRomCalibrator {
  private active = false;
  private exerciseId = '';
  private startedAtMs = 0;
  private durationMs = 5000;
  private angles: number[] = [];

  start(exerciseId: string, nowMs: number, durationMs = 5000): void {
    this.active = true;
    this.exerciseId = exerciseId;
    this.startedAtMs = nowMs;
    this.durationMs = durationMs;
    this.angles = [];
  }

  cancel(): void {
    this.active = false;
    this.angles = [];
  }

  isActive(): boolean {
    return this.active;
  }

  getProgress(nowMs: number): number {
    if (!this.active) return 0;
    return Math.max(0, Math.min(1, (nowMs - this.startedAtMs) / this.durationMs));
  }

  /**
   * 喂入一帧主导关节角；到时后自动收敛返回 SupervisedRomProfile，未到时返回 null。
   */
  push(angleDeg: number, nowMs: number): { done: boolean; profile: SupervisedRomProfile | null; progress: number } {
    if (!this.active) {
      return { done: false, profile: null, progress: 0 };
    }
    if (Number.isFinite(angleDeg) && angleDeg >= 0 && angleDeg <= 180) {
      this.angles.push(angleDeg);
    }
    const progress = this.getProgress(nowMs);
    if (nowMs - this.startedAtMs < this.durationMs) {
      return { done: false, profile: null, progress };
    }
    this.active = false;
    if (this.angles.length < 15) {
      return { done: true, profile: null, progress: 1 };
    }
    const sorted = [...this.angles].sort((a, b) => a - b);
    const minAngle = Math.round(quantile(sorted, 0.08));
    const maxAngle = Math.round(quantile(sorted, 0.92));
    // 至少要有 25° 有效活动行程才算一次有效 ROM 标定，防止站着不动误标定
    if (maxAngle - minAngle < 25) {
      return { done: true, profile: null, progress: 1 };
    }
    return {
      done: true,
      progress: 1,
      profile: {
        exerciseId: this.exerciseId,
        minAngle,
        maxAngle,
        samples: sorted.length,
        calibratedAt: Date.now(),
      },
    };
  }
}

/**
 * 将「体型先验（3D 骨骼比例 + BMI）」与「5 秒个人 ROM 标定」有界应用到动作规则。
 * 安全红线（膝内扣、塌腰、超伸锁死、对称性、摇晃、耸肩）绝不被修改。
 */
export function applyBodyAndRomAdaptation(
  exerciseId: string,
  rules: JointRule[],
  proportions?: BodyProportions | null,
  romProfile?: SupervisedRomProfile | null,
): { rules: JointRule[]; notes: RuleAdaptationNote[] } {
  const spec = PRIORITY_ADAPTATION_SPECS[exerciseId];
  const notes: RuleAdaptationNote[] = [];

  const nextRules = rules.map((rule) => {
    let [low, high] = rule.targetRange;
    const orig: [number, number] = [low, high];
    const reasons: string[] = [];

    // 1. 体型先验补偿（仅作用于生物力学因果明确的特定规则，有界钳位）
    if (proportions) {
      // (a) 弯举/下拉软组织围度阻挡：高 BMI（≥25）放宽屈曲顶峰上界 +3° ~ +8°
      if (
        proportions.bmi !== null &&
        proportions.bmi >= 25 &&
        (exerciseId === 'db-curl' || exerciseId === 'preacher-curl' || exerciseId === 'wide-pulldown') &&
        (rule.id === 'curl-top' || rule.id === 'elbow-contraction')
      ) {
        const extra = Math.min(8, Math.round((proportions.bmi - 24) * 1.4));
        if (extra >= 2) {
          high += extra;
          reasons.push(`体型围度适配 +${extra}°`);
        }
      }

      // (b) 长股骨比例（femur/torso > 0.85）：仅对杠铃深蹲的躯干前倾容差适度放宽 +3° ~ +9°
      // 保加利亚分腿蹲 torso-lean 属于「塌腰/过度前倾」安全红线规则，严禁自动放宽上限 45°
      if (
        proportions.femurToTorso !== null &&
        proportions.femurToTorso > 0.85 &&
        exerciseId === 'barbell-squat' &&
        rule.id === 'torso-lean'
      ) {
        const extra = Math.min(9, Math.round((proportions.femurToTorso - 0.85) * 60));
        if (extra >= 2) {
          high += extra;
          reasons.push(`长股骨比例前倾容差 +${extra}°`);
        }
      }

      // (c) 长臂比例（arm/torso > 1.12）：卧推/推胸底端触胸肘角下限适度放宽 -3° ~ -8°
      if (
        proportions.armToTorso !== null &&
        proportions.armToTorso > 1.12 &&
        (exerciseId === 'benchpress' || exerciseId === 'db-press') &&
        (rule.id === 'bar-depth' || rule.id === 'press-depth')
      ) {
        const delta = Math.min(8, Math.round((proportions.armToTorso - 1.12) * 45));
        if (delta >= 2) {
          low = Math.max(25, low - delta);
          reasons.push(`长臂比例下放深度适配 -${delta}°`);
        }
      }
    }

    // 2. 5 秒有监督个人 ROM 标定覆盖（在严格安全边界内，用个人 88%-95% 有效行程定制目标）
    if (romProfile && romProfile.exerciseId === exerciseId && spec) {
      if (spec.flexionRuleId && rule.id === spec.flexionRuleId) {
        const maxRelax = spec.maxFlexionRelaxDeg ?? 12;
        // 个人屈曲极限（如弯举到 58°，而默认顶峰上限 52°）：按个人极限 +6° 容差，但不超过默认上限 + maxRelax
        if (romProfile.minAngle > orig[1] - 4) {
          const targetHi = Math.min(orig[1] + maxRelax, romProfile.minAngle + 6);
          if (targetHi > high) {
            high = targetHi;
            reasons.push(`个人极限标定 ${romProfile.minAngle}°`);
          }
        } else if (romProfile.minAngle < orig[0]) {
          // 个人柔韧度更佳：适度下扩下限避免误报「过深」
          const targetLo = Math.max(orig[0] - 8, romProfile.minAngle - 4);
          if (targetLo < low) {
            low = targetLo;
            reasons.push(`个人高柔韧度适配 ${romProfile.minAngle}°`);
          }
        }
      }

      if (spec.extensionRuleId && rule.id === spec.extensionRuleId) {
        const maxRelax = spec.maxExtensionRelaxDeg ?? 10;
        // 侧平举等以大角度为顶峰的动作，或弯举底端微屈伸展：
        if (romProfile.maxAngle < orig[0] + 6) {
          const targetLo = Math.max(orig[0] - maxRelax, romProfile.maxAngle - 6);
          if (targetLo < low) {
            low = targetLo;
            reasons.push(`个人舒适高度标定 ${romProfile.maxAngle}°`);
          }
        }
      }
    }

    low = Math.round(low);
    high = Math.round(high);
    if (low !== orig[0] || high !== orig[1]) {
      notes.push({
        ruleId: rule.id,
        label: rule.label,
        originalRange: orig,
        adaptedRange: [low, high],
        reason: reasons.join('，'),
      });
      return { ...rule, targetRange: [low, high] as [number, number] };
    }
    return rule;
  });

  return { rules: nextRules, notes };
}

const ROM_STORAGE_PREFIX = 'fitness_coach.personalRom.v1.';

export function loadPersonalRomProfile(exerciseId: string): SupervisedRomProfile | null {
  try {
    const raw = localStorage.getItem(`${ROM_STORAGE_PREFIX}${exerciseId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SupervisedRomProfile>;
    if (
      parsed.exerciseId === exerciseId &&
      typeof parsed.minAngle === 'number' &&
      typeof parsed.maxAngle === 'number' &&
      parsed.maxAngle > parsed.minAngle
    ) {
      return parsed as SupervisedRomProfile;
    }
    return null;
  } catch {
    return null;
  }
}

export function savePersonalRomProfile(profile: SupervisedRomProfile): void {
  try {
    localStorage.setItem(`${ROM_STORAGE_PREFIX}${profile.exerciseId}`, JSON.stringify(profile));
  } catch {
    // 隐私模式静默忽略
  }
}

export function clearPersonalRomProfile(exerciseId: string): void {
  try {
    localStorage.removeItem(`${ROM_STORAGE_PREFIX}${exerciseId}`);
  } catch {
    // 忽略
  }
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
