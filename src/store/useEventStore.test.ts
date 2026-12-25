import { beforeEach, describe, expect, it } from 'vitest';
import { useEventStore, type TaskEvent } from './useEventStore';
import { useSyncStore } from './useSyncStore';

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

describe('useEventStore 生命周期', () => {
  beforeEach(() => {
    useEventStore.setState({ events: [] });
    useSyncStore.setState({ dirtyEventIds: [], deletedEventIds: [] });
  });

  it('deleteEvent 改为软删除，不再从存储中移除', () => {
    useEventStore.setState({ events: [makeEvent()] });

    useEventStore.getState().deleteEvent('e1');

    const event = useEventStore.getState().events[0];
    expect(event.deleted).toBe(true);
    expect(event.deletedAt).toBeDefined();
    expect(event.metadata?.deletedBy).toBe('event');
    expect(useEventStore.getState().getEventsByTask('t1')).toHaveLength(0);
    expect(useEventStore.getState().getAllEvents()).toHaveLength(0);
    expect(useSyncStore.getState().dirtyEventIds).toContain('e1');
    expect(useSyncStore.getState().deletedEventIds).not.toContain('e1');
  });

  it('restoreEvent 清空删除状态并恢复显示', () => {
    useEventStore.setState({
      events: [makeEvent({ deleted: true, deletedAt: '2026-01-02T00:00:00.000Z', metadata: { deletedBy: 'event', keep: true } })],
    });

    useEventStore.getState().restoreEvent('e1');

    const event = useEventStore.getState().events[0];
    expect(event.deleted).toBe(false);
    expect(event.deletedAt).toBeUndefined();
    expect(event.metadata).toEqual({ keep: true });
    expect(useEventStore.getState().getEventsByTask('t1').map(e => e.id)).toEqual(['e1']);
  });

  it('deleteEventsByTask 只级联未删除事件，restoreEventsByTask 只恢复级联删除事件', () => {
    useEventStore.setState({
      events: [
        makeEvent({ id: 'e1', taskId: 't1' }),
        makeEvent({ id: 'e2', taskId: 't1', deleted: true, deletedAt: '2026-01-02T00:00:00.000Z', metadata: { deletedBy: 'event' } }),
        makeEvent({ id: 'e3', taskId: 't2' }),
      ],
    });

    useEventStore.getState().deleteEventsByTask('t1');

    let events = useEventStore.getState().events;
    expect(events.find(e => e.id === 'e1')?.deleted).toBe(true);
    expect(events.find(e => e.id === 'e1')?.metadata?.deletedBy).toBe('task');
    expect(events.find(e => e.id === 'e2')?.metadata?.deletedBy).toBe('event');
    expect(events.find(e => e.id === 'e3')?.deleted).toBe(false);

    useEventStore.getState().restoreEventsByTask('t1');

    events = useEventStore.getState().events;
    expect(events.find(e => e.id === 'e1')?.deleted).toBe(false);
    expect(events.find(e => e.id === 'e2')?.deleted).toBe(true);
    expect(events.find(e => e.id === 'e2')?.metadata?.deletedBy).toBe('event');
  });

  it('permanentlyDeleteEvent 只允许删除历史事件，并登记云端删除', () => {
    useEventStore.setState({
      events: [
        makeEvent({ id: 'e-history', deleted: true, deletedAt: '2026-01-02T00:00:00.000Z' }),
        makeEvent({ id: 'e-active' }),
      ],
    });

    // 活动事件不能被彻底删除
    useEventStore.getState().permanentlyDeleteEvent('e-active');
    expect(useEventStore.getState().events.map(e => e.id)).toEqual(['e-history', 'e-active']);

    useEventStore.getState().permanentlyDeleteEvent('e-history');

    expect(useEventStore.getState().events.map(e => e.id)).toEqual(['e-active']);
    expect(useSyncStore.getState().deletedEventIds).toContain('e-history');
    expect(useSyncStore.getState().dirtyEventIds).not.toContain('e-history');
  });
});
