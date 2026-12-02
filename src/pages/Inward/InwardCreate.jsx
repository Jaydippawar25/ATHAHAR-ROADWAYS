import React, { useState, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { Modal } from '../../components/common/Modal';
import { EditableCombobox } from '../../components/common/EditableCombobox';
import { Save, Printer, AlertCircle, AlertTriangle, Trash2, Edit2, Layers, CheckCircle, Plus, ShieldCheck, RotateCcw } from 'lucide-react';
import { getTodayDateString, formatDate } from '../../utils/dateUtils';
import { formatCurrency } from '../../utils/numberUtils';
import { printRecordDetails } from '../../services/exportService';
import { getNextInwardNo, getDuplicatePendingLRDetails, findDuplicatePendingLRs } from '../../services/inwardService';
import { getActiveDraft, saveActiveDraft, clearActiveDraft } from '../../services/draftVaultService';
import { DraftVaultModal } from '../../components/common/DraftVaultModal';

export const InwardCreate = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    masters,
    inwards,
    pendingStock,
    handleCreateInward,
    handleUpdateFullInward,
    handleAddMaster,
    handleEnsureMultipleMasters,
  } = useApp();
  const { user } = useAuth();

  const editInwardData = location.state?.editInward || null;
  const editingInwardId = editInwardData?.id || null;

  const [isSaving, setIsSaving] = useState(false);

  // Manifest Draft & Crash-Protection Vault
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [restoredBanner, setRestoredBanner] = useState(null);
  const hasSavedRef = useRef(false);
  const skipNextDraftSaveRef = useRef(false);

  // In-memory index of pending stock for instant O(1) duplicate checks (no disk/JSON parse freeze)
  const pendingByLR = React.useMemo(() => {
    const map = new Map();
    (pendingStock || []).forEach((item) => {
      const lr = String(item.lrNo ?? '').trim().toLowerCase();
      if (!lr) return;
      if (!map.has(lr)) map.set(lr, []);
      map.get(lr).push(item);
    });
    return map;
  }, [pendingStock]);

  // HEADER DETAILS (Transporter, Vehicle, Driver, Memo, From Station, Owner)
  const [headerData, setHeaderData] = useState({
    inwardNo: getNextInwardNo(inwards),
    date: getTodayDateString(),
    transporterName: '',
    fromStation: '',
    vehicleNo: '',
    ownerName: '',
    memoNo: '',
    driverName: '',
  });

  // LR ENTRY FORM (Matching LIMRA LR detail fields)
  const [itemForm, setItemForm] = useState({
    srNo: 1,
    lrNo: '',
    date: getTodayDateString(),
    pkg: '',
    invoiceNo: '',
    ctTo: '',
    consignorName: '',
    consigneeName: '',
    toPayAmount: '',
    tbbAmount: '',
    paidAmount: '',
  });

  const fieldRefs = useRef([]);

  const focusLRNoInput = () => {
    setTimeout(() => {
      if (fieldRefs.current[0]) {
        fieldRefs.current[0].focus();
        if (typeof fieldRefs.current[0].select === 'function') {
          fieldRefs.current[0].select();
        }
      }
    }, 50);
  };

  // Array of staged LR items (Multi-LR entry support)
  const [stagedItems, setStagedItems] = useState([]);
  const [editingIndex, setEditingIndex] = useState(null);

  useEffect(() => {
    if (location.state?.editInward) {
      const editData = location.state.editInward;
      setHeaderData({
        inwardNo: editData.inwardNo || '',
        date: editData.date || editData.inwardDate || getTodayDateString(),
        transporterName: editData.transporterName || masters.transporters[0]?.name || '',
        fromStation:
          editData.from ||
          editData.fromStation ||
          masters.stations[1]?.name ||
          masters.stations[0]?.name ||
          '',
        vehicleNo: editData.vehicleNo || masters.vehicles[0]?.vehicleNo || '',
        ownerName:
          editData.ownerName ||
          masters.vehicles[0]?.ownerName ||
          masters.owners?.[0]?.name ||
          '',
        memoNo: editData.memoNo || '',
        driverName: editData.driverName || masters.drivers[0]?.name || '',
      });

      const items = (editData.items || []).map((item, idx) => ({
        ...item,
        srNo: idx + 1,
        lrNo: String(item.lrNo ?? ''),
        date: item.date || item.inwardDate || editData.date || getTodayDateString(),
        pkg: Number(item.pkg) || 1,
        invoiceNo: item.invoiceNo || '',
        ctTo: item.ctTo || item.destinationStation || masters.stations[0]?.name || '',
        consignorName: item.consignorName || '',
        consigneeName: item.consigneeName || '',
        toPayAmount: Number(item.toPayAmount) || 0,
        tbbAmount: Number(item.tbbAmount) || 0,
        paidAmount: Number(item.paidAmount) || 0,
      }));

      setStagedItems(items);

      if (items.length > 0) {
        let targetIdx = 0;
        if (location.state.focusLrNo) {
          const foundIdx = items.findIndex(
            (i) =>
              String(i.lrNo).trim().toLowerCase() ===
              String(location.state.focusLrNo).trim().toLowerCase()
          );
          if (foundIdx !== -1) targetIdx = foundIdx;
        }
        const targetItem = items[targetIdx];
        setItemForm({
          srNo: targetItem.srNo,
          lrNo: String(targetItem.lrNo ?? ''),
          date: targetItem.date || getTodayDateString(),
          pkg: targetItem.pkg !== undefined && targetItem.pkg !== null ? String(targetItem.pkg) : '',
          invoiceNo: String(targetItem.invoiceNo ?? ''),
          ctTo: targetItem.ctTo || masters.stations[0]?.name || '',
          consignorName: String(targetItem.consignorName ?? ''),
          consigneeName: String(targetItem.consigneeName ?? ''),
          toPayAmount: targetItem.toPayAmount ? String(targetItem.toPayAmount) : '',
          tbbAmount: targetItem.tbbAmount ? String(targetItem.tbbAmount) : '',
          paidAmount: targetItem.paidAmount ? String(targetItem.paidAmount) : '',
        });
        setEditingIndex(targetIdx);
      }
    }
    focusLRNoInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Intentionally synchronize only on route state changes
  }, [location.state]);

  // Keep inwardNo in sync with next available serial number when creating new inward
  useEffect(() => {
    if (hasSavedRef.current || isSaving) return;
    if (!editingInwardId && !editInwardData) {
      const nextNo = getNextInwardNo(inwards);
      setHeaderData((prev) => {
        if (!prev.inwardNo || prev.inwardNo.startsWith('INW-')) {
          return { ...prev, inwardNo: nextNo };
        }
        return prev;
      });
    }
  }, [inwards, editingInwardId, editInwardData, isSaving]);

  // Check for unsaved draft on mount to recover from page crashes or freezes
  useEffect(() => {
    if (editingInwardId || editInwardData) return;
    try {
      const draft = getActiveDraft('inward');
      if (draft && draft.stagedItems && draft.stagedItems.length > 0) {
        skipNextDraftSaveRef.current = true;
        if (draft.headerData) {
          setHeaderData((prev) => ({
            ...prev,
            ...draft.headerData,
            inwardNo: prev.inwardNo || draft.headerData.inwardNo,
          }));
        }
        setStagedItems(draft.stagedItems);
        setItemForm((prev) => ({
          ...prev,
          srNo: draft.stagedItems.length + 1,
        }));
        setRestoredBanner({
          count: draft.stagedItems.length,
          savedAt: draft.savedAt,
          memoNo: draft.headerData?.memoNo || '',
          vehicleNo: draft.headerData?.vehicleNo || '',
        });
      }
    } catch (e) {
      console.warn('Draft auto-restore error:', e);
    }
  }, [editingInwardId, editInwardData]);

  // Real-time continuous auto-save to Draft Vault whenever stagedItems or headerData changes
  useEffect(() => {
    if (editingInwardId || editInwardData || hasSavedRef.current || isSaving) return;
    if (skipNextDraftSaveRef.current) {
      skipNextDraftSaveRef.current = false;
      return;
    }
    saveActiveDraft('inward', headerData, stagedItems);
  }, [stagedItems, headerData, editingInwardId, editInwardData, isSaving]);

  // Prevent accidental page close or refresh when unsaved LRs exist
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (stagedItems.length > 0) {
        e.preventDefault();
        e.returnValue = 'You have uncommitted LRs in this consignment. Are you sure you want to leave?';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [stagedItems.length]);

  const handleKeyDown = (e, index) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      return;
    }

    // Ctrl+Enter or Cmd+Enter to quickly save/add row from ANY field
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleAddOrUpdateLR();
      return;
    }

    // Shift+Tab backward navigation
    if (e.key === 'Tab' && e.shiftKey) {
      if (index > 0) {
        e.preventDefault();
        const prevField = fieldRefs.current[index - 1];
        if (prevField) {
          prevField.focus();
          if (typeof prevField.select === 'function') {
            prevField.select();
          }
        }
      }
      return;
    }

    // Enter or Tab forward navigation
    if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      // Index 9 is paidAmount (the last input). Auto-save & start next LR entry!
      if (index >= 9) {
        handleAddOrUpdateLR();
      } else {
        const nextField = fieldRefs.current[index + 1];
        if (nextField) {
          nextField.focus();
          if (typeof nextField.select === 'function') {
            nextField.select();
          }
        }
      }
    }
  };

  // Quick Add Master State for [...] buttons
  const [quickAddModal, setQuickAddModal] = useState({
    isOpen: false,
    category: '',
    title: '',
    targetField: '',
    isHeader: true,
  });
  const [quickAddValue, setQuickAddValue] = useState('');

  // Confirmation Modal for duplicate LRs already in Pending Stock (Option 1)
  const [duplicateConfirmModal, setDuplicateConfirmModal] = useState({
    isOpen: false,
    duplicates: [],
    shouldPrint: false,
  });

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Auto-fill owner name whenever vehicleNo changes
  const handleHeaderChange = (e) => {
    const { name, value } = e.target;
    setHeaderData((prev) => {
      const updated = { ...prev, [name]: value };
      if (name === 'vehicleNo') {
        const found = masters.vehicles?.find(
          (v) => (v.vehicleNo || '').trim().toLowerCase() === value.trim().toLowerCase()
        );
        if (found?.ownerName) {
          updated.ownerName = found.ownerName;
        }
      }
      return updated;
    });
  };

  const handleItemChange = (e) => {
    const { name, value } = e.target;
    setItemForm((prev) => ({ ...prev, [name]: value }));
  };

  // Open Quick Add Dialog
  const handleOpenQuickAdd = (category, title, targetField, isHeader = true) => {
    setQuickAddModal({
      isOpen: true,
      category,
      title,
      targetField,
      isHeader,
    });
    setQuickAddValue('');
  };

  // Save Quick Add Master Entry
  const handleSaveQuickAdd = (e) => {
    e.preventDefault();
    if (!quickAddValue.trim()) return;

    const val = quickAddValue.trim();
    let newItem = { name: val };
    if (quickAddModal.category === 'vehicles') {
      newItem = { vehicleNo: val, type: 'Own', capacity: '10 Ton' };
    } else if (quickAddModal.category === 'owners') {
      newItem = { name: val, phone: '9800000000' };
    } else if (quickAddModal.category === 'stations') {
      newItem = { name: val, state: 'MH' };
    } else if (quickAddModal.category === 'drivers') {
      newItem = { name: val, licenseNo: 'DL-9902', phone: '9800000000' };
    }

    handleAddMaster(quickAddModal.category, newItem);

    // Auto-select newly created master item
    if (quickAddModal.isHeader) {
      setHeaderData((prev) => ({ ...prev, [quickAddModal.targetField]: val }));
    } else {
      setItemForm((prev) => ({ ...prev, [quickAddModal.targetField]: val }));
    }

    setQuickAddModal({ isOpen: false, category: '', title: '', targetField: '', isHeader: true });
  };

  // Reset form inputs for next LR entry
  const resetForm = (nextLength) => {
    const nextSrNo = typeof nextLength === 'number' ? nextLength + 1 : stagedItems.length + 1;
    setItemForm({
      srNo: nextSrNo,
      lrNo: '',
      date: getTodayDateString(),
      pkg: '',
      invoiceNo: '',
      ctTo: '',
      consignorName: '',
      consigneeName: '',
      toPayAmount: '',
      tbbAmount: '',
      paidAmount: '',
    });
    setEditingIndex(null);
  };

  // Auto-register any manually filled master fields into Central Masters
  const autoRegisterInwardMasters = (header, items) => {
    if (!handleEnsureMultipleMasters) return;
    const entries = [];

    if (header?.transporterName) {
      entries.push({ category: 'transporters', value: header.transporterName });
    }
    if (header?.fromStation) {
      entries.push({ category: 'stations', value: header.fromStation });
    }
    if (header?.vehicleNo) {
      entries.push({
        category: 'vehicles',
        value: header.vehicleNo,
        extra: { ownerName: header.ownerName || '' },
      });
    }
    if (header?.driverName) {
      entries.push({ category: 'drivers', value: header.driverName });
    }
    if (header?.ownerName) {
      entries.push({ category: 'owners', value: header.ownerName });
    }

    (items || []).forEach((item) => {
      if (item?.ctTo) {
        entries.push({ category: 'stations', value: item.ctTo });
      }
      if (item?.consignorName) {
        entries.push({ category: 'consignors', value: item.consignorName });
      }
      if (item?.consigneeName) {
        entries.push({ category: 'consignees', value: item.consigneeName });
      }
    });

    if (entries.length > 0) {
      handleEnsureMultipleMasters(entries);
    }
  };

  // Add / Update LR item in staged list
  const handleAddOrUpdateLR = (e) => {
    if (e) e.preventDefault();
    setError('');

    const cleanLR = String(itemForm?.lrNo ?? '').trim();
    if (!cleanLR) {
      setError('Please enter a valid LR No.');
      focusLRNoInput();
      return;
    }

    const existingStaged =
      editingIndex !== null && stagedItems[editingIndex] ? stagedItems[editingIndex] : {};

    const newItem = {
      ...existingStaged,
      srNo:
        editingIndex !== null && stagedItems[editingIndex]
          ? stagedItems[editingIndex].srNo
          : stagedItems.length + 1,
      lrNo: cleanLR,
      date: itemForm.date || getTodayDateString(),
      pkg: Number(itemForm.pkg) || 1,
      invoiceNo: itemForm.invoiceNo || '',
      ctTo: itemForm.ctTo || '',
      consignorName: itemForm.consignorName || '',
      consigneeName: itemForm.consigneeName || '',
      toPayAmount: Number(itemForm.toPayAmount) || 0,
      tbbAmount: Number(itemForm.tbbAmount) || 0,
      paidAmount: Number(itemForm.paidAmount) || 0,
      transporterName: headerData.transporterName || '',
    };

    let nextItems;
    if (editingIndex !== null && editingIndex < stagedItems.length) {
      nextItems = [...stagedItems];
      nextItems[editingIndex] = newItem;
      setStagedItems(nextItems);
      setEditingIndex(null);
    } else {
      nextItems = [...stagedItems, newItem];
      setStagedItems(nextItems);
      setEditingIndex(null);
    }

    if (editingInwardId && nextItems.length > 0) {
      try {
        handleUpdateFullInward(editingInwardId, headerData, nextItems, user?.displayName || 'Operator');
      } catch (err) {
        // Ignore transient validation error until final save
      }
    }

    resetForm(nextItems.length);
    focusLRNoInput();
  };

  // Check if current LR being typed already exists in Godown Pending Stock for this transporter
  // High-speed in-memory check without synchronous localStorage disk reads or JSON stringification
  const currentPendingDuplicate = React.useMemo(() => {
    const clean = String(itemForm?.lrNo ?? '').trim().toLowerCase();
    if (!clean || !pendingByLR.has(clean)) return null;

    const candidates = pendingByLR.get(clean) || [];
    const excludeId = editingInwardId || editInwardData?.id || editInwardData?.inwardNo;
    const targetTrans = String(headerData.transporterName || '').trim().toLowerCase();

    const matched = candidates.find((item) => {
      if (excludeId && (item.inwardId === excludeId || item.id === excludeId)) return false;
      if (targetTrans) {
        const itemTrans = String(item.transporterName || '').trim().toLowerCase();
        if (itemTrans && itemTrans !== targetTrans) return false;
      }
      return true;
    });

    if (!matched) return null;
    return {
      id: matched.id,
      lrNo: matched.lrNo,
      inwardNo: matched.inwardNo || '-',
      date: matched.inwardDate || matched.date || '-',
      transporterName: matched.transporterName || headerData.transporterName || '-',
      vehicleNo: matched.vehicleNo || '-',
      pkg: matched.pkg || 0,
      consignorName: matched.consignorName || '-',
      consigneeName: matched.consigneeName || '-',
      ctTo: matched.ctTo || '-',
      toPayAmount: Number(matched.toPayAmount) || 0,
      tbbAmount: Number(matched.tbbAmount) || 0,
      paidAmount: Number(matched.paidAmount) || 0,
    };
  }, [itemForm?.lrNo, pendingByLR, headerData.transporterName, editingInwardId, editInwardData]);

  // Aggregate Totals across staged items (plus active form if filled)
  const currentLrNo = String(itemForm?.lrNo ?? '').trim();
  const hasFormDraft = Boolean(
    currentLrNo ||
      itemForm?.pkg ||
      itemForm?.invoiceNo ||
      String(itemForm?.consignorName ?? '').trim() ||
      String(itemForm?.consigneeName ?? '').trim() ||
      itemForm?.toPayAmount ||
      itemForm?.tbbAmount ||
      itemForm?.paidAmount
  );
  const existingPreviewBase =
    editingIndex !== null && stagedItems[editingIndex] ? stagedItems[editingIndex] : {};
  const currentFormPreviewItem = {
    ...existingPreviewBase,
    srNo:
      editingIndex !== null && stagedItems[editingIndex]
        ? stagedItems[editingIndex].srNo
        : stagedItems.length + 1,
    lrNo: currentLrNo || '...',
    date: itemForm?.date || getTodayDateString(),
    pkg: Number(itemForm?.pkg) || 0,
    invoiceNo: itemForm?.invoiceNo || '',
    ctTo: itemForm?.ctTo || masters.stations[0]?.name || '',
    consignorName: itemForm?.consignorName || '',
    consigneeName: itemForm?.consigneeName || '',
    toPayAmount: Number(itemForm?.toPayAmount) || 0,
    tbbAmount: Number(itemForm?.tbbAmount) || 0,
    paidAmount: Number(itemForm?.paidAmount) || 0,
    isDraftPreview: true,
  };

  const allLRs = [...stagedItems];
  if (editingIndex !== null && allLRs[editingIndex]) {
    allLRs[editingIndex] = currentFormPreviewItem;
  } else if (hasFormDraft) {
    allLRs.push(currentFormPreviewItem);
  }

  const handleEditStagedItem = (index) => {
    const item = stagedItems[index] || allLRs[index];
    if (!item) {
      focusLRNoInput();
      return;
    }

    if (!stagedItems[index]) {
      setStagedItems((prev) => [...prev, { ...item, srNo: prev.length + 1 }]);
    }

    setItemForm({
      srNo: item.srNo ?? index + 1,
      lrNo: String(item.lrNo ?? ''),
      date: item.date || getTodayDateString(),
      pkg: item.pkg !== undefined && item.pkg !== null ? String(item.pkg) : '',
      invoiceNo: String(item.invoiceNo ?? ''),
      ctTo: item.ctTo || masters.stations[0]?.name || '',
      consignorName: String(item.consignorName ?? ''),
      consigneeName: String(item.consigneeName ?? ''),
      toPayAmount: item.toPayAmount ? String(item.toPayAmount) : '',
      tbbAmount: item.tbbAmount ? String(item.tbbAmount) : '',
      paidAmount: item.paidAmount ? String(item.paidAmount) : '',
    });
    setEditingIndex(index);
    focusLRNoInput();
  };

  const handleDeleteStagedItem = (index) => {
    if (!stagedItems[index]) {
      resetForm();
      focusLRNoInput();
      return;
    }
    const filtered = stagedItems.filter((_, idx) => idx !== index);
    const renumbered = filtered.map((item, idx) => ({ ...item, srNo: idx + 1 }));
    setStagedItems(renumbered);
    if (editingIndex === index) {
      resetForm();
    } else if (editingIndex !== null && index < editingIndex) {
      setEditingIndex(editingIndex - 1);
    }
  };

  const totalQty = allLRs.reduce((sum, item) => sum + (Number(item.pkg) || 0), 0);
  const totalToPay = allLRs.reduce((sum, item) => sum + (Number(item.toPayAmount) || 0), 0);
  const totalTbb = allLRs.reduce((sum, item) => sum + (Number(item.tbbAmount) || 0), 0);
  const totalPaid = allLRs.reduce((sum, item) => sum + (Number(item.paidAmount) || 0), 0);

  // Execute Save transaction with duplicate check / confirmation support
  const executeSave = async (shouldPrint = false, allowPendingDuplicates = false) => {
    if (isSaving) return;
    setError('');
    setSuccess('');
    setIsSaving(true);

    let finalItems = allLRs
      .filter((item) => String(item.lrNo ?? '').trim() && String(item.lrNo ?? '').trim() !== '...')
      .map((item) => ({
        ...item,
        pkg: Number(item.pkg) || 1,
        transporterName: item.transporterName || headerData.transporterName || '',
      }));

    if (finalItems.length === 0) {
      setError('Please enter at least one LR No. before saving or printing.');
      setIsSaving(false);
      return;
    }

    // Unless operator confirmed proceeding with duplicate, check for pending duplicate LRs
    if (!allowPendingDuplicates) {
      const duplicates = findDuplicatePendingLRs(
        finalItems,
        headerData.transporterName,
        editingInwardId || editInwardData?.id || editInwardData?.inwardNo
      );
      if (duplicates.length > 0) {
        setIsSaving(false);
        setDuplicateConfirmModal({
          isOpen: true,
          duplicates,
          shouldPrint,
        });
        return;
      }
    }

    try {
      // Automatically register any new manual inputs into Central Masters
      autoRegisterInwardMasters(headerData, finalItems);

      if (editingInwardId || editInwardData) {
        await handleUpdateFullInward(
          editingInwardId || editInwardData?.inwardNo,
          headerData,
          finalItems,
          user?.displayName || 'Operator',
          allowPendingDuplicates
        );
        setSuccess(`Inward Receipt #${headerData.inwardNo} updated successfully!`);
      } else {
        await handleCreateInward(
          headerData,
          finalItems,
          user?.displayName || 'Operator',
          allowPendingDuplicates
        );
        setSuccess(`Inward Receipt #${headerData.inwardNo} saved successfully!`);
      }

      // Lock out auto-save and clear draft upon successful database save
      hasSavedRef.current = true;
      try {
        clearActiveDraft('inward');
        setRestoredBanner(null);
      } catch (e) {}

      if (shouldPrint) {
        printRecordDetails({
          title: `Inward Receipt Details #${headerData.inwardNo}`,
          fields: [
            { label: 'Inward No.', value: headerData.inwardNo },
            { label: 'Date', value: formatDate(headerData.date) },
            { label: 'Vehicle No.', value: headerData.vehicleNo || '-' },
            { label: 'Vehicle Owner', value: headerData.ownerName || '-' },
            { label: 'Driver Name', value: headerData.driverName || '-' },
            { label: 'From Station', value: headerData.fromStation || '-' },
            { label: 'Memo No.', value: headerData.memoNo || '-' },
            {
              label: 'Total Freight',
              value: formatCurrency(totalToPay + totalTbb + totalPaid),
            },
          ],
          items: finalItems,
        });
      }

      setTimeout(() => {
        if (location.state?.returnPath) {
          navigate(location.state.returnPath);
        } else {
          navigate('/all-entries', { state: { tab: location.state?.returnTab || 'inward_headers' } });
        }
      }, 300);
    } catch (err) {
      console.error('Error saving Inward:', err);
      const msg = err.message || 'Failed to save Inward transaction.';
      setError(msg);
      setIsSaving(false);
      alert('⚠️ Save Failed: ' + msg);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Final Submit handler
  const handleFinalSubmit = (shouldPrint = false) => {
    executeSave(shouldPrint, false);
  };

  return (
    <div className="space-y-5 text-slate-800 max-w-full">
      {/* ROYAL NAVY & ORANGE HERO BANNER */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#061944] via-[#102256] to-[#2D3661] p-5 sm:p-6 text-white shadow-xl border border-blue-900/40">
        <div className="h-1 highway-accent-line absolute top-0 left-0 right-0" />
        <div className="absolute -top-16 -right-16 w-56 h-56 bg-[#3956D4]/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-16 -left-16 w-56 h-56 bg-[#2D3661]/40 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center space-x-2 text-[10px] font-extrabold tracking-widest uppercase text-[#3956D4]">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>GATE-01 INWARD MANIFEST DOCK</span>
              <span className="text-blue-200/50">•</span>
              <span className="text-blue-100 font-mono">
                {editingInwardId ? `EDITING INW #${headerData.inwardNo}` : 'NEW RECEIPT'}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight mt-1">
              {editingInwardId ? `Update Inward Entry #${headerData.inwardNo}` : 'New Inward Consignment'}
            </h1>
            <p className="text-xs text-blue-100/80 mt-1 max-w-xl font-medium">
              Log incoming linehaul truckload, attach physical memo numbers, and register individual LR items into godown stock.
            </p>
          </div>

          <div className="flex items-center space-x-2.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setIsVaultOpen(true)}
              className="px-3.5 py-2.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 rounded-xl text-xs font-bold transition-all border border-emerald-400/30 flex items-center space-x-1.5 shadow-xs cursor-pointer"
              title="Open Manifest Backup Vault & Recovery History"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Manifest Vault</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/all-entries', { state: { tab: 'inward_headers' } })}
              className="px-4 py-2.5 bg-white/10 hover:bg-white/20 active:bg-white/30 text-white rounded-xl text-xs font-bold transition-all border border-white/20 flex items-center space-x-2 shadow-xs cursor-pointer"
            >
              <Layers className="w-4 h-4 text-[#3956D4]" />
              <span>Show All Inward</span>
            </button>
          </div>
        </div>
      </div>

      {restoredBanner && (
        <div className="p-4 bg-emerald-50/90 border-2 border-emerald-400 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-md animate-in fade-in">
          <div className="flex items-center space-x-3 text-emerald-950">
            <ShieldCheck className="w-6 h-6 text-emerald-600 flex-shrink-0" />
            <div>
              <p className="font-black text-sm text-emerald-900 flex items-center gap-2">
                Consignment Restored Automatically ({restoredBanner.count} LRs Protected)
                <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-200 text-emerald-800 rounded-full">
                  Saved {restoredBanner.savedAt ? new Date(restoredBanner.savedAt).toLocaleTimeString() : 'Recently'}
                </span>
              </p>
              <p className="text-xs text-emerald-800 mt-0.5">
                All uncommitted LRs and header fields have been recovered safely into the editor.
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setIsVaultOpen(true)}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
            >
              View Vault History
            </button>
            <button
              type="button"
              onClick={() => {
                hasSavedRef.current = false;
                clearActiveDraft('inward');
                setRestoredBanner(null);
                setStagedItems([]);
                setHeaderData({
                  inwardNo: getNextInwardNo(inwards),
                  date: getTodayDateString(),
                  transporterName: '',
                  fromStation: '',
                  vehicleNo: '',
                  ownerName: '',
                  memoNo: '',
                  driverName: '',
                });
                resetForm(0);
                focusLRNoInput();
              }}
              className="px-3 py-2 bg-slate-200 hover:bg-rose-100 hover:text-rose-700 text-slate-700 rounded-xl text-xs font-semibold transition-all cursor-pointer"
              title="Discard this draft and start with an empty manifest"
            >
              Discard Draft
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl text-xs font-semibold flex items-center space-x-2 shadow-2xs">
          <AlertCircle className="w-4 h-4 text-rose-500 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-semibold flex items-center space-x-2 shadow-2xs">
          <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* HEADER SECTION: Inward Header Details */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center space-x-2">
            <span className="w-1.5 h-4 bg-[#1d4ed8] rounded-full" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              Trip & Linehaul Header Details
            </h3>
          </div>
          <span className="text-[11px] font-bold text-slate-400">
            Auto-assigned Inward: <span className="font-mono text-[#1d4ed8] font-black">{headerData.inwardNo}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 items-end">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase truncate">
                Inward No.
              </label>
              <span className="text-[9px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 uppercase tracking-wider">
                Auto
              </span>
            </div>
            <input
              type="text"
              name="inwardNo"
              readOnly
              tabIndex={-1}
              value={headerData.inwardNo}
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-slate-100 rounded-xl text-xs font-black text-[#1d4ed8] font-mono outline-none cursor-not-allowed select-none"
              title="Inward No. is auto-incremented and locked"
            />
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Arrival Date *
            </label>
            <input
              type="date"
              name="date"
              value={headerData.date}
              onChange={handleHeaderChange}
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8] outline-none"
            />
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Transporter Name
            </label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                name="transporterName"
                value={headerData.transporterName}
                onChange={handleHeaderChange}
                options={masters.transporters}
                masterCategory="transporters"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => handleOpenQuickAdd('transporters', 'Transporter', 'transporterName', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Quick Add Transporter"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Origin Station *
            </label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                name="fromStation"
                value={headerData.fromStation}
                onChange={handleHeaderChange}
                options={masters.stations}
                masterCategory="stations"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => handleOpenQuickAdd('stations', 'Origin Station', 'fromStation', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Quick Add Station"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Vehicle No. *
            </label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                name="vehicleNo"
                value={headerData.vehicleNo}
                onChange={handleHeaderChange}
                options={masters.vehicles}
                masterCategory="vehicles"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-black text-slate-900 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => handleOpenQuickAdd('vehicles', 'Vehicle Number', 'vehicleNo', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Quick Add Vehicle"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Memo No.
            </label>
            <input
              type="text"
              name="memoNo"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              data-lpignore="true"
              value={headerData.memoNo}
              onChange={handleHeaderChange}
              placeholder="e.g. MM-8801"
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-bold text-slate-800 uppercase focus:ring-2 focus:ring-[#1d4ed8] outline-none placeholder-slate-400"
            />
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Driver Name *
            </label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                name="driverName"
                value={headerData.driverName}
                onChange={handleHeaderChange}
                options={masters.drivers}
                masterCategory="drivers"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => handleOpenQuickAdd('drivers', 'Driver Name', 'driverName', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Quick Add Driver"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Vehicle Owner Name
            </label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                name="ownerName"
                value={headerData.ownerName}
                onChange={handleHeaderChange}
                options={Array.from(
                  new Set([
                    ...(masters.owners || []).map((o) => o.name),
                    ...(masters.vehicles || []).map((v) => v.ownerName).filter(Boolean),
                    headerData.ownerName,
                  ].filter(Boolean))
                )}
                masterCategory="owners"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => handleOpenQuickAdd('owners', 'Vehicle Owner', 'ownerName', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Quick Add Vehicle Owner"
              >
                +
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* LR ENTRY DETAILS FORM */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center space-x-2">
            <span className="w-1.5 h-4 bg-sky-500 rounded-full" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              LR Consignment Fast Input Terminal
            </h3>
            {editingIndex !== null && (
              <div className="flex items-center space-x-2 ml-2">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                  EDITING ROW #{editingIndex + 1}
                </span>
                <button
                  type="button"
                  onClick={() => resetForm()}
                  className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors cursor-pointer"
                  title="Cancel editing and start new entry"
                >
                  Cancel Edit
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center space-x-2">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>Vault Protected ({stagedItems.length} LRs)</span>
            </span>
            <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">
              Press <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] font-bold text-slate-700">Enter</kbd> to stage row &bull; &quot;Save &amp; Post to Stock&quot; to publish
            </span>
          </div>
        </div>

        {/* Row 1: INWARD NO., LR NO., DATE, PKG */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3.5 items-end">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase truncate">
                INWARD NO.
              </label>
              <span className="text-[10px] text-slate-400 font-bold">
                SR #{editingIndex !== null ? editingIndex + 1 : stagedItems.length + 1}
              </span>
            </div>
            <input
              type="text"
              readOnly
              tabIndex={-1}
              value={headerData.inwardNo || '-'}
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-black text-center text-slate-600 outline-none font-mono"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-[#1d4ed8] uppercase truncate">LR NO. *</label>
              {currentPendingDuplicate && (
                <span className="text-[9px] text-amber-700 bg-amber-100 font-extrabold px-1.5 py-0.5 rounded flex items-center space-x-1" title="Already in Godown Pending Stock">
                  <AlertTriangle className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                  <span>In Pending</span>
                </span>
              )}
            </div>
            <input
              ref={(el) => (fieldRefs.current[0] = el)}
              onKeyDown={(e) => handleKeyDown(e, 0)}
              type="text"
              name="lrNo"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              data-lpignore="true"
              value={itemForm.lrNo}
              onChange={handleItemChange}
              placeholder="e.g. 13941"
              autoFocus
              className={`w-full px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl text-xs font-black uppercase focus:ring-2 focus:ring-[#1d4ed8] outline-none placeholder-slate-400 ${
                currentPendingDuplicate
                  ? 'bg-amber-50/90 border border-amber-300 text-amber-900'
                  : 'bg-sky-50/70 border border-blue-200 text-[#1d4ed8]'
              }`}
            />
            {currentPendingDuplicate && (
              <p className="text-[10px] text-amber-700 font-bold mt-1 truncate">
                ⚠️ In Godown: Inw #{currentPendingDuplicate.inwardNo} ({currentPendingDuplicate.pkg} Pkg)
              </p>
            )}
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">DATE</label>
            <input
              ref={(el) => (fieldRefs.current[1] = el)}
              onKeyDown={(e) => handleKeyDown(e, 1)}
              type="date"
              name="date"
              autoComplete="off"
              value={itemForm.date}
              onChange={handleItemChange}
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8] outline-none"
            />
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-900 uppercase mb-1 truncate">PACKAGES (PKG) *</label>
            <input
              ref={(el) => (fieldRefs.current[2] = el)}
              onKeyDown={(e) => handleKeyDown(e, 2)}
              type="text"
              inputMode="numeric"
              name="pkg"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              data-lpignore="true"
              value={itemForm.pkg}
              onChange={handleItemChange}
              placeholder="1"
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-black text-slate-900 focus:ring-2 focus:ring-[#1d4ed8] outline-none"
            />
          </div>
        </div>

        {/* Row 2: CONSIGNOR, CONSIGNEE, STATION, INV NO. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 items-end">
          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">CONSIGNOR (SENDER)</label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                ref={(el) => (fieldRefs.current[3] = el)}
                inputRef={(el) => (fieldRefs.current[3] = el)}
                onKeyDown={(e) => handleKeyDown(e, 3)}
                name="consignorName"
                value={itemForm.consignorName}
                onChange={handleItemChange}
                options={masters.consignors}
                masterCategory="consignors"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => handleOpenQuickAdd('consignors', 'Consignor', 'consignorName', false)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Quick Add Consignor"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">CONSIGNEE (RECEIVER)</label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                ref={(el) => (fieldRefs.current[4] = el)}
                inputRef={(el) => (fieldRefs.current[4] = el)}
                onKeyDown={(e) => handleKeyDown(e, 4)}
                name="consigneeName"
                value={itemForm.consigneeName}
                onChange={handleItemChange}
                options={masters.consignees}
                masterCategory="consignees"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => handleOpenQuickAdd('consignees', 'Consignee', 'consigneeName', false)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Quick Add Consignee"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">STATION (CT TO)</label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                ref={(el) => (fieldRefs.current[5] = el)}
                inputRef={(el) => (fieldRefs.current[5] = el)}
                onKeyDown={(e) => handleKeyDown(e, 5)}
                name="ctTo"
                value={itemForm.ctTo}
                onChange={handleItemChange}
                options={masters.stations}
                masterCategory="stations"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => handleOpenQuickAdd('stations', 'Station', 'ctTo', false)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Quick Add Station"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">INV NO.</label>
            <input
              ref={(el) => (fieldRefs.current[6] = el)}
              onKeyDown={(e) => handleKeyDown(e, 6)}
              type="text"
              name="invoiceNo"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              data-lpignore="true"
              value={itemForm.invoiceNo}
              onChange={handleItemChange}
              placeholder="e.g. INV-902"
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 uppercase focus:ring-2 focus:ring-[#1d4ed8] outline-none placeholder-slate-400"
            />
          </div>
        </div>

        {/* Row 3: TO PAY, T.B.B, PAID, TOTAL */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3.5 items-end pt-1">
          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-amber-700 uppercase mb-1 truncate">TO PAY FREIGHT</label>
            <input
              ref={(el) => (fieldRefs.current[7] = el)}
              onKeyDown={(e) => handleKeyDown(e, 7)}
              type="text"
              inputMode="decimal"
              name="toPayAmount"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              data-lpignore="true"
              value={itemForm.toPayAmount}
              onChange={handleItemChange}
              placeholder="0.00"
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-amber-50/60 border border-amber-200 rounded-xl text-xs font-black text-amber-900 focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-sky-700 uppercase mb-1 truncate">T.B.B. FREIGHT</label>
            <input
              ref={(el) => (fieldRefs.current[8] = el)}
              onKeyDown={(e) => handleKeyDown(e, 8)}
              type="text"
              inputMode="decimal"
              name="tbbAmount"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              data-lpignore="true"
              value={itemForm.tbbAmount}
              onChange={handleItemChange}
              placeholder="0.00"
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-sky-50/60 border border-sky-200 rounded-xl text-xs font-black text-sky-900 focus:ring-2 focus:ring-sky-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-emerald-700 uppercase mb-1 truncate">PAID FREIGHT</label>
            <input
              ref={(el) => (fieldRefs.current[9] = el)}
              onKeyDown={(e) => handleKeyDown(e, 9)}
              type="text"
              inputMode="decimal"
              name="paidAmount"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              data-lpignore="true"
              value={itemForm.paidAmount}
              onChange={handleItemChange}
              placeholder="0.00"
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-emerald-50/60 border border-emerald-200 rounded-xl text-xs font-black text-emerald-900 focus:ring-2 focus:ring-emerald-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-700 uppercase mb-1 truncate">TOTAL ROW</label>
            <input
              type="text"
              readOnly
              tabIndex={-1}
              value={formatCurrency((Number(itemForm.toPayAmount) || 0) + (Number(itemForm.tbbAmount) || 0) + (Number(itemForm.paidAmount) || 0))}
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-black text-slate-900 text-right outline-none cursor-default select-none"
            />
          </div>
        </div>

        {/* Quick Action Bar for LR Staging */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">
            Press <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] font-bold text-slate-700">Enter</kbd> across fields or <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] font-bold text-slate-700">Ctrl + Enter</kbd> to stage LR
          </span>
          <button
            type="button"
            onClick={handleAddOrUpdateLR}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-extrabold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{editingIndex !== null ? 'Update LR in Manifest' : '+ Add LR to Manifest'}</span>
          </button>
        </div>
      </div>

      {/* STAGED ITEMS TABLE */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              Inward Freight Staging Manifest
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-[#1d4ed8]">
              {allLRs.length} Rows
            </span>
          </div>
          <span className="hidden sm:inline text-xs text-slate-400">Review all LR items before saving or printing</span>
        </div>

        {/* Mobile View: Clean Touch Cards (NO Horizontal Scrolling) */}
        <div className="sm:hidden divide-y divide-slate-100">
          {allLRs.length === 0 ? (
            <div className="py-8 px-4 text-center text-slate-400 font-medium text-xs">
              No LR entries staged yet. Fill LR details above to populate grid.
            </div>
          ) : (
            allLRs.map((item, idx) => {
              const toPay = Number(item.toPayAmount) || 0;
              const paid = Number(item.paidAmount) || 0;
              const tbb = Number(item.tbbAmount) || 0;

              return (
                <div
                  key={idx}
                  className={`p-3 space-y-2 transition-colors ${
                    item.isDraftPreview
                      ? 'bg-sky-50/70 border-l-4 border-[#1d4ed8]'
                      : editingIndex === idx
                      ? 'bg-amber-50/80 border-l-4 border-amber-500'
                      : 'bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <span className="text-[10px] font-bold text-slate-400">#{item.srNo}</span>
                      <span className="font-black text-xs text-[#1d4ed8]">
                        LR #{item.lrNo}
                      </span>
                      {item.isDraftPreview && (
                        <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-black bg-blue-100 text-[#1d4ed8] border border-blue-200">
                          Typing
                        </span>
                      )}
                    </div>
                    {toPay > 0 ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-rose-50 border border-rose-200 text-rose-700">
                        TO PAY ₹{toPay.toFixed(2)}
                      </span>
                    ) : paid > 0 ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-sky-50 border border-sky-200 text-sky-700">
                        PAID ₹{paid.toFixed(2)}
                      </span>
                    ) : tbb > 0 ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-indigo-50 border border-indigo-200 text-indigo-700">
                        T.B.B. ₹{tbb.toFixed(2)}
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400 font-medium">{formatDate(item.date)}</span>
                    )}
                  </div>

                  <div className="text-xs text-slate-700">
                    <div className="font-bold truncate">
                      {item.consigneeName || 'Consignee'}
                      {item.ctTo ? <span className="text-orange-600 font-semibold ml-1">({item.ctTo})</span> : ''}
                    </div>
                    {item.consignorName && (
                      <div className="text-[11px] text-slate-400 truncate">
                        Consignor: {item.consignorName}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px]">
                    <div className="flex items-center space-x-2">
                      <span className="font-black text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded">
                        {item.pkg} PKG
                      </span>
                      {item.invoiceNo && (
                        <span className="text-[10px] text-slate-400 font-mono">
                          Inv: {item.invoiceNo}
                        </span>
                      )}
                    </div>
                    {!item.isDraftPreview && (
                      <div className="flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => handleEditStagedItem(idx)}
                          className="p-1 text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
                          title="Edit LR"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteStagedItem(idx)}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                          title="Delete LR"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop View: Multi-column Table */}
        <div className="hidden sm:block overflow-x-auto min-h-[200px] max-h-[380px]">
          <table className="w-full text-left border-collapse">
            <thead className="bg-[#0b2545] text-white sticky top-0 z-10 border-b-2 border-orange-500">
              <tr className="text-[10px] font-extrabold uppercase tracking-wider">
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-center">INWARD NO.</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">LR NO.</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">DATE</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">PKG</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">CONSIGNOR</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">CONSIGNEE</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">STATION</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">INV NO.</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">TO PAY</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">T.B.B.</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">PAID</th>
                <th className="py-2.5 px-3 text-center w-20">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {allLRs.length === 0 ? (
                <tr>
                  <td colSpan="12" className="py-12 text-center text-slate-400 font-medium">
                    No LR entries staged yet. Fill LR details above to populate grid.
                  </td>
                </tr>
              ) : (
                allLRs.map((item, idx) => (
                  <tr
                    key={idx}
                    className={`transition-colors ${
                      item.isDraftPreview
                        ? 'bg-sky-50/70 border-l-4 border-[#1d4ed8]'
                        : editingIndex === idx
                        ? 'bg-amber-50/80 border-l-4 border-amber-500'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-2 px-3 border-r border-slate-100 text-center font-mono font-bold text-slate-700">
                      <div className="flex flex-col items-center leading-tight">
                        <span className="text-[11px] font-black">{headerData.inwardNo || '-'}</span>
                        <span className="text-[9px] text-slate-400">SR #{item.srNo}</span>
                      </div>
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 font-extrabold text-[#1d4ed8]">
                      <div className="flex items-center gap-1.5">
                        <span className="tracking-tight">{item.lrNo}</span>
                        {item.isDraftPreview && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black bg-blue-100 text-[#1d4ed8] border border-blue-200">
                            Live
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-slate-600">
                      {formatDate(item.date)}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-right font-black text-slate-900">
                      {item.pkg}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-slate-600 truncate max-w-[140px]">
                      {item.consignorName || '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-slate-600 truncate max-w-[140px]">
                      {item.consigneeName || '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 font-semibold text-slate-800">
                      {item.ctTo || '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-slate-600">
                      {item.invoiceNo || '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-right font-extrabold text-amber-700">
                      {Number(item.toPayAmount || 0) > 0 ? Number(item.toPayAmount).toFixed(2) : '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-right font-extrabold text-sky-700">
                      {Number(item.tbbAmount || 0) > 0 ? Number(item.tbbAmount).toFixed(2) : '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-right font-extrabold text-emerald-700">
                      {Number(item.paidAmount || 0) > 0 ? Number(item.paidAmount).toFixed(2) : '-'}
                    </td>
                    <td className="py-2 px-3 text-center">
                      {item.isDraftPreview ? (
                        <span className="text-[10px] font-semibold text-sky-600 italic">Typing...</span>
                      ) : (
                        <div className="flex items-center justify-center space-x-1">
                          <button
                            type="button"
                            onClick={() => handleEditStagedItem(idx)}
                            className="p-1 text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer transition-colors"
                            title="Edit LR"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStagedItem(idx)}
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition-colors"
                            title="Delete LR"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* BOTTOM SUMMARY & ACTIONS */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-lg p-3 sm:p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 sm:gap-4 sticky bottom-16 lg:bottom-4 z-20">
        {/* Left Action Buttons (Save, Print) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleFinalSubmit(false)}
            className={`w-full lg:w-auto justify-center px-5 py-2.5 text-white font-black text-xs rounded-xl shadow-lg flex items-center space-x-1.5 transition-all ${
              isSaving
                ? 'bg-slate-400 cursor-not-allowed opacity-80'
                : 'bg-[#3956D4] hover:bg-[#2D3661] shadow-[#3956D4]/25 cursor-pointer active:scale-[0.98]'
            }`}
          >
            {isSaving ? (
              <RotateCcw className="w-4 h-4 shrink-0 animate-spin" />
            ) : (
              <Save className="w-4 h-4 shrink-0" />
            )}
            <span>
              {isSaving
                ? 'Saving Consignment to Database...'
                : editingInwardId
                ? 'Update Inward'
                : 'Save & Post to Stock'}
            </span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleFinalSubmit(true)}
            className={`w-full lg:w-auto justify-center px-5 py-2.5 text-white font-extrabold text-xs rounded-xl shadow-xs flex items-center space-x-1.5 transition-all ${
              isSaving
                ? 'bg-slate-400 cursor-not-allowed opacity-80'
                : 'bg-[#061944] hover:bg-[#2D3661] cursor-pointer active:scale-[0.98]'
            }`}
          >
            {isSaving ? (
              <RotateCcw className="w-4 h-4 shrink-0 animate-spin text-white" />
            ) : (
              <Printer className="w-4 h-4 text-[#3956D4] shrink-0" />
            )}
            <span>{isSaving ? 'Saving...' : 'Save & Print Manifest'}</span>
          </button>
        </div>

        {/* Right Summary Totals (PKG, TO PAY, T.B.B, PAID) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:flex items-center gap-2 sm:gap-2.5 text-xs font-black text-slate-800 w-full lg:w-auto">
          <div className="flex items-center justify-between space-x-2 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200">
            <span className="text-slate-500 uppercase text-[10px] tracking-wider font-extrabold">TOTAL PKG</span>
            <span className="text-slate-900 font-black text-sm">{totalQty}</span>
          </div>

          <div className="flex items-center justify-between space-x-2 bg-amber-50 px-3 py-2 rounded-xl border border-amber-200 text-amber-900">
            <span className="text-amber-700 uppercase text-[10px] tracking-wider font-extrabold">TO PAY</span>
            <span className="font-black text-sm">{formatCurrency(totalToPay)}</span>
          </div>

          <div className="flex items-center justify-between space-x-2 bg-sky-50 px-3 py-2 rounded-xl border border-sky-200 text-sky-900">
            <span className="text-sky-700 uppercase text-[10px] tracking-wider font-extrabold">T.B.B.</span>
            <span className="font-black text-sm">{formatCurrency(totalTbb)}</span>
          </div>

          <div className="flex items-center justify-between space-x-2 bg-emerald-50 px-3 py-2 rounded-xl border border-emerald-200 text-emerald-900">
            <span className="text-emerald-700 uppercase text-[10px] tracking-wider font-extrabold">PAID</span>
            <span className="font-black text-sm">{formatCurrency(totalPaid)}</span>
          </div>
        </div>
      </div>

      {/* PENDING STOCK DUPLICATE LR CONFIRMATION MODAL (OPTION 1) */}
      <Modal
        isOpen={duplicateConfirmModal.isOpen}
        onClose={() => setDuplicateConfirmModal({ isOpen: false, duplicates: [], shouldPrint: false })}
        title="⚠️ Pending Stock Duplicate LR Confirmation"
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-start space-x-3 text-amber-900">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed">
              <p className="font-bold text-sm text-amber-950">
                LR Number already exists in Godown Pending Stock!
              </p>
              <p className="mt-1 text-amber-800">
                The consignment(s) below are currently still stored in the godown awaiting outward dispatch. 
                If this entry is a <strong>separate consignment, new bilty book, or part shipment</strong>, click <strong>Save as New Entry</strong> to proceed.
              </p>
            </div>
          </div>

          <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
            {duplicateConfirmModal.duplicates.map((dup, idx) => (
              <div key={idx} className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-700">
                <div className="flex items-center justify-between font-bold text-slate-900 pb-2 border-b border-slate-200/80 mb-2">
                  <div className="flex items-center space-x-2">
                    <span className="text-orange-600 font-black font-mono text-sm">LR #{dup.existing.lrNo}</span>
                    <span className="text-slate-400">•</span>
                    <span className="text-slate-700 font-bold">{dup.existing.transporterName || headerData.transporterName || '-'}</span>
                  </div>
                  <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded font-black text-[10px] uppercase tracking-wider">
                    Pending in Stock
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-400 block font-bold text-[10px]">NEW ENTRY INW</span>
                    <span className="font-bold text-slate-800 font-mono">{headerData.inwardNo}</span>
                    <span className="text-slate-500 block text-[10px]">{formatDate(headerData.date)}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-bold text-[10px]">EXISTING INW</span>
                    <span className="font-bold text-slate-800 font-mono">{dup.existing.inwardNo}</span>
                    <span className="text-slate-500 block text-[10px]">{formatDate(dup.existing.date)}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-bold text-[10px]">EXISTING PKGS</span>
                    <span className="font-black text-slate-800">{dup.existing.pkg} Pkgs</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-bold text-[10px]">CONSIGNEE</span>
                    <span className="font-semibold text-slate-800 truncate block">{dup.existing.consigneeName || '-'}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
            <span className="text-[11px] text-slate-500 text-center sm:text-left">
              Existing stock records will remain completely unchanged.
            </span>
            <div className="flex items-center space-x-2 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={() => setDuplicateConfirmModal({ isOpen: false, duplicates: [], shouldPrint: false })}
                className="px-4 py-2 border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs cursor-pointer transition-colors"
              >
                Cancel &amp; Review
              </button>
              <button
                type="button"
                onClick={() => {
                  const shouldPrint = duplicateConfirmModal.shouldPrint;
                  setDuplicateConfirmModal({ isOpen: false, duplicates: [], shouldPrint: false });
                  executeSave(shouldPrint, true);
                }}
                className="px-4 py-2 bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 text-white font-black rounded-xl text-xs shadow-md shadow-orange-500/20 cursor-pointer transition-all active:scale-95"
              >
                Yes, Save as New Entry
              </button>
            </div>
          </div>
        </div>
      </Modal>

      {/* QUICK ADD MODAL FOR [...] BUTTONS */}
      <Modal
        isOpen={quickAddModal.isOpen}
        onClose={() => setQuickAddModal({ isOpen: false, category: '', title: '', targetField: '', isHeader: true })}
        title={`Quick Add New ${quickAddModal.title}`}
      >
        <form onSubmit={handleSaveQuickAdd} className="space-y-4">
          <div>
            <label className="block text-xs font-extrabold text-slate-700 uppercase mb-1.5">
              Enter {quickAddModal.title} Name / Identifier: *
            </label>
            <input
              type="text"
              value={quickAddValue}
              onChange={(e) => setQuickAddValue(e.target.value)}
              placeholder={`e.g. New ${quickAddModal.title}`}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-[#1d4ed8] outline-none"
              required
              autoFocus
            />
          </div>

          <div className="flex justify-end space-x-2 pt-2">
            <button
              type="button"
              onClick={() => setQuickAddModal({ isOpen: false, category: '', title: '', targetField: '', isHeader: true })}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer transition-all"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-[#1d4ed8] hover:bg-blue-700 text-white font-bold rounded-xl text-xs shadow-xs cursor-pointer transition-all"
            >
              Save &amp; Select
            </button>
          </div>
        </form>
      </Modal>

      {/* DRAFT VAULT & MANIFEST HISTORY MODAL */}
      <DraftVaultModal
        isOpen={isVaultOpen}
        onClose={() => setIsVaultOpen(false)}
        type="inward"
        onRestoreDraft={(entry) => {
          hasSavedRef.current = false;
          if (entry.headerData) {
            setHeaderData((prev) => ({
              ...prev,
              ...entry.headerData,
            }));
          }
          if (entry.stagedItems) {
            setStagedItems(entry.stagedItems);
            setEditingIndex(null);
            setItemForm((prev) => ({
              ...prev,
              srNo: entry.stagedItems.length + 1,
            }));
          }
          setRestoredBanner({
            count: entry.stagedItems?.length || 0,
            savedAt: entry.savedAt,
            memoNo: entry.headerData?.memoNo || '',
            vehicleNo: entry.headerData?.vehicleNo || '',
          });
        }}
      />
    </div>
  );
};
