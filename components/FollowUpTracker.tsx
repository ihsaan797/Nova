import React, { useState, useEffect, useMemo } from 'react';
import { GuestFollowUp, FollowUpEntry, User } from '../types';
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
  Check
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { drawPdfHeader, getCachedPdfLogo, preparePdfLogo } from '../services/pdfLogo';

interface FollowUpTrackerProps {
  followUps: GuestFollowUp[];
  users: User[];
  currentUser: User;
  logoUrl?: string;
  canManageFollowUps: boolean;
  canViewAllFollowUps: boolean;
  canUpdateRemarks: boolean;
  canExportData?: boolean;
  onAddFollowUp: (
    payload: Omit<GuestFollowUp, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onUpdateFollowUp: (
    id: string,
    updates: Partial<GuestFollowUp>
  ) => Promise<void>;
  onDeleteFollowUp: (id: string) => Promise<void>;
}

const FOLLOW_UP_GSA_ROLES: Set<string> = new Set([
  'GSA',
  'Senior GSA',
  'FO Executive',
  'Executive',
  'Asst. FOM',
  'Front Office Manager',
]);

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const parseUtcDate = (dateStr: string): number | null => {
  if (!dateStr) return null;
  const parts = dateStr.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
};

const addUtcDays = (dateStr: string, days: number): string => {
  const ms = parseUtcDate(dateStr);
  if (ms === null) return dateStr;
  const d = new Date(ms + days * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const getLocalTodayIso = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const formatResortDate = (dateStr?: string | null): string => {
  if (!dateStr) return '-';
  const clean = dateStr.split('T')[0];
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return dateStr;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(parts[2]).padStart(2, '0')}-${months[parts[1] - 1]}-${parts[0]}`;
};

export interface FollowUpScheduleResult {
  stayDays: number;
  isLongStay: boolean;
  followUp1Date: string;
  followUp2Date: string;
  followUp3Date: string | null;
}

/**
 * Computes follow-up dates from arrival & departure dates:
 * - Guests staying <= 7 days: 2 follow-ups (2nd day of stay, 1 day before departure)
 * - Guests staying > 7 days: 3 follow-ups (2nd day of stay, middle of stay, 1 day before departure)
 */
export const computeFollowUpSchedule = (
  arrivalDate: string,
  departureDate: string
): FollowUpScheduleResult => {
  const arrMs = parseUtcDate(arrivalDate);
  const depMs = parseUtcDate(departureDate);
  if (arrMs === null || depMs === null) {
    return {
      stayDays: 1,
      isLongStay: false,
      followUp1Date: arrivalDate,
      followUp2Date: departureDate,
      followUp3Date: null,
    };
  }

  const stayDays = Math.max(1, Math.round((depMs - arrMs) / MS_PER_DAY));
  const isLongStay = stayDays > 7;
  const followUp1Date = stayDays >= 2 ? addUtcDays(arrivalDate, 1) : arrivalDate;
  const preDepartureDate = stayDays >= 2 ? addUtcDays(departureDate, -1) : departureDate;

  if (isLongStay) {
    const midOffset = Math.max(2, Math.floor(stayDays / 2));
    const followUp2Date = addUtcDays(arrivalDate, midOffset);
    return {
      stayDays,
      isLongStay: true,
      followUp1Date,
      followUp2Date,
      followUp3Date: preDepartureDate,
    };
  }

  return {
    stayDays,
    isLongStay: false,
    followUp1Date,
    followUp2Date: preDepartureDate,
    followUp3Date: null,
  };
};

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
  canManageFollowUps,
  canViewAllFollowUps,
  canUpdateRemarks,
  canExportData = true,
  onAddFollowUp,
  onUpdateFollowUp,
  onDeleteFollowUp,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedGsaFilter, setSelectedGsaFilter] = useState<string>(
    canViewAllFollowUps ? 'All' : 'MY_GUESTS'
  );
  const [statusFilter, setStatusFilter] = useState<'All' | 'Due Today' | 'Overdue' | 'In-House' | 'Completed'>('In-House');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<GuestFollowUp | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);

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
    const schedule = computeFollowUpSchedule(record.arrivalDate, record.departureDate);
    if (schedule.isLongStay) {
      return [
        { key: 'followUp1', title: 'Follow-Up 1 · 2nd Day of Stay', entry: record.followUp1 },
        { key: 'followUp2', title: 'Follow-Up 2 · Mid-Stay', entry: record.followUp2 },
        {
          key: 'followUp3',
          title: 'Follow-Up 3 · Day Before Departure',
          entry: record.followUp3 || {
            date: schedule.followUp3Date || record.departureDate,
            done: false,
            remarks: '',
          },
        },
      ];
    }
    return [
      { key: 'followUp1', title: 'Follow-Up 1 · 2nd Day of Stay', entry: record.followUp1 },
      { key: 'followUp2', title: 'Follow-Up 2 · Day Before Departure', entry: record.followUp2 },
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
  }, [accessibleFollowUps, searchTerm, effectiveGsaFilter, statusFilter, currentUser, todayIso]);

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
    () => computeFollowUpSchedule(arrivalDate, departureDate),
    [arrivalDate, departureDate]
  );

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
    const schedule = computeFollowUpSchedule(arrivalDate, departureDate);

    setIsSubmitting(true);
    try {
      if (editingRecord) {
        const nextFollowUp1: FollowUpEntry = {
          ...editingRecord.followUp1,
          date: schedule.followUp1Date,
        };
        const nextFollowUp2: FollowUpEntry = {
          ...editingRecord.followUp2,
          date: schedule.followUp2Date,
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
          followUp2: { date: schedule.followUp2Date, done: false, remarks: '' },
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
        const schedule = computeFollowUpSchedule(r.arrivalDate, r.departureDate);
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
            `${formatResortDate(r.arrivalDate)} to ${formatResortDate(r.departureDate)}\n(${schedule.stayDays} nights | ${schedule.isLongStay ? '3 follow-ups' : '2 follow-ups'})`
          ),
          cellWithHighlight(r.contactsTaken ? 'Yes' : 'No'),
          cellWithHighlight(r.remarks?.trim() || '-'),
          cellWithHighlight(formatSlotCell(r.followUp1)),
          cellWithHighlight(formatSlotCell(r.followUp2)),
          cellWithHighlight(
            schedule.isLongStay ? formatSlotCell(r.followUp3) : 'N/A (<=7 nights)'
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
        'Follow-Up 1 (Day 2)',
        'Follow-Up 2',
        'Follow-Up 3 (Pre-Dep)',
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
            Scheduled guest check-ins · ≤7 nights: Day 2 &amp; Day Before Departure · &gt;7 nights: Day 2, Mid-Stay &amp; Day Before Departure
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {canExportData && (
            <button
              type="button"
              onClick={handleExportPDF}
              disabled={filteredFollowUps.length === 0}
              className="flex items-center gap-2 bg-white border border-gray-200 text-gray-700 px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-gray-50 hover:text-nova-teal transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <FileDown size={18} />
              Export PDF
            </button>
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
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-sm">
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
                className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium text-gray-800 bg-white focus:outline-none focus:border-nova-teal min-w-[170px]"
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
                  className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium text-gray-600 bg-gray-100 cursor-not-allowed min-w-[170px]"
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
            const schedule = computeFollowUpSchedule(record.arrivalDate, record.departureDate);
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
                        {schedule.stayDays} {schedule.stayDays === 1 ? 'night' : 'nights'} ({schedule.isLongStay ? '3 follow-ups' : '2 follow-ups'})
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

                {/* Follow-Up Slots Grid (2 slots for <=7 nights, 3 slots for >7 nights) */}
                <div className={`grid grid-cols-1 gap-3 ${slots.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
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
                  {modalSchedulePreview.isLongStay ? '3 follow-ups' : '2 follow-ups'})
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-gray-600 tabular-nums">
                  <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                    <span className="block font-semibold text-gray-800">1. 2nd Day of Stay</span>
                    <span>{formatResortDate(modalSchedulePreview.followUp1Date)}</span>
                  </div>
                  {modalSchedulePreview.isLongStay ? (
                    <>
                      <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                        <span className="block font-semibold text-gray-800">2. Mid-Stay</span>
                        <span>{formatResortDate(modalSchedulePreview.followUp2Date)}</span>
                      </div>
                      <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                        <span className="block font-semibold text-gray-800">3. Day Before Departure</span>
                        <span>{formatResortDate(modalSchedulePreview.followUp3Date)}</span>
                      </div>
                    </>
                  ) : (
                    <div className="bg-white p-2.5 rounded-lg border border-gray-200">
                      <span className="block font-semibold text-gray-800">2. Day Before Departure</span>
                      <span>{formatResortDate(modalSchedulePreview.followUp2Date)}</span>
                    </div>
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
    </div>
  );
};
