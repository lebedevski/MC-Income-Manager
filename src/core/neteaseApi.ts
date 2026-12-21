import type { DeveloperProfile, ModIncomeSnapshot, ModItem, RealtimeOrder } from '../types';
import { getBeijingDayWindow } from './calc';
import { platformHttpGet } from './platform';
import {
  buildOfficialMonthSummary,
  type OfficialMonthRow,
  type OfficialMonthSummary,
} from './officialMonth';
import type { ChartDayPoint } from './incomeChart';

export const NETEASE_MC_DEV_API = 'https://mc-launcher.webapp.163.com';
export const NETEASE_LOGIN_PAGE = 'https://mcdev.webapp.163.com/#/login/';
export const NETEASE_COOKIE_NAME = 'NTES_SESS';
const PE_PREREQUISITE_PRI_TYPE = 9;

export class AuthExpiredError extends Error {
  constructor(message = '开发者登录态已失效，请重新登录') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

export class NeteaseApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NeteaseApiError';
  }
}

/**
 * Extract the NTES_SESS cookie value from either:
 *   - A full HTTP Cookie string (e.g. "Cookie: foo=1; NTES_SESS=abc...; bar=2")
 *   - Or a raw NTES_SESS value pasted directly
 */
export function extractSessionCookie(rawInput: string): string | null {
  const trimmed = rawInput.trim().replace(/^cookie\s*:\s*/i, '');
  if (!trimmed) return null;

  if (trimmed.includes('=')) {
    const parts = trimmed.split(';');
    for (const part of parts) {
      const eqIndex = part.indexOf('=');
      if (eqIndex <= 0) continue;
      const key = part.slice(0, eqIndex).trim();
      const val = part.slice(eqIndex + 1).trim();
      if (key === NETEASE_COOKIE_NAME && val) {
        return val;
      }
    }
    return null;
  }

  // Raw token without key=value syntax
  return trimmed;
}

interface NeteaseEnvelope<T> {
  status?: string;
  data?: T | null;
  msg?: string | null;
  errors?: unknown;
}

function isOkStatus(status: string | undefined): boolean {
  if (!status) return false;
  const s = status.toLowerCase();
  return s === 'ok' || s === '200' || s === '201';
}

function isAuthExpiredStatus(status: string | undefined): boolean {
  if (!status) return false;
  const s = status.toLowerCase();
  return s === '401' || s === 'no_login';
}

async function requestNeteaseJson<T>(
  pathWithQuery: string,
  cookie: string,
  onCookieRefreshed?: (newCookie: string) => void,
  attempt = 0,
): Promise<T> {
  const res = await platformHttpGet(NETEASE_MC_DEV_API, pathWithQuery, cookie);

  if (res.refreshedCookie && res.refreshedCookie !== cookie) {
    onCookieRefreshed?.(res.refreshedCookie);
  }

  if (res.status === 401) {
    if (attempt === 0) {
      return requestNeteaseJson<T>(pathWithQuery, cookie, onCookieRefreshed, 1);
    }
    throw new AuthExpiredError();
  }
  if (res.status === 403) {
    throw new NeteaseApiError('请求过于频繁，请稍后重试');
  }
  if (res.status >= 400 || res.status === 0) {
    throw new NeteaseApiError(`网易接口返回异常状态 (${res.status})`);
  }

  let parsed: NeteaseEnvelope<T>;
  try {
    parsed = JSON.parse(res.body) as NeteaseEnvelope<T>;
  } catch {
    throw new NeteaseApiError('接口响应不是有效 JSON，请检查网络或重新登录');
  }

  if (isAuthExpiredStatus(parsed.status)) {
    if (attempt === 0) {
      return requestNeteaseJson<T>(pathWithQuery, cookie, onCookieRefreshed, 1);
    }
    throw new AuthExpiredError();
  }

  if (!isOkStatus(parsed.status)) {
    throw new NeteaseApiError(parsed.msg || `请求失败 (${parsed.status ?? 'unknown'})`);
  }

  return (parsed.data ?? {}) as T;
}

interface RawUserMe {
  nickname?: string;
  head_img?: string | null;
  level?: number;
  onsale_item_count?: number;
  unextract_income?: string;
}

