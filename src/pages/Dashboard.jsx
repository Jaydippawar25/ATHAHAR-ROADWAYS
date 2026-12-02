import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowDownLeft,
  PackageCheck,
  ArrowUpRight,
  PlusCircle,
  Search,
  X,
  Printer,
  Eye,
  CheckCircle2,
  RotateCw,
  Building2,
  Route,
  Wallet,
  Truck,
  User,
  Clock,
  MapPin,
  FileText,
  Layers,
  ExternalLink,
  AlertCircle,
  Calendar,
  Send,
  Phone,
  MessageSquare,
  Scale,
  Gauge,
  Compass,
  ChevronRight,
  MoreVertical,
  ChevronDown,
  ChevronUp,
  Navigation,
  Pencil,
  FileSpreadsheet,
  Shuffle,
} from 'lucide-react';
import { formatDate } from '../utils/dateUtils';
import { formatCurrency, compareDescendingDocNo, parseNumericCode } from '../utils/numberUtils';
import { printRecordDetails, exportToExcel } from '../services/exportService';
import { Modal } from '../components/common/Modal';
import { StatusBadge } from '../components/common/StatusBadge';

export const Dashboard = () => {
  const {
    inwards,
    inwardItems,
    pendingStock,
    outwards,
    outwardItems,
    masters,
    cachedDashboardStats,
  } = useApp();
  const navigate = useNavigate();

  // Search & Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStation, setSelectedStation] = useState('ALL');
  const [selectedTransporter, setSelectedTransporter] = useState('ALL');
  const [selectedDateFilter, setSelectedDateFilter] = useState('all');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('all');
  const [stockTab, setStockTab] = useState('all'); // 'all' | 'priority' | 'heavy'
  const [selectedStockIds, setSelectedStockIds] = useState([]);
  const [viewingItem, setViewingItem] = useState(null);
  const [viewingReceipt, setViewingReceipt] = useState(null); // { type: 'inward' | 'outward' | 'stock_out', data: record }
  const [searchActiveTab, setSearchActiveTab] = useState('all'); // 'all' | 'lrs' | 'inwards' | 'outwards'
  const searchInputRef = useRef(null);

  const handleResetFilters = () => {
    setSearchTerm('');
    setSelectedStation('ALL');
    setSelectedTransporter('ALL');
    setSelectedDateFilter('all');
    setSelectedStatusFilter('all');
    setSearchActiveTab('all');
  };

  // Keyboard shortcuts (Alt+N, Alt+O, Ctrl+K / Cmd+K)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        navigate('/inward/new');
      } else if (e.altKey && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault();
        navigate('/outward/new');
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate]);

  // Instant Smart In-Memory Cached KPIs (Zero multi-pass re-calculations on route navigation)
  const {
    totalInwardCount,
    totalInwardPackages,
    totalPendingCount,
    totalPendingPackages,
    totalDispatchedCount,
    totalDispatchedPackages,
    totalToPayPending,
    pendingStockToPayCount,
    dispatchRate,
  } = cachedDashboardStats;

  const query = searchTerm.trim().toLowerCase();

  // Unified Master List of ALL LR Entries across Inward, Godown Pending Stock, Outward & Cross Stock-Out
  // Only built on demand when searching or viewing an item, using O(N+M) Map lookups
  const combinedLREntries = useMemo(() => {
    if (!query && !viewingItem) return [];

    const inwardsById = new Map();
    for (const inw of inwards || []) {
      if (!inw) continue;
      if (inw.id) inwardsById.set(String(inw.id), inw);
      if (inw.inwardNo) inwardsById.set(String(inw.inwardNo), inw);
    }

    const outwardsById = new Map();
    for (const out of outwards || []) {
      if (!out) continue;
      if (out.id) outwardsById.set(String(out.id), out);
      if (out.outwardNo) outwardsById.set(String(out.outwardNo), out);
    }

    const allLREntriesMap = new Map();
    const inwardKeysByLR = new Map();
    const inwardKeysById = new Map();

    // 1. Inward Items
    (inwardItems || []).forEach((item, index) => {
      const parentInw =
        (item.inwardId && inwardsById.get(String(item.inwardId))) ||
        (item.inwardNo && inwardsById.get(String(item.inwardNo)));
      const itemKey = item.id ? String(item.id) : `inw-item-${item.inwardNo || 'inw'}-${item.lrNo}-${index}`;
      const inwTrans = item.inwardTransporterName || item.transporterName || parentInw?.transporterName || '-';
      const inwStation = item.inwardFromStation || item.from || item.fromStation || parentInw?.from || parentInw?.fromStation || '-';
      const inwVeh = item.inwardVehicleNo || item.vehicleNo || parentInw?.vehicleNo || '-';
      const inwDrv = item.inwardDriverName || item.driverName || parentInw?.driverName || '-';
      const inwOwner = item.inwardOwnerName || item.ownerName || parentInw?.ownerName || '-';

      allLREntriesMap.set(itemKey, {
        ...item,
        transporterName: inwTrans,
        inwardTransporterName: inwTrans,
        fromStation: inwStation,
        inwardFromStation: inwStation,
        inwardVehicleNo: inwVeh,
        inwardDriverName: inwDrv,
        inwardOwnerName: inwOwner,
        memoNo: item.memoNo || parentInw?.memoNo || '-',
        inwardDate: item.date || item.inwardDate || parentInw?.date || '-',
        inwardNo: item.inwardNo || parentInw?.inwardNo || '-',
        outwardDate: item.outwardDate || '-',
        outwardNo: item.outwardNo || '-',
        outwardVehicleNo: '-',
        outwardDriverName: '-',
        deliveryPersonName: item.deliveryPersonName || '-',
        status: item.status || 'PENDING',
        recordCategory: 'inward_item',
      });

      if (item.id) inwardKeysById.set(String(item.id), itemKey);
      const cleanLR = String(item.lrNo ?? '').trim().toLowerCase();
      if (cleanLR) {
        if (!inwardKeysByLR.has(cleanLR)) inwardKeysByLR.set(cleanLR, []);
        inwardKeysByLR.get(cleanLR).push(itemKey);
      }
    });

    // 2. Outward Items (both standard godown dispatches and cross stock-out)
    // Pre-deduplicate outward items by (outwardNo + lrNo) to ensure zero double-counting,
    // preserving inward linkage if available
    const outwardByDispatchMap = new Map();
    for (const item of outwardItems || []) {
      if (!item) continue;
      const outKey = String(item.outwardNo || item.outwardId || '').trim().toLowerCase();
      const lrKey = String(item.lrNo ?? '').trim().toLowerCase();
      const key = `${outKey}__${lrKey}`;

      if (!outwardByDispatchMap.has(key)) {
        outwardByDispatchMap.set(key, item);
      } else {
        const existing = outwardByDispatchMap.get(key);
        const existingHasInward = Boolean(existing.inwardItemId || (existing.inwardNo && existing.inwardNo !== '-'));
        const currentHasInward = Boolean(item.inwardItemId || (item.inwardNo && item.inwardNo !== '-'));
        if (!existingHasInward && currentHasInward) {
          outwardByDispatchMap.set(key, { ...existing, ...item });
        }
      }
    }
    const uniqueOutwardItems = Array.from(outwardByDispatchMap.values());

    uniqueOutwardItems.forEach((item, index) => {
      const parentOut =
        (item.outwardId && outwardsById.get(String(item.outwardId))) ||
        (item.outwardNo && outwardsById.get(String(item.outwardNo)));
      const isStockOut = Boolean(
        item.isCrossOutward ||
        parentOut?.isCrossOutward ||
        String(item.outwardNo || parentOut?.outwardNo || '').toUpperCase().startsWith('STOCK-OUT')
      );

      if (isStockOut) {
        // Cross Stock Out is a manual direct dispatch
        allLREntriesMap.set(`stockout-${item.id || index}`, {
          ...item,
          transporterName: item.transporterName || parentOut?.transporterName || '-',
          fromStation: item.from || parentOut?.from || '-',
          toStation: item.toStation || parentOut?.toStation || item.ctTo || '-',
          crossingFreight: Number(item.crossingFreight) || 0,
          inwardVehicleNo: '-',
          inwardDriverName: '-',
          memoNo: item.memoNo || parentOut?.memoNo || '-',
          inwardDate: '-',
          inwardNo: '-',
          outwardDate: item.outwardDate || item.date || parentOut?.date || '-',
          outwardNo: item.outwardNo || parentOut?.outwardNo || '-',
          outwardVehicleNo: item.vehicleNo || parentOut?.vehicleNo || '-',
          outwardDriverName: item.driverName || parentOut?.driverName || '-',
          ownerName: item.ownerName || parentOut?.ownerName || '-',
          deliveryPersonName: item.deliveryPersonName || parentOut?.deliveryPersonName || '-',
          status: 'DISPATCHED',
          recordCategory: 'stock_out_item',
        });
      } else {
        // Standard Outward delivered from Godown pending stock
        // Instant O(1) indexed lookup instead of 5-million nested scan
        let inwKey = null;
        if (item.inwardItemId && inwardKeysById.has(String(item.inwardItemId))) {
          inwKey = inwardKeysById.get(String(item.inwardItemId));
        } else {
          const cleanLR = String(item.lrNo ?? '').trim().toLowerCase();
          const candidateKeys = inwardKeysByLR.get(cleanLR) || [];
          for (const k of candidateKeys) {
            const val = allLREntriesMap.get(k);
            if (!val || val.recordCategory !== 'inward_item') continue;

            const outMatch = val.outwardNo && item.outwardNo &&
              String(val.outwardNo).trim().toLowerCase() === String(item.outwardNo).trim().toLowerCase();
            if (outMatch) { inwKey = k; break; }

            const hasDifferentOutwardNo = val.outwardNo && item.outwardNo &&
              val.outwardNo !== '-' && item.outwardNo !== '-' &&
              String(val.outwardNo).trim().toLowerCase() !== String(item.outwardNo).trim().toLowerCase();
            if (hasDifferentOutwardNo) continue;

            if (val.status === 'DELIVERED' && (!val.outwardNo || val.outwardNo === '-')) {
              const transMatch = !item.transporterName || !val.transporterName ||
                String(item.transporterName).trim().toLowerCase() === String(val.transporterName).trim().toLowerCase();
              if (transMatch) { inwKey = k; break; }
            }
          }
        }

        if (inwKey) {
          const existing = allLREntriesMap.get(inwKey);
          const inwVeh = existing.inwardVehicleNo && existing.inwardVehicleNo !== '-' ? existing.inwardVehicleNo : (existing.vehicleNo || '-');
          const inwDrv = existing.inwardDriverName && existing.inwardDriverName !== '-' ? existing.inwardDriverName : (existing.driverName || '-');
          const inwOwner = existing.inwardOwnerName && existing.inwardOwnerName !== '-' ? existing.inwardOwnerName : (existing.ownerName || '-');
          const inwTrans = existing.inwardTransporterName || existing.transporterName || '-';

          const outVeh = parentOut?.vehicleNo || item.outwardVehicleNo || item.vehicleNo || existing.outwardVehicleNo || '-';
          const outDrv = parentOut?.driverName || item.outwardDriverName || item.driverName || existing.outwardDriverName || '-';
          const outTrans = parentOut?.transporterName || item.outwardTransporterName || item.transporterName || inwTrans;
          const outDelPerson = parentOut?.deliveryPersonName || item.deliveryPersonName || existing.deliveryPersonName || '-';
          const outFrom = parentOut?.from || parentOut?.fromStation || item.outwardFromStation || item.from || existing.from || '-';

          allLREntriesMap.set(inwKey, {
            ...existing,
            ...item,
            transporterName: outTrans,
            outwardTransporterName: parentOut?.transporterName || item.outwardTransporterName || item.transporterName || '-',
            inwardTransporterName: inwTrans,
            inwardDate: existing.inwardDate || item.inwardDate || item.date || '-',
            inwardNo: existing.inwardNo && existing.inwardNo !== '-' ? existing.inwardNo : (item.inwardNo || '-'),
            inwardVehicleNo: inwVeh,
            inwardDriverName: inwDrv,
            inwardOwnerName: inwOwner,
            outwardDate: item.outwardDate || item.date || parentOut?.date || existing.outwardDate || '-',
            outwardNo: item.outwardNo || parentOut?.outwardNo || existing.outwardNo || '-',
            outwardVehicleNo: outVeh,
            outwardDriverName: outDrv,
            vehicleNo: outVeh !== '-' ? outVeh : inwVeh,
            driverName: outDrv !== '-' ? outDrv : inwDrv,
            ownerName: inwOwner,
            deliveryPersonName: outDelPerson,
            from: outFrom,
            fromStation: outFrom,
            status: 'DELIVERED',
            recordCategory: 'outward_item',
          });
        } else {
          const outVeh = parentOut?.vehicleNo || item.outwardVehicleNo || item.vehicleNo || '-';
          const outDrv = parentOut?.driverName || item.outwardDriverName || item.driverName || '-';
          const outTrans = parentOut?.transporterName || item.outwardTransporterName || item.transporterName || '-';
          const outDelPerson = parentOut?.deliveryPersonName || item.deliveryPersonName || '-';
          const outFrom = parentOut?.from || parentOut?.fromStation || item.outwardFromStation || item.from || '-';

          allLREntriesMap.set(`outward-${item.id || index}`, {
            ...item,
            transporterName: outTrans,
            outwardTransporterName: outTrans,
            fromStation: outFrom,
            from: outFrom,
            inwardVehicleNo: '-',
            inwardDriverName: '-',
            inwardOwnerName: '-',
            memoNo: item.memoNo || parentOut?.memoNo || '-',
            inwardDate: '-',
            inwardNo: '-',
            outwardDate: item.outwardDate || item.date || parentOut?.date || '-',
            outwardNo: item.outwardNo || parentOut?.outwardNo || '-',
            outwardVehicleNo: outVeh,
            outwardDriverName: outDrv,
            vehicleNo: outVeh,
            driverName: outDrv,
            ownerName: '-',
            deliveryPersonName: outDelPerson,
            status: 'DELIVERED',
            recordCategory: 'outward_item',
          });
        }
      }
    });

    return Array.from(allLREntriesMap.values()).sort((a, b) => {
      const docA = a.inwardNo && a.inwardNo !== '-' ? a.inwardNo : (a.outwardNo && a.outwardNo !== '-' ? a.outwardNo : '');
      const docB = b.inwardNo && b.inwardNo !== '-' ? b.inwardNo : (b.outwardNo && b.outwardNo !== '-' ? b.outwardNo : '');
      const docCmp = compareDescendingDocNo(docA, docB, a.inwardDate || a.date, b.inwardDate || b.date, a.id, b.id);
      if (docCmp !== 0) return docCmp;
      return parseNumericCode(b.lrNo) - parseNumericCode(a.lrNo);
    });
  }, [inwardItems, inwards, outwardItems, outwards, query, viewingItem]);

  // Auto-switch search tab based on search query prefix
  useEffect(() => {
    if (!query) {
      setSearchActiveTab('all');
    } else if (query.startsWith('inw')) {
      setSearchActiveTab('inwards');
    } else if (query.startsWith('out') || query.startsWith('stock')) {
      setSearchActiveTab('outwards');
    }
  }, [query]);

  // Enriched Inwards list with live child items metadata for instant master search (O(N+M) via Map)
  const enrichedInwardsList = useMemo(() => {
    if (!query) return [];
    const itemsByInward = new Map();
    for (const item of inwardItems || []) {
      if (!item) continue;
      if (item.inwardId) {
        const k = String(item.inwardId);
        if (!itemsByInward.has(k)) itemsByInward.set(k, []);
        itemsByInward.get(k).push(item);
      }
      if (item.inwardNo) {
        const k = String(item.inwardNo);
        if (k !== String(item.inwardId || '')) {
          if (!itemsByInward.has(k)) itemsByInward.set(k, []);
          itemsByInward.get(k).push(item);
        }
      }
    }

    return (inwards || []).map((inw) => {
      const items =
        (inw.id && itemsByInward.get(String(inw.id))) ||
        (inw.inwardNo && itemsByInward.get(String(inw.inwardNo))) ||
        [];
      const consignors = Array.from(new Set(items.map((i) => i.consignorName).filter(Boolean))).join(', ');
      const consignees = Array.from(new Set(items.map((i) => i.consigneeName).filter(Boolean))).join(', ');
      const totalQty = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.pkg) || 0), 0) : (Number(inw.totalQty) || 0);
      const totalToPay = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.toPayAmount) || 0), 0) : (Number(inw.totalToPay) || 0);
      const totalTbb = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.tbbAmount) || 0), 0) : (Number(inw.totalTbb) || 0);
      const totalPaid = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.paidAmount) || 0), 0) : (Number(inw.totalPaid) || 0);
      const totalFreight = totalToPay + totalTbb + totalPaid;

      return {
        ...inw,
        itemsCount: items.length,
        consignorName: consignors || inw.consignorName || '-',
        consigneeName: consignees || inw.consigneeName || '-',
        totalQty,
        totalToPay,
        totalTbb,
        totalPaid,
        totalFreight,
        itemLrs: items.map((i) => String(i.lrNo || '').toLowerCase()),
      };
    }).sort((a, b) => compareDescendingDocNo(a.inwardNo, b.inwardNo, a.date, b.date, a.id, b.id));
  }, [inwards, inwardItems, query]);

  // Matched Inward Receipts for Master Search
  const matchedInwards = useMemo(() => {
    if (!query) return [];
    return enrichedInwardsList
      .filter((inw) => {
        const inwNo = String(inw.inwardNo || '').toLowerCase();
        const veh = String(inw.vehicleNo || '').toLowerCase();
        const memo = String(inw.memoNo || '').toLowerCase();
        const trans = String(inw.transporterName || '').toLowerCase();
        const fromSt = String(inw.from || '').toLowerCase();
        const driver = String(inw.driverName || '').toLowerCase();
        const owner = String(inw.ownerName || '').toLowerCase();
        const cnor = String(inw.consignorName || '').toLowerCase();
        const cnee = String(inw.consigneeName || '').toLowerCase();

        const matches =
          inwNo.includes(query) ||
          veh.includes(query) ||
          memo.includes(query) ||
          trans.includes(query) ||
          fromSt.includes(query) ||
          driver.includes(query) ||
          owner.includes(query) ||
          cnor.includes(query) ||
          cnee.includes(query) ||
          (inw.itemLrs && inw.itemLrs.some((lr) => lr.includes(query)));

        if (!matches) return false;

        // If the query is targeted to this inward receipt number, do not block with conflicting station dropdown
        const isTargetedSearch = inwNo.includes(query);
        if (!isTargetedSearch) {
          if (selectedStation !== 'ALL') {
            const st = String(inw.from || '').toUpperCase();
            if (!st.includes(selectedStation.toUpperCase())) return false;
          }
          if (selectedTransporter !== 'ALL') {
            const tr = String(inw.transporterName || '').toUpperCase();
            if (!tr.includes(selectedTransporter.toUpperCase())) return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        const aExact = String(a.inwardNo || '').trim().toLowerCase() === query;
        const bExact = String(b.inwardNo || '').trim().toLowerCase() === query;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;

        const aStarts = String(a.inwardNo || '').trim().toLowerCase().startsWith(query);
        const bStarts = String(b.inwardNo || '').trim().toLowerCase().startsWith(query);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;

        return 0;
      });
  }, [enrichedInwardsList, query, selectedStation, selectedTransporter]);

  // Enriched Outwards list with live child items metadata for instant master search (O(N+M) via Map)
  const enrichedOutwardsList = useMemo(() => {
    if (!query) return [];
    const itemsByOutward = new Map();
    for (const item of outwardItems || []) {
      if (!item) continue;
      if (item.outwardId) {
        const k = String(item.outwardId);
        if (!itemsByOutward.has(k)) itemsByOutward.set(k, []);
        itemsByOutward.get(k).push(item);
      }
      if (item.outwardNo) {
        const k = String(item.outwardNo);
        if (k !== String(item.outwardId || '')) {
          if (!itemsByOutward.has(k)) itemsByOutward.set(k, []);
          itemsByOutward.get(k).push(item);
        }
      }
    }

    return (outwards || []).map((out) => {
      const items =
        (out.id && itemsByOutward.get(String(out.id))) ||
        (out.outwardNo && itemsByOutward.get(String(out.outwardNo))) ||
        [];
      const consignors = Array.from(new Set(items.map((i) => i.consignorName).filter(Boolean))).join(', ');
      const consignees = Array.from(new Set(items.map((i) => i.consigneeName).filter(Boolean))).join(', ');
      const totalQty = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.pkg) || 0), 0) : (Number(out.totalQty) || 0);
      const totalToPay = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.toPayAmount) || 0), 0) : (Number(out.totalToPay) || 0);
      const totalTbb = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.tbbAmount) || 0), 0) : (Number(out.totalTbb) || 0);
      const totalPaid = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.paidAmount) || 0), 0) : (Number(out.totalPaid) || 0);
      const totalCrossingFreight = items.length > 0 ? items.reduce((acc, curr) => acc + (Number(curr.crossingFreight) || 0), 0) : (Number(out.totalCrossingFreight) || 0);
      const totalFreight = totalToPay + totalTbb + totalPaid + totalCrossingFreight;
      const isStockOut = Boolean(out.isCrossOutward || String(out.outwardNo || '').toUpperCase().startsWith('STOCK-OUT'));
      const outwardTransporter = out.transporterName || out.outwardTransporterName || items.find(i => i.outwardTransporterName)?.outwardTransporterName || items.find(i => i.transporterName)?.transporterName || '-';
      const outwardStation = out.from || out.station || out.fromStation || out.outwardFromStation || items.find(i => i.outwardFromStation)?.outwardFromStation || items.find(i => i.from)?.from || '-';
      const outwardToStation = out.toStation || items.find(i => i.toStation)?.toStation || items.find(i => i.ctTo)?.ctTo || '';
      const outwardDelPerson = out.deliveryPersonName || items.find(i => i.deliveryPersonName)?.deliveryPersonName || '-';
      const outwardDriver = out.driverName || out.outwardDriverName || items.find(i => i.driverName)?.driverName || '-';
      const outwardVeh = out.vehicleNo || out.outwardVehicleNo || items.find(i => i.vehicleNo)?.vehicleNo || '-';

      return {
        ...out,
        transporterName: outwardTransporter,
        from: outwardStation,
        station: outwardStation,
        fromStation: outwardStation,
        toStation: outwardToStation,
        vehicleNo: outwardVeh,
        driverName: outwardDriver,
        deliveryPersonName: outwardDelPerson,
        ownerName: isStockOut ? (out.ownerName || '') : '',
        memoNo: isStockOut ? (out.memoNo || '') : '',
        isStockOut,
        itemsCount: items.length,
        consignorName: consignors || out.consignorName || '-',
        consigneeName: consignees || out.consigneeName || '-',
        totalQty,
        totalToPay,
        totalTbb,
        totalPaid,
        totalCrossingFreight,
        totalFreight,
        itemLrs: items.map((i) => String(i.lrNo || '').toLowerCase()),
      };
    }).sort((a, b) => compareDescendingDocNo(a.outwardNo, b.outwardNo, a.date, b.date, a.id, b.id));
  }, [outwards, outwardItems, query]);

  // Matched Outward & Stock-Out Receipts for Master Search
  const matchedOutwards = useMemo(() => {
    if (!query) return [];
    return enrichedOutwardsList
      .filter((out) => {
        const outNo = String(out.outwardNo || '').toLowerCase();
        const veh = String(out.vehicleNo || '').toLowerCase();
        const memo = String(out.memoNo || '').toLowerCase();
        const trans = String(out.transporterName || '').toLowerCase();
        const fromSt = String(out.from || out.station || '').toLowerCase();
        const driver = String(out.driverName || '').toLowerCase();
        const agent = String(out.deliveryPersonName || '').toLowerCase();
        const owner = String(out.ownerName || '').toLowerCase();
        const cnor = String(out.consignorName || '').toLowerCase();
        const cnee = String(out.consigneeName || '').toLowerCase();

        const matches =
          outNo.includes(query) ||
          veh.includes(query) ||
          memo.includes(query) ||
          trans.includes(query) ||
          fromSt.includes(query) ||
          driver.includes(query) ||
          agent.includes(query) ||
          owner.includes(query) ||
          cnor.includes(query) ||
          cnee.includes(query) ||
          (out.itemLrs && out.itemLrs.some((lr) => lr.includes(query)));

        if (!matches) return false;

        const isTargetedSearch = outNo.includes(query);
        if (!isTargetedSearch) {
          if (selectedStation !== 'ALL') {
            const st = String(out.from || out.station || '').toUpperCase();
            if (!st.includes(selectedStation.toUpperCase())) return false;
          }
          if (selectedTransporter !== 'ALL') {
            const tr = String(out.transporterName || '').toUpperCase();
            if (!tr.includes(selectedTransporter.toUpperCase())) return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        const aExact = String(a.outwardNo || '').trim().toLowerCase() === query;
        const bExact = String(b.outwardNo || '').trim().toLowerCase() === query;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;

        const aStarts = String(a.outwardNo || '').trim().toLowerCase().startsWith(query);
        const bStarts = String(b.outwardNo || '').trim().toLowerCase().startsWith(query);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;

        return 0;
      });
  }, [enrichedOutwardsList, query, selectedStation, selectedTransporter]);

  // Universal LR Search: Searches ANY LR across Inward, Godown Pending Stock, Outward & Cross Stock-Out
  const matchedAllLRs = useMemo(() => {
    if (!query) return [];
    return combinedLREntries
      .filter((item) => {
        const lr = String(item.lrNo ?? '').toLowerCase();
        const inw = String(item.inwardNo ?? '').toLowerCase();
        const out = String(item.outwardNo ?? '').toLowerCase();
        const cnee = String(item.consigneeName ?? '').toLowerCase();
        const cnor = String(item.consignorName ?? '').toLowerCase();
        const dest = String(item.ctTo ?? '').toLowerCase();
        const memo = String(item.memoNo ?? '').toLowerCase();
        const inv = String(item.invoiceNo ?? '').toLowerCase();
        const inwVeh = String(item.inwardVehicleNo ?? '').toLowerCase();
        const outVeh = String(item.outwardVehicleNo ?? '').toLowerCase();
        const veh = String(item.vehicleNo ?? '').toLowerCase();
        const deliv = String(item.deliveryPersonName ?? '').toLowerCase();
        const drv = String(item.driverName ?? '').toLowerCase();
        const trans = String(item.transporterName ?? '').toLowerCase();

        // Query match across all fields
        const match =
          lr.includes(query) ||
          inw.includes(query) ||
          out.includes(query) ||
          cnee.includes(query) ||
          cnor.includes(query) ||
          dest.includes(query) ||
          memo.includes(query) ||
          inv.includes(query) ||
          inwVeh.includes(query) ||
          outVeh.includes(query) ||
          veh.includes(query) ||
          deliv.includes(query) ||
          drv.includes(query) ||
          trans.includes(query);

        if (!match) return false;

        // If the query directly targets this LR or receipt number, do not block with conflicting dropdown filters
        const isTargetedLr = lr === query || lr.startsWith(query) || inw === query || out === query;
        if (!isTargetedLr) {
          // Station filter
          if (selectedStation !== 'ALL') {
            const itemStation = String(item.ctTo || item.fromStation || item.from || '').toUpperCase();
            if (!itemStation.includes(selectedStation.toUpperCase())) return false;
          }

          // Transporter filter
          if (selectedTransporter !== 'ALL') {
            const itemTrans = String(item.transporterName || '').toUpperCase();
            if (!itemTrans.includes(selectedTransporter.toUpperCase())) return false;
          }
        }

        // Status filter
        if (selectedStatusFilter === 'pending' && item.status !== 'PENDING') return false;
        if (selectedStatusFilter === 'dispatched' && item.status === 'PENDING') return false;

        return true;
      })
      .sort((a, b) => {
        // 1. Exact LR match placed first (Rank 1)
        const aExact = String(a.lrNo ?? '').trim().toLowerCase() === query;
        const bExact = String(b.lrNo ?? '').trim().toLowerCase() === query;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;

        // 2. Starts with LR match second (Rank 2)
        const aStarts = String(a.lrNo ?? '').trim().toLowerCase().startsWith(query);
        const bStarts = String(b.lrNo ?? '').trim().toLowerCase().startsWith(query);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;

        // 3. Exact inward/outward match third (Rank 3)
        const aInw = String(a.inwardNo ?? '').trim().toLowerCase() === query;
        const bInw = String(b.inwardNo ?? '').trim().toLowerCase() === query;
        if (aInw && !bInw) return -1;
        if (!aInw && bInw) return 1;

        const aOut = String(a.outwardNo ?? '').trim().toLowerCase() === query;
        const bOut = String(b.outwardNo ?? '').trim().toLowerCase() === query;
        if (aOut && !bOut) return -1;
        if (!aOut && bOut) return 1;

        return 0;
      });
  }, [combinedLREntries, query, selectedStation, selectedTransporter, selectedStatusFilter]);

  // Combined total count of matches across LR consignments, Inward receipts, and Outward dispatches
  const totalMatches = matchedAllLRs.length + matchedInwards.length + matchedOutwards.length;

  // Enriched Viewing Item resolving full consignment tracking lifecycle
  const enrichedViewingItem = useMemo(() => {
    if (!viewingItem) return null;
    const found = combinedLREntries.find(
      (e) =>
        (e.id && e.id === viewingItem.id) ||
        (e.lrNo && String(e.lrNo).trim().toLowerCase() === String(viewingItem.lrNo).trim().toLowerCase())
    );
    return found ? { ...viewingItem, ...found } : viewingItem;
  }, [viewingItem, combinedLREntries]);

  // Filtered Pending Stock
  const filteredPending = useMemo(() => {
    return pendingStock.filter((item) => {
      // Query filter
      if (query) {
        const match =
          String(item.lrNo ?? '').toLowerCase().includes(query) ||
          String(item.inwardNo ?? '').toLowerCase().includes(query) ||
          String(item.consigneeName ?? '').toLowerCase().includes(query) ||
          String(item.consignorName ?? '').toLowerCase().includes(query) ||
          String(item.ctTo ?? '').toLowerCase().includes(query) ||
          String(item.memoNo ?? '').toLowerCase().includes(query) ||
          String(item.vehicleNo ?? '').toLowerCase().includes(query);
        if (!match) return false;
      }
      // Station filter
      if (selectedStation !== 'ALL') {
        const itemStation = String(item.ctTo || item.fromStation || '').toUpperCase();
        if (!itemStation.includes(selectedStation.toUpperCase())) return false;
      }
      // Transporter filter
      if (selectedTransporter !== 'ALL') {
        const itemTrans = String(item.transporterName || '').toUpperCase();
        if (!itemTrans.includes(selectedTransporter.toUpperCase())) return false;
      }
      // Tab filter (Priority / Heavy)
      if (stockTab === 'priority') {
        return Number(item.toPayAmount || 0) > 2000;
      }
      if (stockTab === 'heavy') {
        return Number(item.pkg || 0) >= 20;
      }
      return true;
    });
  }, [pendingStock, query, selectedStation, selectedTransporter, stockTab]);

  // Filtered Inwards
  const filteredInwards = useMemo(() => {
    if (!query) return inwards.slice(0, 5);
    return inwards
      .filter((inw) =>
        String(inw.inwardNo ?? '').toLowerCase().includes(query) ||
        String(inw.vehicleNo ?? '').toLowerCase().includes(query) ||
        String(inw.memoNo ?? '').toLowerCase().includes(query) ||
        String(inw.transporterName ?? '').toLowerCase().includes(query) ||
        String(inw.from ?? '').toLowerCase().includes(query) ||
        String(inw.consignorName ?? '').toLowerCase().includes(query) ||
        String(inw.consigneeName ?? '').toLowerCase().includes(query)
      )
      .slice(0, 5);
  }, [inwards, query]);

  // Checkbox management for pending stock
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedStockIds(filteredPending.map((i) => i.id));
    } else {
      setSelectedStockIds([]);
    }
  };

  const handleSelectRow = (id) => {
    setSelectedStockIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  const selectedPackagesCount = useMemo(() => {
    return pendingStock
      .filter((i) => selectedStockIds.includes(i.id))
      .reduce((sum, curr) => sum + (Number(curr.pkg) || 0), 0);
  }, [pendingStock, selectedStockIds]);

  const handleDispatchSelected = () => {
    if (selectedStockIds.length > 0) {
      const selectedItems = pendingStock.filter((i) => selectedStockIds.includes(i.id));
      navigate('/outward/new', { state: { prefillItems: selectedItems } });
    } else {
      navigate('/outward/new');
    }
  };

  const handlePrintLR = (item) => {
    const toPay = Number(item.toPayAmount) || 0;
    const tbb = Number(item.tbbAmount) || 0;
    const paid = Number(item.paidAmount) || 0;
    const totalFreight = toPay + tbb + paid;
    const status = String(item.status || 'PENDING').toUpperCase();

    printRecordDetails({
      title: `Consignment Lorry Receipt #${item.lrNo}`,
      fields: [
        { label: 'LR No.', value: item.lrNo },
        { label: 'Status', value: status },
        { label: 'Inward Date', value: item.inwardDate && item.inwardDate !== '-' ? formatDate(item.inwardDate) : '-' },
        { label: 'Inward No.', value: item.inwardNo || '-' },
        { label: 'Memo No.', value: item.memoNo || '-' },
        { label: 'Transporter', value: item.inwardTransporterName || item.transporterName || '-' },
        { label: 'Inward Vehicle', value: item.inwardVehicleNo && item.inwardVehicleNo !== '-' ? item.inwardVehicleNo : (item.vehicleNo || '-') },
        { label: 'Inward Driver', value: item.inwardDriverName && item.inwardDriverName !== '-' ? item.inwardDriverName : (item.driverName || '-') },
        ...(item.ownerName && item.ownerName !== '-' ? [{ label: 'Vehicle Owner', value: item.ownerName }] : []),
        { label: 'Destination', value: item.ctTo || '-' },
        { label: 'Consignor', value: item.consignorName || '-' },
        { label: 'Consignee', value: item.consigneeName || '-' },
        { label: 'Packages (PKG)', value: `${item.pkg} PKG` },
        { label: 'Invoice No.', value: item.invoiceNo || '-' },
        { label: 'Outward No.', value: item.outwardNo && item.outwardNo !== '-' ? item.outwardNo : 'Not Dispatched Yet' },
        { label: 'Outward Date', value: item.outwardDate && item.outwardDate !== '-' ? formatDate(item.outwardDate) : '-' },
        { label: 'Outward Transporter', value: item.outwardTransporterName || (item.recordCategory === 'outward_item' ? item.transporterName : '-') },
        { label: 'Delivery Vehicle', value: item.outwardVehicleNo && item.outwardVehicleNo !== '-' ? item.outwardVehicleNo : '-' },
        { label: 'Delivery Driver', value: item.outwardDriverName && item.outwardDriverName !== '-' ? item.outwardDriverName : '-' },
        { label: 'Delivery Person', value: item.deliveryPersonName && item.deliveryPersonName !== '-' ? item.deliveryPersonName : '-' },
        { label: 'To Pay Freight', value: formatCurrency(toPay) },
        { label: 'T.B.B. Freight', value: formatCurrency(tbb) },
        { label: 'Paid Freight', value: formatCurrency(paid) },
        { label: 'Total Freight', value: formatCurrency(totalFreight) },
      ],
      items: [item],
    });
  };

  const handlePrintInward = (inw) => {
    printRecordDetails({
      title: `Inward Memo #${inw.inwardNo}`,
      fields: [
        { label: 'Inward No.', value: inw.inwardNo },
        { label: 'Date', value: formatDate(inw.date) },
        { label: 'Transporter', value: inw.transporterName },
        { label: 'Vehicle No.', value: inw.vehicleNo },
        { label: 'Driver', value: inw.driverName },
        { label: 'From Station', value: inw.from },
        { label: 'Memo No.', value: inw.memoNo || '-' },
        { label: 'Total Packages', value: inw.totalQty },
      ],
      items: inwardItems.filter((i) => i.inwardId === inw.id || i.inwardNo === inw.inwardNo),
    });
  };

  const handleExportInwardLog = () => {
    const exportData = inwards.map((i) => ({
      'Inward No': i.inwardNo,
      Date: formatDate(i.date),
      Transporter: i.transporterName,
      Vehicle: i.vehicleNo,
      Driver: i.driverName,
      'From Station': i.from,
      'Memo No': i.memoNo || '-',
      'Total Qty': i.totalQty,
    }));
    exportToExcel(exportData, `Athahar_Recent_Inward_Log`);
  };

  const handlePrintOutward = (out) => {
    const isStockOut = Boolean(out.isCrossOutward || String(out.outwardNo || '').toUpperCase().startsWith('STOCK-OUT'));
    printRecordDetails({
      title: isStockOut ? `Stock-Out Memo #${out.outwardNo}` : `Outward Memo #${out.outwardNo}`,
      fields: [
        { label: isStockOut ? 'Stock-Out No.' : 'Outward No.', value: out.outwardNo },
        { label: 'Date', value: formatDate(out.date) },
        { label: 'Transporter', value: out.transporterName || '-' },
        { label: 'Origin Station', value: out.from || out.station || '-' },
        { label: 'Vehicle No.', value: out.vehicleNo || '-' },
        { label: 'Driver Name', value: out.driverName || '-' },
        { label: 'Delivery Person', value: out.deliveryPersonName || '-' },
        ...(isStockOut ? [{ label: 'Memo No.', value: out.memoNo || '-' }] : []),
        { label: 'Total Packages', value: `${out.totalQty || 0} Pkg` },
      ],
      showDeliveryPerson: true,
      items: outwardItems.filter((i) => i.outwardId === out.id || i.outwardNo === out.outwardNo),
    });
  };

  const handleEditInwardFromSearch = (inw) => {
    const items = inwardItems.filter((item) => item.inwardId === inw.id || item.inwardNo === inw.inwardNo);
    navigate('/inward', {
      state: {
        editInward: { ...inw, items },
        returnTab: 'inward_headers',
      },
    });
  };

  const handleEditOutwardFromSearch = (out) => {
    const items = outwardItems.filter((item) => item.outwardId === out.id || item.outwardNo === out.outwardNo);
    const isStockOut = Boolean(out.isCrossOutward || String(out.outwardNo || '').toUpperCase().startsWith('STOCK-OUT'));
    navigate(isStockOut ? '/cross-outward' : '/outward', {
      state: {
        editOutward: { ...out, items },
        returnTab: isStockOut ? 'stock_out_headers' : 'outward_headers',
      },
    });
  };

  const handleNavigateToAllEntries = (tab, queryVal) => {
    navigate('/all-entries', {
      state: {
        tab: tab,
        initialSearch: queryVal || searchTerm,
      },
    });
  };

  // Pseudo bay location allocator for logistics rack tag
  const getRackLocation = (index) => {
    const bays = ['Rack A-02', 'Rack B-01', 'Floor Bay 3', 'Rack C-04', 'Rack A-05', 'Bay D-12'];
    return bays[index % bays.length];
  };

  return (
    <div className="space-y-4 sm:space-y-5 max-w-full">
      {/* Hero Operational Hub Banner */}
      <div className="bg-gradient-to-r from-[#061944] via-[#102256] to-[#2D3661] rounded-2xl sm:rounded-3xl p-4 sm:p-6 text-white shadow-xl border border-blue-900/40 flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-5 relative overflow-hidden">
        {/* Top Brand Highway Accent Line */}
        <div className="h-1 highway-accent-line absolute top-0 left-0 right-0" />
        {/* Subtle background glow effect matching logo highway arch */}
        <div className="absolute right-0 top-0 w-96 h-96 bg-[#3956D4]/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute left-1/3 bottom-0 w-64 h-64 bg-[#2D3661]/40 rounded-full blur-2xl pointer-events-none" />

        <div className="space-y-2 sm:space-y-2.5 z-10">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span className="bg-white/10 text-blue-200 text-[9px] sm:text-[10px] font-black px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full uppercase tracking-wider sm:tracking-widest border border-[#3956D4]/30 backdrop-blur-xs flex items-center space-x-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>TERMINAL HUB &bull; SANGLI</span>
            </span>
            <span className="bg-[#3a200a]/80 text-[#f59e0b] border border-[#f59e0b]/40 text-[9px] sm:text-[10px] font-mono font-black px-2 py-0.5 rounded tracking-wider">
              GATE-01 ACTIVE
            </span>
          </div>

          <div className="flex items-center space-x-3 sm:space-x-4 pt-0.5 sm:pt-1">
            <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-xl sm:rounded-2xl bg-white p-1 sm:p-1.5 flex items-center justify-center shadow-2xl border-2 border-white/60 flex-shrink-0 ring-2 sm:ring-4 ring-[#3956D4]/20">
              <img src="/logo.png" alt="ATHAHAR ROADWAYS" className="w-full h-full object-contain" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xl sm:text-3xl font-black tracking-tight text-white uppercase truncate">
                ATHAHAR ROADWAYS
              </h2>
              <p className="text-[#FF8A00] text-[10px] sm:text-[11px] font-black tracking-wider sm:tracking-widest uppercase mt-0.5">
                SAFE &bull; ON TIME &bull; ALWAYS
              </p>
              <p className="text-blue-100/80 text-[10px] sm:text-xs font-mono tracking-tight mt-0.5 sm:mt-1 truncate sm:whitespace-normal">
                VAKHAR BHAG, SANGLI &bull; MOB: 9370229449 / 9850329449
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:space-x-3 w-full sm:w-auto flex-shrink-0 z-10 pt-1 sm:pt-0">
          <Link
            to="/inward/new"
            className="flex items-center justify-center space-x-1.5 sm:space-x-2 bg-gradient-to-r from-[#FF7A00] to-[#EA580C] hover:from-[#FF8A00] hover:to-[#C2410C] text-white font-black px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs shadow-lg shadow-orange-500/25 transition-all active:scale-[0.98] text-center"
          >
            <PlusCircle className="w-4 h-4 text-white flex-shrink-0" />
            <span>New Inward</span>
            <span className="hidden sm:inline bg-[#9A3412]/60 text-white text-[10px] font-mono font-bold px-1.5 py-0.5 rounded">
              Alt+N
            </span>
          </Link>
          <Link
            to="/outward/new"
            className="flex items-center justify-center space-x-1.5 sm:space-x-2 bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs shadow-md transition-all active:scale-[0.98] text-center"
          >
            <ArrowUpRight className="w-4 h-4 text-[#3956D4] flex-shrink-0" />
            <span>Outward</span>
            <span className="hidden sm:inline bg-white/15 text-white text-[10px] font-mono font-bold px-1.5 py-0.5 rounded">
              Alt+O
            </span>
          </Link>
        </div>
      </div>

      {/* Universal Search & Filter Toolbar */}
      <div className="bg-white p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3">
        {/* Search input with keyboard shortcut */}
        <div className="relative w-full md:flex-1 md:min-w-[260px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search LR No., Vehicle, Consignee..."
            className="w-full pl-9 pr-16 sm:pr-20 py-2 sm:py-2.5 bg-slate-50 hover:bg-slate-100/70 focus:bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-all shadow-inner"
          />
          <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center space-x-1">
            {searchTerm ? (
              <button
                onClick={() => setSearchTerm('')}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <span className="hidden sm:inline-block bg-white border border-slate-200 text-slate-400 text-[10px] font-mono px-1.5 py-0.5 rounded shadow-2xs">
                Ctrl+K
              </span>
            )}
          </div>
        </div>

        {/* Filter Dropdowns */}
        <div className="flex items-center gap-1.5 sm:gap-2 w-full md:w-auto overflow-x-auto no-scrollbar pb-0.5 md:pb-0">
          <select
            value={selectedStation}
            onChange={(e) => setSelectedStation(e.target.value)}
            className="px-2 sm:px-3 py-1.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer flex-1 md:flex-none"
          >
            <option value="ALL">All Stations</option>
            {masters.stations?.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={selectedTransporter}
            onChange={(e) => setSelectedTransporter(e.target.value)}
            className="px-2 sm:px-3 py-1.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer flex-1 md:flex-none max-w-[150px] truncate"
          >
            <option value="ALL">All Transporters</option>
            {masters.transporters?.map((t) => (
              <option key={t.id || t.name} value={t.name}>
                {t.name}
              </option>
            ))}
          </select>

          <select
            value={selectedDateFilter}
            onChange={(e) => setSelectedDateFilter(e.target.value)}
            className="px-2 sm:px-3 py-1.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer flex-1 md:flex-none"
          >
            <option value="all">All Dates</option>
            <option value="today">Today</option>
            <option value="week">This Week</option>
            <option value="month">This Month</option>
          </select>

          <select
            value={selectedStatusFilter}
            onChange={(e) => setSelectedStatusFilter(e.target.value)}
            className="px-2 sm:px-3 py-1.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer flex-1 md:flex-none"
          >
            <option value="all">Status: All</option>
            <option value="pending">Pending</option>
            <option value="dispatched">Dispatched</option>
          </select>

          <button
            onClick={() => {
              setSearchTerm('');
              setSelectedStation('ALL');
              setSelectedTransporter('ALL');
              setSelectedDateFilter('all');
              setSelectedStatusFilter('all');
            }}
            className="p-1.5 sm:p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg sm:rounded-xl transition-colors border border-slate-200 flex-shrink-0"
            title="Reset Filters"
          >
            <RotateCw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
        </div>
      </div>

      {/* Universal Multi-Category Master Search Results */}
      {query && (
        <div className="bg-white rounded-2xl border-2 border-[#3956D4]/40 shadow-lg overflow-hidden transition-all animate-fadeIn">
          {/* Header */}
          <div className="bg-gradient-to-r from-[#061944] to-[#2D3661] text-white p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center space-x-3">
              <div className="p-2 sm:p-2.5 bg-blue-500/20 rounded-xl border border-blue-400/30 flex-shrink-0">
                <Search className="w-4 h-4 sm:w-5 sm:h-5 text-blue-300" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-black text-xs sm:text-sm tracking-tight text-white">
                    Universal Master Search Results
                  </h3>
                  <span className="bg-blue-400/20 text-blue-200 border border-blue-400/30 text-[10px] sm:text-xs font-bold px-2 py-0.5 rounded-full">
                    Query: "{searchTerm}"
                  </span>
                </div>
                <p className="text-[10px] sm:text-[11px] text-blue-200/80 font-medium mt-0.5">
                  Universal search across LR Consignments, Inward Receipts, and Outward Dispatches
                </p>
              </div>
            </div>
            <div className="flex items-center space-x-2 self-end sm:self-auto flex-shrink-0">
              <button
                onClick={() => handleNavigateToAllEntries('all_lrs', searchTerm)}
                className="text-[11px] font-bold px-2.5 py-1 bg-white/10 hover:bg-white/20 rounded-lg text-white border border-white/15 transition-colors flex items-center space-x-1 cursor-pointer"
                title="Open in All Entries Register"
              >
                <span>All Entries Register</span>
                <ExternalLink className="w-3 h-3 ml-0.5" />
              </button>
              <span className="text-[11px] sm:text-xs font-bold px-2.5 py-1 bg-white/10 rounded-lg text-white border border-white/15">
                {totalMatches} {totalMatches === 1 ? 'Match' : 'Matches'} Found
              </span>
              <button
                onClick={() => setSearchTerm('')}
                className="p-1 sm:p-1.5 text-blue-200 hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                title="Clear Search Filter"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Category Tabs */}
          <div className="bg-slate-50 border-b border-slate-200 px-3.5 sm:px-4 py-2 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
            <button
              onClick={() => setSearchActiveTab('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer ${
                searchActiveTab === 'all'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <span>All Matches</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                  searchActiveTab === 'all' ? 'bg-blue-800 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {totalMatches}
              </span>
            </button>

            <button
              onClick={() => setSearchActiveTab('lrs')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer ${
                searchActiveTab === 'lrs'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>LR Consignments</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                  searchActiveTab === 'lrs' ? 'bg-blue-800 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {matchedAllLRs.length}
              </span>
            </button>

            <button
              onClick={() => setSearchActiveTab('inwards')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer ${
                searchActiveTab === 'inwards'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
              <span>Inward Receipts</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                  searchActiveTab === 'inwards' ? 'bg-blue-800 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {matchedInwards.length}
              </span>
            </button>

            <button
              onClick={() => setSearchActiveTab('outwards')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer ${
                searchActiveTab === 'outwards'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <ArrowUpRight className="w-3.5 h-3.5 text-purple-600" />
              <span>Outward Dispatches</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                  searchActiveTab === 'outwards' ? 'bg-blue-800 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {matchedOutwards.length}
              </span>
            </button>
          </div>

          {totalMatches === 0 ? (
            <div className="p-8 sm:p-12 text-center">
              <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-400">
                <Search className="w-6 h-6" />
              </div>
              <h4 className="font-black text-sm sm:text-base text-slate-800">
                No Record Found Matching "{searchTerm}"
              </h4>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                No LR consignment, Inward Receipt, or Outward Dispatch matches this query across all records. Try verifying the entry number or clearing the filter.
              </p>
              <div className="flex items-center justify-center gap-2 mt-4">
                <button
                  onClick={handleResetFilters}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition-all shadow-xs cursor-pointer"
                >
                  Clear All Filters &amp; Search
                </button>
                <button
                  onClick={() => handleNavigateToAllEntries('all_lrs', searchTerm)}
                  className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all cursor-pointer"
                >
                  Search in All Entries
                </button>
              </div>
            </div>
          ) : (
            <div className="p-3 sm:p-4 space-y-6">
              {/* 1. Inward Receipts Section */}
              {(searchActiveTab === 'all' || searchActiveTab === 'inwards') && (
                <div>
                  <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-200">
                    <div className="flex items-center space-x-2">
                      <div className="p-1.5 bg-emerald-50 text-emerald-700 rounded-lg">
                        <ArrowDownLeft className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="font-black text-xs sm:text-sm text-slate-800">
                          Inward Receipts ({matchedInwards.length})
                        </h4>
                        <p className="text-[10px] text-slate-400">
                          Arrival receipts matching inward number, vehicle, owner, memo, or child LRs
                        </p>
                      </div>
                    </div>
                    {matchedInwards.length > 0 && (
                      <button
                        onClick={() => handleNavigateToAllEntries('inward_headers', searchTerm)}
                        className="text-[11px] font-bold text-blue-600 hover:text-blue-800 flex items-center space-x-1 cursor-pointer"
                      >
                        <span>Open Inwards Register</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {matchedInwards.length === 0 ? (
                    searchActiveTab === 'inwards' && (
                      <div className="py-8 text-center text-slate-400 text-xs">
                        No Inward Receipts matched "{searchTerm}".
                      </div>
                    )
                  ) : (
                    <>
                      {/* Desktop Table for Inwards */}
                      <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-[10px] sm:text-[11px] font-black uppercase text-slate-500 tracking-wider">
                            <tr>
                              <th className="py-3 px-4">Inward No.</th>
                              <th className="py-3 px-4">Date</th>
                              <th className="py-3 px-4">Vehicle No. &amp; Owner</th>
                              <th className="py-3 px-4">From Station</th>
                              <th className="py-3 px-4">Memo No.</th>
                              <th className="py-3 px-4 text-center">PKG</th>
                              <th className="py-3 px-4 text-right">Freight (₹)</th>
                              <th className="py-3 px-4 text-center">Child LRs</th>
                              <th className="py-3 px-4 text-center">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-slate-700">
                            {matchedInwards.slice(0, 50).map((inw) => (
                              <tr
                                key={inw.id}
                                className="hover:bg-blue-50/50 transition-colors group cursor-pointer"
                                onClick={() => setViewingReceipt({ type: 'inward', data: inw })}
                              >
                                <td className="py-3 px-4">
                                  <div className="font-black text-sm text-blue-700 group-hover:text-blue-900 flex items-center space-x-1.5">
                                    <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>{inw.inwardNo}</span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-bold text-slate-800">
                                  {formatDate(inw.date)}
                                </td>
                                <td className="py-3 px-4">
                                  <div className="font-mono font-bold text-slate-900">{inw.vehicleNo || '-'}</div>
                                  <div className="text-[10px] text-slate-400 truncate max-w-[150px]">
                                    {inw.ownerName || inw.driverName || '-'}
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-bold text-slate-700">
                                  {inw.from || '-'}
                                </td>
                                <td className="py-3 px-4 font-mono font-semibold text-slate-600">
                                  {inw.memoNo || '-'}
                                </td>
                                <td className="py-3 px-4 text-center">
                                  <span className="font-black text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg">
                                    {inw.totalQty || 0} Pkg
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="font-black text-emerald-700 text-xs">
                                    {formatCurrency(inw.totalFreight)}
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-center">
                                  {inw.itemsCount > 0 ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-50 text-blue-700 border border-blue-200">
                                      {inw.itemsCount} LRs Attached
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                      0 Child LRs
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center justify-center space-x-1">
                                    <button
                                      onClick={() => setViewingReceipt({ type: 'inward', data: inw })}
                                      className="p-1.5 bg-blue-50 text-blue-700 hover:bg-blue-600 hover:text-white rounded-lg transition-colors cursor-pointer"
                                      title="View Receipt Details"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={() => handleEditInwardFromSearch(inw)}
                                      className="p-1.5 bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white rounded-lg transition-colors cursor-pointer"
                                      title="Edit Inward / Add LRs"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={() => handlePrintInward(inw)}
                                      className="p-1.5 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                                      title="Print Inward Memo"
                                    >
                                      <Printer className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile Cards for Inwards */}
                      <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                        {matchedInwards.slice(0, 50).map((inw) => (
                          <div
                            key={inw.id}
                            className="p-3.5 space-y-2 hover:bg-blue-50/30 transition-colors cursor-pointer"
                            onClick={() => setViewingReceipt({ type: 'inward', data: inw })}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-2">
                                <span className="bg-emerald-600 text-white font-mono font-black text-xs px-2 py-0.5 rounded">
                                  {inw.inwardNo}
                                </span>
                                <span className="font-bold text-xs text-slate-900">{inw.vehicleNo}</span>
                              </div>
                              <span className="text-[10px] text-slate-400 font-medium">
                                {formatDate(inw.date)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-slate-600">
                              <span>Station: <strong className="text-slate-800">{inw.from || '-'}</strong></span>
                              <span>Owner: <strong className="text-slate-800">{inw.ownerName || inw.driverName || '-'}</strong></span>
                            </div>
                            <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-xs">
                              <div className="flex items-center space-x-2">
                                <span className="font-black text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                                  {inw.totalQty || 0} PKG
                                </span>
                                <span className="font-black text-emerald-700">{formatCurrency(inw.totalFreight)}</span>
                                <span className="text-[10px] text-slate-400 font-bold">({inw.itemsCount} LRs)</span>
                              </div>
                              <div className="flex items-center space-x-1" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => setViewingReceipt({ type: 'inward', data: inw })}
                                  className="px-2 py-1 bg-blue-50 text-blue-700 rounded-lg text-[10px] font-bold"
                                >
                                  View
                                </button>
                                <button
                                  onClick={() => handleEditInwardFromSearch(inw)}
                                  className="p-1 bg-amber-50 text-amber-700 rounded-lg"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handlePrintInward(inw)}
                                  className="p-1 bg-slate-100 text-slate-600 rounded-lg"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* 2. Outward & Stock-Out Receipts Section */}
              {(searchActiveTab === 'all' || searchActiveTab === 'outwards') && (
                <div>
                  <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-200">
                    <div className="flex items-center space-x-2">
                      <div className="p-1.5 bg-purple-50 text-purple-700 rounded-lg">
                        <ArrowUpRight className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="font-black text-xs sm:text-sm text-slate-800">
                          Outward &amp; Stock-Out Dispatches ({matchedOutwards.length})
                        </h4>
                        <p className="text-[10px] text-slate-400">
                          Outward delivery and cross stock-out dispatches matching outward number, vehicle, agent, or memo
                        </p>
                      </div>
                    </div>
                    {matchedOutwards.length > 0 && (
                      <button
                        onClick={() => handleNavigateToAllEntries('outward_headers', searchTerm)}
                        className="text-[11px] font-bold text-blue-600 hover:text-blue-800 flex items-center space-x-1 cursor-pointer"
                      >
                        <span>Open Outward Register</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {matchedOutwards.length === 0 ? (
                    searchActiveTab === 'outwards' && (
                      <div className="py-8 text-center text-slate-400 text-xs">
                        No Outward Dispatches matched "{searchTerm}".
                      </div>
                    )
                  ) : (
                    <>
                      {/* Desktop Table for Outwards */}
                      <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-[10px] sm:text-[11px] font-black uppercase text-slate-500 tracking-wider">
                            <tr>
                              <th className="py-3 px-4">Outward No.</th>
                              <th className="py-3 px-4">Date</th>
                              <th className="py-3 px-4">Transporter</th>
                              <th className="py-3 px-4">Vehicle No. &amp; Driver / Agent</th>
                              <th className="py-3 px-4">Origin Station</th>
                              <th className="py-3 px-4 text-center">Type</th>
                              <th className="py-3 px-4 text-center">PKG</th>
                              <th className="py-3 px-4 text-right">Freight (₹)</th>
                              <th className="py-3 px-4 text-center">Child LRs</th>
                              <th className="py-3 px-4 text-center">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-slate-700">
                            {matchedOutwards.slice(0, 50).map((out) => (
                              <tr
                                key={out.id}
                                className="hover:bg-purple-50/50 transition-colors group cursor-pointer"
                                onClick={() => setViewingReceipt({ type: out.isStockOut ? 'stock_out' : 'outward', data: out })}
                              >
                                <td className="py-3 px-4">
                                  <div className="font-black text-sm text-purple-700 group-hover:text-purple-900 flex items-center space-x-1.5">
                                    <ArrowUpRight className="w-3.5 h-3.5 text-purple-600" />
                                    <span>{out.outwardNo}</span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-bold text-slate-800">
                                  {formatDate(out.date)}
                                </td>
                                <td className="py-3 px-4 font-bold text-slate-800 truncate max-w-[130px]">
                                  {out.transporterName || '-'}
                                </td>
                                <td className="py-3 px-4">
                                  <div className="font-mono font-bold text-slate-900">{out.vehicleNo || '-'}</div>
                                  <div className="text-[10px] text-slate-500 truncate max-w-[150px]">
                                    {out.driverName ? `Dr: ${out.driverName}` : ''} {out.deliveryPersonName ? `• Del: ${out.deliveryPersonName}` : ''}
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-bold text-slate-700">
                                  {out.from || out.station || '-'}
                                </td>
                                <td className="py-3 px-4 text-center">
                                  {out.isStockOut ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-purple-50 text-purple-700 border border-purple-200">
                                      Stock-Out
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      Outward
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-center">
                                  <span className="font-black text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg">
                                    {out.totalQty || 0} Pkg
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="font-black text-emerald-700 text-xs">
                                    {formatCurrency(out.totalFreight)}
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-center">
                                  {out.itemsCount > 0 ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-50 text-purple-700 border border-purple-200">
                                      {out.itemsCount} LRs Dispatched
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                      0 Child LRs
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center justify-center space-x-1">
                                    <button
                                      onClick={() => setViewingReceipt({ type: out.isStockOut ? 'stock_out' : 'outward', data: out })}
                                      className="p-1.5 bg-blue-50 text-blue-700 hover:bg-blue-600 hover:text-white rounded-lg transition-colors cursor-pointer"
                                      title="View Outward Details"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={() => handleEditOutwardFromSearch(out)}
                                      className="p-1.5 bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white rounded-lg transition-colors cursor-pointer"
                                      title="Edit Outward / Add LRs"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={() => handlePrintOutward(out)}
                                      className="p-1.5 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                                      title="Print Outward Memo"
                                    >
                                      <Printer className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile Cards for Outwards */}
                      <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                        {matchedOutwards.slice(0, 50).map((out) => (
                          <div
                            key={out.id}
                            className="p-3.5 space-y-2 hover:bg-purple-50/30 transition-colors cursor-pointer"
                            onClick={() => setViewingReceipt({ type: out.isStockOut ? 'stock_out' : 'outward', data: out })}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-2">
                                <span className="bg-purple-700 text-white font-mono font-black text-xs px-2 py-0.5 rounded">
                                  {out.outwardNo}
                                </span>
                                <span className="font-bold text-xs text-slate-900">{out.vehicleNo || '-'}</span>
                              </div>
                              <span className="text-[10px] text-slate-400 font-medium">
                                {formatDate(out.date)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-slate-600">
                              <span>Origin Station: <strong className="text-slate-800">{out.from || out.station || '-'}</strong></span>
                              <span>Transporter: <strong className="text-slate-800">{out.transporterName || '-'}</strong></span>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-slate-600">
                              <span>Driver: <strong className="text-slate-800">{out.driverName || '-'}</strong></span>
                              <span>Del. Person: <strong className="text-slate-800">{out.deliveryPersonName || '-'}</strong></span>
                            </div>
                            <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-xs">
                              <div className="flex items-center space-x-2">
                                <span className="font-black text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                                  {out.totalQty || 0} PKG
                                </span>
                                <span className="font-black text-emerald-700">{formatCurrency(out.totalFreight)}</span>
                                <span className="text-[10px] text-slate-400 font-bold">({out.itemsCount} LRs)</span>
                              </div>
                              <div className="flex items-center space-x-1" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => setViewingReceipt({ type: out.isStockOut ? 'stock_out' : 'outward', data: out })}
                                  className="px-2 py-1 bg-blue-50 text-blue-700 rounded-lg text-[10px] font-bold"
                                >
                                  View
                                </button>
                                <button
                                  onClick={() => handleEditOutwardFromSearch(out)}
                                  className="p-1 bg-amber-50 text-amber-700 rounded-lg"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handlePrintOutward(out)}
                                  className="p-1 bg-slate-100 text-slate-600 rounded-lg"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* 3. Individual LR Consignments Section */}
              {(searchActiveTab === 'all' || searchActiveTab === 'lrs') && (
                <div>
                  <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-200">
                    <div className="flex items-center space-x-2">
                      <div className="p-1.5 bg-blue-50 text-blue-700 rounded-lg">
                        <Layers className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="font-black text-xs sm:text-sm text-slate-800">
                          LR Consignments ({matchedAllLRs.length})
                        </h4>
                        <p className="text-[10px] text-slate-400">
                          Individual Lorry Receipts across Inward arrivals, Godown pending stock, and Outward deliveries
                        </p>
                      </div>
                    </div>
                    {matchedAllLRs.length > 0 && (
                      <button
                        onClick={() => handleNavigateToAllEntries('all_lrs', searchTerm)}
                        className="text-[11px] font-bold text-blue-600 hover:text-blue-800 flex items-center space-x-1 cursor-pointer"
                      >
                        <span>Open All LR Register</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {matchedAllLRs.length === 0 ? (
                    searchActiveTab === 'lrs' && (
                      <div className="py-8 text-center text-slate-400 text-xs">
                        No individual LR items matched "{searchTerm}".
                      </div>
                    )
                  ) : (
                    <>
                      {/* Desktop Table */}
                      <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] sm:text-[11px] font-black uppercase text-slate-500 tracking-wider">
                    <tr>
                      <th className="py-3 px-4">LR No. &amp; Inv</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Parties &amp; Destination</th>
                      <th className="py-3 px-4">Inward Details</th>
                      <th className="py-3 px-4">Outward Details</th>
                      <th className="py-3 px-4 text-center">PKG</th>
                      <th className="py-3 px-4 text-right">Freight (₹)</th>
                      <th className="py-3 px-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {matchedAllLRs.slice(0, 50).map((item, idx) => {
                      const toPay = Number(item.toPayAmount) || 0;
                      const paid = Number(item.paidAmount) || 0;
                      const tbb = Number(item.tbbAmount) || 0;
                      const totalFreight = toPay + paid + tbb;
                      const isDelivered = item.status === 'DELIVERED';
                      const isStockOut = item.status === 'DISPATCHED' && item.recordCategory === 'stock_out_item';
                      const isPending = item.status === 'PENDING';

                      return (
                        <tr
                          key={item.id || idx}
                          className="hover:bg-blue-50/50 transition-colors group cursor-pointer"
                          onClick={() => setViewingItem(item)}
                        >
                          <td className="py-3.5 px-4">
                            <div className="font-black text-sm text-blue-700 group-hover:text-blue-900 flex items-center space-x-1">
                              <span>#{item.lrNo}</span>
                            </div>
                            {item.invoiceNo && (
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                                Inv: {item.invoiceNo}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {isPending && (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-50 text-amber-700 border border-amber-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mr-1.5 animate-pulse"></span>
                                Pending Godown
                              </span>
                            )}
                            {isDelivered && (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3 mr-1 text-emerald-600" />
                                Outward Delivered
                              </span>
                            )}
                            {isStockOut && (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-purple-50 text-purple-700 border border-purple-200">
                                <Route className="w-3 h-3 mr-1 text-purple-600" />
                                Stock-Out Dispatched
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-slate-900 truncate max-w-[200px]" title={item.consigneeName}>
                              {item.consigneeName || '-'}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate max-w-[200px]" title={item.consignorName}>
                              From: {item.consignorName || '-'}
                            </div>
                            {item.ctTo && (
                              <span className="inline-block mt-1 text-[9px] font-bold text-[#3956D4] bg-[#3956D4]/10 px-1.5 py-0.5 rounded border border-[#3956D4]/20">
                                TO: {item.ctTo}
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {item.inwardNo && item.inwardNo !== '-' ? (
                              <div>
                                <div className="font-bold text-slate-800">
                                  {item.inwardNo} &bull; <span className="text-slate-500 font-medium text-[11px]">{formatDate(item.inwardDate)}</span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  Veh: <span className="font-mono font-semibold text-slate-700">{item.inwardVehicleNo || '-'}</span>
                                </div>
                                {item.transporterName && item.transporterName !== '-' && (
                                  <div className="text-[10px] text-slate-400 truncate max-w-[150px]">
                                    {item.transporterName}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 italic text-[11px]">Direct Entry</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {item.outwardNo && item.outwardNo !== '-' ? (
                              <div>
                                <div className="font-bold text-slate-800">
                                  {item.outwardNo} &bull; <span className="text-slate-500 font-medium text-[11px]">{formatDate(item.outwardDate)}</span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {item.deliveryPersonName && item.deliveryPersonName !== '-' ? (
                                    <span>Agent: <strong className="text-slate-700">{item.deliveryPersonName}</strong></span>
                                  ) : item.outwardVehicleNo && item.outwardVehicleNo !== '-' ? (
                                    <span>Veh: <span className="font-mono font-semibold text-slate-700">{item.outwardVehicleNo}</span></span>
                                  ) : (
                                    <span>Dispatched</span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <span className="text-amber-700 font-semibold text-[10px] bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                In Godown Floor
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-center">
                            <span className="font-black text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg">
                              {item.pkg}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="font-black text-slate-900 text-xs">
                              {formatCurrency(totalFreight)}
                            </div>
                            <div className="text-[9px] font-bold mt-0.5 space-x-1">
                              {toPay > 0 && <span className="text-rose-600">ToPay: {formatCurrency(toPay)}</span>}
                              {paid > 0 && <span className="text-sky-600">Paid: {formatCurrency(paid)}</span>}
                              {tbb > 0 && <span className="text-indigo-600">TBB: {formatCurrency(tbb)}</span>}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-center">
                            <div className="flex items-center justify-center space-x-1.5" onClick={(e) => e.stopPropagation()}>
                              <button
                                onClick={() => setViewingItem(item)}
                                className="px-2.5 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-600 hover:text-white rounded-lg transition-colors font-bold text-[11px] flex items-center space-x-1"
                                title="View Full LR History & Lifecycle"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Full Info</span>
                              </button>
                              <button
                                onClick={() => handlePrintLR(item)}
                                className="p-1.5 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-lg transition-colors"
                                title="Print Complete Consignment LR Record"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile View: Cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {matchedAllLRs.slice(0, 50).map((item, idx) => {
                  const toPay = Number(item.toPayAmount) || 0;
                  const paid = Number(item.paidAmount) || 0;
                  const tbb = Number(item.tbbAmount) || 0;
                  const totalFreight = toPay + paid + tbb;
                  const isDelivered = item.status === 'DELIVERED';
                  const isStockOut = item.status === 'DISPATCHED' && item.recordCategory === 'stock_out_item';
                  const isPending = item.status === 'PENDING';

                  return (
                    <div
                      key={item.id || idx}
                      className="p-3.5 space-y-2.5 hover:bg-blue-50/30 transition-colors"
                      onClick={() => setViewingItem(item)}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-black text-sm text-blue-700">#{item.lrNo}</span>
                        {isPending && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-50 text-amber-700 border border-amber-200">
                            Pending Godown
                          </span>
                        )}
                        {isDelivered && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Delivered
                          </span>
                        )}
                        {isStockOut && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-purple-50 text-purple-700 border border-purple-200">
                            Dispatched
                          </span>
                        )}
                      </div>

                      <div className="text-xs">
                        <div className="font-bold text-slate-900">{item.consigneeName || 'Consignee'}</div>
                        <div className="text-[11px] text-slate-400">From: {item.consignorName || '-'}</div>
                        {item.ctTo && (
                          <div className="text-[10px] font-bold text-[#3956D4] mt-0.5">
                            TO: {item.ctTo}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[10px] bg-slate-50 p-2 rounded-lg border border-slate-100">
                        <div>
                          <span className="text-slate-400 block font-bold">INWARD:</span>
                          <span className="font-semibold text-slate-700">{item.inwardNo || '-'} ({formatDate(item.inwardDate)})</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block font-bold">OUTWARD:</span>
                          <span className="font-semibold text-slate-700">
                            {item.outwardNo && item.outwardNo !== '-' ? `${item.outwardNo} (${formatDate(item.outwardDate)})` : 'In Godown'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-xs">
                        <div className="flex items-center space-x-2">
                          <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                            {item.pkg} PKG
                          </span>
                          <span className="font-black text-slate-800">
                            {formatCurrency(totalFreight)}
                          </span>
                        </div>
                        <div className="flex items-center space-x-1.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => setViewingItem(item)}
                            className="px-2.5 py-1 bg-blue-600 text-white rounded-lg font-bold text-[10px]"
                          >
                            Full Info
                          </button>
                          <button
                            onClick={() => handlePrintLR(item)}
                            className="p-1 bg-slate-100 text-slate-600 rounded-lg"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4 Primary Metric Stat Cards with Brand Theme Accents */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {/* Card 1: Total Inward LRs */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border border-[#E1E5EE] border-t-4 border-t-[#061944] shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2 sm:mb-3">
              <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-slate-500 truncate">
                Total Inward
              </span>
              <div className="p-1.5 sm:p-2 bg-sky-50 text-sky-600 rounded-lg sm:rounded-xl font-bold flex-shrink-0">
                <ArrowDownLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="flex items-baseline space-x-1 sm:space-x-2">
              <span className="text-xl sm:text-3xl font-black text-[#061944] tracking-tight">
                {totalInwardCount}
              </span>
              <span className="text-[10px] sm:text-xs font-bold text-slate-500">LRs</span>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mt-2.5 pt-2 sm:mt-3 sm:pt-3 border-t border-[#E1E5EE] text-[10px] sm:text-xs">
            <span className="font-semibold text-slate-500 truncate">{totalInwardPackages.toLocaleString()} Pkg</span>
            <span className="text-sky-700 font-black bg-sky-50 border border-sky-200/60 px-2 py-0.5 rounded-md text-[9px] sm:text-[11px] w-fit">
              Inward
            </span>
          </div>
        </div>

        {/* Card 2: Pending Stock (Godown) */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border border-[#E1E5EE] border-t-4 border-t-[#FF6A00] shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2 sm:mb-3">
              <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-slate-500 truncate">
                Pending Stock
              </span>
              <div className="p-1.5 sm:p-2 bg-[#FF6A00] text-white rounded-lg sm:rounded-xl shadow-xs flex-shrink-0">
                <PackageCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="flex items-baseline space-x-1 sm:space-x-2">
              <span className="text-xl sm:text-3xl font-black text-[#FF6A00] tracking-tight">
                {totalPendingCount}
              </span>
              <span className="text-[10px] sm:text-xs font-bold text-slate-500">LRs</span>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mt-2.5 pt-2 sm:mt-3 sm:pt-3 border-t border-[#E1E5EE] text-[10px] sm:text-xs">
            <span className="font-semibold text-slate-500 truncate">{totalPendingPackages.toLocaleString()} Pkg</span>
            <span className="text-[#EA580C] font-black bg-orange-50 border border-orange-200 px-2 py-0.5 rounded-md text-[9px] sm:text-[11px] w-fit">
              Ready
            </span>
          </div>
        </div>

        {/* Card 3: Dispatched Today */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border border-[#E1E5EE] border-t-4 border-t-emerald-500 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2 sm:mb-3">
              <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-slate-500 truncate">
                Dispatched
              </span>
              <div className="p-1.5 sm:p-2 bg-emerald-50 text-emerald-600 rounded-lg sm:rounded-xl flex-shrink-0">
                <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="flex items-baseline space-x-1 sm:space-x-2">
              <span className="text-xl sm:text-3xl font-black text-slate-900 tracking-tight">
                {totalDispatchedCount}
              </span>
              <span className="text-[10px] sm:text-xs font-bold text-slate-500">LRs</span>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mt-2.5 pt-2 sm:mt-3 sm:pt-3 border-t border-[#E1E5EE] text-[10px] sm:text-xs">
            <span className="font-semibold text-slate-500 truncate">{totalDispatchedPackages.toLocaleString()} Pkg</span>
            <span className="text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md text-[9px] sm:text-[11px] w-fit">
              {dispatchRate}% Rate
            </span>
          </div>
        </div>

        {/* Card 4: Pending Freight (To Pay) */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border border-[#E1E5EE] border-t-4 border-t-[#2D3661] shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2 sm:mb-3">
              <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-slate-500 truncate">
                To Pay Pending
              </span>
              <div className="p-1.5 sm:p-2 bg-amber-50 text-amber-600 rounded-lg sm:rounded-xl font-bold flex-shrink-0 flex items-center justify-center">
                <span className="font-black text-xs sm:text-sm">&#8377;</span>
              </div>
            </div>
            <div className="flex items-baseline space-x-1">
              <span className="text-lg sm:text-2xl font-black text-[#061944] tracking-tight truncate">
                {formatCurrency(totalToPayPending)}
              </span>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mt-2.5 pt-2 sm:mt-3 sm:pt-3 border-t border-[#E1E5EE] text-[10px] sm:text-xs">
            <span className="font-semibold text-slate-500 truncate">{pendingStockToPayCount} Vouchers</span>
            <span className="text-amber-700 font-bold bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md text-[9px] sm:text-[11px] w-fit">
              Collect
            </span>
          </div>
        </div>
      </div>

      {/* Main Content Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Pending Stock (Ready for Outward) */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col justify-between overflow-hidden">
          <div>
            {/* Card Header & Tabs */}
            <div className="p-3.5 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center space-x-2.5 sm:space-x-3">
                <div className="p-1.5 sm:p-2 bg-blue-50 text-blue-700 rounded-lg sm:rounded-xl">
                  <PackageCheck className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div>
                  <h3 className="font-black text-xs sm:text-sm text-slate-900 tracking-tight">
                    Pending Stock (Ready for Outward)
                  </h3>
                  <p className="text-[10px] sm:text-[11px] text-slate-500 font-medium">
                    Sangli Godown Floor Bays A, B &amp; C
                  </p>
                </div>
              </div>

              {/* Segmented Filter Pills */}
              <div className="flex items-center space-x-1 bg-[#F6F7F9] p-1 rounded-xl text-xs font-bold text-[#2D3661] border border-[#E1E5EE] overflow-x-auto no-scrollbar w-full sm:w-auto">
                <button
                  onClick={() => setStockTab('all')}
                  className={`flex-1 sm:flex-none text-center whitespace-nowrap px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg transition-all text-[11px] sm:text-xs ${
                    stockTab === 'all'
                      ? 'bg-[#061944] text-white shadow-xs font-black'
                      : 'hover:text-[#061944]'
                  }`}
                >
                  All ({pendingStock.length})
                </button>
                <button
                  onClick={() => setStockTab('priority')}
                  className={`flex-1 sm:flex-none text-center whitespace-nowrap px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg transition-all text-[11px] sm:text-xs ${
                    stockTab === 'priority'
                      ? 'bg-[#061944] text-white shadow-xs font-black'
                      : 'hover:text-[#061944]'
                  }`}
                >
                  Priority ({pendingStock.filter((i) => Number(i.toPayAmount || 0) > 2000).length})
                </button>
                <button
                  onClick={() => setStockTab('heavy')}
                  className={`flex-1 sm:flex-none text-center whitespace-nowrap px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg transition-all text-[11px] sm:text-xs ${
                    stockTab === 'heavy'
                      ? 'bg-[#061944] text-white shadow-xs font-black'
                      : 'hover:text-[#061944]'
                  }`}
                >
                  Heavy ({pendingStock.filter((i) => Number(i.pkg || 0) >= 20).length})
                </button>
              </div>
            </div>

            {/* Mobile View: Clean Touch Cards (NO Horizontal Scrolling) */}
            <div className="sm:hidden divide-y divide-slate-100">
              {filteredPending.length === 0 ? (
                <div className="py-8 px-4 text-center text-slate-400 font-medium text-xs">
                  No pending stock records matching filter.
                </div>
              ) : (
                filteredPending.slice(0, 5).map((item, idx) => {
                  const isSelected = selectedStockIds.includes(item.id);
                  const toPay = Number(item.toPayAmount) || 0;
                  const paid = Number(item.paidAmount) || 0;
                  const tbb = Number(item.tbbAmount) || 0;

                  return (
                    <div
                      key={item.id}
                      className={`p-3 space-y-2 transition-colors ${
                        isSelected ? 'bg-blue-50/50' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleSelectRow(item.id)}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                          <span className="font-black text-xs text-blue-700">
                            #{item.lrNo}
                          </span>
                          <span className="text-[10px] text-slate-400 font-medium">
                            {formatDate(item.inwardDate || item.date)}
                          </span>
                        </div>
                        {toPay > 0 ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-rose-50 border border-rose-200 text-rose-700">
                            TO PAY {formatCurrency(toPay)}
                          </span>
                        ) : paid > 0 ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-sky-50 border border-sky-200 text-sky-700">
                            PAID {formatCurrency(paid)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-indigo-50 border border-indigo-200 text-indigo-700">
                            T.B.B. {formatCurrency(tbb)}
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-700">
                        <div className="font-bold truncate">
                          {item.consigneeName || 'Consignee'}
                          {item.ctTo ? <span className="text-[#3956D4] font-semibold ml-1">({item.ctTo})</span> : ''}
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
                          <span className="font-mono text-[10px] font-bold text-slate-500">
                            {getRackLocation(idx)}
                          </span>
                        </div>
                        <div className="flex items-center space-x-1">
                          <button
                            onClick={() => handlePrintLR(item)}
                            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
                            title="Print LR"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setViewingItem(item)}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg font-bold text-[11px] flex items-center space-x-1"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop View: Multi-column Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-500 uppercase font-black text-[10px] tracking-wider border-b border-slate-100">
                  <tr>
                    <th className="p-3 w-8">
                      <input
                        type="checkbox"
                        checked={
                          filteredPending.length > 0 &&
                          selectedStockIds.length === filteredPending.length
                        }
                        onChange={handleSelectAll}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                    </th>
                    <th className="p-3">LR No</th>
                    <th className="p-3">Date</th>
                    <th className="p-3">Pkg</th>
                    <th className="p-3">Destination &amp; Party</th>
                    <th className="p-3">Freight Type</th>
                    <th className="p-3">Location</th>
                    <th className="p-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPending.length === 0 ? (
                    <tr>
                      <td colSpan="8" className="p-8 text-center text-slate-400 font-medium">
                        No pending stock records matching filter.
                      </td>
                    </tr>
                  ) : (
                    filteredPending.slice(0, 5).map((item, idx) => {
                      const isSelected = selectedStockIds.includes(item.id);
                      const toPay = Number(item.toPayAmount) || 0;
                      const paid = Number(item.paidAmount) || 0;
                      const tbb = Number(item.tbbAmount) || 0;

                      return (
                        <tr
                          key={item.id}
                          className={`hover:bg-slate-50/80 transition-colors ${
                            isSelected ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <td className="p-3">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleSelectRow(item.id)}
                              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            />
                          </td>
                          <td className="p-3 font-black text-blue-700">
                            #{item.lrNo}
                          </td>
                          <td className="p-3 font-medium text-slate-600">
                            {formatDate(item.inwardDate || item.date)}
                          </td>
                          <td className="p-3 font-black text-slate-900">
                            {item.pkg}
                          </td>
                          <td className="p-3">
                            <div className="font-bold text-slate-900 truncate max-w-[200px]">
                              {item.consigneeName || 'Consignee'}
                              {item.ctTo ? ` (${item.ctTo})` : ''}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate max-w-[200px]">
                              Consignor: {item.consignorName || '-'}
                            </div>
                          </td>
                          <td className="p-3">
                            {toPay > 0 ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-black uppercase bg-rose-50 border border-rose-200 text-rose-700">
                                TO PAY {formatCurrency(toPay)}
                              </span>
                            ) : paid > 0 ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-black uppercase bg-sky-50 border border-sky-200 text-sky-700">
                                PAID {formatCurrency(paid)}
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-black uppercase bg-indigo-50 border border-indigo-200 text-indigo-700">
                                T.B.B. {formatCurrency(tbb)}
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <span className="font-mono text-[11px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                              {getRackLocation(idx)}
                            </span>
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center space-x-1">
                              <button
                                onClick={() => handlePrintLR(item)}
                                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                                title="Print Lorry Receipt"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setViewingItem(item)}
                                className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                title="View Details"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pending Stock Card Footer */}
          <div className="p-3 sm:p-4 border-t border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 text-xs">
            <div className="text-slate-500 font-semibold text-center sm:text-left">
              <span className="font-bold text-slate-800">
                {Math.min(5, filteredPending.length)} of {filteredPending.length}
              </span>{' '}
              displayed &bull;{' '}
              <span className="font-bold text-[#EA580C]">
                {selectedPackagesCount} Pkg Selected
              </span>
            </div>

            <div className="flex items-center justify-between sm:justify-end space-x-3 w-full sm:w-auto">
              <Link
                to="/pending"
                className="text-[#EA580C] hover:text-[#C2410C] hover:underline font-bold text-xs"
              >
                View All Stock
              </Link>
              <button
                onClick={handleDispatchSelected}
                className="bg-gradient-to-r from-[#FF7A00] to-[#EA580C] hover:from-[#FF8A00] hover:to-[#C2410C] text-white font-black px-4 py-2 rounded-xl text-xs shadow-md shadow-orange-500/25 transition-all active:scale-[0.98] flex items-center space-x-1.5"
              >
                <span>Dispatch Selected</span>
                {selectedStockIds.length > 0 && (
                  <span className="bg-[#9A3412]/60 text-white font-mono text-[10px] px-1.5 py-0.5 rounded-full">
                    {selectedStockIds.length}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Recent Inward Transactions Feed */}
        <div className="lg:col-span-4 bg-white rounded-xl sm:rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col justify-between overflow-hidden">
          <div>
            {/* Header */}
            <div className="p-3.5 sm:p-5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <div className="p-1.5 sm:p-2 bg-sky-50 text-sky-600 rounded-lg sm:rounded-xl">
                  <ArrowDownLeft className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div>
                  <h3 className="font-black text-xs sm:text-sm text-slate-900 tracking-tight">
                    Recent Inwards
                  </h3>
                  <p className="text-[10px] sm:text-[11px] text-slate-500 font-medium">
                    Gate Inward Arrival Logs
                  </p>
                </div>
              </div>

              <Link
                to="/all-entries"
                state={{ tab: 'inward_headers' }}
                className="text-xs font-bold text-blue-700 hover:underline flex items-center space-x-1"
              >
                <span>Full Log</span>
                <span className="text-[10px]">&nearr;</span>
              </Link>
            </div>

            {/* Inward Arrival Cards Feed */}
            <div className="p-3 sm:p-4 space-y-2 sm:space-y-3">
              {filteredInwards.length === 0 ? (
                <div className="text-center py-6 sm:py-8 text-slate-400 text-xs font-medium">
                  No inward arrival records yet.
                </div>
              ) : (
                filteredInwards.map((inw) => (
                  <div
                    key={inw.id}
                    className="p-3 sm:p-3.5 rounded-xl border border-slate-200/80 hover:border-blue-300 hover:shadow-2xs transition-all bg-slate-50/40 space-y-1.5 sm:space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2 min-w-0">
                        <span className="bg-[#0f172a] text-white font-mono font-black text-[10px] px-1.5 sm:px-2 py-0.5 rounded flex-shrink-0">
                          {inw.inwardNo}
                        </span>
                        <span className="font-bold text-xs text-slate-900 truncate">{inw.vehicleNo}</span>
                      </div>
                      <span className="text-[10px] text-slate-400 font-medium flex-shrink-0 ml-2">
                        {formatDate(inw.date)}
                      </span>
                    </div>

                    <div className="text-[11px] sm:text-xs text-slate-600 font-medium flex items-center justify-between">
                      <span className="truncate">Origin: {inw.from || 'MUMBAI'}</span>
                      <span className="text-slate-400 mx-1">&bull;</span>
                      <span className="truncate">Driver: {inw.driverName || 'DRIVER'}</span>
                    </div>

                    <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-xs">
                      <div className="flex items-center space-x-1.5 text-emerald-700 font-black text-[10px] sm:text-[11px]">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                        <span>{inw.totalQty} Pkg &bull; Verified</span>
                      </div>

                      <div className="flex items-center space-x-1">
                        <button
                          onClick={() => handlePrintInward(inw)}
                          className="p-1 text-slate-400 hover:text-slate-700 rounded"
                          title="Print Inward Memo"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="p-3 sm:p-4 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between gap-2.5 sm:gap-3 text-xs">
            <button
              onClick={() => {
                if (inwards && inwards.length > 0) {
                  handlePrintInward(inwards[0]);
                } else {
                  navigate('/all-entries', { state: { tab: 'inward_headers' } });
                }
              }}
              className="flex-1 py-1.5 sm:py-2 px-2.5 sm:px-3 bg-white border border-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-50 transition-colors shadow-2xs text-center text-xs cursor-pointer"
            >
              Receipt Memo
            </button>
            <button
              onClick={handleExportInwardLog}
              className="flex-1 py-1.5 sm:py-2 px-2.5 sm:px-3 bg-white border border-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-50 transition-colors shadow-2xs text-center text-xs"
            >
              Export Log
            </button>
          </div>
        </div>
      </div>
      {/* Bottom 3 Facility & Logistics Operations Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-4">
        {/* Card 1: Godown Capacity */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border border-slate-200/90 shadow-2xs flex items-center space-x-3 sm:space-x-4">
          <div className="p-2 sm:p-3 bg-blue-50 text-blue-700 rounded-lg sm:rounded-xl flex-shrink-0">
            <Building2 className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] sm:text-xs font-bold text-slate-900 uppercase tracking-tight">Godown Capacity</p>
            <p className="text-[10px] sm:text-[11px] text-slate-400 font-medium">Floor bays at 68% utilization</p>
            <div className="flex items-baseline space-x-1.5 mt-0.5 sm:mt-1">
              <span className="text-base sm:text-lg font-black text-blue-700">
                {totalInwardPackages.toLocaleString()}
              </span>
              <span className="text-[10px] sm:text-xs text-slate-400 font-semibold">/ 2,700 Max PKG</span>
            </div>
          </div>
        </div>

        {/* Card 2: Next Linehaul Departure */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border border-slate-200/90 shadow-2xs flex items-center space-x-3 sm:space-x-4">
          <div className="p-2 sm:p-3 bg-sky-50 text-[#0284c7] rounded-lg sm:rounded-xl flex-shrink-0">
            <Route className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] sm:text-xs font-bold text-slate-900 uppercase tracking-tight">Next Linehaul Departure</p>
            <p className="text-[10px] sm:text-[11px] text-slate-400 font-medium">Sangli &rarr; Mumbai NH-48</p>
            <div className="flex items-center justify-between mt-0.5 sm:mt-1">
              <span className="text-base sm:text-lg font-black text-slate-900">14:30</span>
              <span className="text-[10px] sm:text-[11px] font-mono font-bold text-slate-600 bg-slate-100 px-1.5 sm:px-2 py-0.5 rounded truncate">
                MH-10-AZ-9901
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Daily Cash Flow */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl sm:rounded-2xl border border-slate-200/90 shadow-2xs flex items-center space-x-3 sm:space-x-4 sm:col-span-2 md:col-span-1">
          <div className="p-2 sm:p-3 bg-emerald-50 text-emerald-700 rounded-lg sm:rounded-xl flex-shrink-0">
            <Wallet className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] sm:text-xs font-bold text-slate-900 uppercase tracking-tight">Daily Cash Flow</p>
            <p className="text-[10px] sm:text-[11px] text-slate-400 font-medium">To-Pay collected at gate</p>
            <div className="flex items-center justify-between mt-0.5 sm:mt-1">
              <span className="text-base sm:text-lg font-black text-emerald-700">
                {formatCurrency(totalToPayPending)}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 sm:px-2 py-0.5 rounded">
                Settled
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Modal for viewing LR item full consignment details & tracking */}
      <Modal
        isOpen={!!viewingItem}
        onClose={() => setViewingItem(null)}
        title={`Consignment LR #${enrichedViewingItem?.lrNo || viewingItem?.lrNo || ''} Lifecycle`}
        maxWidth="max-w-3xl"
      >
        {enrichedViewingItem && (() => {
          const item = enrichedViewingItem;
          const toPay = Number(item.toPayAmount) || 0;
          const tbb = Number(item.tbbAmount) || 0;
          const paid = Number(item.paidAmount) || 0;
          const totalFreight = toPay + tbb + paid;
          const isPending = item.status === 'PENDING';
          const isDelivered = item.status === 'DELIVERED';
          const isStockOut = item.status === 'DISPATCHED';

          return (
            <div className="space-y-4 text-xs text-slate-700">
              {/* Hero Banner */}
              <div className="bg-gradient-to-r from-[#061944] to-[#2D3661] p-4 sm:p-5 rounded-2xl text-white shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-blue-200">
                      Consignment Lorry Receipt
                    </span>
                    <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white flex items-center space-x-2">
                      <span>#{item.lrNo}</span>
                    </h2>
                    {item.invoiceNo && (
                      <p className="text-xs text-blue-200/90 font-mono mt-0.5">
                        Invoice Ref: <strong className="text-white">{item.invoiceNo}</strong>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5">
                    {isPending && (
                      <span className="px-3 py-1 rounded-full text-xs font-black uppercase bg-amber-400 text-amber-950 border border-amber-300 shadow-xs flex items-center space-x-1.5">
                        <span className="w-2 h-2 rounded-full bg-amber-950 animate-ping"></span>
                        <span>Pending in Godown</span>
                      </span>
                    )}
                    {isDelivered && (
                      <span className="px-3 py-1 rounded-full text-xs font-black uppercase bg-emerald-400 text-emerald-950 border border-emerald-300 shadow-xs flex items-center space-x-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Outward Delivered</span>
                      </span>
                    )}
                    {isStockOut && (
                      <span className="px-3 py-1 rounded-full text-xs font-black uppercase bg-purple-300 text-purple-950 border border-purple-200 shadow-xs flex items-center space-x-1.5">
                        <Route className="w-3.5 h-3.5" />
                        <span>Stock-Out Dispatched</span>
                      </span>
                    )}
                    <div className="flex items-center space-x-2 text-[11px] text-blue-100 font-bold mt-1">
                      <span className="bg-white/10 px-2 py-0.5 rounded">{item.pkg} Packages</span>
                      <span className="bg-white/10 px-2 py-0.5 rounded text-amber-300">{formatCurrency(totalFreight)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4 Detail Grid Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {/* 1. Consignment & Route */}
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200/80 space-y-2.5">
                  <div className="flex items-center space-x-2 pb-2 border-b border-slate-200 text-slate-800 font-black text-xs uppercase tracking-wide">
                    <MapPin className="w-3.5 h-3.5 text-blue-600" />
                    <span>Consignment &amp; Route</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Consignor (Sender)</span>
                      <span className="font-bold text-slate-900 truncate block" title={item.consignorName}>{item.consignorName || '-'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Consignee (Receiver)</span>
                      <span className="font-bold text-slate-900 truncate block" title={item.consigneeName}>{item.consigneeName || '-'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Destination (CT TO)</span>
                      <span className="font-bold text-[#3956D4] truncate block">{item.ctTo || '-'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Origin Station</span>
                      <span className="font-bold text-slate-800 truncate block">{item.fromStation || item.from || '-'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Total Packages</span>
                      <span className="font-black text-slate-900 text-sm">{item.pkg} PKG</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Memo No.</span>
                      <span className="font-bold text-slate-800 font-mono">{item.memoNo || '-'}</span>
                    </div>
                  </div>
                </div>

                {/* 2. Inward Receipt & Hub Arrival */}
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200/80 space-y-2.5">
                  <div className="flex items-center space-x-2 pb-2 border-b border-slate-200 text-slate-800 font-black text-xs uppercase tracking-wide">
                    <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Inward Hub Arrival</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Inward Receipt</span>
                      <span className="font-bold text-blue-700">{item.inwardNo || '-'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Arrival Date</span>
                      <span className="font-bold text-slate-800">
                        {item.inwardDate && item.inwardDate !== '-' ? formatDate(item.inwardDate) : '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Incoming Vehicle</span>
                      <span className="font-mono font-bold text-slate-900">{item.inwardVehicleNo && item.inwardVehicleNo !== '-' ? item.inwardVehicleNo : (item.vehicleNo || '-')}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Inward Driver</span>
                      <span className="font-bold text-slate-800 truncate block">{item.inwardDriverName && item.inwardDriverName !== '-' ? item.inwardDriverName : (item.driverName || '-')}</span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Transporter Agency</span>
                      <span className="font-bold text-slate-800 truncate block">{item.inwardTransporterName || item.transporterName || '-'}</span>
                    </div>
                    {item.ownerName && item.ownerName !== '-' && (
                      <div className="col-span-2">
                        <span className="text-[10px] text-slate-400 font-bold block uppercase">Vehicle Owner</span>
                        <span className="font-bold text-slate-800 truncate block">{item.ownerName}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* 3. Outward Dispatch & Delivery */}
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200/80 space-y-2.5">
                  <div className="flex items-center space-x-2 pb-2 border-b border-slate-200 text-slate-800 font-black text-xs uppercase tracking-wide">
                    <ArrowUpRight className="w-3.5 h-3.5 text-purple-600" />
                    <span>Outward Dispatch / Delivery</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Outward / Stock-Out</span>
                      <span className={`font-bold ${item.outwardNo && item.outwardNo !== '-' ? 'text-purple-700' : 'text-slate-400'}`}>
                        {item.outwardNo && item.outwardNo !== '-' ? item.outwardNo : 'Not Dispatched Yet'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Dispatch Date</span>
                      <span className="font-bold text-slate-800">
                        {item.outwardDate && item.outwardDate !== '-' ? formatDate(item.outwardDate) : '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Outward Transporter</span>
                      <span className="font-bold text-slate-800 truncate block">
                        {item.outwardTransporterName || (item.recordCategory === 'outward_item' ? item.transporterName : '-')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Origin Station</span>
                      <span className="font-bold text-slate-800 truncate block">
                        {item.outwardFromStation || (item.recordCategory === 'outward_item' ? (item.fromStation || item.from) : '-')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Delivery Vehicle</span>
                      <span className="font-mono font-bold text-slate-900">{item.outwardVehicleNo && item.outwardVehicleNo !== '-' ? item.outwardVehicleNo : (item.recordCategory === 'outward_item' ? item.vehicleNo : '-')}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Delivery Driver</span>
                      <span className="font-bold text-slate-800 truncate block">{item.outwardDriverName && item.outwardDriverName !== '-' ? item.outwardDriverName : (item.recordCategory === 'outward_item' ? item.driverName : '-')}</span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Delivery Person</span>
                      <span className="font-bold text-slate-800 truncate block">{item.deliveryPersonName || '-'}</span>
                    </div>
                  </div>
                </div>

                {/* 4. Financial & Freight Breakdown */}
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200/80 space-y-2.5">
                  <div className="flex items-center space-x-2 pb-2 border-b border-slate-200 text-slate-800 font-black text-xs uppercase tracking-wide">
                    <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Freight &amp; Payment Breakdown</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">To Pay Freight</span>
                      <span className="font-black text-rose-600 text-sm">{formatCurrency(toPay)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Paid Freight</span>
                      <span className="font-black text-sky-600 text-sm">{formatCurrency(paid)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">T.B.B. (Billed)</span>
                      <span className="font-black text-indigo-600 text-sm">{formatCurrency(tbb)}</span>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-slate-200">
                      <span className="text-[10px] text-slate-400 font-bold block uppercase">Total Freight</span>
                      <span className="font-black text-slate-900 text-sm">{formatCurrency(totalFreight)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Actions Footer */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-200">
                <div>
                  {isPending && (
                    <button
                      onClick={() => {
                        setViewingItem(null);
                        navigate('/outward/new', { state: { prefillLR: item.lrNo } });
                      }}
                      className="w-full sm:w-auto px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition-colors flex items-center justify-center space-x-1.5 shadow-xs"
                    >
                      <ArrowUpRight className="w-4 h-4" />
                      <span>Dispatch LR in Outward</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center space-x-2">
                  <button
                    onClick={() => handlePrintLR(item)}
                    className="flex-1 sm:flex-none px-4 py-2 bg-blue-700 text-white font-bold rounded-xl hover:bg-blue-800 transition-colors flex items-center justify-center space-x-1.5 text-xs shadow-xs"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print Consignment LR</span>
                  </button>
                  <button
                    onClick={() => setViewingItem(null)}
                    className="flex-1 sm:flex-none px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Modal for viewing Inward / Outward Receipt Details from Search */}
      {viewingReceipt && (
        <Modal
          isOpen={!!viewingReceipt}
          onClose={() => setViewingReceipt(null)}
          title={
            viewingReceipt.type === 'inward'
              ? `Inward Receipt Details #${viewingReceipt.data.inwardNo}`
              : viewingReceipt.type === 'stock_out'
              ? `Stock-Out Receipt Details #${viewingReceipt.data.outwardNo}`
              : `Outward Receipt Details #${viewingReceipt.data.outwardNo}`
          }
          maxWidth="max-w-3xl"
        >
          {(() => {
            const receipt = viewingReceipt.data;
            const isInward = viewingReceipt.type === 'inward';
            const isStockOut = viewingReceipt.type === 'stock_out' || receipt.isStockOut;
            const childItems = isInward
              ? (inwardItems || []).filter((i) => i.inwardId === receipt.id || i.inwardNo === receipt.inwardNo)
              : (outwardItems || []).filter((i) => i.outwardId === receipt.id || i.outwardNo === receipt.outwardNo);
            const totalFreight =
              (Number(receipt.totalToPay) || 0) +
              (Number(receipt.totalTbb) || 0) +
              (Number(receipt.totalPaid) || 0);

            return (
              <div className="space-y-4 text-xs text-slate-700">
                {/* Hero Header Banner */}
                <div
                  className={`p-4 sm:p-5 rounded-2xl text-white shadow-xs ${
                    isInward
                      ? 'bg-gradient-to-r from-[#061944] to-[#1E3A8A]'
                      : isStockOut
                      ? 'bg-gradient-to-r from-[#4A1D24] to-[#7A271A]'
                      : 'bg-gradient-to-r from-[#061944] to-[#2D3661]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-wider text-blue-200">
                        {isInward ? 'Inward Arrival Receipt' : isStockOut ? 'Stock-Out Direct Dispatch' : 'Outward Delivery Receipt'}
                      </span>
                      <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white flex items-center space-x-2">
                        <span>#{receipt.inwardNo || receipt.outwardNo}</span>
                      </h2>
                      <p className="text-xs text-blue-100 font-medium mt-0.5">
                        Date: <strong>{formatDate(receipt.date)}</strong> &bull; Station: <strong>{receipt.from || receipt.station || '-'}</strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5">
                      <span className="px-3 py-1 rounded-full text-xs font-black uppercase bg-white/20 text-white border border-white/30 shadow-xs">
                        {childItems.length} {childItems.length === 1 ? 'LR Item' : 'LR Items'}
                      </span>
                      <div className="flex items-center space-x-2 text-[11px] text-blue-100 font-bold mt-1">
                        <span className="bg-white/10 px-2 py-0.5 rounded">{receipt.totalQty || 0} Packages</span>
                        <span className="bg-white/10 px-2 py-0.5 rounded text-amber-300">{formatCurrency(totalFreight)}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div>
                    <span className="text-slate-400 font-bold uppercase block text-[10px]">
                      {isInward ? 'Inward No.' : isStockOut ? 'Stock-Out No.' : 'Outward No.'}
                    </span>
                    <span className="font-black text-slate-900 text-sm">
                      {receipt.inwardNo || receipt.outwardNo}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold uppercase block text-[10px]">
                      {isInward ? 'Arrival Date' : 'Dispatch Date'}
                    </span>
                    <span className="font-bold text-slate-800">{formatDate(receipt.date)}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold uppercase block text-[10px]">Transporter Name</span>
                    <span className="font-bold text-slate-800 truncate block">{receipt.transporterName || receipt.outwardTransporterName || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold uppercase block text-[10px]">
                      {isInward ? 'Origin Station' : 'Origin Station'}
                    </span>
                    <span className="font-bold text-slate-800">{receipt.from || receipt.station || receipt.fromStation || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold uppercase block text-[10px]">Vehicle No.</span>
                    <span className="font-black text-sky-700 font-mono">{receipt.vehicleNo || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold uppercase block text-[10px]">Driver Name</span>
                    <span className="font-bold text-slate-800 truncate block">{receipt.driverName || '-'}</span>
                  </div>
                  {isInward ? (
                    <div>
                      <span className="text-slate-400 font-bold uppercase block text-[10px]">Vehicle Owner</span>
                      <span className="font-bold text-slate-800 truncate block">{receipt.ownerName || '-'}</span>
                    </div>
                  ) : (
                    <div>
                      <span className="text-slate-400 font-bold uppercase block text-[10px]">Delivery Person</span>
                      <span className="font-bold text-slate-800 truncate block">{receipt.deliveryPersonName || '-'}</span>
                    </div>
                  )}
                  {isInward && (
                    <div>
                      <span className="text-slate-400 font-bold uppercase block text-[10px]">Memo No.</span>
                      <span className="font-bold text-slate-800 font-mono">{receipt.memoNo || '-'}</span>
                    </div>
                  )}
                  <div>
                    <span className="text-slate-400 font-bold uppercase block text-[10px]">Total Freight</span>
                    <span className="font-black text-emerald-700 text-sm">{formatCurrency(totalFreight)}</span>
                  </div>
                </div>

                {/* Associated Child LRs Table */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-black text-slate-700 uppercase tracking-wider text-[11px]">
                      Associated LR Consignments ({childItems.length})
                    </h4>
                  </div>

                  {childItems.length === 0 ? (
                    <div className="p-4 sm:p-5 rounded-xl border border-dashed border-amber-300 bg-amber-50/60 text-center space-y-2">
                      <p className="font-bold text-amber-900 text-xs">
                        No LR items are currently attached to this receipt.
                      </p>
                      <p className="text-[11px] text-amber-700">
                        This receipt header exists with {receipt.totalQty || 0} packages recorded. You can edit this receipt to attach or update LR items.
                      </p>
                      <button
                        onClick={() => {
                          setViewingReceipt(null);
                          if (isInward) {
                            handleEditInwardFromSearch(receipt);
                          } else {
                            handleEditOutwardFromSearch(receipt);
                          }
                        }}
                        className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg transition-colors shadow-2xs inline-flex items-center space-x-1.5"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit Receipt &amp; Add LR Items</span>
                      </button>
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-60">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-slate-100 text-slate-700 font-black uppercase border-b border-slate-200">
                          <tr>
                            <th className="p-2">LR No.</th>
                            <th className="p-2">Consignor</th>
                            <th className="p-2">Consignee</th>
                            <th className="p-2">CT To</th>
                            <th className="p-2 text-center">PKG</th>
                            <th className="p-2 text-right">To Pay</th>
                            <th className="p-2 text-right">TBB</th>
                            <th className="p-2 text-right">Paid</th>
                            <th className="p-2 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {childItems.map((lr, idx) => (
                            <tr key={lr.id || idx} className="hover:bg-blue-50/40">
                              <td className="p-2 font-black text-blue-700">#{lr.lrNo}</td>
                              <td className="p-2 font-medium truncate max-w-[120px]">{lr.consignorName || '-'}</td>
                              <td className="p-2 font-bold truncate max-w-[120px]">{lr.consigneeName || '-'}</td>
                              <td className="p-2 font-bold text-[#3956D4]">{lr.ctTo || '-'}</td>
                              <td className="p-2 text-center font-black">{lr.pkg}</td>
                              <td className="p-2 text-right font-bold text-rose-600">{formatCurrency(lr.toPayAmount)}</td>
                              <td className="p-2 text-right font-bold text-indigo-600">{formatCurrency(lr.tbbAmount)}</td>
                              <td className="p-2 text-right font-bold text-sky-600">{formatCurrency(lr.paidAmount)}</td>
                              <td className="p-2 text-center">
                                <StatusBadge status={lr.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Modal Footer Actions */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-200">
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => {
                        setViewingReceipt(null);
                        if (isInward) {
                          handleEditInwardFromSearch(receipt);
                        } else {
                          handleEditOutwardFromSearch(receipt);
                        }
                      }}
                      className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs transition-colors flex items-center justify-center space-x-1.5 shadow-2xs"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit Receipt</span>
                    </button>
                    <button
                      onClick={() => {
                        setViewingReceipt(null);
                        handleNavigateToAllEntries(
                          isInward ? 'inward_headers' : isStockOut ? 'stock_out_headers' : 'outward_headers',
                          receipt.inwardNo || receipt.outwardNo
                        );
                      }}
                      className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors flex items-center justify-center space-x-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>All Entries</span>
                    </button>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => {
                        if (isInward) {
                          handlePrintInward(receipt);
                        } else {
                          handlePrintOutward(receipt);
                        }
                      }}
                      className="px-4 py-2 bg-slate-800 text-white font-bold rounded-xl hover:bg-slate-900 transition-colors flex items-center justify-center space-x-1.5 text-xs shadow-xs"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Print Receipt</span>
                    </button>
                    <button
                      onClick={() => setViewingReceipt(null)}
                      className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}
    </div>
  );
};
