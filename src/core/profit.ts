/**
 * MC 开发者平台收益折算：税收 / 抽成（生态费）/ 分成 / 激励
 *
 * 来源：对 BitterLemonn/MCDevManager（Kotlin）里 ProfitUtils.kt 等文件的逐条移植 + 整理，
 * 与桥接侧 `qq-bridge/src/mcdev-profit.ts` 保持同一口径。
 * 原库是「按平台政策正向预估」，再用出账后的结算单「反推真实生态费率」；这里保留同样的口径，
 * 但把单位、边界、命名都写清楚，便于在别处复用。
 *
 * ## 单位约定（照抄原库，别混）
 * - 流水 / 钻石 / 分：**钻石**。1 元 = 100 钻石。
 * - 金额：**元**（`developerShare`、`tax`、`net` 等都是元）。
 * - 折算函数内部按钻石算完再 `/100` 换成元。
 *
 * ## 计算顺序（一步都不能省）
 * 1. 生态费：`ECO_FEE_RATE = 30%`，预估口径「流水先扣 30%」；
 * 2. 分成系数：按**单个作品**流水分档 50% / 52.5% / 55%；
 * 3. 分成返还补贴：按**当月总流水**阶梯 50% / 30% / 20% / 10% / 0%
 *    （platform 把它那部分分成按比例返给开发者，所以是
 *     `分成系数 + (1 − 分成系数) × 补贴比例`）；
 * 4. 激励：作品级（按单作品流水落档，**每档最多 3 个**）+ 当月流水级（200 / 1000 元）；
 * 5. 税：劳务报酬口径（<800 免征；800~4000 按 (收入−800)×20%；≥4000 一刀切 16%）；
 * 6. 出账后的真实口径：`income − tax − tech_service_fee − total_usage_price`。
 *
 * ## 一个必须知道的坑
 * 绿宝石计价的旧模组，接口会把销售按钻石面额折算返回，与真实结算差很多；
 * 计入会把预估和反推费率整体抬高数倍。所以本模块要求把这类流水单独传
 * `emeraldModules`，只做展示、不参与任何计算（对应原库的 `emeraldModDiamonds`）。
 */

/** 生态费（平台抽成）的预估基准：流水先扣 30%。 */
export const ECO_FEE_RATE = 0.3;

/**
 * 当前生效的生态费率。
 * 默认 30%，但如果能从历史结算单（2026-01 起）逆推出真实值，就改用逆推值。
 * 由 `setActiveEcoFeeRate()` 写入，所有预估（设置页试算、监听到手率、收益测算）共用。
 */
let activeEcoFeeRate: number | null = null;

/** 设置当前生态费率（null = 回退到 30% 基准） */
export function setActiveEcoFeeRate(rate: number | null): void {
  if (rate === null || !Number.isFinite(rate)) {
    activeEcoFeeRate = null;
    return;
  }
  activeEcoFeeRate = Math.min(Math.max(rate, 0), 1);
}

/** 读当前生态费率（没有逆推值时就是 30%） */
export function getActiveEcoFeeRate(): number {
  return activeEcoFeeRate === null ? ECO_FEE_RATE : activeEcoFeeRate;
}

/** 每档作品激励最多几个作品（多出来的降档拿钱，原库口述为"每级最多 3 个"）。 */
export const MAX_MODULES_PER_LEVEL = 3;

/** 钻石 → 元的换算比例。 */
export const DIAMONDS_PER_YUAN = 100;

/** 单作品流水 → 分成系数（钻石口径）。 */
export const SHARE_TIERS: ReadonlyArray<{ below: number; share: number }> = [
  { below: 1_000_000, share: 0.5 }, // < 1 万元
  { below: 10_000_000, share: 0.525 }, // < 10 万元
  { below: Number.POSITIVE_INFINITY, share: 0.55 },
];

/** 当月总流水 → 分成返还补贴比例（钻石口径）。 */
export const SUBSIDY_LADDER: ReadonlyArray<{ below: number; percent: number }> = [
  { below: 100_000, percent: 0.5 }, // < 1000 元
  { below: 300_000, percent: 0.3 },
  { below: 500_000, percent: 0.2 },
  { below: 1_000_000, percent: 0.1 },
  { below: Number.POSITIVE_INFINITY, percent: 0 },
];

