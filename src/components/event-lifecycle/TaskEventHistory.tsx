import { Loader2, RotateCcw, Trash2 } from 'lucide-react';
import type { TaskEvent } from '../../store/useEventStore';
import EventListRow from './EventListRow';

interface TaskEventHistoryProps {
  events: TaskEvent[];
  loading?: boolean;
  loadError?: boolean;
  onRestoreEvent: (eventId: string) => void;
  onRequestPermanentDelete: (event: TaskEvent) => void;
}

/** 任务详情里的「历史事件」：已删除但保留在任务中的事件，可恢复 */
export default function TaskEventHistory({
  events,
  loading = false,
  loadError = false,
  onRestoreEvent,
  onRequestPermanentDelete,
}: TaskEventHistoryProps) {
  if (events.length === 0) {
    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center py-12 px-4 text-zinc-400">
          <Loader2 size={20} className="animate-spin mb-3" />
          <p className="text-sm">正在加载历史事件…</p>
          <p className="text-xs text-zinc-400 mt-1">正在从本地缓存和云端加载，请稍候</p>
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="text-center py-12 px-4">
          <p className="text-sm text-amber-600 dark:text-amber-400">历史事件加载失败</p>
          <p className="text-xs text-zinc-400 mt-1">请刷新页面或稍后重试</p>
        </div>
      );
    }
    return (
      <div className="text-center py-12 px-4">
        <div className="text-3xl mb-3 opacity-30">🗂️</div>
        <p className="text-sm text-zinc-400 dark:text-zinc-500">暂无历史事件</p>
        <p className="text-xs text-zinc-400 dark:text-zinc-500 mt-1">
          删除的事件会保留在这里，可随时恢复
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {loading && (
        <div className="flex items-center gap-1.5 text-xs text-zinc-400 dark:text-zinc-500">
          <Loader2 size={12} className="animate-spin" />
          正在加载更多历史事件…
        </div>
      )}
      {!loading && loadError && (
        <div className="text-xs text-amber-600 dark:text-amber-400">
          云端历史事件加载失败，当前显示本地缓存
        </div>
      )}
      <p className="text-xs text-zinc-400 dark:text-zinc-500">
        删除的事件保留在任务中，恢复后回到事件列表原来的位置
      </p>

      {events.map(event => (
        <EventListRow
          key={event.id}
          event={event}
          dimmed
          extra={
            <div className="mt-2 text-xs text-zinc-400">
              删除时间: {event.deletedAt ? new Date(event.deletedAt).toLocaleString() : '未知'}
            </div>
          }
          actions={
            <div className="flex items-center gap-1">
              <button
                onClick={() => onRestoreEvent(event.id)}
                className="p-1.5 rounded-lg text-green-600 hover:bg-green-100 dark:hover:bg-green-900/30 transition-colors"
                title="恢复到事件列表"
              >
                <RotateCcw size={16} />
              </button>
              <button
                onClick={() => onRequestPermanentDelete(event)}
                className="p-1.5 rounded-lg text-red-400 hover:bg-red-100 dark:hover:bg-red-900/30 hover:text-red-600 transition-colors"
                title="彻底删除（不可恢复）"
              >
                <Trash2 size={16} />
              </button>
            </div>
          }
        />
      ))}
    </div>
  );
}
