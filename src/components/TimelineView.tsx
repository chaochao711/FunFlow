// src/components/TimelineView.tsx — 活动日志时间线（按时间展示所有变更行为）

import { useState, useMemo } from 'react';
import { motion } from 'framer-motion';
import { Plus, Calendar, Filter, X, Clock, Edit3, Trash2, CheckCircle, Circle, PlusCircle, Lightbulb, StickyNote, Flag, Play, Square, AlertTriangle } from 'lucide-react';
import { useTaskStore, Task } from '../store/useTaskStore';
import { useEventStore } from '../store/useEventStore';
import { getTagDisplay, getTagColorClass } from '../utils/tagUtils';
import { formatRelativeTime, getDateGroupLabel, groupByDate } from '../utils/dateUtils';
import CreateEventModal from './CreateEventModal';
import RichTextRenderer from './RichTextRenderer';
import { taskSelfMatchesSearch, eventMatchesSearch } from '../utils/searchUtils';
import { createId } from '../utils/id';

interface TimelineViewProps {
  tasks: Task[];
  onTaskClick: (taskId: string) => void;
  /** 联合筛选：搜索词命中事件时，时间线只展示相关事件 */
  searchQuery?: string;
  useRegex?: boolean;
}

interface Activity {
  id: string;
  type: 'task-created' | 'task-updated' | 'task-deleted' | 'task-completed' | 'task-status' |
        'event-created' | 'event-updated' | 'event-deleted' | 'event-completed' | 'event-uncompleted';
  timestamp: string;
  taskId: string;
  taskTitle: string;
  eventId?: string;
  eventType?: string;
  eventContent?: string;
  detail?: string;
}

const activityIcons: Record<Activity['type'], { icon: React.ReactNode; color: string; label: string }> = {
  'task-created': { icon: <PlusCircle size={14} />, color: 'text-green-500', label: '创建任务' },
  'task-updated': { icon: <Edit3 size={14} />, color: 'text-blue-500', label: '更新任务' },
  'task-deleted': { icon: <Trash2 size={14} />, color: 'text-red-500', label: '删除任务' },
  'task-completed': { icon: <CheckCircle size={14} />, color: 'text-green-600', label: '完成任务' },
  'task-status': { icon: <Play size={14} />, color: 'text-blue-500', label: '状态变更' },
  'event-created': { icon: <PlusCircle size={14} />, color: 'text-violet-500', label: '新建事件' },
  'event-updated': { icon: <Edit3 size={14} />, color: 'text-amber-500', label: '更新事件' },
  'event-deleted': { icon: <Trash2 size={14} />, color: 'text-red-400', label: '删除事件' },
  'event-completed': { icon: <CheckCircle size={14} />, color: 'text-emerald-500', label: '完成节点' },
  'event-uncompleted': { icon: <Circle size={14} />, color: 'text-zinc-400', label: '取消完成' },
};

const eventTypeIcons: Record<string, React.ReactNode> = {
  completion: <CheckCircle size={11} className="text-green-500" />,
  idea: <Lightbulb size={11} className="text-amber-500" />,
  note: <StickyNote size={11} className="text-blue-500" />,
  milestone: <Flag size={11} className="text-purple-500" />,
};

