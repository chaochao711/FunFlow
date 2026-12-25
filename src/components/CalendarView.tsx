// src/components/CalendarView.tsx — 日历视图（甘特条 + 可交互悬停面板）

import { useRef, useState, useCallback, useMemo, useEffect } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import { EventClickArg, DateSelectArg, EventDropArg } from '@fullcalendar/core';
import { Task, Tag } from '../store/useTaskStore';
import { useTaskStore } from '../store/useTaskStore';
import { motion, AnimatePresence } from 'framer-motion';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, List, Grid3x3, Plus, X, Trash2 } from 'lucide-react';
import { formatDateOnly } from '../utils/dateUtils';
import EventTimeline from './EventTimeline';
import CreateEventModal from './CreateEventModal';
import { useEventStore } from '../store/useEventStore';
import type { TaskEvent } from '../store/useEventStore';
import { getVisibleEventsForSearch, taskSelfMatchesSearch } from '../utils/searchUtils';
import RichTextRenderer from './RichTextRenderer';
import { createId } from '../utils/id';

interface CalendarViewProps {
  tasks: Task[];
  tags: Tag[];
  onTaskClick: (taskId: string) => void;
  /** 联合筛选：搜索词命中事件时，面板只展示相关事件 */
  searchQuery?: string;
  useRegex?: boolean;
}

type ViewMode = 'dayGridMonth' | 'timeGridWeek' | 'timeGridDay';

/**
 * 面板锚点：悬停分段的位置 + 放置策略。
 * - x：锚点 X（分段中心）
 * - bottom / top：下方 / 上方放置的锚点 Y（分段底边 / 顶边）
 * - left / right：左右侧放置的锚点 X（分段左缘 / 右缘）
 * - preferAbove：任务条下方还有续行分段时优先上翻，避免面板遮挡任务条
 */
interface PanelAnchor {
  x: number;
  bottom: number;
  top: number;
  left: number;
  right: number;
  preferAbove: boolean;
}

/**
 * 计算面板锚点：锚定当前悬停分段（多日任务不甩到整条任务底部），
 * 并检测该任务在悬停分段下方是否还有续行分段。
 */
function computePanelAnchor(taskId: string, segEl: HTMLElement): PanelAnchor {
  const rect = segEl.getBoundingClientRect();
  const otherSegsBelow = Array.from(document.querySelectorAll(`[data-task-id="${taskId}"]`))
    .filter(el => el !== segEl)
    .map(el => el.getBoundingClientRect())
    .filter(r => r.width > 0 && r.height > 0 && r.top >= rect.bottom - 1);
  return {
    x: (rect.left + rect.right) / 2,
    bottom: rect.bottom,
    top: rect.top,
    left: rect.left,
    right: rect.right,
    preferAbove: otherSegsBelow.length > 0,
  };
}

const statusColors: Record<string, string> = {
  pending: '#f97316',      // orange-500（与任务卡片一致）
  'in-progress': '#3b82f6', // blue-500
  completed: '#22c55e',     // green-500
};

const priorityConfig: Record<string, { icon: string; label: string }> = {
  high: { icon: '🔥', label: '高' },
  medium: { icon: '⭐', label: '中' },
  low: { icon: '🌱', label: '低' },
};

const statusConfig: Record<string, { label: string; color: string }> = {
  pending: { label: '未开始', color: 'text-zinc-500 bg-zinc-100 dark:bg-zinc-800' },
  'in-progress': { label: '进行中', color: 'text-blue-600 bg-blue-100 dark:bg-blue-900/30' },
  completed: { label: '已完成', color: 'text-green-600 bg-green-100 dark:bg-green-900/30' },
};

// ===== 本地日期工具（避免 UTC 时区偏移） =====

/** 解析 YYYY-MM-DD 为本地日期 */
function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** 格式化为 YYYY-MM-DD */
function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 日期偏移 delta 天 */
function shiftDateStr(s: string, deltaDays: number): string {
  const d = parseLocalDate(s);
  d.setDate(d.getDate() + deltaDays);
  return formatLocalDate(d);
}

/** 两个 YYYY-MM-DD 之间的天数差（b - a） */
function daysBetween(a: string, b: string): number {
  return Math.round((parseLocalDate(b).getTime() - parseLocalDate(a).getTime()) / 86400000);
}

