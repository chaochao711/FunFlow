// src/store/useEventStore.ts — 事件/节点状态管理（支持自定义排序）

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { useSyncStore } from './useSyncStore';
import { EVENT_STORAGE_KEY, eventIndexedDbStorage } from './eventLocalCache';

export interface TaskEvent {
  id: string;
  taskId: string;           // 关联任务
  type: 'completion' | 'idea' | 'note' | 'milestone';
  content: string;          // 事件内容
  timestamp: string;        // 事件时间（等于 createdAt，不再支持自选）
  createdAt: string;        // 创建时间（自动，也是事件的显示时间）
  userId: string;           // 所属用户
  // 完成节点（completion 类型专属）
  completed?: boolean;      // 是否完成
  completedAt?: string;     // 完成时间
  estimatedTime?: string;   // 预计完成时间（仅 completion 类型可选）
  // 编辑
  updatedAt: string;        // 最后编辑时间
  // 排序
  order: number;            // 全局排序，越小越靠前
  // 软删除（与任务一致：先移入回收站，7 天后清理）
  deleted?: boolean;
  deletedAt?: string;
  // 扩展字段
  metadata?: Record<string, any>;
}

/** 事件是否随所属任务一起被删除（任务恢复时需要按这个标记恢复） */
export function isEventDeletedByTask(event: TaskEvent): boolean {
  return event.deleted === true && event.metadata?.deletedBy === 'task';
}

