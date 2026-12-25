import { beforeEach, describe, expect, it } from 'vitest';
import { useSyncStore } from './useSyncStore';

describe('useSyncStore 事件删除标记', () => {
  beforeEach(() => {
    useSyncStore.setState({ dirtyEventIds: [], deletedEventIds: [] });
  });

  it('markEventDeleted 登记删除并移除脏标记', () => {
    useSyncStore.setState({ dirtyEventIds: ['e1', 'e2'] });

    useSyncStore.getState().markEventDeleted('e1');

    expect(useSyncStore.getState().dirtyEventIds).toEqual(['e2']);
    expect(useSyncStore.getState().deletedEventIds).toEqual(['e1']);
  });

  it('markEventsDeleted 批量登记删除并去重', () => {
    useSyncStore.setState({ dirtyEventIds: ['e1', 'e2', 'e3'], deletedEventIds: ['e2'] });

    useSyncStore.getState().markEventsDeleted(['e1', 'e2']);

    expect(useSyncStore.getState().dirtyEventIds).toEqual(['e3']);
    expect(useSyncStore.getState().deletedEventIds).toEqual(['e2', 'e1']);
  });

  it('待删除事件不会被重新标记为脏', () => {
    useSyncStore.setState({ deletedEventIds: ['e1'] });

    useSyncStore.getState().markEventDirty('e1');
    useSyncStore.getState().markEventsDirty(['e1', 'e2']);

    expect(useSyncStore.getState().dirtyEventIds).toEqual(['e2']);
  });

  it('pruneDirtyEventIds 只保留仍然存在的事件 id', () => {
    useSyncStore.setState({ dirtyEventIds: ['e1', 'e-lost', 'e2'] });

    useSyncStore.getState().pruneDirtyEventIds(['e1', 'e2']);

    expect(useSyncStore.getState().dirtyEventIds).toEqual(['e1', 'e2']);
  });
});
