import React, { useEffect, useState } from 'react';
import {
  Announcement,
  AnnouncementBannerSettings,
  BannerColorPreset,
  BannerFontSize,
  LoginFont,
} from '../types';
import { DEFAULT_BANNER_SETTINGS } from '../services/bannerSettings';
import { Megaphone, ChevronLeft, ChevronRight } from 'lucide-react';

interface AnnouncementBannerProps {
  announcements: Announcement[];
  settings?: AnnouncementBannerSettings;
  emptyPlaceholder?: React.ReactNode;
}

interface PresetThemeClasses {
  wrapper: string;
  track: string;
  badge: string;
  pulseDot: string;
  pill: string;
  plainText: string;
  separator: string;
  fadeLeft: string;
  fadeRight: string;
  glassOverlay: string;
  minimalWrapper: string;
}

const PRESET_THEMES: Record<Exclude<BannerColorPreset, 'custom'>, PresetThemeClasses> = {
  'nova-amber': {
    wrapper: 'bg-slate-950 text-white animate-news-glow',
    track: 'bg-gradient-to-r from-slate-900 via-teal-950/90 to-slate-900',
    badge: 'bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 text-slate-950',
    pulseDot: 'bg-red-600',
    pill: 'bg-amber-400/20 border border-amber-400/40 text-amber-200',
    plainText: 'text-amber-100',
    separator: 'text-amber-400',
    fadeLeft: 'from-slate-900',
    fadeRight: 'from-slate-900',
    glassOverlay: 'bg-gradient-to-r from-slate-900/90 via-teal-900/80 to-slate-900/90 border border-amber-400/40 backdrop-blur-md shadow-lg',
    minimalWrapper: 'bg-slate-900 text-amber-100 border border-amber-400/35 shadow-sm',
  },
  'teal-ocean': {
    wrapper: 'bg-teal-950 text-white shadow-lg shadow-teal-900/20 ring-1 ring-teal-400/40',
    track: 'bg-gradient-to-r from-teal-950 via-cyan-900/90 to-teal-950',
    badge: 'bg-gradient-to-r from-teal-400 to-cyan-300 text-slate-950',
    pulseDot: 'bg-emerald-600',
    pill: 'bg-cyan-400/15 border border-cyan-300/35 text-cyan-100',
    plainText: 'text-cyan-50',
    separator: 'text-cyan-300',
    fadeLeft: 'from-teal-950',
    fadeRight: 'from-teal-950',
    glassOverlay: 'bg-gradient-to-r from-teal-900/85 via-cyan-900/75 to-teal-900/85 border border-cyan-300/40 backdrop-blur-md shadow-lg',
    minimalWrapper: 'bg-teal-900 text-white border border-teal-400/40 shadow-sm',
  },
  'crimson-alert': {
    wrapper: 'bg-rose-950 text-white shadow-lg shadow-rose-950/25 ring-1 ring-rose-400/40',
    track: 'bg-gradient-to-r from-rose-950 via-red-900/90 to-rose-950',
    badge: 'bg-gradient-to-r from-rose-500 to-red-500 text-white',
    pulseDot: 'bg-white',
    pill: 'bg-rose-400/20 border border-rose-300/40 text-rose-100',
    plainText: 'text-rose-50',
    separator: 'text-rose-300',
    fadeLeft: 'from-rose-950',
    fadeRight: 'from-rose-950',
    glassOverlay: 'bg-gradient-to-r from-rose-950/90 via-red-900/80 to-rose-950/90 border border-rose-400/45 backdrop-blur-md shadow-lg',
    minimalWrapper: 'bg-rose-950 text-rose-50 border border-rose-400/40 shadow-sm',
  },
  'emerald-resort': {
    wrapper: 'bg-emerald-950 text-white shadow-lg shadow-emerald-950/20 ring-1 ring-emerald-400/40',
    track: 'bg-gradient-to-r from-emerald-950 via-teal-900/90 to-emerald-950',
    badge: 'bg-gradient-to-r from-emerald-400 to-lime-300 text-emerald-950',
    pulseDot: 'bg-emerald-900',
    pill: 'bg-emerald-400/20 border border-emerald-300/40 text-emerald-100',
    plainText: 'text-emerald-50',
    separator: 'text-emerald-300',
    fadeLeft: 'from-emerald-950',
    fadeRight: 'from-emerald-950',
    glassOverlay: 'bg-gradient-to-r from-emerald-950/90 via-emerald-900/80 to-teal-950/90 border border-emerald-400/40 backdrop-blur-md shadow-lg',
    minimalWrapper: 'bg-emerald-950 text-emerald-50 border border-emerald-400/40 shadow-sm',
  },
  'royal-indigo': {
    wrapper: 'bg-indigo-950 text-white shadow-lg shadow-indigo-950/25 ring-1 ring-indigo-400/40',
    track: 'bg-gradient-to-r from-indigo-950 via-violet-900/90 to-indigo-950',
    badge: 'bg-gradient-to-r from-indigo-400 to-sky-300 text-slate-950',
    pulseDot: 'bg-rose-600',
    pill: 'bg-indigo-400/20 border border-indigo-300/40 text-indigo-100',
    plainText: 'text-indigo-50',
    separator: 'text-sky-300',
    fadeLeft: 'from-indigo-950',
    fadeRight: 'from-indigo-950',
    glassOverlay: 'bg-gradient-to-r from-indigo-950/90 via-violet-900/80 to-indigo-950/90 border border-indigo-300/40 backdrop-blur-md shadow-lg',
    minimalWrapper: 'bg-indigo-950 text-indigo-50 border border-indigo-300/40 shadow-sm',
  },
  'light-sand': {
    wrapper: 'bg-amber-50 text-slate-900 shadow-md ring-1 ring-amber-300/80',
    track: 'bg-gradient-to-r from-amber-50 via-orange-50/70 to-amber-50',
    badge: 'bg-nova-teal text-white',
    pulseDot: 'bg-amber-300',
    pill: 'bg-white border border-amber-300 text-slate-900 shadow-sm',
    plainText: 'text-slate-900',
    separator: 'text-nova-teal',
    fadeLeft: 'from-amber-50',
    fadeRight: 'from-amber-50',
    glassOverlay: 'bg-gradient-to-r from-amber-50/95 via-white/90 to-orange-50/95 text-slate-900 border border-amber-300 backdrop-blur-md shadow-md',
    minimalWrapper: 'bg-amber-50 text-slate-900 border border-amber-300 shadow-sm',
  },
};

