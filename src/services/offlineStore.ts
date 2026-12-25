import { enqueueUniqueOperation } from '../domain/sync';
import type { NotificationItem, OutboxOperation, PendingPhotoItem, UserProfile } from '../types/domain';

const OUTBOX_KEY = 'rvt_offline_outbox_v2';
const PHOTOS_KEY = 'rvt_offline_photos_v2';
const SNAPSHOT_KEY = 'rvt_offline_snapshot_v2';
const LAST_SYNC_KEY = 'rvt_last_sync_at_v2';
const DEVICE_ID_KEY = 'rvt_device_id_v1';
const CACHED_USER_KEY = 'rvt_cached_user_v1';

const DB_NAME = 'revetement_erp_offline';
const DB_VERSION = 1;
const STORE_KV = 'kv';

export interface OfflineSnapshot {
  employees: Array<Record<string, unknown>>;
  projects: Array<Record<string, unknown>>;
  tasks: Array<Record<string, unknown>>;
  calendarEvents: Array<Record<string, unknown>>;
  notes: Array<Record<string, unknown>>;
  notifications: NotificationItem[];
  stockProducts: Array<Record<string, unknown>>;
  assets: Array<Record<string, unknown>>;
  contracts: Array<Record<string, unknown>>;
  documents: Array<Record<string, unknown>>;
  updatedAt: string;
}

const EMPTY_SNAPSHOT: OfflineSnapshot = {
  employees: [],
  projects: [],
  tasks: [],
  calendarEvents: [],
  notes: [],
  notifications: [],
  stockProducts: [],
  assets: [],
  contracts: [],
  documents: [],
  updatedAt: '',
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_KV)) {
            db.createObjectStore(STORE_KV);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota reached; IndexedDB holds larger records (like photos)
  }
}

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server-env';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    const isDesktopUa = /REVETEMENT-ERP/i.test(window.navigator.userAgent || '');
    const prefix = isDesktopUa ? 'win' : 'web';
    const id = `${prefix}-${typeof crypto.randomUUID === 'function' ? crypto.randomUUID().slice(0, 12) : Date.now().toString(36)}`;
    window.localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return 'web-session';
  }
}

export function loadLastSyncAt(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LAST_SYNC_KEY) || null;
  } catch {
    return null;
  }
}

export function saveLastSyncAt(iso: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_SYNC_KEY, iso);
  } catch {
    // ignore storage errors
  }
}

export function loadCachedUser(): UserProfile | null {
  if (typeof window === 'undefined') return null;
  return readLocalJson<UserProfile | null>(CACHED_USER_KEY, null);
}

export function saveCachedUser(user: UserProfile | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!user) {
      window.localStorage.removeItem(CACHED_USER_KEY);
    } else {
      window.localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
    }
  } catch {
    // ignore storage errors
  }
}

