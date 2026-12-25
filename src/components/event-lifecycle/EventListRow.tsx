import type { ReactNode } from 'react';
import type { TaskEvent } from '../../store/useEventStore';
import RichTextRenderer from '../RichTextRenderer';
import { formatRelativeTime } from '../../utils/dateUtils';
import { EVENT_TYPE_META } from './eventMeta';

interface EventListRowProps {
  event: TaskEvent;
  taskLabel?: ReactNode;
  extra?: ReactNode;
  actions?: ReactNode;
  dimmed?: boolean;
}

/** 归档 / 回收站里的事件行（只读内容 + 右侧操作） */
export default function EventListRow({
  event,
  taskLabel,
  extra,
  actions,
  dimmed = false,
}: EventListRowProps) {
  const meta = EVENT_TYPE_META[event.type];
  const { display, full } = formatRelativeTime(event.createdAt);

  return (
    <div
      className={`flex items-start gap-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3 ${
        dimmed ? 'opacity-70' : ''
      }`}
    >
      <span className="mt-0.5 flex-shrink-0">{meta.icon}</span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            {meta.label}
          </span>
          {taskLabel && (
            <span className="text-xs text-violet-600 dark:text-violet-400 truncate">
              {taskLabel}
            </span>
          )}
          <span className="flex-1" />
          <span
            className="text-xs text-zinc-400 tabular-nums whitespace-nowrap"
            title={full}
          >
            {display}
          </span>
        </div>

        <div className="mt-1">
          <RichTextRenderer html={event.content} compact truncate />
        </div>

        {extra}
      </div>

      {actions && <div className="flex-shrink-0">{actions}</div>}
    </div>
  );
}
