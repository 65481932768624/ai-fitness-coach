/**
 * wellnessStore.ts —— 本地持久化扩展模块（饮食档案、每日打卡、饮水、负重 1RM 日志、肌群恢复热力图、练前 60 秒自检）。
 *
 * 借鉴 Hevy（负重与预估 1RM 记录）、Whoop/Fitbod（肌群疲劳恢复热力图）及手册附录「练前 60 秒自检」，
 * 全部纯本地 localStorage 零云端依赖，读写毫秒级零卡顿。
 */

import type { UserBodyProfile } from '../data/nutritionData';
import type { BodyPart } from '../types/exercise';
import { trainingStore } from './trainingStore';
import { getExercise } from '../exercises';

const KEYS = {
  BODY_PROFILE: 'formedge.bodyProfile.v1',
  ACTIVE_DIET: 'formedge.activeDiet.v1',
  DAILY_NUTRITION: 'formedge.dailyNutrition.v1',
  WEIGHT_LOGS: 'formedge.weightLogs.v1',
  SAFETY_CHECK: 'formedge.safetyCheckDate.v1',
} as const;

export interface DailyNutritionLog {
  date: string; // YYYY-MM-DD
  checkedMeals: string[]; // e.g. ['早餐', '午餐']
  waterMl: number;
}

export interface WeightSetLog {
  id: string;
  exerciseId: string;
  exerciseName: string;
  bodyPart: BodyPart;
  weightKg: number;
  reps: number;
  estimated1RM: number;
  timestamp: number;
}

export interface MuscleRecoveryItem {
  part: 'chest' | 'back' | 'legs' | 'glutes' | 'shoulders' | 'arms' | 'core';
  label: string;
  recoveryPct: number; // 0-100 (100 = 完全恢复适合开练)
  status: 'fresh' | 'recovering' | 'fatigued';
  lastTrainedHoursAgo: number | null;
  recentSets: number;
}

const DEFAULT_PROFILE: UserBodyProfile = {
  gender: 'male',
  age: 24,
  heightCm: 175,
  weightKg: 70,
  activity: 'moderate',
  goal: 'recomp',
};

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // 静默降级，避免隐私模式崩溃
  }
}

/** Epley 公式估算 1RM */
export function calcEpley1RM(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  if (reps === 1) return Math.round(weightKg * 10) / 10;
  return Math.round(weightKg * (1 + reps / 30) * 10) / 10;
}

