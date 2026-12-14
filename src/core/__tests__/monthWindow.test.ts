import { describe, expect, it } from 'vitest';
import { getBeijingMonthKey, getBeijingMonthWindow } from '../calc';

/**
 * 收益测算页按月份查流水，区间必须是「北京时间整月」对应的 UTC 窗口：
 *   月初 00:00（北京）→ 上月最后一天 16:00Z 起
 *   月末 23:59:59.999（北京）→ 本月 1 日 15:59:59.999Z 止
 */
describe('calc: 北京时间的月份窗口', () => {
  it('getBeijingMonthKey 按北京时间取年月', () => {
    // 2026-01-31T16:30:00Z = 北京 2026-02-01 00:30 → 属于 2 月
    expect(getBeijingMonthKey(Date.parse('2026-01-31T16:30:00Z'))).toBe('2026-02');
    // 2026-01-31T15:30:00Z = 北京 2026-01-31 23:30 → 还是 1 月
    expect(getBeijingMonthKey(Date.parse('2026-01-31T15:30:00Z'))).toBe('2026-01');
  });

  it('getBeijingMonthWindow 覆盖北京时间整月', () => {
    const { beginTime, endTime } = getBeijingMonthWindow('2026-02');
    expect(beginTime).toBe('2026-01-31T16:00:00.000Z');
    expect(endTime).toBe('2026-02-28T15:59:59.999Z');
    expect(Date.parse(beginTime)).toBeLessThan(Date.parse(endTime));
  });

  it('跨年与闰年 2 月都算得对', () => {
    expect(getBeijingMonthWindow('2027-01')).toEqual({
      beginTime: '2026-12-31T16:00:00.000Z',
      endTime: '2027-01-31T15:59:59.999Z',
    });
    expect(getBeijingMonthWindow('2028-02').endTime).toBe('2028-02-29T15:59:59.999Z');
    expect(getBeijingMonthWindow('2026-12').endTime).toBe('2026-12-31T15:59:59.999Z');
  });
});
