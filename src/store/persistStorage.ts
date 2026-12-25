// src/store/persistStorage.ts — 按用户隔离的 localStorage key
// 每个用户的数据存储在 funflow-storage-<userId> 下，互不干扰

let _uid: string | null = null;
let quotaWarned = false;

// 模块加载时尝试从 Supabase session 中同步读取 userId
// 这样在 Zustand persist 初始化前就能确定用户范围
try {
  const authKey = Object.keys(localStorage).find(
    (k) => k.startsWith('sb-') && k.endsWith('-auth-token')
  );
  if (authKey) {
    const raw = JSON.parse(localStorage.getItem(authKey)!);
    _uid = raw?.user?.id ?? null;
  }
} catch {
  // 未登录或 token 解析失败 → _uid 保持 null
}

export function setPersistUserId(id: string | null) {
  _uid = id;
}

export function getPersistUserId() {
  return _uid;
}

/** 按用户隔离的完整存储 key（供 IndexedDB 适配器等复用） */
export function getScopedKey(base: string, userId: string | null = _uid) {
  return userId ? `${base}-${userId}` : base;
}

function key(base: string) {
  return getScopedKey(base, _uid);
}

/** 判断异常是否由 localStorage 配额耗尽引起（各浏览器错误码不同） */
function isQuotaError(err: unknown): boolean {
  if (!(err instanceof DOMException)) return false;
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
}

/**
 * Zustand persist 自定义 storage 适配器。
 *
 * 自动追加 userId 后缀实现数据隔离，同时兼容旧版无后缀 key：
 * 首次访问用户 scoped key 时若不存在，会从旧 key 读取并迁移。
 */
export const scopedStorage: Storage = {
  getItem(name) {
    const k = key(name);
    let v = localStorage.getItem(k);

    // 懒迁移：scoped key 不存在时，从旧 unscoped key 读并写入 scoped key
    if (v === null && _uid) {
      const legacy = localStorage.getItem(name);
      if (legacy !== null) {
        try {
          localStorage.setItem(k, legacy);
        } catch {
          // 配额不足时迁移失败不影响读取，本次直接使用旧值
        }
        v = legacy;
        console.log(`📦 迁移持久化数据: ${name} → ${k}`);
      }
    }

    return v;
  },

  setItem(name, value) {
    try {
      localStorage.setItem(key(name), value);
    } catch (err) {
      // localStorage 配额耗尽是"本地缓存写满"，不是业务保存失败：
      // Zustand persist 会先更新内存状态再写存储，这里若继续抛出，
      // 上层会误判为保存失败，用户重试还可能产生重复数据。
      // 数据仍保留在内存中，并继续走云端同步。
      if (!isQuotaError(err)) throw err;
      if (!quotaWarned) {
        quotaWarned = true;
        console.warn(
          `[persist] 本地缓存写入失败（可能已超出 localStorage 配额）：${key(name)}。数据保留在内存中，继续由云端同步。`,
          err
        );
      }
    }
  },

  removeItem(name) {
    localStorage.removeItem(key(name));
  },

  clear() {
    // 不清除，避免影响其它用户或系统 key
  },

  get length() {
    return localStorage.length;
  },

  key(index) {
    return localStorage.key(index);
  },
};
