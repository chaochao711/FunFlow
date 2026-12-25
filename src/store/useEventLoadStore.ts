import { create } from 'zustand';

export type EventsLoadStatus = 'loading' | 'ready' | 'error';

interface EventLoadStore {
  status: EventsLoadStatus;
  setStatus: (status: EventsLoadStatus) => void;
}

/**
 * 事件初始加载状态（不持久化）。
 * 单独放一个 store，避免设置“加载中”时触发事件 store 的持久化写入，
 * 把还没读取的 IndexedDB 缓存覆盖成空数组。
 */
export const useEventLoadStore = create<EventLoadStore>()((set) => ({
  status: 'loading',
  setStatus: (status) => set({ status }),
}));
