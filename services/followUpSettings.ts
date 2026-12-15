import { FollowUpIntervalConfig } from '../types';
import { supabase } from './supabaseClient';

export const DEFAULT_FOLLOW_UP_INTERVALS: FollowUpIntervalConfig = {
  longStayThresholdDays: 7,
  firstFollowUpDaysAfterArrival: 2, // After 2 days of arrival
  secondFollowUpMode: 'midpoint',
  secondFollowUpDaysAfterArrival: 4,
  preDepartureDaysBefore: 1, // 1 day before departure
};

const LOCAL_STORAGE_KEY = 'hub_follow_up_intervals';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const parseUtcDate = (dateStr: string): number | null => {
  if (!dateStr) return null;
  const parts = dateStr.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
};

export const addUtcDays = (dateStr: string, days: number): string => {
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

const clampInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
};

export const normalizeFollowUpIntervals = (
  raw?: Partial<FollowUpIntervalConfig> | null
): FollowUpIntervalConfig => {
  const src = raw || {};
  return {
    longStayThresholdDays: clampInt(
      src.longStayThresholdDays,
      DEFAULT_FOLLOW_UP_INTERVALS.longStayThresholdDays,
      2,
      30
    ),
    firstFollowUpDaysAfterArrival: clampInt(
      src.firstFollowUpDaysAfterArrival,
      DEFAULT_FOLLOW_UP_INTERVALS.firstFollowUpDaysAfterArrival,
      0,
      14
    ),
    secondFollowUpMode:
      src.secondFollowUpMode === 'fixed_days' ? 'fixed_days' : 'midpoint',
    secondFollowUpDaysAfterArrival: clampInt(
      src.secondFollowUpDaysAfterArrival,
      DEFAULT_FOLLOW_UP_INTERVALS.secondFollowUpDaysAfterArrival,
      1,
      30
    ),
    preDepartureDaysBefore: clampInt(
      src.preDepartureDaysBefore,
      DEFAULT_FOLLOW_UP_INTERVALS.preDepartureDaysBefore,
      0,
      14
    ),
  };
};

export interface FollowUpScheduleResult {
  stayDays: number;
  followUpCount: 1 | 2 | 3;
  isShortStay: boolean;
  isLongStay: boolean;
  followUp1Date: string;
  followUp2Date: string | null;
  followUp3Date: string | null;
}

/**
 * Computes follow-up dates from arrival & departure dates using the active intervals config:
 * - Guests staying <= 3 nights: 1 follow-up on their 2nd day (arrival + 1 day)
 * - Guests staying 4 to longStayThresholdDays (default 7): 2 follow-ups (1st after arrival, pre-departure)
 * - Guests staying > longStayThresholdDays: 3 follow-ups (1st after arrival, mid-stay/2nd interval, pre-departure)
 */
export const computeFollowUpSchedule = (
  arrivalDate: string,
  departureDate: string,
  intervals: FollowUpIntervalConfig = DEFAULT_FOLLOW_UP_INTERVALS
): FollowUpScheduleResult => {
  const cfg = normalizeFollowUpIntervals(intervals);
  const arrMs = parseUtcDate(arrivalDate);
  const depMs = parseUtcDate(departureDate);
  if (arrMs === null || depMs === null) {
    return {
      stayDays: 1,
      followUpCount: 1,
      isShortStay: true,
      isLongStay: false,
      followUp1Date: arrivalDate,
      followUp2Date: null,
      followUp3Date: null,
    };
  }

  const rawNights = Math.round((depMs - arrMs) / MS_PER_DAY);
  const stayDays = Math.max(1, rawNights);

  if (stayDays <= 3) {
    const secondDayOffset = rawNights <= 0 ? 0 : 1;
    return {
      stayDays,
      followUpCount: 1,
      isShortStay: true,
      isLongStay: false,
      followUp1Date: addUtcDays(arrivalDate, secondDayOffset),
      followUp2Date: null,
      followUp3Date: null,
    };
  }

  const isLongStay = stayDays > cfg.longStayThresholdDays;

  const firstOffset = Math.min(stayDays, Math.max(0, cfg.firstFollowUpDaysAfterArrival));
  const followUp1Date = addUtcDays(arrivalDate, firstOffset);

  const preDepOffset = Math.max(0, stayDays - cfg.preDepartureDaysBefore);
  const preDepartureDate = addUtcDays(arrivalDate, preDepOffset);

  if (isLongStay) {
    const midOffset =
      cfg.secondFollowUpMode === 'fixed_days'
        ? Math.min(stayDays, Math.max(0, cfg.secondFollowUpDaysAfterArrival))
        : Math.min(stayDays, Math.max(firstOffset + 1, Math.floor(stayDays / 2)));
    const followUp2Date = addUtcDays(arrivalDate, midOffset);
    return {
      stayDays,
      followUpCount: 3,
      isShortStay: false,
      isLongStay: true,
      followUp1Date,
      followUp2Date,
      followUp3Date: preDepartureDate,
    };
  }

  return {
    stayDays,
    followUpCount: 2,
    isShortStay: false,
    isLongStay: false,
    followUp1Date,
    followUp2Date: preDepartureDate,
    followUp3Date: null,
  };
};

export const getInitialFollowUpIntervals = (): FollowUpIntervalConfig => {
  try {
    if (typeof localStorage !== 'undefined') {
      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (cached) {
        return normalizeFollowUpIntervals(JSON.parse(cached));
      }
    }
  } catch (err) {
    console.warn('Could not read follow-up intervals from localStorage:', err);
  }
  return { ...DEFAULT_FOLLOW_UP_INTERVALS };
};

export const fetchFollowUpIntervals = async (): Promise<FollowUpIntervalConfig> => {
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('support_message')
      .eq('id', 'follow_up_intervals')
      .maybeSingle();

    if (error) {
      console.warn('Could not fetch follow_up_intervals from settings:', error.message);
      return getInitialFollowUpIntervals();
    }

    if (data?.support_message) {
      const parsed = JSON.parse(data.support_message);
      const normalized = normalizeFollowUpIntervals(parsed);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(normalized));
        }
      } catch {}
      return normalized;
    }
  } catch (err) {
    console.warn('Error fetching follow-up intervals:', err);
  }

  return getInitialFollowUpIntervals();
};

export const saveFollowUpIntervals = async (
  config: FollowUpIntervalConfig
): Promise<boolean> => {
  const normalized = normalizeFollowUpIntervals(config);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(normalized));
    }

    const { error } = await supabase.from('settings').upsert(
      {
        id: 'follow_up_intervals',
        support_message: JSON.stringify(normalized),
        app_name: 'Nova Maldives | Follow Up Intervals',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );

    if (error) {
      console.error('Failed to persist follow_up_intervals in Supabase:', error);
      return false;
    }

    return true;
  } catch (err) {
    console.error('Error saving follow-up intervals:', err);
    return false;
  }
};
