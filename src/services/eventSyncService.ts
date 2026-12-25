// src/services/eventSyncService.ts — 事件云同步（软删除后保留在任务历史中）

import { supabase } from './supabase';
import { TaskEvent } from '../store/useEventStore';
import { useSyncStore } from '../store/useSyncStore';

// ========== 共享 DB→APP 映射器 ==========

export function dbEventToApp(item: any): TaskEvent {
  const ev: TaskEvent = {
    id: item.event_id,
    taskId: item.task_id,
    type: item.type,
    content: item.content,
    timestamp: item.timestamp,
    createdAt: item.created_at,
    userId: item.user_id,
    completed: item.completed ?? false,
    completedAt: item.completed_at ?? undefined,
    estimatedTime: item.estimated_time ?? undefined,
    updatedAt: item.updated_at ?? item.created_at,
    order: item.event_order ?? 0,
    deleted: item.deleted ?? false,
    deletedAt: item.deleted_at ?? undefined,
    metadata: item.metadata ?? undefined,
  };
  return ev;
}

// ========== 同步（增量 + 逐个确认） ==========

export async function syncEventsToCloud(userId: string, events: TaskEvent[]) {
  try {
    const { dirtyEventIds, deletedEventIds } = useSyncStore.getState();
    if (dirtyEventIds.length === 0 && deletedEventIds.length === 0) return;

    const deletedSet = new Set(deletedEventIds);
    const syncedDeleteIds: string[] = [];
    const syncedUpsertIds: string[] = [];

    // 1. 显式登记过删除的事件 → 从云端 DELETE
    // 注意：不能用“dirty 但本地不存在”推断删除。localStorage 写入失败、
    // 初始云回填尚未完成时本地数组都可能暂时缺少事件，那样会误删云端数据。
    for (const eventId of deletedEventIds) {
      const { error } = await supabase
        .from('task_events')
        .delete()
        .eq('user_id', userId)
        .eq('event_id', eventId);

      if (error) {
        console.warn('同步删除事件失败，保留删除标记:', eventId, error);
      } else {
        syncedDeleteIds.push(eventId);
      }
    }

    // 2. 本地存在且标脏的事件 → upsert（排除待删除）
    for (const event of events) {
      if (!dirtyEventIds.includes(event.id) || deletedSet.has(event.id)) continue;

      const eventData = {
        user_id: userId,
        event_id: event.id,
        task_id: event.taskId,
        type: event.type,
        content: event.content,
        timestamp: event.timestamp,
        created_at: event.createdAt,
        event_order: event.order ?? 0,
        completed: event.completed ?? false,
        completed_at: event.completedAt ?? null,
        estimated_time: event.estimatedTime ?? null,
        updated_at: event.updatedAt,
        deleted: event.deleted ?? false,
        deleted_at: event.deletedAt ?? null,
        metadata: event.metadata ?? null,
      };

      const { error } = await supabase
        .from('task_events')
        .upsert(eventData, { onConflict: 'user_id, event_id' });

      if (error) {
        console.warn('同步事件失败，保留脏标记:', event.id, error);
      } else {
        syncedUpsertIds.push(event.id);
      }
    }

    // 逐个确认：只移除成功同步的标记
    if (syncedDeleteIds.length > 0 || syncedUpsertIds.length > 0) {
      useSyncStore.setState((s) => ({
        dirtyEventIds: s.dirtyEventIds.filter(
          id => !syncedUpsertIds.includes(id) && !syncedDeleteIds.includes(id)
        ),
        deletedEventIds: s.deletedEventIds.filter(
          id => !syncedDeleteIds.includes(id)
        ),
      }));
    }

    if (syncedDeleteIds.length > 0 || syncedUpsertIds.length > 0) {
      console.log(`✅ 事件同步完成: 删除 ${syncedDeleteIds.length} 个，更新 ${syncedUpsertIds.length} 个`);
    }
  } catch (error) {
    console.warn('事件同步跳过:', error);
    // 异常时保留所有标记
  }
}

// ========== 加载（包含已删除事件，供任务内历史事件展示） ==========

export async function loadEventsFromCloud(userId: string): Promise<TaskEvent[]> {
  const { data, error } = await supabase
    .from('task_events')
    .select('*')
    .eq('user_id', userId);

  if (error) throw error;

  return (data || []).map(dbEventToApp);
}
