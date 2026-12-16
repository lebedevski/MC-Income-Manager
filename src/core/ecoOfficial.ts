/**
 * 用官方月度汇总数据（data_analysis/month_detail）反推生态费率：
 *   e = 1 − 开发者分成 ÷ (钻石总流水 × Rd)
 * Rd 由账号当月「单作品最高钻石流水」决定（≥1000 万 → 55%，≥100 万 → 52.5%，否则 50%）。
 * 多月按流水加权平均；没有可用数据时返回 null（调用方回退到旧口径）。
 */
import { fetchOfficialMonthSummary } from './neteaseApi';

export interface OfficialEcoResult {
  rate: number;
  months: string[];
}

export async function deriveEcoFeeFromOfficialMonths(
  cookie: string,
  candidateMonths: string[],
  onCookieRefreshed?: (newCookie: string) => void,
  limit = 3,
): Promise<OfficialEcoResult | null> {
  const months = Array.from(new Set(candidateMonths))
    .filter((m) => /^\d{4}-\d{2}$/.test(m) && m >= '2026-01')
    .sort((a, b) => (a < b ? 1 : -1))
    .slice(0, Math.max(1, limit));

  if (months.length === 0) return null;

  let weightSum = 0;
  let rateSum = 0;
  const used: string[] = [];
  for (const month of months) {
    try {
      const summary = await fetchOfficialMonthSummary(cookie, month, onCookieRefreshed);
      if (summary.ecoRate === null || summary.totalDiamond <= 0) continue;
      rateSum += summary.ecoRate * summary.totalDiamond;
      weightSum += summary.totalDiamond;
      used.push(month);
    } catch {
      // 单个月失败就跳过，继续看别的月份
    }
  }
  if (weightSum <= 0) return null;
  return {
    rate: Math.round((rateSum / weightSum) * 10000) / 10000,
    months: used.sort((a, b) => (a < b ? 1 : -1)),
  };
}

/** 取最近若干个月份（YYYY-MM），从本月往前数，默认不含本月 */
export function recentMonthKeys(nowMs: number = Date.now(), count = 3, includeCurrent = false): string[] {
  const bj = new Date(nowMs + 8 * 60 * 60 * 1000);
  const out: string[] = [];
  const startOffset = includeCurrent ? 0 : 1;
  for (let i = 0; i < count; i += 1) {
    const d = new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth() - (startOffset + i), 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}
