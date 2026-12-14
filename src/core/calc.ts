import type { BroadcastSettings } from '../types';
import { formatAlipayAmountText } from './alipayTts';
import {
  DIAMONDS_PER_YUAN,
  estimateProfit,
  incomeTaxOf,
  type ModuleFlow,
} from './profit';

export const DEFAULT_DIAMOND_PER_RMB = 100;
export const DEFAULT_MULTIPLIER = 0.3;

export function clampIntervalMinutes(value: number): number {
  if (!Number.isFinite(value)) return 5;
  return Math.min(1440, Math.max(1, Math.round(value)));
}

export function clampMultiplier(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MULTIPLIER;
  const clamped = Math.min(10, Math.max(0.01, value));
  return Math.round(clamped * 1000) / 1000;
}

/* ------------------------------------------------------------------------------------------------
 * 折算上下文：作品当月流水
 *
 * 平台政策里的「分成返还补贴」按当月总流水落档，「作品激励」按单作品当月流水落档，
 * 因此折算率必须知道各个作品的当月流水。客户端只有接口返回的「今日累计钻石」，
 * 这里把它当作当月流水的近似值（月初会偏低，只影响补贴档位与税率这两处缓变因素）。
 * ---------------------------------------------------------------------------------------------- */

export interface ProfitFlowSnapshot {
  /** 每个作品今日累计流水（钻石） */
  modules: ModuleFlow[];
  /** 快照时间戳（0 = 尚未建立） */
  updatedAt: number;
}

let activeProfitFlows: ProfitFlowSnapshot = { modules: [], updatedAt: 0 };

export function setProfitFlowSnapshot(modules: ModuleFlow[], nowMs: number = Date.now()): void {
  activeProfitFlows = {
    modules: modules
      .map((m) => ({ name: String(m.name ?? ''), flow: Math.max(0, Number(m.flow) || 0) }))
      .filter((m) => m.flow > 0),
    updatedAt: nowMs,
  };
}

export function getProfitFlowSnapshot(): ProfitFlowSnapshot {
  return activeProfitFlows;
}

export function clearProfitFlowSnapshot(): void {
  activeProfitFlows = { modules: [], updatedAt: 0 };
}

/**
 * 平台政策折算的边际到手率（元 / 钻石）。
 *
 * 口径说明：
 * - 生态费 30%、分成系数、返还补贴、劳务报酬税都按 src/core/profit.ts 的公式逐级计算；
 * - 「作品激励」「当月流水激励」是**固定的月度奖金**，不会随某几分钟的新增钻石增长，
 *   因此边际到手率里只算「分成 − 税」，另把含激励的月度预估一并返回供设置页展示；
 * - 缺少作品流水时，用本次金额单独做一次单作品估算（等价于最低档：50% 分成 + 50% 补贴）。
 */
