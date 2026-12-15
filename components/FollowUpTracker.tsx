import React, { useState, useEffect, useMemo, useRef } from 'react';
import { GuestFollowUp, FollowUpEntry, FollowUpIntervalConfig, User } from '../types';
import {
  Search,
  Plus,
  Calendar,
  UserCheck,
  CheckCircle2,
  Clock,
  AlertCircle,
  Edit2,
  Trash2,
  X,
  Save,
  FileDown,
  MessageSquare,
  Lock,
  Check,
  Upload,
  Download,
  SlidersHorizontal,
  RotateCcw,
  FileSpreadsheet
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { drawPdfHeader, getCachedPdfLogo, preparePdfLogo } from '../services/pdfLogo';
import {
  DEFAULT_FOLLOW_UP_INTERVALS,
  FollowUpScheduleResult,
  addUtcDays,
  computeFollowUpSchedule,
  formatResortDate,
  getLocalTodayIso,
  normalizeFollowUpIntervals,
  parseUtcDate,
} from '../services/followUpSettings';

export { getLocalTodayIso, formatResortDate, computeFollowUpSchedule };
export type { FollowUpScheduleResult };

interface FollowUpTrackerProps {
  followUps: GuestFollowUp[];
  users: User[];
  currentUser: User;
  logoUrl?: string;
  followUpIntervals?: FollowUpIntervalConfig;
  canManageFollowUps: boolean;
  canViewAllFollowUps: boolean;
  canUpdateRemarks: boolean;
  canExportData?: boolean;
  onAddFollowUp: (
    payload: Omit<GuestFollowUp, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onBulkImportFollowUps?: (
    payloads: Omit<GuestFollowUp, 'id' | 'createdAt' | 'updatedAt'>[]
  ) => Promise<void>;
  onUpdateFollowUp: (
    id: string,
    updates: Partial<GuestFollowUp>
  ) => Promise<void>;
  onDeleteFollowUp: (id: string) => Promise<void>;
  onSaveFollowUpIntervals?: (
    config: FollowUpIntervalConfig,
    recalculatePending: boolean
  ) => Promise<boolean>;
}

const FOLLOW_UP_GSA_ROLES: Set<string> = new Set([
  'GSA',
  'Senior GSA',
  'FO Executive',
  'Executive',
  'Asst. FOM',
  'Front Office Manager',
]);

const formatFirstFollowUpLabel = (days: number): string => {
  if (days <= 0) return 'Arrival Day';
  if (days === 1) return '1 Day After Arrival';
  return `${days} Days After Arrival`;
};

const formatSecondFollowUpLabel = (intervals: FollowUpIntervalConfig): string => {
  if (intervals.secondFollowUpMode === 'fixed_days') {
    const d = intervals.secondFollowUpDaysAfterArrival;
    return d === 1 ? '1 Day After Arrival' : `${d} Days After Arrival`;
  }
  return 'Mid-Stay';
};

const formatPreDepLabel = (days: number): string => {
  if (days <= 0) return 'Departure Day';
  if (days === 1) return 'Day Before Departure';
  return `${days} Days Before Departure`;
};

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const toValidIsoDate = (year: number, month: number, day: number): string | null => {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

export const parseFlexibleDateToIso = (raw: string): string | null => {
  const s = (raw || '').trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return toValidIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));

  // DD/MM/YYYY or DD-MM-YYYY
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) return toValidIsoDate(Number(m[3]), Number(m[2]), Number(m[1]));

  // DD-MMM-YYYY or DD MMM YYYY (e.g. 14-Dec-2026)
  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]+)[-\s](\d{4})$/);
  if (m) {
    const mon = MONTH_MAP[m[2].toLowerCase()];
    if (mon) return toValidIsoDate(Number(m[3]), mon, Number(m[1]));
  }

  return null;
};

export const parseCsvText = (text: string): string[][] => {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
};

const parseContactsBoolean = (raw?: string): boolean => {
  const val = (raw || '').trim().toLowerCase();
  return val === 'yes' || val === 'true' || val === '1' || val === 'y';
};

interface ParsedCsvPreviewRow {
  rowNumber: number;
  roomNumber: string;
  roomMove: string;
  guestName: string;
  arrivalDate: string;
  departureDate: string;
  assignedGsaId?: string;
  assignedGsaName: string;
  contactsTaken: boolean;
  remarks: string;
  stayDays: number;
  followUpCount: number;
  error?: string;
  warning?: string;
}

export type GuestStayStatus = 'Expected' | 'In-House' | 'Due-Out' | 'Checked-Out';

export const getGuestStayStatus = (
  arrivalDate: string,
  departureDate: string,
  todayIso: string
): GuestStayStatus => {
  if (!arrivalDate || !departureDate) return 'In-House';
  if (todayIso < arrivalDate) return 'Expected';
  if (todayIso === departureDate) return 'Due-Out';
  if (todayIso > departureDate) return 'Checked-Out';
  return 'In-House';
};

type SlotKey = 'followUp1' | 'followUp2' | 'followUp3';

interface GuestDetailsRowProps {
  record: GuestFollowUp;
  stayStatus: GuestStayStatus;
  canEdit: boolean;
  savingKey: string | null;
  onUpdateDetails: (updates: Partial<GuestFollowUp>, keySuffix: string) => Promise<void>;
}

