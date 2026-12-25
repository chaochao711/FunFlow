// src/App.tsx — 应用根组件（认证守卫 + 云同步 + 三视图路由）

import { useState, useEffect, useRef, type ReactNode } from 'react';
import { supabase } from './services/supabase';
import Auth from './components/Auth';
import ConfirmDialog from './components/ConfirmDialog';
import { useTaskStore, Person } from './store/useTaskStore';
import { useEventStore } from './store/useEventStore';
import { useEventLoadStore } from './store/useEventLoadStore';
import { useSyncStore } from './store/useSyncStore';
import { setPersistUserId } from './store/persistStorage';
import {
  loadEventCache,
  cleanupLegacyEventCache,
  type LegacyEventCacheInfo,
} from './store/eventLocalCache';
import { loadTasksFromCloud, loadTagsFromCloud, loadPeopleFromCloud, loadTrashFromCloud, loadArchiveSettingsFromCloud, syncTasksToCloud, syncTagsToCloud, syncPeopleToCloud, syncArchiveSettingsToCloud } from './services/syncService';
import { loadEventsFromCloud, syncEventsToCloud } from './services/eventSyncService';
import { recoverInvalidTags } from './utils/recoverInvalidTags';
import { subscribeToRealtime } from './services/realtimeSync';
import { purgeExpiredTrash, TRASH_RETENTION_DAYS } from './services/syncService';
import MainPage from './views/MainPage';
import ArchivePage from './views/ArchivePage';
import TrashPage from './views/TrashPage';