export const wellnessStore = {
  getBodyProfile(): UserBodyProfile {
    return { ...DEFAULT_PROFILE, ...safeRead<Partial<UserBodyProfile>>(KEYS.BODY_PROFILE, {}) };
  },

  saveBodyProfile(profile: UserBodyProfile): void {
    safeWrite(KEYS.BODY_PROFILE, profile);
  },

  getActiveDietId(): string {
    return safeRead<string>(KEYS.ACTIVE_DIET, 'fat-loss-precision');
  },

  setActiveDietId(id: string): void {
    safeWrite(KEYS.ACTIVE_DIET, id);
  },

  getTodayNutrition(): DailyNutritionLog {
    const today = todayKey();
    const saved = safeRead<DailyNutritionLog | null>(KEYS.DAILY_NUTRITION, null);
    if (!saved || saved.date !== today) {
      return { date: today, checkedMeals: [], waterMl: 0 };
    }
    return saved;
  },

  toggleMealCheck(slot: string): DailyNutritionLog {
    const cur = this.getTodayNutrition();
    const exists = cur.checkedMeals.includes(slot);
    const next: DailyNutritionLog = {
      ...cur,
      checkedMeals: exists ? cur.checkedMeals.filter((s) => s !== slot) : [...cur.checkedMeals, slot],
    };
    safeWrite(KEYS.DAILY_NUTRITION, next);
    return next;
  },

  addWater(deltaMl: number): DailyNutritionLog {
    const cur = this.getTodayNutrition();
    const next: DailyNutritionLog = {
      ...cur,
      waterMl: Math.max(0, Math.min(5000, cur.waterMl + deltaMl)),
    };
    safeWrite(KEYS.DAILY_NUTRITION, next);
    return next;
  },

  getWeightLogs(exerciseId?: string): WeightSetLog[] {
    const all = safeRead<WeightSetLog[]>(KEYS.WEIGHT_LOGS, []);
    if (!exerciseId) return all;
    return all.filter((l) => l.exerciseId === exerciseId);
  },

  addWeightLog(input: {
    exerciseId: string;
    exerciseName: string;
    bodyPart: BodyPart;
    weightKg: number;
    reps: number;
  }): WeightSetLog {
    const entry: WeightSetLog = {
      id: `wl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ...input,
      estimated1RM: calcEpley1RM(input.weightKg, input.reps),
      timestamp: Date.now(),
    };
    const all = safeRead<WeightSetLog[]>(KEYS.WEIGHT_LOGS, []);
    const next = [entry, ...all].slice(0, 300);
    safeWrite(KEYS.WEIGHT_LOGS, next);
    return entry;
  },

  getBest1RM(exerciseId: string): number {
    const logs = this.getWeightLogs(exerciseId);
    let best = 0;
    for (const l of logs) {
      if (l.estimated1RM > best) best = l.estimated1RM;
    }
    return best;
  },

  isSafetyCheckedToday(): boolean {
    return safeRead<string>(KEYS.SAFETY_CHECK, '') === todayKey();
  },

  markSafetyCheckedToday(): void {
    safeWrite(KEYS.SAFETY_CHECK, todayKey());
  },

  /**
   * 计算 7 大部位肌群恢复热力状态（结合 AI 姿态训练记录 + 负重记录，48–72h 恢复曲线）
   */
  getMuscleRecovery(): MuscleRecoveryItem[] {
    const parts: Array<{ part: MuscleRecoveryItem['part']; label: string; fullHours: number }> = [
      { part: 'chest', label: '胸部', fullHours: 60 },
      { part: 'back', label: '背部', fullHours: 60 },
      { part: 'legs', label: '腿部', fullHours: 72 },
      { part: 'glutes', label: '臀部', fullHours: 64 },
      { part: 'shoulders', label: '肩部', fullHours: 48 },
      { part: 'arms', label: '手臂', fullHours: 48 },
      { part: 'core', label: '核心', fullHours: 36 },
    ];

    const now = Date.now();
    const sessions = trainingStore.getSessions();
    const weightLogs = this.getWeightLogs();

    const partMap = new Map<string, { lastTs: number; load: number }>();

    for (const s of sessions) {
      const ex = getExercise(s.exerciseId);
      const p = ex?.bodyPart ?? 'core';
      const ts = new Date(s.endedAt || s.startedAt).getTime();
      if (!Number.isFinite(ts)) continue;
      const hrs = (now - ts) / 3600000;
      if (hrs > 96 || hrs < 0) continue;
      const cur = partMap.get(p) ?? { lastTs: 0, load: 0 };
      cur.lastTs = Math.max(cur.lastTs, ts);
      cur.load += Math.max(1, Math.round((s.totalReps || 8) / 8));
      partMap.set(p, cur);
    }

    for (const w of weightLogs) {
      const hrs = (now - w.timestamp) / 3600000;
      if (hrs > 96 || hrs < 0) continue;
      const cur = partMap.get(w.bodyPart) ?? { lastTs: 0, load: 0 };
      cur.lastTs = Math.max(cur.lastTs, w.timestamp);
      cur.load += 1;
      partMap.set(w.bodyPart, cur);
    }

    return parts.map(({ part, label, fullHours }) => {
      const info = partMap.get(part);
      if (!info || info.lastTs === 0) {
        return {
          part,
          label,
          recoveryPct: 100,
          status: 'fresh',
          lastTrainedHoursAgo: null,
          recentSets: 0,
        };
      }
      const hoursAgo = Math.max(0.1, (now - info.lastTs) / 3600000);
      const fatigueImpact = Math.min(82, 32 + info.load * 9);
      const recovered = Math.min(1, hoursAgo / fullHours);
      const pct = Math.round(Math.max(15, Math.min(100, 100 - fatigueImpact * (1 - recovered))));
      const status: MuscleRecoveryItem['status'] =
        pct >= 85 ? 'fresh' : pct >= 55 ? 'recovering' : 'fatigued';
      return {
        part,
        label,
        recoveryPct: pct,
        status,
        lastTrainedHoursAgo: Math.round(hoursAgo),
        recentSets: info.load,
      };
    });
  },
};