export async function fetchDeveloperProfile(
  cookie: string,
  onCookieRefreshed?: (newCookie: string) => void,
): Promise<DeveloperProfile> {
  const data = await requestNeteaseJson<RawUserMe>('/users/me', cookie, onCookieRefreshed);
  if (!data.nickname) {
    throw new AuthExpiredError('无法读取开发者信息，请检查登录 Cookie 是否有效');
  }
  return {
    nickname: data.nickname,
    headImg: data.head_img ?? null,
    level: data.level ?? 0,
    onSaleItemCount: data.onsale_item_count ?? 0,
    unExtractIncome: data.unextract_income,
    isDemo: false,
  };
}

interface RawResourceItem {
  item_id?: string;
  item_name?: string;
  online_time?: string;
  pri_type?: number;
  price?: number;
  price_type?: string;
  status?: string;
}

interface RawResourceList {
  count?: number;
  item?: RawResourceItem[];
}

interface RawLobbySummaryList {
  count?: number;
  items?: Array<{ item_id?: string; item_name?: string }>;
}

function hasEverBeenOnline(onlineTime: string | undefined): boolean {
  return Boolean(onlineTime && onlineTime !== 'UNKNOWN');
}

/**
 * Fetch all online revenue-eligible mods across:
 *   - PE standard resources (/items/categories/pe)
 *   - PE lobby commercialized resources (/goods/pe/summary)
 *   - PC / Comp resources (/items/categories/comp)
 *
 * Merges PE standard + PE lobby entries sharing the same item_id so each mod
 * appears once in the selector while querying both revenue channels cleanly.
 */
