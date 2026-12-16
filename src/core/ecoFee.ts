/**
 * 生态费率的历史逆推（2026-01 起的结算单）
 *
 * 平台政策页面写的是「生态费 30%」，但真实结算单里的生态费并不总是这个数。
 * 这里拿历史月份的结算单 + 当月流水，反推出每个月的真实生态费率，
 * 再按流水加权平均，作为「当前生态费率」使用（没有历史数据时回退 30%）。
 *
 * 单月反推公式（见 profit.ts reverseEcoFeeRate）：
 *   生态费率 = 1 − (结算单税前收益 − 固定激励) ÷ (流水 × 有效分成系数)
 *
 * 说明：结算单只给「全站当月总流水」，没有逐组件月流水；这里把全月总流水当成
 * 一个作品去套分成/补贴档位，属于近似。作品激励/流水激励也按单一档位估，
 * 对最终费率的影响是百分点级别，不影响「大致抽出多少」的判断。
 */
import {
  DIAMONDS_PER_YUAN,
  ECO_FEE_RATE,
  estimateProfit,
  reverseEcoFeeRate,
} from './profit';
import type { SettlementRow } from './neteaseApi';

/** 只看 2026-01 及以后的结算记录 */
export const ECO_FEE_HISTORY_SINCE = '2026-01';

export interface EcoFeeSingleMonth {
  month: string;
  /** 结算单税前收益（元） */
  actualPreTax: number;
  /** 当月总流水（钻石） */
  flow: number;
  /** 逆推出的生态费率（无效为 null） */
  rate: number | null;
}

export interface EcoFeeDerivation {
  /** 生效的生态费率（0~1），无历史数据时为 30% */
  rate: number;
  /** 参与逆推的月份（从早到晚） */
  months: string[];
  /** 逐月明细（便于 UI 展示/核对） */
  samples: EcoFeeSingleMonth[];
  /** 是否用了历史结算单逆推 */
  fromHistory: boolean;
}

/** 逆推单个月份的生态费率；数据不完整/结果离谱时返回 null */
export function deriveEcoFeeRateForMonth(row: SettlementRow): EcoFeeSingleMonth {
  const flow = Number(row.totalDiamond) || 0;
  const actualPreTax = (Number(row.income) || 0) - (Number(row.playPlanIncome) || 0);
  const base: EcoFeeSingleMonth = { month: row.month, actualPreTax, flow, rate: null };

  if (flow <= 0) return base;

  // 官方结算单直接给了 开发者分成(钻石) / 可分成流水(钻石) / 钻石总流水：
  //   Rd = 开发者分成 ÷ 可分成流水
  //   e  = 1 − 开发者分成 ÷ (钻石总流水 × Rd)  = 1 − 可分成流水 ÷ 钻石总流水
  const devShare = Number(row.developerShare) || 0;
  const sharable = Number(row.sharableFlow) || 0;
  if (devShare > 0 && sharable > 0) {
    const rd = devShare / sharable; // 正常是 0.5 / 0.525 / 0.55
    if (rd > 0.3 && rd <= 0.7) {
      const e = 1 - devShare / (flow * rd);
      if (Number.isFinite(e) && e >= 0 && e <= 0.9) {
        return { ...base, rate: e };
      }
    }
  }

  // 没有分成字段（旧月份 / 字段为空）时回退到按政策公式逆推
  if (actualPreTax <= 0) return base;

  const est = estimateProfit({
    modules: [{ name: row.month, flow }],
    monthTotalFlow: flow,
    ecoFeeRate: ECO_FEE_RATE,
  });

  const rate = reverseEcoFeeRate(
    {
      developerProfit: est.developerShare * DIAMONDS_PER_YUAN,
      moduleSubsidy: est.moduleSubsidy,
      flowIncentive: est.flowIncentive,
      isFlowComplete: true,
    },
    actualPreTax,
    ECO_FEE_RATE,
  );

  // 合理区间：0 ~ 90%（生态费不可能为负，也不至于高到九成以上）
  if (rate === null || rate < 0 || rate > 0.9) return base;
  return { ...base, rate };
}

/** 从结算单列表逆推全套历史生态费率（按流水加权平均） */
export function deriveEcoFeeRate(rows: SettlementRow[]): EcoFeeDerivation {
  const samples = rows
    .filter((r) => r.month >= ECO_FEE_HISTORY_SINCE)
    .map(deriveEcoFeeRateForMonth)
    .sort((a, b) => (a.month < b.month ? -1 : 1));

  const valid = samples.filter(
    (s): s is EcoFeeSingleMonth & { rate: number } => s.rate !== null && s.rate >= 0,
  );

  if (valid.length === 0) {
    return { rate: ECO_FEE_RATE, months: [], samples, fromHistory: false };
  }

  const totalWeight = valid.reduce((sum, s) => sum + s.flow, 0);
  const weighted =
    totalWeight > 0
      ? valid.reduce((sum, s) => sum + s.rate * s.flow, 0) / totalWeight
      : valid.reduce((sum, s) => sum + s.rate, 0) / valid.length;

  return {
    rate: Math.round(weighted * 10000) / 10000,
    months: valid.map((s) => s.month),
    samples,
    fromHistory: true,
  };
}
