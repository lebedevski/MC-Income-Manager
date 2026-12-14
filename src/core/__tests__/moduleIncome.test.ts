import { describe, expect, it } from 'vitest';
import { calcModuleIncome, compareEstimateToActual, diamondsToYuan } from '../moduleIncome';

/**
 * 组件收益测算：本月走政策估算，历史月份用结算单折算。
 * 政策口径与 profit.ts 一致，这里只锁「折算链路」是否正确。
 */
describe('moduleIncome: 组件收益测算', () => {
  it('本月估算：1 万钻石、全站 50 万钻石', () => {
    const result = calcModuleIncome({ moduleFlow: 10_000, monthTotalFlow: 500_000 });
    const est = result.estimate;

    expect(est.faceValue).toBe(100); // 10000 / 100
    expect(est.ecoFee).toBe(30); // 30%
    expect(est.shareTier).toBeGreaterThanOrEqual(0.5);
    expect(est.net).toBeGreaterThan(0);
    expect(est.net).toBeLessThan(est.faceValue); // 到手一定小于面额
    expect(est.rate).toBeCloseTo(est.net / 100, 4);
    expect(result.actual).toBeUndefined();
  });

  it('历史月份：按结算单到手 ÷ 面额得真实到手率，再按流水占比折算', () => {
    // 整月：全站 100 万钻石（面额 ¥10000），结算单到手 ¥5000 → 到手率 50%
    const result = calcModuleIncome({
      moduleFlow: 100_000, // 该组件占 10%
      monthTotalFlow: 1_000_000,
      settlement: { income: 6000, tax: 800, techServiceFee: 150, totalUsagePrice: 50 },
    });

    const actual = result.actual;
    expect(actual).toBeDefined();
    expect(actual!.netTotal).toBe(5000); // 6000 − 800 − 150 − 50
    expect(actual!.fee).toBe(200);
    expect(actual!.effectiveRate).toBeCloseTo(0.5, 6);
    expect(actual!.moduleNet).toBe(500); // 5000 × 10%
    expect(actual!.reverseEcoFee).toBeGreaterThanOrEqual(0);
    expect(actual!.reverseEcoFee).toBeLessThanOrEqual(1);
  });

  it('结算单为 0 时不会算出 NaN', () => {
    const result = calcModuleIncome({
      moduleFlow: 0,
      monthTotalFlow: 0,
      settlement: { income: 0, tax: 0, techServiceFee: 0, totalUsagePrice: 0 },
    });
    expect(Number.isNaN(result.estimate.net)).toBe(false);
    expect(Number.isNaN(result.actual!.moduleNet)).toBe(false);
    expect(result.estimate.rate).toBe(0);
    expect(result.actual!.effectiveRate).toBe(0);
  });

  it('估算与实际对比给出方向与偏差', () => {
    const result = calcModuleIncome({
      moduleFlow: 100_000,
      monthTotalFlow: 1_000_000,
      settlement: { income: 6000, tax: 800, techServiceFee: 150, totalUsagePrice: 50 },
    });
    const compare = compareEstimateToActual(result);
    expect(compare).not.toBeNull();
    expect(compare!.diffYuan).toBeCloseTo(result.estimate.net - result.actual!.moduleNet, 2);
    expect(compare!.diffPercent).toBeCloseTo(compare!.diffYuan / result.actual!.moduleNet, 6);
  });

  it('钻石换元按 100:1 并且空值安全', () => {
    expect(diamondsToYuan(12_345)).toBeCloseTo(123.45, 2);
    expect(diamondsToYuan(0)).toBe(0);
    expect(diamondsToYuan(Number.NaN)).toBe(0);
    expect(diamondsToYuan(-5)).toBe(0);
  });
});
