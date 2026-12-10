import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import {
  getMasters,
  addMasterItem,
  updateMasterItem,
  deleteMasterItem,
  ensureMasterItem,
  ensureMultipleMasterItems,
  cleanAndDeduplicateMasters,
} from '../services/masterService';
import {
  getAllInwards,
  getAllInwardItems,
  createInward,
  getPendingStockItems,
  deleteInward,
  deleteInwardItem,
  updateInwardHeader,
  updateInwardItem,
  updateFullInward,
  clearInwardCaches,
} from '../services/inwardService';
import {
  getAllOutwards,
  getAllOutwardItems,
  createOutward,
  deleteOutward,
  deleteOutwardItem,
  updateOutwardHeader,
  updateOutwardItem,
  updateFullOutward,
  clearOutwardCaches,
} from '../services/outwardService';
import {
  getAllVouchers,
  createVoucher,
  updateVoucher,
  deleteVoucher,
} from '../services/accountingService';
import {
  getAllExpenses,
  createExpense,
  updateExpense,
  deleteExpense,
  clearAllExpenses,
} from '../services/expenseService';
import {
  safeInitializeData,
  hydrateMemoryFromIDB,
  subscribeToFirestore,
  pullAllFromFirestore,
  syncAllToFirestore,
  testFirestoreConnection,
  clearAllDatabaseData,
  STORAGE_KEYS,
} from '../services/mockStorage';

const AppContext = createContext(null);

