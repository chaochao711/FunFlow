// src/store/eventLocalCache.ts — 事件本地缓存（IndexedDB，兼容旧 localStorage 迁移）

import type { StateStorage } from 'zustand/middleware';
import type { TaskEvent } from './useEventStore';
import { getPersistUserId, getScopedKey, scopedStorage } from './persistStorage';

export const EVENT_STORAGE_KEY = 'funflow-events-storage';

const DB_NAME = 'funflow-local';
const DB_VERSION = 1;
const KV_STORE = 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;
let idbWarned = false;

function warnIdbOnce(message: string, err: unknown) {
  if (idbWarned) return;
  idbWarned = true;
  console.warn(message, err);
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

async function getDb(): Promise<IDBDatabase> {
  if (!hasIndexedDb()) throw new Error('IndexedDB unavailable');
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(KV_STORE)) db.createObjectStore(KV_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
    });
  }
  try {
    return await dbPromise;
  } catch (err) {
    dbPromise = null;
    throw err;
  }
}

async function idbGet(key: string): Promise<string | null> {
  const db = await getDb();
  return new Promise<string | null>((resolve, reject) => {
    const tx = db.transaction(KV_STORE, 'readonly');
    const req = tx.objectStore(KV_STORE).get(key);
    req.onsuccess = () => {
      resolve(typeof req.result === 'string' ? req.result : null);
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  const db = await getDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KV_STORE, 'readwrite');
    tx.objectStore(KV_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await getDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KV_STORE, 'readwrite');
    tx.objectStore(KV_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete aborted'));
  });
}

// ========== 旧 localStorage 缓存 ==========

const LEGACY_UNSCOPED_KEY = EVENT_STORAGE_KEY;

function getLegacyEventKeys(userId: string): string[] {
  const keys = [getScopedKey(EVENT_STORAGE_KEY, userId), LEGACY_UNSCOPED_KEY];
  return [...new Set(keys)].filter(k => {
    try {
      return localStorage.getItem(k) !== null;
    } catch {
      return false;
    }
  });
}

function readLegacyRaw(userId: string): { key: string; raw: string } | null {
  for (const key of [getScopedKey(EVENT_STORAGE_KEY, userId), LEGACY_UNSCOPED_KEY]) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) return { key, raw };
    } catch {
      // ignore
    }
  }
  return null;
}

export interface LegacyEventCacheInfo {
  keys: string[];
  bytes: number;
}

/** 是否仍有旧版事件 localStorage 缓存（用于迁移后的清理提示） */
export function getLegacyEventCacheInfo(userId: string): LegacyEventCacheInfo | null {
  if (!hasIndexedDb()) return null;
  const keys = getLegacyEventKeys(userId);
  if (keys.length === 0) return null;

  let bytes = 0;
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) bytes += raw.length * 2;
    } catch {
      // ignore
    }
  }
  return { keys, bytes };
}

function extractEvents(raw: string | null): TaskEvent[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.state?.events) ? parsed.state.events : [];
  } catch {
    return [];
  }
}

// ========== 读取 / 迁移 ==========

export interface EventCacheLoadResult {
  events: TaskEvent[];
  legacyInfo: LegacyEventCacheInfo | null;
}

/**
 * 登录/切换用户时读取事件缓存：
 * 1. IDB 有数据直接用；
 * 2. IDB 没有数据 → 从旧 localStorage 迁移并写入 IDB；
 * 3. 都没有 → 返回空数组。
 * 旧 localStorage key 不会在这里自动删除，由用户确认后清理。
 */
