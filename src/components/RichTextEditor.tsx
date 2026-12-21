// src/components/RichTextEditor.tsx — 富文本编辑器（基于 TipTap）

import { useRef, useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Extension } from '@tiptap/core';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import {
  Bold, Italic, Strikethrough, List, ListOrdered, Quote,
  Undo, Redo, Link as LinkIcon, Image as ImageIcon,
  Heading1, Heading2, Palette, SeparatorHorizontal, MessageSquarePlus, Trash2,
} from 'lucide-react';
import { Annotation } from '../utils/annotationExtension';
import { formatRelativeTime } from '../utils/dateUtils';
import { TextSelection } from '@tiptap/pm/state';

/** 5 个固定颜色色块 */
const COLOR_SWATCHES = [
  { value: '#ef4444', label: '红色' },
  { value: '#f97316', label: '橙色' },
  { value: '#eab308', label: '黄色' },
  { value: '#22c55e', label: '绿色' },
  { value: '#3b82f6', label: '蓝色' },
];

/** Tab 缩进扩展：列表内缩进/提升子项，普通段落插入缩进（全角空格不折叠） */
const TabIndent = Extension.create({
  name: 'tabIndent',
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        // 列表内：保持 TipTap 默认的缩进列表项行为
        if (editor.isActive('bulletList') || editor.isActive('orderedList')) {
          return editor.chain().sinkListItem('listItem').run();
        }
        const { state } = editor;
        const { from, to, empty } = state.selection;

        if (!empty) {
          // 多选：为选区内每个段落开头插入缩进（从后往前，避免位置偏移）
          const insertPts: number[] = [];
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name === 'paragraph') insertPts.push(pos);
            return true;
          });
          if (insertPts.length > 0) {
            const tr = state.tr;
            insertPts.sort((a, b) => b - a); // 逆序插入
            insertPts.forEach(p => tr.insertText('　　', p));
            editor.view.dispatch(tr);
            return true;
          }
        }
        // 单光标：插入两个全角空格作为缩进（半角空格会被 HTML 折叠）
        editor.chain().insertContent('　　').run();
        return true;
      },
      'Shift-Tab': ({ editor }) => {
        // 列表内：提升列表项层级
        if (editor.isActive('bulletList') || editor.isActive('orderedList')) {
          return editor.chain().liftListItem('listItem').run();
        }
        const { state } = editor;
        const { from, to, empty } = state.selection;

        /** 从段首移除最多两个全角空格（不足则全删） */
        const trimIndentAt = (p: number) => {
          const node = state.doc.nodeAt(p);
          if (!node || node.type.name !== 'paragraph') return false;
          const text = node.textContent || '';
          if (!text.startsWith('　')) return false;
          const removeLen = text.startsWith('　　') ? 2 : 1;
          const tr = state.tr.delete(p, p + removeLen);
          editor.view.dispatch(tr);
          return true;
        };

        if (!empty) {
          // 多选：选区覆盖的每个段落去除缩进（从后往前，避免位置偏移）
          const pts: number[] = [];
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name === 'paragraph') pts.push(pos);
            return true;
          });
          pts.sort((a, b) => b - a);
          let changed = false;
          // 注意：每次 dispatch 后 state 过期，需基于最新 state 逐段处理
          for (const p of pts) {
            const fresh = editor.state;
            const node = fresh.doc.nodeAt(p);
            if (!node || node.type.name !== 'paragraph') continue;
            const text = node.textContent || '';
            if (!text.startsWith('　')) continue;
            const removeLen = text.startsWith('　　') ? 2 : 1;
            const tr = fresh.tr.delete(p, p + removeLen);
            editor.view.dispatch(tr);
            changed = true;
          }
          return changed;
        }

        // 单光标：从当前段首移除缩进
        const $from = state.selection.$from;
        const blockPos = $from.before($from.depth); // 当前段落节点位置
        if (trimIndentAt(blockPos)) return true;
        return false;
      },
    };
  },
});

interface RichTextEditorProps {
  content?: string;
  onChange?: (html: string, text: string) => void;
  placeholder?: string;
  minHeight?: string;
  className?: string;
}