export const AppProvider = ({ children }) => {
  const [masters, setMasters] = useState(getMasters);
  const [inwards, setInwards] = useState(getAllInwards);
  const [inwardItems, setInwardItems] = useState(getAllInwardItems);
  const [outwards, setOutwards] = useState(getAllOutwards);
  const [outwardItems, setOutwardItems] = useState(getAllOutwardItems);
  const [pendingStock, setPendingStock] = useState(getPendingStockItems);
  const [vouchers, setVouchers] = useState(getAllVouchers);
  const [expenses, setExpenses] = useState(getAllExpenses);

  // Module revision counters for cache invalidation tracking
  const [dataVersions, setDataVersions] = useState({
    inwards: 1,
    outwards: 1,
    expenses: 1,
    masters: 1,
    vouchers: 1,
  });

  // Targeted Auto-Invalidation Functions (Eliminate blanket re-reading of unrelated modules)
  const invalidateInwardData = () => {
    clearInwardCaches();
    setInwards(getAllInwards());
    setInwardItems(getAllInwardItems());
    setPendingStock(getPendingStockItems());
    setDataVersions((v) => ({ ...v, inwards: v.inwards + 1 }));
  };

  const invalidateOutwardData = () => {
    clearOutwardCaches();
    clearInwardCaches();
    setOutwards(getAllOutwards());
    setOutwardItems(getAllOutwardItems());
    setInwardItems(getAllInwardItems());
    setPendingStock(getPendingStockItems());
    setDataVersions((v) => ({ ...v, outwards: v.outwards + 1 }));
  };

  const invalidateExpenseData = () => {
    setExpenses(getAllExpenses());
    setDataVersions((v) => ({ ...v, expenses: v.expenses + 1 }));
  };

  const invalidateMasterData = () => {
    setMasters(getMasters());
    setDataVersions((v) => ({ ...v, masters: v.masters + 1 }));
  };

  const invalidateVoucherData = () => {
    setVouchers(getAllVouchers());
    setDataVersions((v) => ({ ...v, vouchers: v.vouchers + 1 }));
  };

  const refreshData = () => {
    clearInwardCaches();
    clearOutwardCaches();
    setMasters(getMasters());
    setInwards(getAllInwards());
    setInwardItems(getAllInwardItems());
    setOutwards(getAllOutwards());
    setOutwardItems(getAllOutwardItems());
    setPendingStock(getPendingStockItems());
    setVouchers(getAllVouchers());
    setExpenses(getAllExpenses());
    setDataVersions((v) => ({
      inwards: v.inwards + 1,
      outwards: v.outwards + 1,
      expenses: v.expenses + 1,
      masters: v.masters + 1,
      vouchers: v.vouchers + 1,
    }));
  };

  // Smart In-Memory Pre-Calculated Caches (Instant single-pass O(N) retrieval across page navigation)
  const cachedDashboardStats = useMemo(() => {
    const totalInwardCount = inwardItems.length;
    let totalInwardPackages = 0;
    for (const curr of inwardItems) {
      totalInwardPackages += Number(curr.pkg) || 0;
    }

    const totalPendingCount = pendingStock.length;
    let totalPendingPackages = 0;
    let totalToPayPending = 0;
    let pendingStockToPayCount = 0;
    for (const curr of pendingStock) {
      totalPendingPackages += Number(curr.pkg) || 0;
      const toPay = Number(curr.toPayAmount) || 0;
      totalToPayPending += toPay;
      if (toPay > 0) pendingStockToPayCount++;
    }

    const totalDispatchedCount = outwardItems.length;
    let totalDispatchedPackages = 0;
    for (const curr of outwardItems) {
      totalDispatchedPackages += Number(curr.pkg) || 0;
    }

    const dispatchRate =
      totalInwardCount > 0
        ? ((totalDispatchedCount / totalInwardCount) * 100).toFixed(1)
        : '0.0';

    return {
      totalInwardCount,
      totalInwardPackages,
      totalPendingCount,
      totalPendingPackages,
      totalDispatchedCount,
      totalDispatchedPackages,
      totalToPayPending,
      pendingStockToPayCount,
      dispatchRate,
    };
  }, [inwardItems, pendingStock, outwardItems]);

  const cachedPendingSummary = useMemo(() => {
    let totalPackages = 0;
    let totalToPay = 0;
    let totalTbb = 0;
    let totalPaid = 0;
    for (const curr of pendingStock) {
      totalPackages += Number(curr.pkg) || 0;
      totalToPay += Number(curr.toPayAmount) || 0;
      totalTbb += Number(curr.tbbAmount) || 0;
      totalPaid += Number(curr.paidAmount) || 0;
    }
    return {
      totalCount: pendingStock.length,
      totalPackages,
      totalToPay,
      totalTbb,
      totalPaid,
    };
  }, [pendingStock]);

  const cachedExpenseSummary = useMemo(() => {
    const totalExpenses = expenses.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    const totalCount = expenses.length;
    return { totalExpenses, totalCount };
  }, [expenses]);

  // Cloud Sync Status Tracking
  const [syncStatus, setSyncStatus] = useState({
    state: 'connecting', // 'connecting' | 'connected' | 'syncing' | 'offline' | 'error'
    message: 'Connecting to Cloud Firestore...',
    lastSync: null,
    source: 'local',
  });

  // Safe Cloud Hydration and Real-Time Bidirectional Synchronization
  useEffect(() => {
    let unsubscribe = null;
    let isMounted = true;

    const initSync = async () => {
      try {
        // Fast instant local hydration from Enterprise IndexedDB (unlimited quota, no freeze)
        await hydrateMemoryFromIDB();
        if (isMounted) {
          refreshData();
        }

        setSyncStatus((prev) => ({
          ...prev,
          state: 'syncing',
          message: 'Checking Cloud Firestore...',
        }));

        const initResult = await safeInitializeData();
        if (!isMounted) return;

        // Auto-clean any corrupt partial prefix fragments or duplicate masters
        try {
          cleanAndDeduplicateMasters();
        } catch (e) {
          console.warn('[Masters Auto-Clean]', e);
        }

        if (initResult.success) {
          refreshData();
          setSyncStatus({
            state: 'connected',
            message: 'Cloud Sync Active',
            lastSync: new Date().toLocaleTimeString(),
            source: initResult.source,
          });
        } else {
          refreshData();
          setSyncStatus({
            state: 'offline',
            message: 'Local Offline Mode',
            lastSync: new Date().toLocaleTimeString(),
            source: 'local',
            error: initResult.error,
          });
        }

        // Establish live onSnapshot subscription
        unsubscribe = subscribeToFirestore((updatedKey, newData) => {
          if (!isMounted) return;
          switch (updatedKey) {
            case STORAGE_KEYS.MASTERS:
              setMasters(getMasters());
              setDataVersions((v) => ({ ...v, masters: v.masters + 1 }));
              break;
            case STORAGE_KEYS.INWARDS:
            case STORAGE_KEYS.INWARD_ITEMS:
              invalidateInwardData();
              break;
            case STORAGE_KEYS.OUTWARDS:
            case STORAGE_KEYS.OUTWARD_ITEMS:
              invalidateOutwardData();
              break;
            case STORAGE_KEYS.ACCOUNTING_VOUCHERS:
              setVouchers(newData);
              setDataVersions((v) => ({ ...v, vouchers: v.vouchers + 1 }));
              break;
            case STORAGE_KEYS.EXPENSES:
              setExpenses(newData);
              setDataVersions((v) => ({ ...v, expenses: v.expenses + 1 }));
              break;
            default:
              refreshData();
              break;
          }

          setSyncStatus((prev) => ({
            ...prev,
            state: 'connected',
            lastSync: new Date().toLocaleTimeString(),
          }));
        });
      } catch (err) {
        if (!isMounted) return;
        console.warn('Sync initialization warning:', err);
        setSyncStatus({
          state: 'offline',
          message: 'Local Offline Mode',
          lastSync: new Date().toLocaleTimeString(),
          source: 'local',
          error: err?.message || String(err),
        });
      }
    };

    initSync();

    return () => {
      isMounted = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Manual Trigger to Pull All from Cloud Firestore
  const handlePullFromCloud = async () => {
    setSyncStatus((prev) => ({
      ...prev,
      state: 'syncing',
      message: 'Pulling records from Cloud Firestore...',
    }));
    const count = await pullAllFromFirestore(true);
    refreshData();
    setSyncStatus({
      state: 'connected',
      message: `Successfully pulled ${count} collections from Cloud Firestore!`,
      lastSync: new Date().toLocaleTimeString(),
      source: 'firestore',
    });
    return count;
  };

  // Manual Trigger to Push All to Cloud Firestore
  const handlePushToCloud = async () => {
    setSyncStatus((prev) => ({
      ...prev,
      state: 'syncing',
      message: 'Pushing local records to Cloud Firestore...',
    }));
    const count = await syncAllToFirestore();
    setSyncStatus({
      state: 'connected',
      message: `Successfully pushed ${count} collections to Cloud Firestore!`,
      lastSync: new Date().toLocaleTimeString(),
      source: 'localStorage',
    });
    return count;
  };

  // Complete Database Wipe (Local + Cloud Firestore)
  const handleClearAllData = async () => {
    setSyncStatus((prev) => ({
      ...prev,
      state: 'syncing',
      message: 'Wiping all database records...',
    }));
    await clearAllDatabaseData();
    refreshData();
    setSyncStatus({
      state: 'connected',
      message: 'All records and Cloud Firestore data cleared!',
      lastSync: new Date().toLocaleTimeString(),
      source: 'cleared',
    });
    return { success: true };
  };

  const handleCreateInward = async (headerData, lrItems, username, allowPendingDuplicates = false) => {
    const res = await createInward(headerData, lrItems, username, allowPendingDuplicates);
    invalidateInwardData();
    return res;
  };

  const handleUpdateFullInward = async (id, headerData, lrItems, username, allowPendingDuplicates = false) => {
    const res = await updateFullInward(id, headerData, lrItems, username, allowPendingDuplicates);
    invalidateInwardData();
    return res;
  };

  const handleDeleteInward = (id) => {
    const res = deleteInward(id);
    invalidateInwardData();
    return res;
  };

  const handleDeleteInwardItem = (id) => {
    const res = deleteInwardItem(id);
    invalidateInwardData();
    return res;
  };

  const handleUpdateInwardHeader = (id, fields) => {
    const res = updateInwardHeader(id, fields);
    invalidateInwardData();
    return res;
  };

  const handleUpdateInwardItem = (id, fields) => {
    const res = updateInwardItem(id, fields);
    invalidateInwardData();
    return res;
  };

  const handleCreateOutward = async (headerData, selectedPendingItems, username) => {
    const res = await createOutward(headerData, selectedPendingItems, username);
    invalidateOutwardData();
    return res;
  };

  const handleUpdateFullOutward = async (id, headerData, selectedPendingItems, username) => {
    const res = await updateFullOutward(id, headerData, selectedPendingItems, username);
    invalidateOutwardData();
    return res;
  };

  const handleDeleteOutward = (id) => {
    const res = deleteOutward(id);
    invalidateOutwardData();
    return res;
  };

  const handleDeleteOutwardItem = (id) => {
    const res = deleteOutwardItem(id);
    invalidateOutwardData();
    return res;
  };

  const handleUpdateOutwardHeader = (id, fields) => {
    const res = updateOutwardHeader(id, fields);
    invalidateOutwardData();
    return res;
  };

  const handleUpdateOutwardItem = (id, fields) => {
    const res = updateOutwardItem(id, fields);
    invalidateOutwardData();
    return res;
  };

  const handleAddMaster = (category, item) => {
    const res = addMasterItem(category, item);
    invalidateMasterData();
    return res;
  };

  const handleEnsureMasterItem = (category, valOrObj) => {
    const res = ensureMasterItem(category, valOrObj);
    if (res) {
      invalidateMasterData();
    }
    return res;
  };

  const handleEnsureMultipleMasters = (entries) => {
    const changed = ensureMultipleMasterItems(entries);
    if (changed) {
      invalidateMasterData();
    }
    return changed;
  };

  const handleUpdateMaster = (category, id, fields) => {
    const res = updateMasterItem(category, id, fields);
    invalidateMasterData();
    return res;
  };

  const handleDeleteMaster = (category, id) => {
    const res = deleteMasterItem(category, id);
    invalidateMasterData();
    return res;
  };

  const handleCleanMasters = () => {
    const res = cleanAndDeduplicateMasters();
    if (res.changed) {
      invalidateMasterData();
    }
    return res;
  };

  const handleCreateVoucher = (voucherData, username) => {
    const res = createVoucher(voucherData, username);
    invalidateVoucherData();
    return res;
  };

  const handleUpdateVoucher = (id, fields) => {
    const res = updateVoucher(id, fields);
    invalidateVoucherData();
    return res;
  };

  const handleDeleteVoucher = (id) => {
    const res = deleteVoucher(id);
    invalidateVoucherData();
    return res;
  };

  const handleCreateExpense = (expenseData, username) => {
    const res = createExpense(expenseData, username);
    invalidateExpenseData();
    return res;
  };

  const handleUpdateExpense = (id, fields, username) => {
    const res = updateExpense(id, fields, username);
    invalidateExpenseData();
    return res;
  };

  const handleDeleteExpense = async (id) => {
    const res = await deleteExpense(id);
    invalidateExpenseData();
    return res;
  };

  const handleClearAllExpenses = async () => {
    const res = await clearAllExpenses();
    invalidateExpenseData();
    return res;
  };

  return (
    <AppContext.Provider
      value={{
        masters,
        inwards,
        inwardItems,
        outwards,
        outwardItems,
        pendingStock,
        vouchers,
        expenses,
        dataVersions,
        cachedDashboardStats,
        cachedPendingSummary,
        cachedExpenseSummary,
        syncStatus,
        refreshData,
        invalidateInwardData,
        invalidateOutwardData,
        invalidateExpenseData,
        invalidateMasterData,
        invalidateVoucherData,
        handlePullFromCloud,
        handlePushToCloud,
        handleClearAllData,
        testFirestoreConnection,
        handleCreateInward,
        handleUpdateFullInward,
        handleDeleteInward,
        handleDeleteInwardItem,
        handleUpdateInwardHeader,
        handleUpdateInwardItem,
        handleCreateOutward,
        handleUpdateFullOutward,
        handleDeleteOutward,
        handleDeleteOutwardItem,
        handleUpdateOutwardHeader,
        handleUpdateOutwardItem,
        handleAddMaster,
        handleEnsureMasterItem,
        handleEnsureMultipleMasters,
        handleCleanMasters,
        handleUpdateMaster,
        handleDeleteMaster,
        handleCreateVoucher,
        handleUpdateVoucher,
        handleDeleteVoucher,
        handleCreateExpense,
        handleUpdateExpense,
        handleDeleteExpense,
        handleClearAllExpenses,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => useContext(AppContext);
