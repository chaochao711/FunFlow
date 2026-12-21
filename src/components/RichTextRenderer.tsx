// src/components/RichTextRenderer.tsx — 富文本只读渲染器（用于事件内容、任务描述等展示场景）

import { useState, useMemo, useCallback, useEffect, useRef, useReducer } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X, MessageSquarePlus, Trash2 } from 'lucide-react';
import { formatRelativeTime } from '../utils/dateUtils';

interface RichTextRendererProps {
  html: string;
  compact?: boolean;
  truncate?: boolean;
  className?: string;
  /** 批注被编辑/删除后回调新 HTML（未提供时右键菜单不可用） */
  onContentChange?: (html: string) => void;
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
  onContentChange,
}: RichTextRendererProps) {
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  // 批注悬浮提示 + 右键编辑菜单
  const [annotationTip, setAnnotationTip] = useState<{
    x: number; y: number; comment: string; at: string; updated: string;
  } | null>(null);
  const [annotationMenu, setAnnotationMenu] = useState<{
    x: number; y: number; span: HTMLSpanElement;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const isPlainText = useMemo(() => {
    return !/<[^>]+>/.test(html);
  }, [html]);

  /**
   * 预处理 HTML：
   * 1. 为没有协议的 href 补齐 https://（避免被浏览器当作相对路径 SPA 内跳转）
   * 2. 为所有 <a> 添加 target="_blank" rel="noopener noreferrer"
   * 3. 移除空段落（列表退出后遗留的空行不展示）
   */
  const sanitizedHtml = useMemo(() => {
    const sanitized = html.replace(
      /<a\s+[^>]*?href="([^"]*)"([^>]*)>/gi,
      (_match, href: string, rest: string) => {
        let fixedHref = href;
        if (href && !/^(https?:|mailto:|tel:|\/|#)/i.test(href)) {
          fixedHref = `https://${href}`;
        }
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
    return removeEmptyParagraphs(sanitized);
  }, [html]);

  /** 点击处理：链接 → 新标签页 / 图片 → 放大预览 */
  const handleClick = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.tagName === 'IMG') {
      const src = (target as HTMLImageElement).getAttribute('src');
      if (src) {
        e.preventDefault();
        setLightboxSrc(src);
      }
      return;
    }
    if (target.tagName === 'A') {
      const href = (target as HTMLAnchorElement).getAttribute('href');
      if (href && !/^(https?:|mailto:|tel:)/i.test(href) && !href.startsWith('/') && !href.startsWith('#')) {
        e.preventDefault();
        window.open(`https://${href}`, '_blank', 'noopener,noreferrer');
      }
    }
  }, []);

  /** 悬浮批注 → 显示提示 */
  const handleMouseOver = useCallback((e: React.MouseEvent) => {
    const target = (e.target as HTMLElement).closest('.annotation') as HTMLElement | null;
    if (!target) { setAnnotationTip(null); return; }
    const rect = target.getBoundingClientRect();
    const TIP_W = 280;
    const TIP_H = 76; // tooltip 预估高度
    const above = rect.top - TIP_H - 8;
    const below = rect.bottom + 8;
    setAnnotationTip({
      x: Math.max(8, Math.min(rect.left + rect.width / 2 - TIP_W / 2, window.innerWidth - TIP_W - 8)),
      // 下方放不下时翻到上方
      y: below + TIP_H > window.innerHeight && above >= 8 ? above : Math.min(below, window.innerHeight - TIP_H - 8),
      comment: target.getAttribute('data-comment') || '',
      at: target.getAttribute('data-at') || '',
      updated: target.getAttribute('data-updated') || '',
    });
  }, []);

  /** 离开批注 → 隐藏提示 */
  const handleMouseOut = useCallback((e: React.MouseEvent) => {
    const related = e.relatedTarget as HTMLElement | null;
    if (related && (related.closest('.annotation') || related.closest('[data-annotation-ui]'))) return;
    setAnnotationTip(null);
  }, []);

  /** 右键批注 → 编辑菜单 */
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    const target = (e.target as HTMLElement).closest('.annotation') as HTMLElement | null;
    if (!target) return;
    e.preventDefault();
    setAnnotationTip(null);
    if (!onContentChange) return;
    setAnnotationMenu({ x: e.clientX, y: e.clientY, span: target as HTMLSpanElement });
  }, [onContentChange]);

  /** 编辑批注文字 */
  const editAnnotation = useCallback(() => {
    if (!annotationMenu || !onContentChange) return;
    const span = annotationMenu.span;
    const current = span.getAttribute('data-comment') || '';
    const text = prompt('编辑批注：', current);
    if (text === null) { setAnnotationMenu(null); return; }
    if (!text.trim()) {
      // 清空 → 删除批注
      span.replaceWith(...Array.from(span.childNodes));
    } else {
      const now = new Date().toISOString();
      span.setAttribute('data-comment', text.trim());
      if (!span.getAttribute('data-at')) span.setAttribute('data-at', now);
      span.setAttribute('data-updated', now);
    }
    if (containerRef.current) onContentChange(containerRef.current.innerHTML);
    setAnnotationMenu(null);
  }, [annotationMenu, onContentChange]);

  /** 删除批注（保留正文） */
  const deleteAnnotation = useCallback(() => {
    if (!annotationMenu || !onContentChange) return;
    const span = annotationMenu.span;
    span.replaceWith(...Array.from(span.childNodes));
    if (containerRef.current) onContentChange(containerRef.current.innerHTML);
    setAnnotationMenu(null);
  }, [annotationMenu, onContentChange]);

  // 关闭批注菜单（点击外部 / ESC）
  useEffect(() => {
    if (!annotationMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-annotation-ui]')) setAnnotationMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAnnotationMenu(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [annotationMenu]);

  if (!html) {
    return null;
  }

  // 纯文本
  if (isPlainText) {
    return (
      <p
        className={`whitespace-pre-wrap ${compact ? 'text-sm' : 'text-sm'} text-zinc-700 dark:text-zinc-300 ${truncate ? 'truncate' : ''} ${className}`}
      >
        {html}
      </p>
    );
  }

  return (
    <>
      <div
        ref={containerRef}
        className={`richtext-content ${compact ? 'richtext-compact' : ''} ${truncate ? 'line-clamp-2' : ''} ${className}`}
        dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
        onClick={handleClick}
        onMouseOver={handleMouseOver}
        onMouseOut={handleMouseOut}
        onContextMenu={handleContextMenu}
      />

      {/* 批注悬浮提示（Portal 到 body，摆脱 transformed 祖先的 fixed 定位干扰） */}
      {annotationTip && createPortal(
        <div
          data-annotation-ui
          className="fixed z-[150] w-[280px] bg-white dark:bg-zinc-800 border border-amber-300 dark:border-amber-700 rounded-xl shadow-xl p-2.5 pointer-events-none"
          style={{ left: annotationTip.x, top: annotationTip.y }}
        >
          <div className="text-sm text-zinc-800 dark:text-zinc-100 whitespace-pre-wrap break-words">
            {annotationTip.comment}
          </div>
          <div className="text-[10px] text-zinc-400 mt-1.5">
            批注于 {formatRelativeTime(annotationTip.at).full}
            {annotationTip.updated && annotationTip.updated !== annotationTip.at && (
              <span> · 修改于 {formatRelativeTime(annotationTip.updated).full}</span>
            )}
          </div>
        </div>,
        document.body,
      )}

      {/* 批注右键编辑菜单 */}
      {/* 批注右键编辑菜单（Portal 到 body） */}
      {createPortal(
        <AnimatePresence>
          {annotationMenu && (
            <motion.div
              data-annotation-ui
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.12 }}
              className="fixed z-[150] bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl shadow-xl py-1 min-w-[140px]"
              style={{ left: Math.min(annotationMenu.x, window.innerWidth - 160), top: Math.min(annotationMenu.y, window.innerHeight - 100) }}
            >
              <button
                onClick={editAnnotation}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-left"
              >
                <MessageSquarePlus size={14} className="text-amber-500" />
                编辑批注
              </button>
              <button
                onClick={deleteAnnotation}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 text-left"
              >
                <Trash2 size={14} />
                删除批注
              </button>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* 图片灯箱 */}
      <AnimatePresence>
        {lightboxSrc && (
          <ZoomableLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />
        )}
      </AnimatePresence>
    </>
  );
}

// ===== 可缩放拖拽的图片灯箱 =====

interface TransformState {
  scale: number;
  x: number;
  y: number;
}

type TransformAction =
  | { type: 'ZOOM_TO_CURSOR'; cx: number; cy: number; mouseX: number; mouseY: number; factor: number }
  | { type: 'ZOOM_CENTER'; factor: number }
  | { type: 'PAN'; dx: number; dy: number }
  | { type: 'SET'; scale: number; x: number; y: number }
  | { type: 'SET_SCALE'; scale: number };

function transformReducer(state: TransformState, action: TransformAction): TransformState {
  switch (action.type) {
    case 'ZOOM_TO_CURSOR': {
      const { cx, cy, mouseX, mouseY, factor } = action;
      const next = Math.max(0.2, Math.min(10, state.scale * factor));
      const ratio = next / state.scale;
      return {
        scale: next,
        x: mouseX - cx - (mouseX - cx - state.x) * ratio,
        y: mouseY - cy - (mouseY - cy - state.y) * ratio,
      };
    }
    case 'ZOOM_CENTER': {
      const next = Math.max(0.2, Math.min(10, state.scale * action.factor));
      const ratio = next / state.scale;
      return {
        scale: next,
        x: state.x * ratio,
        y: state.y * ratio,
      };
    }
    case 'PAN': {
      return {
        ...state,
        x: state.x + action.dx,
        y: state.y + action.dy,
      };
    }
    case 'SET': {
      return { scale: action.scale, x: action.x, y: action.y };
    }
    case 'SET_SCALE': {
      return { ...state, scale: action.scale };
    }
  }
}

function ZoomableLightbox({ src, onClose }: { src: string; onClose: () => void }) {
  const [transform, dispatch] = useReducer(transformReducer, { scale: 1, x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [imgNatural, setImgNatural] = useState({ w: 0, h: 0 });
  const dragStart = useRef({ x: 0, y: 0 });
  const transformRef = useRef(transform);
  transformRef.current = transform;
  const containerRef = useRef<HTMLDivElement>(null);

  // 图片加载后计算默认缩放
  const handleImgLoad = useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
    const nw = e.currentTarget.naturalWidth;
    const nh = e.currentTarget.naturalHeight;
    setImgNatural({ w: nw, h: nh });
    if (nw && nh && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const margin = 100;
      const fitScale = Math.max(0.2, Math.min(
        1.2,
        (rect.width - margin) / nw,
        (rect.height - margin) / nh,
      ));
      dispatch({ type: 'SET_SCALE', scale: fitScale });
    }
  }, []);

  const reset = useCallback(() => onClose(), [onClose]);

  // ESC
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') reset(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reset]);

  // 滚轮缩放 → 原子更新
  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    dispatch({
      type: 'ZOOM_TO_CURSOR',
      cx: rect.width / 2,
      cy: rect.height / 2,
      mouseX: e.clientX - rect.left,
      mouseY: e.clientY - rect.top,
      factor: e.deltaY > 0 ? 0.9 : 1.1,
    });
  }, []);

  // 拖拽
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button === 0 || e.button === 1) {
      e.preventDefault();
      setIsDragging(true);
      dragStart.current = { x: e.clientX, y: e.clientY };
    }
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: MouseEvent) => {
      dispatch({
        type: 'PAN',
        dx: e.clientX - dragStart.current.x,
        dy: e.clientY - dragStart.current.y,
      });
      dragStart.current = { x: e.clientX, y: e.clientY };
    };
    const onUp = () => setIsDragging(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDragging]);

  // 按钮缩放（中心锚点）
  const zoomCenter = useCallback((factor: number) => {
    dispatch({ type: 'ZOOM_CENTER', factor });
  }, []);

  // 双击
  const handleDoubleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const margin = 100;
    const fitScale = imgNatural.w && imgNatural.h
      ? Math.max(0.2, Math.min(1.2, (rect.width - margin) / imgNatural.w, (rect.height - margin) / imgNatural.h))
      : 1;

    if (transformRef.current.scale > fitScale * 1.3) {
      dispatch({ type: 'SET', scale: fitScale, x: 0, y: 0 });
    } else {
      dispatch({ type: 'SET', scale: 2, x: 0, y: 0 });
    }
  }, [imgNatural]);

  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="fixed inset-0 z-[200] bg-black/90 overflow-hidden select-none"
      onClick={reset}
      onWheel={handleWheel}
    >
      {/* 顶部工具栏 */}
      <div className="absolute top-0 left-0 right-0 z-10 flex items-center justify-between px-4 py-3">
        <span className="text-white/60 text-sm tabular-nums">
          {Math.round(transform.scale * 100)}%
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={(e) => { e.stopPropagation(); zoomCenter(1.25); }}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-sm transition-colors"
            title="放大"
          >
            +
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); zoomCenter(0.8); }}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-sm transition-colors"
            title="缩小"
          >
            −
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); dispatch({ type: 'SET', scale: 1, x: 0, y: 0 }); }}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs transition-colors"
            title="实际大小"
          >
            1:1
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); reset(); }}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {/* 图片 */}
      <motion.img
        src={src}
        alt="预览"
        draggable={false}
        onLoad={handleImgLoad}
        className={`absolute top-1/2 left-1/2 max-w-none rounded-lg shadow-2xl ${isDragging ? 'cursor-grabbing' : transform.scale > 1 ? 'cursor-grab' : 'cursor-default'}`}
        style={{
          transform: `translate(calc(-50% + ${transform.x}px), calc(-50% + ${transform.y}px)) scale(${transform.scale})`,
        }}
        onClick={(e) => { e.stopPropagation(); }}
        onDoubleClick={handleDoubleClick}
        onMouseDown={handleMouseDown}
      />
    </motion.div>
  );
}

// ===== 工具：移除空段落 =====

/**
 * 判断段落是否为空：无文本、无图片/链接等有内容元素。
 * `<p></p>`、`<p>&nbsp;</p>`、`<p><br></p>` 均视为空段落。
 */
function isEmptyParagraph(p: Element): boolean {
  const text = (p.textContent || '').replace(/ /g, '').trim();
  if (text) return false;
  // 有实际内容元素（图片/链接/代码等）则不算空
  return !p.querySelector('img, a, code, strong, em, iframe');
}

/** 移除所有空段落（列表退出后遗留的空行不展示） */
function removeEmptyParagraphs(html: string): string {
  if (!html || typeof DOMParser === 'undefined') return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('p').forEach(p => {
    if (isEmptyParagraph(p)) p.remove();
  });
  return doc.body.innerHTML;
}