export default function RichTextEditor({
  content = '',
  onChange,
  placeholder = '输入内容...',
  minHeight = '200px',
  className = '',
}: RichTextEditorProps) {
  const colorInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  // onUpdate 回调中引用行号重算（声明顺序在 useEditor 之前）
  const updateLineNumbersRef = useRef<() => void>(() => {});
  // content 仅作为初始值传入 useEditor（阻断其内部 watcher 造成的回写循环）：
  // 父组件 onChange 回写的 html 与 getHTML() 相同 → 不重载，光标稳定
  const initialContentRef = useRef(content);

  // 编辑器内批注悬浮提示 + 右键菜单
  const [annotationTip, setAnnotationTip] = useState<{
    x: number; y: number; comment: string; at: string; updated: string;
  } | null>(null);
  const [annotationMenu, setAnnotationMenu] = useState<{ x: number; y: number } | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2] },
      }),
      Image.configure({
        inline: false,
        allowBase64: true,
      }),
      Link.configure({
        openOnClick: true,
        HTMLAttributes: { class: 'text-violet-500 underline' },
      }),
      Placeholder.configure({ placeholder }),
      TextStyle,
      Color,
      TabIndent,
      Annotation,
    ],
    content: initialContentRef.current,
    onCreate: ({ editor }) => {
      // 内联设置（Tailwind JIT 无法扫描模板字符串类名）：
      // min-height 保底高度；flex 撑满滚动区，使整个编辑框区域都可点击聚焦
      const dom = editor.view.dom;
      dom.style.minHeight = minHeight;
      dom.style.flex = '1 0 auto';
    },
    editorProps: {
      attributes: {
        // relative：使 .tiptap 成为子块的 offsetParent，行号用 offsetTop（布局坐标）对齐
        class: 'richtext-content relative focus:outline-none px-3 py-2',
      },
      handlePaste: (_view, event) => {
        const items = event.clipboardData?.items;
        if (!items) return false;

        // 遍历剪贴板，查找图片数据
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.type.startsWith('image/')) {
            event.preventDefault();
            const file = item.getAsFile();
            if (!file) continue;
            const reader = new FileReader();
            reader.onload = () => {
              editor?.chain().focus().setImage({ src: reader.result as string }).run();
            };
            reader.readAsDataURL(file);
            return true;
          }
        }
        // 非图片内容，走默认粘贴行为
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      onChange?.(editor.getHTML(), editor.getText());
      // DOM 更新后再重算行号
      requestAnimationFrame(() => updateLineNumbersRef.current?.());
    },
    immediatelyRender: false,
  });

  // 关闭批注菜单（点击外部 / ESC）——必须在 early return 之前声明，避免 hooks 数量不一致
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

  // 外部 content 变化（如任务详情抽屉切换任务）→ 重载编辑器；
  // 与当前内容相同（onChange 回写）→ 跳过，避免 setContent 循环导致光标跳动
  useEffect(() => {
    if (!editor) return;
    if (content === editor.getHTML()) return;
    editor.commands.setContent(content, { emitUpdate: false });
  }, [content, editor]);

  // ===== 行号（按块一行一号，行号与块内首行文本垂直居中） =====
  const [lineTops, setLineTops] = useState<{ top: number; h: number }[]>([]);

  /**
   * 重算每个块相对 .tiptap 顶部的偏移与行高。
   * 关键：用 offsetTop（布局坐标）而非 getBoundingClientRect（渲染坐标）——
   * 编辑器处于弹窗的 spring/scale 动画中时，渲染坐标被 transform 缩放导致漂移，
   * 布局坐标不受 transform 影响，动画期间测量依然稳定。
   * 行高用 getComputedStyle().lineHeight（布局精确值），避免 Range rect 在
   * 不同块类型（h1/h2/p 字号行高各异）间返回高度不一致的偏差。
   */
  const updateLineNumbers = useCallback(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const lines: { top: number; h: number }[] = [];
    dom.querySelectorAll('p, h1, h2, li, blockquote').forEach(node => {
      const b = node as HTMLElement;
      const parent = b.parentElement?.tagName;
      // 跳过嵌套在 li/blockquote 内的段落（行号由外层块承载）
      if (b.tagName === 'P' && (parent === 'LI' || parent === 'BLOCKQUOTE')) return;
      const top = b.offsetTop; // 布局空间（.tiptap 为 offsetParent），含块自身 margin
      const lh = parseFloat(getComputedStyle(b).lineHeight);
      const h = Number.isFinite(lh) && lh > 0 ? lh : 21;
      lines.push({ top, h });
    });
    setLineTops(lines);
  }, [editor]);

  // 初始计算 + 窗口/内容尺寸变化时重算；MutationObserver 捕获 setContent/重绘等尺寸不变的内容重排
  useEffect(() => {
    if (!editor) return;
    updateLineNumbersRef.current = updateLineNumbers;
    const raf = requestAnimationFrame(updateLineNumbers);
    // 字体加载完成后重算（中文字体加载前后行高不同）
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => updateLineNumbers()).catch(() => {});
    }
    const onResize = () => updateLineNumbers();
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateLineNumbers());
      ro.observe(editor.view.dom);
    }
    // 内容重排但尺寸不变（替换/撤销等）→ 重新测量
    const mo = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => requestAnimationFrame(updateLineNumbers))
      : null;
    mo?.observe(editor.view.dom, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [editor, updateLineNumbers]);

  if (!editor) {
    return <div className="p-3 text-sm text-zinc-400">加载编辑器...</div>;
  }

  const addImage = () => {
    imageInputRef.current?.click();
  };

  /** 本地图片 → base64 后插入编辑器 */
  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // 仅允许图片类型
    if (!file.type.startsWith('image/')) {
      alert('请选择图片文件');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      editor.chain().focus().setImage({ src: dataUrl }).run();
    };
    reader.readAsDataURL(file);
    // 清空 input 以便重复选择同一文件
    e.target.value = '';
  };

  const addLink = () => {
    const url = prompt('链接 URL：');
    if (url) {
      editor.chain().focus().setLink({ href: url }).run();
    }
  };

  /** 批注：选区无批注 → 添加；选区有批注 → 编辑（清空即删除） */
  const handleAnnotation = () => {
    if (editor.isActive('annotation')) {
      editor.chain().focus().extendMarkRange('annotation').run();
      const attrs = editor.getAttributes('annotation');
      const text = prompt('编辑批注：', attrs.comment || '');
      if (text === null) return;
      if (!text.trim()) {
        editor.chain().focus().extendMarkRange('annotation').unsetMark('annotation').run();
        return;
      }
      const now = new Date().toISOString();
      editor.chain().focus().extendMarkRange('annotation').setMark('annotation', {
        comment: text.trim(),
        at: attrs.at || now,   // 保留首次批注时间
        updated: now,
      }).run();
      return;
    }
    if (editor.state.selection.empty) {
      alert('请先选中要批注的文本');
      return;
    }
    const text = prompt('添加批注：');
    if (!text?.trim()) return;
    const now = new Date().toISOString();
    editor.chain().focus().setMark('annotation', { comment: text.trim(), at: now, updated: now }).run();
  };

  /** 编辑器内悬浮批注 → 显示提示 */
  const handleEditorMouseOver = (e: React.MouseEvent) => {
    const target = (e.target as HTMLElement).closest('.annotation') as HTMLElement | null;
    if (!target) { setAnnotationTip(null); return; }
    const rect = target.getBoundingClientRect();
    const TIP_W = 280;
    const TIP_H = 76;
    const above = rect.top - TIP_H - 8;
    const below = rect.bottom + 8;
    setAnnotationTip({
      x: Math.max(8, Math.min(rect.left + rect.width / 2 - TIP_W / 2, window.innerWidth - TIP_W - 8)),
      y: below + TIP_H > window.innerHeight && above >= 8 ? above : Math.min(below, window.innerHeight - TIP_H - 8),
      comment: target.getAttribute('data-comment') || '',
      at: target.getAttribute('data-at') || '',
      updated: target.getAttribute('data-updated') || '',
    });
  };

  /** 编辑器内离开批注 → 隐藏提示 */
  const handleEditorMouseOut = (e: React.MouseEvent) => {
    const related = e.relatedTarget as HTMLElement | null;
    if (related && (related.closest('.annotation') || related.closest('[data-annotation-ui]'))) return;
    setAnnotationTip(null);
  };

  /** 编辑器内右键批注 → 编辑菜单（先把选区定位到批注文本） */
  const handleEditorContextMenu = (e: React.MouseEvent) => {
    const target = (e.target as HTMLElement).closest('.annotation') as HTMLElement | null;
    if (!target) return;
    e.preventDefault();
    setAnnotationTip(null);
    try {
      const view = editor.view;
      const pos = view.posAtDOM(target as Node, 0);
      const len = (target.textContent || '').length;
      const sel = TextSelection.create(view.state.doc, pos, pos + len);
      view.dispatch(view.state.tr.setSelection(sel));
    } catch { /* 定位失败不阻塞菜单 */ }
    setAnnotationMenu({ x: e.clientX, y: e.clientY });
  };

  /** 右键菜单：编辑批注 */
  const editAnnotationFromMenu = () => {
    setAnnotationMenu(null);
    editor.chain().focus().extendMarkRange('annotation').run();
    const attrs = editor.getAttributes('annotation');
    const text = prompt('编辑批注：', attrs.comment || '');
    if (text === null) return;
    if (!text.trim()) {
      editor.chain().focus().extendMarkRange('annotation').unsetMark('annotation').run();
      return;
    }
    const now = new Date().toISOString();
    editor.chain().focus().extendMarkRange('annotation').setMark('annotation', {
      comment: text.trim(),
      at: attrs.at || now,
      updated: now,
    }).run();
  };

  /** 右键菜单：删除批注（保留正文） */
  const deleteAnnotationFromMenu = () => {
    setAnnotationMenu(null);
    editor.chain().focus().extendMarkRange('annotation').unsetMark('annotation').run();
  };

  const handleColorChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const color = e.target.value;
    if (color) {
      editor.chain().focus().setColor(color).run();
    }
  };

  const handleResetColor = () => {
    editor.chain().focus().unsetColor().run();
  };

  // 获取当前选中文本的颜色
  const currentColor = editor.getAttributes('textStyle').color || '#7c3aed';

  return (
    <div className={`border border-zinc-200 dark:border-zinc-700 rounded-xl overflow-hidden bg-white dark:bg-zinc-800 flex flex-col ${className}`}>
      {/* 工具栏（固定，不随内容滚动） */}
      <div className="flex items-center gap-0.5 px-2 py-1.5 border-b border-zinc-100 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/50 flex-wrap flex-shrink-0">
        <button
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          className={`p-1.5 rounded transition-colors ${editor.isActive('heading', { level: 1 }) ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="标题1"
        >
          <Heading1 size={14} />
        </button>
        <button
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          className={`p-1.5 rounded transition-colors ${editor.isActive('heading', { level: 2 }) ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="标题2"
        >
          <Heading2 size={14} />
        </button>
        <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-600 mx-1" />
        <button
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={`p-1.5 rounded transition-colors ${editor.isActive('bold') ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="加粗"
        >
          <Bold size={14} />
        </button>
        <button
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={`p-1.5 rounded transition-colors ${editor.isActive('italic') ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="斜体"
        >
          <Italic size={14} />
        </button>
        <button
          onClick={() => editor.chain().focus().toggleStrike().run()}
          className={`p-1.5 rounded transition-colors ${editor.isActive('strike') ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="删除线"
        >
          <Strikethrough size={14} />
        </button>
        <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-600 mx-1" />
        {/* 文字颜色 — 固定色块 */}
        {COLOR_SWATCHES.map(c => (
          <button
            key={c.value}
            onClick={() => editor.chain().focus().setColor(c.value).run()}
            className={`w-5 h-5 rounded transition-all hover:scale-110 ${
              editor.isActive('textStyle', { color: c.value }) ? 'ring-2 ring-offset-1 ring-zinc-400 dark:ring-offset-zinc-800 scale-110' : ''
            }`}
            title={c.label}
            style={{ backgroundColor: c.value }}
          />
        ))}
        {/* 自定义取色器 */}
        <button
          onClick={() => colorInputRef.current?.click()}
          className="p-1.5 rounded transition-colors text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700"
          title="自定义颜色"
        >
          <Palette size={14} style={{ color: currentColor }} />
        </button>
        <input
          ref={colorInputRef}
          type="color"
          value={currentColor}
          onChange={handleColorChange}
          className="w-0 h-0 opacity-0 absolute pointer-events-none"
        />
        {editor.isActive('textStyle') && (
          <button
            onClick={handleResetColor}
            className="text-[10px] px-1.5 py-0.5 rounded text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
            title="清除颜色"
          >
            清除
          </button>
        )}
        <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-600 mx-1" />
        <button
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={`p-1.5 rounded transition-colors ${editor.isActive('bulletList') ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="无序列表"
        >
          <List size={14} />
        </button>
        <button
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={`p-1.5 rounded transition-colors ${editor.isActive('orderedList') ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="有序列表"
        >
          <ListOrdered size={14} />
        </button>
        <button
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={`p-1.5 rounded transition-colors ${editor.isActive('blockquote') ? 'bg-violet-100 dark:bg-violet-900/30 text-violet-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="引用"
        >
          <Quote size={14} />
        </button>
        <button
          onClick={handleAnnotation}
          className={`p-1.5 rounded transition-colors ${editor.isActive('annotation') ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-600' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700'}`}
          title="添加/编辑批注（选中文本后点击）"
        >
          <MessageSquarePlus size={14} />
        </button>
        <button
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
          className="p-1.5 rounded transition-colors text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700"
          title="分割线"
        >
          <SeparatorHorizontal size={14} />
        </button>
        <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-600 mx-1" />
        <button
          onClick={addLink}
          className="p-1.5 rounded transition-colors text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700"
          title="插入链接"
        >
          <LinkIcon size={14} />
        </button>
        <button
          onClick={addImage}
          className="p-1.5 rounded transition-colors text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700"
          title="插入图片"
        >
          <ImageIcon size={14} />
        </button>
        <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-600 mx-1" />
        <button
          onClick={() => editor.chain().focus().undo().run()}
          className="p-1.5 rounded transition-colors text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700"
          title="撤销"
          disabled={!editor.can().undo()}
        >
          <Undo size={14} />
        </button>
        <button
          onClick={() => editor.chain().focus().redo().run()}
          className="p-1.5 rounded transition-colors text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700"
          title="重做"
          disabled={!editor.can().redo()}
        >
          <Redo size={14} />
        </button>
      </div>

      {/* 编辑区域（可滚动，工具栏始终可见；左侧行号 gutter） */}
      <div
        className="flex-1 min-h-0 overflow-y-auto [overscroll-behavior:contain] flex"
        onMouseOver={handleEditorMouseOver}
        onMouseOut={handleEditorMouseOut}
        onContextMenu={handleEditorContextMenu}
      >
        {/* 行号 gutter（与 .tiptap 同滚动、同顶部对齐） */}
        <div aria-hidden className="relative w-7 flex-shrink-0 select-none bg-transparent">
          {lineTops.map(({ top, h }, i) => (
            <span
              key={i}
              className="absolute right-1.5 text-[11px] leading-none text-zinc-300 dark:text-zinc-600 tabular-nums"
              style={{ top: top + (h - 11) / 2 }}
            >
              {i + 1}
            </span>
          ))}
        </div>
        {/* 编辑器主体 */}
        <div className="flex-1 min-w-0 flex flex-col">
          <EditorContent editor={editor} />
        </div>
      </div>

      {/* 隐藏的图片文件选择器 */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        onChange={handleImageFile}
        className="hidden"
      />

      {/* 批注悬浮提示（Portal 到 body） */}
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

      {/* 批注右键编辑菜单（Portal 到 body） */}
      {annotationMenu && createPortal(
        <div
          data-annotation-ui
          className="fixed z-[150] bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl shadow-xl py-1 min-w-[140px]"
          style={{ left: Math.min(annotationMenu.x, window.innerWidth - 160), top: Math.min(annotationMenu.y, window.innerHeight - 100) }}
        >
          <button
            onClick={editAnnotationFromMenu}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-left"
          >
            <MessageSquarePlus size={14} className="text-amber-500" />
            编辑批注
          </button>
          <button
            onClick={deleteAnnotationFromMenu}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 text-left"
          >
            <Trash2 size={14} />
            删除批注
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