export async function fetchAllDeveloperMods(
  cookie: string,
  onCookieRefreshed?: (newCookie: string) => void,
): Promise<ModItem[]> {
  const [peRes, compRes, lobbyRes] = await Promise.allSettled([
    requestNeteaseJson<RawResourceList>(
      '/items/categories/pe?start=0&span=2147483647',
      cookie,
      onCookieRefreshed,
    ),
    requestNeteaseJson<RawResourceList>(
      '/items/categories/comp?start=0&span=2147483647',
      cookie,
      onCookieRefreshed,
    ),
    requestNeteaseJson<RawLobbySummaryList>(
      '/goods/pe/summary?start=0&span=2147483647',
      cookie,
      onCookieRefreshed,
    ),
  ]);

  // Propagate auth expiry immediately if any request hit 401/no_login
  for (const r of [peRes, compRes, lobbyRes]) {
    if (r.status === 'rejected' && r.reason instanceof AuthExpiredError) {
      throw r.reason;
    }
  }

  if (peRes.status === 'rejected' && compRes.status === 'rejected' && lobbyRes.status === 'rejected') {
    throw peRes.reason instanceof Error ? peRes.reason : new NeteaseApiError('获取模组列表失败');
  }

  const modMap = new Map<string, ModItem>();

  if (peRes.status === 'fulfilled') {
    for (const raw of peRes.value.item ?? []) {
      if (!raw.item_id || !hasEverBeenOnline(raw.online_time)) continue;
      if (raw.pri_type === PE_PREREQUISITE_PRI_TYPE) continue;
      const key = `pe:${raw.item_id}`;
      modMap.set(key, {
        id: raw.item_id,
        name: raw.item_name || `未命名作品 (${raw.item_id})`,
        platform: 'pe',
        hasNormalChannel: true,
        hasLobbyChannel: false,
        price: raw.price ?? 0,
        priceType: raw.price_type ?? '',
        status: raw.status ?? '',
        onlineTime: raw.online_time ?? '',
      });
    }
  }

  if (lobbyRes.status === 'fulfilled') {
    for (const raw of lobbyRes.value.items ?? []) {
      if (!raw.item_id) continue;
      const key = `pe:${raw.item_id}`;
      const existing = modMap.get(key);
      if (existing) {
        existing.hasLobbyChannel = true;
      } else {
        modMap.set(key, {
          id: raw.item_id,
          name: raw.item_name || `联机大厅作品 (${raw.item_id})`,
          platform: 'pe',
          hasNormalChannel: false,
          hasLobbyChannel: true,
          price: 0,
          priceType: 'diamond',
          status: 'online',
          onlineTime: 'lobby',
        });
      }
    }
  }

  if (compRes.status === 'fulfilled') {
    for (const raw of compRes.value.item ?? []) {
      if (!raw.item_id || !hasEverBeenOnline(raw.online_time)) continue;
      const key = `comp:${raw.item_id}`;
      modMap.set(key, {
        id: raw.item_id,
        name: raw.item_name || `端游作品 (${raw.item_id})`,
        platform: 'comp',
        hasNormalChannel: true,
        hasLobbyChannel: false,
        price: raw.price ?? 0,
        priceType: raw.price_type ?? '',
        status: raw.status ?? '',
        onlineTime: raw.online_time ?? '',
      });
    }
  }

  return Array.from(modMap.values()).sort((a, b) => {
    // Paid diamond mods first, then lobby commercialized, then alphabetically
    const aScore = (a.priceType === 'diamond' || a.hasLobbyChannel ? 2 : a.price > 0 ? 1 : 0);
    const bScore = (b.priceType === 'diamond' || b.hasLobbyChannel ? 2 : b.price > 0 ? 1 : 0);
    if (aScore !== bScore) return bScore - aScore;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}

interface RawRealtimeOrder {
  app_orderid?: string;
  product_name?: string;
  price?: number;
  price_type?: string;
  ship_time?: string;
  refund_status?: string;
}

interface RawRealtimeIncome {
  count?: number;
  total_diamonds?: number;
  total_points?: number;
  orders?: RawRealtimeOrder[];
}

function mapOrders(orders: RawRealtimeOrder[] | undefined): RealtimeOrder[] {
  return (orders ?? []).map((o) => ({
    orderId: o.app_orderid ?? '',
    productName: o.product_name ?? '',
    price: o.price ?? 0,
    priceType: o.price_type ?? '',
    shipTime: o.ship_time ?? '',
    refundStatus: o.refund_status ?? '',
  }));
}

/**
 * 拉某个作品在任意时间区间（北京时间 ISO 串）的流水，
 * 用于「收益测算」页按月份统计该作品当月流水。
 */
export async function fetchModRangeIncome(
  cookie: string,
  mod: ModItem,
  beginTime: string,
  endTime: string,
  onCookieRefreshed?: (newCookie: string) => void,
): Promise<{ diamonds: number; points: number; orders: number }> {
  const query = `begin_time=${encodeURIComponent(beginTime)}&end_time=${encodeURIComponent(endTime)}`;

  const tasks: Array<Promise<RawRealtimeIncome>> = [];
  if (mod.hasNormalChannel) {
    tasks.push(
      requestNeteaseJson<RawRealtimeIncome>(
        `/items/categories/${mod.platform}/${encodeURIComponent(mod.id)}/incomes/?${query}`,
        cookie,
        onCookieRefreshed,
      ),
    );
  }
  if (mod.hasLobbyChannel && mod.platform === 'pe') {
    tasks.push(
      requestNeteaseJson<RawRealtimeIncome>(
        `/items/categories/pe/${encodeURIComponent(mod.id)}/lobby_incomes/?${query}`,
        cookie,
        onCookieRefreshed,
      ),
    );
  }

  const results = await Promise.all(tasks);
  let diamonds = 0;
  let points = 0;
  let orders = 0;
  for (const data of results) {
    diamonds += data.total_diamonds ?? 0;
    points += data.total_points ?? 0;
    orders += data.count ?? 0;
  }
  return { diamonds, points, orders };
}

/**
 * Fetch today's (Beijing UTC+8) realtime cumulative income for a single mod,
 * automatically combining standard sales and PE lobby commercialization sales.
 */
export async function fetchModTodayIncome(
  cookie: string,
  mod: ModItem,
  nowMs: number = Date.now(),
  onCookieRefreshed?: (newCookie: string) => void,
): Promise<ModIncomeSnapshot> {
  const { beginTime, endTime } = getBeijingDayWindow(nowMs);
  const query = `begin_time=${encodeURIComponent(beginTime)}&end_time=${encodeURIComponent(endTime)}`;

  let totalDiamonds = 0;
  let totalPoints = 0;
  let orderCount = 0;
  const orders: RealtimeOrder[] = [];

  const tasks: Array<Promise<RawRealtimeIncome>> = [];
  if (mod.hasNormalChannel) {
    tasks.push(
      requestNeteaseJson<RawRealtimeIncome>(
        `/items/categories/${mod.platform}/${encodeURIComponent(mod.id)}/incomes/?${query}`,
        cookie,
        onCookieRefreshed,
      ),
    );
  }
  if (mod.hasLobbyChannel && mod.platform === 'pe') {
    tasks.push(
      requestNeteaseJson<RawRealtimeIncome>(
        `/items/categories/pe/${encodeURIComponent(mod.id)}/lobby_incomes/?${query}`,
        cookie,
        onCookieRefreshed,
      ),
    );
  }

  const results = await Promise.all(tasks);
  for (const data of results) {
    totalDiamonds += data.total_diamonds ?? 0;
    totalPoints += data.total_points ?? 0;
    orderCount += data.count ?? 0;
    orders.push(...mapOrders(data.orders));
  }

  return {
    modId: mod.id,
    modName: mod.name,
    platform: mod.platform,
    todayDiamonds: totalDiamonds,
    todayPoints: totalPoints,
    orderCount,
    orders,
  };
}

/* ------------------------------------------------------------------------------------------------
 * 结算（每月 10 日开放）相关接口
 *
 * 平台网页上那个「开始结算」按钮，本质就是 `PUT /incomes/apply`，按钮出现的前提是
 * `GET /incomes` 里存在可结算的月份（status = init）。所以监听不用爬页面，
 * 直接拉这张结算单即可判断「结算入口是否已开放」。
 * ---------------------------------------------------------------------------------------------- */

interface RawIncomeRow {
  _id?: string;
  data_month?: string;
  income?: string | number;
  available_income?: string | number;
  status?: string;
  platform?: string;
  op_time?: string;
  tax?: string | number;
  tech_service_fee?: number;
  total_usage_price?: number;
  /** 该月平台总流水（钻石） */
  total_diamond?: string | number;
  /** 畅玩计划收益（元） */
  play_plan_income?: string | number;
  /** 开发者分成（钻石） */
  developer_share?: string | number;
  /** 可分成流水（钻石） */
  sharable_flow?: string | number;
  /** 平台生态费用（渠道及 IP 成本，钻石） */
  channel_ip_cost?: string | number;
  /** 优惠津贴（元） */
  incentive_income?: string | number;
}

interface RawIncomeList {
  count?: number;
  incomes?: RawIncomeRow[];
}

/** 一条月度结算单（字段按平台接口原样保留，便于对账） */
export interface SettlementRow {
  id: string;
  /** 结算月份，形如 2026-11 */
  month: string;
  /** 该月总收益（元，已扣平台分成前/后的口径以平台为准） */
  income: number;
  /** 当前可结算金额（元） */
  availableIncome: number;
  /** 原始状态：init / applying / pay_success / pay_fail / need_modify / fail ... */
  status: string;
  platform: string;
  opTime: string;
  /** 该月平台总流水（钻石），用于「组件收益」折算时的占比与档位 */
  totalDiamond: number;
  /** 结算单里的个税（元） */
  tax: number;
  /** 结算单里的技术服务费（元） */
  techServiceFee: number;
  /** 结算单里的资源使用费（元） */
  totalUsagePrice: number;
  /** 畅玩计划收益（元） */
  playPlanIncome: number;
  /** 开发者分成（钻石） */
  developerShare: number;
  /** 可分成流水（钻石） */
  sharableFlow: number;
  /** 平台生态费用 / 渠道及 IP 成本（钻石） */
  channelIpCost: number;
  /** 优惠津贴（元） */
  incentiveIncome: number;
}

function toNumber(value: string | number | undefined): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return Number.isFinite(n) ? n : 0;
}

/**
 * 拉取结算单列表（默认 pe 平台，与网页端「收益 → 结算记录」同源）。
 * 换 `platform` 参数即可看端游（comp）的结算单。
 */
export async function fetchSettlementRows(
  cookie: string,
  onCookieRefreshed?: (newCookie: string) => void,
  platform: 'pe' | 'comp' = 'pe',
): Promise<SettlementRow[]> {
  const data = await requestNeteaseJson<RawIncomeList>(
    `/incomes?platform=${platform}&start=0&span=200`,
    cookie,
    onCookieRefreshed,
  );

  return (data.incomes ?? []).map((row) => ({
    id: String(row._id ?? ''),
    month: String(row.data_month ?? ''),
    income: toNumber(row.income),
    availableIncome: toNumber(row.available_income),
    status: String(row.status ?? ''),
    platform: String(row.platform ?? platform),
    opTime: String(row.op_time ?? ''),
    totalDiamond: toNumber(row.total_diamond),
    tax: toNumber(row.tax),
    techServiceFee: toNumber(row.tech_service_fee),
    totalUsagePrice: toNumber(row.total_usage_price),
    playPlanIncome: toNumber(row.play_plan_income),
    developerShare: toNumber(row.developer_share),
    sharableFlow: toNumber(row.sharable_flow),
    channelIpCost: toNumber(row.channel_ip_cost),
    incentiveIncome: toNumber(row.incentive_income),
  }));
}

/* ------------------------------------------------------------------------------------------------
 * 官方「数据分析 → 月度汇总」
 *
 * 网页端对应页面：
 *   https://mcdev.webapp.163.com/#/dataAnalysis/dataAnalysis_summary/pc
 *   .../lobby、.../jgpe、.../jgpc（另外还有 /pe、/pc 等 tab）
 *
 * 接口与参数取自该页面的前端代码（whichApi / whichTopParams / params）：
 *   - 普通 tab（pe / pc）：GET data_analysis/month_detail/
 *   - 联机大厅 tab（lobby）：  GET data_analysis/goods/month_detail/  platform=pe&category=pe&mc_type=1
 *   - 商品 tab（jgpe / jgpc）：GET data_analysis/goods/month_detail/  mc_type=0
 *   - 其余（jpe / jpc）：     GET data_analysis/multi/month_detail/
 *   - 广告（adv）：           GET data_analysis/adv/month_detail/
 * 每月只发这几个请求就能拿到账号/各组件整月数据（total_diamond、channel_ip_cost、
 * sharable_flow、developer_share…），不用再逐个组件去拉区间收益（又慢又容易漏）。
 * ---------------------------------------------------------------------------------------------- */

interface RawOfficialMonthRow {
  monthid?: string | number;
  month_id?: string | number;
  iid?: string | number;
  item_id?: string | number;
  res_name?: string;
  item_name?: string;
  game_name?: string;
  total_diamond?: string | number;
  channel_ip_cost?: string | number;
  sharable_flow?: string | number;
  developer_share?: string | number;
  incentive_income?: string | number;
  [key: string]: unknown;
}

interface RawOfficialMonthData {
  data?: RawOfficialMonthRow[];
  items?: RawOfficialMonthRow[];
}

interface OfficialMonthSpec {
  kind: string;
  path: string;
  platform: 'pe' | 'pc';
  category: string;
  mcType?: '0' | '1';
  daySort: string;
}

const OFFICIAL_MONTH_SPECS: OfficialMonthSpec[] = [
  { kind: 'pe', path: '/data_analysis/month_detail/', platform: 'pe', category: 'pe', daySort: 'cnt_buy' },
  { kind: 'pc', path: '/data_analysis/month_detail/', platform: 'pc', category: 'comp', daySort: 'cnt_buy' },
  { kind: 'lobby', path: '/data_analysis/goods/month_detail/', platform: 'pe', category: 'pe', mcType: '1', daySort: 'cnt_buy' },
  { kind: 'jgpe', path: '/data_analysis/goods/month_detail/', platform: 'pe', category: 'pe_multi', mcType: '0', daySort: 'cnt_buy' },
  { kind: 'jgpc', path: '/data_analysis/goods/month_detail/', platform: 'pc', category: 'multi', mcType: '0', daySort: 'cnt_buy' },
  { kind: 'jpe', path: '/data_analysis/multi/month_detail/', platform: 'pe', category: 'pe_multi', daySort: 'pay_role' },
  { kind: 'jpc', path: '/data_analysis/multi/month_detail/', platform: 'pc', category: 'multi', daySort: 'pay_role' },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** "2026-11" → { start: "20261101", end: "20261130" } */
function officialMonthRange(monthKey: string): { start: string; end: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start: `${m[1]}${m[2]}01`,
    end: `${m[1]}${m[2]}${pad2(lastDay)}`,
  };
}

/** 接口返回的 monthid 形如 20261101 / 2026-11-01 / 202611 → 统一成 YYYY-MM（解析不了返回 ''） */
function monthKeyOfMonthId(raw: string | number | undefined): string {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '');
  if (digits.length < 6) return '';
  const year = digits.slice(0, 4);
  const month = digits.slice(4, 6);
  const mm = Number(month);
  if (mm < 1 || mm > 12) return '';
  return `${year}-${month}`;
}