/** 作品激励档：单作品流水区间 → 金额（元）。`level` 从 1 开始，0 = 不够格。 */
export const MODULE_SUBSIDY_LEVELS: ReadonlyArray<{ level: number; below: number; amount: number }> = [
  { level: 1, below: 500_000, amount: 100 }, // 10 万~50 万钻石
  { level: 2, below: 1_000_000, amount: 500 },
  { level: 3, below: 3_000_000, amount: 1000 },
  { level: 4, below: 5_000_000, amount: 3000 },
  { level: 5, below: 50_000_000, amount: 5000 },
];

/** 当月流水激励：总流水 → 奖金（元）。 */
export const FLOW_INCENTIVE: ReadonlyArray<{ below: number; amount: number }> = [
  { below: 1_000_000, amount: 0 },
  { below: 5_000_000, amount: 200 },
  { below: 10_000_000, amount: 1000 },
  { below: Number.POSITIVE_INFINITY, amount: 0 },
];

/** 一个作品的当月流水。 */
export interface ModuleFlow {
  /** 作品名（只用于展示与结算单对账）。 */
  name: string;
  /** 当月流水，单位：钻石。 */
  flow: number;
}

/** 预估输入。 */
export interface EstimateInput {
  /** 参与计算的作品流水（钻石定价的模组）。 */
  modules: ModuleFlow[];
  /** 绿宝石计价的旧模组：仅展示，不参与计算（见文件头「坑」）。 */
  emeraldModules?: ModuleFlow[];
  /** 覆盖「当月总流水」（默认 = modules 之和，不含绿宝石）。 */
  monthTotalFlow?: number;
  /** 覆盖生态费率（默认 0.3；用于对比"如果费率是 20%"这类假设）。 */
  ecoFeeRate?: number;
}

/** 单个作品的计算明细。 */
export interface ModuleBreakdown {
  name: string;
  flow: number;
  /** 分成系数（0.5 / 0.525 / 0.55）。 */
  shareTier: number;
  /** 扣生态费后的开发者分成（元）。 */
  developerShare: number;
  /** 分到的作品激励档位（0 = 没到档）。 */
  subsidyLevel: number;
  /** 作品激励金额（元）。 */
  subsidyAmount: number;
  /** 分成 + 激励（元）。 */
  totalIncome: number;
}

/** 预估结果。 */
export interface EstimateResult {
  /** 参与计算的总流水（钻石）。 */
  totalFlow: number;
  /** 未参与计算的绿宝石流水（钻石，仅展示）。 */
  emeraldFlowExcluded: number;
  /** 实际使用的生态费率。 */
  ecoFeeRate: number;
  /** 生态费金额（钻石）。 */
  ecoFeeAmount: number;
  /** 分成返还补贴比例（0~0.5）。 */
  subsidyPercent: number;
  /** 开发者分成合计（元，扣生态费、未加激励）。 */
  developerShare: number;
  /** 作品激励合计（元）。 */
  moduleSubsidy: number;
  /** 当月流水激励（元）。 */
  flowIncentive: number;
  /** 税前合计（元）= 分成 + 两类激励。 */
  totalBeforeTax: number;
  /** 税（元，劳务报酬口径）。 */
  tax: number;
  /** 到手（元）。 */
  net: number;
  /** 综合扣减率（税 / 税前），用于和历史结算单对比。 */
  effectiveTaxRate: number;
  /** 每个作品的明细。 */
  modules: ModuleBreakdown[];
}

/** 平台结算单里我们用得到的字段（与接口同名，字符串数字要自己转）。 */
export interface SettlementRow {
  income: number | string;
  tax?: number | string;
  tech_service_fee?: number | string;
  total_usage_price?: number | string;
  play_plan_income?: number | string;
}

/** 反推生态费率所需的预估快照。 */
export interface ReverseInput {
  /** 预估开发者分成合计（钻石，未加激励）。 */
  developerProfit: number;
  /** 各作品激励合计（元）。 */
  moduleSubsidy: number;
  /** 当月流水激励（元）。 */
  flowIncentive: number;
  /** 流水是否完整；不完整时反推会系统性偏低，直接拒绝。 */
  isFlowComplete: boolean;
}