export interface NetRateSummary {
  /** 元 / 钻石 */
  rate: number;
  /** 参与计算的流水（钻石） */
  flow: number;
  /** 生态费（元） */
  ecoFeeYuan: number;
  /** 扣生态费后的开发者分成（元） */
  developerShareYuan: number;
  /** 劳务报酬税（元，只按分成计） */
  taxYuan: number;
  /** 分成到手（元，不含固定激励） */
  netYuan: number;
  /** 分成返还补贴比例（0~0.5） */
  subsidyPercent: number;
  /** 含固定激励的月度口径到手（元），仅用于展示 */
  monthNetYuan: number;
  /** 作品激励合计（元） */
  moduleSubsidyYuan: number;
  /** 当月流水激励（元） */
  flowIncentiveYuan: number;
  /** 是否因为缺少作品流水而退化为「单笔流水」估算 */
  usedFallbackFlow: boolean;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function estimateNetRate(
  modules: ModuleFlow[] = activeProfitFlows.modules,
  fallbackDiamonds = 0,
): NetRateSummary {
  const usable = modules.filter((m) => Number.isFinite(m.flow) && m.flow > 0);
  const usedFallbackFlow = usable.length === 0;
  const effective: ModuleFlow[] = usedFallbackFlow
    ? [{ name: '本区间', flow: Math.max(0, Number(fallbackDiamonds) || 0) }]
    : usable;

  const est = estimateProfit({ modules: effective });

  const developerShareYuan = est.developerShare;
  const taxYuan = round2(incomeTaxOf(developerShareYuan));
  const netYuan = round2(developerShareYuan - taxYuan);
  const flow = est.totalFlow;

  return {
    rate: flow > 0 ? netYuan / flow : 0,
    flow,
    ecoFeeYuan: round2(est.ecoFeeAmount / DIAMONDS_PER_YUAN),
    developerShareYuan,
    taxYuan,
    netYuan,
    subsidyPercent: est.subsidyPercent,
    monthNetYuan: est.net,
    moduleSubsidyYuan: est.moduleSubsidy,
    flowIncentiveYuan: est.flowIncentive,
    usedFallbackFlow,
  };
}

/**
 * 把「元 / 钻石」的边际到手率换算成百分比（相对钻石面额）：
 *   rate = 0.00525 元/钻石，100 钻石 = 1 元 → 到手率 = 52.5%
 */
export function netRatePercent(summary: NetRateSummary): number {
  return summary.rate * DIAMONDS_PER_YUAN * 100;
}

/**
 * 手动口径：`diamonds / diamondPerRmb × (applyMultiplier ? multiplier : 1)`
 */
function convertDiamondsToRmbManual(
  diamonds: number,
  options: Pick<BroadcastSettings, 'diamondPerRmb' | 'applyMultiplier' | 'multiplier'>,
): number {
  const rate = options.diamondPerRmb > 0 ? options.diamondPerRmb : DEFAULT_DIAMOND_PER_RMB;
  const factor = options.applyMultiplier ? clampMultiplier(options.multiplier) : 1;
  return (diamonds / rate) * factor;
}

/**
 * 钻石 → 人民币（元）。
 *
 * - `conversionMode === 'policy'`（默认）：按平台政策折算的「到手」口径 ——
 *   生态费 30% → 分成 50 / 52.5 / 55% → 分成返还补贴 → 劳务报酬税，
 *   与前端的收益预估、桥接侧的 `mcdev-profit` 完全同一套公式；
 * - `conversionMode === 'manual'`：沿用手动比例与自定义系数。
 *
 * 保留两位小数；非零但不足一分的小额收益保留三位，避免播报成 0.00。
 */
export function convertDiamondsToRmb(
  diamonds: number,
  options: Pick<
    BroadcastSettings,
    'diamondPerRmb' | 'applyMultiplier' | 'multiplier' | 'conversionMode'
  >,
  modules?: ModuleFlow[],
): number {
  if (!Number.isFinite(diamonds) || diamonds <= 0) return 0;

  let raw: number;
  if (options.conversionMode === 'manual') {
    raw = convertDiamondsToRmbManual(diamonds, options);
  } else {
    const summary = estimateNetRate(modules ?? activeProfitFlows.modules, diamonds);
    raw = summary.rate > 0
      ? diamonds * summary.rate
      : convertDiamondsToRmbManual(diamonds, options);
  }

  const rounded2 = round2(raw);
  if (rounded2 > 0) return rounded2;
  // 不足一分的真实收益：保留三位小数，避免显示 / 播报成 0.00
  return Math.round((raw + Number.EPSILON) * 1000) / 1000;
}

/**
 * Natural spoken number format for Chinese TTS:
 *   5.00 -> "5"
 *   1.80 -> "1.8"
 *   1.25 -> "1.25"
 *   0.003 -> "0.003"
 */
export function formatRmbForSpeech(rmb: number): string {
  if (!Number.isFinite(rmb) || rmb <= 0) return '0';
  if (Number.isInteger(rmb)) return String(rmb);
  // Trim trailing zeros cleanly
  return String(Number(rmb.toFixed(3)));
}

/**
 * UI display format for RMB amounts (2 decimals, or 3 decimals if < 0.01 and > 0).
 */
export function formatRmbForDisplay(rmb: number): string {
  if (!Number.isFinite(rmb) || rmb <= 0) return '0.00';
  if (rmb < 0.01) return rmb.toFixed(3);
  return rmb.toFixed(2);
}

/**
 * Build the human-readable broadcast summary:
 *   - Diamond mode: "叮！我的世界到账xx钻石" (where "叮！" represents the chime SFX)
 *   - RMB mode:     "叮！我的世界到账xx元"
 *   - 支付宝音效包: "支付宝到账xx元"（该音效包只有「元」尾缀，固定按人民币口径播报）
 *
 * 人民币金额按 `settings.conversionMode` 折算：默认走平台政策（到手口径），
 * 也可切换为手动比例 × 系数。`modules` 为各作品流水（钻石），用于确定补贴档位与税率。
 */
export function buildBroadcastText(
  diamonds: number,
  settings: Pick<
    BroadcastSettings,
    | 'unit'
    | 'conversionMode'
    | 'diamondPerRmb'
    | 'applyMultiplier'
    | 'multiplier'
    | 'playDingChime'
    | 'voiceId'
  >,
  modules?: ModuleFlow[],
): string {
  const safeDiamonds = Math.max(0, Math.round(diamonds));
  if (settings.voiceId === 'alipay') {
    const rmb = convertDiamondsToRmb(safeDiamonds, settings, modules);
    return `支付宝到账${formatAlipayAmountText(rmb)}元`;
  }
  const prefix = settings.playDingChime ? '叮！' : '';
  if (settings.unit === 'diamond') {
    return `${prefix}我的世界到账${safeDiamonds}钻石`;
  }
  const rmb = convertDiamondsToRmb(safeDiamonds, settings, modules);
  return `${prefix}我的世界到账${formatRmbForSpeech(rmb)}元`;
}

/**
 * Compute Beijing (UTC+8) calendar date key and NetEase realtime API UTC window:
 *   Beijing 00:00:00.000 -> prevDay T16:00:00.000Z
 *   Beijing 23:59:59.999 -> today   T15:59:59.999Z
 */
export function getBeijingDayWindow(nowMs: number = Date.now()): {
  dateKey: string;
  beginTime: string;
  endTime: string;
} {
  const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  const bjDate = new Date(nowMs + BEIJING_OFFSET_MS);
  const year = bjDate.getUTCFullYear();
  const month = String(bjDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(bjDate.getUTCDate()).padStart(2, '0');
  const dateKey = `${year}-${month}-${day}`;

  const prevBjDate = new Date(nowMs + BEIJING_OFFSET_MS - ONE_DAY_MS);
  const prevYear = prevBjDate.getUTCFullYear();
  const prevMonth = String(prevBjDate.getUTCMonth() + 1).padStart(2, '0');
  const prevDay = String(prevBjDate.getUTCDate()).padStart(2, '0');
  const prevDateKey = `${prevYear}-${prevMonth}-${prevDay}`;

  return {
    dateKey,
    beginTime: `${prevDateKey}T16:00:00.000Z`,
    endTime: `${dateKey}T15:59:59.999Z`,
  };
}

/** 北京时间下的「当前月份」，格式 YYYY-MM */
export function getBeijingMonthKey(nowMs: number = Date.now()): string {
  const bj = new Date(nowMs + 8 * 60 * 60 * 1000);
  return `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * 北京时间某个自然月的 UTC 查询窗口（`monthKey` = YYYY-MM）：
 *   该月 1 日 00:00:00.000（北京） → 上月最后一天 T16:00:00.000Z
 *   该月最后一天 23:59:59.999（北京） → 本月 1 日 T15:59:59.999Z 之前
 */
export function getBeijingMonthWindow(monthKey: string): { beginTime: string; endTime: string } {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr); // 1-12
  const startMs = Date.UTC(year, month - 1, 1) - 8 * 60 * 60 * 1000;
  const endMs = Date.UTC(year, month, 1) - 8 * 60 * 60 * 1000 - 1;

  return {
    beginTime: new Date(startMs).toISOString().replace('Z', 'Z'),
    endTime: new Date(endMs).toISOString(),
  };
}
