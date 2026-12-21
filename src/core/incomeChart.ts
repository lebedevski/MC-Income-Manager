/**
 * 收益行情折线图的本地数据缓存。
 *
 * 思路：
 * - 图表用的是「每日」粒度数据（总销售额 = 钻石流水 ÷ 100；新增下载 = download_num；活跃人数 = 日活）
 * - 每日数据来自官方 `data_analysis/.../day_detail/` 接口，但请求一次就缓存到 localStorage，
 *   有效期内的再次打开 / 切页 / 重启都直接读缓存，不再打服务器。
 * - 每次监听轮询后把「今日累计」写进本地缓存 → 即使当天接口数据还没出，今天的点也能实时更新。
 */

export interface ChartDayPoint {
  /** YYYY-MM-DD（北京时间） */
  date: string;
  /** 钻石流水（100 钻石 = 1 元） */
  diamonds: number;
  /** 新增下载（download_num） */
  downloads: number;
  /** 活跃人数（当日 DAU） */
  active: number;
}

export interface IncomeIntraday {
  /** YYYY-MM-DD（北京时间） */
  date: string;
  /** 每次监听轮询记一个点：时间戳 + 今日累计钻石 */
  samples: Array<{ t: number; diamonds: number }>;
}

export interface IncomeChartCache {
  v: number;
  /** 上次向服务器拉取每日数据的时间（毫秒） */
  fetchedAt: number;
  /** 拉取时用到的组件列表签名（变了就重新拉） */
  scope: string;
  days: Record<string, ChartDayPoint>;
  /** 今日分时样本（「时」视图用；只在监听轮询时累积） */
  intraday?: IncomeIntraday;
}

export type ChartRange = 'hour' | 'day' | 'week' | 'month';

const KEY = 'dsy_income_chart_v1';
const CACHE_VERSION = 2;
/** 每日数据多久内不再重复请求服务器 */
export const CHART_FETCH_TTL_MS = 30 * 60 * 1000;

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sanitizePoint(raw: ChartDayPoint): ChartDayPoint | null {
  const date = String(raw?.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return {
    date,
    diamonds: num(raw.diamonds),
    downloads: num(raw.downloads),
    active: num(raw.active),
  };
}

export function emptyChartCache(): IncomeChartCache {
  return { v: CACHE_VERSION, fetchedAt: 0, scope: '', days: {} };
}

export function loadIncomeChartCache(): IncomeChartCache {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyChartCache();
    const parsed = JSON.parse(raw) as Partial<IncomeChartCache>;
    if (!parsed || parsed.v !== CACHE_VERSION || typeof parsed.days !== 'object' || !parsed.days) {
      return emptyChartCache();
    }
    const days: Record<string, ChartDayPoint> = {};
    for (const p of Object.values(parsed.days as Record<string, ChartDayPoint>)) {
      const clean = sanitizePoint(p);
      if (clean) days[clean.date] = clean;
    }
    return {
      v: CACHE_VERSION,
      fetchedAt: Number(parsed.fetchedAt) || 0,
      scope: String(parsed.scope ?? ''),
      days,
      intraday: sanitizeIntraday(parsed.intraday),
    };
  } catch {
    return emptyChartCache();
  }
}

export function saveIncomeChartCache(cache: IncomeChartCache): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // 配额满 / 隐私模式 → 忽略，下次再试
  }
}

export function clearIncomeChartCache(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** 把从接口拿到的一批「每日数据」合并进缓存（同一天以新数据为准） */
export function mergeChartDays(
  cache: IncomeChartCache,
  incoming: ChartDayPoint[],
  meta?: { fetchedAt?: number; scope?: string },
): IncomeChartCache {
  const days = { ...cache.days };
  for (const p of incoming) {
    const clean = sanitizePoint(p);
    if (clean) days[clean.date] = clean;
  }
  return {
    v: CACHE_VERSION,
    fetchedAt: meta?.fetchedAt ?? cache.fetchedAt,
    scope: meta?.scope ?? cache.scope,
    days,
    intraday: cache.intraday,
  };
}

/** 轮询拿到今日累计后写进缓存：只更新今天的 diamonds（下载/活跃保持接口给的） */
export function recordChartDay(
  cache: IncomeChartCache,
  date: string,
  patch: Partial<Omit<ChartDayPoint, 'date'>>,
): IncomeChartCache {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return cache;
  const prev = cache.days[date];
  const next: ChartDayPoint = {
    date,
    diamonds: patch.diamonds !== undefined ? num(patch.diamonds) : (prev?.diamonds ?? 0),
    downloads: patch.downloads !== undefined ? num(patch.downloads) : (prev?.downloads ?? 0),
    active: patch.active !== undefined ? num(patch.active) : (prev?.active ?? 0),
  };
  return { ...cache, days: { ...cache.days, [date]: next } };
}

function sanitizeIntraday(raw: unknown): IncomeIntraday | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Partial<IncomeIntraday>;
  const date = String(obj.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(obj.samples)) return undefined;
  const samples: Array<{ t: number; diamonds: number }> = [];
  for (const s of obj.samples) {
    const t = Number(s?.t);
    const diamonds = Number(s?.diamonds);
    if (Number.isFinite(t) && t > 0 && Number.isFinite(diamonds) && diamonds >= 0) {
      samples.push({ t, diamonds });
    }
  }
  samples.sort((a, b) => a.t - b.t);
  return { date, samples };
}

