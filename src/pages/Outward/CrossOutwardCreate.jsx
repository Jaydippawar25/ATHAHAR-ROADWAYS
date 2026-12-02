import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { Modal } from '../../components/common/Modal';
import { EditableCombobox } from '../../components/common/EditableCombobox';
import { Save, Printer, AlertCircle, Trash2, Edit2, Layers, CheckCircle, ShieldCheck, RotateCcw } from 'lucide-react';
import { getTodayDateString, formatDate } from '../../utils/dateUtils';
import { formatCurrency } from '../../utils/numberUtils';
import { printRecordDetails } from '../../services/exportService';
import { getNextCrossOutwardNo } from '../../services/outwardService';
import { getActiveDraft, saveActiveDraft, clearActiveDraft } from '../../services/draftVaultService';
import { DraftVaultModal } from '../../components/common/DraftVaultModal';

export const CrossOutwardCreate = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    masters,
    outwards,
    handleCreateOutward,
    handleUpdateFullOutward,
    handleAddMaster,
    handleEnsureMultipleMasters,
  } = useApp();
  const { user } = useAuth();

  const editOutwardData = location.state?.editOutward || null;
  const editingOutwardId = editOutwardData?.id || null;

  const [isSaving, setIsSaving] = useState(false);

  // HEADER DETAILS (8 fields matching screenshot)
  const [headerData, setHeaderData] = useState({
    outwardNo: getNextCrossOutwardNo(outwards),
    date: getTodayDateString(),
    transporterName: '',
    fromStation: '',
    toStation: '',
    vehicleNo: '',
    memoNo: '',
    driverName: '',
    ownerName: '',
    isCrossOutward: true,
  });

  // ITEM ENTRY FORM (LR Entry Details matching screenshot)
  const [itemForm, setItemForm] = useState({
    srNo: 1,
    lrNo: '',
    date: getTodayDateString(),
    consignorName: '',
    consigneeName: '',
    ctTo: '',
    fromStation: '',
    pkg: '',
    toPayAmount: '',
    tbbAmount: '',
    paidAmount: '',
    crossingFreight: '',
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

  useEffect(() => {
    focusLRNoInput();
  }, []);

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

    // Enter or forward Tab
    if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      // Index 10 is crossingFreight (the last input)
      if (index >= 10) {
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

  // Load Edit Mode if navigated from All Entries
  useEffect(() => {
    if (location.state?.editOutward) {
      const edit = location.state.editOutward;
      setHeaderData({
        outwardNo: edit.outwardNo || getNextCrossOutwardNo(outwards),
        date: edit.date || edit.outwardDate || getTodayDateString(),
        transporterName: edit.transporterName || masters.transporters[0]?.name || '',
        fromStation: edit.from || edit.fromStation || masters.stations[0]?.name || 'SANGLI',
        toStation: edit.toStation || edit.to || masters.stations[1]?.name || '',
        vehicleNo: edit.vehicleNo || masters.vehicles[0]?.vehicleNo || '',
        memoNo: edit.memoNo || '',
        driverName: edit.driverName || masters.drivers[0]?.name || '',
        ownerName: edit.ownerName || masters.vehicleOwners?.[0]?.name || '',
        isCrossOutward: true,
      });

      const items = (edit.items || []).map((item, idx) => ({
        ...item,
        srNo: idx + 1,
        lrNo: String(item.lrNo ?? ''),
        date: item.inwardDate || item.date || edit.date || getTodayDateString(),
        pkg: Number(item.pkg) || 0,
        ctTo: item.ctTo || '',
        consignorName: item.consignorName || '',
        consigneeName: item.consigneeName || '',
        toPayAmount: Number(item.toPayAmount) || 0,
        tbbAmount: Number(item.tbbAmount) || 0,
        paidAmount: Number(item.paidAmount) || 0,
        crossingFreight: Number(item.crossingFreight) || 0,
      }));
      setLrItems(items);

      if (items.length > 0) {
        const first = items[0];
        setItemForm({
          srNo: 1,
          lrNo: first.lrNo,
          date: first.date,
          consignorName: first.consignorName,
          consigneeName: first.consigneeName,
          ctTo: first.ctTo,
          fromStation: first.fromStation || first.from || '',
          pkg: String(first.pkg || ''),
          toPayAmount: String(first.toPayAmount || ''),
          tbbAmount: String(first.tbbAmount || ''),
          paidAmount: String(first.paidAmount || ''),
          crossingFreight: String(first.crossingFreight || ''),
        });
        setEditingIndex(0);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Synchronize only when navigation route state changes
  }, [location.state]);

  // Keep outwardNo in sync with next available serial number when creating new cross outward
  useEffect(() => {
    if (hasSavedRef.current || isSaving) return;
    if (!editingOutwardId && !editOutwardData) {
      const nextNo = getNextCrossOutwardNo(outwards);
      setHeaderData((prev) => {
        if (!prev.outwardNo || prev.outwardNo.startsWith('STOCK-OUT-')) {
          return { ...prev, outwardNo: nextNo };
        }
        return prev;
      });
    }
  }, [outwards, editingOutwardId, editOutwardData, isSaving]);

  // List of added LR rows
  const [lrItems, setLrItems] = useState([]);
  const [editingIndex, setEditingIndex] = useState(null);

  // Manifest Draft & Crash-Protection Vault
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [restoredBanner, setRestoredBanner] = useState(null);
  const hasSavedRef = useRef(false);
  const skipNextDraftSaveRef = useRef(false);

  // Auto-restore draft from Vault on mount if not in edit mode
  useEffect(() => {
    if (editingOutwardId || editOutwardData) return;
    try {
      const draft = getActiveDraft('cross_outward');
      if (draft && draft.stagedItems && draft.stagedItems.length > 0) {
        skipNextDraftSaveRef.current = true;
        if (draft.headerData) {
          setHeaderData((prev) => ({
            ...prev,
            ...draft.headerData,
            outwardNo: prev.outwardNo || draft.headerData.outwardNo,
          }));
        }
        setLrItems(draft.stagedItems);
        setItemForm((prev) => ({
          ...prev,
          srNo: draft.stagedItems.length + 1,
          ctTo: prev.ctTo || draft.headerData?.toStation || '',
          fromStation: prev.fromStation || draft.headerData?.fromStation || '',
        }));
        setRestoredBanner({
          count: draft.stagedItems.length,
          savedAt: draft.savedAt,
          vehicleNo: draft.headerData?.vehicleNo || '',
        });
      }
    } catch (e) {
      console.warn('Cross Outward draft auto-restore error:', e);
    }
  }, [editingOutwardId, editOutwardData]);

  // Real-time continuous auto-save to Draft Vault whenever lrItems or headerData changes
  useEffect(() => {
    if (editingOutwardId || editOutwardData || hasSavedRef.current || isSaving) return;
    if (skipNextDraftSaveRef.current) {
      skipNextDraftSaveRef.current = false;
      return;
    }
    saveActiveDraft('cross_outward', headerData, lrItems);
  }, [lrItems, headerData, editingOutwardId, editOutwardData, isSaving]);

  // Prevent accidental page close or refresh when unsaved LRs exist
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (lrItems.length > 0) {
        e.preventDefault();
        e.returnValue = 'You have uncommitted LRs in this Cross Stock-Out manifest. Are you sure you want to leave?';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [lrItems.length]);

  // Notifications
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Quick Add Master State
  const [quickAddModal, setQuickAddModal] = useState({
    isOpen: false,
    category: '',
    title: '',
    targetField: '',
    isHeader: true,
  });
  const [quickAddValue, setQuickAddValue] = useState('');

  // Auto-fill owner name whenever vehicleNo changes
  const handleHeaderChange = (field, value) => {
    setHeaderData((prev) => {
      const updated = { ...prev, [field]: value };
      if (field === 'vehicleNo') {
        const found = masters.vehicles?.find(
          (v) => (v.vehicleNo || '').trim().toLowerCase() === String(value).trim().toLowerCase()
        );
        if (found?.ownerName) {
          updated.ownerName = found.ownerName;
        }
      }
      return updated;
    });
  };

  const handleItemChange = (field, value) => {
    setItemForm((prev) => ({ ...prev, [field]: value }));
  };

  // Auto-register manually filled fields into Central Masters
  const autoRegisterCrossOutwardMasters = (header, items) => {
    if (!handleEnsureMultipleMasters) return;
    const entries = [];

    if (header?.transporterName) {
      entries.push({ category: 'transporters', value: header.transporterName });
    }
    if (header?.fromStation) {
      entries.push({ category: 'stations', value: header.fromStation });
    }
    if (header?.toStation) {
      entries.push({ category: 'stations', value: header.toStation });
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
      if (item?.fromStation) {
        entries.push({ category: 'stations', value: item.fromStation });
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

  // Add or Update row in table
  const handleAddOrUpdateLR = (e) => {
    if (e) e.preventDefault();
    setError('');

    const cleanLR = String(itemForm.lrNo || '').trim();
    if (!cleanLR) {
      setError('Please enter a valid LR No.');
      focusLRNoInput();
      return;
    }

    const rowItem = {
      srNo: editingIndex !== null ? lrItems[editingIndex]?.srNo || editingIndex + 1 : lrItems.length + 1,
      lrNo: cleanLR,
      date: itemForm.date || getTodayDateString(),
      consignorName: itemForm.consignorName || '',
      consigneeName: itemForm.consigneeName || '',
      ctTo: itemForm.ctTo || headerData.toStation || '',
      fromStation: itemForm.fromStation || headerData.fromStation || 'SANGLI',
      from: itemForm.fromStation || headerData.fromStation || 'SANGLI',
      pkg: Number(itemForm.pkg) || 0,
      toPayAmount: Number(itemForm.toPayAmount) || 0,
      tbbAmount: Number(itemForm.tbbAmount) || 0,
      paidAmount: Number(itemForm.paidAmount) || 0,
      crossingFreight: Number(itemForm.crossingFreight) || 0,
    };

    // Auto-save manually filled inputs to Master page immediately
    autoRegisterCrossOutwardMasters(headerData, [rowItem]);

    if (editingIndex !== null) {
      setLrItems((prev) => {
        const copy = [...prev];
        copy[editingIndex] = rowItem;
        return copy;
      });
      setEditingIndex(null);
    } else {
      setLrItems((prev) => [...prev, rowItem]);
    }

    // Reset Form for next LR entry
    setItemForm({
      srNo: (editingIndex !== null ? lrItems.length : lrItems.length + 1) + 1,
      lrNo: '',
      date: getTodayDateString(),
      consignorName: '',
      consigneeName: '',
      ctTo: headerData.toStation || '',
      fromStation: headerData.fromStation || '',
      pkg: '',
      toPayAmount: '',
      tbbAmount: '',
      paidAmount: '',
      crossingFreight: '',
    });
    focusLRNoInput();
  };

  const handleEditRow = (idx) => {
    const item = lrItems[idx];
    if (!item) return;
    setItemForm({
      srNo: item.srNo,
      lrNo: item.lrNo,
      date: item.date,
      consignorName: item.consignorName,
      consigneeName: item.consigneeName,
      ctTo: item.ctTo,
      fromStation: item.fromStation || item.from || headerData.fromStation || '',
      pkg: String(item.pkg || ''),
      toPayAmount: String(item.toPayAmount || ''),
      tbbAmount: String(item.tbbAmount || ''),
      paidAmount: String(item.paidAmount || ''),
      crossingFreight: String(item.crossingFreight || ''),
    });
    setEditingIndex(idx);
    focusLRNoInput();
  };

  const handleDeleteRow = (idx) => {
    setLrItems((prev) => {
      const filtered = prev.filter((_, i) => i !== idx);
      return filtered.map((item, i) => ({ ...item, srNo: i + 1 }));
    });
    if (editingIndex === idx) {
      setEditingIndex(null);
      setItemForm({
        srNo: lrItems.length,
        lrNo: '',
        date: getTodayDateString(),
        consignorName: '',
        consigneeName: '',
        ctTo: headerData.toStation || '',
        pkg: '',
        toPayAmount: '',
        tbbAmount: '',
        paidAmount: '',
        crossingFreight: '',
      });
    }
    focusLRNoInput();
  };

  // Live Draft Preview
  const currentLrNo = String(itemForm?.lrNo ?? '').trim();
  const hasFormDraft = Boolean(
    currentLrNo ||
      itemForm?.pkg ||
      String(itemForm?.consignorName ?? '').trim() ||
      String(itemForm?.consigneeName ?? '').trim() ||
      itemForm?.toPayAmount ||
      itemForm?.tbbAmount ||
      itemForm?.paidAmount ||
      itemForm?.crossingFreight
  );
  const existingPreviewBase = editingIndex !== null && lrItems[editingIndex] ? lrItems[editingIndex] : {};
  const currentFormPreviewItem = {
    ...existingPreviewBase,
    srNo: editingIndex !== null && lrItems[editingIndex] ? lrItems[editingIndex].srNo : lrItems.length + 1,
    lrNo: currentLrNo || '...',
    date: itemForm?.date || getTodayDateString(),
    consignorName: itemForm?.consignorName || '',
    consigneeName: itemForm?.consigneeName || '',
    ctTo: itemForm?.ctTo || headerData.toStation || masters.stations[0]?.name || '',
    pkg: Number(itemForm?.pkg) || 0,
    toPayAmount: Number(itemForm?.toPayAmount) || 0,
    tbbAmount: Number(itemForm?.tbbAmount) || 0,
    paidAmount: Number(itemForm?.paidAmount) || 0,
    crossingFreight: Number(itemForm?.crossingFreight) || 0,
    isDraftPreview: true,
  };

  const displayLrItems = [...lrItems];
  if (editingIndex !== null && displayLrItems[editingIndex]) {
    displayLrItems[editingIndex] = currentFormPreviewItem;
  } else if (hasFormDraft) {
    displayLrItems.push(currentFormPreviewItem);
  }

  // Quick Add Master Handler
  const openQuickAdd = (category, title, targetField, isHeader = true) => {
    setQuickAddModal({ isOpen: true, category, title, targetField, isHeader });
    setQuickAddValue('');
  };

  const handleSaveQuickAdd = (e) => {
    e.preventDefault();
    if (!quickAddValue.trim()) return;

    const val = quickAddValue.trim();
    const cat = quickAddModal.category === 'vehicleOwners' ? 'owners' : quickAddModal.category;
    let newItem = { name: val };
    if (cat === 'vehicles') {
      newItem = { vehicleNo: val, name: val, type: 'Own', capacity: '10 Ton' };
    } else if (cat === 'owners') {
      newItem = { name: val, ownerName: val, phone: '9800000000' };
    } else if (cat === 'stations') {
      newItem = { name: val, state: 'MH' };
    } else if (cat === 'drivers') {
      newItem = { name: val, licenseNo: 'DL-9902', phone: '9800000000' };
    }

    handleAddMaster(cat, newItem);

    if (quickAddModal.isHeader) {
      handleHeaderChange(quickAddModal.targetField, val);
    } else {
      handleItemChange(quickAddModal.targetField, val);
    }

    setQuickAddModal({ isOpen: false, category: '', title: '', targetField: '', isHeader: true });
  };

  // Summary Totals
  const summary = displayLrItems.reduce(
    (acc, curr) => ({
      pkg: acc.pkg + (Number(curr.pkg) || 0),
      toPay: acc.toPay + (Number(curr.toPayAmount) || 0),
      tbb: acc.tbb + (Number(curr.tbbAmount) || 0),
      paid: acc.paid + (Number(curr.paidAmount) || 0),
      crossingFreight: acc.crossingFreight + (Number(curr.crossingFreight) || 0),
    }),
    { pkg: 0, toPay: 0, tbb: 0, paid: 0, crossingFreight: 0 }
  );

  const itemTotal =
    (Number(itemForm.toPayAmount) || 0) +
    (Number(itemForm.tbbAmount) || 0) +
    (Number(itemForm.paidAmount) || 0) +
    (Number(itemForm.crossingFreight) || 0);

  // Save Stock-Out Transaction
  const handleSaveCrossOutward = async (shouldPrint = false) => {
    if (isSaving) return;
    setError('');
    setSuccess('');
    setIsSaving(true);

    let finalItems = displayLrItems
      .filter((i) => String(i.lrNo ?? '').trim() && String(i.lrNo ?? '').trim() !== '...')
      .map((item) => ({
        ...item,
        pkg: Number(item.pkg) || 0,
      }));

    if (finalItems.length === 0) {
      setError('Please add at least one LR item before saving.');
      focusLRNoInput();
      setIsSaving(false);
      return;
    }

    try {
      // Auto-register any new manual inputs into Central Masters
      autoRegisterCrossOutwardMasters(headerData, finalItems);

      const targetOutwardNo = String(headerData.outwardNo || '').trim().toLowerCase();
      const existingOutward = outwards.find(
        (out) =>
          (editingOutwardId && out.id === editingOutwardId) ||
          (targetOutwardNo && String(out.outwardNo || '').trim().toLowerCase() === targetOutwardNo)
      );
      const resolvedId = editingOutwardId || existingOutward?.id;

      if (resolvedId) {
        await handleUpdateFullOutward(
          resolvedId,
          { ...headerData, isCrossOutward: true },
          finalItems,
          user?.displayName || 'Operator'
        );
        setSuccess(`Cross Stock-Out #${headerData.outwardNo} updated successfully!`);
      } else {
        await handleCreateOutward(
          { ...headerData, isCrossOutward: true },
          finalItems,
          user?.displayName || 'Operator'
        );
        setSuccess(`Cross Stock-Out #${headerData.outwardNo} recorded successfully!`);
      }

      // Lock out auto-save and clear draft upon successful database save
      hasSavedRef.current = true;
      try {
        clearActiveDraft('cross_outward');
        setRestoredBanner(null);
      } catch (e) {}

      if (shouldPrint) {
        const totalPkg = finalItems.reduce((sum, item) => sum + (Number(item.pkg) || 0), 0);
        const totalFreight = finalItems.reduce(
          (sum, item) =>
            sum +
            (Number(item.toPayAmount) || 0) +
            (Number(item.tbbAmount) || 0) +
            (Number(item.paidAmount) || 0) +
            (Number(item.crossingFreight) || 0),
          0
        );
        printRecordDetails({
          title: `Cross Stock Out Receipt Details #${headerData.outwardNo}`,
          fields: [
            { label: 'Stock-Out No.', value: headerData.outwardNo },
            { label: 'Date', value: formatDate(headerData.date) },
            { label: 'Transporter', value: headerData.transporterName || '-' },
            { label: 'From Station', value: headerData.fromStation || '-' },
            { label: 'To Station', value: headerData.toStation || '-' },
            { label: 'Vehicle No.', value: headerData.vehicleNo || '-' },
            { label: 'Driver Name', value: headerData.driverName || '-' },
            { label: 'Vehicle Owner', value: headerData.ownerName || '-' },
            { label: 'Total PKG', value: `${totalPkg} Pkgs` },
            { label: 'Total Freight', value: formatCurrency(totalFreight) },
          ],
          items: finalItems,
        });
      }

      setTimeout(() => {
        if (location.state?.returnPath) {
          navigate(location.state.returnPath);
        } else {
          navigate('/all-entries', { state: { tab: 'stock_out_headers' } });
        }
      }, 300);
    } catch (err) {
      console.error('Error saving Cross Stock-Out:', err);
      const msg = err.message || 'Failed to save Cross Stock-Out transaction.';
      setError(msg);
      setIsSaving(false);
      alert('⚠️ Save Failed: ' + msg);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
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
              <span>DIRECT CROSS-DOCK DISPATCH (MANUAL DISPATCH)</span>
              <span className="text-blue-200/50">•</span>
              <span className="text-blue-100 font-mono">STANDALONE MANIFEST</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight mt-1">
              {editingOutwardId ? `Update Cross Stock-Out #${headerData.outwardNo}` : 'Manual Cross Stock-Out'}
            </h1>
            <p className="text-xs text-blue-100/80 mt-1 max-w-xl font-medium">
              Manual direct dispatch terminal independent of Godown Pending Stock or Inward batches.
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
              onClick={() => navigate('/all-entries', { state: { tab: 'stock_out_headers' } })}
              className="px-4 py-2.5 bg-white/10 hover:bg-white/20 active:bg-white/30 text-white rounded-xl text-xs font-bold transition-all border border-white/20 flex items-center space-x-2 shadow-xs cursor-pointer"
            >
              <Layers className="w-4 h-4 text-[#3956D4]" />
              <span>Show All Cross Stock-Out</span>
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
                clearActiveDraft('cross_outward');
                setRestoredBanner(null);
                setLrItems([]);
                setEditingIndex(null);
                setHeaderData({
                  outwardNo: getNextCrossOutwardNo(outwards),
                  date: getTodayDateString(),
                  transporterName: '',
                  fromStation: '',
                  toStation: '',
                  vehicleNo: '',
                  memoNo: '',
                  driverName: '',
                  ownerName: '',
                  isCrossOutward: true,
                });
                setItemForm({
                  srNo: 1,
                  lrNo: '',
                  date: getTodayDateString(),
                  consignorName: '',
                  consigneeName: '',
                  ctTo: '',
                  fromStation: '',
                  pkg: '',
                  toPayAmount: '',
                  tbbAmount: '',
                  paidAmount: '',
                  crossingFreight: '',
                });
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

      {/* SECTION 1: HEADER DETAILS */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center space-x-2">
            <span className="w-1.5 h-4 bg-[#1d4ed8] rounded-full" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              Cross Stock-Out Header Details
            </h3>
          </div>
          <span className="text-[11px] font-bold text-slate-400">
            Stock-Out No.: <span className="font-mono text-[#1d4ed8] font-black">{headerData.outwardNo}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 items-end">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase truncate">
                NO. (STOCK OUT)
              </label>
              <span className="text-[9px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 uppercase tracking-wider">
                Auto
              </span>
            </div>
            <input
              type="text"
              readOnly
              tabIndex={-1}
              value={headerData.outwardNo}
              className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-slate-100 rounded-xl text-xs font-black text-[#1d4ed8] font-mono outline-none cursor-not-allowed select-none"
              title="Stock-Out No. is auto-incremented and locked"
            />
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Date *
            </label>
            <input
              type="date"
              value={headerData.date}
              onChange={(e) => handleHeaderChange('date', e.target.value)}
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
                onChange={(e, val) => handleHeaderChange('transporterName', val)}
                options={masters.transporters}
                masterCategory="transporters"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => openQuickAdd('transporters', 'Add New Transporter', 'transporterName', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Add Transporter"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              From (Origin Station) *
            </label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                name="fromStation"
                value={headerData.fromStation}
                onChange={(e, val) => handleHeaderChange('fromStation', val)}
                options={masters.stations}
                masterCategory="stations"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => openQuickAdd('stations', 'Add New Station / City', 'fromStation', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Add Station"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              To (Destination Station) *
            </label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                name="toStation"
                value={headerData.toStation}
                onChange={(e, val) => handleHeaderChange('toStation', val)}
                options={masters.stations}
                masterCategory="stations"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => openQuickAdd('stations', 'Add Destination Station / City', 'toStation', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Add Station"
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
                onChange={(e, val) => handleHeaderChange('vehicleNo', val)}
                options={masters.vehicles}
                masterCategory="vehicles"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-black text-slate-900 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => openQuickAdd('vehicles', 'Add New Vehicle No.', 'vehicleNo', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Add Vehicle"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
              Driver Name *
            </label>
            <div className="flex items-center space-x-1 min-w-0">
              <EditableCombobox
                name="driverName"
                value={headerData.driverName}
                onChange={(e, val) => handleHeaderChange('driverName', val)}
                options={masters.drivers}
                masterCategory="drivers"
                placeholder=""
                className="px-2.5 py-1.5 sm:px-3 sm:py-2 border border-slate-200 bg-white rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
              />
              <button
                type="button"
                onClick={() => openQuickAdd('drivers', 'Add New Driver Name', 'driverName', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Add Driver"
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
                onChange={(e, val) => handleHeaderChange('ownerName', val)}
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
                onClick={() => openQuickAdd('owners', 'Add Vehicle Owner', 'ownerName', true)}
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                title="Add Owner"
              >
                +
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: LR ENTRY DETAILS */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center space-x-2">
            <span className="w-1.5 h-4 bg-sky-500 rounded-full" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              LR Entry Details
            </h3>
            {editingIndex !== null && (
              <div className="flex items-center space-x-2 ml-2">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                  EDITING ROW #{editingIndex + 1}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingIndex(null);
                    focusLRNoInput();
                  }}
                  className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors cursor-pointer"
                  title="Cancel edit"
                >
                  Cancel Edit
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center space-x-2">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>Vault Protected ({lrItems.length} LRs)</span>
            </span>
            <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">
              Press <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] font-bold text-slate-700">Enter</kbd> to stage row &bull; &quot;Save &amp; Post to Stock&quot; to publish
            </span>
          </div>
        </div>

        <form onSubmit={handleAddOrUpdateLR} className="space-y-3.5">
          {/* Row 1 */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 sm:gap-3.5 items-end">
            <div className="sm:col-span-1">
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
                SR NO.
              </label>
              <input
                type="text"
                readOnly
                value={itemForm.srNo}
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-black text-center text-slate-500 outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-[#1d4ed8] uppercase mb-1 truncate">
                LR NO. *
              </label>
              <input
                ref={(el) => (fieldRefs.current[0] = el)}
                type="text"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                value={itemForm.lrNo}
                onChange={(e) => handleItemChange('lrNo', e.target.value)}
                onKeyDown={(e) => handleKeyDown(e, 0)}
                placeholder="Enter LR No."
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-sky-50/70 border border-blue-200 rounded-xl text-xs font-black text-[#1d4ed8] uppercase focus:ring-2 focus:ring-[#1d4ed8] outline-none placeholder-slate-400"
              />
            </div>

            <div className="sm:col-span-1">
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
                DATE
              </label>
              <input
                ref={(el) => (fieldRefs.current[1] = el)}
                type="date"
                autoComplete="off"
                value={itemForm.date}
                onChange={(e) => handleItemChange('date', e.target.value)}
                onKeyDown={(e) => handleKeyDown(e, 1)}
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8] outline-none"
              />
            </div>
          </div>

          {/* Row 2 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3.5 items-end">
            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
                CONSIGNOR
              </label>
              <div className="flex items-center space-x-1 min-w-0">
                <EditableCombobox
                  ref={(el) => (fieldRefs.current[2] = el)}
                  inputRef={(el) => (fieldRefs.current[2] = el)}
                  name="consignorName"
                  value={itemForm.consignorName}
                  onChange={(e, val) => handleItemChange('consignorName', val)}
                  onKeyDown={(e) => handleKeyDown(e, 2)}
                  options={masters.consignors}
                  masterCategory="consignors"
                  placeholder=""
                  className="px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
                />
                <button
                  type="button"
                  onClick={() => openQuickAdd('consignors', 'Add Consignor', 'consignorName', false)}
                  className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
                CONSIGNEE
              </label>
              <div className="flex items-center space-x-1 min-w-0">
                <EditableCombobox
                  ref={(el) => (fieldRefs.current[3] = el)}
                  inputRef={(el) => (fieldRefs.current[3] = el)}
                  name="consigneeName"
                  value={itemForm.consigneeName}
                  onChange={(e, val) => handleItemChange('consigneeName', val)}
                  onKeyDown={(e) => handleKeyDown(e, 3)}
                  options={masters.consignees}
                  masterCategory="consignees"
                  placeholder=""
                  className="px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
                />
                <button
                  type="button"
                  onClick={() => openQuickAdd('consignees', 'Add Consignee', 'consigneeName', false)}
                  className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
                DESTINATION / CT TO
              </label>
              <div className="flex items-center space-x-1 min-w-0">
                <EditableCombobox
                  ref={(el) => (fieldRefs.current[4] = el)}
                  inputRef={(el) => (fieldRefs.current[4] = el)}
                  name="ctTo"
                  value={itemForm.ctTo}
                  onChange={(e, val) => handleItemChange('ctTo', val)}
                  onKeyDown={(e) => handleKeyDown(e, 4)}
                  options={masters.stations}
                  masterCategory="stations"
                  placeholder=""
                  className="px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
                />
                <button
                  type="button"
                  onClick={() => openQuickAdd('stations', 'Add Destination City (CT TO)', 'ctTo', false)}
                  className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-600 uppercase mb-1 truncate">
                FROM (ORIGIN STATION)
              </label>
              <div className="flex items-center space-x-1 min-w-0">
                <EditableCombobox
                  ref={(el) => (fieldRefs.current[5] = el)}
                  inputRef={(el) => (fieldRefs.current[5] = el)}
                  name="fromStation"
                  value={itemForm.fromStation}
                  onChange={(e, val) => handleItemChange('fromStation', val)}
                  onKeyDown={(e) => handleKeyDown(e, 5)}
                  options={masters.stations}
                  masterCategory="stations"
                  placeholder=""
                  className="px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#1d4ed8]"
                />
                <button
                  type="button"
                  onClick={() => openQuickAdd('stations', 'Add Origin Station', 'fromStation', false)}
                  className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-700 transition-colors shadow-2xs flex-shrink-0 cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-900 uppercase mb-1 truncate">
                PACKAGES (PKG)
              </label>
              <input
                ref={(el) => (fieldRefs.current[6] = el)}
                type="number"
                min="1"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                value={itemForm.pkg}
                onChange={(e) => handleItemChange('pkg', e.target.value)}
                onKeyDown={(e) => handleKeyDown(e, 6)}
                placeholder="1"
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-white border border-slate-200 rounded-xl text-xs font-black text-slate-900 focus:ring-2 focus:ring-[#1d4ed8] outline-none"
              />
            </div>
          </div>

          {/* Row 3 */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5 sm:gap-3.5 items-end pt-1">
            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-amber-700 uppercase mb-1 truncate">
                TO PAY
              </label>
              <input
                ref={(el) => (fieldRefs.current[7] = el)}
                type="number"
                min="0"
                step="0.01"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                value={itemForm.toPayAmount}
                onChange={(e) => handleItemChange('toPayAmount', e.target.value)}
                onKeyDown={(e) => handleKeyDown(e, 7)}
                placeholder="0.00"
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-amber-50/60 border border-amber-200 rounded-xl text-xs font-black text-amber-900 focus:ring-2 focus:ring-amber-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-sky-700 uppercase mb-1 truncate">
                T.B.B.
              </label>
              <input
                ref={(el) => (fieldRefs.current[8] = el)}
                type="number"
                min="0"
                step="0.01"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                value={itemForm.tbbAmount}
                onChange={(e) => handleItemChange('tbbAmount', e.target.value)}
                onKeyDown={(e) => handleKeyDown(e, 8)}
                placeholder="0.00"
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-sky-50/60 border border-sky-200 rounded-xl text-xs font-black text-sky-900 focus:ring-2 focus:ring-sky-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-emerald-700 uppercase mb-1 truncate">
                PAID
              </label>
              <input
                ref={(el) => (fieldRefs.current[9] = el)}
                type="number"
                min="0"
                step="0.01"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                value={itemForm.paidAmount}
                onChange={(e) => handleItemChange('paidAmount', e.target.value)}
                onKeyDown={(e) => handleKeyDown(e, 9)}
                placeholder="0.00"
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-emerald-50/60 border border-emerald-200 rounded-xl text-xs font-black text-emerald-900 focus:ring-2 focus:ring-emerald-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-purple-700 uppercase mb-1 truncate">
                CROSSING FREIGHT
              </label>
              <input
                ref={(el) => (fieldRefs.current[10] = el)}
                type="number"
                min="0"
                step="0.01"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                value={itemForm.crossingFreight}
                onChange={(e) => handleItemChange('crossingFreight', e.target.value)}
                onKeyDown={(e) => handleKeyDown(e, 10)}
                placeholder="0.00"
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-purple-50/60 border border-purple-200 rounded-xl text-xs font-black text-purple-900 focus:ring-2 focus:ring-purple-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-700 uppercase mb-1 truncate">
                TOTAL ROW
              </label>
              <input
                type="text"
                readOnly
                tabIndex={-1}
                value={itemTotal.toFixed(2)}
                className="w-full px-2.5 py-1.5 sm:px-3 sm:py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-black text-slate-900 text-right outline-none cursor-default select-none"
              />
            </div>
          </div>
        </form>
      </div>

      {/* SECTION 3: DATA GRID TABLE */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              Cross Stock-Out Staged Entries
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-[#1d4ed8]">
              {displayLrItems.length} Entries
            </span>
          </div>
          <span className="text-xs text-slate-400">Review all LR items before saving or printing</span>
        </div>

        {/* Mobile View: Clean Touch Cards (NO Horizontal Scrolling) */}
        <div className="sm:hidden divide-y divide-slate-100">
          {displayLrItems.length === 0 ? (
            <div className="py-8 px-4 text-center text-slate-400 font-medium text-xs">
              No LR items added yet. Fill LR Entry Details above to add items.
            </div>
          ) : (
            displayLrItems.map((item, idx) => {
              const toPay = Number(item.toPayAmount) || 0;
              const paid = Number(item.paidAmount) || 0;
              const tbb = Number(item.tbbAmount) || 0;
              const crossing = Number(item.crossingFreight) || 0;

              return (
                <div key={idx} className="p-3.5 space-y-2 bg-white">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <span className="text-[10px] font-bold text-slate-400">#{item.srNo}</span>
                      <span className="font-black text-xs text-[#1d4ed8]">LR #{item.lrNo}</span>
                      {item.isDraftPreview && (
                        <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-black bg-blue-100 text-[#1d4ed8] border border-blue-200">
                          Live
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-wrap justify-end">
                      {toPay > 0 && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-rose-50 border border-rose-200 text-rose-700">
                          TO PAY ₹{toPay.toFixed(2)}
                        </span>
                      )}
                      {paid > 0 && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-sky-50 border border-sky-200 text-sky-700">
                          PAID ₹{paid.toFixed(2)}
                        </span>
                      )}
                      {tbb > 0 && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-indigo-50 border border-indigo-200 text-indigo-700">
                          T.B.B. ₹{tbb.toFixed(2)}
                        </span>
                      )}
                      {crossing > 0 && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-purple-50 border border-purple-200 text-purple-700">
                          CROSSING ₹{crossing.toFixed(2)}
                        </span>
                      )}
                      {toPay === 0 && paid === 0 && tbb === 0 && crossing === 0 && (
                        <span className="text-[10px] text-slate-400 font-medium">{formatDate(item.date)}</span>
                      )}
                    </div>
                  </div>

                  <div className="text-xs text-slate-700">
                    <div className="font-bold truncate">
                      {item.consigneeName || 'Consignee'}
                      {item.ctTo ? <span className="text-orange-600 font-semibold ml-1">({item.ctTo})</span> : ''}
                      {item.fromStation ? <span className="text-slate-500 font-normal ml-1">from {item.fromStation}</span> : ''}
                    </div>
                    {item.consignorName && (
                      <div className="text-[11px] text-slate-400 truncate">
                        From: {item.consignorName}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px]">
                    <span className="font-black text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded">
                      {item.pkg} PKG
                    </span>
                    {!item.isDraftPreview && (
                      <div className="flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => handleEditRow(idx)}
                          className="p-1 text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
                          title="Edit Row"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(idx)}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                          title="Delete Row"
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
            <thead className="bg-[#0d2358] text-white sticky top-0 z-10">
              <tr className="text-[10px] font-extrabold uppercase tracking-wider">
                <th className="py-2.5 px-3 border-r border-blue-900/60 w-12 text-center">SR</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">LR NO.</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">DATE</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">PKG</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">DESTINATION</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">ORIGIN</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">CONSIGNOR</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60">CONSIGNEE</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">TO PAY</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">T.B.B.</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">PAID</th>
                <th className="py-2.5 px-3 border-r border-blue-900/60 text-right">CROSSING</th>
                <th className="py-2.5 px-3 text-center w-20">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {displayLrItems.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-slate-400 font-medium">
                    No LR items added yet. Fill LR Entry Details above to add items.
                  </td>
                </tr>
              ) : (
                displayLrItems.map((item, idx) => (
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
                    <td className="py-2 px-3 border-r border-slate-100 text-center font-bold text-slate-600">
                      {item.srNo}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 font-extrabold text-[#1d4ed8]">
                      <div className="flex items-center gap-1.5">
                        <span>{item.lrNo}</span>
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
                    <td className="py-2 px-3 border-r border-slate-100 font-semibold text-slate-800">
                      {item.ctTo || '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 font-semibold text-slate-700">
                      {item.fromStation || item.from || headerData.fromStation || 'SANGLI'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-slate-600 truncate max-w-[130px]">
                      {item.consignorName || '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-slate-600 truncate max-w-[130px]">
                      {item.consigneeName || '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-right font-extrabold text-amber-700">
                      {Number(item.toPayAmount) > 0 ? Number(item.toPayAmount).toFixed(2) : '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-right font-extrabold text-sky-700">
                      {Number(item.tbbAmount) > 0 ? Number(item.tbbAmount).toFixed(2) : '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-right font-extrabold text-emerald-700">
                      {Number(item.paidAmount) > 0 ? Number(item.paidAmount).toFixed(2) : '-'}
                    </td>
                    <td className="py-2 px-3 border-r border-slate-100 text-right font-extrabold text-purple-700">
                      {Number(item.crossingFreight) > 0 ? Number(item.crossingFreight).toFixed(2) : '-'}
                    </td>
                    <td className="py-2 px-3 text-center">
                      {item.isDraftPreview ? (
                        <span className="text-[10px] font-semibold text-sky-600 italic">Typing...</span>
                      ) : (
                        <div className="flex items-center justify-center space-x-1">
                          <button
                            type="button"
                            onClick={() => handleEditRow(idx)}
                            title="Edit Row"
                            className="p-1 text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer transition-colors"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(idx)}
                            title="Delete Row"
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition-colors"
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

      {/* SECTION 4: BOTTOM ACTION BUTTONS & SUMMARY TOTALS */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-lg p-3 sm:p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 sm:gap-4 sticky bottom-16 lg:bottom-4 z-20">
        {/* Left Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleSaveCrossOutward(false)}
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
                ? 'Saving Stock-Out...'
                : editingOutwardId
                ? 'Update Stock-Out'
                : 'Save Stock-Out'}
            </span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleSaveCrossOutward(true)}
            className={`w-full lg:w-auto justify-center px-5 py-2.5 text-white font-extrabold text-xs rounded-xl shadow-xs flex items-center space-x-1.5 transition-all ${
              isSaving
                ? 'bg-slate-400 cursor-not-allowed opacity-80'
                : 'bg-[#1d4ed8] hover:bg-blue-700 cursor-pointer'
            }`}
          >
            {isSaving ? (
              <RotateCcw className="w-4 h-4 shrink-0 animate-spin" />
            ) : (
              <Printer className="w-4 h-4 shrink-0" />
            )}
            <span>{isSaving ? 'Saving...' : 'Save & Print Memo'}</span>
          </button>
        </div>

        {/* Right Summary Totals */}
        <div className="grid grid-cols-2 sm:grid-cols-5 lg:flex items-center gap-2 sm:gap-2.5 text-xs font-black text-slate-800 w-full lg:w-auto">
          <div className="flex items-center justify-between space-x-2 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200">
            <span className="text-slate-500 uppercase text-[10px] tracking-wider font-extrabold">TOTAL PKG</span>
            <span className="text-slate-900 font-black text-sm">{summary.pkg}</span>
          </div>

          <div className="flex items-center justify-between space-x-2 bg-amber-50 px-3 py-2 rounded-xl border border-amber-200 text-amber-900">
            <span className="text-amber-700 uppercase text-[10px] tracking-wider font-extrabold">TO PAY</span>
            <span className="font-black text-sm">{summary.toPay.toFixed(2)}</span>
          </div>

          <div className="flex items-center justify-between space-x-2 bg-sky-50 px-3 py-2 rounded-xl border border-sky-200 text-sky-900">
            <span className="text-sky-700 uppercase text-[10px] tracking-wider font-extrabold">T.B.B.</span>
            <span className="font-black text-sm">{summary.tbb.toFixed(2)}</span>
          </div>

          <div className="flex items-center justify-between space-x-2 bg-emerald-50 px-3 py-2 rounded-xl border border-emerald-200 text-emerald-900">
            <span className="text-emerald-700 uppercase text-[10px] tracking-wider font-extrabold">PAID</span>
            <span className="font-black text-sm">{summary.paid.toFixed(2)}</span>
          </div>

          <div className="flex items-center justify-between space-x-2 bg-purple-50 px-3 py-2 rounded-xl border border-purple-200 text-purple-900">
            <span className="text-purple-700 uppercase text-[10px] tracking-wider font-extrabold">CROSSING</span>
            <span className="font-black text-sm">{summary.crossingFreight.toFixed(2)}</span>
          </div>
        </div>
      </div>

      {/* Quick Add Master Modal */}
      <Modal
        isOpen={quickAddModal.isOpen}
        onClose={() => setQuickAddModal({ isOpen: false, category: '', title: '', targetField: '', isHeader: true })}
        title={quickAddModal.title}
      >
        <form onSubmit={handleSaveQuickAdd} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1.5">
              Enter Name / Number: *
            </label>
            <input
              type="text"
              autoFocus
              required
              value={quickAddValue}
              onChange={(e) => setQuickAddValue(e.target.value)}
              placeholder="Type here..."
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-[#1d4ed8] outline-none"
            />
          </div>
          <div className="flex justify-end space-x-2">
            <button
              type="button"
              onClick={() => setQuickAddModal({ isOpen: false, category: '', title: '', targetField: '', isHeader: true })}
              className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 rounded-xl hover:bg-slate-200 cursor-pointer transition-all"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-bold text-white bg-[#1d4ed8] rounded-xl hover:bg-blue-700 shadow-xs cursor-pointer transition-all"
            >
              Add &amp; Select
            </button>
          </div>
        </form>
      </Modal>

      {/* DRAFT VAULT & MANIFEST HISTORY MODAL */}
      <DraftVaultModal
        isOpen={isVaultOpen}
        onClose={() => setIsVaultOpen(false)}
        type="cross_outward"
        onRestoreDraft={(entry) => {
          hasSavedRef.current = false;
          if (entry.headerData) {
            setHeaderData((prev) => ({
              ...prev,
              ...entry.headerData,
            }));
          }
          if (entry.stagedItems) {
            setLrItems(entry.stagedItems);
            setEditingIndex(null);
            setItemForm((prev) => ({
              ...prev,
              srNo: entry.stagedItems.length + 1,
              ctTo: prev.ctTo || entry.headerData?.toStation || '',
              fromStation: prev.fromStation || entry.headerData?.fromStation || '',
            }));
          }
          setRestoredBanner({
            count: entry.stagedItems?.length || 0,
            savedAt: entry.savedAt,
            vehicleNo: entry.headerData?.vehicleNo || '',
          });
        }}
      />
    </div>
  );
};
