// src/utils/searchUtils.ts — 全局搜索共享工具（任务 + 事件联合筛选）

import { Task } from '../store/useTaskStore';
import { TaskEvent } from '../store/useEventStore';

/** 去除富文本 HTML 标签（标签替换为空格，避免词粘连）。批注文字（data-comment）参与搜索。 */
export function stripHtml(html: string): string {
  // 先抽出批注文字（避免被标签剥离时一起删除），去标签后再拼接
  const comments: string[] = [];
  const noComments = html.replace(/data-comment="([^"]*)"/gi, (_m, c: string) => {
    comments.push(c);
    return '';
  });
  const text = noComments.replace(/<[^>]*>/g, ' ');
  return comments.length > 0 ? `${text} ${comments.join(' ')}` : text;
}

/** 大小写不敏感匹配；正则模式语法错误时回退为子串匹配 */
export function matchesQuery(text: string, query: string, useRegex: boolean): boolean {
  if (!query) return true;
  if (useRegex) {
    try {
      return new RegExp(query, 'i').test(text);
    } catch {
      return text.toLowerCase().includes(query.toLowerCase());
    }
  }
  return text.toLowerCase().includes(query.toLowerCase());
}

/**
 * 任务自身字段（标题/发起人/执行者/描述/标签名）是否命中搜索。
 * 命中时该任务的事件时间线应展示全部事件。
 */
export function taskSelfMatchesSearch(
  task: Task,
  tagNames: string,
  query: string,
  useRegex: boolean,
): boolean {
  return (
    matchesQuery(task.title, query, useRegex) ||
    matchesQuery(task.createdBy || '', query, useRegex) ||
    matchesQuery(task.assignedTo || '', query, useRegex) ||
    matchesQuery(stripHtml(task.description || ''), query, useRegex) ||
    matchesQuery(tagNames, query, useRegex)
  );
}

/** 单个事件内容是否命中搜索 */
export function eventMatchesSearch(event: TaskEvent, query: string, useRegex: boolean): boolean {
  return matchesQuery(stripHtml(event.content), query, useRegex);
}

/**
 * 联合筛选：任务通过搜索的条件 = 自身字段命中 OR 任一事件命中。
 */
export function taskPassesSearch(
  task: Task,
  tagNames: string,
  taskEventText: string,
  query: string,
  useRegex: boolean,
): boolean {
  if (!query) return true;
  return (
    taskSelfMatchesSearch(task, tagNames, query, useRegex) ||
    matchesQuery(taskEventText, query, useRegex)
  );
}

/**
 * 联合筛选：任务卡片应展示的事件集合。
 * - 任务自身命中搜索 → 展示全部事件
 * - 仅事件命中 → 只展示命中的事件（让用户看到具体哪条命中）
 */
export function getVisibleEventsForSearch(
  allTaskEvents: TaskEvent[],
  taskSelfMatched: boolean,
  query: string,
  useRegex: boolean,
): TaskEvent[] {
  if (!query) return allTaskEvents;
  if (taskSelfMatched) return allTaskEvents;
  return allTaskEvents.filter(ev => eventMatchesSearch(ev, query, useRegex));
}
