import { INITIAL_MASTERS } from '../utils/constants';
import { db } from '../firebase/firebase';
import { doc, getDoc, setDoc, deleteDoc, onSnapshot, collection, getDocs } from 'firebase/firestore';
import { backupCollectionToIDB, getCollectionFromIDB } from './idbStorage';

export const STORAGE_KEYS = {
  MASTERS: 'athahar_masters',
  INWARDS: 'athahar_inwards',
  INWARD_ITEMS: 'athahar_inward_items',
  OUTWARDS: 'athahar_outwards',
  OUTWARD_ITEMS: 'athahar_outward_items',
  AUDIT_LOGS: 'athahar_audit_logs',
  ACCOUNTING_VOUCHERS: 'athahar_accounting_vouchers',
  EXPENSES: 'athahar_expenses',
};

const TOMBSTONE_KEY = 'athahar_deleted_ids';
const PENDING_SYNC_META_KEY = 'athahar_pending_sync_keys';
const SYNCED_WRITE_IDS_KEY = 'athahar_synced_write_ids';
const TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TOMBSTONES_PER_COLLECTION = 400;
const CHUNK_SIZE = 200;

// Internal flag to prevent echo loops when remote updates arrive
let isApplyingRemoteUpdate = false;

// High-speed In-Memory Cache to eliminate synchronous localStorage disk I/O and JSON parse freezes
const memoryCache = new Map();
// Tracking client write tokens to ignore self-echoes from Firestore onSnapshot
const lastLocalWriteIds = new Map();
// Tracking last synced remote writeId to skip duplicate initial/redundant chunk fetches
const lastSyncedWriteIds = new Map();
// Tracking client write timestamps to prevent stale snapshot overwrites
const lastLocalWriteTimes = new Map();
// Debounce timers per collection to prevent network and thread saturation
const syncDebounceTimers = new Map();
// Pending debounced payloads so flushPendingSyncs / beforeunload can flush latest data
const pendingDebouncedPayloads = new Map();
// Per-collection async write queue to prevent concurrent chunk interleaving
const collectionWriteQueues = new Map();
// Active Firestore upload counter
let activeCloudWrites = 0;

let idbHydrationPromise = null;
let hasHydratedIDB = false;

const getPersistedWriteIds = () => {
  try {
    const raw = localStorage.getItem(SYNCED_WRITE_IDS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
};

const persistSyncedWriteId = (key, writeId) => {
  if (!writeId) return;
  lastSyncedWriteIds.set(key, writeId);
  try {
    const map = getPersistedWriteIds();
    map[key] = writeId;
    localStorage.setItem(SYNCED_WRITE_IDS_KEY, JSON.stringify(map));
  } catch (e) {}
};

const clearPersistedWriteIds = () => {
  lastSyncedWriteIds.clear();
  try {
    localStorage.removeItem(SYNCED_WRITE_IDS_KEY);
  } catch (e) {}
};

const getPendingSyncKeys = () => {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_META_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
};

const markPendingSync = (key) => {
  try {
    const keys = new Set(getPendingSyncKeys());
    keys.add(key);
    localStorage.setItem(PENDING_SYNC_META_KEY, JSON.stringify(Array.from(keys)));
  } catch (e) {}
};

const clearPendingSync = (key) => {
  try {
    const keys = getPendingSyncKeys().filter((k) => k !== key);
    if (keys.length === 0) {
      localStorage.removeItem(PENDING_SYNC_META_KEY);
    } else {
      localStorage.setItem(PENDING_SYNC_META_KEY, JSON.stringify(keys));
    }
  } catch (e) {}
};

export const hasPendingCloudSyncs = () =>
  activeCloudWrites > 0 || syncDebounceTimers.size > 0 || getPendingSyncKeys().length > 0;

const writeLocalStorageSafe = (key, cleanVal) => {
  // Large collections (> 400 rows) live in memoryCache + IndexedDB so we never freeze the UI
  // thread with multi-MB JSON.stringify calls or hit the 5MB localStorage quota.
  if (Array.isArray(cleanVal) && cleanVal.length > 400) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
    return;
  }
  try {
    localStorage.setItem(key, JSON.stringify(cleanVal));
  } catch (e) {
    // Quota exceeded: remove overflowing key from localStorage rather than writing a truncated stub;
    // IndexedDB + memoryCache remain the authoritative unlimited local store.
    console.warn(`[LocalStorage Quota Exceeded] Storing only in memory & IndexedDB for "${key}".`);
    try {
      localStorage.removeItem(key);
    } catch (e2) {}
  }
};

const getItemTimestamp = (item) => {
  if (!item || typeof item !== 'object') return 0;
  const raw = item.updatedAt || item.deliveredAt || item.createdAt || 0;
  const ts = new Date(raw).getTime();
  return Number.isFinite(ts) ? ts : 0;
};

/**
 * Tombstone store for explicit user deletions so deleted items stay deleted across devices,
 * while unsynced or offline creations are never discarded.
 */
const pruneTombstones = (rawMap) => {
  const cutoff = Date.now() - TOMBSTONE_RETENTION_MS;
  const pruned = {};
  if (!rawMap || typeof rawMap !== 'object') return pruned;

  for (const [colKey, entries] of Object.entries(rawMap)) {
    if (!entries || typeof entries !== 'object') continue;
    const valid = Object.entries(entries)
      .filter(([, ts]) => typeof ts === 'number' && ts >= cutoff)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_TOMBSTONES_PER_COLLECTION);
    if (valid.length > 0) {
      pruned[colKey] = Object.fromEntries(valid);
    }
  }
  return pruned;
};

