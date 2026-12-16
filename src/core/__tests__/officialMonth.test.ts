import { describe, expect, it } from 'vitest';
import type { SettlementRow } from '../neteaseApi';
import { incomeTaxOf } from '../profit';
import {
  buildOfficialMonthSummary,
  calcOfficialComponentIncome,
  mergeOfficialRows,
  rdOfMaxSingleFlow,
  type OfficialMonthRow,
} from '../officialMonth';

function row(partial: Partial<OfficialMonthRow>): OfficialMonthRow {
  return {
    iid: '1',
    month: '2026-11',
    resName: '组件',
    gameName: '',
    totalDiamond: 0,
    channelIpCost: 0,
    sharableFlow: 0,
    developerShare: 0,
    incentiveIncome: 0,
    ...partial,
  };
}

describe('officialMonth: 官方月度口径', () => {
  it('Rd 按单作品最高钻石流水落档', () => {
    expect(rdOfMaxSingleFlow(0)).toBe(0.5);
    expect(rdOfMaxSingleFlow(999_999)).toBe(0.5);
    expect(rdOfMaxSingleFlow(1_000_000)).toBe(0.525);
    expect(rdOfMaxSingleFlow(9_999_999)).toBe(0.525);
    expect(rdOfMaxSingleFlow(10_000_000)).toBe(0.55);
  });

  it('生态费率 = 1 − 开发者分成 ÷ (钻石总流水 × Rd)', () => {
    // 两个组件：100 万 + 200 万钻石，最高 200 万 → Rd = 52.5%；可分成基数 70% → 分成 = 300 万 × 0.7 × 0.525
    const rows = [
      row({ iid: 'a', totalDiamond: 1_000_000, sharableFlow: 700_000, developerShare: 367_500 }),
      row({ iid: 'b', totalDiamond: 2_000_000, sharableFlow: 1_400_000, developerShare: 735_000 }),
    ];
    const summary = buildOfficialMonthSummary('2026-11', rows);
    expect(summary.totalDiamond).toBe(3_000_000);
    expect(summary.maxSingleDiamond).toBe(2_000_000);
    expect(summary.rd).toBe(0.525);
    expect(summary.developerShare).toBe(1_102_500);
    expect(summary.ecoRate).toBeCloseTo(0.3, 6);
  });

  it('同 iid 出现在多个 tab（普通 + 联机大厅）会合并', () => {
    const merged = mergeOfficialRows([
      row({ iid: 'a', totalDiamond: 100, developerShare: 50 }),
      row({ iid: 'a', totalDiamond: 300, developerShare: 150 }),
      row({ iid: 'b', totalDiamond: 200, developerShare: 100 }),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.find((r) => r.iid === 'a')?.totalDiamond).toBe(400);
  });

  it('组件分成按流水占比分摊：组件 i ≈ (组件流水 ÷ 账号总流水) × 账号开发者分成', () => {
    const rows = [
      row({ iid: 'a', totalDiamond: 1_000_000, sharableFlow: 700_000, developerShare: 367_500 }),
      row({ iid: 'b', totalDiamond: 3_000_000, sharableFlow: 2_100_000, developerShare: 1_102_500 }),
    ];
    const summary = buildOfficialMonthSummary('2026-11', rows);
    const a = calcOfficialComponentIncome({ moduleFlow: 1_000_000, summary });
    const b = calcOfficialComponentIncome({ moduleFlow: 3_000_000, summary });

    expect(a.faceValue).toBe(10_000);
    // 账号开发者分成合计 1,470,000 钻石（14700 元）按流水占比 25% / 75% 分摊
    expect(a.developerShare).toBe(3675);
    expect(b.developerShare).toBe(11025);
    expect(summary.ecoRate).toBeCloseTo(0.3, 6);
    expect(a.ecoFee).toBeCloseTo(10_000 * summary.ecoRate!, 2);
    // 未结算：个税按官方三档
    expect(a.tax).toBeCloseTo(incomeTaxOf(a.cashIncome), 2);
    expect(a.net).toBeCloseTo(a.cashIncome - a.tax, 2);
  });

  it('已结算月份：个税/技术服务费/使用费按结算单整月数字 × 流水占比', () => {
    const rows = [row({ iid: 'a', totalDiamond: 1_000_000, developerShare: 600_000 })];
    const summary = buildOfficialMonthSummary('2026-11', rows);
    const res = calcOfficialComponentIncome({
      moduleFlow: 1_000_000,
      summary,
      settlement: { income: 6000, tax: 1000, techServiceFee: 100, totalUsagePrice: 50 },
    });
    expect(res.tax).toBe(1000);
    expect(res.techServiceFee).toBe(100);
    expect(res.usageFee).toBe(50);
    expect(res.cashIncome).toBe(6000);
    expect(res.net).toBe(4850);
    expect(res.taxPercent).toBeCloseTo(1000 / 6000, 6);
  });

  it('个税官方三档', () => {
    expect(incomeTaxOf(800)).toBe(0);
    expect(incomeTaxOf(1000)).toBeCloseTo(40, 6);
    expect(incomeTaxOf(4000)).toBeCloseTo(640, 6);
    expect(incomeTaxOf(10000)).toBeCloseTo(1600, 6);
  });

  it('零数据/负值安全', () => {
    const summary = buildOfficialMonthSummary('2026-11', []);
    expect(summary.ecoRate).toBeNull();
    const res = calcOfficialComponentIncome({ moduleFlow: 0, summary });
    expect(res.faceValue).toBe(0);
    expect(res.net).toBe(0);
    expect(res.rate).toBe(0);
  });
});

// 类型兼容性自检（SettlementRow 仍是结算单接口的返回类型）
const _s: SettlementRow | null = null;
void _s;
