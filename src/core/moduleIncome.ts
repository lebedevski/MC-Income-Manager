/**
 * 单个作品收益测算：估算（平台政策）/ 实际结算（对账单反推）两套口径
 *
 * 「估算」按平台政策逐级推算：生态费 → 分成系数 → 返还补贴 → 激励 → 劳务税，
 * 只依赖该作品的当月流水与全月总流水（决定补贴档位、激励档位）。
 *
 * 「实际」用平台结算单里的真实数字：`income / tax / tech_service_fee / total_usage_price`
 * 算出整月到手，再按该作品流水占比折算到它头上；同时用结算单反推平台实际生态费率，
 * 便于判断「估算」和「实际」差在哪一环。
 */
import {
  DIAMONDS_PER_YUAN,
  estimateProfit,
  getActiveEcoFeeRate,
  incomeTaxOf,
  netFromSettlement,
  reverseEcoFeeRate,
} from './profit';

export interface SettlementNumbers {
  /** 结算单 income（元，税前） */
  income: number;
  /** 个税（元） */
  tax: number;
  /** 技术服务费（元） */
  techServiceFee: number;
  /** 资源使用费（元） */
  totalUsagePrice: number;
  /** 畅玩计划收益（元，反推费率时要扣掉） */
  playPlanIncome?: number;
}

export interface ModuleIncomeInput {
  /** 该作品当月流水（钻石） */
  moduleFlow: number;
  /** 当月总流水（钻石），用于补贴档位 / 流转激励 */
  monthTotalFlow: number;
  /** 该作品在平台结算单里的真实月份数据（可选） */
  settlement?: SettlementNumbers;
  /** 生态费率（默认取历史结算单逆推值，没有则 30%） */
  ecoFeeRate?: number;
}

export interface ModuleIncomeEstimate {
  /** 面额（元）= 流水 / 100 */
  faceValue: number;
  /** 生态费（元） */
  ecoFee: number;
  /** 分成系数（0.5 / 0.525 / 0.55） */
  shareTier: number;
  /** 返还补贴比例（0~0.5） */
  subsidyPercent: number;
  /** 开发者分成（元，扣生态费、含返还补贴） */
  developerShare: number;
  /** 作品激励（元，仅本作品那一份） */
  moduleSubsidy: number;
  /** 全站当月流水激励（元，只展示、不分摊到本组件） */
  monthFlowIncentive: number;
  /** 税收基数（元）= 分成 + 本作品激励 */
  preTax: number;
  /** 劳务报酬税（元） */
  tax: number;
  /** 到手（元） */
  net: number;
  /** 到手率（0~1，相对面额） */
  rate: number;
}

export interface ModuleIncomeActual {
  /** 整月到手（元） */
  netTotal: number;
  /** 税前收益（元，income - 畅玩计划） */
  preTax: number;
  /** 个税（元） */
  tax: number;
  /** 平台费用合计（技术服务费 + 使用费，元） */
  fee: number;
  /** 整月到手率（相对当月流水面额） */
  effectiveRate: number;
  /** 反推的平台实际生态费率（0~1；null = 数据不足） */
  reverseEcoFee: number | null;
  /** 按该作品流水占比折算后的到手（元） */
  moduleNet: number;
}

