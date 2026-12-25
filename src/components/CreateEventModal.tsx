// src/components/CreateEventModal.tsx — 新建/编辑事件弹窗（时间 = 创建时间，仅完成节点可选完成时间）

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, CheckCircle, Lightbulb, StickyNote, Flag } from 'lucide-react';
import { TaskEvent } from '../store/useEventStore';
import RichTextEditor from './RichTextEditor';

// ===== 弹窗尺寸调节（右下角拖拽） =====

const SIZE_STORAGE_KEY = 'funflow-event-modal-size';
const DEFAULT_SIZE = { w: 404, h: 0 }; // h: 0 = 高度自适应
const MIN_W = 404;
const MIN_H = 420;

/** 读取本地保存的尺寸（校验不超过当前视口，小窗口打开大尺寸弹窗时自动收敛） */
function loadSavedSize(): { w: number; h: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  try {
    const raw = localStorage.getItem(SIZE_STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (typeof s.w === 'number' && typeof s.h === 'number' && s.w >= MIN_W) {
        return {
          w: Math.min(s.w, vw * 0.92),
          h: s.h > 0 ? Math.min(s.h, vh * 0.9) : 0,
        };
      }
    }
  } catch { /* ignore */ }
  return DEFAULT_SIZE;
}

/** 拖拽指示图标（右下角三斜线） */
function ResizeGrip({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M4 20 L20 4" />
      <path d="M13 20 L20 13" />
      <path d="M16 17 L20 13" opacity="0.5" />
    </svg>
  );
}

interface CreateEventModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (event: Omit<TaskEvent, 'id' | 'createdAt' | 'userId'>) => void;
  onUpdate?: (id: string, updates: Partial<TaskEvent>) => void;
  defaultType?: TaskEvent['type'];
  initialTaskId?: string;
  taskOptions?: { id: string; title: string }[];
  /** 编辑模式 */
  mode?: 'create' | 'edit';
  editEvent?: TaskEvent | null;
}

const typeOptions: { type: TaskEvent['type']; icon: React.ReactNode; label: string }[] = [
  { type: 'completion', icon: <CheckCircle size={16} />, label: '完成节点' },
  { type: 'idea', icon: <Lightbulb size={16} />, label: '想法' },
  { type: 'note', icon: <StickyNote size={16} />, label: '备注' },
  { type: 'milestone', icon: <Flag size={16} />, label: '里程碑' },
];

