// src/components/RichTextEditor.tsx — 富文本编辑器（基于 TipTap）

import { useRef } from 'react';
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
  Heading1, Heading2, Palette, SeparatorHorizontal,
} from 'lucide-react';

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
    ],
    content,
    onCreate: ({ editor }) => {
      // 内联设置（Tailwind JIT 无法扫描模板字符串类名）：
      // min-height 保底高度；flex 撑满滚动区，使整个编辑框区域都可点击聚焦
      const dom = editor.view.dom;
      dom.style.minHeight = minHeight;
      dom.style.flex = '1 0 auto';
    },
    editorProps: {
      attributes: {
        class: 'richtext-content focus:outline-none px-3 py-2',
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
    },
    immediatelyRender: false,
  });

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

      {/* 编辑区域（可滚动，工具栏始终可见） */}
      <div className="flex-1 min-h-0 overflow-y-auto [overscroll-behavior:contain] flex flex-col">
        <EditorContent editor={editor} />
      </div>

      {/* 隐藏的图片文件选择器 */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        onChange={handleImageFile}
        className="hidden"
      />
    </div>
  );
}