function toOfficialRow(raw: RawOfficialMonthRow, fallbackMonth: string): OfficialMonthRow {
  const row = raw as Record<string, unknown>;
  const num = (keys: string[]): number => {
    for (const k of keys) {
      const v = row[k];
      if (v !== undefined && v !== null && v !== '') {
        const n = Number(v);
        if (Number.isFinite(n)) return n;
      }
    }
    return 0;
  };
  const str = (keys: string[]): string => {
    for (const k of keys) {
      const v = row[k];
      if (typeof v === 'string' && v) return v;
    }
    return '';
  };
  return {
    iid: str(['iid', 'item_id', 'res_id']),
    month: monthKeyOfMonthId(raw.monthid ?? raw.month_id) || fallbackMonth,
    resName: str(['res_name', 'item_name', 'name']),
    gameName: str(['game_name']),
    totalDiamond: num(['total_diamond', 'total_diamonds']),
    channelIpCost: num(['channel_ip_cost', 'channel_ip_fee', 'ip_cost']),
    sharableFlow: num(['sharable_flow', 'share_flow', 'shareable_flow']),
    developerShare: num(['developer_share', 'dev_share']),
    incentiveIncome: num(['incentive_income', 'incentive']),
  };
}

function extractOfficialRows(data: unknown): RawOfficialMonthRow[] {
  if (Array.isArray(data)) return data as RawOfficialMonthRow[];
  if (data && typeof data === 'object') {
    const d = data as RawOfficialMonthData;
    if (Array.isArray(d.data)) return d.data;
    if (Array.isArray(d.items)) return d.items;
  }
  return [];
}