export default function CreateEventModal({
  isOpen,
  onClose,
  onCreate,
  onUpdate,
  defaultType = 'note',
  initialTaskId,
  taskOptions,
  mode = 'create',
  editEvent,
}: CreateEventModalProps) {
  const [type, setType] = useState<TaskEvent['type']>(defaultType);
  const [content, setContent] = useState('');
  const [taskId, setTaskId] = useState(initialTaskId || '');
  const [estimatedTime, setEstimatedTime] = useState('');
  const [openKey, setOpenKey] = useState(0);
  const [submitError, setSubmitError] = useState('');
  const wasOpenRef = useRef(false);

  // ===== 尺寸调节 =====
  const [size, setSize] = useState(loadSavedSize);
  const [resizing, setResizing] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const resizeStartRef = useRef({ x: 0, y: 0, w: 404, h: 0 });

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = modalRef.current?.getBoundingClientRect();
    resizeStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      w: rect?.width ?? size.w,
      h: rect?.height ?? size.h,
    };
    setResizing(true);
  };

  const resetSize = () => {
    setSize(DEFAULT_SIZE);
    try { localStorage.removeItem(SIZE_STORAGE_KEY); } catch { /* ignore */ }
  };

  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: MouseEvent) => {
      const { x, y, w, h } = resizeStartRef.current;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setSize({
        w: Math.round(Math.min(vw * 0.92, Math.max(MIN_W, w + e.clientX - x))),
        h: Math.round(Math.min(vh * 0.9, Math.max(MIN_H, h + e.clientY - y))),
      });
    };
    const onUp = () => {
      setResizing(false);
      // 结束时保存
      const rect = modalRef.current?.getBoundingClientRect();
      if (rect) {
        try {
          localStorage.setItem(SIZE_STORAGE_KEY, JSON.stringify({
            w: Math.round(rect.width),
            h: Math.round(rect.height),
          }));
        } catch { /* ignore */ }
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [resizing]);

  // 拖拽中：全屏 se-resize 光标 + 禁用选中
  useEffect(() => {
    if (resizing) {
      document.body.style.cursor = 'se-resize';
      document.body.style.userSelect = 'none';
      return () => {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };
    }
  }, [resizing]);

  const isEdit = mode === 'edit' && editEvent;

  // 只在弹窗从关闭变为打开时初始化一次。
  // 打开期间即使父组件传入的 initialTaskId / defaultType 变化，也不能重置正在编辑的表单
  // （日历悬停面板在弹窗打开后会关闭，曾导致 initialTaskId 变为空、内容被清空、创建按钮失效）。
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;

    // 每次打开时递增 key，强制 RichTextEditor 重建，避免残留旧内容
    setOpenKey(prev => prev + 1);
    setSubmitError('');
    if (isEdit && editEvent) {
      setType(editEvent.type);
      setContent(editEvent.content);
      setTaskId(editEvent.taskId);
      setEstimatedTime(editEvent.estimatedTime || '');
    } else {
      setType(defaultType);
      setContent('');
      setTaskId(initialTaskId || '');
      setEstimatedTime('');
    }
  }, [isOpen, isEdit, editEvent, defaultType, initialTaskId]);

  const hasContent = (html: string) => {
    const text = html.replace(/<[^>]*>/g, '').trim();
    const hasImage = /<img\s[^>]*>/i.test(html);
    return !!text || hasImage;
  };

  const handleSubmit = () => {
    setSubmitError('');
    if (!hasContent(content)) {
      setSubmitError('请输入事件内容');
      return;
    }
    if (!taskId) {
      setSubmitError('请选择关联任务');
      return;
    }

    try {
      if (isEdit && editEvent && onUpdate) {
        onUpdate(editEvent.id, {
          type,
          content: content.trim(),
          estimatedTime: type === 'completion' ? (estimatedTime.trim() || undefined) : undefined,
          updatedAt: new Date().toISOString(),
        });
      } else {
        onCreate({
          taskId,
          type,
          content: content.trim(),
          timestamp: new Date().toISOString(),
          estimatedTime: type === 'completion' ? (estimatedTime.trim() || undefined) : undefined,
          updatedAt: new Date().toISOString(),
          order: 0,
        });
      }
    } catch (err) {
      // onCreate/onUpdate 抛错时不要吞掉关闭流程：保留弹窗并给出提示
      console.error('保存事件失败:', err);
      setSubmitError('保存失败，请重试');
      return;
    }

    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[120]" onClick={onClose} />
          <div className="fixed inset-0 flex items-center justify-center z-[120] pointer-events-none">
            <motion.div
              ref={modalRef}
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="bg-white dark:bg-zinc-900 rounded-2xl p-6 w-[404px] max-w-[90vw] max-h-[90vh] shadow-2xl pointer-events-auto relative flex flex-col"
              style={{ width: size.w, height: size.h > 0 ? size.h : undefined }}
            >
              {/* 头部（不滚动） */}
              <div className="flex items-center justify-between mb-4 flex-shrink-0">
                <h3 className="font-bold text-lg text-zinc-900 dark:text-white">
                  {isEdit ? '编辑事件' : defaultType === 'completion' ? '新建完成节点' : '新建事件'}
                </h3>
                <button onClick={onClose} className="p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg">
                  <X size={18} />
                </button>
              </div>

              {/* 关联任务（仅创建模式 + 无预填 taskId 时） */}
              {!isEdit && !initialTaskId && taskOptions && taskOptions.length > 0 && (
                <select
                  value={taskId}
                  onChange={(e) => setTaskId(e.target.value)}
                  className="w-full p-2 border border-zinc-200 dark:border-zinc-700 rounded-xl mb-4 flex-shrink-0 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm"
                >
                  <option value="">选择关联任务</option>
                  {taskOptions.map(t => (
                    <option key={t.id} value={t.id}>{t.title}</option>
                  ))}
                </select>
              )}

              {/* 类型选择（固定，不随滚动） */}
              <div className="flex gap-2 mb-4 flex-shrink-0">
                {typeOptions.map(opt => (
                  <button
                    key={opt.type}
                    onClick={() => setType(opt.type)}
                    className={`flex-1 py-2 rounded-xl flex flex-col items-center gap-1 transition-all text-xs ${
                      type === opt.type
                        ? 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400 ring-2 ring-violet-500'
                        : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                    }`}
                  >
                    {opt.icon}
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* 滚动区：仅富文本编辑器（工具栏固定在编辑器顶部） */}
              <div className={`min-h-0 ${size.h > 0 ? 'flex-1' : ''}`}>
                <RichTextEditor
                  key={openKey}
                  content={content}
                  onChange={(html, _text) => setContent(html)}
                  placeholder={type === 'completion' ? '完成节点描述...' : '事件内容...'}
                  minHeight="200px"
                  className="h-full"
                />
              </div>

              {/* completion 类型：预计完成时间（仅完成节点可选，固定） */}
              {type === 'completion' && (
                <div className="mb-4 mt-4 flex-shrink-0">
                  <label className="text-xs text-zinc-500 dark:text-zinc-400 block mb-1">⏱️ 预计完成时间（可选）</label>
                  <input
                    type="datetime-local"
                    value={estimatedTime}
                    onChange={(e) => setEstimatedTime(e.target.value)}
                    className="w-full p-2 border border-zinc-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm"
                  />
                </div>
              )}

              {/* 提示：非 completion 类型时间 = 创建时间（固定） */}
              {type !== 'completion' && !isEdit && (
                <p className="text-xs text-zinc-400 mt-4 flex-shrink-0">事件时间以创建时间为准</p>
              )}

              {/* 提交错误 / 校验提示 */}
              {submitError && (
                <p className="text-xs text-red-500 mt-3 flex-shrink-0" role="alert">
                  {submitError}
                </p>
              )}

              {/* 底部按钮（固定） */}
              <div className="flex gap-3 mt-4 flex-shrink-0">
                <button onClick={onClose} className="flex-1 py-2 border border-zinc-200 dark:border-zinc-700 rounded-xl">
                  取消
                </button>
                <button
                  onClick={handleSubmit}
                  aria-disabled={!hasContent(content) || !taskId}
                  className={`flex-1 py-2 bg-gradient-to-r from-violet-500 to-purple-500 text-white rounded-xl font-medium hover:opacity-90 transition-all ${
                    !hasContent(content) || !taskId ? 'opacity-50 cursor-not-allowed' : ''
                  }`}
                >
                  {isEdit ? '保存' : type === 'completion' ? '创建完成节点' : '创建事件'}
                </button>
              </div>

              {/* 右下角拖拽调节手柄（弹窗内部 padding 区，不遮挡按钮；双击重置） */}
              <div
                onMouseDown={startResize}
                onDoubleClick={resetSize}
                className={`absolute bottom-0.5 right-1 w-5 h-5 items-end justify-end hidden md:flex cursor-se-resize transition-colors ${
                  resizing
                    ? 'text-violet-500'
                    : 'text-zinc-400 dark:text-zinc-500 hover:text-violet-500'
                }`}
                title="拖拽调整大小（双击重置）"
              >
                <ResizeGrip size={11} />
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