export default function CalendarView({ tasks, tags, onTaskClick, searchQuery = '', useRegex = false }: CalendarViewProps) {
  const calendarRef = useRef<FullCalendar>(null);
  const [currentView, setCurrentView] = useState<ViewMode>('dayGridMonth');
  const { updateTask, deleteTask } = useTaskStore();
  const { getEventsByTask, addEvent, updateEvent, deleteEvent, toggleEventComplete, reorderEvents } = useEventStore();

  // ========== 悬浮面板 ==========
  const [panelTask, setPanelTask] = useState<Task | null>(null);
  const [panelPos, setPanelPos] = useState({ x: 0, y: 0 });
  const [showPanel, setShowPanel] = useState(false);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelTaskIdRef = useRef<string | null>(null);
  const catchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSwitchRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMouseInPanelRef = useRef(false);
  const isMouseOnEventRef = useRef(false); // 鼠标是否仍在 FullCalendar 事件条上
  // 面板锚点：悬停分段的位置 + 是否优先上翻（任务条下方有续行时避免遮挡）
  const panelAnchorRef = useRef<PanelAnchor | null>(null);
  // 新建事件弹窗打开期间，阻止面板自动隐藏（面板保持打开，弹窗参数不会随面板关闭而清空）
  const eventModalOpenRef = useRef(false);

  const clearTimers = () => {
    if (showTimerRef.current) { clearTimeout(showTimerRef.current); showTimerRef.current = null; }
    if (hideTimerRef.current) { clearTimeout(hideTimerRef.current); hideTimerRef.current = null; }
    if (catchTimerRef.current) { clearTimeout(catchTimerRef.current); catchTimerRef.current = null; }
    if (pendingSwitchRef.current) { clearTimeout(pendingSwitchRef.current); pendingSwitchRef.current = null; }
  };

  // 面板切换 / 关闭时取消未完成的删除确认
  useEffect(() => {
    setConfirmingDeleteId(null);
  }, [panelTask?.id, showPanel]);

  // 删除二次确认 3 秒后自动取消（与任务卡片一致）
  useEffect(() => {
    if (!confirmingDeleteId) return;
    const timer = setTimeout(() => setConfirmingDeleteId(null), 3000);
    return () => clearTimeout(timer);
  }, [confirmingDeleteId]);

  const handleDeletePanelTask = (taskId: string) => {
    deleteTask(taskId);
    clearTimers();
    isMouseInPanelRef.current = false;
    isMouseOnEventRef.current = false;
    panelTaskIdRef.current = null;
    setShowPanel(false);
    setPanelTask(null);
    setConfirmingDeleteId(null);
  };

  // ── 事件鼠标进出：悬停 150ms 弹出面板；面板仅在鼠标离开事件条 AND 面板时隐藏 ──
  const handleEventMouseEnter = useCallback((info: any) => {
    // 鼠标在任务条两端的调节按钮/resizer 区域 → 不弹面板，并收起已弹出的面板
    const enterEl = info.jsEvent.target as HTMLElement | null;
    if (enterEl && enterEl.closest('.resize-btn, .fc-event-resizer')) {
      clearTimers();
      setShowPanel(false);
      setPanelTask(null);
      panelTaskIdRef.current = null;
      isMouseInPanelRef.current = false;
      return;
    }

    const task = info.event.extendedProps.task as Task;
    if (!task) return;

    isMouseOnEventRef.current = true;

    // 同一任务面板已在展示 → 仅取消待处理的隐藏定时器，不做其他操作
    if (panelTaskIdRef.current === task.id) {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      // 取消捕获定时器（鼠标回到了事件条上）
      if (catchTimerRef.current) {
        clearTimeout(catchTimerRef.current);
        catchTimerRef.current = null;
      }
      return;
    }

    // 面板锚点：悬停分段的位置 + 是否优先上翻（任务条下方有续行时避免遮挡）
    const anchor = computePanelAnchor(task.id, info.el);
    panelAnchorRef.current = anchor;

    // 当前面板正在显示另一个任务 → 不立即切换，停留 800ms 后才切换
    // 避免鼠标移向面板途中经过其他任务导致面板误切
    if (panelTaskIdRef.current !== null) {
      if (pendingSwitchRef.current) {
        clearTimeout(pendingSwitchRef.current);
      }
      pendingSwitchRef.current = setTimeout(() => {
        pendingSwitchRef.current = null;
        setShowPanel(false);
        setPanelTask(null);
        panelTaskIdRef.current = null;
        isMouseInPanelRef.current = false;
        showTimerRef.current = setTimeout(() => {
          setPanelPos({ x: anchor.x, y: anchor.bottom });
          setPanelTask(task);
          setShowPanel(true);
          showTimerRef.current = null;
          panelTaskIdRef.current = task.id;
        }, 150);
      }, 300);
      return;
    }

    // 面板正在自动隐藏倒计时中 → 不打断
    if (hideTimerRef.current) return;

    // ── 正常流程：无面板 → 悬停 150ms 后弹出 ──
    clearTimers();
    panelTaskIdRef.current = task.id;
    showTimerRef.current = setTimeout(() => {
      setPanelPos({ x: anchor.x, y: anchor.bottom });
      setPanelTask(task);
      setShowPanel(true);
	        showTimerRef.current = null;
      isMouseInPanelRef.current = false;
    }, 150);
  }, []);

  const handleEventMouseLeave = useCallback(() => {
    isMouseOnEventRef.current = false;

    // 新建事件弹窗打开期间不收起面板
    if (eventModalOpenRef.current) return;

    // 鼠标离开事件 → 取消 pending 切换
    if (pendingSwitchRef.current) {
      clearTimeout(pendingSwitchRef.current);
      pendingSwitchRef.current = null;
    }

    if (showTimerRef.current) {
      // 面板还没弹出 → 取消
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
      clearTimers();
      panelTaskIdRef.current = null;
      return;
    }

    // 面板已弹出 → 启动 300ms 关闭倒计时
    if (panelTaskIdRef.current) {
      if (catchTimerRef.current) clearTimeout(catchTimerRef.current);
      catchTimerRef.current = setTimeout(() => {
        catchTimerRef.current = null;
        if (!isMouseInPanelRef.current && !isMouseOnEventRef.current && !eventModalOpenRef.current) {
          setShowPanel(false);
          setPanelTask(null);
          panelTaskIdRef.current = null;
        }
      }, 300);
    }
  }, []);

  // ── 面板鼠标进出 ──
  const handlePanelMouseEnter = useCallback(() => {
    isMouseInPanelRef.current = true;
    if (hideTimerRef.current) { clearTimeout(hideTimerRef.current); hideTimerRef.current = null; }
    if (catchTimerRef.current) { clearTimeout(catchTimerRef.current); catchTimerRef.current = null; }
    if (pendingSwitchRef.current) { clearTimeout(pendingSwitchRef.current); pendingSwitchRef.current = null; }
  }, []);

  const handlePanelMouseLeave = useCallback(() => {
    isMouseInPanelRef.current = false;
    if (eventModalOpenRef.current) return;
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      if (eventModalOpenRef.current) return;
      setShowPanel(false);
      setPanelTask(null);
      panelTaskIdRef.current = null;
    }, 300);
  }, []);

  // ========== 事件编辑 ==========
  const [editEventData, setEditEventData] = useState<TaskEvent | null>(null);
  const [showCreateEvent, setShowCreateEvent] = useState(false);
  // 打开弹窗时快照任务 id：面板之后即使关闭/切换，也不影响本次创建
  const [createEventTaskId, setCreateEventTaskId] = useState('');

  // ========== 日历事件转换（导出供测试） ==========

  // 构建日历事件（任务条）
  const calendarEvents = useMemo(() => buildCalendarEvents(tasks), [tasks]);

  // ========== 日历交互 ==========

  const handleEventClick = useCallback((info: EventClickArg) => {
    const taskId = info.event.id;
    const task = tasks.find(t => t.id === taskId);
    if (task) {
      setShowPanel(false);
      setPanelTask(null);
      onTaskClick(taskId);
    }
  }, [tasks, onTaskClick]);

  const handleDateSelect = useCallback((info: DateSelectArg) => {
    console.log('选择日期:', info.startStr.split('T')[0]);
  }, []);

  const handleEventDrop = useCallback((info: EventDropArg) => {
    const taskId = info.event.id;
    const task = tasks.find(t => t.id === taskId);
    if (task?.archived) { info.revert(); return; }
    if (!task) return;

    // 平移整个任务条：起止日期按同一偏移量移动
    const oldStart = task.startDate || task.createdAt?.split('T')[0];
    const newStart = info.event.startStr.split('T')[0];
    if (!oldStart || oldStart === newStart) return;
    const delta = daysBetween(oldStart, newStart);
    if (delta === 0) return;

    const updates: Partial<Task> = { startDate: shiftDateStr(oldStart, delta) };
    // 有 dueDate 才平移截止日期；缺省时截止日期随开始日期推导（保持原语义）
    if (task.dueDate) {
      updates.dueDate = shiftDateStr(task.dueDate, delta);
    }
    updateTask(taskId, updates);
  }, [tasks, updateTask]);

  const handleEventResize = useCallback((info: any) => {
    const taskId = info.event.id;
    const task = tasks.find(t => t.id === taskId);
    if (task?.archived) { info.revert(); return; }
    if (!task) return;

    const newStart = info.event.startStr.split('T')[0];
    const oldStart = info.oldEvent.startStr.split('T')[0];
    const newEnd = info.event.endStr.split('T')[0];
    const oldEnd = info.oldEvent.endStr.split('T')[0];

    if (newStart !== oldStart) {
      // 拖左边缘 → 改开始日期
      const delta = daysBetween(oldStart, newStart);
      if (delta !== 0) {
        const taskOldStart = task.startDate || task.createdAt?.split('T')[0];
        if (taskOldStart) {
          updateTask(taskId, { startDate: shiftDateStr(taskOldStart, delta) });
        }
      }
    } else if (newEnd !== oldEnd) {
      // 拖右边缘 → 改截止日期（FullCalendar end 为独占次日，需回退一天）
      const newDueDate = shiftDateStr(newEnd, -1);
      if (task.dueDate !== newDueDate) {
        updateTask(taskId, { dueDate: newDueDate });
      }
    }
  }, [tasks, updateTask]);

  const handleAddEvent = () => {
    const taskId = panelTask?.id;
    if (!taskId) return;

    // 清掉可能残留的收起/切换计时，避免弹窗打开期间面板被旧计时器关闭
    clearTimers();

    eventModalOpenRef.current = true;
    setCreateEventTaskId(taskId);
    setShowCreateEvent(true);
  };

  const changeView = (view: ViewMode) => {
    if (calendarRef.current) {
      calendarRef.current.getApi().changeView(view);
      setCurrentView(view);
    }
  };

  const goToToday = () => calendarRef.current?.getApi().today();
  const goPrev = () => calendarRef.current?.getApi().prev();
  const goNext = () => calendarRef.current?.getApi().next();

  const [currentTitle, setCurrentTitle] = useState('');
  const handleDatesSet = useCallback(() => {
    if (calendarRef.current) setCurrentTitle(calendarRef.current.getApi().view.title);
  }, []);

  const getTagDisplay = useCallback((tagId: string) => {
    const tag = tags.find(t => t.id === tagId);
    return tag ? (tag.colorType === 'emoji' ? tag.emoji : tag.name.slice(0, 2)) : '';
  }, [tags]);

  // 日历组件（memoized：仅当 view/events/callbacks/tags 变化时重建，避免事件变更等无关渲染引发 FullCalendar 重初始化）
  const calendarComponent = useMemo(() => (
    <FullCalendar
      ref={calendarRef}
      plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
      headerToolbar={false}
      initialView={currentView}
      editable={true}
      eventStartEditable={true}
      eventDurationEditable={true}
      eventResizableFromStart={true}
      selectable={true}
      selectMirror={true}
      dayMaxEvents={6}
      weekends={true}
      events={calendarEvents}
      eventClick={handleEventClick}
      select={handleDateSelect}
      eventDrop={handleEventDrop}
      eventResize={handleEventResize}
      eventMouseEnter={handleEventMouseEnter}
      eventMouseLeave={handleEventMouseLeave}
      datesSet={handleDatesSet}
      dayCellDidMount={(info: any) => {
        const cellDate = info.date.toISOString().split('T')[0];
        const eventCount = calendarEvents.filter(e => {
          const start = e.start as string;
          if (!e.end) return cellDate === start;
          return cellDate >= start && cellDate < (e.end as string);
        }).length;
        const BAR_H = 22;
        const minBars = eventCount === 0 ? 2 : Math.min(eventCount, 6);
        info.el.style.minHeight = `${10 + minBars * BAR_H}px`;
      }}
      locale="zh-cn"
      buttonText={{ today: '今天', month: '月', week: '周', day: '日' }}
      eventContent={(eventInfo: any) => {
        const task = eventInfo.event.extendedProps.task as Task;
        const isArchived = eventInfo.event.extendedProps.archived;
        // isStart/isEnd：该段是否为任务真实起止日（多日任务仅首段/末段为 true，中间段不显示按钮）
        const isStart = eventInfo.isStart;
        const isEnd = eventInfo.isEnd;
        return (
          <div data-task-id={task.id} className="flex items-center gap-1 overflow-hidden px-1 py-0.5 rounded text-xs w-full">
            {/* 左端调节按钮（视觉层，pointer-events-none 让原生 resizer 接收拖拽） */}
            {!isArchived && isStart && <span className="resize-btn resize-btn-start flex-shrink-0" title="拖拽调整开始日期" />}
            {isArchived ? <span className="flex-shrink-0">📦</span> : <span className="flex-shrink-0">{priorityConfig[task.priority]?.icon || '📋'}</span>}
            <span className="truncate min-w-0 flex-1">{eventInfo.event.title}</span>
            {task.tags?.length > 0 && (
              <span className="flex-shrink-0 text-[10px] opacity-70 hidden sm:inline">{task.tags.slice(0, 2).map((t: string) => getTagDisplay(t)).filter(Boolean).join('')}</span>
            )}
            {/* 右端调节按钮 */}
            {!isArchived && isEnd && <span className="resize-btn resize-btn-end flex-shrink-0" title="拖拽调整截止日期" />}
          </div>
        );
      }}
      height="auto"
    />
  ), [currentView, calendarEvents, handleEventClick, handleDateSelect, handleEventDrop, handleEventResize, handleEventMouseEnter, handleEventMouseLeave, handleDatesSet, getTagDisplay]);

  // 联合筛选：面板展示的事件（任务自身命中 → 全部；仅事件命中 → 仅命中事件）
  const getPanelVisibleEvents = useCallback((task: Task): TaskEvent[] => {
    const all = getEventsByTask(task.id);
    if (!searchQuery) return all;
    const tagNames = (task.tags || []).map(tid => tags.find(t => t.id === tid)?.name || '').join(' ');
    const selfMatched = taskSelfMatchesSearch(task, tagNames, searchQuery, useRegex);
    return getVisibleEventsForSearch(all, selfMatched, searchQuery, useRegex);
  }, [getEventsByTask, searchQuery, useRegex, tags]);

  // 面板定位：根据实际事件数估算高度，优先下方 → 溢出则上翻 → 两侧都溢出则 clamp
  const panelEventCount = panelTask ? getPanelVisibleEvents(panelTask).length : 0;
  const estimatedPanelH = Math.min(140 + panelEventCount * 36, 400);
  // 面板定位：从单一锚点数据计算，逻辑集中收敛
  const anchor = panelAnchorRef.current
    ?? { x: panelPos.x, bottom: panelPos.y, top: panelPos.y, left: panelPos.x, right: panelPos.x, preferAbove: false };
  const { left: panelX, top: panelY, width: panelW } = clampPanelPosition(
    anchor.x,
    anchor.bottom,
    360,
    estimatedPanelH,
    undefined,
    undefined,
    anchor.top,
    anchor.preferAbove,
    anchor.left,
    anchor.right,
  );

  // 面板打开期间跟随滚动：日历/窗口滚动后任务条位置变化，重算锚点防止面板漂移
  useEffect(() => {
    if (!showPanel || !panelTask) return;
    let raf = 0;
    const refresh = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const segEl = document.querySelector(`[data-task-id="${panelTask.id}"]`) as HTMLElement | null;
        if (!segEl) return;
        const a = computePanelAnchor(panelTask.id, segEl);
        panelAnchorRef.current = a;
        setPanelPos({ x: a.x, y: a.bottom }); // 触发重渲染，用新几何定位
      });
    };
    window.addEventListener('scroll', refresh, true); // capture 捕获 fc 内部滚动（scroll 不冒泡）
    window.addEventListener('resize', refresh);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', refresh, true);
      window.removeEventListener('resize', refresh);
    };
  }, [showPanel, panelTask]);

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden relative">
      {/* 日历工具栏 */}
      <div className="p-4 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button onClick={goPrev} className="p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg"><ChevronLeft size={18} /></button>
          <button onClick={goToToday} className="px-3 py-1.5 text-sm bg-zinc-100 dark:bg-zinc-800 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-700">今天</button>
          <button onClick={goNext} className="p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg"><ChevronRight size={18} /></button>
          <span className="text-lg font-semibold text-zinc-900 dark:text-white ml-2">{currentTitle}</span>
        </div>
        <div className="flex items-center gap-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg p-1">
          {(['dayGridMonth', 'timeGridWeek', 'timeGridDay'] as ViewMode[]).map((v) => (
            <button key={v} onClick={() => changeView(v)}
              className={`p-1.5 rounded-md transition-all ${currentView === v ? 'bg-white dark:bg-zinc-700 shadow text-violet-600 dark:text-violet-400' : 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700'}`}>
              {v === 'dayGridMonth' ? <Grid3x3 size={16} /> : v === 'timeGridWeek' ? <CalendarIcon size={16} /> : <List size={16} />}
            </button>
          ))}
        </div>
      </div>

      {/* FullCalendar（memoized，面板显隐不重绘） */}
      <div className="calendar-container">
        {calendarComponent}
      </div>

      {/* ========== 悬停面板（可交互） ========== */}
      <AnimatePresence>
        {showPanel && panelTask && (
          <motion.div
            initial={{ opacity: 0, y: -12, scaleY: 0.9 }}
            animate={{ opacity: 1, y: 0, scaleY: 1 }}
            exit={{ opacity: 0, y: -12, scaleY: 0.9 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            className="fixed z-[100] bg-white dark:bg-zinc-800 rounded-2xl shadow-2xl border border-zinc-200 dark:border-zinc-700 overflow-hidden max-h-[calc(100vh-16px)]"
            style={{ left: panelX, top: panelY, width: panelW, transformOrigin: 'top center' }}
            onMouseEnter={handlePanelMouseEnter}
            onMouseLeave={handlePanelMouseLeave}
          >
            {/* 头部信息 */}
            <div className="p-3 pb-1">
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-bold text-zinc-900 dark:text-white text-sm leading-tight break-words flex-1">{panelTask.title}</h4>
                <div className="flex items-start gap-1 flex-shrink-0">
                  <button
                    onClick={() => {
                      setShowPanel(false);
                      setPanelTask(null);
                      onTaskClick(panelTask.id);
                    }}
                    className="p-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors"
                    title="编辑任务"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-zinc-500"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                  </button>
                  <span className={`text-xs px-1.5 py-0.5 rounded-full flex-shrink-0 ${statusConfig[panelTask.status]?.color || ''}`}>
                    {statusConfig[panelTask.status]?.label || '未知'}
                  </span>
                  <div className="flex flex-col items-center gap-1">
                    <button
                      onClick={() => {
                        clearTimers();
                        isMouseInPanelRef.current = false;
                        isMouseOnEventRef.current = false;
                        panelTaskIdRef.current = null;
                        setShowPanel(false);
                        setPanelTask(null);
                      }}
                      className="p-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors"
                      title="关闭"
                    >
                      <X size={14} className="text-zinc-500" />
                    </button>
                    <button
                      onClick={() => {
                        if (confirmingDeleteId === panelTask.id) {
                          handleDeletePanelTask(panelTask.id);
                        } else {
                          setConfirmingDeleteId(panelTask.id);
                        }
                      }}
                      className={`p-1 rounded-lg transition-all ${
                        confirmingDeleteId === panelTask.id
                          ? 'bg-red-500 text-white shadow-lg shadow-red-500/30'
                          : 'text-zinc-400 hover:bg-red-100 dark:hover:bg-red-900/30 hover:text-red-500'
                      }`}
                      title={confirmingDeleteId === panelTask.id ? '点击确认删除' : '删除任务（移至回收站）'}
                    >
                      <motion.div
                        key={confirmingDeleteId === panelTask.id ? 'confirm' : 'trash'}
                        initial={{ scale: 0.6, rotate: -90 }}
                        animate={{ scale: 1, rotate: 0 }}
                        transition={{ type: 'spring', stiffness: 500, damping: 20 }}
                      >
                        {confirmingDeleteId === panelTask.id ? <X size={14} /> : <Trash2 size={14} />}
                      </motion.div>
                    </button>
                  </div>
                </div>
              </div>

              {/* 信息行 */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1">
                <span className="text-xs text-zinc-400">{priorityConfig[panelTask.priority]?.icon} {priorityConfig[panelTask.priority]?.label}</span>
                <span className="text-xs text-zinc-400">🕐 {formatDateOnly(panelTask.createdAt)} 创建</span>
                {panelTask.dueDate && <span className="text-xs text-zinc-400">📅 {panelTask.dueDate}</span>}
                {panelTask.createdBy && <span className="text-xs text-zinc-400">👤 {panelTask.createdBy}</span>}
              </div>

              {/* 快捷起止日期修改 */}
              <div className="flex items-center gap-1.5 mt-2">
                <input
                  type="date"
                  value={panelTask.startDate || (panelTask.createdAt || '').split('T')[0]}
                  disabled={panelTask.archived}
                  onChange={(e) => {
                    e.stopPropagation();
                    const v = e.target.value;
                    updateTask(panelTask.id, { startDate: v || undefined });
                  }}
                  className="flex-1 min-w-0 text-xs p-1 border border-zinc-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-violet-500 disabled:opacity-50"
                  title="开始日期"
                />
                <span className="text-zinc-400 text-xs flex-shrink-0">→</span>
                <input
                  type="date"
                  value={panelTask.dueDate || ''}
                  disabled={panelTask.archived}
                  onChange={(e) => {
                    e.stopPropagation();
                    const v = e.target.value;
                    updateTask(panelTask.id, { dueDate: v || undefined });
                  }}
                  className="flex-1 min-w-0 text-xs p-1 border border-zinc-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 focus:outline-none focus:ring-2 focus:ring-violet-500 disabled:opacity-50"
                  title="截止日期（清空可移除）"
                />
              </div>

              {/* 任务描述 */}
              {panelTask.description && (
                <div className="mt-2 text-zinc-600 dark:text-zinc-400 max-h-24 overflow-y-auto">
                  <RichTextRenderer
                    html={panelTask.description}
                    compact
                    onContentChange={(newHtml) => {
                      updateTask(panelTask.id, { description: newHtml });
                    }}
                  />
                </div>
              )}

              {/* 标签 */}
              {panelTask.tags && panelTask.tags.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {panelTask.tags.slice(0, 5).map(tagId => {
                    const tag = tags.find(t => t.id === tagId);
                    return tag && (
                      <span key={tag.id} className="text-[10px] px-1.5 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-700 text-zinc-500 dark:text-zinc-400">
                        {tag.colorType === 'emoji' ? tag.emoji : '📌'} {tag.name}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 分隔 + 添加事件按钮 */}
            <div className="flex items-center justify-between px-3 py-1">
              <span className="text-[10px] text-zinc-400 font-medium uppercase tracking-wider">事件时间线</span>
              <button
                onClick={handleAddEvent}
                className="text-xs text-violet-600 dark:text-violet-400 hover:text-violet-700 flex items-center gap-0.5"
              >
                <Plus size={10} /> 添加
              </button>
            </div>

            {/* 事件时间线 */}
            <div className="px-3 pb-3 max-h-[240px] overflow-y-auto">
              <EventTimeline
                events={getPanelVisibleEvents(panelTask)}
                tasks={tasks}
                compact
                onToggleComplete={(id) => toggleEventComplete(id)}
                onEditEvent={(evt) => setEditEventData(evt)}
                onDeleteEvent={(id) => deleteEvent(id)}
                onReorder={(orderedIds) => reorderEvents(panelTask.id, orderedIds)}
              />
            </div>

          </motion.div>
        )}
      </AnimatePresence>

      {/* ========== 新建/编辑事件弹窗 ========== */}
      <CreateEventModal
        isOpen={showCreateEvent}
        onClose={() => {
          eventModalOpenRef.current = false;
          setShowCreateEvent(false);
          setCreateEventTaskId('');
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
          eventModalOpenRef.current = false;
          setShowCreateEvent(false);
          setCreateEventTaskId('');
        }}
        defaultType="note"
        initialTaskId={createEventTaskId}
        taskOptions={tasks.filter(t => !t.archived && !t.deleted).map(t => ({ id: t.id, title: t.title }))}
      />

      <CreateEventModal
        isOpen={editEventData !== null}
        onClose={() => setEditEventData(null)}
        onCreate={() => {}}
        onUpdate={(id, updates) => {
          updateEvent(id, updates);
          setEditEventData(null);
        }}
        mode="edit"
        editEvent={editEventData}
      />
    </div>
  );
}

// ========== 导出辅助函数（供测试） ==========

/**
 * 将任务列表转换为 FullCalendar 事件数据。
 * - 已删除任务：跳过
 * - 已归档任务：从 createdAt 跨到 dueDate+1 的灰条（与活跃任务同跨日逻辑，颜色区分）
 * - 活跃任务：从 createdAt 跨到 dueDate+1 的色条（按状态着色）
 */
export function buildCalendarEvents(tasks: Task[]): import('@fullcalendar/core').EventInput[] {
  const result: import('@fullcalendar/core').EventInput[] = [];
  for (const task of tasks.filter(t => !t.deleted)) {
    const startDate = task.startDate || task.createdAt?.split('T')[0];
    if (!startDate) continue;

    const endDate = task.dueDate || startDate;
    const end = new Date(endDate);
    end.setDate(end.getDate() + 1);

    if (task.archived) {
      result.push({
        id: task.id,
        title: task.title,
        start: startDate,
        end: end.toISOString().split('T')[0],
        allDay: true,
        backgroundColor: '#d1d5db',
        borderColor: '#9ca3af',
        textColor: '#6b7280',
        classNames: ['opacity-70'],
        extendedProps: { task, archived: true },
      });
      continue;
    }

    const color = statusColors[task.status] || '#6b7280';

    result.push({
      id: task.id,
      title: task.title,
      start: startDate,
      end: end.toISOString().split('T')[0],
      allDay: true,
      backgroundColor: color,
      borderColor: color,
      textColor: '#ffffff',
      classNames: task.status === 'completed' ? ['opacity-70'] : [],
      extendedProps: { task, archived: false },
    });
  }
  return result;
}

/**
 * 计算悬停面板的 fixed 定位坐标。放置顺序：下方 → 上方 → 右侧 → 左侧
 * （preferAbove 时上方优先），全部放不下时取四侧剩余空间最大的一侧贴边。
 * 面板为 fixed 定位（相对视口），不受日历容器裁剪；返回 width 供面板宽度自适应。
 * @param anchorX 锚点 X（事件条中心）
 * @param anchorY 锚点 Y（事件条底边）
 * @param panelW 面板宽度（默认 360）
 * @param estimatedPanelH 面板预估高度（默认 200，用于判断是否溢出）
 * @param viewportW 视口宽度（默认取 window.innerWidth）
 * @param viewportH 视口高度（默认取 window.innerHeight）
 * @param aboveAnchorY 上翻时的锚点 Y（事件条顶边；缺省 = anchorY）
 * @param preferAbove 优先上翻（任务条下方有续行分段时，面板放上方避免遮挡）
 * @param anchorLeft 事件条左缘 X（提供后启用左侧放置）
 * @param anchorRight 事件条右缘 X（提供后启用右侧放置）
 */
export function clampPanelPosition(
  anchorX: number,
  anchorY: number,
  panelW: number = 360,
  estimatedPanelH: number = 200,
  viewportW?: number,
  viewportH?: number,
  aboveAnchorY?: number,
  preferAbove?: boolean,
  anchorLeft?: number,
  anchorRight?: number,
): { left: number; top: number; width: number } {
  const vw = viewportW ?? (typeof window !== 'undefined' ? window.innerWidth : 1920);
  const vh = viewportH ?? (typeof window !== 'undefined' ? window.innerHeight : 1080);
  const GAP = 4;
  const MARGIN = 8;
  const MIN_SIDE_W = 200; // 侧放最小可用宽度

  const width = Math.min(panelW, vw - MARGIN * 2);
  const clampLeft = Math.max(MARGIN, Math.min(anchorX - width / 2, vw - width - MARGIN * 2));
  const barTop = aboveAnchorY ?? anchorY;

  // 四个放置候选（含剩余空间评估）
  const belowTop = anchorY + GAP;
  const aboveTop = barTop - estimatedPanelH - GAP;
  const belowFits = belowTop + estimatedPanelH <= vh - MARGIN;
  const aboveFits = aboveTop >= MARGIN;

  let sideRight: { left: number; top: number; width: number } | null = null;
  let sideLeft: { left: number; top: number; width: number } | null = null;
  if (anchorLeft !== undefined && anchorRight !== undefined) {
    // 右侧：贴条右缘，宽度取可用空间（不足 MIN_SIDE_W 则不作为候选）
    const rightAvail = vw - MARGIN - (anchorRight + GAP);
    const rw = Math.min(width, rightAvail);
    if (rw >= MIN_SIDE_W) {
      sideRight = {
        left: anchorRight + GAP,
        top: Math.max(MARGIN, Math.min(barTop, vh - estimatedPanelH - MARGIN)),
        width: rw,
      };
    }
    // 左侧：贴条左缘，宽度取可用空间
    const leftAvail = anchorLeft - GAP - MARGIN;
    const lw = Math.min(width, leftAvail);
    if (lw >= MIN_SIDE_W) {
      sideLeft = {
        left: anchorLeft - lw - GAP,
        top: Math.max(MARGIN, Math.min(barTop, vh - estimatedPanelH - MARGIN)),
        width: lw,
      };
    }
  }

  // 按优先级依次尝试
  const candidates: Array<{ place: { left: number; top: number; width: number } | null; fits: boolean }> =
    preferAbove
      ? [
          { place: aboveFits ? { left: clampLeft, top: aboveTop, width } : null, fits: aboveFits },
          { place: belowFits ? { left: clampLeft, top: belowTop, width } : null, fits: belowFits },
          { place: sideRight, fits: !!sideRight },
          { place: sideLeft, fits: !!sideLeft },
        ]
      : [
          { place: belowFits ? { left: clampLeft, top: belowTop, width } : null, fits: belowFits },
          { place: aboveFits ? { left: clampLeft, top: aboveTop, width } : null, fits: aboveFits },
          { place: sideRight, fits: !!sideRight },
          { place: sideLeft, fits: !!sideLeft },
        ];
  for (const c of candidates) {
    if (c.fits && c.place) return c.place;
  }

  // 全部放不下 → 取四侧剩余空间最大的一侧贴边
  const belowRoom = Math.max(0, vh - MARGIN - belowTop);
  const aboveRoom = Math.max(0, aboveTop - MARGIN);
  const rightRoom = anchorRight !== undefined ? Math.max(0, vw - MARGIN - (anchorRight + GAP)) : 0;
  const leftRoom = anchorLeft !== undefined ? Math.max(0, anchorLeft - GAP - MARGIN) : 0;
  const rooms = [
    { room: belowRoom, place: { left: clampLeft, top: Math.max(MARGIN, vh - MARGIN - estimatedPanelH), width } },
    { room: aboveRoom, place: { left: clampLeft, top: Math.max(MARGIN, aboveTop), width } },
    { room: rightRoom, place: sideRight },
    { room: leftRoom, place: sideLeft },
  ];
  let best = rooms[0];
  for (const r of rooms) {
    if (r.place && r.room > best.room) best = r;
  }
  return best.place ?? { left: clampLeft, top: Math.max(MARGIN, belowTop), width };
}
