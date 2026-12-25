// src/store/useTaskStore.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { useTaskStore } from './useTaskStore';
import { useEventStore, type TaskEvent } from './useEventStore';

function makeEvent(overrides: Partial<TaskEvent> = {}): TaskEvent {
  return {
    id: 'e1',
    taskId: '1',
    type: 'note',
    content: '事件内容',
    timestamp: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    userId: 'u1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    order: 0,
    deleted: false,
    ...overrides,
  };
}

describe('useTaskStore', () => {
  beforeEach(() => {
    // 重置 store 状态
    useTaskStore.setState({
      tasks: [],
      tags: [],
      sidebarOpen: true,
      selectedTaskId: null,
      showArchived: false,
      showTrash: false,
      archiveSettings: { autoArchiveDays: 7, enabled: true },
    });
  });

  // ========== Task CRUD ==========

  describe('addTask', () => {
    it('添加任务并设置默认值', () => {
      useTaskStore.getState().addTask({
        id: '1',
        title: '测试任务',
        priority: 'medium',
        status: 'pending',
        tags: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        archived: false,
        deleted: false,
      });

      const tasks = useTaskStore.getState().tasks;
      expect(tasks).toHaveLength(1);
      expect(tasks[0].title).toBe('测试任务');
      expect(tasks[0].archived).toBe(false);
      expect(tasks[0].deleted).toBe(false);
    });
  });

  describe('updateTask', () => {
    it('更新任务字段', () => {
      useTaskStore.getState().addTask({
        id: '1', title: '旧标题', priority: 'low', status: 'pending',
        tags: [], createdAt: '', updatedAt: '', archived: false, deleted: false,
      });

      useTaskStore.getState().updateTask('1', { title: '新标题', priority: 'high' });
      const task = useTaskStore.getState().tasks[0];
      expect(task.title).toBe('新标题');
      expect(task.priority).toBe('high');
    });

    it('完成时自动设置 completedAt', () => {
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'pending',
        tags: [], createdAt: '', updatedAt: '', archived: false, deleted: false,
      });

      useTaskStore.getState().updateTask('1', { status: 'completed' });
      const task = useTaskStore.getState().tasks[0];
      expect(task.status).toBe('completed');
      expect(task.completedAt).toBeDefined();
    });
  });

  describe('deleteTask', () => {
    it('软删除（标记 deleted=true）', () => {
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'pending',
        tags: [], createdAt: '', updatedAt: '', archived: false, deleted: false,
      });

      useTaskStore.getState().deleteTask('1');
      const task = useTaskStore.getState().tasks[0];
      expect(task.deleted).toBe(true);
      expect(task.deletedAt).toBeDefined();
    });

    it('删除任务级联软删除事件，恢复任务只恢复级联删除的事件', () => {
      useEventStore.setState({
        events: [
          makeEvent({ id: 'e1' }),
          makeEvent({ id: 'e2' }),
        ],
      });
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'pending',
        tags: [], createdAt: '', updatedAt: '', archived: true, deleted: false,
      });

      // e1 被用户单独删除，e2 随任务删除
      useEventStore.getState().deleteEvent('e1');
      useTaskStore.getState().deleteTask('1');

      let events = useEventStore.getState().events;
      expect(events.find(e => e.id === 'e1')?.metadata?.deletedBy).toBe('event');
      expect(events.find(e => e.id === 'e2')?.deleted).toBe(true);
      expect(events.find(e => e.id === 'e2')?.metadata?.deletedBy).toBe('task');

      useTaskStore.getState().restoreTask('1');

      const task = useTaskStore.getState().tasks[0];
      expect(task.deleted).toBe(false);
      expect(task.archived).toBe(true);

      events = useEventStore.getState().events;
      expect(events.find(e => e.id === 'e1')?.deleted).toBe(true);
      expect(events.find(e => e.id === 'e2')?.deleted).toBe(false);
      expect(events.find(e => e.id === 'e2')?.deletedAt).toBeUndefined();
    });
  });

  describe('permanentDeleteTask', () => {
    it('已弃用：转为软删除，标记 deleted=true', () => {
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'pending',
        tags: [], createdAt: '', updatedAt: '', archived: false, deleted: false,
      });

      useTaskStore.getState().permanentDeleteTask('1');
      const task = useTaskStore.getState().tasks[0];
      expect(task.deleted).toBe(true);
      expect(task.deletedAt).toBeDefined();
    });
  });

  // ========== 归档 / 恢复 ==========

  describe('archiveTask / unarchiveTask', () => {
    it('归档任务', () => {
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'completed',
        tags: [], createdAt: '', updatedAt: '', archived: false, deleted: false,
      });

      useTaskStore.getState().archiveTask('1');
      const task = useTaskStore.getState().tasks[0];
      expect(task.archived).toBe(true);
      expect(task.archivedAt).toBeDefined();
    });

    it('取消归档', () => {
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'completed',
        tags: [], createdAt: '', updatedAt: '', archived: true, deleted: false,
      });

      useTaskStore.getState().unarchiveTask('1');
      const task = useTaskStore.getState().tasks[0];
      expect(task.archived).toBe(false);
      expect(task.archivedAt).toBeUndefined();
    });
  });

  // ========== 回收站 ==========

  describe('restoreTask', () => {
    it('从回收站恢复到归档', () => {
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'pending',
        tags: [], createdAt: '', updatedAt: '', archived: false, deleted: true,
      });

      useTaskStore.getState().restoreTask('1');
      const task = useTaskStore.getState().tasks[0];
      expect(task.deleted).toBe(false);
      expect(task.archived).toBe(true);  // 关键规则：恢复到归档
      expect(task.deletedAt).toBeUndefined();
    });
  });

  describe('emptyTrash', () => {
    it('已弃用：不执行任何操作（7天自动清理）', () => {
      useTaskStore.setState({
        tasks: [
          { id: '1', title: '正常', priority: 'low' as const, status: 'pending' as const,
            tags: [], createdAt: '', updatedAt: '', archived: false, deleted: false },
          { id: '2', title: '已删除', priority: 'low' as const, status: 'pending' as const,
            tags: [], createdAt: '', updatedAt: '', archived: false, deleted: true },
        ],
      });

      useTaskStore.getState().emptyTrash();
      const tasks = useTaskStore.getState().tasks;
      expect(tasks).toHaveLength(2); // 不变
    });
  });

  // ========== Tag CRUD ==========

  describe('addTag / updateTag / deleteTag', () => {
    it('添加标签', () => {
      useTaskStore.getState().addTag({
        id: 't1', name: '工作', parentId: null,
        colorType: 'emoji', emoji: '💼', level: 0, order: 0,
      });
      expect(useTaskStore.getState().tags).toHaveLength(1);
    });

    it('删除标签同时清理任务的引用', () => {
      useTaskStore.getState().addTag({
        id: 't1', name: '工作', parentId: null,
        colorType: 'emoji', emoji: '💼', level: 0, order: 0,
      });
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'pending',
        tags: ['t1'], createdAt: '', updatedAt: '', archived: false, deleted: false,
      });

      useTaskStore.getState().deleteTag('t1');
      expect(useTaskStore.getState().tags).toHaveLength(0);
      expect(useTaskStore.getState().tasks[0].tags).toHaveLength(0);
    });
  });

  // ========== autoArchiveTasks ==========

  describe('autoArchiveTasks', () => {
    it('自动归档超时的已完成任务', () => {
      const longAgo = new Date();
      longAgo.setDate(longAgo.getDate() - 30);
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'completed',
        tags: [], createdAt: '', updatedAt: '',
        completedAt: longAgo.toISOString(),
        archived: false, deleted: false,
      });

      useTaskStore.getState().autoArchiveTasks();
      const task = useTaskStore.getState().tasks[0];
      expect(task.archived).toBe(true);
    });

    it('不归档未完成的任务', () => {
      const longAgo = new Date();
      longAgo.setDate(longAgo.getDate() - 30);
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'in-progress',
        tags: [], createdAt: '', updatedAt: '',
        completedAt: longAgo.toISOString(),
        archived: false, deleted: false,
      });

      useTaskStore.getState().autoArchiveTasks();
      const task = useTaskStore.getState().tasks[0];
      expect(task.archived).toBe(false);
    });

    it('disabled 时不自动归档', () => {
      useTaskStore.getState().updateArchiveSettings({ enabled: false });
      const longAgo = new Date();
      longAgo.setDate(longAgo.getDate() - 30);
      useTaskStore.getState().addTask({
        id: '1', title: 'T', priority: 'low', status: 'completed',
        tags: [], createdAt: '', updatedAt: '',
        completedAt: longAgo.toISOString(),
        archived: false, deleted: false,
      });

      useTaskStore.getState().autoArchiveTasks();
      const task = useTaskStore.getState().tasks[0];
      expect(task.archived).toBe(false);
    });
  });
});
