/**
 * 结算监听（每月 10 日）
 *
 * 网易《我的世界》开发者平台在每月 10 日开放上月收益结算，遇周末 / 法定节假日顺延。
 * 网页端「收益 → 结算记录」页（`#/incomes/list/charge/all`）出现「开始结算」按钮时，
 * 本质是 `GET /incomes` 里多了一条 `status = init` 且可结算金额 > 0 的月度结算单。
 *
 * 所以这里直接看接口数据，不依赖页面元素：
 *   - 有 init 单  → 结算入口已开放
 *   - 全是已结算 / 结算中 → 未开放
 */
import type { SettlementRow } from './neteaseApi';

/** 结算入口页面（给「打开结算页」按钮用） */
export const SETTLEMENT_PAGE_URL = 'https://mcdev.webapp.163.com/#/incomes/list/charge/all';

/** 平台口径：每月 10 日开放结算 */
export const SETTLEMENT_DAY_OF_MONTH = 10;

export interface SettlementStatus {
  /** 是否已开放结算 */
  available: boolean;
  /** 可结算的月份（如 ["2026-11"]） */
  months: string[];
  /** 可结算金额合计（元） */
  totalAvailable: number;
  /** 全部结算单 */
  rows: SettlementRow[];
  /** 本次检查时间戳 */
  checkedAt: number;
}

/** `init` 就代表「待结算」，也就是网页上会出现「开始结算」按钮的那一档 */
export function isPendingRow(row: SettlementRow): boolean {
  return row.status === 'init' && row.availableIncome > 0.005;
}

/** 平台状态码 → 中文（与网页端一致） */
export function describeSettlementStatus(status: string): string {
  switch (status) {
    case 'init':
      return '待结算';
    case 'applying':
      return '结算中';
    case 'pay_success':
      return '已打款';
    case 'pay_fail':
      return '打款失败';
    case 'need_modify':
      return '结算信息待更正';
    case 'fail':
      return '结算失败';
    default:
      return '未知状态';
  }
}

export function buildSettlementStatus(rows: SettlementRow[], nowMs: number = Date.now()): SettlementStatus {
  const pending = rows.filter(isPendingRow);
  const months = Array.from(new Set(pending.map((r) => r.month).filter(Boolean))).sort();
  const totalAvailable = Math.round(pending.reduce((sum, r) => sum + r.availableIncome, 0) * 100) / 100;
  return {
    available: months.length > 0,
    months,
    totalAvailable,
    rows,
    checkedAt: nowMs,
  };
}

/** 用于通知去重：同一批可结算月份只提醒一次 */
export function settlementNoticeKey(status: SettlementStatus): string {
  return status.months.join(',');
}

function beijingParts(nowMs: number): { year: number; month: number; day: number } {
  const bj = new Date(nowMs + 8 * 60 * 60 * 1000);
  return { year: bj.getUTCFullYear(), month: bj.getUTCMonth(), day: bj.getUTCDate() };
}

/** 周末顺延：周六 → 下周一（+2 天），周日 → 下周一（+1 天） */
function shiftOffWeekend(year: number, month: number, day: number): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month, day));
  const weekday = d.getUTCDay();
  if (weekday === 6) d.setUTCDate(d.getUTCDate() + 2);
  else if (weekday === 0) d.setUTCDate(d.getUTCDate() + 1);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
}

const WEEKDAY_LABEL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/**
 * 推算「下一次结算开放日」：
 * - 每月 10 日，遇周末顺延到周一；
 * - 法定节假日由平台另行延后（本地算不出来），所以文案里只给到 10 日/周末顺延。
 */
export function nextSettlementDate(nowMs: number = Date.now()): {
  dateKey: string;
  label: string;
  daysLeft: number;
} {
  const { year, month, day } = beijingParts(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');

  const candidate = shiftOffWeekend(year, month, SETTLEMENT_DAY_OF_MONTH);
  const candidateKey = `${candidate.year}-${pad(candidate.month + 1)}-${pad(candidate.day)}`;
  const todayKey = `${year}-${pad(month + 1)}-${pad(day)}`;

  const pick = candidateKey >= todayKey ? candidate : shiftOffWeekend(year, month + 1, SETTLEMENT_DAY_OF_MONTH);
  const pickKey = `${pick.year}-${pad(pick.month + 1)}-${pad(pick.day)}`;
  const pickDate = Date.UTC(pick.year, pick.month, pick.day);
  const today = Date.UTC(year, month, day);
  const weekday = WEEKDAY_LABEL[new Date(pickDate).getUTCDay()];

  return {
    dateKey: pickKey,
    label: `${pickKey}（${weekday}）`,
    daysLeft: Math.round((pickDate - today) / 86_400_000),
  };
}

/**
 * 是否处于「结算窗口」：8 日 ~ 20 日之间。
 * 窗口内可以查得勤一点（例如每 30 分钟），窗口外每天看一眼就够。
 */
export function isInSettlementWindow(nowMs: number = Date.now()): boolean {
  const { day } = beijingParts(nowMs);
  return day >= 8 && day <= 20;
}
