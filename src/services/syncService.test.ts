import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fromMock, selectDeletedMock, eventsInMock } = vi.hoisted(() => {
  const selectDeletedMock = vi.fn(
    (): Promise<{ data: any[]; error: null }> => Promise.resolve({ data: [], error: null }),
  );
  const ltMock = vi.fn(() => ({ select: selectDeletedMock }));
  const eqDeletedMock = vi.fn(() => ({ lt: ltMock }));
  const eqUserTaskMock = vi.fn(() => ({ eq: eqDeletedMock }));
  const tasksDeleteMock = vi.fn(() => ({ eq: eqUserTaskMock }));

  const eventsInMock = vi.fn(() => Promise.resolve({ error: null }));
  const eqUserEventMock = vi.fn(() => ({ in: eventsInMock }));
  const eventsDeleteMock = vi.fn(() => ({ eq: eqUserEventMock }));

  const fromMock = vi.fn((table: string) => {
    if (table === 'tasks') return { delete: tasksDeleteMock };
    if (table === 'task_events') return { delete: eventsDeleteMock };
    return {};
  });

  return { fromMock, selectDeletedMock, eventsInMock };
});

vi.mock('./supabase', () => ({
  supabase: { from: fromMock },
}));

import { purgeExpiredTrash } from './syncService';

describe('purgeExpiredTrash', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectDeletedMock.mockResolvedValue({ data: [], error: null });
  });

  it('删除过期任务后，按返回的 task_id 清理其全部事件', async () => {
    selectDeletedMock.mockResolvedValueOnce({
      data: [{ task_id: 't-expired' }],
      error: null,
    });

    await purgeExpiredTrash('u1');

    expect(fromMock).toHaveBeenCalledWith('tasks');
    expect(selectDeletedMock).toHaveBeenCalledWith('task_id');
    expect(fromMock).toHaveBeenCalledWith('task_events');
    expect(eventsInMock).toHaveBeenCalledWith('task_id', ['t-expired']);
  });

  it('没有过期任务时不删除事件', async () => {
    await purgeExpiredTrash('u1');

    expect(eventsInMock).not.toHaveBeenCalled();
  });
});