const getFontFamilyClass = (font: LoginFont): string => {
  switch (font) {
    case 'Space Grotesk':
      return 'font-display';
    case 'Righteous':
      return 'font-unique';
    case 'Playfair Display':
      return 'font-serif';
    case 'Montserrat':
      return 'font-montserrat';
    default:
      return 'font-sans';
  }
};

const getFontSizeClass = (size: BannerFontSize): string => {
  switch (size) {
    case 'sm':
      return 'text-xs sm:text-[13px]';
    case 'lg':
      return 'text-base sm:text-[17px]';
    default:
      return 'text-sm sm:text-[15px]';
  }
};

export const AnnouncementBanner: React.FC<AnnouncementBannerProps> = ({
  announcements,
  settings = DEFAULT_BANNER_SETTINGS,
  emptyPlaceholder = null,
}) => {
  const activeAnnouncements = announcements.filter(
    (a) => a.isActive && a.message.trim().length > 0
  );

  const [spotlightIndex, setSpotlightIndex] = useState(0);

  useEffect(() => {
    setSpotlightIndex(0);
  }, [activeAnnouncements.length]);

  useEffect(() => {
    if (settings.design !== 'spotlight' || activeAnnouncements.length <= 1) return;
    const intervalMs =
      settings.speed === 'fast' ? 3500 : settings.speed === 'slow' ? 7500 : 5000;
    const timer = setInterval(() => {
      setSpotlightIndex((prev) => (prev + 1) % activeAnnouncements.length);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [settings.design, settings.speed, activeAnnouncements.length]);

  if (activeAnnouncements.length === 0) {
    return <>{emptyPlaceholder}</>;
  }

  const isCustom = settings.colorPreset === 'custom';
  const theme = isCustom
    ? PRESET_THEMES['nova-amber']
    : PRESET_THEMES[settings.colorPreset] || PRESET_THEMES['nova-amber'];

  const fontClass = getFontFamilyClass(settings.fontFamily);
  const sizeClass = getFontSizeClass(settings.fontSize);
  const caseClass = settings.uppercase ? 'uppercase tracking-wider' : 'tracking-wide';
  const speedClass =
    settings.speed === 'slow'
      ? 'ticker-slow'
      : settings.speed === 'fast'
      ? 'ticker-fast'
      : 'ticker-normal';
  const badgeText = settings.badgeLabel?.trim() || 'Notice';

  const customWrapperStyle = isCustom
    ? {
        backgroundColor: settings.customBgColor,
        color: settings.customTextColor,
        boxShadow: `0 6px 22px -6px ${settings.customBgColor}80, inset 0 0 0 1px ${settings.customAccentColor}66`,
      }
    : undefined;

  const customBadgeStyle = isCustom
    ? {
        backgroundColor: settings.customAccentColor,
        color: '#0f172a',
      }
    : undefined;

  const customPillStyle = isCustom
    ? {
        backgroundColor: `${settings.customAccentColor}26`,
        borderColor: `${settings.customAccentColor}66`,
        borderWidth: '1px',
        borderStyle: 'solid',
        color: settings.customTextColor,
      }
    : undefined;

  const renderBadge = (compact = false) => (
    <div
      style={customBadgeStyle}
      className={`relative z-10 flex items-center gap-2 shrink-0 font-black uppercase tracking-wider text-xs ${
        compact ? 'px-3 py-1 rounded-full' : 'px-4 py-2.5 shadow-md'
      } ${isCustom ? '' : theme.badge}`}
    >
      {settings.showPulse && (
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          <span
            className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-80 ${
              isCustom ? 'bg-slate-950' : theme.pulseDot
            }`}
          ></span>
          <span
            className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
              isCustom ? 'bg-slate-950' : theme.pulseDot
            }`}
          ></span>
        </span>
      )}
      <Megaphone size={compact ? 13 : 15} className="shrink-0 stroke-[2.5]" />
      <span className="whitespace-nowrap">{badgeText}</span>
    </div>
  );

  // 1. SPOTLIGHT DESIGN (Static or cycling highlighted card)
  if (settings.design === 'spotlight') {
    const safeIdx = spotlightIndex % activeAnnouncements.length;
    const current = activeAnnouncements[safeIdx];

    return (
      <div
        role="region"
        aria-label="Important announcements"
        style={customWrapperStyle}
        className={`relative overflow-hidden rounded-xl flex flex-col sm:flex-row sm:items-stretch ${
          isCustom ? '' : theme.wrapper
        }`}
      >
        {renderBadge(false)}
        <div
          style={isCustom ? { backgroundColor: settings.customBgColor } : undefined}
          className={`flex-1 flex items-center justify-between gap-3 px-4 py-2.5 ${
            isCustom ? '' : theme.track
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span
              style={customPillStyle}
              className={`px-3 py-1 rounded-md font-extrabold ${fontClass} ${sizeClass} ${caseClass} ${
                isCustom ? '' : theme.pill
              }`}
            >
              {current.message.trim()}
            </span>
          </div>

          {activeAnnouncements.length > 1 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setSpotlightIndex(
                    (prev) => (prev - 1 + activeAnnouncements.length) % activeAnnouncements.length
                  )
                }
                className="p-1 rounded-md hover:bg-white/15 transition-colors"
                aria-label="Previous announcement"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="text-[11px] font-bold opacity-80 tabular-nums px-1">
                {safeIdx + 1}/{activeAnnouncements.length}
              </span>
              <button
                type="button"
                onClick={() =>
                  setSpotlightIndex((prev) => (prev + 1) % activeAnnouncements.length)
                }
                className="p-1 rounded-md hover:bg-white/15 transition-colors"
                aria-label="Next announcement"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 2. MINIMAL PILL STRIP DESIGN
  if (settings.design === 'minimal') {
    return (
      <div
        role="region"
        aria-label="Important announcements"
        style={customWrapperStyle}
        className={`relative rounded-full px-3 py-2 flex items-center gap-3 flex-wrap ${
          isCustom ? '' : theme.minimalWrapper
        }`}
      >
        {renderBadge(true)}
        <div
          className={`flex-1 flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 ${fontClass} ${sizeClass} ${caseClass} font-bold`}
        >
          {activeAnnouncements.map((item, idx) => (
            <React.Fragment key={item.id}>
              {idx > 0 && (
                <span
                  style={isCustom ? { color: settings.customAccentColor } : undefined}
                  className={isCustom ? '' : theme.separator}
                  aria-hidden="true"
                >
                  •
                </span>
              )}
              <span className={isCustom ? '' : theme.plainText}>{item.message.trim()}</span>
            </React.Fragment>
          ))}
        </div>
      </div>
    );
  }

  // 3. GLASS BANNER DESIGN
  if (settings.design === 'glass') {
    return (
      <div
        role="region"
        aria-label="Important announcements"
        style={customWrapperStyle}
        className={`relative overflow-hidden rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 ${
          isCustom ? '' : theme.glassOverlay
        }`}
      >
        {renderBadge(true)}
        <div className="flex-1 flex flex-wrap items-center gap-2 min-w-0">
          {activeAnnouncements.map((item) => (
            <span
              key={item.id}
              style={customPillStyle}
              className={`inline-flex items-center px-3 py-1 rounded-lg font-extrabold ${fontClass} ${sizeClass} ${caseClass} ${
                isCustom ? '' : theme.pill
              }`}
            >
              {item.message.trim()}
            </span>
          ))}
        </div>
      </div>
    );
  }

  // 4. TICKER DESIGN (Default News-Banner Marquee)
  const tickerItems =
    activeAnnouncements.length === 1
      ? [activeAnnouncements[0], activeAnnouncements[0], activeAnnouncements[0]]
      : activeAnnouncements;

  return (
    <div
      role="region"
      aria-label="Important announcements"
      style={customWrapperStyle}
      className={`news-ticker-wrapper relative overflow-hidden rounded-xl flex items-stretch ${
        isCustom ? '' : theme.wrapper
      }`}
    >
      {renderBadge(false)}

      <div
        style={isCustom ? { backgroundColor: settings.customBgColor } : undefined}
        className={`relative flex-1 overflow-hidden flex items-center py-2.5 ${
          isCustom ? '' : theme.track
        }`}
      >
        {!isCustom && (
          <>
            <div
              className={`pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r ${theme.fadeLeft} to-transparent z-10`}
            />
            <div
              className={`pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l ${theme.fadeRight} to-transparent z-10`}
            />
          </>
        )}

        <div className={`animate-news-ticker ${speedClass} items-center`}>
          {[0, 1].map((loopIdx) => (
            <div key={loopIdx} className="flex items-center shrink-0">
              {tickerItems.map((item, idx) => (
                <span
                  key={`${loopIdx}-${item.id}-${idx}`}
                  className={`inline-flex items-center gap-4 px-5 font-extrabold whitespace-nowrap ${fontClass} ${sizeClass} ${caseClass}`}
                >
                  <span
                    style={customPillStyle}
                    className={`px-2.5 py-0.5 rounded font-black shadow-sm ${
                      isCustom ? '' : theme.pill
                    }`}
                  >
                    {item.message.trim()}
                  </span>
                  <span
                    style={isCustom ? { color: settings.customAccentColor } : undefined}
                    className={`text-xs ${isCustom ? '' : theme.separator}`}
                    aria-hidden="true"
                  >
                    ◆
                  </span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
