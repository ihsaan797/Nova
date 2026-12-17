import React, { useEffect, useState } from 'react';
import {
  Announcement,
  AnnouncementBannerSettings,
  BannerColorPreset,
  BannerDesignStyle,
  BannerFontSize,
  BannerScrollSpeed,
  LoginFont,
  UserRole,
} from '../types';
import { DEFAULT_BANNER_SETTINGS } from '../services/bannerSettings';
import { AnnouncementBanner } from './AnnouncementBanner';
import {
  Megaphone,
  Plus,
  Edit2,
  Trash2,
  Check,
  X,
  ShieldAlert,
  Loader2,
  Eye,
  EyeOff,
  AlertCircle,
  Palette,
  RotateCcw,
  Save,
  Sliders,
} from 'lucide-react';

interface AnnouncementManagerProps {
  announcements: Announcement[];
  bannerSettings: AnnouncementBannerSettings;
  userRole?: UserRole;
  canEdit?: boolean;
  onAddAnnouncement: (message: string, isActive: boolean) => Promise<void>;
  onUpdateAnnouncement: (
    id: string,
    updates: Partial<Pick<Announcement, 'message' | 'isActive'>>
  ) => Promise<void>;
  onDeleteAnnouncement: (id: string) => Promise<void>;
  onSaveBannerSettings: (settings: AnnouncementBannerSettings) => Promise<void>;
}

const DESIGN_OPTIONS: { id: BannerDesignStyle; label: string; description: string }[] = [
  { id: 'ticker', label: 'News Ticker', description: 'Continuous scrolling marquee' },
  { id: 'spotlight', label: 'Spotlight Bar', description: 'Focused rotating notice card' },
  { id: 'minimal', label: 'Minimal Strip', description: 'Compact rounded pill strip' },
  { id: 'glass', label: 'Glass Banner', description: 'Frosted multi-badge bar' },
];

const COLOR_PRESETS: {
  id: BannerColorPreset;
  label: string;
  swatchBg: string;
  swatchAccent: string;
}[] = [
  { id: 'nova-amber', label: 'Slate & Amber', swatchBg: 'bg-slate-900', swatchAccent: 'bg-amber-400' },
  { id: 'teal-ocean', label: 'Nova Teal', swatchBg: 'bg-teal-900', swatchAccent: 'bg-cyan-300' },
  { id: 'crimson-alert', label: 'Urgent Crimson', swatchBg: 'bg-rose-950', swatchAccent: 'bg-rose-500' },
  { id: 'emerald-resort', label: 'Emerald Lagoon', swatchBg: 'bg-emerald-950', swatchAccent: 'bg-emerald-400' },
  { id: 'royal-indigo', label: 'Midnight Indigo', swatchBg: 'bg-indigo-950', swatchAccent: 'bg-sky-300' },
  { id: 'light-sand', label: 'Warm Sand', swatchBg: 'bg-amber-50 border border-amber-300', swatchAccent: 'bg-nova-teal' },
  { id: 'custom', label: 'Custom Colors', swatchBg: 'bg-gradient-to-br from-fuchsia-500 via-amber-400 to-teal-500', swatchAccent: 'bg-white' },
];

const FONT_OPTIONS: { value: LoginFont; label: string }[] = [
  { value: 'Inter', label: 'Inter (Clean Sans)' },
  { value: 'Space Grotesk', label: 'Space Grotesk (Modern Tech)' },
  { value: 'Montserrat', label: 'Montserrat (Geometric Bold)' },
  { value: 'Righteous', label: 'Righteous (Display Headline)' },
  { value: 'Playfair Display', label: 'Playfair Display (Editorial Serif)' },
];