/** 去掉 metadata 中的删除来源标记 */
function withoutDeletedBy(metadata: TaskEvent['metadata']): TaskEvent['metadata'] {
  if (!metadata) return undefined;
  const rest = { ...metadata };
  delete rest.deletedBy;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

interface EventStore {
  events: TaskEvent[];

  addEvent: (event: TaskEvent) => void;
  updateEvent: (id: string, updates: Partial<TaskEvent>) => void;
  deleteEvent: (id: string) => void;
  restoreEvent: (id: string) => void;
  /** 从历史事件中彻底删除（本地和云端都删除，不可恢复） */
  permanentlyDeleteEvent: (id: string) => void;
  toggleEventComplete: (id: string) => void;
  getEventsByTask: (taskId: string) => TaskEvent[];
  getAllEvents: () => TaskEvent[];
  reorderEvents: (taskId: string, orderedIds: string[]) => void;
  /** 任务删除时：仅级联软删除该任务下仍未删除的事件 */
  deleteEventsByTask: (taskId: string) => void;
  /** 任务恢复时：仅恢复随任务级联删除的事件，单独删除的事件不动 */
  restoreEventsByTask: (taskId: string) => void;

  // 云同步
  setEvents: (events: TaskEvent[]) => void;
}

export const useEventStore = create<EventStore>()(
  persist(
    (set, get) => ({
      events: [],

      addEvent: (event) => {
        // 新事件 order = 0（排最前），同 task 的未删除事件 +1
        const siblings = get().events.filter(e => e.taskId === event.taskId && !e.deleted);
        const updated = get().events.map(e =>
          e.taskId === event.taskId && !e.deleted ? { ...e, order: (e.order ?? 0) + 1 } : e
        );
        useSyncStore.getState().markEventDirty(event.id);
        // 标记所有重新编号的同 task 事件
        const allDirty = [event.id, ...siblings.map(s => s.id)];
        useSyncStore.getState().markEventsDirty(allDirty);
        const now = new Date().toISOString();
        set({ events: [{
          deleted: false,
          ...event,
          order: event.order ?? 0,
          updatedAt: now,
        }, ...updated] });
      },

      updateEvent: (id, updates) => {
        useSyncStore.getState().markEventDirty(id);
        const now = new Date().toISOString();
        set((state) => ({
          events: state.events.map((e) =>
            e.id === id ? { ...e, ...updates, updatedAt: now } : e
          ),
        }));
      },

      deleteEvent: (id) => {
        // 软删除：与任务链路一致，进入回收站，7 天后清理。
        const target = get().events.find(e => e.id === id);
        if (!target || target.deleted) return;
        useSyncStore.getState().markEventDirty(id);
        const now = new Date().toISOString();
        set((state) => ({
          events: state.events.map((e) =>
            e.id === id
              ? {
                  ...e,
                  deleted: true,
                  deletedAt: now,
                  updatedAt: now,
                  metadata: { ...(e.metadata || {}), deletedBy: 'event' },
                }
              : e
          ),
        }));
      },

      restoreEvent: (id) => {
        const target = get().events.find(e => e.id === id);
        if (!target || !target.deleted) return;
        useSyncStore.getState().markEventDirty(id);
        const now = new Date().toISOString();
        set((state) => ({
          events: state.events.map((e) =>
            e.id === id
              ? {
                  ...e,
                  deleted: false,
                  deletedAt: undefined,
                  updatedAt: now,
                  metadata: withoutDeletedBy(e.metadata),
                }
              : e
          ),
        }));
      },

      permanentlyDeleteEvent: (id) => {
        const target = get().events.find(e => e.id === id);
        // 只允许从历史事件中彻底删除，活动事件必须先走普通删除
        if (!target || !target.deleted) return;
        useSyncStore.getState().markEventDeleted(id);
        set((state) => ({
          events: state.events.filter((e) => e.id !== id),
        }));
      },

      deleteEventsByTask: (taskId) => {
        const targets = get().events.filter(e => e.taskId === taskId && !e.deleted);
        if (targets.length === 0) return;
        const ids = new Set(targets.map(e => e.id));
        const now = new Date().toISOString();
        useSyncStore.getState().markEventsDirty([...ids]);
        set((state) => ({
          events: state.events.map((e) =>
            ids.has(e.id)
              ? {
                  ...e,
                  deleted: true,
                  deletedAt: now,
                  updatedAt: now,
                  metadata: { ...(e.metadata || {}), deletedBy: 'task' },
                }
              : e
          ),
        }));
      },

      restoreEventsByTask: (taskId) => {
        const targets = get().events.filter(
          e => e.taskId === taskId && isEventDeletedByTask(e)
        );
        if (targets.length === 0) return;
        const ids = new Set(targets.map(e => e.id));
        const now = new Date().toISOString();
        useSyncStore.getState().markEventsDirty([...ids]);
        set((state) => ({
          events: state.events.map((e) =>
            ids.has(e.id)
              ? {
                  ...e,
                  deleted: false,
                  deletedAt: undefined,
                  updatedAt: now,
                  metadata: withoutDeletedBy(e.metadata),
                }
              : e
          ),
        }));
      },

      toggleEventComplete: (id) => {
        useSyncStore.getState().markEventDirty(id);
        const now = new Date().toISOString();
        set((state) => ({
          events: state.events.map((e) =>
            e.id === id
              ? {
                  ...e,
                  completed: !e.completed,
                  completedAt: !e.completed ? now : undefined,
                  updatedAt: now,
                }
              : e
          ),
        }));
      },

      getEventsByTask: (taskId) => {
        const evts = get().events;
        if (!Array.isArray(evts)) return [];
        return evts
          .filter((e) => e.taskId === taskId && !e.deleted)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      },

      getAllEvents: () => {
        return [...get().events]
          .filter((e) => !e.deleted)
          .sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
      },

      reorderEvents: (taskId, orderedIds) => {
        const syncStore = useSyncStore.getState();
        set((state) => {
          const updated = state.events.map(e => {
            if (e.taskId !== taskId || e.deleted) return e;
            const idx = orderedIds.indexOf(e.id);
            return { ...e, order: idx >= 0 ? idx : (e.order ?? 0) };
          });
          return { events: updated };
        });
        // 标记脏
        syncStore.markEventsDirty(orderedIds);
      },

      setEvents: (events) =>
        set({
          events: events.map(e =>
            e.deleted === undefined ? { ...e, deleted: false } : e
          ),
        }),
    }),
    {
      name: EVENT_STORAGE_KEY,
      storage: createJSONStorage(() => eventIndexedDbStorage),
      // 登录后由 App 读取 IndexedDB 缓存（并处理旧 localStorage 迁移）
      skipHydration: true,
    }
  )
);
