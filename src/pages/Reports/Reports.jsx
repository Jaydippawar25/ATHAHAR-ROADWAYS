import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { FileText, Eye, FileSpreadsheet, Printer, Package, Wallet, CheckCircle2 } from 'lucide-react';
import { DataTable } from '../../components/common/DataTable';
import { Modal } from '../../components/common/Modal';
import { StatusBadge } from '../../components/common/StatusBadge';
import { exportToExcel, exportToPDF, printRecordDetails } from '../../services/exportService';
import { formatDate } from '../../utils/dateUtils';
import { formatCurrency, compareDescendingDocNo, parseNumericCode } from '../../utils/numberUtils';

export const Reports = () => {
  const { inwards, inwardItems, pendingStock, outwardItems } = useApp();
  const [reportType, setReportType] = useState('inward'); // 'inward' | 'pending' | 'delivered'
  const [viewingRecord, setViewingRecord] = useState(null);

  const handleExportRowExcel = (row) => {
    const cols = columns.filter((c) => c.key !== 'actions');
    exportToExcel([row], `Report_LR_${row.lrNo}`, cols);
  };

  const handlePrintRecord = (row) => {
    printRecordDetails({
      title: `LR Report Details #${row.lrNo}`,
      fields: [
        { label: 'LR No.', value: row.lrNo },
        { label: 'Inward Date', value: formatDate(row.inwardDate || row.date) },
        { label: 'Outward Date', value: formatDate(row.outwardDate) },
        { label: 'Memo No.', value: row.memoNo || '-' },
        { label: 'CT To', value: row.ctTo || '-' },
        { label: 'Status', value: row.status },
        { label: 'Consignor', value: row.consignorName || '-' },
        { label: 'Consignee', value: row.consigneeName || '-' },
        { label: 'Packages', value: `${row.pkg || 0} Pkgs` },
        { label: 'To Pay', value: formatCurrency(row.toPayAmount) },
        { label: 'T.B.B', value: formatCurrency(row.tbbAmount) },
        { label: 'Paid', value: formatCurrency(row.paidAmount) },
        ...(Number(row.crossingFreight) > 0 ? [{ label: 'Crossing Fr.', value: formatCurrency(row.crossingFreight) }] : []),
      ],
    });
  };

  const columns = [
    {
      label: 'LR No.',
      key: 'lrNo',
      render: (row) => (
        <span className="font-extrabold text-[#1d4ed8] tracking-tight bg-blue-50/70 border border-blue-200/60 px-2 py-0.5 rounded">
          {row.lrNo}
        </span>
      ),
    },
    { label: 'Inward Date', key: 'inwardDate', type: 'date' },
    { label: 'Outward Date', key: 'outwardDate', type: 'date' },
    {
      label: 'Memo No.',
      key: 'memoNo',
      render: (row) => (
        <span className="font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded text-xs">
          {row.memoNo || '-'}
        </span>
      ),
    },
    { label: 'CT To', key: 'ctTo' },
    { label: 'Consignor', key: 'consignorName' },
    { label: 'Consignee', key: 'consigneeName' },
    {
      label: 'PKG',
      key: 'pkg',
      render: (row) => (
        <span className="font-extrabold text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
          {row.pkg || 0}
        </span>
      ),
    },
    { label: 'To Pay', key: 'toPayAmount', type: 'currency' },
    { label: 'T.B.B', key: 'tbbAmount', type: 'currency' },
    { label: 'Paid', key: 'paidAmount', type: 'currency' },
    {
      label: 'Crossing',
      key: 'crossingFreight',
      type: 'currency',
      render: (row) => (
        <span>{Number(row.crossingFreight) > 0 ? formatCurrency(row.crossingFreight) : '-'}</span>
      ),
    },
    { label: 'Status', key: 'status', type: 'status', width: 'min-w-[96px]' },
    {
      label: 'Actions',
      key: 'actions',
      render: (row) => (
        <div className="flex items-center justify-center space-x-1">
          <button
            onClick={() => setViewingRecord(row)}
            className="p-1.5 text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
            title="View LR Details"
          >
            <Eye className="w-4 h-4" />
          </button>
        </div>
      ),
    },
  ];

  const reportTitle =
    reportType === 'pending'
      ? 'Pending Stock Register'
      : reportType === 'delivered'
      ? 'Completed Deliveries Report'
      : 'All Inward Items Report';

  const { currentData, totalRecords, totalPackages, totalToPay, totalPaid, totalTbb } = useMemo(() => {
    const rawData =
      reportType === 'pending'
        ? pendingStock
        : reportType === 'delivered'
        ? outwardItems
        : inwardItems;

    // Build O(1) lookup Maps instead of O(N*M) nested .find() scans
    const inwardsMap = new Map();
    for (const inw of inwards || []) {
      if (!inw) continue;
      if (inw.id) inwardsMap.set(String(inw.id), inw);
      if (inw.inwardNo) inwardsMap.set(String(inw.inwardNo), inw);
    }

    const inwardItemById = new Map();
    const inwardItemsByLR = new Map();
    for (const inwItem of inwardItems || []) {
      if (!inwItem) continue;
      if (inwItem.id) inwardItemById.set(String(inwItem.id), inwItem);
      const lrKey = String(inwItem.lrNo ?? '').trim().toLowerCase();
      if (lrKey) {
        if (!inwardItemsByLR.has(lrKey)) inwardItemsByLR.set(lrKey, []);
        inwardItemsByLR.get(lrKey).push(inwItem);
      }
    }

    const enriched = (rawData || []).map((item) => {
      if (item.memoNo) return item;
      const parentInw =
        (item.inwardId && inwardsMap.get(String(item.inwardId))) ||
        (item.inwardNo && inwardsMap.get(String(item.inwardNo)));
      let matchingInwItem = item.inwardItemId ? inwardItemById.get(String(item.inwardItemId)) : null;
      if (!matchingInwItem) {
        const candidates = inwardItemsByLR.get(String(item.lrNo ?? '').trim().toLowerCase()) || [];
        matchingInwItem = candidates.find(
          (inwItem) =>
            (!item.outwardNo || !inwItem.outwardNo || item.outwardNo === inwItem.outwardNo) &&
            (!item.transporterName || !inwItem.transporterName || inwItem.transporterName === item.transporterName)
        );
      }
      return {
        ...item,
        memoNo: item.memoNo || matchingInwItem?.memoNo || parentInw?.memoNo || '-',
      };
    });

    enriched.sort((a, b) => {
      const docA = a.inwardNo && a.inwardNo !== '-' ? a.inwardNo : (a.outwardNo && a.outwardNo !== '-' ? a.outwardNo : '');
      const docB = b.inwardNo && b.inwardNo !== '-' ? b.inwardNo : (b.outwardNo && b.outwardNo !== '-' ? b.outwardNo : '');
      const cmp = compareDescendingDocNo(docA, docB, a.inwardDate || a.date, b.inwardDate || b.date, a.id, b.id);
      if (cmp !== 0) return cmp;
      return parseNumericCode(b.lrNo) - parseNumericCode(a.lrNo);
    });

    let pkgSum = 0;
    let toPaySum = 0;
    let paidSum = 0;
    let tbbSum = 0;
    for (const item of enriched) {
      pkgSum += Number(item.pkg) || 0;
      toPaySum += Number(item.toPayAmount) || 0;
      paidSum += Number(item.paidAmount) || 0;
      tbbSum += Number(item.tbbAmount) || 0;
    }

    return {
      currentData: enriched,
      totalRecords: enriched.length,
      totalPackages: pkgSum,
      totalToPay: toPaySum,
      totalPaid: paidSum,
      totalTbb: tbbSum,
    };
  }, [reportType, inwardItems, pendingStock, outwardItems, inwards]);

  return (
    <div className="space-y-6">
      {/* ROYAL NAVY & BLUE HERO BANNER */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#061944] via-[#102256] to-[#2D3661] p-6 text-white shadow-xl border border-blue-900/40">
        <div className="h-1 highway-accent-line absolute top-0 left-0 right-0" />
        <div className="absolute -top-16 -right-16 w-56 h-56 bg-[#3956D4]/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-16 -left-16 w-56 h-56 bg-[#2D3661]/40 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center space-x-2 text-[10px] font-extrabold tracking-widest uppercase text-[#3956D4]">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>ANALYTICS & AUDIT HUB</span>
              <span className="text-blue-200/50">•</span>
              <span className="text-blue-100 font-mono">FINANCIAL AUDIT ENGINE</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight mt-1">
              Transport Performance Reports
            </h1>
            <p className="text-xs text-blue-100/80 mt-1 max-w-xl font-medium">
              Inspect historical LR movements, reconcile pending freight receivables, and export detailed spreadsheets.
            </p>
          </div>

          {/* Quick Filter Switcher Pills */}
          <div className="flex items-center p-1 bg-white/10 backdrop-blur-md rounded-xl border border-white/20 overflow-x-auto no-scrollbar w-full md:w-auto text-xs font-bold">
            <button
              onClick={() => setReportType('inward')}
              className={`px-3 sm:px-3.5 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap flex-1 md:flex-none text-center ${
                reportType === 'inward'
                  ? 'bg-white text-[#061944] shadow-md font-black'
                  : 'text-white/80 hover:text-white hover:bg-white/10'
              }`}
            >
              Inward Register
            </button>
            <button
              onClick={() => setReportType('pending')}
              className={`px-3 sm:px-3.5 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap flex-1 md:flex-none text-center ${
                reportType === 'pending'
                  ? 'bg-[#7A4F05] text-white shadow-md font-black'
                  : 'text-white/80 hover:text-white hover:bg-white/10'
              }`}
            >
              Pending Stock
            </button>
            <button
              onClick={() => setReportType('delivered')}
              className={`px-3 sm:px-3.5 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap flex-1 md:flex-none text-center ${
                reportType === 'delivered'
                  ? 'bg-[#3956D4] text-white shadow-md font-black'
                  : 'text-white/80 hover:text-white hover:bg-white/10'
              }`}
            >
              Delivered Registry
            </button>
          </div>
        </div>
      </div>

      {/* 4 SUMMARY METRIC KPI CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {/* Card 1: Active Registry Count */}
        <div className="bg-white rounded-xl sm:rounded-2xl p-3 sm:p-5 border border-slate-200 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider truncate">
              {reportType === 'inward'
                ? 'INWARD LRS'
                : reportType === 'pending'
                ? 'PENDING STOCK'
                : 'DISPATCHED LRS'}
            </span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center flex-shrink-0">
              <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div>
            <div className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight truncate">{totalRecords}</div>
            <div className="text-[10px] sm:text-[11px] font-medium text-slate-400 mt-0.5 truncate">Active records</div>
          </div>
        </div>

        {/* Card 2: Total Package Volume */}
        <div className="bg-white rounded-xl sm:rounded-2xl p-3 sm:p-5 border border-slate-200 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider truncate">TOTAL PACKAGES</span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center flex-shrink-0">
              <Package className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div>
            <div className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight truncate">{totalPackages} Pkgs</div>
            <div className="text-[10px] sm:text-[11px] font-medium text-slate-400 mt-0.5 truncate">Physical freight</div>
          </div>
        </div>

        {/* Card 3: To Pay Receivables */}
        <div className="bg-white rounded-xl sm:rounded-2xl p-3 sm:p-5 border border-slate-200 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider truncate">TO PAY FREIGHT</span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0">
              <Wallet className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div>
            <div className="text-xl sm:text-2xl font-black text-amber-600 tracking-tight tabular-nums whitespace-nowrap overflow-visible" title={formatCurrency(totalToPay)}>{formatCurrency(totalToPay)}</div>
            <div className="text-[10px] sm:text-[11px] font-medium text-slate-400 mt-0.5">Due on delivery</div>
          </div>
        </div>

        {/* Card 4: Settled / Paid Amount */}
        <div className="bg-white rounded-xl sm:rounded-2xl p-3 sm:p-5 border border-slate-200 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider">PAID &amp; TBB</span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div>
            <div className="text-xl sm:text-2xl font-black text-emerald-600 tracking-tight tabular-nums whitespace-nowrap overflow-visible" title={formatCurrency(totalPaid + totalTbb)}>{formatCurrency(totalPaid + totalTbb)}</div>
            <div className="text-[10px] sm:text-[11px] font-medium text-slate-400 mt-0.5">Paid: {formatCurrency(totalPaid)}</div>
          </div>
        </div>
      </div>

      {/* DATA TABLE */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-4">
        <DataTable
          columns={columns}
          data={currentData}
          searchPlaceholder={`Search ${reportTitle}...`}
          onExportExcel={(data) => exportToExcel(data, reportTitle.replace(/\s+/g, '_'), columns.filter((c) => c.key !== 'actions'))}
          onExportPDF={(data) => exportToPDF(reportTitle, columns.filter((c) => c.key !== 'actions'), data, reportTitle.replace(/\s+/g, '_'))}
        />
      </div>

      {/* VIEW MODAL */}
      <Modal
        isOpen={!!viewingRecord}
        onClose={() => setViewingRecord(null)}
        title={`LR Report Details #${viewingRecord?.lrNo}`}
        maxWidth="max-w-2xl"
      >
        {viewingRecord && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">LR No.</span>
                <span className="font-black text-[#1d4ed8] text-sm">{viewingRecord.lrNo}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">Inward Date</span>
                <span className="font-bold text-slate-800">{formatDate(viewingRecord.inwardDate || viewingRecord.date)}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">Outward Date</span>
                <span className="font-bold text-slate-800">{formatDate(viewingRecord.outwardDate)}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">Memo No.</span>
                <span className="font-bold text-slate-800">{viewingRecord.memoNo || '-'}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">CT To</span>
                <span className="font-bold text-slate-800">{viewingRecord.ctTo || '-'}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">Status</span>
                <StatusBadge status={viewingRecord.status} />
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">Consignor</span>
                <span className="font-bold text-slate-800">{viewingRecord.consignorName || '-'}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">Consignee</span>
                <span className="font-bold text-slate-800">{viewingRecord.consigneeName || '-'}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">Packages</span>
                <span className="font-black text-slate-900">{viewingRecord.pkg || 0} Pkgs</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">To Pay</span>
                <span className="font-bold text-amber-700">{formatCurrency(viewingRecord.toPayAmount)}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">T.B.B</span>
                <span className="font-bold text-sky-700">{formatCurrency(viewingRecord.tbbAmount)}</span>
              </div>
              <div>
                <span className="text-slate-400 font-bold uppercase block text-[10px]">Paid</span>
                <span className="font-bold text-emerald-700">{formatCurrency(viewingRecord.paidAmount)}</span>
              </div>
              {Number(viewingRecord.crossingFreight) > 0 && (
                <div>
                  <span className="text-slate-400 font-bold uppercase block text-[10px]">Crossing Freight</span>
                  <span className="font-bold text-purple-700">{formatCurrency(viewingRecord.crossingFreight)}</span>
                </div>
              )}
            </div>

            <div className="flex justify-end space-x-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => handlePrintRecord(viewingRecord)}
                className="px-4 py-2 bg-[#1d4ed8] hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs flex items-center cursor-pointer transition-all"
              >
                <Printer className="w-4 h-4 mr-1.5" />
                <span>Print LR Memo</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportRowExcel(viewingRecord)}
                className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-xs cursor-pointer transition-all"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={() => setViewingRecord(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer transition-all"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