function num(value: number | string | undefined | null): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return Number.isFinite(n) ? n : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 单作品流水 → 分成系数。 */
export function shareTierOf(flow: number): number {
  const f = Math.max(0, num(flow));
  for (const tier of SHARE_TIERS) {
    if (f < tier.below) return tier.share;
  }
  return 0.55;
}

/** 当月总流水 → 分成返还补贴比例。 */
export function subsidyPercentOf(monthFlow: number): number {
  const f = Math.max(0, num(monthFlow));
  for (const step of SUBSIDY_LADDER) {
    if (f < step.below) return step.percent;
  }
  return 0;
}

/**
 * 单作品开发者分成（钻石）：
 * `流水 × (1 − 生态费率) × (分成系数 + (1 − 分成系数) × 补贴比例)`
 */
export function developerShareDiamonds(
  flow: number,
  subsidyPercent: number,
  ecoFeeRate: number = getActiveEcoFeeRate(),
): number {
  const f = Math.max(0, num(flow));
  if (f === 0) return 0;
  const eco = Math.min(Math.max(num(ecoFeeRate), 0), 1);
  const share = shareTierOf(f);
  const subsidy = Math.min(Math.max(num(subsidyPercent), 0), 1);
  return f * (1 - eco) * (share + (1 - share) * subsidy);
}

/** 单作品流水 → 激励档位（0 = 不够格，1~5）。 */
export function moduleSubsidyLevelOf(flow: number): number {
  const f = Math.max(0, num(flow));
  if (f < 100_000) return 0;
  for (const level of MODULE_SUBSIDY_LEVELS) {
    if (f < level.below) return level.level;
  }
  return 0; // 超过最高档（>= 5000 万钻石）按原库口径不给激励
}

/** 档位 → 金额（元）。 */
export function moduleSubsidyAmountOf(level: number): number {
  const hit = MODULE_SUBSIDY_LEVELS.find((x) => x.level === level);
  return hit ? hit.amount : 0;
}

/**
 * 当月流水激励（元）。注意 >= 1000 万钻石这一档原库是 **0**（不是递增），照抄。
 */
export function flowIncentiveOf(monthFlow: number): number {
  const f = Math.max(0, num(monthFlow));
  for (const step of FLOW_INCENTIVE) {
    if (f < step.below) return step.amount;
  }
  return 0;
}

/**
 * 作品激励分配：流水从高到低落档，同一档最多 3 个作品，占满了就降一档。
 * @returns 每个作品（按输入顺序）的档位与金额
 */
export function allocateModuleSubsidy(
  modules: ModuleFlow[],
): Array<{ level: number; amount: number }> {
  const order = modules
    .map((m, index) => ({ index, flow: Math.max(0, num(m.flow)) }))
    .sort((a, b) => b.flow - a.flow || a.index - b.index);
  const used = new Map<number, number>();
  const result: Array<{ level: number; amount: number }> = modules.map(() => ({
    level: 0,
    amount: 0,
  }));
  for (const item of order) {
    let level = moduleSubsidyLevelOf(item.flow);
    while (level > 0 && (used.get(level) ?? 0) >= MAX_MODULES_PER_LEVEL) level -= 1;
    if (level > 0) used.set(level, (used.get(level) ?? 0) + 1);
    result[item.index] = { level, amount: moduleSubsidyAmountOf(level) };
  }
  return result;
}

/** 抽成 / 税收口径版本（口径有调整就改这个日期） */
export const TAX_POLICY_VERSION = '2026-01';

/** 高额档位的预估税率：现金收益 × 80% × 20% = 16% */
export const INCOME_TAX_RATE = 0.16;

/**
 * 劳务报酬个人所得税（预估用；出账后以结算单 `tax` 为准）。
 *
 * 官方口径（2026-01）：
 * - 现金收益 ≤ 800：0
 * - 800 < 现金收益 < 4000：(现金收益 − 800) × 20%
 * - 现金收益 ≥ 4000：现金收益 × 80% × 20% = 16%
 */
export function incomeTaxOf(preTaxYuan: number): number {
  const p = Math.max(0, num(preTaxYuan));
  if (p <= 800) return 0;
  if (p < 4000) return (p - 800) * 0.2;
  return p * 0.8 * 0.2;
}

