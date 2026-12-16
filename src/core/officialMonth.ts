/**
 * 官方「数据分析 → 月度汇总」口径
 *
 * 数据来自 https://mcdev.webapp.163.com/#/dataAnalysis/dataAnalysis_summary/{pc,lobby,jgpe,jgpc}
 * 背后的接口：`data_analysis/month_detail/`（/multi/、/adv//goods/ 变体）。
 *
 * 官方折算公式（2026-01 口径）：
 *   Rd（分成比例）= 单作品最高钻石 ≥ 1000 万 → 55%；≥ 100 万 → 52.5%；否则 50%
 *   生态费率 e = 1 − 开发者分成 ÷（钻石总流水 × Rd）
 *   可分成基数 = 钻石总流水 × (1 − e)
 *   开发者分成 = 可分成基数 × Rd（单位：钻石）
 *   分成现金   = 开发者分成 ÷ 100（元）
 *   现金收益   = 分成现金 + 优惠津贴
 *   税费       = 0（≤800） / (现金收益 − 800) × 20%（800~4000） / 现金收益 × 16%（≥4000）
 *   实际收益   = 现金收益 − 税费 − 技术服务费 − 扣款
 *   组件 i 收益分成 ≈ (组件 i 钻石流水 ÷ 账号钻石总流水) × 账号开发者分成总额
 */
import { incomeTaxOf } from './profit';

export const RD_HIGH_THRESHOLD = 10_000_000; // 1000 万钻石 → 55%
export const RD_MID_THRESHOLD = 1_000_000; // 100 万钻石 → 52.5%

/** 按「单作品最高钻石」决定分成比例 Rd */
export function rdOfMaxSingleFlow(maxSingleDiamond: number): number {
  const v = Number.isFinite(maxSingleDiamond) ? maxSingleDiamond : 0;
  if (v >= RD_HIGH_THRESHOLD) return 0.55;
  if (v >= RD_MID_THRESHOLD) return 0.525;
  return 0.5;
}

/** 官方月汇总接口返回的一行（已按资源合并/规整） */
export interface OfficialMonthRow {
  iid: string;
  month: string;
  resName: string;
  gameName: string;
  /** 钻石流水 */
  totalDiamond: number;
  /** 平台生态费用（渠道及 IP 成本），钻石 */
  channelIpCost: number;
  /** 可分成流水，钻石 */
  sharableFlow: number;
  /** 开发者分成，钻石 */
  developerShare: number;
  /** 优惠津贴（如有），钻石 */
  incentiveIncome: number;
}