/**
 * 拉取某个月的官方月度汇总（所有 tab 合并后按组件汇总）。
 * 单个 tab 失败不影响其它 tab；全部失败才抛错；登录失效优先抛 AuthExpiredError。
 */
export async function fetchOfficialMonthSummary(
  cookie: string,
  monthKey: string,
  onCookieRefreshed?: (newCookie: string) => void,
): Promise<OfficialMonthSummary> {
  const range = officialMonthRange(monthKey);
  if (!range) throw new NeteaseApiError(`月份格式不对：${monthKey}`);

  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, now.getUTCDate()));
  const dayDateId = `${prevMonthDate.getUTCFullYear()}${pad2(prevMonthDate.getUTCMonth() + 1)}${pad2(
    prevMonthDate.getUTCDate(),
  )}`;

  const tasks = OFFICIAL_MONTH_SPECS.map(async (spec) => {
    const params = new URLSearchParams();
    params.set('platform', spec.platform);
    params.set('category', spec.category);
    params.set('start_date', range.start);
    params.set('end_date', range.end);
    params.set('sort', 'monthid');
    params.set('order', 'DESC');
    params.set('start', '0');
    params.set('span', '9999999');
    params.set('day_sort', spec.daySort);
    params.set('day_span', '100000');
    params.set('day_dateid', dayDateId);
    if (spec.mcType) params.set('mc_type', spec.mcType);
    const data = await requestNeteaseJson<unknown>(
      `${spec.path}?${params.toString()}`,
      cookie,
      onCookieRefreshed,
    );
    return extractOfficialRows(data);
  });

  const settled = await Promise.allSettled(tasks);
  let authError: unknown = null;
  let firstError: unknown = null;
  const collected: RawOfficialMonthRow[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      collected.push(...r.value);
    } else {
      if (r.reason instanceof AuthExpiredError) authError = authError ?? r.reason;
      firstError = firstError ?? r.reason;
    }
  }
  if (authError) throw authError;
  if (collected.length === 0 && firstError) {
    throw firstError instanceof Error ? firstError : new NeteaseApiError('获取官方月度数据失败');
  }

  const rows = collected
    .map((raw) => toOfficialRow(raw, monthKey))
    .filter((r) => r.month === monthKey && r.iid);

  return buildOfficialMonthSummary(monthKey, rows);
}
/* ------------------------------------------------------------------------------------------------
 * 「收益行情」折线图的每日数据
 *
 * 来自官方「数据分析 → 数据明细」页背后的接口：`data_analysis{/goods/,/multi/}day_detail/`
 *  - 参数：platform / category / start_date / end_date（YYYYMMDD）/ sort=dateid&order=ASC /
 *          start=0&span=999999999 / mc_type / item_list_str=组件ID逗号分隔
 *  - 返回每天一行：dateid、diamond、download_num、DAU / dau、cnt_buy、points 等
 *  - 七个 tab（pe / pc / lobby / jgpe / jgpc / jpe / jpc）加起来 = 账号每天的总销售额、新增下载、活跃人数
 * ---------------------------------------------------------------------------------------------- */

