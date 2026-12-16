import { describe, expect, it } from 'vitest';
import type { SettlementRow } from '../neteaseApi';
import {
  buildSettlementStatus,
  describeSettlementStatus,
  isInSettlementWindow,
  isPendingRow,
  nextSettlementDate,
  settlementNoticeKey,
  SETTLEMENT_DAY_OF_MONTH,
} from '../settlement';

function row(partial: Partial<SettlementRow>): SettlementRow {
  return {
    id: 'x',
    month: '2026-10',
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

describe('settlement: 结算单状态判定', () => {
  it('init 且有可结算金额才算「可结算」', () => {
    expect(isPendingRow(row({ status: 'init', availableIncome: 120.5 }))).toBe(true);
    expect(isPendingRow(row({ status: 'init', availableIncome: 0 }))).toBe(false);
    expect(isPendingRow(row({ status: 'applying', availableIncome: 120.5 }))).toBe(false);
    expect(isPendingRow(row({ status: 'pay_success', availableIncome: 120.5 }))).toBe(false);
  });

  it('聚合成可结算月份与合计金额', () => {
    const status = buildSettlementStatus(
      [
        row({ id: 'a', month: '2026-10', status: 'init', availableIncome: 100.1 }),
        row({ id: 'b', month: '2026-09', status: 'init', availableIncome: 200.2 }),
        row({ id: 'c', month: '2026-08', status: 'pay_success', availableIncome: 0 }),
      ],
      1000,
    );
    expect(status.available).toBe(true);
    expect(status.months).toEqual(['2026-09', '2026-10']);
    expect(status.totalAvailable).toBe(300.3);
    expect(status.checkedAt).toBe(1000);
    expect(settlementNoticeKey(status)).toBe('2026-09,2026-10');
  });

  it('没有待结算月份时不可结算', () => {
    const status = buildSettlementStatus([
      row({ month: '2026-10', status: 'pay_success', availableIncome: 0 }),
      row({ month: '2026-09', status: 'applying', availableIncome: 88 }),
    ]);
    expect(status.available).toBe(false);
    expect(status.months).toEqual([]);
    expect(settlementNoticeKey(status)).toBe('');
  });

  it('状态码映射为中文', () => {
    expect(describeSettlementStatus('init')).toBe('待结算');
    expect(describeSettlementStatus('applying')).toBe('结算中');
    expect(describeSettlementStatus('pay_success')).toBe('已打款');
    expect(describeSettlementStatus('need_modify')).toBe('结算信息待更正');
    expect(describeSettlementStatus('???')).toBe('未知状态');
  });
});

describe('settlement: 每月 10 日开放（周末顺延）', () => {
  // 北京时间 2026-10-01 12:00（10 月 10 日是周六）
  const oct1 = Date.UTC(2026, 9, 1, 4, 0, 0);

  it('10 日落在周六时顺延到周一', () => {
    const next = nextSettlementDate(oct1);
    expect(SETTLEMENT_DAY_OF_MONTH).toBe(10);
    expect(next.dateKey).toBe('2026-10-12');
    expect(next.daysLeft).toBe(11);
  });

  it('10 日落在工作日时不顺延', () => {
    // 北京时间 2026-09-01（9 月 10 日是周四）
    const next = nextSettlementDate(Date.UTC(2026, 8, 1, 4, 0, 0));
    expect(next.dateKey).toBe('2026-09-10');
  });

  it('过了本月开放日就指向下个月', () => {
    // 北京时间 2026-10-20
    const next = nextSettlementDate(Date.UTC(2026, 9, 20, 4, 0, 0));
    expect(next.dateKey.startsWith('2026-11-')).toBe(true);
  });

  it('推算出的日期永远落在周一到周五', () => {
    for (let month = 0; month < 12; month += 1) {
      const next = nextSettlementDate(Date.UTC(2026, month, 1, 4, 0, 0));
      const [y, m, d] = next.dateKey.split('-').map(Number);
      const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      expect(weekday).toBeGreaterThanOrEqual(1);
      expect(weekday).toBeLessThanOrEqual(5);
      expect([10, 11, 12]).toContain(d);
    }
  });

  it('结算窗口为每月 8~20 日', () => {
    expect(isInSettlementWindow(Date.UTC(2026, 9, 7, 4, 0, 0))).toBe(false);
    expect(isInSettlementWindow(Date.UTC(2026, 9, 8, 4, 0, 0))).toBe(true);
    expect(isInSettlementWindow(Date.UTC(2026, 9, 15, 4, 0, 0))).toBe(true);
    expect(isInSettlementWindow(Date.UTC(2026, 9, 21, 4, 0, 0))).toBe(false);
  });
});
