import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EVENT_STORAGE_KEY,
  eventIndexedDbStorage,
  loadEventCache,
  cleanupLegacyEventCache,
} from './eventLocalCache';
import { setPersistUserId } from './persistStorage';
import { useEventStore, type TaskEvent } from './useEventStore';

const event: TaskEvent = {
  id: 'e1',
  taskId: 't1',
  type: 'note',
  content: '事件内容',
  timestamp: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  userId: 'u1',
  updatedAt: '2026-01-01T00:00:00.000Z',
  order: 0,
  deleted: false,
};

function persistedRaw(events: TaskEvent[] = [event]) {
  return JSON.stringify({ state: { events }, version: 0 });
}

function openKv(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('funflow-local', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readKv(key: string): Promise<string | null> {
  const db = await openKv();
  return new Promise((resolve, reject) => {
    const req = db.transaction('kv', 'readonly').objectStore('kv').get(key);
    req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
    req.onerror = () => reject(req.error);
  });
}

async function clearKv(): Promise<void> {
  const db = await openKv();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

describe('eventLocalCache', () => {
  beforeEach(async () => {
    localStorage.clear();
    setPersistUserId(null);
    await clearKv();
  });

  it('把旧 localStorage 事件缓存迁入 IndexedDB，不自动删除旧 key', async () => {
    localStorage.setItem(`${EVENT_STORAGE_KEY}-u1`, persistedRaw());

    const result = await loadEventCache('u1');

    expect(result.events.map(e => e.id)).toEqual(['e1']);
    expect(result.legacyInfo?.keys).toContain(`${EVENT_STORAGE_KEY}-u1`);
    expect(localStorage.getItem(`${EVENT_STORAGE_KEY}-u1`)).not.toBeNull();
    expect(await readKv(`${EVENT_STORAGE_KEY}-u1`)).toBe(persistedRaw());
  });

  it('IndexedDB 已有缓存时直接读取，不重复写旧缓存', async () => {
    localStorage.setItem(`${EVENT_STORAGE_KEY}-u1`, persistedRaw());
    await loadEventCache('u1'); // 首次读取，迁入 e1
    localStorage.setItem(
      `${EVENT_STORAGE_KEY}-u1`,
      persistedRaw([{ ...event, id: 'legacy' }])
    );

    const result = await loadEventCache('u1');

    expect(result.events.map(e => e.id)).toEqual(['e1']);
  });

  it('清理旧 localStorage 前先备份到 IndexedDB，再删除旧 key', async () => {
    localStorage.setItem(`${EVENT_STORAGE_KEY}-u1`, persistedRaw());
    localStorage.setItem(EVENT_STORAGE_KEY, persistedRaw([{ ...event, id: 'unscoped' }]));
    await loadEventCache('u1');

    const result = await cleanupLegacyEventCache('u1');

    expect(result.ok).toBe(true);
    expect(result.freedBytes).toBeGreaterThan(0);
    expect(localStorage.getItem(`${EVENT_STORAGE_KEY}-u1`)).toBeNull();
    expect(localStorage.getItem(EVENT_STORAGE_KEY)).toBeNull();

    const backup = await readKv(`${EVENT_STORAGE_KEY}-backup-u1`);
    expect(backup).not.toBeNull();
    const parsed = JSON.parse(backup!);
    expect(parsed.values[`${EVENT_STORAGE_KEY}-u1`]).toBe(persistedRaw());
    expect(parsed.values[EVENT_STORAGE_KEY]).toBe(persistedRaw([{ ...event, id: 'unscoped' }]));
  });

  it('异步存储适配器按用户隔离写入和读取', async () => {
    setPersistUserId('u1');
    await eventIndexedDbStorage.setItem(EVENT_STORAGE_KEY, persistedRaw());

    expect(await eventIndexedDbStorage.getItem(EVENT_STORAGE_KEY)).toBe(persistedRaw());

    setPersistUserId('u2');
    expect(await eventIndexedDbStorage.getItem(EVENT_STORAGE_KEY)).toBeNull();
  });

  it('useEventStore 的状态变更会写入 IndexedDB', async () => {
    setPersistUserId('u1');
    useEventStore.getState().setEvents([event]);

    await vi.waitFor(async () => {
      const raw = await eventIndexedDbStorage.getItem(EVENT_STORAGE_KEY);
      expect(raw).toContain('"id":"e1"');
    });
  });
});
