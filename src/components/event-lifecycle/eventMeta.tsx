import type { ReactNode } from 'react';
import { CheckCircle, Lightbulb, StickyNote, Flag } from 'lucide-react';
import type { TaskEvent } from '../../store/useEventStore';

/** 归档/回收站事件列表的类型展示 */
export const EVENT_TYPE_META: Record<
  TaskEvent['type'],
  { label: string; icon: ReactNode }
> = {
  completion: {
    label: '完成节点',
    icon: <CheckCircle size={14} className="text-green-500" />,
  },
  idea: {
    label: '想法',
    icon: <Lightbulb size={14} className="text-amber-500" />,
  },
  note: {
    label: '备注',
    icon: <StickyNote size={14} className="text-blue-500" />,
  },
  milestone: {
    label: '里程碑',
    icon: <Flag size={14} className="text-purple-500" />,
  },
};