/** 结算单到手：income − tax − 技术服务费 − 使用费。 */
export function netFromSettlement(row: SettlementRow): number {
  return num(row.income) - num(row.tax) - num(row.tech_service_fee) - num(row.total_usage_price);
}

/** 结算单用于反推的"税前收益"：扣掉畅玩计划收益（那部分与生态费无关）。 */
export function reverseInputIncome(row: SettlementRow): number {
  return num(row.income) - num(row.play_plan_income);
}

/**
 * 由「预估 + 结算单实际税前收益」反推真实生态费率。
 * 公式：`1 − (实际税前 − 固定激励) ÷ (预估分成 ÷ (1 − 0.3))`
 *
 * @returns 0~1 之间为有效；流水不完整、或没有分成基数时返回 null
 */
export function reverseEcoFeeRate(
  input: ReverseInput,
  actualPreTaxYuan: number,
  estimateEcoFeeRate: number = ECO_FEE_RATE,
): number | null {
  if (!input.isFlowComplete) return null;
  const devYuan = num(input.developerProfit) / DIAMONDS_PER_YUAN;
  if (devYuan <= 0) return null;
  // 预估时用的费率要一并带进来，否则「还原成未扣生态费的基数」这一步会算歪
  const baseRate = Math.min(Math.max(num(estimateEcoFeeRate), 0), 0.99);
  const shareWithoutFee = devYuan / (1 - baseRate);
  const fixedSubsidy = num(input.moduleSubsidy) + num(input.flowIncentive);
  const rate = 1 - (num(actualPreTaxYuan) - fixedSubsidy) / shareWithoutFee;
  if (!Number.isFinite(rate)) return null;
  return rate;
}

/** 主入口：按平台政策预估某个月的收益（钻石流水进，元出）。 */
export function estimateProfit(input: EstimateInput): EstimateResult {
  const ecoFeeRate = input.ecoFeeRate === undefined ? getActiveEcoFeeRate() : num(input.ecoFeeRate);
  const modules = (input.modules ?? []).map((m) => ({
    name: String(m.name ?? ''),
    flow: Math.max(0, num(m.flow)),
  }));
  const emerald = (input.emeraldModules ?? []).reduce(
    (sum, m) => sum + Math.max(0, num(m.flow)),
    0,
  );
  const totalFlow =
    num(input.monthTotalFlow) > 0
      ? num(input.monthTotalFlow)
      : modules.reduce((sum, m) => sum + m.flow, 0);

  const subsidyPercent = subsidyPercentOf(totalFlow);
  const subsidyPlan = allocateModuleSubsidy(modules);

  const breakdown: ModuleBreakdown[] = modules.map((m, index) => {
    const devDiamonds = developerShareDiamonds(m.flow, subsidyPercent, ecoFeeRate);
    const devYuan = devDiamonds / DIAMONDS_PER_YUAN;
    const plan = subsidyPlan[index];
    return {
      name: m.name,
      flow: m.flow,
      shareTier: shareTierOf(m.flow),
      developerShare: round2(devYuan),
      subsidyLevel: plan.level,
      subsidyAmount: plan.amount,
      totalIncome: round2(devYuan + plan.amount),
    };
  });

  // 逐项已四舍五入到分，这里按"显示的金额"加总，好处是报告里各条加起来正好等于合计。
  const developerShareYuan = round2(breakdown.reduce((sum, x) => sum + x.developerShare, 0));
  const moduleSubsidy = breakdown.reduce((sum, x) => sum + x.subsidyAmount, 0);
  const flowIncentive = flowIncentiveOf(totalFlow);
  const totalBeforeTax = round2(developerShareYuan + moduleSubsidy + flowIncentive);
  const tax = round2(incomeTaxOf(totalBeforeTax));
  const net = round2(totalBeforeTax - tax);

  return {
    totalFlow,
    emeraldFlowExcluded: emerald,
    ecoFeeRate,
    ecoFeeAmount: round2(totalFlow * Math.min(Math.max(ecoFeeRate, 0), 1)),
    subsidyPercent,
    developerShare: developerShareYuan,
    moduleSubsidy,
    flowIncentive,
    totalBeforeTax,
    tax,
    net,
    effectiveTaxRate: totalBeforeTax > 0 ? round2((tax / totalBeforeTax) * 10000) / 10000 : 0,
    modules: breakdown,
  };
}
