// src/utils/annotationExtension.ts — TipTap 批注 Mark
//
// 对选中文本添加批注：内嵌 <span class="annotation" data-comment data-at data-updated>。
// - data-comment：批注文字
// - data-at：批注创建时间
// - data-updated：批注修改时间（编辑批注时更新，保留 at）
//
// 内嵌 HTML，随 content 一起存储/云同步，零表结构改动。

import { Mark, mergeAttributes } from '@tiptap/core';

export const Annotation = Mark.create({
  name: 'annotation',

  addAttributes() {
    return {
      comment: {
        default: null,
        parseHTML: element => element.getAttribute('data-comment'),
        renderHTML: attributes =>
          attributes.comment ? { 'data-comment': attributes.comment } : {},
      },
      at: {
        default: null,
        parseHTML: element => element.getAttribute('data-at'),
        renderHTML: attributes =>
          attributes.at ? { 'data-at': attributes.at } : {},
      },
      updated: {
        default: null,
        parseHTML: element => element.getAttribute('data-updated'),
        renderHTML: attributes =>
          attributes.updated ? { 'data-updated': attributes.updated } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-comment]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'annotation' }), 0];
  },
});
