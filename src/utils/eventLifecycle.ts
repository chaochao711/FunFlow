// src/utils/eventLifecycle.ts — 任务内事件历史（软删除后可恢复）

import type { TaskEvent } from '../store/useEventStore';

function timestamp(value?: string): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : 0;
}

/** 任务历史事件：该任务下已删除的事件，按删除时间倒序 */
export function getTaskEventHistory(events: TaskEvent[], taskId: string): TaskEvent[] {
  return events
    .filter(event => event.taskId === taskId && event.deleted === true)
    .sort(
      (a, b) =>
        timestamp(b.deletedAt || b.updatedAt) -
        timestamp(a.deletedAt || a.updatedAt)
    );
}