export interface ModuleIncomeResult {
  estimate: ModuleIncomeEstimate;
  actual?: ModuleIncomeActual;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function safeFlow(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * 计算单个作品的估算收益 + （可选）按真实结算单折算的收益。
 */
export function calcModuleIncome(input: ModuleIncomeInput): ModuleIncomeResult {
  const moduleFlow = safeFlow(input.moduleFlow);
  const monthTotalFlow = Math.max(safeFlow(input.monthTotalFlow), moduleFlow);
  const ecoFeeRate =
    input.ecoFeeRate !== undefined && Number.isFinite(input.ecoFeeRate)
      ? input.ecoFeeRate
      : getActiveEcoFeeRate();

  // ---- 估算：单作品 + 全月流水档位 ----
  const single = estimateProfit({
    modules: [{ name: 'module', flow: moduleFlow }],
    monthTotalFlow,
    ecoFeeRate,
  });

  const faceValue = round2(moduleFlow / DIAMONDS_PER_YUAN);
  // 注意：当月「流水激励」是全站口径的固定奖金，不按流水比例分摊给单个作品，
  // 所以这里只展示、不计入本组件的到手（否则小组件会被算出离谱的到手率）。
  const taxBase = round2(single.developerShare + single.moduleSubsidy);
  const tax = round2(incomeTaxOf(taxBase));

  const estimate: ModuleIncomeEstimate = {
    faceValue,
    ecoFee: round2((moduleFlow * ecoFeeRate) / DIAMONDS_PER_YUAN),
    shareTier: single.modules[0]?.shareTier ?? 0.5,
    subsidyPercent: single.subsidyPercent,
    developerShare: single.developerShare,
    moduleSubsidy: single.moduleSubsidy,
    monthFlowIncentive: single.flowIncentive,
    preTax: taxBase,
    tax,
    net: round2(taxBase - tax),
    rate: faceValue > 0 ? round2(((taxBase - tax) / faceValue) * 10000) / 10000 : 0,
  };

  const result: ModuleIncomeResult = { estimate };
  const settlement = input.settlement;
  if (!settlement) return result;

  // ---- 实际：整月结算单 → 到手 + 反推费率 ----
  const netTotal = round2(
    netFromSettlement({
      income: settlement.income,
      tax: settlement.tax,
      tech_service_fee: settlement.techServiceFee,
      total_usage_price: settlement.totalUsagePrice,
    }),
  );
  const preTax = round2(settlement.income - (settlement.playPlanIncome ?? 0));
  const fee = round2(settlement.techServiceFee + settlement.totalUsagePrice);

  const monthFace = monthTotalFlow / DIAMONDS_PER_YUAN;
  const effectiveRate = monthFace > 0 ? netTotal / monthFace : 0;

  // 反推费率要用「整月」的预估口径：把全月流水当成一个作品来估
  const monthEstimate = estimateProfit({
    modules: [{ name: 'month', flow: monthTotalFlow }],
    monthTotalFlow,
    ecoFeeRate,
  });
  const reverseRaw = reverseEcoFeeRate(
    {
      developerProfit: monthEstimate.developerShare * DIAMONDS_PER_YUAN,
      moduleSubsidy: monthEstimate.moduleSubsidy,
      flowIncentive: monthEstimate.flowIncentive,
      isFlowComplete: monthTotalFlow > 0,
    },
    preTax,
    ecoFeeRate,
  );
  // 反推值落在 0~1 之外说明「结算单」和「政策预估」差了一个数量级
  // （常见原因：全站当月流水没填对），此时不要甩个 -1000% 出去，直接判为无法反推。
  const reverseEcoFee =
    reverseRaw !== null && Number.isFinite(reverseRaw) && reverseRaw >= 0 && reverseRaw <= 1
      ? reverseRaw
      : null;

  const share = monthTotalFlow > 0 ? moduleFlow / monthTotalFlow : 0;

  result.actual = {
    netTotal,
    preTax,
    tax: round2(settlement.tax),
    fee,
    effectiveRate,
    reverseEcoFee,
    moduleNet: round2(netTotal * share),
  };

  return result;
}

/** 估算与实际折算的差额（元）与偏差（百分比），实际不存在时返回 null */
export function compareEstimateToActual(
  result: ModuleIncomeResult,
): { diffYuan: number; diffPercent: number } | null {
  if (!result.actual) return null;
  const diffYuan = round2(result.estimate.net - result.actual.moduleNet);
  const base = result.actual.moduleNet;
  const diffPercent = base > 0 ? diffYuan / base : 0;
  return { diffYuan, diffPercent };
}

/** 把「钻石」转成元面额，便于 UI 直接显示 */
export function diamondsToYuan(diamonds: number): number {
  return round2(safeFlow(diamonds) / DIAMONDS_PER_YUAN);
}