const getLocalTombstones = () => {
  if (memoryCache.has(TOMBSTONE_KEY)) {
    return memoryCache.get(TOMBSTONE_KEY) || {};
  }
  try {
    const raw = localStorage.getItem(TOMBSTONE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const clean = pruneTombstones(parsed);
    memoryCache.set(TOMBSTONE_KEY, clean);
    return clean;
  } catch (e) {
    return {};
  }
};

const saveLocalTombstones = (tombstoneMap) => {
  const clean = pruneTombstones(tombstoneMap);
  memoryCache.set(TOMBSTONE_KEY, clean);
  writeLocalStorageSafe(TOMBSTONE_KEY, clean);
  backupCollectionToIDB(TOMBSTONE_KEY, clean).catch(() => {});
  return clean;
};

const syncTombstonesToCloud = async (tombstoneMap) => {
  if (!db) return;
  try {
    const docRef = doc(db, 'app_data', TOMBSTONE_KEY);
    await writeDocWithRetry(
      () =>
        setDoc(docRef, {
          data: pruneTombstones(tombstoneMap),
          updatedAt: new Date().toISOString(),
        }),
      2
    );
  } catch (e) {
    markPendingSync(TOMBSTONE_KEY);
  }
};

const fetchMergedTombstones = async () => {
  const local = getLocalTombstones();
  if (!db) return local;
  try {
    const snap = await getDoc(doc(db, 'app_data', TOMBSTONE_KEY));
    if (!snap.exists()) return local;
    const cloud = snap.data()?.data;
    if (!cloud || typeof cloud !== 'object') return local;

    const merged = { ...local };
    for (const [colKey, cloudEntries] of Object.entries(cloud)) {
      if (!cloudEntries || typeof cloudEntries !== 'object') continue;
      merged[colKey] = { ...(merged[colKey] || {}) };
      for (const [idKey, ts] of Object.entries(cloudEntries)) {
        if (typeof ts === 'number') {
          merged[colKey][idKey] = Math.max(merged[colKey][idKey] || 0, ts);
        }
      }
    }
    return saveLocalTombstones(merged);
  } catch (e) {
    return local;
  }
};

export const recordDeletedIds = (key, ids = []) => {
  if (!key || !Array.isArray(ids) || ids.length === 0) return;
  const now = Date.now();
  const map = { ...getLocalTombstones() };
  const colMap = { ...(map[key] || {}) };
  let added = false;
  for (const id of ids) {
    const clean = String(id || '').trim();
    if (!clean) continue;
    colMap[clean] = now;
    added = true;
  }
  if (!added) return;
  map[key] = colMap;
  const saved = saveLocalTombstones(map);
  if (db) {
    syncTombstonesToCloud(saved).catch(() => {});
  } else {
    markPendingSync(TOMBSTONE_KEY);
  }
};

export const clearTombstonesForIds = (key, ids = []) => {
  if (!key || !Array.isArray(ids) || ids.length === 0) return;
  const map = { ...getLocalTombstones() };
  if (!map[key]) return;
  const colMap = { ...map[key] };
  let changed = false;
  for (const id of ids) {
    const clean = String(id || '').trim();
    if (clean && colMap[clean]) {
      delete colMap[clean];
      changed = true;
    }
  }
  if (!changed) return;
  map[key] = colMap;
  const saved = saveLocalTombstones(map);
  if (db) {
    syncTombstonesToCloud(saved).catch(() => {});
  }
};

const isItemTombstoned = (tombstones, key, item) => {
  if (!item || !tombstones || !tombstones[key]) return false;
  const colMap = tombstones[key];
  const itemTime = getItemTimestamp(item);
  const idStr = item.id ? String(item.id).trim() : '';
  if (idStr && colMap[idStr]) {
    if (!itemTime || colMap[idStr] >= itemTime) return true;
  }
  const cKey = getCanonicalKeyForCollection(key, item);
  if (!idStr && cKey && colMap[cKey]) {
    if (!itemTime || colMap[cKey] >= itemTime) return true;
  }
  return false;
};

/**
 * Canonical Domain Deduplication:
 * Guarantees that no duplicate records can ever be written or kept in localStorage or Firestore.
 */
export const deduplicateCollection = (key, list) => {
  if (!Array.isArray(list)) return list;

  const seen = new Map();

  for (const item of list) {
    if (!item) continue;
    let uniqueKey;

    if (key === STORAGE_KEYS.INWARDS) {
      uniqueKey = item.id
        ? String(item.id).trim()
        : String(item.inwardNo || '').trim().toLowerCase() || JSON.stringify(item);
    } else if (key === STORAGE_KEYS.OUTWARDS) {
      uniqueKey = item.id
        ? String(item.id).trim()
        : String(item.outwardNo || '').trim().toLowerCase() || JSON.stringify(item);
    } else if (key === STORAGE_KEYS.INWARD_ITEMS) {
      uniqueKey = item.id
        ? String(item.id).trim()
        : `${item.inwardNo || ''}_${item.lrNo}_${item.consigneeName || ''}_${item.pkg || ''}`;
    } else if (key === STORAGE_KEYS.OUTWARD_ITEMS) {
      uniqueKey = item.id
        ? String(item.id).trim()
        : `${item.outwardNo || ''}_${item.lrNo}_${item.consigneeName || ''}_${item.pkg || ''}`;
    } else {
      uniqueKey = String(item.id || JSON.stringify(item));
    }

    if (!uniqueKey) continue;

    if (!seen.has(uniqueKey)) {
      seen.set(uniqueKey, item);
    } else {
      const existing = seen.get(uniqueKey);
      const isDelivered =
        existing.status === 'DELIVERED' ||
        item.status === 'DELIVERED' ||
        Boolean(item.outwardNo && item.outwardNo !== '-' && !String(item.outwardNo).toUpperCase().startsWith('STOCK-OUT'));

      const existingTs = getItemTimestamp(existing);
      const itemTs = getItemTimestamp(item);
      const older = itemTs >= existingTs ? existing : item;
      const newer = itemTs >= existingTs ? item : existing;

      const resolvedOutwardNo =
        newer.outwardNo && newer.outwardNo !== '-' ? newer.outwardNo : older.outwardNo;
      const resolvedOutwardDate =
        newer.outwardDate && newer.outwardDate !== '-' ? newer.outwardDate : older.outwardDate;

      seen.set(uniqueKey, {
        ...older,
        ...newer,
        status: isDelivered ? 'DELIVERED' : newer.status || older.status || 'PENDING',
        outwardNo: resolvedOutwardNo || newer.outwardNo || older.outwardNo || '-',
        outwardDate: resolvedOutwardDate || newer.outwardDate || older.outwardDate || '-',
        pkg: Math.max(Number(older.pkg) || 0, Number(newer.pkg) || 0),
        toPayAmount: Number(newer.toPayAmount ?? older.toPayAmount) || 0,
        tbbAmount: Number(newer.tbbAmount ?? older.tbbAmount) || 0,
        paidAmount: Number(newer.paidAmount ?? older.paidAmount) || 0,
      });
    }
  }

  return Array.from(seen.values());
};

export const getCanonicalKeyForCollection = (key, item) => {
  if (!item) return '';
  if (key === STORAGE_KEYS.INWARDS) {
    return item.id ? String(item.id).trim() : String(item.inwardNo || '').trim().toLowerCase();
  }
  if (key === STORAGE_KEYS.OUTWARDS) {
    return item.id ? String(item.id).trim() : String(item.outwardNo || '').trim().toLowerCase();
  }
  if (key === STORAGE_KEYS.INWARD_ITEMS) {
    return item.id
      ? String(item.id).trim()
      : `${item.inwardNo || ''}_${item.lrNo}_${item.consigneeName || ''}_${item.pkg || ''}`;
  }
  if (key === STORAGE_KEYS.OUTWARD_ITEMS) {
    return item.id
      ? String(item.id).trim()
      : `${item.outwardNo || ''}_${item.lrNo}_${item.consigneeName || ''}_${item.pkg || ''}`;
  }
  return String(item.id || '').trim();
};

/**
 * Safe non-destructive merge between two versions of an array collection.
 * Preserves records unique to either side (unless explicitly tombstoned) and resolves
 * collisions by latest modification timestamp (preferring primaryList on equal timestamps).
 */
const mergeCollectionArrays = (key, primaryList, secondaryList, tombstones = {}, primaryIsNewerOnTie = true) => {
  const safePrimary = Array.isArray(primaryList) ? primaryList : [];
  const safeSecondary = Array.isArray(secondaryList) ? secondaryList : [];
  const mergedMap = new Map();

  const insertItem = (item, fromPrimary) => {
    if (!item) return;
    if (isItemTombstoned(tombstones, key, item)) return;
    const cKey = getCanonicalKeyForCollection(key, item);
    if (!cKey) return;

    if (!mergedMap.has(cKey)) {
      mergedMap.set(cKey, { item, fromPrimary });
      return;
    }

    const existingEntry = mergedMap.get(cKey);
    const existingTs = getItemTimestamp(existingEntry.item);
    const incomingTs = getItemTimestamp(item);

    const shouldReplace =
      incomingTs > existingTs ||
      (incomingTs === existingTs && (primaryIsNewerOnTie ? fromPrimary : !fromPrimary));

    if (shouldReplace) {
      mergedMap.set(cKey, {
        item: { ...existingEntry.item, ...item },
        fromPrimary,
      });
    } else {
      mergedMap.set(cKey, {
        item: { ...item, ...existingEntry.item },
        fromPrimary: existingEntry.fromPrimary,
      });
    }
  };

  for (const item of safeSecondary) insertItem(item, false);
  for (const item of safePrimary) insertItem(item, true);

  return deduplicateCollection(
    key,
    Array.from(mergedMap.values()).map((entry) => entry.item)
  );
};

/**
 * Read item from memory cache or localStorage with fallback default.
 * Never caches defaultVal when storage has not yet hydrated from IndexedDB so cold starts
 * never poison memoryCache with empty arrays for >400-row collections.
 */
export const getStoredItem = (key, defaultVal = []) => {
  if (memoryCache.has(key)) {
    return memoryCache.get(key);
  }
  try {
    const item = localStorage.getItem(key);
    if (item !== null && item !== undefined) {
      const parsed = JSON.parse(item);
      memoryCache.set(key, parsed);
      return parsed;
    }
  } catch (e) {}
  if (hasHydratedIDB) {
    return defaultVal;
  }
  return defaultVal;
};

/**
 * Hydrate in-memory cache directly from Enterprise IndexedDB in parallel.
 * Immune to browser 5MB localStorage quota limits.
 */
export const hydrateMemoryFromIDB = async () => {
  if (hasHydratedIDB) return;
  if (idbHydrationPromise) return idbHydrationPromise;

  const keys = [...Object.values(STORAGE_KEYS), TOMBSTONE_KEY];
  idbHydrationPromise = Promise.all(
    keys.map(async (key) => {
      try {
        const data = await getCollectionFromIDB(key);
        if (data !== null && data !== undefined) {
          const current = memoryCache.get(key);
          if (key === TOMBSTONE_KEY) {
            if (typeof data === 'object' && !Array.isArray(data)) {
              const mergedTombstones = pruneTombstones({ ...(data || {}), ...(current || {}) });
              memoryCache.set(key, mergedTombstones);
            }
            return;
          }

          if (!current) {
            memoryCache.set(key, Array.isArray(data) ? deduplicateCollection(key, data) : data);
          } else if (Array.isArray(data) && Array.isArray(current)) {
            if (current.length === 0) {
              memoryCache.set(key, deduplicateCollection(key, data));
            } else if (data.length > current.length) {
              // Merge any local writes made before IDB finished hydrating without dropping IDB records
              const merged = mergeCollectionArrays(key, current, data, getLocalTombstones(), true);
              memoryCache.set(key, merged);
            }
          } else if (!Array.isArray(data) && typeof data === 'object') {
            memoryCache.set(key, { ...data, ...(typeof current === 'object' ? current : {}) });
          }
        }
      } catch (e) {
        console.warn(`[IDB Hydration] Error loading "${key}":`, e);
      }
    })
  )
    .then(() => {
      hasHydratedIDB = true;
    })
    .finally(() => {
      idbHydrationPromise = null;
    });

  return idbHydrationPromise;
};

export const ensureStorageHydrated = hydrateMemoryFromIDB;

// Immediate background warm-up of memory cache on module load
hydrateMemoryFromIDB().catch(() => {});

/**
 * Write item to memory cache AND localStorage without pushing to Firestore.
 * Used during cloud hydration and remote onSnapshot updates.
 */
export const setStoredItemLocalOnly = (key, val) => {
  lastLocalWriteTimes.set(key, Date.now());
  const cleanVal = Array.isArray(val) ? deduplicateCollection(key, val) : val;
  memoryCache.set(key, cleanVal);
  writeLocalStorageSafe(key, cleanVal);
  return backupCollectionToIDB(key, cleanVal).catch(() => {});
};

const enqueueCollectionWrite = (key, taskFn) => {
  const prev = collectionWriteQueues.get(key) || Promise.resolve();
  const next = prev.then(taskFn, taskFn);
  collectionWriteQueues.set(key, next.catch(() => {}));
  return next;
};

/**
 * Write item to memory cache, localStorage AND trigger serialized sync to Cloud Firestore.
 * Supports immediate: true or { immediate: true, allowEmptyClear: false } options.
 */
export const setStoredItem = (key, val, immediateOrOptions = false) => {
  const options =
    typeof immediateOrOptions === 'object' && immediateOrOptions !== null
      ? immediateOrOptions
      : { immediate: Boolean(immediateOrOptions) };
  const immediate = Boolean(options.immediate);

  lastLocalWriteTimes.set(key, Date.now());
  const cleanVal = Array.isArray(val) ? deduplicateCollection(key, val) : val;
  memoryCache.set(key, cleanVal);
  writeLocalStorageSafe(key, cleanVal);

  // Dual-tier asynchronous persistence to IndexedDB (unlimited GB-scale storage, immune to 5MB localStorage limits)
  const idbPromise = backupCollectionToIDB(key, cleanVal).catch(() => {});

  // Immediate sync option for transactional saves that await full persistence
  if (immediate && !isApplyingRemoteUpdate) {
    if (syncDebounceTimers.has(key)) {
      clearTimeout(syncDebounceTimers.get(key));
      syncDebounceTimers.delete(key);
    }
    pendingDebouncedPayloads.delete(key);
    return Promise.all([
      idbPromise,
      syncToFirestore(key, cleanVal, options).catch((err) =>
        console.warn(`[Firestore Immediate Sync Warning] "${key}":`, err?.message || err)
      ),
    ]);
  }

  // Debounce Firestore sync so rapid typing/row addition doesn't fire concurrent chunk storms
  if (!isApplyingRemoteUpdate) {
    if (syncDebounceTimers.has(key)) {
      clearTimeout(syncDebounceTimers.get(key));
    }
    pendingDebouncedPayloads.set(key, { val: cleanVal, options });
    const timer = setTimeout(() => {
      syncDebounceTimers.delete(key);
      const pending = pendingDebouncedPayloads.get(key);
      pendingDebouncedPayloads.delete(key);
      syncToFirestore(key, pending?.val ?? cleanVal, pending?.options ?? options).catch((err) =>
        console.warn(`[Firestore Sync Warning] Unable to sync "${key}":`, err?.message || err)
      );
    }, 250);
    syncDebounceTimers.set(key, timer);
  }

  return idbPromise;
};

export const setStoredItemAsync = async (key, val, immediateSync = true) => {
  return setStoredItem(key, val, immediateSync);
};

/**
 * Recursively strips `undefined` values so Firestore `setDoc` never rejects a batch/chunk.
 */
const sanitizeForFirestore = (val) => {
  if (val === undefined) return null;
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => (item === undefined ? null : sanitizeForFirestore(item)));
  }
  const clean = {};
  for (const [k, v] of Object.entries(val)) {
    if (v !== undefined) {
      clean[k] = sanitizeForFirestore(v);
    }
  }
  return clean;
};

