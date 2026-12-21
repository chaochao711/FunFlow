// src/utils/searchUtils.test.ts — 搜索工具测试

import { describe, it, expect } from 'vitest';
import { stripHtml, matchesQuery, eventMatchesSearch } from './searchUtils';
import type { TaskEvent } from '../store/useEventStore';

describe('stripHtml', () => {
  it('去除 HTML 标签', () => {
    expect(stripHtml('<p>买菜</p>')).toContain('买菜');
    expect(stripHtml('<h1>标题</h1>')).not.toContain('<h1>');
  });

  it('批注文字参与搜索', () => {
    const html = '<p>买菜<span class="annotation" data-comment="补充预算" data-at="2026-08-25T10:00">预算</span></p>';
    expect(stripHtml(html)).toContain('补充预算');
    expect(stripHtml(html)).toContain('买菜');
    expect(stripHtml(html)).toContain('预算');
  });
});

describe('matchesQuery', () => {
  it('普通模式大小写不敏感子串匹配', () => {
    expect(matchesQuery('买菜', '买', false)).toBe(true);
    expect(matchesQuery('Task', 'task', false)).toBe(true);
    expect(matchesQuery('买菜', '卖肉', false)).toBe(false);
  });

  it('空查询恒真', () => {
    expect(matchesQuery('任意', '', false)).toBe(true);
  });

  it('正则模式', () => {
    expect(matchesQuery('买菜123', '^买', true)).toBe(true);
    expect(matchesQuery('买菜123', '\\d+', true)).toBe(true);
  });

  it('无效正则回退为子串匹配', () => {
    // 'a(b' 是无效正则（括号未闭合），但它是 'a(b' 的子串 → 回退逻辑命中
    expect(matchesQuery('a(b', 'a(b', true)).toBe(true);
  });
});

describe('eventMatchesSearch', () => {
  const baseEvent = {
    id: 'e1',
    taskId: 't1',
    type: 'note',
    content: '',
    timestamp: '',
    createdAt: '',
    userId: '',
  } as TaskEvent;

  it('事件正文命中', () => {
    expect(eventMatchesSearch({ ...baseEvent, content: '<p>买菜</p>' }, '买菜', false)).toBe(true);
  });

  it('批注文字命中', () => {
    const content = '<p>买菜<span class="annotation" data-comment="补充了葱">预算</span></p>';
    expect(eventMatchesSearch({ ...baseEvent, content }, '葱', false)).toBe(true);
  });
});