export default function TimelineView({ tasks = [], onTaskClick, searchQuery = '', useRegex = false }: TimelineViewProps) {
  const { tags } = useTaskStore();
  const { events, addEvent, updateEvent } = useEventStore();

  if (!Array.isArray(tasks)) return null;

  const [showCreateEvent, setShowCreateEvent] = useState(false);
  const [eventTaskId, setEventTaskId] = useState<string | null>(null);
  const [timeRange, setTimeRange] = useState<'all' | 'today' | 'week' | 'month' | 'custom'>('week');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [typeFilter, setTypeFilter] = useState<Set<string>>(new Set());

  const taskOptions = tasks
    .filter(t => !t.archived && !t.deleted)
    .map(t => ({ id: t.id, title: t.title }));

  // 构建活动日志
  const activities = useMemo(() => {
    const acts: Activity[] = [];

    for (const task of tasks.filter(t => !t.deleted)) {
      // 任务创建
      acts.push({
        id: `task-created-${task.id}`,
        type: 'task-created',
        timestamp: task.createdAt,
        taskId: task.id,
        taskTitle: task.title,
        detail: task.status === 'completed' ? '已完成' : task.status === 'in-progress' ? '进行中' : '未开始',
      });

      // 任务完成（如果有 completedAt）
      if (task.completedAt && task.status === 'completed') {
        acts.push({
          id: `task-completed-${task.id}`,
          type: 'task-completed',
          timestamp: task.completedAt,
          taskId: task.id,
          taskTitle: task.title,
        });
      }

      // 任务更新（updatedAt 时间差很大说明有编辑）
      if (task.updatedAt && task.updatedAt !== task.createdAt) {
        const createdMs = new Date(task.createdAt).getTime();
        const updatedMs = new Date(task.updatedAt).getTime();
        if (updatedMs - createdMs > 1000) {
          acts.push({
            id: `task-updated-${task.id}-${task.updatedAt}`,
            type: 'task-updated',
            timestamp: task.updatedAt,
            taskId: task.id,
            taskTitle: task.title,
            detail: task.archived ? '已归档' : undefined,
          });
        }
      }
    }

    // 联合筛选：搜索时计算每个任务自身是否命中（命中 → 展示其全部事件）
    const tagNameById = new Map(tags.map(tag => [tag.id, tag.name]));
    const taskSelfMatch = new Map<string, boolean>();
    if (searchQuery) {
      for (const t of tasks) {
        const tagNames = (t.tags || []).map(tid => tagNameById.get(tid) || '').join(' ');
        taskSelfMatch.set(t.id, taskSelfMatchesSearch(t, tagNames, searchQuery, useRegex));
      }
    }

    // 事件相关活动
    for (const event of events) {
      if (event.deleted) continue;
      const task = tasks.find(t => t.id === event.taskId);
      const taskTitle = task?.title || '(已删除任务)';

      // 搜索过滤：仅展示命中事件；任务自身命中的展示其全部事件
      if (searchQuery) {
        const selfMatched = task ? !!taskSelfMatch.get(task.id) : false;
        if (!selfMatched && !eventMatchesSearch(event, searchQuery, useRegex)) continue;
      }

      // 事件创建
      acts.push({
        id: `event-created-${event.id}`,
        type: 'event-created',
        timestamp: event.createdAt,
        taskId: event.taskId,
        taskTitle,
        eventId: event.id,
        eventType: event.type,
        eventContent: event.content,
      });

      // 事件更新
      if (event.updatedAt && event.updatedAt !== event.createdAt) {
        const cMs = new Date(event.createdAt).getTime();
        const uMs = new Date(event.updatedAt).getTime();
        if (uMs - cMs > 1000) {
          acts.push({
            id: `event-updated-${event.id}-${event.updatedAt}`,
            type: 'event-updated',
            timestamp: event.updatedAt,
            taskId: event.taskId,
            taskTitle,
            eventId: event.id,
            eventType: event.type,
            eventContent: event.content,
          });
        }
      }

      // 完成节点状态变更
      if (event.type === 'completion' && event.completedAt) {
        acts.push({
          id: `event-completed-${event.id}-${event.completedAt}`,
          type: event.completed ? 'event-completed' : 'event-uncompleted',
          timestamp: event.completedAt,
          taskId: event.taskId,
          taskTitle,
          eventId: event.id,
          eventContent: event.content,
        });
      }
    }

    // 按时间倒序排列（最新在前）
    acts.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return acts;
  }, [tasks, events, tags, searchQuery, useRegex]);

  // 时间范围过滤
  const filteredActivities = useMemo(() => {
    const now = new Date();
    let startDate: Date | null = null;
    let endDate: Date | null = null;

    if (timeRange === 'today') {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      endDate = new Date(startDate);
      endDate.setDate(endDate.getDate() + 1);
    } else if (timeRange === 'week') {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
      endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    } else if (timeRange === 'month') {
      startDate = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate());
      endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    } else if (timeRange === 'custom') {
      if (customStart) startDate = new Date(customStart);
      if (customEnd) {
        endDate = new Date(customEnd);
        endDate.setDate(endDate.getDate() + 1);
      }
    }

    return activities.filter(a => {
      const ts = new Date(a.timestamp);
      if (startDate && ts < startDate) return false;
      if (endDate && ts >= endDate) return false;
      if (typeFilter.size > 0 && !typeFilter.has(a.type)) return false;
      return true;
    });
  }, [activities, timeRange, customStart, customEnd, typeFilter]);

  // 按日期分组
  const dateGroups = useMemo(() => {
    const groups = new Map<string, Activity[]>();
    for (const act of filteredActivities) {
      const key = act.timestamp.split('T')[0];
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(act);
    }
    return groups;
  }, [filteredActivities]);

  const toggleTypeFilter = (type: string) => {
    setTypeFilter(prev => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  // 活动类型筛选（仅显示有数据的类型）
  const availableTypes = useMemo(() => {
    const types = new Set(activities.map(a => a.type));
    return Array.from(types);
  }, [activities]);

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden">
      {/* 头部 */}
      <div className="p-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xl">📊</span>
          <h3 className="font-bold text-zinc-900 dark:text-white">时间线</h3>
          <span className="text-sm text-zinc-400">({filteredActivities.length})</span>
        </div>
        <button
          onClick={() => setShowCreateEvent(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-violet-500 to-purple-500 text-white rounded-xl text-sm font-medium hover:opacity-90 transition-all"
        >
          <Plus size={14} />
          新建事件
        </button>
      </div>

      {/* 时间范围筛选 + 类型筛选 */}
      <div className="px-4 py-2 border-b border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center gap-3">
        {/* 时间范围选择 */}
        <div className="flex items-center gap-1.5">
          <Calendar size={14} className="text-zinc-400" />
          <div className="relative flex items-center gap-0.5 bg-zinc-100 dark:bg-zinc-800 rounded-lg p-0.5 isolate">
            {(['today', 'week', 'month', 'all'] as const).map(r => (
              <button
                key={r}
                onClick={() => setTimeRange(r)}
                className={`relative px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  timeRange === r
                    ? 'text-violet-600 dark:text-violet-400'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300'
                }`}
              >
                {timeRange === r && (
                  <motion.div
                    layoutId="timeline-time-bg"
                    className="absolute inset-0 bg-white dark:bg-zinc-700 rounded-md shadow-sm"
                    transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                  />
                )}
                <span className="relative z-10">{r === 'today' ? '今天' : r === 'week' ? '本周' : r === 'month' ? '本月' : '全部'}</span>
              </button>
            ))}
            <button
              onClick={() => setTimeRange('custom')}
              className={`relative px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                timeRange === 'custom'
                  ? 'text-violet-600 dark:text-violet-400'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300'
              }`}
            >
              {timeRange === 'custom' && (
                <motion.div
                  layoutId="timeline-time-bg"
                  className="absolute inset-0 bg-white dark:bg-zinc-700 rounded-md shadow-sm"
                  transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                />
              )}
              <span className="relative z-10">自定义</span>
            </button>
          </div>
        </div>

        {/* 自定义时间范围 */}
        {timeRange === 'custom' && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="text-xs p-1 border border-zinc-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
              placeholder="开始"
            />
            <span className="text-xs text-zinc-400">至</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="text-xs p-1 border border-zinc-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
              placeholder="结束"
            />
          </div>
        )}

        {/* 类型筛选 */}
        {availableTypes.length > 0 && (
          <div className="flex items-center gap-1.5">
            <Filter size={12} className="text-zinc-400" />
            <div className="flex flex-wrap gap-1">
              {availableTypes.filter(t => t.startsWith('task')).length > 0 && (
                <button
                  onClick={() => {
                    const taskTypes = availableTypes.filter(t => t.startsWith('task'));
                    const allSelected = taskTypes.every(t => typeFilter.has(t));
                    if (allSelected) taskTypes.forEach(t => toggleTypeFilter(t));
                    else {
                      setTypeFilter(prev => { const n = new Set(prev); taskTypes.forEach(t => n.add(t)); return n; });
                    }
                  }}
                  className={`relative text-[10px] px-2 py-0.5 rounded-full transition-colors ${
                    typeFilter.size > 0 && availableTypes.filter(t => t.startsWith('task')).some(t => typeFilter.has(t))
                      ? 'text-white'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  {typeFilter.size > 0 && availableTypes.filter(t => t.startsWith('task')).some(t => typeFilter.has(t)) && (
                    <motion.div
                      layoutId="timeline-type-task"
                      className="absolute inset-0 bg-blue-500 rounded-full z-0"
                      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                    />
                  )}
                  <span className="relative z-10">📋 任务</span>
                </button>
              )}
              {availableTypes.filter(t => t.startsWith('event')).length > 0 && (
                <button
                  onClick={() => {
                    const eventTypes = availableTypes.filter(t => t.startsWith('event'));
                    const allSelected = eventTypes.every(t => typeFilter.has(t));
                    if (allSelected) eventTypes.forEach(t => toggleTypeFilter(t));
                    else {
                      setTypeFilter(prev => { const n = new Set(prev); eventTypes.forEach(t => n.add(t)); return n; });
                    }
                  }}
                  className={`relative text-[10px] px-2 py-0.5 rounded-full transition-colors ${
                    typeFilter.size > 0 && availableTypes.filter(t => t.startsWith('event')).some(t => typeFilter.has(t))
                      ? 'text-white'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  {typeFilter.size > 0 && availableTypes.filter(t => t.startsWith('event')).some(t => typeFilter.has(t)) && (
                    <motion.div
                      layoutId="timeline-type-event"
                      className="absolute inset-0 bg-violet-500 rounded-full z-0"
                      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                    />
                  )}
                  <span className="relative z-10">📅 事件</span>
                </button>
              )}
            </div>
            {typeFilter.size > 0 && (
              <button onClick={() => setTypeFilter(new Set())} className="text-xs text-zinc-400 hover:text-red-500">
                <X size={12} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* 时间线内容 */}
      <div className="p-4 max-h-[calc(100vh-360px)] overflow-y-auto">
        {dateGroups.size === 0 ? (
          <div className="text-center py-16 text-zinc-400 text-sm">
            <span className="text-4xl block mb-3 opacity-30">📊</span>
            暂无活动记录
          </div>
        ) : (
          <div className="space-y-8">
            {Array.from(dateGroups.entries())
              .sort(([a], [b]) => b.localeCompare(a))
              .map(([dateKey, groupActs]) => (
                <div key={dateKey}>
                  {/* 日期分组标题 */}
                  <div className="flex items-center gap-2 mb-4">
                    <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                      {getDateGroupLabel(dateKey)}
                    </span>
                    <span className="text-[11px] text-zinc-400 tabular-nums">{dateKey}</span>
                    <span className="flex-1 h-px bg-zinc-100 dark:bg-zinc-800" />
                    <span className="text-[11px] text-zinc-400">{groupActs.length} 条</span>
                  </div>

                  {/* 活动条目 */}
                  <div className="relative pl-8 border-l-2 border-zinc-100 dark:border-zinc-800 space-y-1">
                    {groupActs.map(act => {
                      const info = activityIcons[act.type];
                      return (
                        <div
                          key={act.id}
                          className="relative pl-3 py-2 group cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/40 rounded-lg transition-colors -ml-[1px]"
                          onClick={() => onTaskClick(act.taskId)}
                        >
                          {/* 时间线节点 — 纯图标，无灰色圆圈 */}
                          <div className="absolute -left-[29px] top-[10px] flex items-center justify-center">
                            <span className={info.color}>{info.icon}</span>
                          </div>

                          {/* 内容 */}
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                                  act.type.startsWith('task')
                                    ? 'bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400'
                                    : 'bg-violet-50 dark:bg-violet-900/20 text-violet-600 dark:text-violet-400'
                                }`}>
                                  {info.label}
                                </span>
                                <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200 truncate max-w-[240px]">
                                  {act.taskTitle}
                                </span>
                                {act.detail && (
                                  <span className="text-[11px] text-zinc-400">{act.detail}</span>
                                )}
                              </div>
                              {act.eventContent && (
                                <div className="mt-1 text-zinc-500 dark:text-zinc-400 max-w-[320px]">
                                  <RichTextRenderer
                                    html={act.eventContent}
                                    compact
                                    onContentChange={act.eventId ? (newHtml) => {
                                      updateEvent(act.eventId!, { content: newHtml });
                                    } : undefined}
                                  />
                                </div>
                              )}
                            </div>
                            <span className="text-[10px] text-zinc-400 tabular-nums flex-shrink-0 whitespace-nowrap mt-0.5" title={act.timestamp}>
                              {(() => {
                                const { display } = formatRelativeTime(act.timestamp);
                                return display;
                              })()}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>

      {/* 新建事件弹窗 */}
      <CreateEventModal
        isOpen={showCreateEvent}
        onClose={() => {
          setShowCreateEvent(false);
          setEventTaskId(null);
        }}
        onCreate={(eventData) => {
          const now = new Date().toISOString();
          addEvent({
            id: createId(),
            ...eventData,
            createdAt: now,
            timestamp: now,
            userId: 'local',
          });
          setShowCreateEvent(false);
          setEventTaskId(null);
        }}
        taskOptions={taskOptions}
        initialTaskId={eventTaskId || undefined}
      />
    </div>
  );
}
