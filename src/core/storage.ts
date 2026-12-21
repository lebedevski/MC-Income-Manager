import {
  DEFAULT_SETTINGS,
  type BroadcastRecord,
  type BroadcastSettings,
  type DeveloperProfile,
  type ModItem,
} from '../types';

import { clearIncomeChartCache } from './incomeChart';
import type { OfficialMonthSummary } from './officialMonth';

const KEYS = {
  cookie: 'dsy_session_cookie_v1',
  profile: 'dsy_profile_v1',
  mods: 'dsy_mods_cache_v1',
  selectedModIds: 'dsy_selected_mod_ids_v1',
  settings: 'dsy_settings_v1',
  history: 'dsy_history_v1',
  settlementNotice: 'dsy_settlement_notice_v1',
  rememberedEmail: 'dsy_remembered_email_v1',
  ecoFee: 'dsy_eco_fee_v1',
  cookieHeader: 'dsy_cookie_header_v1',
  updateDismissed: 'dsy_update_dismissed_v1',
} as const;

const MAX_HISTORY_RECORDS = 120;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function loadSavedCookie(): string {
  try {
    return localStorage.getItem(KEYS.cookie) ?? '';
  } catch {
    return '';
  }
}

export function saveSessionCookie(cookie: string): void {
  try {
    if (!cookie) {
      localStorage.removeItem(KEYS.cookie);
    } else {
      localStorage.setItem(KEYS.cookie, cookie);
    }
  } catch {
    // ignore
  }
}

export function loadSavedProfile(): DeveloperProfile | null {
  return readJson<DeveloperProfile | null>(KEYS.profile, null);
}

export function saveProfile(profile: DeveloperProfile | null): void {
  if (!profile) {
    try {
      localStorage.removeItem(KEYS.profile);
    } catch {
      // ignore
    }
    return;
  }
  writeJson(KEYS.profile, profile);
}

export function loadSavedMods(): ModItem[] {
  return readJson<ModItem[]>(KEYS.mods, []);
}

export function saveMods(mods: ModItem[]): void {
  writeJson(KEYS.mods, mods);
}

export function loadSelectedModIds(): string[] {
  return readJson<string[]>(KEYS.selectedModIds, []);
}

export function saveSelectedModIds(ids: string[]): void {
  writeJson(KEYS.selectedModIds, ids);
}

export function loadSettings(): BroadcastSettings {
  const saved = readJson<Partial<BroadcastSettings>>(KEYS.settings, {});
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
  };
}

export function saveSettings(settings: BroadcastSettings): void {
  writeJson(KEYS.settings, settings);
}

export function loadHistory(): BroadcastRecord[] {
  return readJson<BroadcastRecord[]>(KEYS.history, []);
}

export function saveHistory(records: BroadcastRecord[]): void {
  writeJson(KEYS.history, records.slice(0, MAX_HISTORY_RECORDS));
}

export function clearAccountSessionStorage(): void {
  saveSessionCookie('');
  clearCookieHeader();
  saveProfile(null);
  saveMods([]);
  saveSelectedModIds([]);
  clearMonthSummaryCache();
  clearIncomeChartCache();
}

/** 已经提醒过的结算月份（用于通知去重，同一批可结算月份只提醒一次） */
export function loadSettlementNoticeKey(): string {
  try {
    return localStorage.getItem(KEYS.settlementNotice) ?? '';
  } catch {
    return '';
  }
}

export function saveSettlementNoticeKey(key: string): void {
  try {
    if (!key) localStorage.removeItem(KEYS.settlementNotice);
    else localStorage.setItem(KEYS.settlementNotice, key);
  } catch {
    // ignore
  }
}

/** 上次用「账号密码」登录的邮箱（只存邮箱，不存密码） */
export function loadRememberedEmail(): string {
  try {
    return localStorage.getItem(KEYS.rememberedEmail) ?? '';
  } catch {
    return '';
  }
}

export function saveRememberedEmail(email: string): void {
  try {
    if (!email) localStorage.removeItem(KEYS.rememberedEmail);
    else localStorage.setItem(KEYS.rememberedEmail, email);
  } catch {
    // ignore
  }
}

