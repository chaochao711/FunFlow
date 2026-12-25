import { describe, expect, it } from 'vitest';
import type { TaskEvent } from '../store/useEventStore';
import { getTaskEventHistory } from './eventLifecycle';

function makeEvent(overrides: Partial<TaskEvent> = {}): TaskEvent {
  return {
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
    ...overrides,
  };
}

describe('getTaskEventHistory', () => {
  it('只返回该任务下已删除的事件，并按删除时间倒序', () => {
    const events = [
      makeEvent({ id: 'e1', deleted: true, deletedAt: '2026-01-02T00:00:00.000Z' }),
      makeEvent({ id: 'e2', deleted: true, deletedAt: '2026-01-03T00:00:00.000Z' }),
      makeEvent({ id: 'e3' }),
      makeEvent({ id: 'e4', taskId: 't2', deleted: true, deletedAt: '2026-01-04T00:00:00.000Z' }),
    ];

    expect(getTaskEventHistory(events, 't1').map(e => e.id)).toEqual(['e2', 'e1']);
  });

  it('没有历史事件时返回空数组', () => {
    expect(getTaskEventHistory([makeEvent()], 't1')).toEqual([]);
  });
});