const writeDocWithRetry = async (fn, retries = 3) => {
  const delays = [350, 800, 1500];
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        const waitMs = delays[Math.min(attempt, delays.length - 1)];
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  throw lastErr;
};

/**
 * Reads and validates all chunks for a chunked collection.
 * Retries once after 500ms if any chunk is missing or totalCount mismatches (e.g. concurrent write in flight).
 */
const readChunkedSnapshotData = async (key, snapData, attempt = 0) => {
  const chunkCount = Number(snapData?.chunkCount) || 0;
  if (chunkCount <= 0) {
    return { complete: true, data: [] };
  }

  const chunkPromises = [];
  for (let i = 0; i < chunkCount; i++) {
    chunkPromises.push(getDoc(doc(db, 'app_data', `${key}_chunk_${i}`)));
  }
  const chunkSnaps = await Promise.all(chunkPromises);

  const allData = [];
  let missingChunk = false;
  for (const cSnap of chunkSnaps) {
    if (!cSnap.exists() || !Array.isArray(cSnap.data()?.data)) {
      missingChunk = true;
      break;
    }
    allData.push(...cSnap.data().data);
  }

  const expectedCount =
    typeof snapData?.totalCount === 'number' ? snapData.totalCount : null;
  const countMismatch = expectedCount !== null && allData.length !== expectedCount;

  if ((missingChunk || countMismatch) && attempt < 1) {
    await new Promise((r) => setTimeout(r, 500));
    const latestMainSnap = await getDoc(doc(db, 'app_data', key));
    if (latestMainSnap.exists() && latestMainSnap.data()?.chunked) {
      return readChunkedSnapshotData(key, latestMainSnap.data(), attempt + 1);
    }
  }

  if (missingChunk || countMismatch) {
    return {
      complete: false,
      data: null,
      reason: missingChunk ? 'missing_chunk' : `count_mismatch(${allData.length}!=${expectedCount})`,
    };
  }

  return { complete: true, data: allData };
};

