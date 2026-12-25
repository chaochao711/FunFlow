// src/utils/id.ts — 生成唯一 ID（兼容非安全上下文）

/**
 * crypto.randomUUID 只在安全上下文（HTTPS / localhost）可用；
 * 通过 http 访问局域网地址时会缺失，这里提供兜底，避免创建流程抛错。
 */
export function createId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