export interface OfficialMonthSummary {
  month: string;
  rows: OfficialMonthRow[];
  /** 账号钻石总流水 */
  totalDiamond: number;
  channelIpCost: number;
  sharableFlow: number;
  /** 账号开发者分成合计（钻石） */
  developerShare: number;
  /** 账号优惠津贴合计（钻石） */
  incentiveIncome: number;
  /** 单作品最高钻石流水 */
  maxSingleDiamond: number;
  /** 分成比例 Rd */
  rd: number;
  /** 官方口径生态费率 = 1 − 开发者分成 ÷ (钻石总流水 × Rd)；无数据为 null */
  ecoRate: number | null;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function safeNum(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return Number.isFinite(n) ? n : 0;
}

/** 把多行（可能同 iid 出现多次，如普通销售 + 联机大厅）合并成按 iid 汇总的一行 */
export function mergeOfficialRows(rows: OfficialMonthRow[]): OfficialMonthRow[] {
  const map = new Map<string, OfficialMonthRow>();
  for (const row of rows) {
    const key = row.iid || `unknown:${row.resName}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...row });
    } else {
      prev.totalDiamond += row.totalDiamond;
      prev.channelIpCost += row.channelIpCost;
      prev.sharableFlow += row.sharableFlow;
      prev.developerShare += row.developerShare;
      prev.incentiveIncome += row.incentiveIncome;
      if (!prev.resName && row.resName) prev.resName = row.resName;
      if (!prev.gameName && row.gameName) prev.gameName = row.gameName;
    }
  }
  return Array.from(map.values());
}

/** 汇总整个账号当月数据 */
export function buildOfficialMonthSummary(
  month: string,
  rawRows: OfficialMonthRow[],
): OfficialMonthSummary {
  const rows = mergeOfficialRows(rawRows);
  let totalDiamond = 0;
  let channelIpCost = 0;
  let sharableFlow = 0;
  let developerShare = 0;
  let incentiveIncome = 0;
  let maxSingleDiamond = 0;
  for (const r of rows) {
    totalDiamond += r.totalDiamond;
    channelIpCost += r.channelIpCost;
    sharableFlow += r.sharableFlow;
    developerShare += r.developerShare;
    incentiveIncome += r.incentiveIncome;
    if (r.totalDiamond > maxSingleDiamond) maxSingleDiamond = r.totalDiamond;
  }
  const rd = rdOfMaxSingleFlow(maxSingleDiamond);
  let ecoRate: number | null = null;
  // 月度汇总接口只有总流水，分成字段通常为 0，拿不到分成时不要瞎算成 100%
  if (totalDiamond > 0 && rd > 0 && developerShare > 0) {
    const rawEco = 1 - developerShare / (totalDiamond * rd);
    if (Number.isFinite(rawEco) && rawEco >= 0 && rawEco <= 0.9) ecoRate = rawEco;
  }
  return {
    month,
    rows,
    totalDiamond,
    channelIpCost,
    sharableFlow,
    developerShare,
    incentiveIncome,
    maxSingleDiamond,
    rd,
    ecoRate,
  };
}

/** 结算单（整月）里用于组件级折算的数字，单位：元 */
export interface OfficialSettlementFees {
  income: number;
  tax: number;
  techServiceFee: number;
  totalUsagePrice: number;
  playPlanIncome?: number;
}

/** 组件级到手明细（官方口径 + 可选的结算单费用） */
export interface OfficialComponentIncome {
  /** 流水面额（元） */
  faceValue: number;
  /** 生态费率 */
  ecoRate: number;
  /** 生态费（元） */
  ecoFee: number;
  /** 分成比例 Rd */
  rd: number;
  /** 开发者分成（元） */
  developerShare: number;
  /** 优惠津贴（元） */
  incentive: number;
  /** 现金收益（元）= 开发者分成 + 优惠津贴 */
  cashIncome: number;
  /** 个人所得税（元） */
  tax: number;
  /** 个税 / 现金收益 */
  taxPercent: number;
  /** 技术服务费（元） */
  techServiceFee: number;
  /** 资源使用费 / 扣款（元） */
  usageFee: number;
  /** 实际到手（元） */
  net: number;
  /** 到手率（相对面额） */
  rate: number;
}

export interface OfficialComponentInput {
  /** 组件当月钻石流水 */
  moduleFlow: number;
  /** 账号当月官方汇总 */
  summary: OfficialMonthSummary;
  /** 已结算月份的整月结算单数字（元）；未结算不传 */
  settlement?: OfficialSettlementFees;
  /** 汇总里拿不到 ecoRate 时的兜底生态费率（默认 0.3） */
  fallbackEcoRate?: number;
}

/** 按官方公式算某个组件当月到手 */
export function calcOfficialComponentIncome(input: OfficialComponentInput): OfficialComponentIncome {
  const summary = input.summary;
  const total = summary.totalDiamond;
  const flow = Math.max(0, Number.isFinite(input.moduleFlow) ? input.moduleFlow : 0);
  const share = total > 0 ? Math.min(1, flow / total) : 0;
  const ecoRate =
    summary.ecoRate !== null && Number.isFinite(summary.ecoRate)
      ? summary.ecoRate
      : Math.max(0, Math.min(1, input.fallbackEcoRate ?? 0.3));

  const faceValue = round2(flow / 100);
  const ecoFee = round2((flow * ecoRate) / 100);
  const developerShare = round2((summary.developerShare * share) / 100);
  const incentive = round2((summary.incentiveIncome * share) / 100);
  const cashIncome = round2(developerShare + incentive);

  let tax: number;
  let techServiceFee: number;
  let usageFee: number;
  if (input.settlement) {
    tax = round2(input.settlement.tax * share);
    techServiceFee = round2(input.settlement.techServiceFee * share);
    usageFee = round2(input.settlement.totalUsagePrice * share);
  } else {
    tax = round2(incomeTaxOf(cashIncome));
    techServiceFee = 0;
    usageFee = 0;
  }

  const net = round2(Math.max(0, cashIncome - tax - techServiceFee - usageFee));
  return {
    faceValue,
    ecoRate,
    ecoFee,
    rd: summary.rd,
    developerShare,
    incentive,
    cashIncome,
    tax,
    taxPercent: cashIncome > 0 ? tax / cashIncome : 0,
    techServiceFee,
    usageFee,
    net,
    rate: faceValue > 0 ? Math.round((net / faceValue) * 10000) / 10000 : 0,
  };
}

/** 从接口行里宽松地取数字字段 */
export function pickOfficialNumber(row: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) return safeNum(row[key]);
  }
  return 0;
}