function dateKeyOfDateId(raw: unknown): string {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '');
  if (digits.length < 8) return '';
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

function numOf(row: Record<string, unknown>, keys: string[]): number {
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && v !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return 0;
}

/**
 * 拉取每日数据（近 N 天）。一次请求覆盖所有 tab；失败不抛（返回已凑到的部分），
 * 登录失效才抛 AuthExpiredError。调用方负责缓存结果，别每次界面渲染都调。
 */
export async function fetchDailyIncomeRows(
  cookie: string,
  opts: { startDate: string; endDate: string; modIds: string[] },
  onCookieRefreshed?: (newCookie: string) => void,
): Promise<ChartDayPoint[]> {
  const tasks = OFFICIAL_MONTH_SPECS.map(async (spec) => {
    const params = new URLSearchParams();
    params.set('platform', spec.platform);
    params.set('category', spec.category);
    params.set('start_date', opts.startDate);
    params.set('end_date', opts.endDate);
    params.set('sort', 'dateid');
    params.set('order', 'ASC');
    params.set('start', '0');
    params.set('span', '999999999');
    if (spec.mcType) params.set('mc_type', spec.mcType);
    if (opts.modIds.length > 0) params.set('item_list_str', opts.modIds.join(','));
    if (spec.platform === 'pe') params.set('is_need_us_rank_data', 'true');
    const path = spec.path.replace('month_detail/', 'day_detail/');
    const data = await requestNeteaseJson<unknown>(`${path}?${params.toString()}`, cookie, onCookieRefreshed);
    return extractOfficialRows(data);
  });

  const settled = await Promise.allSettled(tasks);
  let authError: unknown = null;
  for (const r of settled) {
    if (r.status === 'rejected' && r.reason instanceof AuthExpiredError) authError = authError ?? r.reason;
  }
  if (authError) throw authError;

  // 注意：pe / pc 两个 tab 会返回同一批行（同一 iid + dateid），不能简单相加 → 按 dateid+iid 去重
  const seen = new Map<string, Record<string, unknown>>();
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const raw of r.value as Array<Record<string, unknown>>) {
      const date = dateKeyOfDateId(raw.dateid ?? raw.date_id ?? raw.date);
      if (!date) continue;
      const iid = String(raw.iid ?? raw.item_id ?? raw.res_id ?? '');
      const key = iid ? `${date}|${iid}` : `${date}|#${seen.size}`;
      if (!seen.has(key)) seen.set(key, raw);
    }
  }
  const byDate = new Map<string, ChartDayPoint>();
  for (const raw of seen.values()) {
    const date = dateKeyOfDateId(raw.dateid ?? raw.date_id ?? raw.date);
    if (!date) continue;
    const prev = byDate.get(date) ?? { date, diamonds: 0, downloads: 0, active: 0 };
    prev.diamonds += numOf(raw, ['diamond', 'total_diamond', 'total_diamonds']);
    prev.downloads += numOf(raw, ['download_num', 'total_download_num']);
    prev.active += numOf(raw, ['DAU', 'dau', 'avg_dau', 'total_dau']);
    byDate.set(date, prev);
  }
  return Array.from(byDate.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
}