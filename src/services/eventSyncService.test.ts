import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fromMock, deleteEqMock, deleteEventIdEqMock, upsertMock, selectEqMock } = vi.hoisted(() => {
  const deleteEventIdEq = vi.fn(() => Promise.resolve({ error: null }));
  const deleteEq = vi.fn(() => ({ eq: deleteEventIdEq }));
  const del = vi.fn(() => ({ eq: deleteEq }));
  const upsert = vi.fn(() => Promise.resolve({ error: null }));
  const selectEq = vi.fn(
    (_column: string, _value: string): Promise<{ data: any[]; error: null }> =>
      Promise.resolve({ data: [], error: null }),
  );
  const select = vi.fn(() => ({ eq: selectEq }));
  const from = vi.fn(() => ({ delete: del, upsert, select }));
  return {
    fromMock: from,
    deleteEqMock: deleteEq,
    deleteEventIdEqMock: deleteEventIdEq,
    upsertMock: upsert,
    selectEqMock: selectEq,
  };
});

vi.mock('./supabase', () => ({
  supabase: { from: fromMock },
}));

import { syncEventsToCloud, loadEventsFromCloud, dbEventToApp } from './eventSyncService';
import { useSyncStore } from '../store/useSyncStore';
import type { TaskEvent } from '../store/useEventStore';

const event: TaskEvent = {
  id: 'e1',
  taskId: 't1',
  type: 'note',
  content: 'hello',
  timestamp: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  userId: 'u1',
  updatedAt: '2026-01-01T00:00:00.000Z',
  order: 0,
};

describe('syncEventsToCloud', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSyncStore.setState({ dirtyEventIds: [], deletedEventIds: [] });
  });

  it('本地事件列表暂时缺少某条脏事件时，不会删除云端事件', async () => {
    useSyncStore.setState({ dirtyEventIds: ['e-lost'] });

    await syncEventsToCloud('u1', []);

    expect(fromMock).not.toHaveBeenCalled();
    expect(useSyncStore.getState().dirtyEventIds).toEqual(['e-lost']);
  });

  it('只有显式登记删除的事件才从云端删除，并在成功后清除标记', async () => {
    useSyncStore.setState({ deletedEventIds: ['e-del'] });

    await syncEventsToCloud('u1', []);

    expect(fromMock).toHaveBeenCalledWith('task_events');
    expect(deleteEqMock).toHaveBeenCalledWith('user_id', 'u1');
    expect(deleteEventIdEqMock).toHaveBeenCalledWith('event_id', 'e-del');
    expect(useSyncStore.getState().deletedEventIds).toEqual([]);
  });

  it('标脏事件正常 upsert，成功后清除脏标记', async () => {
    useSyncStore.setState({ dirtyEventIds: ['e1'] });

    await syncEventsToCloud('u1', [event]);

    expect(upsertMock).toHaveBeenCalledOnce();
    expect(useSyncStore.getState().dirtyEventIds).toEqual([]);
    expect(useSyncStore.getState().deletedEventIds).toEqual([]);
  });

  it('已登记删除的事件不会被 upsert 复活', async () => {
    useSyncStore.setState({ dirtyEventIds: ['e1'], deletedEventIds: ['e1'] });

    await syncEventsToCloud('u1', [event]);

    expect(upsertMock).not.toHaveBeenCalled();
    expect(useSyncStore.getState().deletedEventIds).toEqual([]);
    expect(useSyncStore.getState().dirtyEventIds).toEqual([]);
  });

  it('软删除事件通过 upsert 同步 deleted/deleted_at', async () => {
    const deletedEvent: TaskEvent = {
      ...event,
      deleted: true,
      deletedAt: '2026-01-02T00:00:00.000Z',
    };
    useSyncStore.setState({ dirtyEventIds: ['e1'] });

    await syncEventsToCloud('u1', [deletedEvent]);

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        deleted: true,
        deleted_at: '2026-01-02T00:00:00.000Z',
      }),
      { onConflict: 'user_id, event_id' }
    );
  });

  it('dbEventToApp 映射 deleted/deletedAt，旧数据默认未删除', () => {
    const oldRow = {
      event_id: 'e1', task_id: 't1', type: 'note', content: 'x',
      timestamp: '2026-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z',
      user_id: 'u1', updated_at: '2026-01-01T00:00:00.000Z', event_order: 0,
    };
    const row = {
      ...oldRow,
      deleted: true,
      deleted_at: '2026-01-02T00:00:00.000Z',
    };

    expect(dbEventToApp(oldRow).deleted).toBe(false);
    expect(dbEventToApp(row).deleted).toBe(true);
    expect(dbEventToApp(row).deletedAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('loadEventsFromCloud 保留已删除事件，供回收站展示', async () => {
    selectEqMock.mockResolvedValueOnce({
      error: null,
      data: [{
        event_id: 'e-del', task_id: 't1', type: 'note', content: 'x',
        timestamp: '2026-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z',
        user_id: 'u1', updated_at: '2026-01-02T00:00:00.000Z', event_order: 0,
        deleted: true, deleted_at: '2026-01-02T00:00:00.000Z',
      }],
    });

    const events = await loadEventsFromCloud('u1');

    expect(selectEqMock).toHaveBeenCalledWith('user_id', 'u1');
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe('e-del');
    expect(events[0].deleted).toBe(true);
  });
});
