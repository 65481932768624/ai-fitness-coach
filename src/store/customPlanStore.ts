/**
 * customPlanStore —— 用户自建训练计划的持久化。
 *
 * 与内置计划（trainingPlans.ts 的常数）分开：内置计划只读、随版本更新；
 * 自建计划归用户所有，存在本机浏览器，可增删改。
 *
 * 存储失败会通过 utils/storage 的订阅通道提示用户，不静默丢失。
 */

import { STORAGE_CUSTOM_PLANS_KEY } from '../constants/config';
import type { ExerciseId } from '../types/exercise';
import { readJSON, writeJSON } from '../utils/storage';

/** 自建计划里的一个动作 */
export interface CustomPlanItem {
  /** 行内唯一 id（同一动作可重复添加，如两组不同次数） */
  rowId: string;
  /** 产品动作 ID */
  exerciseId: ExerciseId;
  /** 组数 */
  sets: number;
  /** 次数或时长描述 */
  reps: string;
}

/** 自建计划 */
export interface CustomPlan {
  id: string;
  name: string;
  /** 备注/目标 */
  note: string;
  items: CustomPlanItem[];
  /** 创建时间 ISO */
  createdAt: string;
  /** 更新时间 ISO */
  updatedAt: string;
}

const MAX_PLANS = 30;
const MAX_ROWS = 40;

/** 生成行 id */
export function makeRowId(): string {
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 生成计划 id */
function makePlanId(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 新建一个空计划 */
export function createEmptyPlan(name = '我的训练计划'): CustomPlan {
  const now = new Date().toISOString();
  return { id: makePlanId(), name, note: '', items: [], createdAt: now, updatedAt: now };
}

/** 动作是否合法（组数在 1–12、有 exerciseId） */
export function isValidItem(item: CustomPlanItem): boolean {
  return (
    typeof item.exerciseId === 'string' &&
    item.exerciseId.length > 0 &&
    Number.isFinite(item.sets) &&
    item.sets >= 1 &&
    item.sets <= 12
  );
}

/** 把任意外部数据收敛成合法计划（防止旧版本/手改存储导致渲染崩） */
export function sanitizePlan(raw: unknown): CustomPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<CustomPlan>;
  if (typeof o.id !== 'string' || typeof o.name !== 'string') return null;
  const items = Array.isArray(o.items)
    ? o.items
        .filter((x): x is CustomPlanItem => !!x && typeof x === 'object')
        .map((x) => ({
          rowId: typeof x.rowId === 'string' ? x.rowId : makeRowId(),
          exerciseId: String(x.exerciseId ?? ''),
          sets: Math.min(12, Math.max(1, Math.round(Number(x.sets) || 3))),
          reps: typeof x.reps === 'string' && x.reps.trim() ? x.reps.trim().slice(0, 16) : '10',
        }))
        .filter((x) => x.exerciseId.length > 0)
        .slice(0, MAX_ROWS)
    : [];
  return {
    id: o.id,
    name: o.name.trim().slice(0, 40) || '未命名计划',
    note: typeof o.note === 'string' ? o.note.slice(0, 120) : '',
    items,
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : new Date().toISOString(),
  };
}

/** 读取全部自建计划（按更新时间倒序） */
export function loadCustomPlans(): CustomPlan[] {
  const raw = readJSON<unknown[]>(STORAGE_CUSTOM_PLANS_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .map(sanitizePlan)
    .filter((x): x is CustomPlan => x !== null)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

/** 保存全部（内部用） */
function saveAll(plans: CustomPlan[]): boolean {
  const trimmed = plans.slice(0, MAX_PLANS);
  return writeJSON(STORAGE_CUSTOM_PLANS_KEY, trimmed);
}

/** 新增或更新一个计划；返回最新列表 */
export function upsertCustomPlan(plan: CustomPlan): CustomPlan[] {
  const others = loadCustomPlans().filter((p) => p.id !== plan.id);
  const next = [{ ...plan, updatedAt: new Date().toISOString() }, ...others];
  saveAll(next);
  return loadCustomPlans();
}

/** 删除一个计划 */
export function removeCustomPlan(id: string): CustomPlan[] {
  const next = loadCustomPlans().filter((p) => p.id !== id);
  saveAll(next);
  return loadCustomPlans();
}

/** 计划总组数 */
export function totalSets(plan: CustomPlan): number {
  return plan.items.reduce((s, it) => s + it.sets, 0);
}

/** 按部位归组，用于统计展示 */
export function countByBodyPart(
  plan: CustomPlan,
  partOf: (id: string) => string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of plan.items) {
    const p = partOf(it.exerciseId);
    out[p] = (out[p] ?? 0) + it.sets;
  }
  return out;
}
