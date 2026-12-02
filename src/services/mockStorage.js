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
let idbHydrationPromise = null;
let hasHydratedIDB = false;

const PENDING_SYNC_META_KEY = 'athahar_pending_sync_keys';
const SYNCED_WRITE_IDS_KEY = 'athahar_synced_write_ids';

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
    // Quota exceeded: remove overflowing key from localStorage rather than writing a truncated 20-item stub;
    // IndexedDB + memoryCache remain the authoritative unlimited local store.
    console.warn(`[LocalStorage Quota Exceeded] Storing only in memory & IndexedDB for "${key}".`);
    try {
      localStorage.removeItem(key);
    } catch (e2) {}
  }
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
      uniqueKey = item.id ? String(item.id).trim() : (String(item.inwardNo || '').trim().toLowerCase() || JSON.stringify(item));
    } else if (key === STORAGE_KEYS.OUTWARDS) {
      uniqueKey = item.id ? String(item.id).trim() : (String(item.outwardNo || '').trim().toLowerCase() || JSON.stringify(item));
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
        Boolean(item.outwardNo && item.outwardNo !== '-');

      const resolvedOutwardNo =
        item.outwardNo && item.outwardNo !== '-' ? item.outwardNo : existing.outwardNo;
      const resolvedOutwardDate =
        item.outwardDate && item.outwardDate !== '-' ? item.outwardDate : existing.outwardDate;

      seen.set(uniqueKey, {
        ...existing,
        ...item,
        status: isDelivered ? 'DELIVERED' : (existing.status || item.status || 'PENDING'),
        outwardNo: resolvedOutwardNo || existing.outwardNo || item.outwardNo || '-',
        outwardDate: resolvedOutwardDate || existing.outwardDate || item.outwardDate || '-',
        pkg: Math.max(Number(existing.pkg) || 0, Number(item.pkg) || 0),
        toPayAmount: Math.max(Number(existing.toPayAmount) || 0, Number(item.toPayAmount) || 0),
        tbbAmount: Math.max(Number(existing.tbbAmount) || 0, Number(item.tbbAmount) || 0),
        paidAmount: Math.max(Number(existing.paidAmount) || 0, Number(item.paidAmount) || 0),
      });
    }
  }

  return Array.from(seen.values());
};

