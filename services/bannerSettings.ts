import {
  AnnouncementBannerSettings,
  BannerColorPreset,
  BannerDesignStyle,
  BannerFontSize,
  BannerScrollSpeed,
  LoginFont,
} from '../types';
import { supabase } from './supabaseClient';

export const BANNER_STYLE_RECORD_ID = '__banner_style__';
const LOCAL_STORAGE_KEY = 'hub_banner_view_settings';

export const DEFAULT_BANNER_SETTINGS: AnnouncementBannerSettings = {
  design: 'ticker',
  colorPreset: 'nova-amber',
  customBgColor: '#0f172a',
  customAccentColor: '#f59e0b',
  customTextColor: '#fde68a',
  fontFamily: 'Inter',
  fontSize: 'md',
  uppercase: false,
  speed: 'normal',
  badgeLabel: 'Notice',
  showPulse: true,
};

const VALID_DESIGNS: BannerDesignStyle[] = ['ticker', 'spotlight', 'minimal', 'glass'];
const VALID_PRESETS: BannerColorPreset[] = [
  'nova-amber',
  'teal-ocean',
  'crimson-alert',
  'emerald-resort',
  'royal-indigo',
  'light-sand',
  'custom',
];
const VALID_FONTS: LoginFont[] = [
  'Inter',
  'Space Grotesk',
  'Righteous',
  'Playfair Display',
  'Montserrat',
];
const VALID_SIZES: BannerFontSize[] = ['sm', 'md', 'lg'];
const VALID_SPEEDS: BannerScrollSpeed[] = ['slow', 'normal', 'fast'];

const sanitizeHex = (value: unknown, fallback: string): string => {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) {
    return value.trim();
  }
  return fallback;
};

export const normalizeBannerSettings = (
  raw?: Partial<AnnouncementBannerSettings> | null
): AnnouncementBannerSettings => {
  const src = raw || {};
  return {
    design: VALID_DESIGNS.includes(src.design as BannerDesignStyle)
      ? (src.design as BannerDesignStyle)
      : DEFAULT_BANNER_SETTINGS.design,
    colorPreset: VALID_PRESETS.includes(src.colorPreset as BannerColorPreset)
      ? (src.colorPreset as BannerColorPreset)
      : DEFAULT_BANNER_SETTINGS.colorPreset,
    customBgColor: sanitizeHex(src.customBgColor, DEFAULT_BANNER_SETTINGS.customBgColor),
    customAccentColor: sanitizeHex(src.customAccentColor, DEFAULT_BANNER_SETTINGS.customAccentColor),
    customTextColor: sanitizeHex(src.customTextColor, DEFAULT_BANNER_SETTINGS.customTextColor),
    fontFamily: VALID_FONTS.includes(src.fontFamily as LoginFont)
      ? (src.fontFamily as LoginFont)
      : DEFAULT_BANNER_SETTINGS.fontFamily,
    fontSize: VALID_SIZES.includes(src.fontSize as BannerFontSize)
      ? (src.fontSize as BannerFontSize)
      : DEFAULT_BANNER_SETTINGS.fontSize,
    uppercase: typeof src.uppercase === 'boolean' ? src.uppercase : DEFAULT_BANNER_SETTINGS.uppercase,
    speed: VALID_SPEEDS.includes(src.speed as BannerScrollSpeed)
      ? (src.speed as BannerScrollSpeed)
      : DEFAULT_BANNER_SETTINGS.speed,
    badgeLabel:
      typeof src.badgeLabel === 'string' && src.badgeLabel.trim().length > 0
        ? src.badgeLabel.trim().slice(0, 24)
        : DEFAULT_BANNER_SETTINGS.badgeLabel,
    showPulse: typeof src.showPulse === 'boolean' ? src.showPulse : DEFAULT_BANNER_SETTINGS.showPulse,
  };
};

export const getInitialBannerSettings = (): AnnouncementBannerSettings => {
  try {
    if (typeof localStorage !== 'undefined') {
      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (cached) {
        return normalizeBannerSettings(JSON.parse(cached));
      }
    }
  } catch (err) {
    console.warn('Could not read banner view settings from localStorage:', err);
  }
  return { ...DEFAULT_BANNER_SETTINGS };
};

export const cacheBannerSettingsLocally = (settings: AnnouncementBannerSettings) => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(settings));
    }
  } catch (err) {
    console.warn('Could not cache banner view settings in localStorage:', err);
  }
};

export const saveBannerSettings = async (
  settings: AnnouncementBannerSettings,
  updatedBy?: string
): Promise<AnnouncementBannerSettings> => {
  const normalized = normalizeBannerSettings(settings);
  cacheBannerSettingsLocally(normalized);

  const nowIso = new Date().toISOString();
  const { error } = await supabase.from('announcements').upsert(
    {
      id: BANNER_STYLE_RECORD_ID,
      message: JSON.stringify(normalized),
      is_active: false,
      created_by: updatedBy || 'Admin',
      updated_at: nowIso,
    },
    { onConflict: 'id' }
  );

  if (error) {
    throw error;
  }

  return normalized;
};