export const AnnouncementManager: React.FC<AnnouncementManagerProps> = ({
  announcements,
  bannerSettings,
  userRole,
  canEdit,
  onAddAnnouncement,
  onUpdateAnnouncement,
  onDeleteAnnouncement,
  onSaveBannerSettings,
}) => {
  const hasEditAccess =
    canEdit !== undefined
      ? canEdit
      : userRole === 'Front Office Manager' || userRole === 'Admin';

  const [newMessage, setNewMessage] = useState('');
  const [newIsActive, setNewIsActive] = useState(true);
  const [isAdding, setIsAdding] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editMessage, setEditMessage] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [draftSettings, setDraftSettings] = useState<AnnouncementBannerSettings>(bannerSettings);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsSavedSuccess, setSettingsSavedSuccess] = useState(false);
  const [showViewSettings, setShowViewSettings] = useState(true);

  useEffect(() => {
    setDraftSettings(bannerSettings);
  }, [bannerSettings]);

  const activeAnnouncements = announcements.filter(
    (a) => a.isActive && a.message.trim().length > 0
  );

  const hasSettingsChanges =
    JSON.stringify(draftSettings) !== JSON.stringify(bannerSettings);

  const previewAnnouncements: Announcement[] =
    activeAnnouncements.length > 0
      ? activeAnnouncements
      : [
          {
            id: 'preview-sample',
            message: 'Sample Preview: VIP Arrival in Villa 204 at 14:30',
            isActive: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasEditAccess || !newMessage.trim()) return;
    setErrorBanner(null);
    setIsAdding(true);
    try {
      await onAddAnnouncement(newMessage.trim(), newIsActive);
      setNewMessage('');
      setNewIsActive(true);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to add announcement ribbon.');
    } finally {
      setIsAdding(false);
    }
  };

  const handleToggleActive = async (item: Announcement) => {
    if (!hasEditAccess) return;
    setErrorBanner(null);
    setBusyId(item.id);
    try {
      await onUpdateAnnouncement(item.id, { isActive: !item.isActive });
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to update ribbon status.');
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (item: Announcement) => {
    setEditingId(item.id);
    setEditMessage(item.message);
    setConfirmDeleteId(null);
    setErrorBanner(null);
  };

  const handleSaveEdit = async (id: string) => {
    if (!hasEditAccess || !editMessage.trim()) return;
    setErrorBanner(null);
    setBusyId(id);
    try {
      await onUpdateAnnouncement(id, { message: editMessage.trim() });
      setEditingId(null);
      setEditMessage('');
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to update ribbon message.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!hasEditAccess) return;
    setErrorBanner(null);
    setBusyId(id);
    try {
      await onDeleteAnnouncement(id);
      setConfirmDeleteId(null);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to delete announcement ribbon.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveAppearance = async () => {
    if (!hasEditAccess) return;
    setErrorBanner(null);
    setIsSavingSettings(true);
    try {
      await onSaveBannerSettings(draftSettings);
      setSettingsSavedSuccess(true);
      setTimeout(() => setSettingsSavedSuccess(false), 3000);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to save banner view settings.');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleResetAppearance = () => {
    if (!hasEditAccess) return;
    setDraftSettings({ ...DEFAULT_BANNER_SETTINGS });
  };

  const formatTimestamp = (iso: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString([], {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fade-in pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-gray-800 flex items-center gap-2.5">
            <Megaphone size={24} className="text-nova-teal" />
            Announcement Ribbons
          </h2>
          <p className="text-gray-500 text-sm">
            Create, edit, and customize the live banner view settings displayed across the main dashboard.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            {activeAnnouncements.length} Active
          </span>
          <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-gray-100 text-gray-600 border border-gray-200">
            {announcements.length} Total
          </span>
        </div>
      </div>

      {!hasEditAccess && (
        <div className="flex items-center gap-2.5 px-4 py-3 bg-amber-50 text-amber-700 text-sm font-medium rounded-xl border border-amber-200">
          <ShieldAlert size={18} className="shrink-0" />
          <span>View Only: Front Office Manager or Admin access is required to manage announcement ribbons and banner styles.</span>
        </div>
      )}

      {errorBanner && (
        <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 text-red-700 text-sm rounded-xl border border-red-200">
          <AlertCircle size={18} className="shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-bold">Database Error</p>
            <p className="text-xs mt-0.5">{errorBanner}</p>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-red-400 hover:text-red-700"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Live Dashboard Banner Preview */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">
            Live Dashboard Banner Preview
          </span>
          {activeAnnouncements.length === 0 ? (
            <span className="text-xs text-amber-600 font-medium">
              Showing sample text (hidden on dashboard until a ribbon is active)
            </span>
          ) : hasSettingsChanges ? (
            <span className="text-xs text-amber-600 font-semibold">
              Unsaved view changes in preview
            </span>
          ) : null}
        </div>

        <AnnouncementBanner
          announcements={previewAnnouncements}
          settings={draftSettings}
        />
      </div>

      {/* Banner View Settings */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 bg-gray-50 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowViewSettings((prev) => !prev)}
            className="flex items-center gap-2.5 text-left"
          >
            <Palette size={18} className="text-nova-teal" />
            <div>
              <h3 className="text-base font-bold text-gray-800">Banner View Settings</h3>
              <p className="text-xs text-gray-500">Customize banner design, color theme, typography, speed, and badge label.</p>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setShowViewSettings((prev) => !prev)}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-gray-200 text-gray-600 hover:text-nova-teal hover:border-nova-teal transition-colors flex items-center gap-1.5"
          >
            <Sliders size={14} />
            <span>{showViewSettings ? 'Collapse' : 'Customize'}</span>
          </button>
        </div>

        {showViewSettings && (
          <div className="p-6 space-y-6">
            {/* Design Layout */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2.5">
                Banner Design
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {DESIGN_OPTIONS.map((opt) => {
                  const selected = draftSettings.design === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!hasEditAccess}
                      onClick={() =>
                        setDraftSettings((prev) => ({ ...prev, design: opt.id }))
                      }
                      className={`text-left p-3 rounded-xl border transition-all disabled:opacity-60 ${
                        selected
                          ? 'border-nova-teal bg-teal-50/70 ring-2 ring-nova-teal/20'
                          : 'border-gray-200 bg-white hover:border-gray-300'
                      }`}
                    >
                      <p className={`text-sm font-bold ${selected ? 'text-nova-teal' : 'text-gray-800'}`}>
                        {opt.label}
                      </p>
                      <p className="text-[11px] text-gray-500 mt-0.5">{opt.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Color Theme */}
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2.5">
                Color Theme
              </label>
              <div className="flex flex-wrap gap-2.5">
                {COLOR_PRESETS.map((preset) => {
                  const selected = draftSettings.colorPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={!hasEditAccess}
                      onClick={() =>
                        setDraftSettings((prev) => ({ ...prev, colorPreset: preset.id }))
                      }
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold transition-all disabled:opacity-60 ${
                        selected
                          ? 'border-nova-teal bg-teal-50 text-nova-teal ring-2 ring-nova-teal/20'
                          : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                      }`}
                    >
                      <span className={`w-4 h-4 rounded-full flex items-center justify-center ${preset.swatchBg}`}>
                        <span className={`w-2 h-2 rounded-full ${preset.swatchAccent}`}></span>
                      </span>
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>

              {draftSettings.colorPreset === 'custom' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4 p-4 rounded-xl bg-gray-50 border border-gray-200">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1.5">
                      Background Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={draftSettings.customBgColor}
                        disabled={!hasEditAccess}
                        onChange={(e) =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            customBgColor: e.target.value,
                          }))
                        }
                        className="h-9 w-12 rounded border border-gray-300 cursor-pointer bg-white p-0.5"
                      />
                      <span className="text-xs font-mono text-gray-600 uppercase">
                        {draftSettings.customBgColor}
                      </span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1.5">
                      Badge & Accent Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={draftSettings.customAccentColor}
                        disabled={!hasEditAccess}
                        onChange={(e) =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            customAccentColor: e.target.value,
                          }))
                        }
                        className="h-9 w-12 rounded border border-gray-300 cursor-pointer bg-white p-0.5"
                      />
                      <span className="text-xs font-mono text-gray-600 uppercase">
                        {draftSettings.customAccentColor}
                      </span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1.5">
                      Text Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={draftSettings.customTextColor}
                        disabled={!hasEditAccess}
                        onChange={(e) =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            customTextColor: e.target.value,
                          }))
                        }
                        className="h-9 w-12 rounded border border-gray-300 cursor-pointer bg-white p-0.5"
                      />
                      <span className="text-xs font-mono text-gray-600 uppercase">
                        {draftSettings.customTextColor}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Typography, Size, Speed & Badge */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                  Font Style
                </label>
                <select
                  value={draftSettings.fontFamily}
                  disabled={!hasEditAccess}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      fontFamily: e.target.value as LoginFont,
                    }))
                  }
                  className="w-full p-2.5 border border-gray-200 rounded-lg text-sm font-medium text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-nova-teal/40 disabled:bg-gray-50"
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                  Text Size
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['sm', 'md', 'lg'] as BannerFontSize[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      disabled={!hasEditAccess}
                      onClick={() =>
                        setDraftSettings((prev) => ({ ...prev, fontSize: sz }))
                      }
                      className={`py-2.5 rounded-lg text-xs font-bold border uppercase transition-all ${
                        draftSettings.fontSize === sz
                          ? 'bg-nova-teal text-white border-nova-teal'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      {sz === 'sm' ? 'Small' : sz === 'lg' ? 'Large' : 'Medium'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                  {draftSettings.design === 'spotlight' ? 'Rotation Speed' : 'Scroll Speed'}
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['slow', 'normal', 'fast'] as BannerScrollSpeed[]).map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      disabled={!hasEditAccess}
                      onClick={() =>
                        setDraftSettings((prev) => ({ ...prev, speed: spd }))
                      }
                      className={`py-2.5 rounded-lg text-xs font-bold border capitalize transition-all ${
                        draftSettings.speed === spd
                          ? 'bg-nova-teal text-white border-nova-teal'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      {spd}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5">
                  Badge Label
                </label>
                <input
                  type="text"
                  maxLength={24}
                  disabled={!hasEditAccess}
                  value={draftSettings.badgeLabel}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({ ...prev, badgeLabel: e.target.value }))
                  }
                  placeholder="Notice"
                  className="w-full p-2.5 border border-gray-200 rounded-lg text-sm font-bold text-gray-800 focus:outline-none focus:ring-2 focus:ring-nova-teal/40 disabled:bg-gray-50"
                />
              </div>
            </div>

            {/* Extra toggles & Save */}
            <div className="pt-4 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs font-bold text-gray-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={!hasEditAccess}
                    checked={draftSettings.uppercase}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        uppercase: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-nova-teal rounded"
                  />
                  <span>Uppercase Text</span>
                </label>

                <label className="flex items-center gap-2 text-xs font-bold text-gray-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={!hasEditAccess}
                    checked={draftSettings.showPulse}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        showPulse: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-nova-teal rounded"
                  />
                  <span>Live Pulse Indicator</span>
                </label>
              </div>

              {hasEditAccess && (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleResetAppearance}
                    disabled={isSavingSettings}
                    className="px-3.5 py-2 rounded-lg text-xs font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors flex items-center gap-1.5"
                  >
                    <RotateCcw size={14} />
                    <span>Reset Default</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveAppearance}
                    disabled={isSavingSettings}
                    className={`px-4 py-2 rounded-lg text-xs font-bold text-white shadow-sm transition-all flex items-center gap-1.5 ${
                      settingsSavedSuccess
                        ? 'bg-emerald-600'
                        : 'bg-nova-teal hover:bg-teal-700'
                    } disabled:opacity-60`}
                  >
                    {isSavingSettings ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : settingsSavedSuccess ? (
                      <>
                        <Check size={14} />
                        <span>View Settings Saved</span>
                      </>
                    ) : (
                      <>
                        <Save size={14} />
                        <span>Save View Settings</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Add New Ribbon */}
      {hasEditAccess && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 space-y-4"
        >
          <h3 className="text-base font-bold text-gray-800">Add New Ribbon</h3>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              placeholder="Enter announcement text (e.g. VIP Arrival in Villa 204 at 14:30)..."
              className="flex-1 p-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-nova-teal/50 text-sm font-semibold text-gray-800"
              required
            />
            <label className="flex items-center gap-2.5 px-3.5 py-2 border border-gray-200 rounded-lg bg-gray-50 cursor-pointer shrink-0 select-none">
              <input
                type="checkbox"
                checked={newIsActive}
                onChange={(e) => setNewIsActive(e.target.checked)}
                className="w-4 h-4 accent-nova-teal rounded"
              />
              <span className="text-xs font-bold text-gray-700">Active immediately</span>
            </label>
            <button
              type="submit"
              disabled={isAdding || !newMessage.trim()}
              className="px-5 py-2.5 bg-nova-teal hover:bg-teal-700 text-white font-bold rounded-lg shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
            >
              {isAdding ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
              <span>Add Ribbon</span>
            </button>
          </div>
        </form>
      )}

      {/* Existing Ribbons List */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
          <h3 className="text-sm font-bold text-gray-700 uppercase tracking-wider">
            Saved Announcement Ribbons
          </h3>
        </div>

        {announcements.length === 0 ? (
          <div className="p-10 text-center text-gray-400 text-sm">
            No announcement ribbons created yet.
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {announcements.map((item) => {
              const isEditing = editingId === item.id;
              const isBusy = busyId === item.id;
              const isConfirmingDelete = confirmDeleteId === item.id;

              return (
                <li
                  key={item.id}
                  className={`p-5 transition-colors ${
                    item.isActive ? 'bg-white' : 'bg-gray-50/70'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editMessage}
                            onChange={(e) => setEditMessage(e.target.value)}
                            className="flex-1 p-2.5 border border-nova-teal rounded-lg focus:outline-none focus:ring-2 focus:ring-nova-teal/40 text-sm font-bold text-gray-800"
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(item.id)}
                            disabled={isBusy || !editMessage.trim()}
                            className="p-2.5 bg-nova-teal text-white rounded-lg hover:bg-teal-700 disabled:opacity-50"
                            title="Save changes"
                          >
                            {isBusy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(null);
                              setEditMessage('');
                            }}
                            className="p-2.5 bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200"
                            title="Cancel"
                          >
                            <X size={16} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider ${
                                item.isActive
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-gray-200 text-gray-600'
                              }`}
                            >
                              {item.isActive ? <Eye size={11} /> : <EyeOff size={11} />}
                              {item.isActive ? 'Active' : 'Hidden'}
                            </span>
                            <p
                              className={`text-sm font-extrabold break-words ${
                                item.isActive ? 'text-gray-900' : 'text-gray-500 line-through'
                              }`}
                            >
                              {item.message}
                            </p>
                          </div>
                          <p className="text-[11px] text-gray-400 mt-1.5">
                            {item.createdBy ? `By ${item.createdBy} · ` : ''}
                            Updated {formatTimestamp(item.updatedAt || item.createdAt)}
                          </p>
                        </>
                      )}
                    </div>

                    {hasEditAccess && !isEditing && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(item)}
                          disabled={isBusy}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                            item.isActive
                              ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                          } disabled:opacity-50`}
                        >
                          {item.isActive ? 'Hide' : 'Show'}
                        </button>

                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          disabled={isBusy}
                          className="p-2 text-gray-500 hover:text-nova-teal hover:bg-teal-50 rounded-lg transition-colors"
                          title="Edit ribbon"
                        >
                          <Edit2 size={16} />
                        </button>

                        {isConfirmingDelete ? (
                          <div className="flex items-center gap-1 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
                            <button
                              type="button"
                              onClick={() => handleDelete(item.id)}
                              disabled={isBusy}
                              className="text-xs font-bold text-red-600 hover:text-red-800 px-1.5"
                            >
                              {isBusy ? 'Deleting...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-xs text-gray-500 hover:text-gray-700 px-1"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            disabled={isBusy}
                            className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            title="Delete ribbon"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};