export const getCanonicalKeyForCollection = (key, item) => {
  if (!item) return '';
  if (key === STORAGE_KEYS.INWARDS) return item.id ? String(item.id).trim() : String(item.inwardNo || '').trim().toLowerCase();
  if (key === STORAGE_KEYS.OUTWARDS) return item.id ? String(item.id).trim() : String(item.outwardNo || '').trim().toLowerCase();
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
 * Read item from memory cache or localStorage with fallback default
 */
export const getStoredItem = (key, defaultVal = []) => {
  if (memoryCache.has(key)) {
    return memoryCache.get(key);
  }
  try {
    const item = localStorage.getItem(key);
    const parsed = item ? JSON.parse(item) : defaultVal;
    memoryCache.set(key, parsed);
    return parsed;
  } catch (e) {
    return defaultVal;
  }
};

/**
 * Hydrate in-memory cache directly from Enterprise IndexedDB in parallel
 * Immune to browser 5MB localStorage quota limits.
 */
export const hydrateMemoryFromIDB = async () => {
  if (hasHydratedIDB) return;
  if (idbHydrationPromise) return idbHydrationPromise;

  const keys = Object.values(STORAGE_KEYS);
  idbHydrationPromise = Promise.all(
    keys.map(async (key) => {
      try {
        const data = await getCollectionFromIDB(key);
        if (data !== null && data !== undefined) {
          const current = memoryCache.get(key);
          // Hydrate if memoryCache is empty, or if IDB has valid object/array
          const shouldHydrate =
            !current ||
            (!Array.isArray(data) && typeof data === 'object') ||
            (Array.isArray(data) && (!Array.isArray(current) || data.length >= current.length));
          if (shouldHydrate) {
            memoryCache.set(key, data);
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
  // Dual-tier asynchronous persistence to IndexedDB (unlimited GB-scale storage, immune to 5MB localStorage limits)
  return backupCollectionToIDB(key, cleanVal).catch(() => {});
};

/**
 * Write item to memory cache, localStorage AND trigger debounced sync to Cloud Firestore
 * Supports immediate: true for transactional saves that await full persistence.
 */
export const setStoredItem = (key, val, immediate = false) => {
  lastLocalWriteTimes.set(key, Date.now());
  const cleanVal = Array.isArray(val) ? deduplicateCollection(key, val) : val;
  memoryCache.set(key, cleanVal);
  writeLocalStorageSafe(key, cleanVal);

  // Dual-tier asynchronous persistence to IndexedDB (unlimited GB-scale storage, immune to 5MB localStorage limits)
  const idbPromise = backupCollectionToIDB(key, cleanVal).catch(() => {});

  // Immediate sync option for forms saving large datasets before navigation
  if (immediate && !isApplyingRemoteUpdate) {
    if (syncDebounceTimers.has(key)) {
      clearTimeout(syncDebounceTimers.get(key));
      syncDebounceTimers.delete(key);
    }
    return Promise.all([
      idbPromise,
      syncToFirestore(key, cleanVal).catch((err) =>
        console.warn(`[Firestore Immediate Sync Warning] "${key}":`, err?.message || err)
      ),
    ]);
  }

  // Debounce Firestore sync so rapid typing/row addition doesn't fire concurrent chunk storms
  if (!isApplyingRemoteUpdate) {
    if (syncDebounceTimers.has(key)) {
      clearTimeout(syncDebounceTimers.get(key));
    }
    const timer = setTimeout(() => {
      syncDebounceTimers.delete(key);
      syncToFirestore(key, cleanVal).catch((err) =>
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

const CHUNK_SIZE = 150;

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

const writeDocWithRetry = async (fn, retries = 1) => {
  try {
    return await fn();
  } catch (err) {
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, 400));
      return writeDocWithRetry(fn, retries - 1);
    }
    throw err;
  }
};

/**
 * Sync item to Cloud Firestore asynchronously
 */
export const syncToFirestore = async (key, val) => {
  if (!db) {
    console.warn('[Firestore] Database instance not ready. Stored locally.');
    markPendingSync(key);
    return;
  }

  try {
    const cleanPayload = sanitizeForFirestore(val);
    const writeId = `w_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    lastLocalWriteIds.set(key, writeId);
    persistSyncedWriteId(key, writeId);

    const isLargeArray = Array.isArray(cleanPayload) && cleanPayload.length > CHUNK_SIZE;

    if (isLargeArray) {
      // 1. Chunked storage for large arrays (150 items/chunk, well under Firestore 1 MiB limit)
      const chunkCount = Math.ceil(cleanPayload.length / CHUNK_SIZE);
      const BATCH_CONCURRENCY = 4;
      for (let start = 0; start < chunkCount; start += BATCH_CONCURRENCY) {
        const batchPromises = [];
        const end = Math.min(start + BATCH_CONCURRENCY, chunkCount);
        for (let i = start; i < end; i++) {
          const chunkData = cleanPayload.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
          const chunkDocRef = doc(db, 'app_data', `${key}_chunk_${i}`);
          batchPromises.push(
            writeDocWithRetry(() =>
              setDoc(chunkDocRef, {
                chunkIndex: i,
                data: chunkData,
                updatedAt: new Date().toISOString(),
              })
            )
          );
        }
        await Promise.all(batchPromises);
      }

      // Primary doc holds metadata pointing to chunks + client writeId
      const docRef = doc(db, 'app_data', key);
      await writeDocWithRetry(() =>
        setDoc(docRef, {
          chunked: true,
          chunkCount,
          totalCount: cleanPayload.length,
          updatedAt: new Date().toISOString(),
          writeId,
        })
      );
    } else {
      // Small arrays or objects fit comfortably in primary doc
      const docRef = doc(db, 'app_data', key);
      await writeDocWithRetry(() =>
        setDoc(
          docRef,
          {
            chunked: false,
            data: cleanPayload,
            updatedAt: new Date().toISOString(),
            writeId,
          },
          { merge: true }
        )
      );
    }

    clearPendingSync(key);
  } catch (err) {
    markPendingSync(key);
    console.warn(`[Firestore Sync Error] Collection "${key}":`, err?.message || err);
    throw err;
  }
};

export const flushPendingSyncs = async () => {
  if (!db || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0;
  const keys = getPendingSyncKeys();
  if (keys.length === 0) return 0;

  let flushed = 0;
  for (const key of keys) {
    try {
      const data = getStoredItem(key, null);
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
}

/**
 * Fetch a single key directly from Cloud Firestore
 */
export const fetchFromFirestore = async (key, forceRefresh = false) => {
  if (!db) return { exists: false, data: null };

  try {
    // Check primary doc in app_data collection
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

      if (snapData?.writeId) {
        persistSyncedWriteId(key, snapData.writeId);
      }
      if (snapData?.chunked && snapData?.chunkCount) {
        // Fetch all chunks in parallel and reassemble array
        const chunkPromises = [];
        for (let i = 0; i < snapData.chunkCount; i++) {
          chunkPromises.push(getDoc(doc(db, 'app_data', `${key}_chunk_${i}`)));
        }
        const chunkSnaps = await Promise.all(chunkPromises);
        const allData = [];
        for (const cSnap of chunkSnaps) {
          if (cSnap.exists() && Array.isArray(cSnap.data()?.data)) {
            allData.push(...cSnap.data().data);
          }
        }
        return { exists: true, data: allData };
      }

      if (snapData?.data !== undefined) {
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
  const keys = Object.values(STORAGE_KEYS);
  let syncedCount = 0;
  for (const key of keys) {
    const data = getStoredItem(key);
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
  const keys = Object.values(STORAGE_KEYS);
  let pulledCount = 0;

  isApplyingRemoteUpdate = true;
  try {
    // Fetch all collections in parallel for instant loading speed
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
        // Smart merge: never lose local items that are newer or not yet in cloud!
        const localData = getStoredItem(key, null);
        if (Array.isArray(localData) && Array.isArray(res.data)) {
          const cloudKeys = new Set(res.data.map((i) => getCanonicalKeyForCollection(key, i)).filter(Boolean));
          const cloudIds = new Set(res.data.map((i) => i && i.id).filter(Boolean));

          const localOnlyItems = localData.filter((i) => {
            if (!i) return false;
            const cKey = getCanonicalKeyForCollection(key, i);
            if (cKey && cloudKeys.has(cKey)) return false;
            if (i.id && cloudIds.has(i.id)) return false;
            return true;
          });

          if (localOnlyItems.length > 0) {
            console.log(`[Storage] Preserving ${localOnlyItems.length} local items for "${key}" not yet in cloud`);
            const merged = deduplicateCollection(key, [...localOnlyItems, ...res.data]);
            setStoredItemLocalOnly(key, merged);
            syncToFirestore(key, merged).catch(console.warn);
            pulledCount++;
            continue;
          }
        }
        setStoredItemLocalOnly(key, deduplicateCollection(key, res.data));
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
 * 2. Checks Cloud Firestore for live records and performs non-destructive merge in parallel.
 * 3. Keeps IndexedDB and memory cache synchronized.
 */
export const safeInitializeData = async () => {
  try {
    // 1. Instant local hydration from enterprise IndexedDB
    await hydrateMemoryFromIDB();

    // 1b. Flush any local writes that previously failed to reach Cloud Firestore
    await flushPendingSyncs().catch(() => {});

    // 2. Lightning-fast parallel pull from Cloud Firestore
    const pulledCount = await pullAllFromFirestore();

    if (pulledCount > 0) {
      return { success: true, source: 'firestore' };
    }

    // 3. Cloud does NOT have data yet. Check if IndexedDB has data to upload.
    const idbInwards = await getCollectionFromIDB(STORAGE_KEYS.INWARDS);
    const idbMasters = await getCollectionFromIDB(STORAGE_KEYS.MASTERS);
    if ((Array.isArray(idbInwards) && idbInwards.length > 0) || idbMasters) {
      console.log(`[Storage Init] Restoring from IndexedDB backup and uploading to Cloud.`);
      for (const key of Object.values(STORAGE_KEYS)) {
        const idbData = await getCollectionFromIDB(key);
        if (idbData !== null && idbData !== undefined) {
          setStoredItemLocalOnly(key, idbData);
        }
      }
      await syncAllToFirestore();
      return { success: true, source: 'indexedDB' };
    }

    // 4. Check if legacy localStorage has data to migrate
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

    // Upload clean initial state to Firestore
    await syncAllToFirestore();
    return { success: true, source: 'initialized' };
  } catch (err) {
    console.warn('[Storage Init] Cloud check encountered an error. Falling back to local storage:', err);
    return { success: false, error: err?.message || String(err), source: 'local_fallback' };
  }
};

/**
 * Completely wipe all records from both LocalStorage and Cloud Firestore
 */
export const clearAllDatabaseData = async () => {
  isApplyingRemoteUpdate = true;
  try {
    // 1. Clear local storage keys & memory cache
    memoryCache.clear();
    clearPersistedWriteIds();
    Object.values(STORAGE_KEYS).forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch (e) {}
    });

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

    // 2. Wipe Firestore app_data documents
    if (db) {
      for (const key of Object.values(STORAGE_KEYS)) {
        try {
          const docRef = doc(db, 'app_data', key);
          const emptyVal = key === STORAGE_KEYS.MASTERS ? emptyMasters : [];
          await setDoc(docRef, {
            data: emptyVal,
            updatedAt: new Date().toISOString(),
            clearedAt: new Date().toISOString(),
          });
        } catch (e) {
          console.warn(`Could not clear Firestore app_data/${key}:`, e);
        }
      }

      // 3. Clear granular collection documents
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

  keys.forEach((key) => {
    try {
      const docRef = doc(db, 'app_data', key);
      const unsubscribe = onSnapshot(
        docRef,
        async (snap) => {
          if (!snap.exists()) return;
          // Ignore local pending writes to avoid race conditions or clobbering optimistic UI state
          if (snap.metadata.hasPendingWrites) return;

          const snapData = snap.data();
          // Echo Cancellation: Ignore snapshots matching our own writeId or the writeId just fetched during init!
          // Prevents redundant multi-chunk downloads and UI freezes.
          if (
            snapData?.writeId &&
            (lastLocalWriteIds.get(key) === snapData.writeId ||
              lastSyncedWriteIds.get(key) === snapData.writeId)
          ) {
            return;
          }

          // Guard: If a local write occurred within the last 10 seconds or is currently pending debounce,
          // do not let a stale remote snapshot overwrite newly saved records!
          const lastWriteTime = lastLocalWriteTimes.get(key) || 0;
          const isRecentlyWrittenLocally = Date.now() - lastWriteTime < 10000;
          const hasPendingDebounce = syncDebounceTimers.has(key);
          if ((isRecentlyWrittenLocally || hasPendingDebounce) && (!snapData?.writeId || snapData.writeId !== lastLocalWriteIds.get(key))) {
            return;
          }

          let remoteData = snapData?.data;
          if (snapData?.chunked && snapData?.chunkCount) {
            // Reassemble chunks
            try {
              const chunkPromises = [];
              for (let i = 0; i < snapData.chunkCount; i++) {
                chunkPromises.push(getDoc(doc(db, 'app_data', `${key}_chunk_${i}`)));
              }
              const chunkSnaps = await Promise.all(chunkPromises);
              const allData = [];
              for (const cSnap of chunkSnaps) {
                if (cSnap.exists() && Array.isArray(cSnap.data()?.data)) {
                  allData.push(...cSnap.data().data);
                }
              }
              remoteData = allData;
            } catch (chunkErr) {
              console.warn(`[Firestore onSnapshot chunk reassembly error] "${key}":`, chunkErr);
              return;
            }
          }

          if (remoteData === undefined || remoteData === null) return;

          // Compare with current local storage to avoid redundant stringification and freezes
          const localData = getStoredItem(key, null);

          // Fast shallow array check: if lengths and boundary item IDs match, skip costly JSON.stringify
          let isIdentical = false;
          if (Array.isArray(localData) && Array.isArray(remoteData)) {
            if (localData.length === remoteData.length) {
              if (localData.length === 0) {
                isIdentical = true;
              } else {
                const firstLocal = localData[0]?.id || localData[0]?.lrNo;
                const firstRemote = remoteData[0]?.id || remoteData[0]?.lrNo;
                const lastLocal = localData[localData.length - 1]?.id || localData[localData.length - 1]?.lrNo;
                const lastRemote = remoteData[remoteData.length - 1]?.id || remoteData[remoteData.length - 1]?.lrNo;
                if (firstLocal && firstLocal === firstRemote && lastLocal && lastLocal === lastRemote) {
                  isIdentical = true;
                }
              }
            }
          }

          if (!isIdentical) {
            // If local storage currently has items not yet in incoming remote, do not blindly overwrite!
            if (Array.isArray(localData) && Array.isArray(remoteData)) {
              const cloudKeys = new Set(remoteData.map((i) => getCanonicalKeyForCollection(key, i)).filter(Boolean));
              const cloudIds = new Set(remoteData.map((i) => i && i.id).filter(Boolean));

              const localOnlyItems = localData.filter((i) => {
                if (!i) return false;
                const cKey = getCanonicalKeyForCollection(key, i);
                if (cKey && cloudKeys.has(cKey)) return false;
                if (i.id && cloudIds.has(i.id)) return false;
                return true;
              });

              if (localOnlyItems.length > 0) {
                // Keep local items intact, but NEVER trigger recursive syncToFirestore here
                remoteData = deduplicateCollection(key, [...localOnlyItems, ...remoteData]);
              } else {
                remoteData = deduplicateCollection(key, remoteData);
              }
            } else if (Array.isArray(remoteData)) {
              remoteData = deduplicateCollection(key, remoteData);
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
  // If localStorage already has masters, do not overwrite
  if (!localStorage.getItem(STORAGE_KEYS.MASTERS)) {
    setStoredItemLocalOnly(STORAGE_KEYS.MASTERS, INITIAL_MASTERS);
  }
};
