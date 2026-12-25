import { describe, expect, it, vi } from 'vitest';
import { scopedStorage } from './persistStorage';

describe('scopedStorage', () => {
  it('localStorage 配额不足时不抛出写入异常，避免阻断业务保存', () => {
    const quotaError = new DOMException('quota', 'QuotaExceededError');
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw quotaError;
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(() =>
      scopedStorage.setItem('funflow-events-storage', '{"state":{}}')
    ).not.toThrow();
    expect(setItemSpy).toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);

    setItemSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('非配额异常仍向上抛出', () => {
    const error = new Error('storage disabled');
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw error;
    });

    expect(() => scopedStorage.setItem('funflow-events-storage', '{}')).toThrow(error);

    setItemSpy.mockRestore();
  });
});
