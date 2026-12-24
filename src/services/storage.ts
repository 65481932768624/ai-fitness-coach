/**
 * storage —— IndexedDB 持久化层。
 *
 * ============ 为什么不用 localStorage ============
 *
 * localStorage 有三个硬伤：
 * 1. **容量只有 5MB**，存不下训练历史（每次训练几百条记录）
 * 2. **同步阻塞**，写大对象会卡住主线程，训练中掉帧
 * 3. **只能存字符串**，每次读写都要 JSON 序列化/反序列化
 *
 * IndexedDB 都解决了，而且能存结构化数据、支持索引查询。
 *
 * ============ 存什么 ============
 *
 * 三个 store：
 * 1. `sessions`  训练会话记录（时间、动作、评分、违规明细）
 * 2. `profiles`  个人校准档案（按动作+侧别）
 * 3. `settings`  用户偏好（音量、语速、是否自校准等）
 *
 * ============ 设计原则 ============
 *
 * - **全异步**，不阻塞渲染
 * - **失败降级**：IndexedDB 不可用时（隐私模式）自动退回内存，
 *   功能不崩，只是重启后数据丢失
 * - **版本迁移**：schema 变更时按版本号升级，不清空用户数据
 */

import type { CalibrationProfile } from '../engine/calibrationEngine';

/** 一次训练的会话记录 */
export interface SessionRecord {
  /** 主键，用时间戳 + 动作 id 保证唯一 */
  id: string;
  /** 动作 id */
  exerciseId: string;
  /** 动作中文名 */
  exerciseName: string;
  /** 开始时间（ms） */
  startedAt: number;
  /** 结束时间（ms） */
  endedAt: number;
  /** 总次数 */
  totalReps: number;
  /** 平均分 */
  averageScore: number;
  /** 通过的次数 */
  passedReps: number;
  /** 违规统计：规则 id → 次数 */
  violations: Record<string, number>;
  /** 主要问题分类 */
  dominantCategory: string | null;
  /** 训练时长（ms） */
  durationMs: number;
}

/** 用户偏好 */
export interface UserSettings {
  /** 语音音量 0-1 */
  volume: number;
  /** 语速 */
  rate: number;
  /** 是否启用语音 */
  speechEnabled: boolean;
  /** 是否启用自校准 */
  calibrationEnabled: boolean;
  /** 是否启用摇晃检测 */
  swayDetectionEnabled: boolean;
}

const DB_NAME = 'fitness-coach';
const DB_VERSION = 1;
const STORE_SESSIONS = 'sessions';
const STORE_PROFILES = 'profiles';
const STORE_SETTINGS = 'settings';

const DEFAULT_SETTINGS: UserSettings = {
  volume: 0.9,
  rate: 1.0,
  speechEnabled: true,
  calibrationEnabled: true,
  swayDetectionEnabled: true,
};

/**
 * 简易 IndexedDB 封装。
 *
 * 内存降级：如果 open 失败（隐私模式、配额满），
 * 自动用 Map 代替，接口不变。
 */
class Storage {
  private db: IDBDatabase | null = null;
  private memoryFallback = false;
  private memSessions = new Map<string, SessionRecord>();
  private memProfiles = new Map<string, CalibrationProfile>();
  private memSettings: UserSettings | null = null;
  private initPromise: Promise<void> | null = null;

