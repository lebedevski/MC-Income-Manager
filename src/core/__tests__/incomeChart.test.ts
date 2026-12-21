import { describe, expect, it } from 'vitest';
import {
  beijingDateKey,
  chartSeriesForRange,
  recordChartDay,
  recordIntradaySample,
  emptyChartCache,
  type ChartDayPoint,
} from '../incomeChart';

function p(date: string, diamonds: number, downloads = 0, active = 0): ChartDayPoint {
  return { date, diamonds, downloads, active };
}

describe('incomeChart 每日缓存聚合', () => {
  const nowMs = Date.UTC(2026, 11, 21, 5); // 北京时间 2026-12-21 13:00

  it('beijingDateKey 按北京时间切日', () => {
    expect(beijingDateKey(nowMs)).toBe('2026-12-21');
    expect(beijingDateKey(Date.UTC(2026, 11, 20, 16))).toBe('2026-12-21');
    expect(beijingDateKey(Date.UTC(2026, 11, 20, 15, 59))).toBe('2026-12-20');
  });

  it('日：近 30 天每日点（销售额 = 钻石 ÷ 100）', () => {
    const days: Record<string, ChartDayPoint> = {
      '2026-12-20': p('2026-12-20', 120000, 8, 90),
      '2026-12-21': p('2026-12-21', 50000, 3, 70),
      '2026-11-01': p('2026-11-01', 999900), // 超出 30 天，不显示
    };
    const s = chartSeriesForRange(days, 'day', nowMs);
    expect(s.map((x) => x.label)).toEqual(['12-20', '12-21']);
    expect(s[0].diamonds).toBe(1200);
    expect(s[1].diamonds).toBe(500);
  });

  it('周：按周一聚合，销售额/下载求和、活跃取平均', () => {
    const days: Record<string, ChartDayPoint> = {
      '2026-12-16': p('2026-12-16', 10000, 10, 50),
      '2026-12-17': p('2026-12-17', 20000, 20, 100), // 同一周
      '2026-12-21': p('2026-12-21', 30000, 30, 150), // 下一周
    };
    const s = chartSeriesForRange(days, 'week', nowMs);
    expect(s.length).toBe(2);
    expect(s[0].label).toBe('12-14');
    expect(s[0].diamonds).toBe(300); // (100+200) 元
    expect(s[0].downloads).toBe(30);
    expect(s[0].active).toBe(75);
    expect(s[1].diamonds).toBe(300);
    expect(s[1].active).toBe(150);
  });

  it('月：按月聚合', () => {
    const days: Record<string, ChartDayPoint> = {
      '2026-11-30': p('2026-11-30', 50000, 5, 80),
      '2026-12-01': p('2026-12-01', 10000, 1, 20),
      '2026-12-21': p('2026-12-21', 20000, 2, 40),
    };
    const s = chartSeriesForRange(days, 'month', nowMs);
    expect(s.map((x) => x.label)).toEqual(['11月', '12月']);
    expect(s[0].diamonds).toBe(500);
    expect(s[1].diamonds).toBe(300);
    expect(s[1].active).toBe(30);
  });

  it('recordChartDay 更新今天的实时累计', () => {
    let c = recordChartDay(emptyChartCache(), '2026-12-21', { diamonds: 5000 });
    c = recordChartDay(c, '2026-12-21', { diamonds: 8000 });
    expect(c.days['2026-12-21'].diamonds).toBe(8000);
    expect(c.days['2026-12-21'].downloads).toBe(0);
  });
});

describe('incomeChart 时视图（今日分时）', () => {
  const nowMs = Date.UTC(2026, 11, 21, 5); // 北京 13:00

  it('记录轮询样本并按北京时间显示 HH:MM', () => {
    let c = emptyChartCache();
    c = recordIntradaySample(c, '2026-12-21', Date.UTC(2026, 11, 21, 1, 0), 1000);
    c = recordIntradaySample(c, '2026-12-21', Date.UTC(2026, 11, 21, 1, 5), 1500);
    const s = chartSeriesForRange({}, 'hour', nowMs, c.intraday);
    expect(s.length).toBe(2);
    expect(s[0].label).toBe('09:00');
    expect(s[1].label).toBe('09:05');
    expect(s[1].diamonds).toBe(15);
  });

  it('跨天会重置样本', () => {
    let c = recordIntradaySample(emptyChartCache(), '2026-12-20', Date.UTC(2026, 11, 20, 1, 0), 1000);
    c = recordIntradaySample(c, '2026-12-21', Date.UTC(2026, 11, 21, 1, 0), 200);
    expect(c.intraday?.date).toBe('2026-12-21');
    expect(c.intraday?.samples.length).toBe(1);
  });
});