/** 从历史结算单逆推出来的生态费率（没有就是 null，回退 30%） */
export function loadEcoFeeInfo(): {
  rate: number;
  months: string[];
  fromHistory: boolean;
} | null {
  try {
    const raw = localStorage.getItem(KEYS.ecoFee);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { rate?: number; months?: string[]; fromHistory?: boolean };
    if (typeof parsed.rate !== 'number' || !Number.isFinite(parsed.rate)) return null;
    return {
      rate: parsed.rate,
      months: Array.isArray(parsed.months) ? parsed.months.map(String) : [],
      fromHistory: Boolean(parsed.fromHistory),
    };
  } catch {
    return null;
  }
}

export function saveEcoFeeInfo(info: {
  rate: number;
  months: string[];
  fromHistory: boolean;
} | null): void {
  try {
    if (!info) localStorage.removeItem(KEYS.ecoFee);
    else localStorage.setItem(KEYS.ecoFee, JSON.stringify(info));
  } catch {
    // ignore
  }
}

/** 登录时拿到的整套 cookie（NTES_SESS、S_INFO、P_INFO…），接口请求要整套带上 */
export function loadCookieHeader(): string {
  try {
    return localStorage.getItem(KEYS.cookieHeader) ?? '';
  } catch {
    return '';
  }
}

export function saveCookieHeader(header: string): void {
  try {
    if (!header) localStorage.removeItem(KEYS.cookieHeader);
    else localStorage.setItem(KEYS.cookieHeader, header);
  } catch {
    // ignore
  }
}

export function clearCookieHeader(): void {
  try {
    localStorage.removeItem(KEYS.cookieHeader);
  } catch {
    // ignore
  }
}

/** 把 head 里某个 cookie 的值替换成 value（其它 cookie 原样保留） */
export function replaceCookieInHeader(header: string, name: string, value: string): string {
  if (!header) return `${name}=${value}`;
  const parts = header.split(';').map((p) => p.trim()).filter(Boolean);
  let found = false;
  const next = parts.map((p) => {
    const eq = p.indexOf('=');
    if (eq > 0 && p.slice(0, eq).trim() === name) {
      found = true;
      return `${name}=${value}`;
    }
    return p;
  });
  if (!found) next.push(`${name}=${value}`);
  return next.join('; ');
}
/** 忽略掉的新版本号（忽略后同一版本不再提示，下次有新版本再提示） */
export function loadDismissedUpdateVersion(): string {
  try {
    return localStorage.getItem(KEYS.updateDismissed) ?? '';
  } catch {
    return '';
  }
}

export function saveDismissedUpdateVersion(version: string): void {
  try {
    if (!version) localStorage.removeItem(KEYS.updateDismissed);
    else localStorage.setItem(KEYS.updateDismissed, version);
  } catch {
    // ignore
  }
}
/* ------------------------------------------------------------------------------------------------
 * 官方月度汇总的本地缓存
 * 同一账号同一个月，有效期内不重复向服务器发那 5~7 个请求；点「重新获取」才强制刷新。
 * ---------------------------------------------------------------------------------------------- */
const MONTH_SUMMARY_CACHE_KEY = 'dsy_month_summary_cache_v1';

interface MonthSummaryCacheEntry {
  at: number;
  summary: OfficialMonthSummary;
}

function readMonthSummaryCache(): Record<string, MonthSummaryCacheEntry> {
  try {
    const raw = localStorage.getItem(MONTH_SUMMARY_CACHE_KEY);
    if (!raw) return {};
    const obj = JSON.parse(raw) as unknown;
    if (!obj || typeof obj !== 'object') return {};
    return obj as Record<string, MonthSummaryCacheEntry>;
  } catch {
    return {};
  }
}

export function loadMonthSummaryCache(
  monthKey: string,
): { summary: OfficialMonthSummary; at: number } | null {
  const entry = readMonthSummaryCache()[monthKey];
  if (!entry || !entry.summary || typeof entry.at !== 'number') return null;
  return { summary: entry.summary, at: entry.at };
}

export function saveMonthSummaryCache(monthKey: string, summary: OfficialMonthSummary): void {
  try {
    const all = readMonthSummaryCache();
    all[monthKey] = { at: Date.now(), summary };
    // 只留最近 24 个月，别无限涨
    const keys = Object.keys(all).sort();
    while (keys.length > 24) {
      const old = keys.shift();
      if (old) delete all[old];
    }
    localStorage.setItem(MONTH_SUMMARY_CACHE_KEY, JSON.stringify(all));
  } catch {
    // ignore quota errors
  }
}

export function clearMonthSummaryCache(): void {
  try {
    localStorage.removeItem(MONTH_SUMMARY_CACHE_KEY);
  } catch {
    // ignore
  }
}