/**
 * Sync item to Cloud Firestore asynchronously through a serialized per-key write queue
 * with Pre-Write Cloud Merge and anti-shrink protection.
 */
export const syncToFirestore = async (key, val, options = {}) => {
  if (!db) {
    console.warn('[Firestore] Database instance not ready. Stored locally.');
    markPendingSync(key);
    return;
  }

  if (key === TOMBSTONE_KEY) {
    return syncTombstonesToCloud(val);
  }

  return enqueueCollectionWrite(key, async () => {
    activeCloudWrites++;
    try {
      await hydrateMemoryFromIDB();

      const allowEmptyClear = Boolean(options?.allowEmptyClear);
      let payloadToSync = sanitizeForFirestore(val);
      const docRef = doc(db, 'app_data', key);

      // Fetch current cloud metadata before writing to prevent overwriting newer remote data
      // or accidentally shrinking a populated collection due to stale/partial state.
      let cloudSnap = null;
      try {
        cloudSnap = await getDoc(docRef);
      } catch (_readErr) {
        // Offline / read blocked; proceed with write retry and markPendingSync on failure
      }

      let previousChunkCount = 0;
      if (cloudSnap && cloudSnap.exists() && Array.isArray(payloadToSync) && !allowEmptyClear) {
        const snapData = cloudSnap.data();
        previousChunkCount = Number(snapData?.chunkCount) || 0;
        const cloudCount = snapData?.chunked
          ? Number(snapData?.totalCount) || 0
          : Array.isArray(snapData?.data)
          ? snapData.data.length
          : 0;

        const persistedWriteIds = getPersistedWriteIds();
        const knownWriteId = lastLocalWriteIds.get(key) || lastSyncedWriteIds.get(key) || persistedWriteIds[key];
        const remoteChangedSinceSync = Boolean(snapData?.writeId && snapData.writeId !== knownWriteId);
        const drasticShrink = cloudCount >= 20 && payloadToSync.length < Math.floor(cloudCount * 0.5);

        if (remoteChangedSinceSync || drasticShrink) {
          let cloudArray = null;
          if (snapData?.chunked && snapData?.chunkCount) {
            const chunkRes = await readChunkedSnapshotData(key, snapData);
            if (chunkRes.complete) cloudArray = chunkRes.data;
          } else if (Array.isArray(snapData?.data)) {
            cloudArray = snapData.data;
          }

          if (Array.isArray(cloudArray)) {
            const tombstones = await fetchMergedTombstones();
            if (drasticShrink && payloadToSync.length === 0) {
              console.warn(`[Firestore Safeguard] Blocked unexpected empty overwrite of "${key}" (cloud has ${cloudCount} rows). Preserving cloud data.`);
              payloadToSync = mergeCollectionArrays(key, cloudArray, [], tombstones, true);
              setStoredItemLocalOnly(key, payloadToSync);
              return;
            }
            payloadToSync = sanitizeForFirestore(
              mergeCollectionArrays(key, payloadToSync, cloudArray, tombstones, true)
            );
            // Keep local cache & IDB aligned with reconciled records
            memoryCache.set(key, payloadToSync);
            writeLocalStorageSafe(key, payloadToSync);
            backupCollectionToIDB(key, payloadToSync).catch(() => {});
          } else if (drasticShrink) {
            throw new Error(`Safeguard halted overwrite of "${key}": cloud chunks incomplete and local payload shrank from ${cloudCount} to ${payloadToSync.length}.`);
          }
        }
      } else if (cloudSnap && cloudSnap.exists() && cloudSnap.data()?.chunkCount) {
        previousChunkCount = Number(cloudSnap.data().chunkCount) || 0;
      }

      const writeId = `w_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      lastLocalWriteIds.set(key, writeId);

      const isLargeArray = Array.isArray(payloadToSync) && payloadToSync.length > CHUNK_SIZE;

      if (isLargeArray) {
        // 1. Chunked storage for large arrays (200 items/chunk, well under Firestore 1 MiB limit)
        const chunkCount = Math.ceil(payloadToSync.length / CHUNK_SIZE);
        const BATCH_CONCURRENCY = 5;
        for (let start = 0; start < chunkCount; start += BATCH_CONCURRENCY) {
          const batchPromises = [];
          const end = Math.min(start + BATCH_CONCURRENCY, chunkCount);
          for (let i = start; i < end; i++) {
            const chunkData = payloadToSync.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
            const chunkDocRef = doc(db, 'app_data', `${key}_chunk_${i}`);
            batchPromises.push(
              writeDocWithRetry(() =>
                setDoc(chunkDocRef, {
                  chunkIndex: i,
                  writeId,
                  data: chunkData,
                  updatedAt: new Date().toISOString(),
                })
              )
            );
          }
          await Promise.all(batchPromises);
        }

        // Primary doc holds metadata pointing to chunks + client writeId (written LAST after chunks succeed)
        await writeDocWithRetry(() =>
          setDoc(docRef, {
            chunked: true,
            chunkCount,
            totalCount: payloadToSync.length,
            updatedAt: new Date().toISOString(),
            writeId,
          })
        );

        // Best-effort cleanup of trailing stale chunks if collection shrank across chunk boundary
        if (previousChunkCount > chunkCount) {
          for (let i = chunkCount; i < previousChunkCount; i++) {
            deleteDoc(doc(db, 'app_data', `${key}_chunk_${i}`)).catch(() => {});
          }
        }
      } else {
        // Small arrays or objects fit comfortably in primary doc
        await writeDocWithRetry(() =>
          setDoc(
            docRef,
            {
              chunked: false,
              data: payloadToSync,
              ...(Array.isArray(payloadToSync) ? { totalCount: payloadToSync.length } : {}),
              updatedAt: new Date().toISOString(),
              writeId,
            },
            { merge: false }
          )
        );

        if (previousChunkCount > 0) {
          for (let i = 0; i < previousChunkCount; i++) {
            deleteDoc(doc(db, 'app_data', `${key}_chunk_${i}`)).catch(() => {});
          }
        }
      }

      // Only persist synced writeId and clear pending flag AFTER all Firestore writes succeed
      persistSyncedWriteId(key, writeId);
      clearPendingSync(key);
    } catch (err) {
      markPendingSync(key);
      console.warn(`[Firestore Sync Error] Collection "${key}":`, err?.message || err);
      throw err;
    } finally {
      activeCloudWrites = Math.max(0, activeCloudWrites - 1);
    }
  });
};

export const flushPendingSyncs = async () => {
  // First fire any debounced writes that haven't started yet
  if (syncDebounceTimers.size > 0) {
    for (const [key, timer] of syncDebounceTimers.entries()) {
      clearTimeout(timer);
      syncDebounceTimers.delete(key);
      const pending = pendingDebouncedPayloads.get(key);
      pendingDebouncedPayloads.delete(key);
      if (pending) {
        markPendingSync(key);
        if (!memoryCache.has(key)) {
          memoryCache.set(key, pending.val);
        }
      }
    }
  }

  if (!db || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0;
  await hydrateMemoryFromIDB();

  const keys = getPendingSyncKeys();
  if (keys.length === 0) return 0;

  let flushed = 0;
  for (const key of keys) {
    try {
      const data = key === TOMBSTONE_KEY ? getLocalTombstones() : getStoredItem(key, null);
      if (data !== null && data !== undefined) {
        await syncToFirestore(key, data);
        flushed++;
      } else {
        clearPendingSync(key);
      }
    } catch (e) {
      // Keep in pending queue for next retry
    }
  }
  return flushed;
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    flushPendingSyncs().catch(() => {});
  });

  window.addEventListener('beforeunload', (e) => {
    if (syncDebounceTimers.size > 0 || activeCloudWrites > 0 || getPendingSyncKeys().length > 0) {
      flushPendingSyncs().catch(() => {});
      e.preventDefault();
      e.returnValue = '';
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSyncs().catch(() => {});
      }
    });
  }

  setInterval(() => {
    if (getPendingSyncKeys().length > 0 || syncDebounceTimers.size > 0) {
      flushPendingSyncs().catch(() => {});
    }
  }, 15000);
}

/**
 * Fetch a single key directly from Cloud Firestore
 */
export const fetchFromFirestore = async (key, forceRefresh = false) => {
  if (!db) return { exists: false, data: null };

  try {
    const docRef = doc(db, 'app_data', key);
    const snap = await getDoc(docRef);

    if (snap.exists()) {
      const snapData = snap.data();
      const persistedWriteIds = getPersistedWriteIds();
      const localCached = memoryCache.get(key);
      const isCountValid =
        !Array.isArray(localCached) ||
        !snapData?.totalCount ||
        localCached.length === snapData.totalCount;

      if (
        !forceRefresh &&
        snapData?.writeId &&
        (lastSyncedWriteIds.get(key) === snapData.writeId ||
          persistedWriteIds[key] === snapData.writeId) &&
        localCached !== undefined &&
        isCountValid
      ) {
        lastSyncedWriteIds.set(key, snapData.writeId);
        return { exists: true, data: localCached, unchanged: true };
      }

      if (snapData?.chunked && snapData?.chunkCount) {
        const chunkRes = await readChunkedSnapshotData(key, snapData);
        if (!chunkRes.complete) {
          console.warn(`[Firestore Chunk Validation Warning] "${key}": ${chunkRes.reason}`);
          return { exists: false, data: null, incomplete: true };
        }
        if (snapData?.writeId) {
          persistSyncedWriteId(key, snapData.writeId);
        }
        return { exists: true, data: chunkRes.data };
      }

      if (snapData?.data !== undefined) {
        if (snapData?.writeId) {
          persistSyncedWriteId(key, snapData.writeId);
        }
        return { exists: true, data: snapData.data };
      }
    }

    return { exists: false, data: null };
  } catch (err) {
    console.warn(`[Firestore Fetch Error] "${key}":`, err?.message || err);
    return { exists: false, data: null, error: err };
  }
};

/**
 * Bulk push all local data to Cloud Firestore
 */
export const syncAllToFirestore = async () => {
  await hydrateMemoryFromIDB();
  const keys = Object.values(STORAGE_KEYS);
  let syncedCount = 0;
  for (const key of keys) {
    if (!memoryCache.has(key)) {
      const ls = localStorage.getItem(key);
      if (!ls) continue;
    }
    const data = getStoredItem(key, null);
    if (data !== undefined && data !== null) {
      await syncToFirestore(key, data);
      syncedCount++;
    }
  }
  return syncedCount;
};

/**
 * Bulk pull all data from Cloud Firestore in parallel for instant loading
 */
export const pullAllFromFirestore = async (forceRefresh = false) => {
  await hydrateMemoryFromIDB();
  const tombstones = await fetchMergedTombstones();
  const keys = Object.values(STORAGE_KEYS);
  let pulledCount = 0;

  isApplyingRemoteUpdate = true;
  try {
    const results = await Promise.all(
      keys.map(async (key) => {
        const res = await fetchFromFirestore(key, forceRefresh);
        return { key, res };
      })
    );

    for (const { key, res } of results) {
      if (res.exists && res.unchanged) {
        pulledCount++;
        continue;
      }
      if (res.exists && res.data !== null && res.data !== undefined) {
        const localData = memoryCache.has(key) ? memoryCache.get(key) : getStoredItem(key, null);
        if (Array.isArray(localData) && Array.isArray(res.data)) {
          const merged = mergeCollectionArrays(key, localData, res.data, tombstones, false);
          setStoredItemLocalOnly(key, merged);
          if (merged.length > res.data.length) {
            syncToFirestore(key, merged).catch(console.warn);
          }
          pulledCount++;
          continue;
        }
        if (Array.isArray(res.data)) {
          const filtered = deduplicateCollection(
            key,
            res.data.filter((item) => !isItemTombstoned(tombstones, key, item))
          );
          setStoredItemLocalOnly(key, filtered);
        } else {
          setStoredItemLocalOnly(key, deduplicateCollection(key, res.data));
        }
        pulledCount++;
      }
    }
  } finally {
    isApplyingRemoteUpdate = false;
  }

  return pulledCount;
};

/**
 * Test Firestore database connection
 */
export const testFirestoreConnection = async () => {
  try {
    if (!db) throw new Error('Firestore instance is not initialized.');
    const testDoc = doc(db, '_connection_check', 'ping');
    await setDoc(testDoc, { ping: true, timestamp: new Date().toISOString() });
    const snap = await getDoc(testDoc);
    return { success: snap.exists() };
  } catch (err) {
    console.error('Firestore Healthcheck Failed:', err);
    return { success: false, error: err?.message || String(err) };
  }
};

/**
 * Safe Asynchronous Hydration & Initialization:
 * 1. Hydrates memory cache from persistent Enterprise IndexedDB first (zero-latency, unlimited quota).
 * 2. Flushes any queued offline writes before pulling.
 * 3. Pulls Cloud Firestore records with validated non-destructive merge.
 */
export const safeInitializeData = async () => {
  try {
    await hydrateMemoryFromIDB();
    await flushPendingSyncs().catch(() => {});

    const pulledCount = await pullAllFromFirestore();

    if (pulledCount > 0) {
      return { success: true, source: 'firestore' };
    }

    const idbInwards = await getCollectionFromIDB(STORAGE_KEYS.INWARDS);
    const idbMasters = await getCollectionFromIDB(STORAGE_KEYS.MASTERS);
    if ((Array.isArray(idbInwards) && idbInwards.length > 0) || idbMasters) {
      console.log('[Storage Init] Restoring from IndexedDB backup and uploading to Cloud.');
      for (const key of Object.values(STORAGE_KEYS)) {
        const idbData = await getCollectionFromIDB(key);
        if (idbData !== null && idbData !== undefined) {
          setStoredItemLocalOnly(key, idbData);
        }
      }
      await syncAllToFirestore();
      return { success: true, source: 'indexedDB' };
    }

    const localInwards = localStorage.getItem(STORAGE_KEYS.INWARDS);
    const localMasters = localStorage.getItem(STORAGE_KEYS.MASTERS);

    if (localInwards || localMasters) {
      await syncAllToFirestore();
      return { success: true, source: 'localStorage' };
    }

    // Both Cloud and Local are empty -> Clean fresh initialization
    isApplyingRemoteUpdate = true;
    setStoredItemLocalOnly(STORAGE_KEYS.MASTERS, INITIAL_MASTERS);
    setStoredItemLocalOnly(STORAGE_KEYS.INWARDS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.INWARD_ITEMS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.OUTWARDS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.OUTWARD_ITEMS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.AUDIT_LOGS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.ACCOUNTING_VOUCHERS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.EXPENSES, []);
    isApplyingRemoteUpdate = false;

    await syncAllToFirestore();
    return { success: true, source: 'initialized' };
  } catch (err) {
    console.warn('[Storage Init] Cloud check encountered an error. Falling back to local storage:', err);
    return { success: false, error: err?.message || String(err), source: 'local_fallback' };
  }
};

/**
 * Completely wipe all records from both LocalStorage/IndexedDB and Cloud Firestore
 */
export const clearAllDatabaseData = async () => {
  isApplyingRemoteUpdate = true;
  try {
    memoryCache.clear();
    clearPersistedWriteIds();
    Object.values(STORAGE_KEYS).forEach((k) => {
      clearPendingSync(k);
      try {
        localStorage.removeItem(k);
      } catch (e) {}
    });
    try {
      localStorage.removeItem(TOMBSTONE_KEY);
    } catch (e) {}

    const emptyMasters = {
      transporters: [],
      vehicles: [],
      drivers: [],
      consignors: [],
      consignees: [],
      stations: [],
      deliveryPersons: [],
      owners: [],
    };

    setStoredItemLocalOnly(STORAGE_KEYS.MASTERS, emptyMasters);
    setStoredItemLocalOnly(STORAGE_KEYS.INWARDS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.INWARD_ITEMS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.OUTWARDS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.OUTWARD_ITEMS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.AUDIT_LOGS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.ACCOUNTING_VOUCHERS, []);
    setStoredItemLocalOnly(STORAGE_KEYS.EXPENSES, []);
    saveLocalTombstones({});

    if (db) {
      for (const key of Object.values(STORAGE_KEYS)) {
        try {
          const emptyVal = key === STORAGE_KEYS.MASTERS ? emptyMasters : [];
          await syncToFirestore(key, emptyVal, { allowEmptyClear: true });
        } catch (e) {
          console.warn(`Could not clear Firestore app_data/${key}:`, e);
        }
      }

      try {
        await setDoc(doc(db, 'app_data', TOMBSTONE_KEY), {
          data: {},
          updatedAt: new Date().toISOString(),
        });
      } catch (e) {}

      const granularCollections = [
        'athahar_inwards',
        'athahar_inward_items',
        'athahar_outwards',
        'athahar_outward_items',
        'athahar_accounting_vouchers',
        'athahar_expenses',
        'athahar_masters',
      ];
      for (const colName of granularCollections) {
        try {
          const colRef = collection(db, colName);
          const snap = await getDocs(colRef);
          for (const docSnap of snap.docs) {
            await deleteDoc(docSnap.ref);
          }
        } catch (e) {}
      }
    }
    return { success: true };
  } finally {
    isApplyingRemoteUpdate = false;
  }
};

/**
 * Real-time bidirectional synchronization listener:
 * Subscribes via onSnapshot to Firestore `app_data` documents.
 * Invokes onKeyChange(key, data) whenever a change is made from another device/browser.
 */
export const subscribeToFirestore = (onKeyChange) => {
  if (!db) return () => {};

  const unsubscribers = [];
  const keys = Object.values(STORAGE_KEYS);

  // Listen to remote deletions tombstone document as well
  try {
    const tombRef = doc(db, 'app_data', TOMBSTONE_KEY);
    const unsubTomb = onSnapshot(
      tombRef,
      (snap) => {
        if (!snap.exists() || snap.metadata.hasPendingWrites) return;
        const cloud = snap.data()?.data;
        if (!cloud || typeof cloud !== 'object') return;
        const local = getLocalTombstones();
        const merged = { ...local };
        for (const [colKey, entries] of Object.entries(cloud)) {
          if (!entries || typeof entries !== 'object') continue;
          merged[colKey] = { ...(merged[colKey] || {}) };
          for (const [idKey, ts] of Object.entries(entries)) {
            if (typeof ts === 'number') {
              merged[colKey][idKey] = Math.max(merged[colKey][idKey] || 0, ts);
            }
          }
        }
        saveLocalTombstones(merged);
      },
      () => {}
    );
    unsubscribers.push(unsubTomb);
  } catch (e) {}

  keys.forEach((key) => {
    try {
      const docRef = doc(db, 'app_data', key);
      const unsubscribe = onSnapshot(
        docRef,
        async (snap) => {
          if (!snap.exists()) return;
          if (snap.metadata.hasPendingWrites) return;

          const snapData = snap.data();
          // Echo Cancellation: Ignore snapshots matching our own writeId or last synced writeId
          if (
            snapData?.writeId &&
            (lastLocalWriteIds.get(key) === snapData.writeId ||
              lastSyncedWriteIds.get(key) === snapData.writeId)
          ) {
            return;
          }

          // Guard: If a local write occurred recently or is currently uploading/debouncing,
          // schedule a delayed merge instead of dropping or clobbering
          const lastWriteTime = lastLocalWriteTimes.get(key) || 0;
          const isRecentlyWrittenLocally = Date.now() - lastWriteTime < 6000;
          const hasPendingDebounce = syncDebounceTimers.has(key);
          if (
            (isRecentlyWrittenLocally || hasPendingDebounce) &&
            (!snapData?.writeId || snapData.writeId !== lastLocalWriteIds.get(key))
          ) {
            return;
          }

          let remoteData = snapData?.data;
          if (snapData?.chunked && snapData?.chunkCount) {
            try {
              const chunkRes = await readChunkedSnapshotData(key, snapData);
              if (!chunkRes.complete) {
                console.warn(`[Firestore onSnapshot incomplete chunks] "${key}": ${chunkRes.reason}`);
                return;
              }
              remoteData = chunkRes.data;
            } catch (chunkErr) {
              console.warn(`[Firestore onSnapshot chunk reassembly error] "${key}":`, chunkErr);
              return;
            }
          }

          if (remoteData === undefined || remoteData === null) return;

          await hydrateMemoryFromIDB();
          const localData = memoryCache.has(key) ? memoryCache.get(key) : getStoredItem(key, null);

          if (Array.isArray(remoteData)) {
            const tombstones = getLocalTombstones();
            if (Array.isArray(localData)) {
              remoteData = mergeCollectionArrays(key, localData, remoteData, tombstones, false);
            } else {
              remoteData = deduplicateCollection(
                key,
                remoteData.filter((item) => !isItemTombstoned(tombstones, key, item))
              );
            }
          }

          isApplyingRemoteUpdate = true;
          try {
            if (snapData?.writeId) {
              persistSyncedWriteId(key, snapData.writeId);
            }
            setStoredItemLocalOnly(key, remoteData);
            if (typeof onKeyChange === 'function') {
              onKeyChange(key, remoteData);
            }
          } finally {
            isApplyingRemoteUpdate = false;
          }
        },
        (err) => {
          console.warn(`[Firestore onSnapshot Error] "${key}":`, err?.message || err);
        }
      );
      unsubscribers.push(unsubscribe);
    } catch (err) {
      console.warn(`[Firestore Subscribe Error] "${key}":`, err);
    }
  });

  return () => {
    unsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch (e) {}
    });
  };
};

/**
 * Retained for backwards compatibility with any remaining imports.
 * Delegates safely without destructive overwrites.
 */
export const seedInitialData = () => {
  if (!memoryCache.has(STORAGE_KEYS.MASTERS) && !localStorage.getItem(STORAGE_KEYS.MASTERS)) {
    setStoredItemLocalOnly(STORAGE_KEYS.MASTERS, INITIAL_MASTERS);
  }
};
