// src/store/useSyncStore.ts — 同步脏标记（不持久化，仅运行时跟踪哪些数据需要同步）

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { scopedStorage } from './persistStorage';

interface SyncStore {
  dirtyTaskIds: string[];
  dirtyTagIds: string[];
  dirtyPersonIds: string[];
  dirtyEventIds: string[];
  /** 已明确删除、等待从云端删除的事件 id（不能靠“本地不存在”推断，否则本地缓存缺失会误删云端事件） */
  deletedEventIds: string[];
  markTaskDirty: (id: string) => void;
  markTagDirty: (id: string) => void;
  markPersonDirty: (id: string) => void;
  markEventDirty: (id: string) => void;
  markEventDeleted: (id: string) => void;
  markEventsDeleted: (ids: string[]) => void;
  clearDirtyTasks: () => void;
  clearDirtyTags: () => void;
  clearDirtyPeople: () => void;
  clearDirtyEvents: () => void;
  clearDeletedEvents: () => void;
  /** 清理已无法再上传的脏事件标记（旧版本遗留），只保留仍然存在于事件列表中的 id */
  pruneDirtyEventIds: (validIds: string[]) => void;
  markTasksDirty: (ids: string[]) => void;
  markTagsDirty: (ids: string[]) => void;
  markPeopleDirty: (ids: string[]) => void;
  markEventsDirty: (ids: string[]) => void;
}

export const useSyncStore = create<SyncStore>()(
  persist(
    (set) => ({
      dirtyTaskIds: [],
      dirtyTagIds: [],
      dirtyPersonIds: [],
      dirtyEventIds: [],
      deletedEventIds: [],

      markTaskDirty: (id) =>
        set((s) => s.dirtyTaskIds.includes(id) ? s : { dirtyTaskIds: [...s.dirtyTaskIds, id] }),

      markTagDirty: (id) =>
        set((s) => s.dirtyTagIds.includes(id) ? s : { dirtyTagIds: [...s.dirtyTagIds, id] }),

      markPersonDirty: (id) =>
        set((s) => s.dirtyPersonIds.includes(id) ? s : { dirtyPersonIds: [...s.dirtyPersonIds, id] }),

      markEventDirty: (id) =>
        set((s) => {
          if (s.deletedEventIds.includes(id)) return s;
          return s.dirtyEventIds.includes(id) ? s : { dirtyEventIds: [...s.dirtyEventIds, id] };
        }),

      markEventDeleted: (id) =>
        set((s) => {
          const dirtyEventIds = s.dirtyEventIds.includes(id)
            ? s.dirtyEventIds.filter(x => x !== id)
            : s.dirtyEventIds;
          const deletedEventIds = s.deletedEventIds.includes(id)
            ? s.deletedEventIds
            : [...s.deletedEventIds, id];
          if (dirtyEventIds === s.dirtyEventIds && deletedEventIds === s.deletedEventIds) return s;
          return { dirtyEventIds, deletedEventIds };
        }),

      markEventsDeleted: (ids) =>
        set((s) => {
          const idSet = new Set(ids);
          const dirtyEventIds = s.dirtyEventIds.filter(id => !idSet.has(id));
          const deletedSet = new Set(s.deletedEventIds);
          let changed = dirtyEventIds.length !== s.dirtyEventIds.length;
          ids.forEach(id => {
            if (!deletedSet.has(id)) {
              deletedSet.add(id);
              changed = true;
            }
          });
          if (!changed) return s;
          return { dirtyEventIds, deletedEventIds: Array.from(deletedSet) };
        }),

      markTasksDirty: (ids) =>
        set((s) => {
          const newSet = new Set(s.dirtyTaskIds);
          ids.forEach((id) => newSet.add(id));
          const arr = Array.from(newSet);
          return arr.length === s.dirtyTaskIds.length ? s : { dirtyTaskIds: arr };
        }),

      markEventsDirty: (ids) =>
        set((s) => {
          const newSet = new Set(s.dirtyEventIds);
          ids.forEach((id) => {
            if (!s.deletedEventIds.includes(id)) newSet.add(id);
          });
          const arr = Array.from(newSet);
          return arr.length === s.dirtyEventIds.length ? s : { dirtyEventIds: arr };
        }),

      markTagsDirty: (ids) =>
        set((s) => {
          const newSet = new Set(s.dirtyTagIds);
          ids.forEach((id) => newSet.add(id));
          const arr = Array.from(newSet);
          return arr.length === s.dirtyTagIds.length ? s : { dirtyTagIds: arr };
        }),

      markPeopleDirty: (ids) =>
        set((s) => {
          const newSet = new Set(s.dirtyPersonIds);
          ids.forEach((id) => newSet.add(id));
          const arr = Array.from(newSet);
          return arr.length === s.dirtyPersonIds.length ? s : { dirtyPersonIds: arr };
        }),

      clearDirtyTasks: () => set({ dirtyTaskIds: [] }),
      clearDirtyTags: () => set({ dirtyTagIds: [] }),
      clearDirtyPeople: () => set({ dirtyPersonIds: [] }),
      clearDirtyEvents: () => set({ dirtyEventIds: [] }),
      clearDeletedEvents: () => set({ deletedEventIds: [] }),

      pruneDirtyEventIds: (validIds) =>
        set((s) => {
          const valid = new Set(validIds);
          const dirtyEventIds = s.dirtyEventIds.filter(id => valid.has(id));
          return dirtyEventIds.length === s.dirtyEventIds.length ? s : { dirtyEventIds };
        }),
    }),
    {
      name: 'funflow-sync',
      storage: createJSONStorage(() => scopedStorage),
    }
  )
);
