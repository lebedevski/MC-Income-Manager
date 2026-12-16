import { describe, expect, it } from 'vitest';
import { deriveEcoFeeRate, deriveEcoFeeRateForMonth, ECO_FEE_HISTORY_SINCE } from '../ecoFee';
import type { SettlementRow } from '../neteaseApi';

function row(partial: Partial<SettlementRow>): SettlementRow {
  return {
    id: 'r',
    month: '2026-03',
    income: 0,
    availableIncome: 0,
    status: 'pay_success',
    platform: 'pe',
    opTime: '',
    totalDiamond: 0,
    tax: 0,
    techServiceFee: 0,
    totalUsagePrice: 0,
    playPlanIncome: 0,
    developerShare: 0,
    sharableFlow: 0,
    channelIpCost: 0,
    incentiveIncome: 0,
    ...partial,
  };
}

describe('ecoFee: 从历史结算单逆推生态费率', () => {
  it('只有 2026-01 及以后的结算单参与逆推', () => {
    expect(ECO_FEE_HISTORY_SINCE).toBe('2026-01');
    const old = row({ month: '2025-12', totalDiamond: 1_000_000, income: 5400 });
    const derived = deriveEcoFeeRate([old]);
    expect(derived.fromHistory).toBe(false);
    expect(derived.rate).toBe(0.3); // 无历史数据回退 30%
  });

  it('按 20% 真实生态费造出来的结算单能逆推回 20%', () => {
    // 全月流水 1,000,000 钻石：分成系数 0.525、无返还补贴；作品激励 1000 + 流水激励 200 = 1200 元
    // 若真实生态费为 20%：分成 = 1,000,000 × 0.8 × 0.525 / 100 = 4200，税前收入 = 4200 + 1200 = 5400
    const r = row({ month: '2026-03', totalDiamond: 1_000_000, income: 5400 });
    const single = deriveEcoFeeRateForMonth(r);
    expect(single.rate).toBeCloseTo(0.2, 4);

    const derived = deriveEcoFeeRate([r]);
    expect(derived.fromHistory).toBe(true);
    expect(derived.months).toEqual(['2026-03']);
    expect(derived.rate).toBeCloseTo(0.2, 3);
  });

  it('多月按流水加权平均，忽略离谱的月份', () => {
    const m1 = row({ month: '2026-01', totalDiamond: 1_000_000, income: 5400 }); // 20%
    const m2 = row({ month: '2026-02', totalDiamond: 3_000_000, income: 0 }); // 无效：没收入
    const m3 = row({ month: '2026-03', totalDiamond: 2_000_000, income: 999_999_999 }); // 离谱，被剔除

    const derived = deriveEcoFeeRate([m1, m2, m3]);
    expect(derived.months).toEqual(['2026-01']);
    expect(derived.rate).toBeCloseTo(0.2, 3);
    expect(derived.samples.length).toBe(3);
  });

  it('官方结算单字段：e = 1 − 开发者分成 ÷ (钻石总流水 × Rd)', () => {
    // Rd = developer_share / sharable_flow = 0.5；开发者分成 14151.42，钻石总流水 43600 → e = 1 − 14151.42 / 21800
    const r = row({
      month: '2026-11',
      totalDiamond: 43600,
      developerShare: 14151.42,
      sharableFlow: 28302.83,
      channelIpCost: 15297.17,
      income: 285.04,
      incentiveIncome: 143.54,
    });
    const single = deriveEcoFeeRateForMonth(r);
    expect(single.rate).not.toBeNull();
    expect(single.rate!).toBeCloseTo(1 - 14151.42 / (43600 * 0.5), 4);
    expect(single.rate!).toBeGreaterThan(0.3);
    expect(single.rate!).toBeLessThan(0.4);
  });

  it('流水或收入为 0 的月份不参与逆推', () => {
    expect(deriveEcoFeeRateForMonth(row({ totalDiamond: 0, income: 100 })).rate).toBeNull();
    expect(deriveEcoFeeRateForMonth(row({ totalDiamond: 500_000, income: 0 })).rate).toBeNull();
    expect(deriveEcoFeeRate([row({ month: '2026-02' })]).fromHistory).toBe(false);
  });
});