export function loadOutboxSync(): OutboxOperation[] {
  if (typeof window === 'undefined') return [];
  const list = readLocalJson<OutboxOperation[]>(OUTBOX_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.map((op) => (op.state === 'SYNCING' ? { ...op, state: 'PENDING' } : op));
}

export function saveOutbox(queue: OutboxOperation[]): void {
  if (typeof window === 'undefined') return;
  writeLocalJson(OUTBOX_KEY, queue);
  void idbSet(OUTBOX_KEY, queue);
}

export function appendOutboxOperation(op: OutboxOperation): OutboxOperation[] {
  const next = enqueueUniqueOperation(loadOutboxSync(), op);
  saveOutbox(next);
  return next;
}

export async function loadPendingPhotos(): Promise<PendingPhotoItem[]> {
  if (typeof window === 'undefined') return [];
  const fromIdb = await idbGet<PendingPhotoItem[]>(PHOTOS_KEY);
  if (Array.isArray(fromIdb)) {
    return fromIdb.map((p) => (p.state === 'SYNCING' ? { ...p, state: 'PENDING' } : p));
  }
  const fromLocal = readLocalJson<PendingPhotoItem[]>(PHOTOS_KEY, []);
  return Array.isArray(fromLocal)
    ? fromLocal.map((p) => (p.state === 'SYNCING' ? { ...p, state: 'PENDING' } : p))
    : [];
}

export async function savePendingPhotos(items: PendingPhotoItem[]): Promise<void> {
  if (typeof window === 'undefined') return;
  const saved = await idbSet(PHOTOS_KEY, items);
  if (!saved) {
    // Fallback to localStorage only for small queues if IndexedDB is unavailable
    writeLocalJson(PHOTOS_KEY, items);
  }
}

export async function enqueuePendingPhoto(item: PendingPhotoItem): Promise<PendingPhotoItem[]> {
  const current = await loadPendingPhotos();
  if (current.some((p) => p.clientDocumentId === item.clientDocumentId)) {
    return current;
  }
  const next = [...current, item];
  await savePendingPhotos(next);
  return next;
}

export async function loadOfflineSnapshot(): Promise<OfflineSnapshot> {
  if (typeof window === 'undefined') return EMPTY_SNAPSHOT;
  const fromIdb = await idbGet<OfflineSnapshot>(SNAPSHOT_KEY);
  if (fromIdb && typeof fromIdb === 'object') return { ...EMPTY_SNAPSHOT, ...fromIdb };
  const fromLocal = readLocalJson<OfflineSnapshot>(SNAPSHOT_KEY, EMPTY_SNAPSHOT);
  return { ...EMPTY_SNAPSHOT, ...fromLocal };
}

export async function saveOfflineSnapshot(snapshot: OfflineSnapshot): Promise<void> {
  if (typeof window === 'undefined') return;
  await idbSet(SNAPSHOT_KEY, snapshot);
  // Keep lightweight copy of notifications in localStorage for instant offline badge hydration
  try {
    writeLocalJson(SNAPSHOT_KEY, {
      ...snapshot,
      documents: snapshot.documents.slice(0, 100),
      notifications: snapshot.notifications.slice(0, 100),
    });
  } catch {
    // IndexedDB already holds the complete snapshot
  }
}

function mergeById<T extends Record<string, unknown>>(
  existing: T[],
  incoming: T[]
): T[] {
  if (!incoming || incoming.length === 0) return existing;
  const map = new Map<string, T>();
  for (const row of existing) {
    if (row.id) map.set(String(row.id), row);
  }
  for (const row of incoming) {
    if (row.id) map.set(String(row.id), row);
  }
  return Array.from(map.values());
}

export async function mergeIncrementalPullSnapshot(
  incremental: boolean,
  changes: Partial<OfflineSnapshot>,
  serverTime: string
): Promise<OfflineSnapshot> {
  const current = incremental ? await loadOfflineSnapshot() : EMPTY_SNAPSHOT;
  const merged: OfflineSnapshot = {
    employees: incremental ? mergeById(current.employees, changes.employees || []) : (changes.employees || []),
    projects: incremental ? mergeById(current.projects, changes.projects || []) : (changes.projects || []),
    tasks: incremental ? mergeById(current.tasks, changes.tasks || []) : (changes.tasks || []),
    calendarEvents: incremental ? mergeById(current.calendarEvents, changes.calendarEvents || []) : (changes.calendarEvents || []),
    notes: incremental ? mergeById(current.notes, changes.notes || []) : (changes.notes || []),
    notifications: incremental
      ? (mergeById(
          current.notifications as unknown as Record<string, unknown>[],
          (changes.notifications || []) as unknown as Record<string, unknown>[]
        ) as unknown as NotificationItem[])
      : (changes.notifications || []),
    stockProducts: (changes.stockProducts && changes.stockProducts.length > 0) ? changes.stockProducts : current.stockProducts,
    assets: (changes.assets && changes.assets.length > 0) ? changes.assets : current.assets,
    contracts: (changes.contracts && changes.contracts.length > 0) ? changes.contracts : current.contracts,
    documents: (changes.documents && changes.documents.length > 0) ? changes.documents : current.documents,
    updatedAt: serverTime,
  };
  await saveOfflineSnapshot(merged);
  saveLastSyncAt(serverTime);
  return merged;
}

export function clearOfflineCacheForLogout(): void {
  saveCachedUser(null);
  // IMPORTANT: Never delete pending outbox or pending photos on logout so no user data is ever lost!
}