export async function loadEventCache(userId: string): Promise<EventCacheLoadResult> {
  const storageKey = getScopedKey(EVENT_STORAGE_KEY, userId);

  try {
    const existing = await idbGet(storageKey);
    if (existing !== null) {
      return { events: extractEvents(existing), legacyInfo: getLegacyEventCacheInfo(userId) };
    }

    const legacy = readLegacyRaw(userId);
    if (legacy) {
      await idbSet(storageKey, legacy.raw);
      return { events: extractEvents(legacy.raw), legacyInfo: getLegacyEventCacheInfo(userId) };
    }

    return { events: [], legacyInfo: getLegacyEventCacheInfo(userId) };
  } catch (err) {
    // IndexedDB 不可用时退回旧 localStorage 读取，保证当前会话仍能使用
    warnIdbOnce('[event-cache] IndexedDB 读取失败，暂用旧 localStorage 缓存:', err);
    const legacy = readLegacyRaw(userId);
    return { events: extractEvents(legacy?.raw ?? null), legacyInfo: null };
  }
}

// ========== 清理旧 localStorage（调用前由 UI 获取用户确认） ==========

function backupKey(userId: string): string {
  return `${EVENT_STORAGE_KEY}-backup-${userId}`;
}

export interface LegacyCleanupResult {
  ok: boolean;
  freedBytes: number;
  error?: string;
}

export async function cleanupLegacyEventCache(userId: string): Promise<LegacyCleanupResult> {
  if (!hasIndexedDb()) {
    return { ok: false, freedBytes: 0, error: '当前浏览器不支持 IndexedDB' };
  }

  const legacyKeys = getLegacyEventKeys(userId);
  if (legacyKeys.length === 0) return { ok: true, freedBytes: 0 };

  const storageKey = getScopedKey(EVENT_STORAGE_KEY, userId);
  const legacy = readLegacyRaw(userId);

  try {
    let idbValue = await idbGet(storageKey);
    if (idbValue === null) {
      if (!legacy) {
        return { ok: false, freedBytes: 0, error: '没有可迁移的 IndexedDB 数据' };
      }
      await idbSet(storageKey, legacy.raw);
      idbValue = legacy.raw;
    }
    if (idbValue === null) {
      return { ok: false, freedBytes: 0, error: 'IndexedDB 写入未生效' };
    }

    // 删除前先把所有旧 key 内容备份到 IndexedDB
    const values: Record<string, string> = {};
    let freedBytes = 0;
    for (const key of legacyKeys) {
      try {
        const raw = localStorage.getItem(key);
        if (raw !== null) {
          values[key] = raw;
          freedBytes += raw.length * 2;
        }
      } catch {
        // ignore
      }
    }

    await idbSet(
      backupKey(userId),
      JSON.stringify({ backedUpAt: new Date().toISOString(), values })
    );

    for (const key of legacyKeys) {
      localStorage.removeItem(key);
    }

    return { ok: true, freedBytes };
  } catch (err) {
    return {
      ok: false,
      freedBytes: 0,
      error: err instanceof Error ? err.message : '清理失败',
    };
  }
}

// ========== Zustand persist 的异步存储适配器 ==========

export const eventIndexedDbStorage: StateStorage = {
  async getItem(name) {
    try {
      const key = getScopedKey(name, getPersistUserId());
      const existing = await idbGet(key);
      if (existing !== null) return existing;

      const userId = getPersistUserId();
      const legacy = userId ? readLegacyRaw(userId) : null;
      if (legacy) {
        await idbSet(key, legacy.raw);
        return legacy.raw;
      }
      return null;
    } catch (err) {
      warnIdbOnce('[event-cache] IndexedDB 读取失败，回退 localStorage:', err);
      return scopedStorage.getItem(name);
    }
  },

  async setItem(name, value) {
    try {
      await idbSet(getScopedKey(name, getPersistUserId()), value);
    } catch (err) {
      warnIdbOnce('[event-cache] IndexedDB 写入失败，回退 localStorage:', err);
      try {
        scopedStorage.setItem(name, value);
      } catch {
        // localStorage 也失败时保持内存状态，并继续依赖云端同步
      }
    }
  },

  async removeItem(name) {
    try {
      await idbDelete(getScopedKey(name, getPersistUserId()));
    } catch (err) {
      warnIdbOnce('[event-cache] IndexedDB 删除失败，回退 localStorage:', err);
      scopedStorage.removeItem(name);
    }
  },
};
