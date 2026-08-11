// src/components/TaskGroupCard.tsx — 任务组容器卡片（Notion Toggle 风格）

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, ChevronRight, Trash2, X, Plus } from 'lucide-react';
import { useTaskStore, TaskGroup, Task } from '../store/useTaskStore';
import { useEventStore } from '../store/useEventStore';
import { getTagDisplay, getTagColorClass } from '../utils/tagUtils';

interface TaskGroupCardProps {
  group: TaskGroup;
  tags: import('../store/useTaskStore').Tag[];
  onTaskClick: (taskId: string) => void;
}

const priorityIcons: Record<string, string> = { high: '🔥', medium: '⭐', low: '🌱' };

export default function TaskGroupCard({ group, tags, onTaskClick }: TaskGroupCardProps) {
  const { tasks, updateTaskGroup, deleteTaskGroup, removeTaskFromGroup, addTask, addTaskToGroup } = useTaskStore();
  const [collapsed, setCollapsed] = useState(group.collapsed ?? false);
  const [showAddTasks, setShowAddTasks] = useState(false);

  const groupTasks: Task[] = tasks
    .filter(t => t.groupId === group.id && !t.deleted)
    .sort((a, b) => (a.groupOrder ?? 0) - (b.groupOrder ?? 0));

  // 派生状态
  const activeTasks = groupTasks.filter(t => !t.archived);
  const allDone = activeTasks.length > 0 && activeTasks.every(t => t.status === 'completed');
  const anyProgress = activeTasks.some(t => t.status === 'in-progress');
  const derivedStatus = allDone ? 'completed' : anyProgress ? 'in-progress' : 'pending';

  const statusColors: Record<string, string> = {
    pending: 'border-l-orange-400',
    'in-progress': 'border-l-blue-400',
    completed: 'border-l-green-400',
  };

  const toggleCollapse = () => {
    setCollapsed(!collapsed);
    updateTaskGroup(group.id, { collapsed: !collapsed });
  };

  const handleDeleteGroup = () => {
    if (confirm(`删除任务组「${group.name}」及其所有 ${groupTasks.length} 个任务？`)) {
      deleteTaskGroup(group.id);
    }
  };

  const handleAddTask = () => {
    const title = prompt('子任务标题：');
    if (title?.trim()) {
      const taskId = crypto.randomUUID();
      addTask({
        id: taskId,
        title: title.trim(),
        priority: 'medium',
        status: 'pending',
        tags: [],
        groupId: group.id,
        groupOrder: groupTasks.length + 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        archived: false,
        deleted: false,
      });
      // 同步更新组的 taskIds
      updateTaskGroup(group.id, { taskIds: [...group.taskIds, taskId] });
    }
  };

  return (
    <div className={`bg-white dark:bg-zinc-900 rounded-2xl shadow-lg border-l-4 ${statusColors[derivedStatus]} border border-zinc-200 dark:border-zinc-800 overflow-hidden mb-4`}>
      {/* 组头部 */}
      <div className="flex items-center gap-2 px-4 py-3 bg-violet-50/30 dark:bg-violet-900/10">
        <button onClick={toggleCollapse} className="p-0.5 text-violet-500 hover:bg-violet-100 dark:hover:bg-violet-800/50 rounded transition-colors">
          {collapsed ? <ChevronRight size={18} /> : <ChevronDown size={18} />}
        </button>
        <span className="text-sm font-semibold text-violet-700 dark:text-violet-400 flex-1">
          📁 {group.name}
        </span>
        <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${
          derivedStatus === 'completed' ? 'bg-green-100 text-green-600' :
          derivedStatus === 'in-progress' ? 'bg-blue-100 text-blue-600' :
          'bg-zinc-100 text-zinc-500'
        }`}>
          {groupTasks.length}个任务 · {derivedStatus === 'completed' ? '已完成' : derivedStatus === 'in-progress' ? '进行中' : '待办'}
        </span>
        <button onClick={handleAddTask} className="p-1 rounded text-violet-400 hover:bg-violet-100 dark:hover:bg-violet-800/50" title="新建任务入组">
          <Plus size={14} />
        </button>
        <button
          onClick={() => setShowAddTasks(!showAddTasks)}
          className={`text-[10px] px-2 py-1 rounded transition-colors ${showAddTasks ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-400 hover:text-violet-500'}`}
          title="添加已有任务"
        >
          添加已有
        </button>
        <button onClick={handleDeleteGroup} className="p-1 rounded text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20" title="删除组">
          <Trash2 size={14} />
        </button>
      </div>

      {/* 任务列表（Notion Toggle 展开） */}
      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="px-3 py-2 space-y-1">
              {groupTasks.length === 0 ? (
                <p className="text-xs text-zinc-400 text-center py-4">暂无任务</p>
              ) : (
                groupTasks.map((task, idx) => {
                  const taskTags = (task.tags || []).map(tid => tags.find(t => t.id === tid)).filter(Boolean);
                  return (
                    <div
                      key={task.id}
                      onClick={() => onTaskClick(task.id)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-all group/item ${
                        task.status === 'completed'
                          ? 'bg-zinc-50 dark:bg-zinc-800/30 border-zinc-100 dark:border-zinc-700'
                          : 'bg-white dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 hover:shadow-sm'
                      }`}
                    >
                      <span className="text-[10px] text-zinc-400 w-5 text-right flex-shrink-0">{idx + 1}</span>
                      <span className="text-xs">{priorityIcons[task.priority] || '📋'}</span>
                      <span className={`text-sm flex-1 truncate ${task.status === 'completed' ? 'line-through text-zinc-400' : 'text-zinc-700 dark:text-zinc-300'}`}>
                        {task.title}
                      </span>
                      {task.dueDate && (
                        <span className="text-[10px] text-zinc-400 flex-shrink-0">{task.dueDate}</span>
                      )}
                      {taskTags.slice(0, 2).map(tag => tag && (
                        <span key={tag.id} className="text-[10px] text-zinc-400 flex-shrink-0 hidden sm:inline">
                          {getTagDisplay(tag)}
                        </span>
                      ))}
                      <button
                        onClick={(e) => { e.stopPropagation(); removeTaskFromGroup(task.id); }}
                        className="p-0.5 rounded text-zinc-300 hover:text-red-400 opacity-0 group-hover/item:opacity-100 transition-all"
                        title="移出组"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  );
                })
              )}

              {/* 添加已有任务到组 */}
              {showAddTasks && (() => {
                const ungrouped = tasks.filter(t => !t.groupId && !t.deleted && !t.archived);
                return (
                  <div className="border-t border-violet-100 dark:border-violet-800 px-3 py-2">
                    <span className="text-[10px] text-zinc-400">
                      {ungrouped.length > 0 ? '点击加入组：' : '没有未分组任务'}
                    </span>
                    <div className="mt-1 space-y-0.5 max-h-32 overflow-y-auto">
                      {ungrouped.slice(0, 10).map(t => (
                        <button
                          key={t.id}
                          onClick={() => {
                            addTaskToGroup(t.id, group.id);
                            if (ungrouped.length <= 1) setShowAddTasks(false);
                          }}
                          className="w-full text-left text-xs px-2 py-1 rounded hover:bg-violet-50 dark:hover:bg-violet-900/20 flex items-center gap-1.5"
                        >
                          <span className="text-violet-400">+</span>
                          <span className="truncate flex-1">{t.title}</span>
                          <span className="text-zinc-400 text-[10px]">{t.status === 'completed' ? '✅' : t.status === 'in-progress' ? '🔄' : '📋'}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