function App() {
  const {
    tasks,
    tags,
    people,
    showArchived,
    showTrash,
    setTasks,
    setTags,
    setPeople,
    archiveSettings,
  } = useTaskStore();
  const { events, setEvents } = useEventStore();

  const [session, setSession] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  // 已加载过数据的用户 id：避免每次认证事件都重新用本地缓存覆盖内存数据
  const loadedUserIdRef = useRef<string | null>(null);
  // 旧 localStorage 事件缓存已迁移到 IndexedDB，等待用户确认是否清理旧 key
  const [legacyCachePrompt, setLegacyCachePrompt] = useState<{
    userId: string;
    info: LegacyEventCacheInfo;
  } | null>(null);

  // ========== 认证 + 数据加载 ==========
  useEffect(() => {
    const loadUserDataOnce = (userId?: string | null) => {
      if (!userId || loadedUserIdRef.current === userId) return;
      loadedUserIdRef.current = userId;
      loadUserData(userId).catch(err => {
        console.error('加载用户数据失败:', err);
        if (loadedUserIdRef.current === userId) {
          useEventLoadStore.getState().setStatus('error');
        }
      });
    };

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
      loadUserDataOnce(session?.user?.id);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);

      if (_event === 'SIGNED_OUT') {
        loadedUserIdRef.current = null;
        setLegacyCachePrompt(null);
        // 用户登出：先切 persist scope 到 unscoped，再清内存
        // ⚠️ 顺序必须如此：先切 scope，清内存的 setXxx([]) 就不会
        //    覆盖当前用户的 scoped persist 数据
        setPersistUserId(null);
        useTaskStore.getState().setTasks([]);
        useTaskStore.getState().setTags([]);
        useTaskStore.getState().setPeople([]);
        useEventStore.getState().setEvents([]);
        useEventLoadStore.getState().setStatus('loading');
        useSyncStore.getState().clearDirtyTasks();
        useSyncStore.getState().clearDirtyTags();
        useSyncStore.getState().clearDirtyPeople();
        useSyncStore.getState().clearDirtyEvents();
        useSyncStore.getState().clearDeletedEvents();
      }

      // Supabase 在页面重新可见时也会发出 SIGNED_IN；同一用户只加载一次，
      // 否则 rehydrateFromScopedKey 会用旧 localStorage 覆盖尚未落盘的新数据。
      if (session) {
        loadUserDataOnce(session.user.id);
      }
    });

    return () => listener?.subscription.unsubscribe();
  }, []);

  /** 从当前用户的 scoped persist key 中加载本地数据到内存 */
  const rehydrateFromScopedKey = (userId: string) => {
    // ── 任务 / 标签 / 联系人 ──
    const taskRaw = localStorage.getItem(`funflow-storage-${userId}`);
    if (taskRaw) {
      try {
        const parsed = JSON.parse(taskRaw);
        if (parsed?.state) {
          useTaskStore.getState().setTasks(parsed.state.tasks || []);
          useTaskStore.getState().setTags(parsed.state.tags || []);
          useTaskStore.getState().setPeople(parsed.state.people || []);
        } else {
          useTaskStore.getState().setTasks([]);
          useTaskStore.getState().setTags([]);
          useTaskStore.getState().setPeople([]);
        }
      } catch {
        useTaskStore.getState().setTasks([]);
        useTaskStore.getState().setTags([]);
        useTaskStore.getState().setPeople([]);
      }
    } else {
      useTaskStore.getState().setTasks([]);
      useTaskStore.getState().setTags([]);
      useTaskStore.getState().setPeople([]);
    }
  };

  /** 清理本地超过 7 天的已删除任务（防止 localStorage 无限增长） */
  const purgeLocalExpiredTrash = () => {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - TRASH_RETENTION_DAYS);
    const cutoffStr = cutoffDate.toISOString();

    // 清理过期已删除任务
    const { tasks, setTasks } = useTaskStore.getState();
    const expiredTaskIds = new Set(
      tasks
        .filter(t => t.deleted && t.deletedAt && t.deletedAt < cutoffStr)
        .map(t => t.id)
    );
    const keptTasks = tasks.filter(t => !expiredTaskIds.has(t.id));
    if (keptTasks.length !== tasks.length) {
      setTasks(keptTasks);
      console.log(`🧹 本地清理 ${tasks.length - keptTasks.length} 个过期已删除任务`);
    }

    // 任务彻底删除时，连同该任务的活动事件和历史事件一起清理；
    // 仅删除单个事件但任务仍在的场景，历史事件继续保留，不做 7 天清理。
    if (expiredTaskIds.size > 0) {
      const { events, setEvents } = useEventStore.getState();
      const keptEvents = events.filter(e => !expiredTaskIds.has(e.taskId));
      if (keptEvents.length !== events.length) {
        setEvents(keptEvents);
        console.log(`🧹 本地清理 ${events.length - keptEvents.length} 个随过期任务删除的事件`);
      }
    }
  };

  const loadUserData = async (userId: string) => {
    if (!userId) return;

    // 切到当前用户的 persist scope，从 scoped key 重新加载本地数据
    setPersistUserId(userId);
    setLegacyCachePrompt(null);
    useEventLoadStore.getState().setStatus('loading');
    rehydrateFromScopedKey(userId);

    // 事件缓存改读 IndexedDB；首次读取时会把旧 localStorage 事件缓存迁入
    try {
      const cached = await loadEventCache(userId);
      if (loadedUserIdRef.current !== userId) return;
      const pendingDeleted = new Set(useSyncStore.getState().deletedEventIds);
      useEventStore.getState().setEvents(
        cached.events.filter(e => !pendingDeleted.has(e.id))
      );
      if (cached.legacyInfo) {
        setLegacyCachePrompt({ userId, info: cached.legacyInfo });
      }
    } catch (err) {
      console.warn('事件本地缓存读取失败，继续使用云端数据:', err);
    }

    // 本地过期回收站清理（超过 7 天的软删除数据）
    purgeLocalExpiredTrash();

    // 事件独立、尽早加载：与任务/标签/人员并行，避免排在后面的串行请求完成后才出现
    void loadEventsFromCloud(userId)
      .then(data => {
        if (loadedUserIdRef.current !== userId) return;
        const pendingDeleted = new Set(useSyncStore.getState().deletedEventIds);
        const localEvents = useEventStore.getState().events
          .filter(e => !pendingDeleted.has(e.id));
        const mergedMap = new Map(localEvents.map(e => [e.id, e]));
        for (const ce of data || []) {
          if (pendingDeleted.has(ce.id)) continue;
          const local = mergedMap.get(ce.id);
          const incomingTime = ce.updatedAt || ce.createdAt;
          const localTime = local && (local.updatedAt || local.createdAt);
          if (!local || !localTime || incomingTime >= localTime) {
            mergedMap.set(ce.id, ce); // 云端更新或本地不存在 → 用云端
          }
          // else: 本地更新 → 保留本地
        }
        const mergedEvents = Array.from(mergedMap.values());
        setEvents(mergedEvents);
        // 清掉旧版本遗留、已经无法再上传的脏标记（不动事件本身）
        useSyncStore.getState().pruneDirtyEventIds(mergedEvents.map(e => e.id));
        useEventLoadStore.getState().setStatus('ready');
      })
      .catch(err => {
        console.warn('事件加载失败，使用本地数据', err);
        if (loadedUserIdRef.current === userId) {
          useEventLoadStore.getState().setStatus('error');
        }
      });

    try {
      const [cloudTasks, cloudTags, cloudPeople] = await Promise.all([
        loadTasksFromCloud(userId),
        loadTagsFromCloud(userId),
        loadPeopleFromCloud(userId).catch(() => [] as Person[]),
      ]);

      // 合并：以 updatedAt 为仲裁依据，保留 updatedAt 更新的版本
      const localTasks = useTaskStore.getState().tasks;
      const mergedMap = new Map(localTasks.map(t => [t.id, t]));
      for (const ct of cloudTasks || []) {
        const local = mergedMap.get(ct.id);
        if (!local || ct.updatedAt >= local.updatedAt) {
          mergedMap.set(ct.id, ct); // 云端更新或本地不存在 → 用云端
        }
        // else: 本地更新 → 保留本地（不执行 set，因为本地已在 map 中）
      }
      const mergedTasks = Array.from(mergedMap.values());
      const finalTags = recoverInvalidTags(mergedTasks, cloudTags);
      setTasks(mergedTasks);
      setTags(finalTags);

      // 加载云端回收站任务，标记本地的已删除状态
      try {
        const cloudTrash = await loadTrashFromCloud(userId);
        if (cloudTrash.length > 0) {
          useTaskStore.getState().mergeTrashTasks(cloudTrash);
        }
      } catch (err) {
        console.warn('加载云端回收站失败:', err);
      }

      // 加载云端归档设置
      try {
        const cloudSettings = await loadArchiveSettingsFromCloud(userId);
        if (cloudSettings) {
          const local = useTaskStore.getState().archiveSettings;
          // 以 updatedAt 仲裁
          if (!local._updatedAt || (cloudSettings._updatedAt ?? '') >= local._updatedAt) {
            useTaskStore.getState().updateArchiveSettings({
              enabled: cloudSettings.enabled,
              autoArchiveDays: cloudSettings.autoArchiveDays,
              _updatedAt: cloudSettings._updatedAt,
            });
          }
        }
      } catch (err) {
        console.warn('加载云端归档设置失败:', err);
      }

      // People 合并：同 updatedAt 仲裁
      const localPeople = useTaskStore.getState().people;
      const peopleMap = new Map(localPeople.map(p => [p.id, p]));
      for (const cp of cloudPeople || []) {
        const local = peopleMap.get(cp.id);
        if (!local || cp.updatedAt >= local.updatedAt) {
          peopleMap.set(cp.id, cp);
        }
      }
      setPeople(Array.from(peopleMap.values()));

      // 全量迁移：扫描所有任务，确保人员树中包含所有 createdBy/assignedTo
      useTaskStore.getState().syncPeopleFromTasks();

      // 页面加载时清理云端已过期回收站任务及其事件（7 天）
      purgeExpiredTrash(userId);
    } catch (error) {
      console.error('加载云端数据失败:', error);
    }
  };

  // ========== 云同步（300ms 防抖，增量发送脏数据） ==========
  useEffect(() => {
    if (!session?.user?.id) return;
    const timer = setTimeout(async () => {
      try {
        await Promise.all([
          syncTasksToCloud(session.user.id, tasks),
          syncTagsToCloud(session.user.id, tags),
          syncPeopleToCloud(session.user.id, people),
          syncEventsToCloud(session.user.id, events),
          syncArchiveSettingsToCloud(session.user.id, archiveSettings),
        ]);
      } catch (err) {
        console.error('同步失败:', err);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [tasks, tags, people, events, archiveSettings, session]);

  // ========== Realtime 多标签页/多设备实时同步 ==========
  useEffect(() => {
    if (!session?.user?.id) return;
    const unsubscribe = subscribeToRealtime(session.user.id);
    return unsubscribe;
  }, [session?.user?.id]);

  const handleCleanupLegacyCache = async () => {
    if (!legacyCachePrompt) return;
    const result = await cleanupLegacyEventCache(legacyCachePrompt.userId);
    if (result.ok) {
      console.log(
        `🧹 已清理旧事件 localStorage 缓存，释放约 ${(result.freedBytes / 1024 / 1024).toFixed(2)} MB`
      );
      setLegacyCachePrompt(null);
    } else {
      alert(`清理旧事件缓存失败：${result.error ?? '未知错误'}`);
    }
  };

  let content: ReactNode;
  if (loading) {
    content = (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-zinc-50 to-zinc-100 dark:from-zinc-950 dark:to-zinc-900">
        <div className="text-center">
          <div className="text-5xl mb-4 animate-bounce">🐟</div>
          <p className="text-zinc-500 dark:text-zinc-400">加载中...</p>
        </div>
      </div>
    );
  } else if (!session) {
    content = <Auth onAuthSuccess={() => {}} />;
  } else if (showTrash) {
    content = <TrashPage />;
  } else if (showArchived) {
    content = <ArchivePage />;
  } else {
    content = <MainPage />;
  }

  const legacyCacheMB = legacyCachePrompt
    ? (legacyCachePrompt.info.bytes / 1024 / 1024).toFixed(2)
    : '0';

  return (
    <>
      {content}
      <ConfirmDialog
        isOpen={legacyCachePrompt !== null}
        onClose={() => setLegacyCachePrompt(null)}
        onConfirm={handleCleanupLegacyCache}
        title="清理旧版事件本地缓存"
        message={`旧事件缓存已迁移到 IndexedDB。旧的 localStorage 缓存仍占用约 ${legacyCacheMB} MB；清理前会在 IndexedDB 保存一份备份，云端数据不受影响。是否删除旧缓存释放空间？`}
        confirmText="清理旧缓存"
        cancelText="稍后处理"
        destructive={false}
      />
    </>
  );
}

export default App;