/**
 * 「时」视图：每次监听轮询把「今日累计」追加为一个分时样本。
 * 跨天时重置；最多保留最近 288 个点（5 分钟一轮 = 24 小时）。
 */
export function recordIntradaySample(
  cache: IncomeChartCache,
  date: string,
  t: number,
  diamonds: number,
): IncomeChartCache {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return cache;
  const prev = cache.intraday && cache.intraday.date === date ? cache.intraday.samples : [];
  const last = prev[prev.length - 1];
  const samples =
    last && t <= last.t
      ? [...prev.slice(0, -1), { t, diamonds: num(diamonds) }]
      : [...prev, { t, diamonds: num(diamonds) }].slice(-288);
  return { ...cache, intraday: { date, samples } };
}

/* -------------------------- 聚合（时 / 日 / 周 / 月） -------------------------- */

export interface ChartSeriesPoint {
  /** X 轴短标签 */
  label: string;
  /** 提示框标题（完整日期/周/月） */
  title: string;
  diamonds: number;
  downloads: number;
  active: number;
}

/** 北京时间某个 ms 的日期 key（YYYY-MM-DD） */
export function beijingDateKey(ms: number = Date.now()): string {
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate(),
  ).padStart(2, '0')}`;
}

function shiftDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate(),
  ).padStart(2, '0')}`;
}

/** 该日期所在周的周一（YYYY-MM-DD） */
function mondayOf(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=周日
  const diff = day === 0 ? -6 : 1 - day;
  return shiftDateKey(dateKey, diff);
}

/**
 * 把缓存的每日数据按所选周期聚合成折线图的点：
 * - 时：今日分时（监听轮询记录的点，今日累计）
 * - 日：近 30 天（每天一个点）
 * - 周：近 12 周（每周汇总）
 * - 月：近 6 个月（每月汇总）
 */
export function chartSeriesForRange(
  days: Record<string, ChartDayPoint>,
  range: ChartRange,
  nowMs: number = Date.now(),
  intraday?: IncomeIntraday,
): ChartSeriesPoint[] {
  const todayKey = beijingDateKey(nowMs);

  if (range === 'hour') {
    const samples = intraday && intraday.date === todayKey ? intraday.samples : [];
    return samples.map((s) => {
      const bj = new Date(s.t + 8 * 60 * 60 * 1000);
      const label = `${String(bj.getUTCHours()).padStart(2, '0')}:${String(
        bj.getUTCMinutes(),
      ).padStart(2, '0')}`;
      return { label, title: `${todayKey} ${label}`, diamonds: s.diamonds / 100, downloads: 0, active: 0 };
    });
  }

  const all = Object.values(days)
    .filter((p) => p.date <= todayKey)
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  if (range === 'day') {
    const from = shiftDateKey(todayKey, -29);
    return all
      .filter((p) => p.date >= from)
      .map((p) => ({
        label: p.date.slice(5),
        title: p.date,
        diamonds: p.diamonds / 100,
        downloads: p.downloads,
        active: p.active,
      }));
  }

  interface Bucket {
    key: string;
    title: string;
    label: string;
    diamonds: number;
    downloads: number;
    activeSum: number;
    activeDays: number;
  }
  const buckets = new Map<string, Bucket>();
  for (const p of all) {
    let key: string;
    let title: string;
    let label: string;
    if (range === 'week') {
      key = mondayOf(p.date);
      title = `${key} 起的一周`;
      label = key.slice(5);
    } else {
      key = p.date.slice(0, 7);
      title = key;
      label = `${Number(key.slice(5))}月`;
    }
    let b = buckets.get(key);
    if (!b) {
      b = { key, title, label, diamonds: 0, downloads: 0, activeSum: 0, activeDays: 0 };
      buckets.set(key, b);
    }
    b.diamonds += p.diamonds;
    b.downloads += p.downloads;
    if (p.active > 0) {
      b.activeSum += p.active;
      b.activeDays += 1;
    }
  }

  let list = Array.from(buckets.values()).sort((a, b) => (a.key < b.key ? -1 : 1));
  if (range === 'week') list = list.slice(-12);
  else list = list.slice(-6);

  return list.map((b) => ({
    label: b.label,
    title: b.title,
    diamonds: b.diamonds / 100,
    downloads: b.downloads,
    active: b.activeDays > 0 ? Math.round(b.activeSum / b.activeDays) : 0,
  }));
}