  /** 初始化（幂等，重复调用返回同一个 Promise） */
  init(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = new Promise<void>((resolve) => {
      if (typeof indexedDB === 'undefined') {
        this.memoryFallback = true;
        resolve();
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          const store = db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
          // 按时间索引，用于「最近训练」查询
          store.createIndex('startedAt', 'startedAt', { unique: false });
          store.createIndex('exerciseId', 'exerciseId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_PROFILES)) {
          db.createObjectStore(STORE_PROFILES, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        this.db = req.result;
        resolve();
      };
      req.onerror = () => {
        // 打不开就降级到内存，不影响功能
        console.warn('[storage] IndexedDB 不可用，降级为内存存储');
        this.memoryFallback = true;
        resolve();
      };
    });
    return this.initPromise;
  }

  /** 保存一次训练会话 */
  async saveSession(record: SessionRecord): Promise<void> {
    await this.init();
    if (this.memoryFallback || !this.db) {
      this.memSessions.set(record.id, record);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(STORE_SESSIONS, 'readwrite');
      tx.objectStore(STORE_SESSIONS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /** 读取最近的训练会话（按时间倒序） */
  async getRecentSessions(limit = 20): Promise<SessionRecord[]> {
    await this.init();
    if (this.memoryFallback || !this.db) {
      return [...this.memSessions.values()]
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, limit);
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(STORE_SESSIONS, 'readonly');
      const store = tx.objectStore(STORE_SESSIONS);
      const index = store.index('startedAt');
      const out: SessionRecord[] = [];
      const req = index.openCursor(null, 'prev');
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor && out.length < limit) {
          out.push(cursor.value as SessionRecord);
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }

  /** 读取某个动作的所有历史 */
  async getSessionsByExercise(exerciseId: string): Promise<SessionRecord[]> {
    await this.init();
    if (this.memoryFallback || !this.db) {
      return [...this.memSessions.values()].filter((s) => s.exerciseId === exerciseId);
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(STORE_SESSIONS, 'readonly');
      const index = tx.objectStore(STORE_SESSIONS).index('exerciseId');
      const req = index.getAll(exerciseId);
      req.onsuccess = () => resolve(req.result as SessionRecord[]);
      req.onerror = () => reject(req.error);
    });
  }

  /** 保存校准档案（key = exerciseId:side） */
  async saveProfile(profile: CalibrationProfile): Promise<void> {
    await this.init();
    const key = `${profile.exerciseId}:${profile.side}`;
    if (this.memoryFallback || !this.db) {
      this.memProfiles.set(key, profile);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(STORE_PROFILES, 'readwrite');
      tx.objectStore(STORE_PROFILES).put({ key, ...profile });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /** 读取校准档案 */
  async getProfile(exerciseId: string, side: 'left' | 'right'): Promise<CalibrationProfile | null> {
    await this.init();
    const key = `${exerciseId}:${side}`;
    if (this.memoryFallback || !this.db) {
      return this.memProfiles.get(key) ?? null;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(STORE_PROFILES, 'readonly');
      const req = tx.objectStore(STORE_PROFILES).get(key);
      req.onsuccess = () => {
        const v = req.result;
        if (!v) {
          resolve(null);
          return;
        }
        const { key: _k, ...profile } = v;
        resolve(profile as CalibrationProfile);
      };
      req.onerror = () => reject(req.error);
    });
  }

  /** 删除指定动作的校准档案（用于点击「恢复标准」时同步清理 IndexedDB 旧档） */
  async deleteProfile(exerciseId: string, side: 'left' | 'right'): Promise<void> {
    await this.init();
    const key = `${exerciseId}:${side}`;
    if (this.memoryFallback || !this.db) {
      this.memProfiles.delete(key);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(STORE_PROFILES, 'readwrite');
      tx.objectStore(STORE_PROFILES).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /** 保存用户偏好 */
  async saveSettings(settings: UserSettings): Promise<void> {
    await this.init();
    if (this.memoryFallback || !this.db) {
      this.memSettings = settings;
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(STORE_SETTINGS, 'readwrite');
      tx.objectStore(STORE_SETTINGS).put({ key: 'user', ...settings });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /** 读取用户偏好（没有则返回默认值） */
  async getSettings(): Promise<UserSettings> {
    await this.init();
    if (this.memoryFallback || !this.db) {
      return this.memSettings ?? { ...DEFAULT_SETTINGS };
    }
    return new Promise((resolve) => {
      const tx = this.db!.transaction(STORE_SETTINGS, 'readonly');
      const req = tx.objectStore(STORE_SETTINGS).get('user');
      req.onsuccess = () => {
        const v = req.result;
        if (!v) {
          resolve({ ...DEFAULT_SETTINGS });
          return;
        }
        const { key: _k, ...rest } = v;
        resolve({ ...DEFAULT_SETTINGS, ...rest } as UserSettings);
      };
      req.onerror = () => resolve({ ...DEFAULT_SETTINGS });
    });
  }

  /** 清空所有数据（用于「重置」功能） */
  async clearAll(): Promise<void> {
    await this.init();
    this.memSessions.clear();
    this.memProfiles.clear();
    this.memSettings = null;
    if (this.memoryFallback || !this.db) {
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(
        [STORE_SESSIONS, STORE_PROFILES, STORE_SETTINGS],
        'readwrite',
      );
      tx.objectStore(STORE_SESSIONS).clear();
      tx.objectStore(STORE_PROFILES).clear();
      tx.objectStore(STORE_SETTINGS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /** 是否在用内存降级（调试用） */
  isMemoryFallback(): boolean {
    return this.memoryFallback;
  }
}

/** 全局单例 */
export const storage = new Storage();

/** 生成会话 id */
export function makeSessionId(exerciseId: string): string {
  return `${exerciseId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
