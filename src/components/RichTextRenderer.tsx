// src/components/RichTextRenderer.tsx — 富文本只读渲染器（用于事件内容、任务描述等展示场景）

import { useMemo, useCallback } from 'react';

interface RichTextRendererProps {
  html: string;
  compact?: boolean;
  truncate?: boolean;
  className?: string;
}

/**
 * 将 TipTap 生成的 HTML 内容渲染为只读富文本。
 * 使用专用 .richtext-content CSS 类（定义于 index.css），不依赖 @tailwindcss/typography 的 prose 高行距。
 */
export default function RichTextRenderer({
  html,
  compact = false,
  truncate = false,
  className = '',
}: RichTextRendererProps) {
  const isPlainText = useMemo(() => {
    return !/<[^>]+>/.test(html);
  }, [html]);

  /**
   * 预处理 HTML：
   * 1. 为没有协议的 href 补齐 https://（避免被浏览器当作相对路径 SPA 内跳转）
   * 2. 为所有 <a> 添加 target="_blank" rel="noopener noreferrer"
   */
  const sanitizedHtml = useMemo(() => {
    return html.replace(
      /<a\s+[^>]*?href="([^"]*)"([^>]*)>/gi,
      (_match, href: string, rest: string) => {
        // 补齐协议：www.xxx.com / xxx.com → https://xxx.com
        let fixedHref = href;
        if (href && !/^(https?:|mailto:|tel:|\/|#)/i.test(href)) {
          fixedHref = `https://${href}`;
        }
        // 确保 target 和 rel 存在
        let attrs = rest;
        if (!/target=/i.test(attrs)) {
          attrs += ' target="_blank"';
        }
        if (!/rel=/i.test(attrs)) {
          attrs += ' rel="noopener noreferrer"';
        }
        return `<a href="${fixedHref}"${attrs}>`;
      }
    );
  }, [html]);

  /** 备用兜底：如果预处理漏了，点击时拦截并新标签页打开 */
  const handleClick = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.tagName === 'A') {
      const href = (target as HTMLAnchorElement).getAttribute('href');
      if (href && !/^(https?:|mailto:|tel:)/i.test(href) && !href.startsWith('/') && !href.startsWith('#')) {
        e.preventDefault();
        window.open(`https://${href}`, '_blank', 'noopener,noreferrer');
      }
    }
  }, []);

  if (!html) {
    return null;
  }

  // 纯文本：直接用 whitespace-pre-wrap 渲染
  if (isPlainText) {
    return (
      <p
        className={`whitespace-pre-wrap ${compact ? 'text-sm' : 'text-sm'} text-zinc-700 dark:text-zinc-300 ${truncate ? 'truncate' : ''} ${className}`}
      >
        {html}
      </p>
    );
  }

  // HTML 富文本：用自定义 richtext-content 样式渲染（行距紧凑，显式定义所有格式）
  return (
    <div
      className={`richtext-content ${compact ? 'richtext-compact' : ''} ${truncate ? 'line-clamp-2' : ''} ${className}`}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
      onClick={handleClick}
    />
  );
}