const GuestDetailsRow: React.FC<GuestDetailsRowProps> = ({
  record,
  stayStatus,
  canEdit,
  savingKey,
  onUpdateDetails,
}) => {
  const [editingRoomMove, setEditingRoomMove] = useState(false);
  const [draftRoomMove, setDraftRoomMove] = useState(record.roomMove || '');
  const [editingRemarks, setEditingRemarks] = useState(false);
  const [draftRemarks, setDraftRemarks] = useState(record.remarks || '');

  useEffect(() => {
    setDraftRoomMove(record.roomMove || '');
  }, [record.roomMove]);

  useEffect(() => {
    setDraftRemarks(record.remarks || '');
  }, [record.remarks]);

  const statusVisual = (() => {
    switch (stayStatus) {
      case 'In-House':
        return {
          textClass: 'text-emerald-700',
          icon: <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />,
        };
      case 'Due-Out':
        return {
          textClass: 'text-amber-700',
          icon: <Clock size={14} className="text-amber-600 shrink-0" />,
        };
      case 'Expected':
        return {
          textClass: 'text-sky-700',
          icon: <Calendar size={14} className="text-sky-600 shrink-0" />,
        };
      case 'Checked-Out':
      default:
        return {
          textClass: 'text-slate-600',
          icon: <Check size={14} className="text-slate-500 shrink-0" />,
        };
    }
  })();

  const isSavingRoomMove = savingKey === `${record.id}-roomMove`;
  const isSavingContacts = savingKey === `${record.id}-contactsTaken`;
  const isSavingRemarks = savingKey === `${record.id}-remarks`;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 p-3.5 rounded-xl bg-gray-50/70 border border-gray-200/80">
      {/* Guest Status */}
      <div className="lg:col-span-2 space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Status</p>
        <div className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusVisual.textClass}`}>
          {statusVisual.icon}
          <span>{stayStatus}</span>
        </div>
      </div>

      {/* Room Move */}
      <div className="lg:col-span-3 space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Room Move</p>
        {editingRoomMove ? (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={draftRoomMove}
              onChange={(e) => setDraftRoomMove(e.target.value)}
              placeholder="e.g. 204 -> 310"
              className="w-full px-2 py-1 text-xs bg-white border border-gray-200 rounded-md focus:outline-none focus:border-nova-teal text-gray-800"
            />
            <button
              type="button"
              disabled={isSavingRoomMove}
              onClick={async () => {
                await onUpdateDetails({ roomMove: draftRoomMove.trim() }, 'roomMove');
                setEditingRoomMove(false);
              }}
              className="px-2 py-1 bg-nova-teal text-white text-xs font-semibold rounded-md hover:bg-teal-700 disabled:opacity-50 shrink-0"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftRoomMove(record.roomMove || '');
                setEditingRoomMove(false);
              }}
              className="px-1.5 py-1 text-xs text-gray-500 hover:text-gray-700 shrink-0"
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <p className={`text-xs font-medium tabular-nums ${record.roomMove ? 'text-gray-800' : 'text-gray-400 italic'}`}>
              {record.roomMove || 'No room move'}
            </p>
            {canEdit && (
              <button
                type="button"
                onClick={() => setEditingRoomMove(true)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-nova-teal hover:underline shrink-0"
                title={record.roomMove ? 'Edit room move' : 'Add room move'}
              >
                <Edit2 size={11} />
                {record.roomMove ? 'Edit' : 'Add'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Contacts Taken (Yes / No) */}
      <div className="lg:col-span-2 space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Contacts Taken</p>
        {canEdit ? (
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
            <button
              type="button"
              disabled={isSavingContacts}
              onClick={() => {
                if (!record.contactsTaken) {
                  onUpdateDetails({ contactsTaken: true }, 'contactsTaken');
                }
              }}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors disabled:opacity-50 ${
                record.contactsTaken
                  ? 'bg-emerald-600 text-white'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Yes
            </button>
            <button
              type="button"
              disabled={isSavingContacts}
              onClick={() => {
                if (record.contactsTaken) {
                  onUpdateDetails({ contactsTaken: false }, 'contactsTaken');
                }
              }}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors disabled:opacity-50 ${
                !record.contactsTaken
                  ? 'bg-slate-700 text-white'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              No
            </button>
          </div>
        ) : (
          <p className={`text-xs font-semibold ${record.contactsTaken ? 'text-emerald-700' : 'text-gray-600'}`}>
            {record.contactsTaken ? 'Yes' : 'No'}
          </p>
        )}
      </div>

      {/* Guest Remarks */}
      <div className="lg:col-span-5 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Remarks</p>
          {canEdit && !editingRemarks && (
            <button
              type="button"
              onClick={() => setEditingRemarks(true)}
              className="text-[11px] font-semibold text-nova-teal hover:underline inline-flex items-center gap-1"
            >
              <MessageSquare size={11} />
              {record.remarks ? 'Edit' : 'Add Remarks'}
            </button>
          )}
        </div>
        {editingRemarks ? (
          <div className="space-y-1.5">
            <textarea
              value={draftRemarks}
              onChange={(e) => setDraftRemarks(e.target.value)}
              rows={2}
              placeholder="Enter general guest remarks..."
              className="w-full p-2 text-xs bg-white border border-gray-200 rounded-md focus:outline-none focus:border-nova-teal text-gray-800 resize-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraftRemarks(record.remarks || '');
                  setEditingRemarks(false);
                }}
                className="px-2 py-1 text-xs font-semibold text-gray-500 hover:text-gray-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingRemarks}
                onClick={async () => {
                  await onUpdateDetails({ remarks: draftRemarks.trim() }, 'remarks');
                  setEditingRemarks(false);
                }}
                className="px-2.5 py-1 bg-nova-teal text-white text-xs font-semibold rounded-md hover:bg-teal-700 disabled:opacity-50 inline-flex items-center gap-1"
              >
                <Save size={11} />
                Save
              </button>
            </div>
          </div>
        ) : (
          <p className={`text-xs leading-relaxed ${record.remarks ? 'text-gray-700' : 'text-gray-400 italic'}`}>
            {record.remarks || 'No general remarks.'}
          </p>
        )}
      </div>
    </div>
  );
};

interface FollowUpSlotCardProps {
  slotKey: SlotKey;
  title: string;
  entry: FollowUpEntry;
  todayIso: string;
  canEdit: boolean;
  isSaving: boolean;
  onSaveSlot: (slotKey: SlotKey, remarks: string, done: boolean) => Promise<void>;
}

const FollowUpSlotCard: React.FC<FollowUpSlotCardProps> = ({
  slotKey,
  title,
  entry,
  todayIso,
  canEdit,
  isSaving,
  onSaveSlot,
}) => {
  const [draftRemarks, setDraftRemarks] = useState(entry.remarks || '');
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    setDraftRemarks(entry.remarks || '');
  }, [entry.remarks]);

  const statusMeta = (() => {
    if (entry.done) {
      return {
        label: 'Completed',
        textClass: 'text-emerald-700',
        borderClass: 'border-emerald-200 bg-emerald-50/40',
        icon: <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />,
      };
    }
    if (entry.date < todayIso) {
      return {
        label: 'Overdue',
        textClass: 'text-red-700',
        borderClass: 'border-red-200 bg-red-50/40',
        icon: <AlertCircle size={14} className="text-red-600 shrink-0" />,
      };
    }
    if (entry.date === todayIso) {
      return {
        label: 'Due Today',
        textClass: 'text-amber-700',
        borderClass: 'border-amber-200 bg-amber-50/40',
        icon: <Clock size={14} className="text-amber-600 shrink-0" />,
      };
    }
    return {
      label: 'Scheduled',
      textClass: 'text-slate-600',
      borderClass: 'border-slate-200 bg-slate-50/50',
      icon: <Calendar size={14} className="text-slate-400 shrink-0" />,
    };
  })();

  const handleSave = async () => {
    await onSaveSlot(slotKey, draftRemarks.trim(), entry.done);
    setIsEditing(false);
  };

  const handleToggleDone = async () => {
    await onSaveSlot(slotKey, draftRemarks.trim(), !entry.done);
    setIsEditing(false);
  };

  return (
    <div className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 transition-colors ${statusMeta.borderClass}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-gray-800 truncate">{title}</p>
          <div className="flex items-center gap-1.5 text-xs text-gray-500 mt-0.5 tabular-nums">
            <span>{formatResortDate(entry.date)}</span>
            <span aria-hidden="true">·</span>
            <span className={`font-semibold inline-flex items-center gap-1 ${statusMeta.textClass}`}>
              {statusMeta.icon}
              {statusMeta.label}
            </span>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            disabled={isSaving}
            onClick={handleToggleDone}
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 disabled:opacity-50 ${
              entry.done
                ? 'bg-white border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                : 'bg-white border-gray-200 text-gray-700 hover:border-nova-teal hover:text-nova-teal'
            }`}
            title={entry.done ? 'Reopen follow-up' : 'Mark follow-up complete'}
          >
            <Check size={13} />
            {entry.done ? 'Done' : 'Complete'}
          </button>
        )}
      </div>

      {isEditing ? (
        <div className="space-y-2">
          <textarea
            value={draftRemarks}
            onChange={(e) => setDraftRemarks(e.target.value)}
            rows={2}
            placeholder="Enter follow-up remarks..."
            className="w-full p-2.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:border-nova-teal text-gray-800 resize-none"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setDraftRemarks(entry.remarks || '');
                setIsEditing(false);
              }}
              className="px-2.5 py-1 text-xs font-semibold text-gray-500 hover:text-gray-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={handleSave}
              className="px-3 py-1 bg-nova-teal text-white text-xs font-semibold rounded-lg hover:bg-teal-700 transition-colors disabled:opacity-50 inline-flex items-center gap-1"
            >
              <Save size={12} />
              Save
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <p className={`text-xs leading-relaxed ${entry.remarks ? 'text-gray-700' : 'text-gray-400 italic'}`}>
            {entry.remarks || 'No remarks recorded yet.'}
          </p>
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-black/5">
            <span className="text-[11px] text-gray-400 truncate">
              {entry.updatedBy ? `Updated by ${entry.updatedBy}` : 'Awaiting follow-up'}
            </span>
            {canEdit && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="text-xs font-semibold text-nova-teal hover:underline inline-flex items-center gap-1 shrink-0"
              >
                <MessageSquare size={12} />
                {entry.remarks ? 'Edit Remarks' : 'Add Remarks'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const FollowUpTracker: React.FC<FollowUpTrackerProps> = ({
  followUps,
  users,
  currentUser,
  logoUrl,
  followUpIntervals = DEFAULT_FOLLOW_UP_INTERVALS,
  canManageFollowUps,
  canViewAllFollowUps,
  canUpdateRemarks,
  canExportData = true,
  onAddFollowUp,
  onBulkImportFollowUps,
  onUpdateFollowUp,
  onDeleteFollowUp,
  onSaveFollowUpIntervals,
}) => {
  const activeIntervals = useMemo(
    () => normalizeFollowUpIntervals(followUpIntervals),
    [followUpIntervals]
  );
  const canConfigureIntervals =
    currentUser.role === 'Admin' || currentUser.role === 'Front Office Manager';

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedGsaFilter, setSelectedGsaFilter] = useState<string>(
    canViewAllFollowUps ? 'All' : 'MY_GUESTS'
  );
  const [statusFilter, setStatusFilter] = useState<'All' | 'Due Today' | 'Overdue' | 'In-House' | 'Completed'>('In-House');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<GuestFollowUp | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // CSV Bulk Import Modal State
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
  const [csvFileName, setCsvFileName] = useState('');
  const [csvRawText, setCsvRawText] = useState('');
  const [csvFallbackGsaId, setCsvFallbackGsaId] = useState('');
  const [csvRows, setCsvRows] = useState<ParsedCsvPreviewRow[]>([]);
  const [csvParseError, setCsvParseError] = useState<string | null>(null);
  const [isImportingCsv, setIsImportingCsv] = useState(false);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  // Admin Interval Settings Modal State
  const [isIntervalModalOpen, setIsIntervalModalOpen] = useState(false);
  const [draftIntervals, setDraftIntervals] = useState<FollowUpIntervalConfig>(activeIntervals);
  const [recalculatePending, setRecalculatePending] = useState(true);
  const [isSavingIntervals, setIsSavingIntervals] = useState(false);

  // Monthly Report Modal State (based on stay dates)
  const [isMonthlyReportOpen, setIsMonthlyReportOpen] = useState(false);
  const [reportMonthNum, setReportMonthNum] = useState<number>(() => Number(getLocalTodayIso().slice(5, 7)));
  const [reportYearNum, setReportYearNum] = useState<number>(() => Number(getLocalTodayIso().slice(0, 4)));
  const [reportStayBasis, setReportStayBasis] = useState<'overlap' | 'arrival' | 'departure'>('overlap');
  const [reportGsaFilter, setReportGsaFilter] = useState<string>(
    canViewAllFollowUps ? 'All' : 'MY_GUESTS'
  );
  const [reportStatusFilter, setReportStatusFilter] = useState<
    'All' | 'In-House' | 'Checked-Out' | 'Expected' | 'Due-Out' | 'Due Today' | 'Overdue' | 'Completed'
  >('All');

  // Modal Form State
  const [roomNumber, setRoomNumber] = useState('');
  const [roomMove, setRoomMove] = useState('');
  const [guestName, setGuestName] = useState('');
  const [arrivalDate, setArrivalDate] = useState(getLocalTodayIso());
  const [departureDate, setDepartureDate] = useState(addUtcDays(getLocalTodayIso(), 5));
  const [contactsTaken, setContactsTaken] = useState<boolean>(false);
  const [guestRemarks, setGuestRemarks] = useState('');
  const [assignedGsaId, setAssignedGsaId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const todayIso = getLocalTodayIso();

  useEffect(() => {
    if (logoUrl) {
      preparePdfLogo(logoUrl);
    }
  }, [logoUrl]);

  useEffect(() => {
    setSelectedGsaFilter(canViewAllFollowUps ? 'All' : 'MY_GUESTS');
    setReportGsaFilter(canViewAllFollowUps ? 'All' : 'MY_GUESTS');
  }, [canViewAllFollowUps, currentUser.id]);

  // Active GSA / FOE / AFMO / FOM team members shown in Follow Up Tracker GSA dropdowns
  const assignableGsas = useMemo(() => {
    const active = users.filter(
      (u) => u.isActive !== false && FOLLOW_UP_GSA_ROLES.has(u.role)
    );
    const roleRank = (role: string) => {
      if (role === 'GSA' || role === 'Senior GSA') return 0;
      if (role === 'FO Executive' || role === 'Executive') return 1;
      if (role === 'Asst. FOM') return 2;
      return 3; // Front Office Manager
    };
    return [...active].sort((a, b) => {
      const diff = roleRank(a.role) - roleRank(b.role);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
  }, [users]);

  // Distinct GSA / FOE / AFMO / FOM names for the Filter by GSA Name selector
  const gsaFilterOptions = useMemo(() => {
    const names = new Set<string>();
    assignableGsas.forEach((u) => {
      if (u.name?.trim()) names.add(u.name.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [assignableGsas]);

  const formatMonthLabel = (yyyyMm: string): string => {
    const [y, m] = yyyyMm.split('-').map(Number);
    if (!y || !m) return yyyyMm;
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${months[m - 1]} ${y}`;
  };

  const isGuestAssignedToUser = (record: GuestFollowUp, user: User) => {
    if (record.assignedGsaId && record.assignedGsaId === user.id) return true;
    const assignedName = (record.assignedGsaName || '').trim().toLowerCase();
    return (
      assignedName !== '' &&
      assignedName !== 'unassigned' &&
      (assignedName === user.name.trim().toLowerCase() ||
        assignedName === user.username.trim().toLowerCase())
    );
  };

  const getRecordSlots = (record: GuestFollowUp): { key: SlotKey; title: string; entry: FollowUpEntry }[] => {
    const schedule = computeFollowUpSchedule(
      record.arrivalDate,
      record.departureDate,
      activeIntervals
    );

    if (schedule.isShortStay) {
      return [
        { key: 'followUp1', title: 'Follow-Up 1 · 2nd Day', entry: record.followUp1 },
      ];
    }

    const f1Label = formatFirstFollowUpLabel(activeIntervals.firstFollowUpDaysAfterArrival);
    const f2MidLabel = formatSecondFollowUpLabel(activeIntervals);
    const preDepLabel = formatPreDepLabel(activeIntervals.preDepartureDaysBefore);

    if (schedule.isLongStay) {
      return [
        { key: 'followUp1', title: `Follow-Up 1 · ${f1Label}`, entry: record.followUp1 },
        { key: 'followUp2', title: `Follow-Up 2 · ${f2MidLabel}`, entry: record.followUp2 },
        {
          key: 'followUp3',
          title: `Follow-Up 3 · ${preDepLabel}`,
          entry: record.followUp3 || {
            date: schedule.followUp3Date || record.departureDate,
            done: false,
            remarks: '',
          },
        },
      ];
    }
    return [
      { key: 'followUp1', title: `Follow-Up 1 · ${f1Label}`, entry: record.followUp1 },
      { key: 'followUp2', title: `Follow-Up 2 · ${preDepLabel}`, entry: record.followUp2 },
    ];
  };

  const isRecordDueToday = (record: GuestFollowUp) =>
    getRecordSlots(record).some((s) => !s.entry.done && s.entry.date === todayIso);

  const isRecordOverdue = (record: GuestFollowUp) =>
    getRecordSlots(record).some((s) => !s.entry.done && s.entry.date < todayIso);

  const isRecordCompleted = (record: GuestFollowUp) =>
    getRecordSlots(record).every((s) => s.entry.done);

  const isRecordInHouse = (record: GuestFollowUp) =>
    record.arrivalDate <= todayIso && record.departureDate >= todayIso;

  const effectiveGsaFilter = canViewAllFollowUps ? selectedGsaFilter : 'MY_GUESTS';

  const accessibleFollowUps = useMemo(() => {
    if (canViewAllFollowUps) return followUps;
    return followUps.filter((record) => isGuestAssignedToUser(record, currentUser));
  }, [followUps, canViewAllFollowUps, currentUser]);

  const stats = useMemo(() => {
    return {
      total: accessibleFollowUps.length,
      dueToday: accessibleFollowUps.filter(isRecordDueToday).length,
      overdue: accessibleFollowUps.filter(isRecordOverdue).length,
      completed: accessibleFollowUps.filter(isRecordCompleted).length,
    };
  }, [accessibleFollowUps, todayIso]);

  const filteredFollowUps = useMemo(() => {
    return accessibleFollowUps.filter((record) => {
      const matchesSearch =
        record.guestName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        record.roomNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (record.roomMove || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (record.remarks || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (record.assignedGsaName || '').toLowerCase().includes(searchTerm.toLowerCase());

      let matchesGsa = true;
      if (effectiveGsaFilter === 'MY_GUESTS') {
        matchesGsa = isGuestAssignedToUser(record, currentUser);
      } else if (effectiveGsaFilter === 'UNASSIGNED') {
        matchesGsa = !record.assignedGsaName || record.assignedGsaName === 'Unassigned';
      } else if (effectiveGsaFilter !== 'All') {
        matchesGsa =
          (record.assignedGsaName || '').trim().toLowerCase() ===
          effectiveGsaFilter.trim().toLowerCase();
      }

      let matchesStatus = true;
      if (statusFilter === 'Due Today') matchesStatus = isRecordDueToday(record);
      else if (statusFilter === 'Overdue') matchesStatus = isRecordOverdue(record);
      else if (statusFilter === 'In-House') matchesStatus = isRecordInHouse(record);
      else if (statusFilter === 'Completed') matchesStatus = isRecordCompleted(record);

      return matchesSearch && matchesGsa && matchesStatus;
    });
  }, [accessibleFollowUps, searchTerm, effectiveGsaFilter, statusFilter, currentUser, todayIso, activeIntervals]);

  const resetForm = () => {
    setRoomNumber('');
    setRoomMove('');
    setGuestName('');
    const today = getLocalTodayIso();
    setArrivalDate(today);
    setDepartureDate(addUtcDays(today, 5));
    setContactsTaken(false);
    setGuestRemarks('');
    setAssignedGsaId('');
    setEditingRecord(null);
    setFormError(null);
  };

  const handleOpenAdd = () => {
    resetForm();
    setIsModalOpen(true);
  };

  const handleOpenEdit = (record: GuestFollowUp) => {
    setEditingRecord(record);
    setRoomNumber(record.roomNumber);
    setRoomMove(record.roomMove || '');
    setGuestName(record.guestName);
    setArrivalDate(record.arrivalDate);
    setDepartureDate(record.departureDate);
    setContactsTaken(Boolean(record.contactsTaken));
    setGuestRemarks(record.remarks || '');
    setAssignedGsaId(record.assignedGsaId || '');
    setFormError(null);
    setIsModalOpen(true);
  };

  const modalSchedulePreview = useMemo(
    () => computeFollowUpSchedule(arrivalDate, departureDate, activeIntervals),
    [arrivalDate, departureDate, activeIntervals]
  );

  // Re-parse CSV whenever raw text, fallback GSA, or active intervals change
  useEffect(() => {
    if (!csvRawText.trim()) {
      setCsvRows([]);
      setCsvParseError(null);
      return;
    }

    const matrix = parseCsvText(csvRawText);
    if (matrix.length < 2) {
      setCsvRows([]);
      setCsvParseError('CSV must contain a header row and at least one guest row.');
      return;
    }

    const rawHeaders = matrix[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
    const findCol = (aliases: string[]) => rawHeaders.findIndex((h) => aliases.includes(h));

    const colRoom = findCol(['room_number', 'room', 'room_no', 'villa', 'villa_no', 'villa_number']);
    const colRoomMove = findCol(['room_move', 'roommove', 'move']);
    const colGuest = findCol(['guest_name', 'guest', 'name', 'guest_names', 'full_name']);
    const colArrival = findCol(['arrival_date', 'arrival', 'arr', 'check_in', 'checkin']);
    const colDeparture = findCol(['departure_date', 'departure', 'dep', 'check_out', 'checkout']);
    const colGsa = findCol(['assigned_gsa', 'gsa', 'gsa_name', 'assigned_to']);
    const colContacts = findCol(['contacts_taken', 'contacts', 'contact_taken']);
    const colRemarks = findCol(['remarks', 'remark', 'notes', 'note', 'comments']);

    const missing: string[] = [];
    if (colGuest === -1) missing.push('guest_name');
    if (colArrival === -1) missing.push('arrival_date');
    if (colDeparture === -1) missing.push('departure_date');

    if (missing.length > 0) {
      setCsvRows([]);
      setCsvParseError(
        `Missing required column(s): ${missing.join(', ')}. Download the sample CSV template for expected headers.`
      );
      return;
    }

    setCsvParseError(null);
    const fallbackGsa = assignableGsas.find((u) => u.id === csvFallbackGsaId);

    const parsed: ParsedCsvPreviewRow[] = matrix.slice(1).map((cells, idx) => {
      const rowNumber = idx + 2;
      const room = colRoom >= 0 ? (cells[colRoom] || '').trim() : '';
      const move = colRoomMove >= 0 ? (cells[colRoomMove] || '').trim() : '';
      const guest = (cells[colGuest] || '').trim();
      const rawArr = (cells[colArrival] || '').trim();
      const rawDep = (cells[colDeparture] || '').trim();
      const rawGsa = colGsa >= 0 ? (cells[colGsa] || '').trim() : '';
      const contacts = colContacts >= 0 ? parseContactsBoolean(cells[colContacts]) : false;
      const remarks = colRemarks >= 0 ? (cells[colRemarks] || '').trim() : '';

      const arrIso = parseFlexibleDateToIso(rawArr);
      const depIso = parseFlexibleDateToIso(rawDep);

      let error: string | undefined;
      if (!guest) {
        error = 'Missing guest name';
      } else if (!arrIso) {
        error = `Invalid arrival date "${rawArr}"`;
      } else if (!depIso) {
        error = `Invalid departure date "${rawDep}"`;
      } else {
        const aMs = parseUtcDate(arrIso);
        const dMs = parseUtcDate(depIso);
        if (aMs !== null && dMs !== null && dMs < aMs) {
          error = 'Departure is before arrival';
        }
      }

      let matchedGsa: User | undefined;
      let warning: string | undefined;
      if (rawGsa && rawGsa.toLowerCase() !== 'unassigned') {
        const needle = rawGsa.toLowerCase();
        matchedGsa = assignableGsas.find(
          (u) =>
            u.name.trim().toLowerCase() === needle ||
            u.username.trim().toLowerCase() === needle
        );
        if (!matchedGsa) {
          warning = `GSA "${rawGsa}" not matched`;
        }
      }

      const resolvedGsa = matchedGsa || fallbackGsa;
      const schedule =
        arrIso && depIso
          ? computeFollowUpSchedule(arrIso, depIso, activeIntervals)
          : {
              stayDays: 1,
              followUpCount: 1 as const,
              isShortStay: true,
              isLongStay: false,
              followUp1Date: '',
              followUp2Date: null,
              followUp3Date: null,
            };

      return {
        rowNumber,
        roomNumber: room,
        roomMove: move,
        guestName: guest,
        arrivalDate: arrIso || rawArr,
        departureDate: depIso || rawDep,
        assignedGsaId: resolvedGsa?.id,
        assignedGsaName: resolvedGsa ? resolvedGsa.name : 'Unassigned',
        contactsTaken: contacts,
        remarks,
        stayDays: schedule.stayDays,
        followUpCount: schedule.followUpCount,
        error,
        warning,
      };
    });

    setCsvRows(parsed);
  }, [csvRawText, csvFallbackGsaId, assignableGsas, activeIntervals]);

  const validCsvRows = useMemo(() => csvRows.filter((r) => !r.error), [csvRows]);

  const handleOpenCsvModal = () => {
    setCsvFileName('');
    setCsvRawText('');
    setCsvRows([]);
    setCsvParseError(null);
    setCsvFallbackGsaId('');
    setIsCsvModalOpen(true);
  };

  const handleCsvFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setCsvRawText(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.readAsText(file);
  };

  const handleDownloadCsvTemplate = () => {
    const today = getLocalTodayIso();
    const depShort = addUtcDays(today, 5);
    const depLong = addUtcDays(today, 10);
    const sampleGsa = assignableGsas[0]?.name || 'ANAR';
    const lines = [
      'room_number,room_move,guest_name,arrival_date,departure_date,assigned_gsa,contacts_taken,remarks',
      `104,,Mr. Oliver & Mrs. Clara Bennett,${today},${depShort},${sampleGsa},Yes,VIP anniversary stay`,
      `208,208 -> 305,Ms. Elena Rostova,${today},${depLong},${sampleGsa},No,Vegetarian meal preference`,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'follow_up_import_template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleConfirmCsvImport = async () => {
    if (!canManageFollowUps || validCsvRows.length === 0) return;
    setIsImportingCsv(true);
    try {
      const payloads: Omit<GuestFollowUp, 'id' | 'createdAt' | 'updatedAt'>[] = validCsvRows.map(
        (r) => {
          const schedule = computeFollowUpSchedule(r.arrivalDate, r.departureDate, activeIntervals);
          return {
            roomNumber: r.roomNumber,
            roomMove: r.roomMove,
            guestName: r.guestName,
            arrivalDate: r.arrivalDate,
            departureDate: r.departureDate,
            contactsTaken: r.contactsTaken,
            remarks: r.remarks,
            assignedGsaId: r.assignedGsaId,
            assignedGsaName: r.assignedGsaName,
            assignedBy: r.assignedGsaId ? currentUser.name : undefined,
            followUp1: { date: schedule.followUp1Date, done: false, remarks: '' },
            followUp2: {
              date: schedule.followUp2Date || schedule.followUp1Date,
              done: false,
              remarks: '',
            },
            followUp3: schedule.isLongStay
              ? { date: schedule.followUp3Date || r.departureDate, done: false, remarks: '' }
              : null,
            createdBy: currentUser.name,
          };
        }
      );

      if (onBulkImportFollowUps) {
        await onBulkImportFollowUps(payloads);
      } else {
        for (const p of payloads) {
          await onAddFollowUp(p);
        }
      }

      setIsCsvModalOpen(false);
      setCsvRawText('');
      setCsvRows([]);
      setCsvFileName('');
    } catch (err: any) {
      setCsvParseError(err?.message || 'Failed to import CSV rows.');
    } finally {
      setIsImportingCsv(false);
    }
  };

  const handleOpenIntervalModal = () => {
    setDraftIntervals(activeIntervals);
    setRecalculatePending(true);
    setIsIntervalModalOpen(true);
  };

  const handleSaveIntervals = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfigureIntervals || !onSaveFollowUpIntervals) return;
    setIsSavingIntervals(true);
    try {
      await onSaveFollowUpIntervals(normalizeFollowUpIntervals(draftIntervals), recalculatePending);
      setIsIntervalModalOpen(false);
    } finally {
      setIsSavingIntervals(false);
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageFollowUps) return;
    setFormError(null);

    if (!guestName.trim()) {
      setFormError('Guest name is required.');
      return;
    }
    const arrMs = parseUtcDate(arrivalDate);
    const depMs = parseUtcDate(departureDate);
    if (arrMs === null || depMs === null || depMs < arrMs) {
      setFormError('Departure date must be on or after the arrival date.');
      return;
    }

    const selectedGsa = users.find((u) => u.id === assignedGsaId);
    const assignedGsaName = selectedGsa ? selectedGsa.name : 'Unassigned';
    const schedule = computeFollowUpSchedule(arrivalDate, departureDate, activeIntervals);

    setIsSubmitting(true);
    try {
      if (editingRecord) {
        const nextFollowUp1: FollowUpEntry = {
          ...editingRecord.followUp1,
          date: schedule.followUp1Date,
        };
        const nextFollowUp2: FollowUpEntry = {
          ...editingRecord.followUp2,
          date: schedule.followUp2Date || schedule.followUp1Date,
        };
        const nextFollowUp3: FollowUpEntry | null = schedule.isLongStay
          ? {
              date: schedule.followUp3Date || departureDate,
              done: editingRecord.followUp3?.done ?? false,
              remarks: editingRecord.followUp3?.remarks ?? '',
              updatedBy: editingRecord.followUp3?.updatedBy,
              updatedAt: editingRecord.followUp3?.updatedAt,
            }
          : null;

        await onUpdateFollowUp(editingRecord.id, {
          roomNumber: roomNumber.trim(),
          roomMove: roomMove.trim(),
          guestName: guestName.trim(),
          arrivalDate,
          departureDate,
          contactsTaken,
          remarks: guestRemarks.trim(),
          assignedGsaId: selectedGsa ? selectedGsa.id : undefined,
          assignedGsaName,
          assignedBy: currentUser.name,
          followUp1: nextFollowUp1,
          followUp2: nextFollowUp2,
          followUp3: nextFollowUp3,
        });
      } else {
        await onAddFollowUp({
          roomNumber: roomNumber.trim(),
          roomMove: roomMove.trim(),
          guestName: guestName.trim(),
          arrivalDate,
          departureDate,
          contactsTaken,
          remarks: guestRemarks.trim(),
          assignedGsaId: selectedGsa ? selectedGsa.id : undefined,
          assignedGsaName,
          assignedBy: selectedGsa ? currentUser.name : undefined,
          followUp1: { date: schedule.followUp1Date, done: false, remarks: '' },
          followUp2: {
            date: schedule.followUp2Date || schedule.followUp1Date,
            done: false,
            remarks: '',
          },
          followUp3: schedule.isLongStay
            ? { date: schedule.followUp3Date || departureDate, done: false, remarks: '' }
            : null,
          createdBy: currentUser.name,
        });
      }
      setIsModalOpen(false);
      resetForm();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAssignGsa = async (record: GuestFollowUp, newGsaId: string) => {
    if (!canManageFollowUps) return;
    const gsa = users.find((u) => u.id === newGsaId);
    setSavingKey(`${record.id}-assign`);
    try {
      await onUpdateFollowUp(record.id, {
        assignedGsaId: gsa ? gsa.id : '',
        assignedGsaName: gsa ? gsa.name : 'Unassigned',
        assignedBy: currentUser.name,
      });
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveSlot = async (
    record: GuestFollowUp,
    slotKey: SlotKey,
    remarks: string,
    done: boolean
  ) => {
    const isOwner = isGuestAssignedToUser(record, currentUser);
    if (!canManageFollowUps && !(canUpdateRemarks && isOwner)) return;

    const existingSlot = record[slotKey];
    if (!existingSlot) return;

    const updatedSlot: FollowUpEntry = {
      ...existingSlot,
      remarks,
      done,
      updatedBy: currentUser.name,
      updatedAt: new Date().toISOString(),
    };

    setSavingKey(`${record.id}-${slotKey}`);
    try {
      await onUpdateFollowUp(record.id, {
        [slotKey]: updatedSlot,
      });
    } finally {
      setSavingKey(null);
    }
  };

  const handleUpdateGuestDetails = async (
    record: GuestFollowUp,
    updates: Partial<GuestFollowUp>,
    keySuffix: string
  ) => {
    const isOwner = isGuestAssignedToUser(record, currentUser);
    if (!canManageFollowUps && !(canUpdateRemarks && isOwner)) return;
    setSavingKey(`${record.id}-${keySuffix}`);
    try {
      await onUpdateFollowUp(record.id, updates);
    } finally {
      setSavingKey(null);
    }
  };

  const handleExportPDF = async () => {
    const doc = new jsPDF('l', 'mm', 'a4');
    const logo = getCachedPdfLogo(logoUrl) ?? (await preparePdfLogo(logoUrl));

    drawPdfHeader(doc, {
      brandTitle: 'NOVA MALDIVES',
      reportTitle: 'GUEST FOLLOW UP TRACKER',
      logo: logo ?? null,
      marginX: 12,
    });

    const gsaLabel =
      effectiveGsaFilter === 'All'
        ? 'All GSAs'
        : effectiveGsaFilter === 'MY_GUESTS'
          ? currentUser.name
          : effectiveGsaFilter === 'UNASSIGNED'
            ? 'Unassigned'
            : effectiveGsaFilter;

    const arrivalTodayCount = filteredFollowUps.filter((r) => r.arrivalDate === todayIso).length;
    const departureTodayCount = filteredFollowUps.filter((r) => r.departureDate === todayIso).length;

    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(
      `GSA Filter: ${gsaLabel}  |  Status: ${statusFilter}  |  Generated: ${formatResortDate(todayIso)}`,
      12,
      32.5
    );

    // Compact highlight legend on the right side of the subtitle band
    const depLegendText = `Departure Today (${departureTodayCount})`;
    const arrLegendText = `Arrival Today (${arrivalTodayCount})`;
    doc.setFontSize(8);
    const depTextW = doc.getTextWidth(depLegendText);
    const arrTextW = doc.getTextWidth(arrLegendText);
    const rightEdge = doc.internal.pageSize.getWidth() - 12;

    const depBoxX = rightEdge - depTextW - 5.5;
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(217, 119, 6);
    doc.setLineWidth(0.25);
    doc.rect(depBoxX, 29.6, 4, 3.2, 'FD');
    doc.setTextColor(146, 64, 14);
    doc.text(depLegendText, depBoxX + 5.5, 32.3);

    const arrBoxX = depBoxX - arrTextW - 11;
    doc.setFillColor(219, 234, 254);
    doc.setDrawColor(37, 99, 235);
    doc.rect(arrBoxX, 29.6, 4, 3.2, 'FD');
    doc.setTextColor(29, 78, 216);
    doc.text(arrLegendText, arrBoxX + 5.5, 32.3);

    doc.setTextColor(60, 60, 60);

    const formatSlotCell = (entry?: FollowUpEntry | null) => {
      if (!entry) return 'N/A (<=7 nights)';
      const status = entry.done ? 'DONE' : entry.date < todayIso ? 'OVERDUE' : entry.date === todayIso ? 'DUE TODAY' : 'SCHEDULED';
      const remarks = entry.remarks ? `\n${entry.remarks}` : '';
      return `${formatResortDate(entry.date)} [${status}]${remarks}`;
    };

    // Group filtered follow-ups by GSA name (alphabetical, Unassigned last)
    const groupedMap = new Map<string, GuestFollowUp[]>();
    filteredFollowUps.forEach((record) => {
      const gsa = (record.assignedGsaName || 'Unassigned').trim() || 'Unassigned';
      const existing = groupedMap.get(gsa);
      if (existing) existing.push(record);
      else groupedMap.set(gsa, [record]);
    });

    const sortedGroups = Array.from(groupedMap.entries()).sort(([a], [b]) => {
      if (a === 'Unassigned') return 1;
      if (b === 'Unassigned') return -1;
      return a.localeCompare(b);
    });

    const body: any[] = [];
    sortedGroups.forEach(([gsaName, groupRecords]) => {
      body.push([
        {
          content: `GSA: ${gsaName}  (${groupRecords.length} ${groupRecords.length === 1 ? 'Guest' : 'Guests'})`,
          colSpan: 10,
          styles: {
            fillColor: [228, 243, 243],
            textColor: [0, 105, 105],
            fontStyle: 'bold',
            fontSize: 8.5,
            cellPadding: { top: 3, bottom: 3, left: 3, right: 3 },
          },
        },
      ]);

      const sortedGuests = [...groupRecords].sort((a, b) =>
        (a.roomNumber || '').localeCompare(b.roomNumber || '', undefined, { numeric: true })
      );

      sortedGuests.forEach((r) => {
        const schedule = computeFollowUpSchedule(r.arrivalDate, r.departureDate, activeIntervals);
        const guestStatus = getGuestStayStatus(r.arrivalDate, r.departureDate, todayIso);
        const isArrivalToday = r.arrivalDate === todayIso;
        const isDepartureToday = r.departureDate === todayIso;

        const rowFill: [number, number, number] | undefined = isDepartureToday
          ? [254, 243, 199]
          : isArrivalToday
            ? [219, 234, 254]
            : undefined;

        const statusLabel =
          isArrivalToday && isDepartureToday
            ? 'Arrival / Departure'
            : isDepartureToday
              ? 'Departure (Due-Out)'
              : isArrivalToday
                ? 'Arrival'
                : guestStatus;

        const statusTextColor: [number, number, number] | undefined = isDepartureToday
          ? [180, 83, 9]
          : isArrivalToday
            ? [29, 78, 216]
            : undefined;

        const cellWithHighlight = (
          content: string,
          extraStyles?: Record<string, any>
        ) => {
          if (!rowFill && !extraStyles) return content;
          return {
            content,
            styles: {
              ...(rowFill ? { fillColor: rowFill } : {}),
              ...(extraStyles || {}),
            },
          };
        };

        body.push([
          cellWithHighlight(
            r.roomNumber || '-',
            isArrivalToday || isDepartureToday ? { fontStyle: 'bold' } : undefined
          ),
          cellWithHighlight(r.roomMove?.trim() || '-'),
          cellWithHighlight(
            r.guestName,
            isArrivalToday || isDepartureToday ? { fontStyle: 'bold' } : undefined
          ),
          cellWithHighlight(
            statusLabel,
            statusTextColor ? { textColor: statusTextColor, fontStyle: 'bold' } : undefined
          ),
          cellWithHighlight(
            `${formatResortDate(r.arrivalDate)} to ${formatResortDate(r.departureDate)}\n(${schedule.stayDays} ${schedule.stayDays === 1 ? 'night' : 'nights'} | ${schedule.followUpCount} ${schedule.followUpCount === 1 ? 'follow-up' : 'follow-ups'})`
          ),
          cellWithHighlight(r.contactsTaken ? 'Yes' : 'No'),
          cellWithHighlight(r.remarks?.trim() || '-'),
          cellWithHighlight(formatSlotCell(r.followUp1)),
          cellWithHighlight(
            schedule.isShortStay ? 'N/A (<=3 nights)' : formatSlotCell(r.followUp2)
          ),
          cellWithHighlight(
            schedule.isLongStay
              ? formatSlotCell(r.followUp3)
              : schedule.isShortStay
                ? 'N/A (<=3 nights)'
                : `N/A (<=${activeIntervals.longStayThresholdDays} nights)`
          ),
        ]);
      });
    });

    autoTable(doc, {
      startY: 38.5,
      margin: { left: 12, right: 12 },
      head: [[
        'Room',
        'Room Move',
        'Guest Name',
        'Status',
        'Stay Period',
        'Contacts',
        'Remarks',
        `Follow-Up 1 (+${activeIntervals.firstFollowUpDaysAfterArrival}d)`,
        'Follow-Up 2',
        `Follow-Up 3 (-${activeIntervals.preDepartureDaysBefore}d Dep)`,
      ]],
      body,
      headStyles: { fillColor: [0, 139, 139], fontSize: 7.5 },
      styles: { fontSize: 7, cellPadding: 2, valign: 'top' },
      columnStyles: {
        0: { cellWidth: 15 },
        1: { cellWidth: 18 },
        2: { cellWidth: 34 },
        3: { cellWidth: 20 },
        4: { cellWidth: 32 },
        5: { cellWidth: 16 },
        6: { cellWidth: 34 },
        7: { cellWidth: 34 },
        8: { cellWidth: 35 },
        9: { cellWidth: 35 },
      },
    });

    doc.save(`Follow_Up_Tracker_${todayIso}.pdf`);
  };

  const reportYearOptions = useMemo(() => {
    const currentY = Number(todayIso.slice(0, 4));
    const years = new Set<number>([currentY - 2, currentY - 1, currentY, currentY + 1]);
    followUps.forEach((r) => {
      const ay = Number((r.arrivalDate || '').slice(0, 4));
      const dy = Number((r.departureDate || '').slice(0, 4));
      if (ay >= 2000 && ay <= 2100) years.add(ay);
      if (dy >= 2000 && dy <= 2100) years.add(dy);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [followUps, todayIso]);

  const reportMonthKey = `${reportYearNum}-${String(reportMonthNum).padStart(2, '0')}`;
  const reportMonthStart = `${reportMonthKey}-01`;
  const reportMonthLastDay = new Date(reportYearNum, reportMonthNum, 0).getDate();
  const reportMonthEnd = `${reportMonthKey}-${String(reportMonthLastDay).padStart(2, '0')}`;
  const reportNextMonthStart = addUtcDays(reportMonthEnd, 1);

  const getNightsInMonth = (arrival: string, departure: string): number => {
    const arrMs = parseUtcDate(arrival);
    const depMs = parseUtcDate(departure);
    const mStartMs = parseUtcDate(reportMonthStart);
    const mNextMs = parseUtcDate(reportNextMonthStart);
    if (arrMs === null || depMs === null || mStartMs === null || mNextMs === null) return 0;
    if (arrMs === depMs) {
      return arrival >= reportMonthStart && arrival <= reportMonthEnd ? 1 : 0;
    }
    const effStart = Math.max(arrMs, mStartMs);
    const effEnd = Math.min(depMs, mNextMs);
    if (effEnd <= effStart) return 0;
    return Math.round((effEnd - effStart) / (24 * 60 * 60 * 1000));
  };

  const effectiveReportGsaFilter = canViewAllFollowUps ? reportGsaFilter : 'MY_GUESTS';

  const monthlyReportRecords = useMemo(() => {
    return accessibleFollowUps
      .filter((record) => {
        if (!record.arrivalDate || !record.departureDate) return false;

        let matchesStayMonth = false;
        if (reportStayBasis === 'overlap') {
          matchesStayMonth =
            record.arrivalDate <= reportMonthEnd && record.departureDate >= reportMonthStart;
        } else if (reportStayBasis === 'arrival') {
          matchesStayMonth =
            record.arrivalDate >= reportMonthStart && record.arrivalDate <= reportMonthEnd;
        } else {
          matchesStayMonth =
            record.departureDate >= reportMonthStart && record.departureDate <= reportMonthEnd;
        }
        if (!matchesStayMonth) return false;

        let matchesGsa = true;
        if (effectiveReportGsaFilter === 'MY_GUESTS') {
          matchesGsa = isGuestAssignedToUser(record, currentUser);
        } else if (effectiveReportGsaFilter === 'UNASSIGNED') {
          matchesGsa = !record.assignedGsaName || record.assignedGsaName === 'Unassigned';
        } else if (effectiveReportGsaFilter !== 'All') {
          matchesGsa =
            (record.assignedGsaName || '').trim().toLowerCase() ===
            effectiveReportGsaFilter.trim().toLowerCase();
        }
        if (!matchesGsa) return false;

        if (reportStatusFilter === 'All') return true;
        if (reportStatusFilter === 'Due Today') return isRecordDueToday(record);
        if (reportStatusFilter === 'Overdue') return isRecordOverdue(record);
        if (reportStatusFilter === 'Completed') return isRecordCompleted(record);
        const stayStatus = getGuestStayStatus(record.arrivalDate, record.departureDate, todayIso);
        return stayStatus === reportStatusFilter;
      })
      .sort((a, b) => {
        const dateCmp = a.arrivalDate.localeCompare(b.arrivalDate);
        if (dateCmp !== 0) return dateCmp;
        return (a.roomNumber || '').localeCompare(b.roomNumber || '', undefined, { numeric: true });
      });
  }, [
    accessibleFollowUps,
    reportMonthStart,
    reportMonthEnd,
    reportStayBasis,
    effectiveReportGsaFilter,
    reportStatusFilter,
    currentUser,
    todayIso,
    activeIntervals,
  ]);

  const monthlyGsaSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        gsaName: string;
        guests: number;
        nightsInMonth: number;
        contactsTaken: number;
        totalSlots: number;
        doneSlots: number;
        overdueSlots: number;
      }
    >();

    monthlyReportRecords.forEach((r) => {
      const gsa = (r.assignedGsaName || 'Unassigned').trim() || 'Unassigned';
      const slots = getRecordSlots(r);
      const doneCount = slots.filter((s) => s.entry.done).length;
      const overdueCount = slots.filter((s) => !s.entry.done && s.entry.date < todayIso).length;
      const nightsInMonth = getNightsInMonth(r.arrivalDate, r.departureDate);

      const cur = map.get(gsa) || {
        gsaName: gsa,
        guests: 0,
        nightsInMonth: 0,
        contactsTaken: 0,
        totalSlots: 0,
        doneSlots: 0,
        overdueSlots: 0,
      };
      cur.guests += 1;
      cur.nightsInMonth += nightsInMonth;
      cur.contactsTaken += r.contactsTaken ? 1 : 0;
      cur.totalSlots += slots.length;
      cur.doneSlots += doneCount;
      cur.overdueSlots += overdueCount;
      map.set(gsa, cur);
    });

    return Array.from(map.values()).sort((a, b) => {
      if (a.gsaName === 'Unassigned') return 1;
      if (b.gsaName === 'Unassigned') return -1;
      return a.gsaName.localeCompare(b.gsaName);
    });
  }, [monthlyReportRecords, todayIso, activeIntervals, reportMonthStart, reportMonthEnd]);

  const monthlyReportTotals = useMemo(() => {
    return monthlyGsaSummary.reduce(
      (acc, row) => ({
        guests: acc.guests + row.guests,
        nightsInMonth: acc.nightsInMonth + row.nightsInMonth,
        contactsTaken: acc.contactsTaken + row.contactsTaken,
        totalSlots: acc.totalSlots + row.totalSlots,
        doneSlots: acc.doneSlots + row.doneSlots,
        overdueSlots: acc.overdueSlots + row.overdueSlots,
      }),
      { guests: 0, nightsInMonth: 0, contactsTaken: 0, totalSlots: 0, doneSlots: 0, overdueSlots: 0 }
    );
  }, [monthlyGsaSummary]);

  const handleOpenMonthlyReport = () => {
    setReportGsaFilter(canViewAllFollowUps ? selectedGsaFilter : 'MY_GUESTS');
    setIsMonthlyReportOpen(true);
  };

  const getReportStayBasisLabel = (basis: 'overlap' | 'arrival' | 'departure') => {
    if (basis === 'arrival') return 'Arrivals in Month';
    if (basis === 'departure') return 'Departures in Month';
    return 'All Stays Overlapping Month';
  };

  const getReportGsaLabel = () => {
    if (effectiveReportGsaFilter === 'All') return 'All GSAs';
    if (effectiveReportGsaFilter === 'MY_GUESTS') return currentUser.name;
    if (effectiveReportGsaFilter === 'UNASSIGNED') return 'Unassigned';
    return effectiveReportGsaFilter;
  };

  const handleDownloadMonthlyPdf = async () => {
    if (monthlyReportRecords.length === 0) return;

    const doc = new jsPDF('l', 'mm', 'a4');
    const logo = getCachedPdfLogo(logoUrl) ?? (await preparePdfLogo(logoUrl));
    const monthLabel = formatMonthLabel(reportMonthKey);

    drawPdfHeader(doc, {
      brandTitle: 'NOVA MALDIVES',
      reportTitle: `MONTHLY FOLLOW UP REPORT — ${monthLabel.toUpperCase()}`,
      logo: logo ?? null,
      marginX: 12,
    });

    const gsaLabel = getReportGsaLabel();
    const basisLabel = getReportStayBasisLabel(reportStayBasis);
    const completionPct =
      monthlyReportTotals.totalSlots > 0
        ? Math.round((monthlyReportTotals.doneSlots / monthlyReportTotals.totalSlots) * 100)
        : 0;

    doc.setFontSize(8.5);
    doc.setTextColor(90);
    doc.text(
      `Stay Month: ${monthLabel} (${basisLabel})  |  GSA: ${gsaLabel}  |  Status: ${reportStatusFilter}  |  Guests: ${monthlyReportTotals.guests}  |  Follow-Ups: ${monthlyReportTotals.doneSlots}/${monthlyReportTotals.totalSlots} (${completionPct}%)  |  Generated: ${formatResortDate(todayIso)}`,
      12,
      32.5
    );

    // 1. GSA Monthly Performance Summary Table
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 105, 105);
    doc.text('GSA Monthly Summary (Based on Stay Dates)', 12, 39.5);

    autoTable(doc, {
      startY: 41.5,
      margin: { left: 12, right: 12 },
      head: [[
        'GSA Name',
        'Total Guests',
        `Nights in ${monthLabel}`,
        'Contacts Taken',
        'Follow-Ups Done / Total',
        'Overdue',
        'Completion %',
      ]],
      body: [
        ...monthlyGsaSummary.map((row) => {
          const pct = row.totalSlots > 0 ? Math.round((row.doneSlots / row.totalSlots) * 100) : 0;
          return [
            row.gsaName,
            String(row.guests),
            String(row.nightsInMonth),
            `${row.contactsTaken} / ${row.guests}`,
            `${row.doneSlots} / ${row.totalSlots}`,
            String(row.overdueSlots),
            `${pct}%`,
          ];
        }),
        ...(monthlyGsaSummary.length > 1
          ? [[
              { content: 'TOTAL', styles: { fontStyle: 'bold', fillColor: [240, 249, 249] } },
              { content: String(monthlyReportTotals.guests), styles: { fontStyle: 'bold', fillColor: [240, 249, 249] } },
              { content: String(monthlyReportTotals.nightsInMonth), styles: { fontStyle: 'bold', fillColor: [240, 249, 249] } },
              { content: `${monthlyReportTotals.contactsTaken} / ${monthlyReportTotals.guests}`, styles: { fontStyle: 'bold', fillColor: [240, 249, 249] } },
              { content: `${monthlyReportTotals.doneSlots} / ${monthlyReportTotals.totalSlots}`, styles: { fontStyle: 'bold', fillColor: [240, 249, 249] } },
              { content: String(monthlyReportTotals.overdueSlots), styles: { fontStyle: 'bold', fillColor: [240, 249, 249] } },
              { content: `${completionPct}%`, styles: { fontStyle: 'bold', fillColor: [240, 249, 249] } },
            ]]
          : []),
      ],
      headStyles: { fillColor: [0, 139, 139], fontSize: 8 },
      styles: { fontSize: 7.5, cellPadding: 2 },
    });

    const afterSummaryY = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 7 : 80;

    // 2. Detailed Guest Breakdown grouped under each GSA
    const formatSlotCell = (entry?: FollowUpEntry | null) => {
      if (!entry) return `N/A (<=${activeIntervals.longStayThresholdDays} nights)`;
      const status = entry.done
        ? 'DONE'
        : entry.date < todayIso
          ? 'OVERDUE'
          : entry.date === todayIso
            ? 'DUE TODAY'
            : 'SCHEDULED';
      const remarks = entry.remarks ? `\n${entry.remarks}` : '';
      return `${formatResortDate(entry.date)} [${status}]${remarks}`;
    };

    const groupedMap = new Map<string, GuestFollowUp[]>();
    monthlyReportRecords.forEach((record) => {
      const gsa = (record.assignedGsaName || 'Unassigned').trim() || 'Unassigned';
      const existing = groupedMap.get(gsa);
      if (existing) existing.push(record);
      else groupedMap.set(gsa, [record]);
    });

    const sortedGroups = Array.from(groupedMap.entries()).sort(([a], [b]) => {
      if (a === 'Unassigned') return 1;
      if (b === 'Unassigned') return -1;
      return a.localeCompare(b);
    });

    const detailBody: any[] = [];
    sortedGroups.forEach(([gsaName, groupRecords]) => {
      detailBody.push([
        {
          content: `GSA: ${gsaName}  (${groupRecords.length} ${groupRecords.length === 1 ? 'Guest' : 'Guests'})`,
          colSpan: 10,
          styles: {
            fillColor: [228, 243, 243],
            textColor: [0, 105, 105],
            fontStyle: 'bold',
            fontSize: 8.5,
            cellPadding: { top: 3, bottom: 3, left: 3, right: 3 },
          },
        },
      ]);

      const sortedGuests = [...groupRecords].sort((a, b) => {
        const arrCmp = a.arrivalDate.localeCompare(b.arrivalDate);
        if (arrCmp !== 0) return arrCmp;
        return (a.roomNumber || '').localeCompare(b.roomNumber || '', undefined, { numeric: true });
      });

      sortedGuests.forEach((r) => {
        const schedule = computeFollowUpSchedule(r.arrivalDate, r.departureDate, activeIntervals);
        const guestStatus = getGuestStayStatus(r.arrivalDate, r.departureDate, todayIso);
        const nightsInMonth = getNightsInMonth(r.arrivalDate, r.departureDate);
        const isArrivalToday = r.arrivalDate === todayIso;
        const isDepartureToday = r.departureDate === todayIso;

        const rowFill: [number, number, number] | undefined = isDepartureToday
          ? [254, 243, 199]
          : isArrivalToday
            ? [219, 234, 254]
            : undefined;

        const statusLabel =
          isArrivalToday && isDepartureToday
            ? 'Arrival / Departure'
            : isDepartureToday
              ? 'Departure (Due-Out)'
              : isArrivalToday
                ? 'Arrival'
                : guestStatus;

        const statusTextColor: [number, number, number] | undefined = isDepartureToday
          ? [180, 83, 9]
          : isArrivalToday
            ? [29, 78, 216]
            : undefined;

        const cellWithHighlight = (content: string, extraStyles?: Record<string, any>) => {
          if (!rowFill && !extraStyles) return content;
          return {
            content,
            styles: {
              ...(rowFill ? { fillColor: rowFill } : {}),
              ...(extraStyles || {}),
            },
          };
        };

        detailBody.push([
          cellWithHighlight(r.roomNumber || '-', isArrivalToday || isDepartureToday ? { fontStyle: 'bold' } : undefined),
          cellWithHighlight(r.roomMove?.trim() || '-'),
          cellWithHighlight(r.guestName, isArrivalToday || isDepartureToday ? { fontStyle: 'bold' } : undefined),
          cellWithHighlight(statusLabel, statusTextColor ? { textColor: statusTextColor, fontStyle: 'bold' } : undefined),
          cellWithHighlight(
            `${formatResortDate(r.arrivalDate)} to ${formatResortDate(r.departureDate)}\n(${schedule.stayDays}n total · ${nightsInMonth}n in month)`
          ),
          cellWithHighlight(r.contactsTaken ? 'Yes' : 'No'),
          cellWithHighlight(r.remarks?.trim() || '-'),
          cellWithHighlight(formatSlotCell(r.followUp1)),
          cellWithHighlight(
            schedule.isShortStay ? 'N/A (<=3 nights)' : formatSlotCell(r.followUp2)
          ),
          cellWithHighlight(
            schedule.isLongStay
              ? formatSlotCell(r.followUp3)
              : schedule.isShortStay
                ? 'N/A (<=3 nights)'
                : `N/A (<=${activeIntervals.longStayThresholdDays} nights)`
          ),
        ]);
      });
    });

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 105, 105);
    doc.text('Guest Stay & Follow-Up Details by GSA', 12, afterSummaryY);

    autoTable(doc, {
      startY: afterSummaryY + 2,
      margin: { left: 12, right: 12 },
      head: [[
        'Room',
        'Room Move',
        'Guest Name',
        'Status',
        'Stay Period',
        'Contacts',
        'Remarks',
        `Follow-Up 1 (+${activeIntervals.firstFollowUpDaysAfterArrival}d)`,
        'Follow-Up 2',
        `Follow-Up 3 (-${activeIntervals.preDepartureDaysBefore}d Dep)`,
      ]],
      body: detailBody,
      headStyles: { fillColor: [0, 139, 139], fontSize: 7.5 },
      styles: { fontSize: 7, cellPadding: 2, valign: 'top' },
      columnStyles: {
        0: { cellWidth: 15 },
        1: { cellWidth: 18 },
        2: { cellWidth: 34 },
        3: { cellWidth: 20 },
        4: { cellWidth: 33 },
        5: { cellWidth: 16 },
        6: { cellWidth: 33 },
        7: { cellWidth: 34 },
        8: { cellWidth: 35 },
        9: { cellWidth: 35 },
      },
    });

    const safeGsa = gsaLabel.replace(/[^a-z0-9]+/gi, '_');
    doc.save(`Monthly_Follow_Up_Report_${reportMonthKey}_${safeGsa}.pdf`);
  };

  const handleDownloadMonthlyExcel = () => {
    if (monthlyReportRecords.length === 0) return;
    const monthLabel = formatMonthLabel(reportMonthKey);
    const gsaLabel = getReportGsaLabel();

    const summaryRows = monthlyGsaSummary.map((row) => ({
      'GSA Name': row.gsaName,
      'Total Guests': row.guests,
      [`Nights in ${monthLabel}`]: row.nightsInMonth,
      'Contacts Taken': row.contactsTaken,
      'Follow-Ups Done': row.doneSlots,
      'Total Follow-Ups': row.totalSlots,
      'Overdue Follow-Ups': row.overdueSlots,
      'Completion %': row.totalSlots > 0 ? `${Math.round((row.doneSlots / row.totalSlots) * 100)}%` : '0%',
    }));

    const detailRows = monthlyReportRecords.map((r) => {
      const schedule = computeFollowUpSchedule(r.arrivalDate, r.departureDate, activeIntervals);
      const guestStatus = getGuestStayStatus(r.arrivalDate, r.departureDate, todayIso);
      const nightsInMonth = getNightsInMonth(r.arrivalDate, r.departureDate);
      const formatSlotExcel = (entry?: FollowUpEntry | null) => {
        if (!entry) return 'N/A';
        const st = entry.done ? 'DONE' : entry.date < todayIso ? 'OVERDUE' : entry.date === todayIso ? 'DUE TODAY' : 'SCHEDULED';
        return `${formatResortDate(entry.date)} (${st})${entry.remarks ? ` - ${entry.remarks}` : ''}`;
      };
      return {
        'Assigned GSA': r.assignedGsaName || 'Unassigned',
        'Room': r.roomNumber || '-',
        'Room Move': r.roomMove || '-',
        'Guest Name': r.guestName,
        'Stay Status': guestStatus,
        'Arrival Date': formatResortDate(r.arrivalDate),
        'Departure Date': formatResortDate(r.departureDate),
        'Total Stay Nights': schedule.stayDays,
        [`Nights in ${monthLabel}`]: nightsInMonth,
        'Contacts Taken': r.contactsTaken ? 'Yes' : 'No',
        'Guest Remarks': r.remarks || '-',
        'Follow-Up 1': formatSlotExcel(r.followUp1),
        'Follow-Up 2': schedule.isShortStay ? 'N/A (<=3 nights)' : formatSlotExcel(r.followUp2),
        'Follow-Up 3': schedule.isLongStay
          ? formatSlotExcel(r.followUp3)
          : schedule.isShortStay
            ? 'N/A (<=3 nights)'
            : 'N/A',
      };
    });

    const wb = XLSX.utils.book_new();
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    const wsDetails = XLSX.utils.json_to_sheet(detailRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, 'GSA Summary');
    XLSX.utils.book_append_sheet(wb, wsDetails, 'Guest Details');

    const safeGsa = gsaLabel.replace(/[^a-z0-9]+/gi, '_');
    XLSX.writeFile(wb, `Monthly_Follow_Up_Report_${reportMonthKey}_${safeGsa}.xlsx`);
  };

  return (
    <div className="space-y-6 animate-fade-in max-w-6xl mx-auto pb-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            <UserCheck className="text-nova-teal" />
            Follow Up Tracker
          </h2>
          <p className="text-gray-500 text-sm mt-0.5">
            Scheduled guest check-ins · ≤3 nights: 1 follow-up (2nd day) · 4–{activeIntervals.longStayThresholdDays} nights: {formatFirstFollowUpLabel(activeIntervals.firstFollowUpDaysAfterArrival)} &amp; {formatPreDepLabel(activeIntervals.preDepartureDaysBefore)} · &gt;{activeIntervals.longStayThresholdDays} nights: {formatFirstFollowUpLabel(activeIntervals.firstFollowUpDaysAfterArrival)}, {formatSecondFollowUpLabel(activeIntervals)} &amp; {formatPreDepLabel(activeIntervals.preDepartureDaysBefore)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {canConfigureIntervals && onSaveFollowUpIntervals && (
            <button
              type="button"
              onClick={handleOpenIntervalModal}
              className="flex items-center gap-2 bg-white border border-gray-200 text-gray-700 px-3.5 py-2.5 rounded-xl font-semibold text-sm hover:bg-gray-50 hover:text-nova-teal transition-colors whitespace-nowrap"
              title="Configure default follow-up intervals"
            >
              <SlidersHorizontal size={17} />
              Intervals
            </button>
          )}
          {canManageFollowUps && (
            <button
              type="button"
              onClick={handleOpenCsvModal}
              className="flex items-center gap-2 bg-white border border-gray-200 text-gray-700 px-3.5 py-2.5 rounded-xl font-semibold text-sm hover:bg-gray-50 hover:text-nova-teal transition-colors whitespace-nowrap"
            >
              <Upload size={17} />
              Import CSV
            </button>
          )}
          {canExportData && (
            <>
              <button
                type="button"
                onClick={handleOpenMonthlyReport}
                className="flex items-center gap-2 bg-white border border-gray-200 text-gray-700 px-3.5 py-2.5 rounded-xl font-semibold text-sm hover:bg-gray-50 hover:text-nova-teal transition-colors whitespace-nowrap"
              >
                <Calendar size={17} />
                Monthly Report
              </button>
              <button
                type="button"
                onClick={handleExportPDF}
                disabled={filteredFollowUps.length === 0}
                className="flex items-center gap-2 bg-white border border-gray-200 text-gray-700 px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-gray-50 hover:text-nova-teal transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <FileDown size={18} />
                Export PDF
              </button>
            </>
          )}
          {canManageFollowUps && (
            <button
              type="button"
              onClick={handleOpenAdd}
              className="flex items-center gap-2 bg-nova-teal text-white px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-teal-700 transition-colors shadow-sm whitespace-nowrap"
            >
              <Plus size={18} />
              Add &amp; Assign Guest
            </button>
          )}
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-gray-200">
          <p className="text-xs font-semibold text-gray-500">Tracked Guests</p>
          <p className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">{stats.total}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200">
          <p className="text-xs font-semibold text-amber-700">Due Today</p>
          <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">{stats.dueToday}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200">
          <p className="text-xs font-semibold text-red-700">Overdue</p>
          <p className="text-2xl font-bold text-red-700 mt-1 tabular-nums">{stats.overdue}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-200">
          <p className="text-xs font-semibold text-emerald-700">All Follow-Ups Done</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{stats.completed}</p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white p-4 rounded-xl border border-gray-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
            <input
              type="text"
              placeholder="Search guest, room, or GSA..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="gsa-filter" className="text-xs font-semibold text-gray-500 whitespace-nowrap">
              Filter by GSA:
            </label>
            {canViewAllFollowUps ? (
              <select
                id="gsa-filter"
                value={effectiveGsaFilter}
                onChange={(e) => setSelectedGsaFilter(e.target.value)}
                className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium text-gray-800 bg-white focus:outline-none focus:border-nova-teal min-w-[165px]"
              >
                <option value="All">All GSAs</option>
                <option value="MY_GUESTS">My Guests ({currentUser.name})</option>
                <option value="UNASSIGNED">Unassigned</option>
                {gsaFilterOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex items-center gap-1.5">
                <select
                  id="gsa-filter"
                  value="MY_GUESTS"
                  disabled
                  title="Locked to your assigned guests"
                  className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium text-gray-600 bg-gray-100 cursor-not-allowed min-w-[165px]"
                >
                  <option value="MY_GUESTS">{currentUser.name} (My Guests)</option>
                </select>
                <span
                  className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 whitespace-nowrap"
                  title="Filter locked to your assigned guests"
                >
                  <Lock size={13} className="text-gray-400" />
                  Locked
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1 p-1 bg-gray-100 rounded-lg overflow-x-auto">
          {(['All', 'Due Today', 'Overdue', 'In-House', 'Completed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab
                  ? 'bg-white text-nova-teal shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* Follow-Up Records List */}
      {filteredFollowUps.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <UserCheck size={40} className="mx-auto text-gray-300 mb-3" />
          <h3 className="text-base font-semibold text-gray-800">No follow-up guests match your filters</h3>
          <p className="text-xs text-gray-500 mt-1">
            {accessibleFollowUps.length === 0
              ? canManageFollowUps
                ? 'Add a guest stay and assign a GSA to start tracking scheduled follow-ups.'
                : 'Guests assigned to you by Admin or FOM will appear here.'
              : 'Try clearing the GSA filter or switching status tabs.'}
          </p>
          {accessibleFollowUps.length === 0 && canManageFollowUps && (
            <button
              type="button"
              onClick={handleOpenAdd}
              className="mt-4 inline-flex items-center gap-2 bg-nova-teal text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-teal-700 transition-colors"
            >
              <Plus size={16} />
              Add First Guest
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredFollowUps.map((record) => {
            const schedule = computeFollowUpSchedule(
              record.arrivalDate,
              record.departureDate,
              activeIntervals
            );
            const stayStatus = getGuestStayStatus(record.arrivalDate, record.departureDate, todayIso);
            const slots = getRecordSlots(record);
            const isAssignedToMe = isGuestAssignedToUser(record, currentUser);
            const canEditRemarks = canManageFollowUps || (canUpdateRemarks && isAssignedToMe);

            return (
              <div
                key={record.id}
                className="bg-white rounded-xl border border-gray-200 p-5 space-y-4"
              >
                {/* Guest Header Row */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3.5 border-b border-gray-100">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-gray-900">
                        {record.roomNumber ? `Room ${record.roomNumber}` : 'Room TBA'}
                      </span>
                      <span className="text-gray-300" aria-hidden="true">·</span>
                      <span className="text-base font-semibold text-nova-teal">{record.guestName}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 tabular-nums">
                      <span>Arrival: {formatResortDate(record.arrivalDate)}</span>
                      <span aria-hidden="true">·</span>
                      <span>Departure: {formatResortDate(record.departureDate)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {schedule.stayDays} {schedule.stayDays === 1 ? 'night' : 'nights'} ({schedule.followUpCount} {schedule.followUpCount === 1 ? 'follow-up' : 'follow-ups'})
                      </span>
                    </div>
                  </div>

                  {/* GSA Assignment & Admin/FOM Controls */}
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    {canManageFollowUps ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-gray-500">Assigned GSA:</span>
                        <select
                          value={record.assignedGsaId || ''}
                          disabled={savingKey === `${record.id}-assign`}
                          onChange={(e) => handleAssignGsa(record, e.target.value)}
                          className="px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs font-semibold text-gray-800 bg-gray-50 focus:outline-none focus:border-nova-teal"
                          aria-label={`Assign GSA for ${record.guestName}`}
                        >
                          <option value="">Unassigned</option>
                          {assignableGsas.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} ({u.role})
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="text-xs text-gray-600 flex items-center gap-1.5">
                        {!isAssignedToMe && <Lock size={13} className="text-gray-400" />}
                        <span>
                          Assigned GSA:{' '}
                          <strong className="text-gray-900">
                            {record.assignedGsaName || 'Unassigned'}
                          </strong>
                        </span>
                      </div>
                    )}

                    {canManageFollowUps && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(record)}
                          className="p-2 text-gray-400 hover:text-nova-teal hover:bg-teal-50 rounded-lg transition-colors"
                          title="Edit guest stay details"
                        >
                          <Edit2 size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Remove ${record.guestName} from Follow Up Tracker?`)) {
                              onDeleteFollowUp(record.id);
                            }
                          }}
                          className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                          title="Delete record"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Guest Details Columns: Status, Room Move, Contacts Taken, Remarks */}
                <GuestDetailsRow
                  record={record}
                  stayStatus={stayStatus}
                  canEdit={canEditRemarks}
                  savingKey={savingKey}
                  onUpdateDetails={(updates, keySuffix) =>
                    handleUpdateGuestDetails(record, updates, keySuffix)
                  }
                />

                {/* Permission hint if viewing another GSA's guest */}
                {!canEditRemarks && canUpdateRemarks && (
                  <p className="text-xs text-gray-500 flex items-center gap-1.5">
                    <Lock size={12} className="text-gray-400" />
                    Read-only: Only {record.assignedGsaName !== 'Unassigned' ? record.assignedGsaName : 'the assigned GSA'} or Admin/FOM can update remarks for this guest.
                  </p>
                )}

                {/* Follow-Up Slots Grid (1 slot for <=3 nights, 2 slots for 4-7 nights, 3 slots for >7 nights) */}
                <div
                  className={`grid grid-cols-1 gap-3 ${
                    slots.length === 3
                      ? 'md:grid-cols-3'
                      : slots.length === 2
                        ? 'md:grid-cols-2'
                        : ''
                  }`}
                >
                  {slots.map((slot) => (
                    <FollowUpSlotCard
                      key={`${record.id}-${slot.key}-${slot.entry.date}`}
                      slotKey={slot.key}
                      title={slot.title}
                      entry={slot.entry}
                      todayIso={todayIso}
                      canEdit={canEditRemarks}
                      isSaving={savingKey === `${record.id}-${slot.key}`}
                      onSaveSlot={(key, remarks, done) => handleSaveSlot(record, key, remarks, done)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Guest Modal (Admin / FOM only) */}
      {isModalOpen && canManageFollowUps && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
          <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
              <div>
                <h3 className="text-lg font-bold text-gray-900">
                  {editingRecord ? 'Edit Guest Follow-Up' : 'Add Guest & Assign GSA'}
                </h3>
                <p className="text-xs text-gray-500">
                  Follow-up dates are generated automatically based on length of stay.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-2 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="p-5 overflow-y-auto space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
                  <AlertCircle size={16} />
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Room / Villa Number</label>
                  <input
                    type="text"
                    value={roomNumber}
                    onChange={(e) => setRoomNumber(e.target.value)}
                    placeholder="e.g. 204"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Guest Name *</label>
                  <input
                    required
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Full guest name"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Arrival Date *</label>
                  <input
                    required
                    type="date"
                    value={arrivalDate}
                    onChange={(e) => setArrivalDate(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Departure Date *</label>
                  <input
                    required
                    type="date"
                    value={departureDate}
                    onChange={(e) => setDepartureDate(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Room Move</label>
                  <input
                    type="text"
                    value={roomMove}
                    onChange={(e) => setRoomMove(e.target.value)}
                    placeholder="e.g. 204 -> 310"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Contacts Taken</label>
                  <select
                    value={contactsTaken ? 'yes' : 'no'}
                    onChange={(e) => setContactsTaken(e.target.value === 'yes')}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  >
                    <option value="no">No</option>
                    <option value="yes">Yes</option>
                  </select>
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="text-xs font-semibold text-gray-600">Assign to GSA</label>
                  <select
                    value={assignedGsaId}
                    onChange={(e) => setAssignedGsaId(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  >
                    <option value="">Unassigned</option>
                    {assignableGsas.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="text-xs font-semibold text-gray-600">Remarks</label>
                  <textarea
                    value={guestRemarks}
                    onChange={(e) => setGuestRemarks(e.target.value)}
                    rows={2}
                    placeholder="General guest remarks, preferences, or notes..."
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900 resize-none"
                  />
                </div>
              </div>

              {/* Automatic Follow-Up Schedule Preview */}
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
                <p className="text-xs font-semibold text-gray-700 tabular-nums">
                  Auto-Scheduled Follow-Ups · {modalSchedulePreview.stayDays}{' '}
                  {modalSchedulePreview.stayDays === 1 ? 'night' : 'nights'} (
                  {modalSchedulePreview.followUpCount}{' '}
                  {modalSchedulePreview.followUpCount === 1 ? 'follow-up' : 'follow-ups'})
                </p>
                <div
                  className={`grid grid-cols-1 gap-2 text-xs text-gray-600 tabular-nums ${
                    modalSchedulePreview.followUpCount === 3
                      ? 'sm:grid-cols-3'
                      : modalSchedulePreview.followUpCount === 2
                        ? 'sm:grid-cols-2'
                        : ''
                  }`}
                >
                  {modalSchedulePreview.isShortStay ? (
                    <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                      <span className="block font-semibold text-gray-800">
                        1. 2nd Day of Stay
                      </span>
                      <span>{formatResortDate(modalSchedulePreview.followUp1Date)}</span>
                    </div>
                  ) : (
                    <>
                      <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                        <span className="block font-semibold text-gray-800">
                          1. {formatFirstFollowUpLabel(activeIntervals.firstFollowUpDaysAfterArrival)}
                        </span>
                        <span>{formatResortDate(modalSchedulePreview.followUp1Date)}</span>
                      </div>
                      {modalSchedulePreview.isLongStay ? (
                        <>
                          <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                            <span className="block font-semibold text-gray-800">
                              2. {formatSecondFollowUpLabel(activeIntervals)}
                            </span>
                            <span>{formatResortDate(modalSchedulePreview.followUp2Date)}</span>
                          </div>
                          <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                            <span className="block font-semibold text-gray-800">
                              3. {formatPreDepLabel(activeIntervals.preDepartureDaysBefore)}
                            </span>
                            <span>{formatResortDate(modalSchedulePreview.followUp3Date)}</span>
                          </div>
                        </>
                      ) : (
                        <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                          <span className="block font-semibold text-gray-800">
                            2. {formatPreDepLabel(activeIntervals.preDepartureDaysBefore)}
                          </span>
                          <span>{formatResortDate(modalSchedulePreview.followUp2Date)}</span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-sm font-semibold text-gray-600 hover:text-gray-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 bg-nova-teal text-white px-5 py-2 rounded-xl text-sm font-semibold hover:bg-teal-700 transition-colors disabled:opacity-50"
                >
                  <Save size={16} />
                  {editingRecord ? 'Save Changes' : 'Save & Assign'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import CSV Modal */}
      {isCsvModalOpen && canManageFollowUps && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
          <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
              <div>
                <h3 className="text-lg font-bold text-gray-900">Bulk Import Guests from CSV</h3>
                <p className="text-xs text-gray-500">
                  Upload a CSV file to import guests and auto-generate follow-up dates using current intervals.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCsvModalOpen(false)}
                className="p-2 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-gray-50 border border-gray-200">
                <div className="text-xs text-gray-600 space-y-0.5">
                  <p className="font-semibold text-gray-800">Expected CSV Columns</p>
                  <p className="font-mono text-[11px] text-gray-600">
                    room_number, room_move, guest_name*, arrival_date*, departure_date*, assigned_gsa, contacts_taken, remarks
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadCsvTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 text-xs font-semibold text-nova-teal hover:bg-teal-50 shrink-0"
                >
                  <Download size={14} />
                  Download Sample CSV
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">CSV File *</label>
                  <input
                    ref={csvFileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCsvFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => csvFileInputRef.current?.click()}
                    className="w-full px-3 py-2 border border-dashed border-gray-300 rounded-lg text-sm text-gray-700 hover:border-nova-teal hover:bg-teal-50/30 transition-colors flex items-center justify-center gap-2"
                  >
                    <Upload size={16} className="text-nova-teal" />
                    <span className="truncate">
                      {csvFileName ? csvFileName : 'Choose .csv file...'}
                    </span>
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">
                    Default GSA (when CSV GSA is blank/unmatched)
                  </label>
                  <select
                    value={csvFallbackGsaId}
                    onChange={(e) => setCsvFallbackGsaId(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  >
                    <option value="">Unassigned</option>
                    {assignableGsas.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {csvParseError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{csvParseError}</span>
                </div>
              )}

              {csvRows.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-gray-700 tabular-nums">
                      Preview: {validCsvRows.length} valid · {csvRows.length - validCsvRows.length} invalid
                    </span>
                    <span className="text-gray-500">
                      Supports YYYY-MM-DD, DD/MM/YYYY, or DD-MMM-YYYY dates
                    </span>
                  </div>
                  <div className="border border-gray-200 rounded-xl overflow-x-auto max-h-64">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-gray-50 text-gray-600 sticky top-0 border-b border-gray-200">
                        <tr>
                          <th className="py-2 px-2.5 font-semibold">Row</th>
                          <th className="py-2 px-2.5 font-semibold">Room</th>
                          <th className="py-2 px-2.5 font-semibold">Move</th>
                          <th className="py-2 px-2.5 font-semibold">Guest Name</th>
                          <th className="py-2 px-2.5 font-semibold">Arrival</th>
                          <th className="py-2 px-2.5 font-semibold">Departure</th>
                          <th className="py-2 px-2.5 font-semibold">GSA</th>
                          <th className="py-2 px-2.5 font-semibold">Contacts</th>
                          <th className="py-2 px-2.5 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {csvRows.map((row) => (
                          <tr
                            key={row.rowNumber}
                            className={row.error ? 'bg-red-50/60' : 'bg-white'}
                          >
                            <td className="py-1.5 px-2.5 text-gray-500 tabular-nums">{row.rowNumber}</td>
                            <td className="py-1.5 px-2.5 font-medium text-gray-800">{row.roomNumber || '-'}</td>
                            <td className="py-1.5 px-2.5 text-gray-600">{row.roomMove || '-'}</td>
                            <td className="py-1.5 px-2.5 font-medium text-gray-900">{row.guestName || '-'}</td>
                            <td className="py-1.5 px-2.5 tabular-nums text-gray-700">{row.arrivalDate}</td>
                            <td className="py-1.5 px-2.5 tabular-nums text-gray-700">{row.departureDate}</td>
                            <td className="py-1.5 px-2.5 text-gray-700">{row.assignedGsaName}</td>
                            <td className="py-1.5 px-2.5 text-gray-700">{row.contactsTaken ? 'Yes' : 'No'}</td>
                            <td className="py-1.5 px-2.5">
                              {row.error ? (
                                <span className="text-red-700 font-semibold">{row.error}</span>
                              ) : row.warning ? (
                                <span className="text-amber-700 font-medium">
                                  Ready ({row.followUpCount} FU · {row.warning})
                                </span>
                              ) : (
                                <span className="text-emerald-700 font-semibold">
                                  Ready ({row.followUpCount} FU)
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsCsvModalOpen(false)}
                  className="px-4 py-2 text-sm font-semibold text-gray-600 hover:text-gray-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isImportingCsv || validCsvRows.length === 0}
                  onClick={handleConfirmCsvImport}
                  className="inline-flex items-center gap-2 bg-nova-teal text-white px-5 py-2 rounded-xl text-sm font-semibold hover:bg-teal-700 transition-colors disabled:opacity-50"
                >
                  <Upload size={16} />
                  {isImportingCsv
                    ? 'Importing...'
                    : `Import ${validCsvRows.length} ${validCsvRows.length === 1 ? 'Guest' : 'Guests'}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Follow-Up Intervals Settings Modal */}
      {isIntervalModalOpen && canConfigureIntervals && onSaveFollowUpIntervals && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
          <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
              <div>
                <h3 className="text-lg font-bold text-gray-900">Default Follow-Up Intervals</h3>
                <p className="text-xs text-gray-500">
                  Configure default timing for all scheduled guest follow-ups across the property.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsIntervalModalOpen(false)}
                className="p-2 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveIntervals} className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-700">
                    1st Follow-Up (Days After Arrival)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={14}
                    value={draftIntervals.firstFollowUpDaysAfterArrival}
                    onChange={(e) =>
                      setDraftIntervals((prev) => ({
                        ...prev,
                        firstFollowUpDaysAfterArrival: Math.max(0, Math.min(14, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900 tabular-nums"
                  />
                  <p className="text-[11px] text-gray-400">Default: 2 days after arrival</p>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-700">
                    Long-Stay Threshold (Nights)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={30}
                    value={draftIntervals.longStayThresholdDays}
                    onChange={(e) =>
                      setDraftIntervals((prev) => ({
                        ...prev,
                        longStayThresholdDays: Math.max(2, Math.min(30, Number(e.target.value) || 2)),
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900 tabular-nums"
                  />
                  <p className="text-[11px] text-gray-400">
                    ≤{draftIntervals.longStayThresholdDays} nights: 2 follow-ups · &gt;{draftIntervals.longStayThresholdDays} nights: 3 follow-ups
                  </p>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-700">
                    2nd Follow-Up (&gt;{draftIntervals.longStayThresholdDays} Nights)
                  </label>
                  <select
                    value={draftIntervals.secondFollowUpMode}
                    onChange={(e) =>
                      setDraftIntervals((prev) => ({
                        ...prev,
                        secondFollowUpMode: e.target.value === 'fixed_days' ? 'fixed_days' : 'midpoint',
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                  >
                    <option value="midpoint">Middle of Stay (50% of nights)</option>
                    <option value="fixed_days">Fixed Days After Arrival</option>
                  </select>
                </div>

                {draftIntervals.secondFollowUpMode === 'fixed_days' ? (
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-gray-700">
                      2nd Follow-Up Days After Arrival
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={draftIntervals.secondFollowUpDaysAfterArrival}
                      onChange={(e) =>
                        setDraftIntervals((prev) => ({
                          ...prev,
                          secondFollowUpDaysAfterArrival: Math.max(1, Math.min(30, Number(e.target.value) || 1)),
                        }))
                      }
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900 tabular-nums"
                    />
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-gray-700">
                      Pre-Departure Follow-Up (Days Before Dep)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={14}
                      value={draftIntervals.preDepartureDaysBefore}
                      onChange={(e) =>
                        setDraftIntervals((prev) => ({
                          ...prev,
                          preDepartureDaysBefore: Math.max(0, Math.min(14, Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900 tabular-nums"
                    />
                    <p className="text-[11px] text-gray-400">Default: 1 day before departure</p>
                  </div>
                )}

                {draftIntervals.secondFollowUpMode === 'fixed_days' && (
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-semibold text-gray-700">
                      Pre-Departure Follow-Up (Days Before Departure)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={14}
                      value={draftIntervals.preDepartureDaysBefore}
                      onChange={(e) =>
                        setDraftIntervals((prev) => ({
                          ...prev,
                          preDepartureDaysBefore: Math.max(0, Math.min(14, Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal bg-white text-gray-900 tabular-nums"
                    />
                    <p className="text-[11px] text-gray-400">Default: 1 day before departure</p>
                  </div>
                )}
              </div>

              {/* Sample Preview */}
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 space-y-1.5 text-xs text-gray-600 tabular-nums">
                <p className="font-semibold text-gray-800">Schedule Preview (if arriving {formatResortDate(todayIso)})</p>
                {(() => {
                  const briefEx = computeFollowUpSchedule(todayIso, addUtcDays(todayIso, 3), draftIntervals);
                  const shortEx = computeFollowUpSchedule(todayIso, addUtcDays(todayIso, 5), draftIntervals);
                  const longEx = computeFollowUpSchedule(todayIso, addUtcDays(todayIso, 10), draftIntervals);
                  return (
                    <>
                      <p>
                        ≤3-night stay: 1st (2nd day) {formatResortDate(briefEx.followUp1Date)}
                      </p>
                      <p>
                        5-night stay: 1st {formatResortDate(shortEx.followUp1Date)} · Pre-Dep {formatResortDate(shortEx.followUp2Date)}
                      </p>
                      <p>
                        10-night stay: 1st {formatResortDate(longEx.followUp1Date)} · 2nd {formatResortDate(longEx.followUp2Date)} · Pre-Dep {formatResortDate(longEx.followUp3Date)}
                      </p>
                    </>
                  );
                })()}
              </div>

              <label className="flex items-start gap-2.5 text-xs text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={recalculatePending}
                  onChange={(e) => setRecalculatePending(e.target.checked)}
                  className="mt-0.5 rounded border-gray-300 text-nova-teal focus:ring-nova-teal"
                />
                <span>
                  Also recalculate pending (not yet completed) follow-up dates for current In-House &amp; Expected guests
                </span>
              </label>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setDraftIntervals({ ...DEFAULT_FOLLOW_UP_INTERVALS })}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-600 hover:text-nova-teal"
                >
                  <RotateCcw size={13} />
                  Reset to Defaults
                </button>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setIsIntervalModalOpen(false)}
                    className="px-4 py-2 text-sm font-semibold text-gray-600 hover:text-gray-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingIntervals}
                    className="inline-flex items-center gap-2 bg-nova-teal text-white px-5 py-2 rounded-xl text-sm font-semibold hover:bg-teal-700 transition-colors disabled:opacity-50"
                  >
                    <Save size={16} />
                    {isSavingIntervals ? 'Saving...' : 'Save Intervals'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Monthly Report Modal (Based on Stay Dates) */}
      {isMonthlyReportOpen && canExportData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
          <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
              <div>
                <h3 className="text-lg font-bold text-gray-900">
                  Monthly Follow-Up Report (By Stay Dates)
                </h3>
                <p className="text-xs text-gray-500">
                  Generate monthly PDF or Excel reports for each GSA based on guest arrival &amp; departure dates.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsMonthlyReportOpen(false)}
                className="p-2 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Report Filter Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Month</label>
                  <select
                    value={reportMonthNum}
                    onChange={(e) => setReportMonthNum(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white text-gray-900 focus:outline-none focus:border-nova-teal"
                  >
                    {[
                      'January', 'February', 'March', 'April', 'May', 'June',
                      'July', 'August', 'September', 'October', 'November', 'December',
                    ].map((name, idx) => (
                      <option key={name} value={idx + 1}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Year</label>
                  <select
                    value={reportYearNum}
                    onChange={(e) => setReportYearNum(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white text-gray-900 focus:outline-none focus:border-nova-teal tabular-nums"
                  >
                    {reportYearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Stay Date Basis</label>
                  <select
                    value={reportStayBasis}
                    onChange={(e) =>
                      setReportStayBasis(e.target.value as 'overlap' | 'arrival' | 'departure')
                    }
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white text-gray-900 focus:outline-none focus:border-nova-teal"
                  >
                    <option value="overlap">Overlapping Month</option>
                    <option value="arrival">Arrivals in Month</option>
                    <option value="departure">Departures in Month</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">GSA</label>
                  {canViewAllFollowUps ? (
                    <select
                      value={effectiveReportGsaFilter}
                      onChange={(e) => setReportGsaFilter(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white text-gray-900 focus:outline-none focus:border-nova-teal"
                    >
                      <option value="All">All GSAs</option>
                      <option value="MY_GUESTS">My Guests ({currentUser.name})</option>
                      <option value="UNASSIGNED">Unassigned</option>
                      {gsaFilterOptions.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      readOnly
                      value={`${currentUser.name} (Locked)`}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-gray-100 text-gray-600 cursor-not-allowed"
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Guest Status</label>
                  <select
                    value={reportStatusFilter}
                    onChange={(e) =>
                      setReportStatusFilter(
                        e.target.value as
                          | 'All'
                          | 'In-House'
                          | 'Checked-Out'
                          | 'Expected'
                          | 'Due-Out'
                          | 'Due Today'
                          | 'Overdue'
                          | 'Completed'
                      )
                    }
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white text-gray-900 focus:outline-none focus:border-nova-teal"
                  >
                    <option value="All">All Statuses</option>
                    <option value="In-House">In-House</option>
                    <option value="Checked-Out">Checked-Out</option>
                    <option value="Expected">Expected</option>
                    <option value="Due-Out">Due-Out</option>
                    <option value="Due Today">Due Today</option>
                    <option value="Overdue">Overdue</option>
                    <option value="Completed">All Follow-Ups Done</option>
                  </select>
                </div>
              </div>

              {/* Preview Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
                  <p className="text-[11px] font-semibold text-gray-500">Matched Guests</p>
                  <p className="text-xl font-bold text-gray-900 mt-0.5 tabular-nums">
                    {monthlyReportTotals.guests}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
                  <p className="text-[11px] font-semibold text-gray-500">
                    Nights in {formatMonthLabel(reportMonthKey)}
                  </p>
                  <p className="text-xl font-bold text-gray-900 mt-0.5 tabular-nums">
                    {monthlyReportTotals.nightsInMonth}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
                  <p className="text-[11px] font-semibold text-emerald-700">Follow-Ups Done</p>
                  <p className="text-xl font-bold text-emerald-700 mt-0.5 tabular-nums">
                    {monthlyReportTotals.doneSlots}/{monthlyReportTotals.totalSlots}
                    <span className="text-xs font-semibold ml-1 text-emerald-600">
                      ({monthlyReportTotals.totalSlots > 0
                        ? Math.round((monthlyReportTotals.doneSlots / monthlyReportTotals.totalSlots) * 100)
                        : 0}%)
                    </span>
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
                  <p className="text-[11px] font-semibold text-nova-teal">Contacts Taken</p>
                  <p className="text-xl font-bold text-nova-teal mt-0.5 tabular-nums">
                    {monthlyReportTotals.contactsTaken}/{monthlyReportTotals.guests}
                  </p>
                </div>
              </div>

              {/* Per-GSA Breakdown Preview */}
              {monthlyGsaSummary.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-gray-200 bg-gray-50/50">
                  <Calendar size={32} className="mx-auto text-gray-300 mb-2" />
                  <p className="text-sm font-semibold text-gray-700">
                    No guest stays found for {formatMonthLabel(reportMonthKey)}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">
                    Try changing the month, stay date basis, or GSA filter.
                  </p>
                </div>
              ) : (
                <div className="border border-gray-200 rounded-xl overflow-x-auto max-h-64">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-gray-50 text-gray-600 sticky top-0 border-b border-gray-200">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">GSA Name</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Guests</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Nights in Month</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Contacts Taken</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Follow-Ups Done</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Overdue</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Completion</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {monthlyGsaSummary.map((row) => {
                        const pct =
                          row.totalSlots > 0
                            ? Math.round((row.doneSlots / row.totalSlots) * 100)
                            : 0;
                        return (
                          <tr key={row.gsaName} className="bg-white hover:bg-gray-50/60">
                            <td className="py-2 px-3 font-semibold text-gray-900">{row.gsaName}</td>
                            <td className="py-2 px-3 text-right tabular-nums text-gray-700">{row.guests}</td>
                            <td className="py-2 px-3 text-right tabular-nums text-gray-700">{row.nightsInMonth}</td>
                            <td className="py-2 px-3 text-right tabular-nums text-gray-700">
                              {row.contactsTaken} / {row.guests}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-emerald-700 font-medium">
                              {row.doneSlots} / {row.totalSlots}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-red-700 font-medium">
                              {row.overdueSlots}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums font-semibold text-gray-900">
                              {pct}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsMonthlyReportOpen(false)}
                  className="px-4 py-2 text-sm font-semibold text-gray-600 hover:text-gray-800"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={monthlyReportRecords.length === 0}
                  onClick={handleDownloadMonthlyExcel}
                  className="inline-flex items-center gap-2 bg-white border border-gray-200 text-gray-700 px-4 py-2 rounded-xl text-sm font-semibold hover:bg-gray-50 hover:text-nova-teal transition-colors disabled:opacity-50"
                >
                  <FileSpreadsheet size={16} />
                  Download Excel
                </button>
                <button
                  type="button"
                  disabled={monthlyReportRecords.length === 0}
                  onClick={handleDownloadMonthlyPdf}
                  className="inline-flex items-center gap-2 bg-nova-teal text-white px-5 py-2 rounded-xl text-sm font-semibold hover:bg-teal-700 transition-colors disabled:opacity-50"
                >
                  <FileDown size={16} />
                  Download Monthly PDF
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
