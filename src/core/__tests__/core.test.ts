import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type ModIncomeSnapshot } from '../../types';
import {
  buildBroadcastText,
  clampIntervalMinutes,
  clampMultiplier,
  clearProfitFlowSnapshot,
  convertDiamondsToRmb,
  estimateNetRate,
  formatRmbForDisplay,
  formatRmbForSpeech,
  getBeijingDayWindow,
  getProfitFlowSnapshot,
} from '../calc';
import { createEmptyMonitorState, evaluatePollSnapshots } from '../monitorEngine';
import { extractSessionCookie } from '../neteaseApi';
import { buildAnnouncementTokens, numberToSpeechTokens } from '../numberSpeech';

describe('calc: 手动系数折算（conversionMode = manual）', () => {
  it('converts 100 diamonds to 1 RMB when multiplier is disabled', () => {
    const rmb = convertDiamondsToRmb(600, {
      conversionMode: 'manual',
      diamondPerRmb: 100,
      applyMultiplier: false,
      multiplier: 0.3,
    });
    expect(rmb).toBe(6);
  });

  it('applies default 0.3 multiplier after 100:1 conversion cleanly without float drift', () => {
    const rmb = convertDiamondsToRmb(600, {
      conversionMode: 'manual',
      diamondPerRmb: 100,
      applyMultiplier: true,
      multiplier: 0.3,
    });
    expect(rmb).toBe(1.8);
    expect(formatRmbForSpeech(rmb)).toBe('1.8');
    expect(formatRmbForDisplay(rmb)).toBe('1.80');
  });

  it('supports arbitrary user-adjusted multiplier (e.g. 0.35, 0.5, 1.0)', () => {
    expect(
      convertDiamondsToRmb(1000, {
        conversionMode: 'manual',
        diamondPerRmb: 100,
        applyMultiplier: true,
        multiplier: 0.35,
      }),
    ).toBe(3.5);

    expect(
      convertDiamondsToRmb(300, {
        conversionMode: 'manual',
        diamondPerRmb: 100,
        applyMultiplier: true,
        multiplier: 0.5,
      }),
    ).toBe(1.5);
  });

  it('preserves 3 decimals only for tiny non-zero revenue that would round to 0.00', () => {
    const tiny = convertDiamondsToRmb(1, {
      conversionMode: 'manual',
      diamondPerRmb: 100,
      applyMultiplier: true,
      multiplier: 0.3,
    });
    expect(tiny).toBe(0.003);
    expect(formatRmbForSpeech(tiny)).toBe('0.003');
  });

  it('builds exact Chinese broadcast text for both diamond and RMB units', () => {
    expect(
      buildBroadcastText(600, {
        ...DEFAULT_SETTINGS,
        unit: 'diamond',
      }),
    ).toBe('叮！我的世界到账600钻石');

    expect(
      buildBroadcastText(600, {
        ...DEFAULT_SETTINGS,
        conversionMode: 'manual',
        unit: 'rmb',
        applyMultiplier: true,
        multiplier: 0.3,
      }),
    ).toBe('叮！我的世界到账1.8元');

    expect(
      buildBroadcastText(1000, {
        ...DEFAULT_SETTINGS,
        conversionMode: 'manual',
        unit: 'rmb',
        applyMultiplier: false,
      }),
    ).toBe('叮！我的世界到账10元');
  });

  it('clamps interval minutes and multiplier safely', () => {
    expect(clampIntervalMinutes(0)).toBe(1);
    expect(clampIntervalMinutes(5.4)).toBe(5);
    expect(clampIntervalMinutes(9999)).toBe(1440);
    expect(clampMultiplier(0.0001)).toBe(0.01);
    expect(clampMultiplier(0.3256)).toBe(0.326);
  });

  it('computes Beijing (UTC+8) day window correctly regardless of local timezone', () => {
    // 2026-12-12 01:30:00 Beijing time = 2026-12-11T17:30:00Z
    const ts = Date.UTC(2026, 11, 11, 17, 30, 0);
    const win = getBeijingDayWindow(ts);
    expect(win.dateKey).toBe('2026-12-12');
    expect(win.beginTime).toBe('2026-12-11T16:00:00.000Z');
    expect(win.endTime).toBe('2026-12-12T15:59:59.999Z');
  });
});

describe('calc: 平台政策折算（conversionMode = policy，默认）', () => {
  const policySettings = {
    ...DEFAULT_SETTINGS,
    conversionMode: 'policy' as const,
    unit: 'rmb' as const,
  };

  it('没有作品流水时退化为单笔最低档（分成 50% + 返还补贴 50%）', () => {
    // 600 钻石 × (1 − 30%) × (50% + 50% × 50%) = 315 钻石 = 3.15 元；
    // 个税无起征线，直接按 16% 计入：3.15 × 0.84 = 2.646 → 2.65 元
    expect(convertDiamondsToRmb(600, policySettings, [])).toBe(2.65);
    expect(buildBroadcastText(600, policySettings, [])).toBe('叮！我的世界到账2.65元');
    expect(estimateNetRate([], 600).usedFallbackFlow).toBe(true);
  });

  it('按各作品流水落档：15 万钻石流水走 30% 分成返还补贴', () => {
    const flows = [{ name: 'A', flow: 150_000 }];
    // 150000 × 0.7 × (0.5 + 0.5 × 0.3) = 68250 钻石 = 682.5 元；税 682.5 × 16% = 109.2，到手 573.3 元
    // 573.3 / 150000 = 0.003822 元/钻石
    expect(convertDiamondsToRmb(600, policySettings, flows)).toBe(2.29);
    const summary = estimateNetRate(flows, 600);
    expect(summary.subsidyPercent).toBe(0.3);
    expect(summary.rate).toBeCloseTo(0.003822, 6);
    expect(summary.taxYuan).toBeCloseTo(109.2, 6);
    expect(summary.usedFallbackFlow).toBe(false);
  });

  it('大额流水：分成升到 52.5%、补贴归零，并计入 16% 劳务报酬税', () => {
    const flows = [{ name: 'A', flow: 2_000_000 }];
    // 2000000 × 0.7 × 0.525 = 735000 钻石 = 7350 元；税 7350 × 16% = 1176 → 6174 元
    // 6174 / 2000000 = 0.003087 元/钻石 → 600 钻石 ≈ 1.85 元
    expect(convertDiamondsToRmb(600, policySettings, flows)).toBe(1.85);
    const summary = estimateNetRate(flows, 600);
    expect(summary.subsidyPercent).toBe(0);
    expect(summary.developerShareYuan).toBe(7350);
    expect(summary.taxYuan).toBe(1176);
    // 固定激励不随单笔到账增长，只体现在月度预估里
    expect(summary.moduleSubsidyYuan).toBe(1000);
    expect(summary.flowIncentiveYuan).toBe(200);
    expect(summary.monthNetYuan).toBe(7182);
  });

  it('没有快照时用本区间金额自身做单笔估算', () => {
    clearProfitFlowSnapshot();
    expect(convertDiamondsToRmb(600, policySettings)).toBe(2.65);
    expect(getProfitFlowSnapshot().modules).toEqual([]);
  });
});

describe('neteaseApi: cookie extraction', () => {
  it('extracts NTES_SESS from full Cookie header or raw token', () => {
    expect(extractSessionCookie('Cookie: a=1; NTES_SESS=abc.def==; b=2')).toBe('abc.def==');
    expect(extractSessionCookie('NTES_SESS=xyz123')).toBe('xyz123');
    expect(extractSessionCookie('raw_session_token_value')).toBe('raw_session_token_value');
    expect(extractSessionCookie('foo=1; bar=2')).toBeNull();
    expect(extractSessionCookie('   ')).toBeNull();
  });
});

describe('monitorEngine: interval delta, midnight rollover, partial failures', () => {
  const makeSnap = (
    modId: string,
    modName: string,
    todayDiamonds: number,
    orderCount: number,
    failed = false,
  ): ModIncomeSnapshot => ({
    modId,
    modName,
    platform: 'pe',
    todayDiamonds,
    todayPoints: 0,
    orderCount,
    orders: Array.from({ length: orderCount }, (_, i) => ({
      orderId: `${modId}-ord-${i + 1}`,
      productName: modName,
      price: 300,
      priceType: 'diamond',
      shipTime: '',
      refundStatus: '',
    })),
    failed,
  });

  it('establishes baseline silently on first poll and broadcasts interval delta on second poll', () => {
    const t0 = Date.UTC(2026, 11, 12, 4, 0, 0); // 12:00 Beijing
    const initial = createEmptyMonitorState(t0);

    // Poll 1: baseline (already earned 1200 earlier today)
    const r1 = evaluatePollSnapshots(
      initial,
      [makeSnap('m1', '模组A', 900, 3), makeSnap('m2', '模组B', 300, 1)],
      DEFAULT_SETTINGS,
      t0,
    );
    expect(r1.isBaselineInitOnly).toBe(true);
    expect(r1.totalDeltaDiamonds).toBe(0);
    expect(r1.totalTodayDiamonds).toBe(1200);
    expect(r1.broadcastRecord).toBeNull();

    // Poll 2 (5 minutes later): m1 +600 diamonds, m2 +300 diamonds -> delta = 900 diamonds
    const t1 = t0 + 5 * 60 * 1000;
    const r2 = evaluatePollSnapshots(
      r1.nextState,
      [makeSnap('m1', '模组A', 1500, 5), makeSnap('m2', '模组B', 600, 2)],
      { ...DEFAULT_SETTINGS, conversionMode: 'manual', unit: 'rmb', applyMultiplier: true, multiplier: 0.3 },
      t1,
    );
    expect(r2.isBaselineInitOnly).toBe(false);
    expect(r2.totalDeltaDiamonds).toBe(900);
    expect(r2.broadcastRecord).not.toBeNull();
    expect(r2.broadcastRecord?.convertedRmb).toBe(2.7);
    expect(r2.broadcastRecord?.speechText).toBe('叮！我的世界到账2.7元');
    expect(r2.broadcastRecord?.modDeltas).toHaveLength(2);
  });

  it('handles Beijing midnight rollover without negative deltas', () => {
    const beforeMidnight = Date.UTC(2026, 11, 12, 15, 58, 0); // 23:58 Beijing
    const s0 = evaluatePollSnapshots(
      createEmptyMonitorState(beforeMidnight),
      [makeSnap('m1', '模组A', 5000, 10)],
      DEFAULT_SETTINGS,
      beforeMidnight,
    );

    const afterMidnight = Date.UTC(2026, 11, 12, 16, 3, 0); // 00:03 Beijing next day
    const s1 = evaluatePollSnapshots(
      s0.nextState,
      [makeSnap('m1', '模组A', 600, 2)],
      DEFAULT_SETTINGS,
      afterMidnight,
    );
    expect(s1.isBaselineInitOnly).toBe(false);
    expect(s1.totalDeltaDiamonds).toBe(600);
    expect(s1.broadcastRecord?.speechText).toBe('叮！我的世界到账600钻石');
  });

  it('preserves baseline when a mod poll transiently fails', () => {
    const t0 = Date.UTC(2026, 11, 12, 4, 0, 0);
    const s0 = evaluatePollSnapshots(
      createEmptyMonitorState(t0),
      [makeSnap('m1', '模组A', 900, 3), makeSnap('m2', '模组B', 300, 1)],
      DEFAULT_SETTINGS,
      t0,
    );

    // m1 fails transiently, m2 gains 300
    const t1 = t0 + 5 * 60 * 1000;
    const s1 = evaluatePollSnapshots(
      s0.nextState,
      [makeSnap('m1', '模组A', 0, 0, true), makeSnap('m2', '模组B', 600, 2)],
      DEFAULT_SETTINGS,
      t1,
    );
    expect(s1.failedMods).toEqual(['模组A']);
    expect(s1.totalDeltaDiamonds).toBe(300);
    expect(s1.nextState.mods['m1']?.diamonds).toBe(900);

    // Next poll m1 recovers at 1200 -> delta should be 300, NOT 1200!
    const t2 = t1 + 5 * 60 * 1000;
    const s2 = evaluatePollSnapshots(
      s1.nextState,
      [makeSnap('m1', '模组A', 1200, 4), makeSnap('m2', '模组B', 600, 2)],
      DEFAULT_SETTINGS,
      t2,
    );
    expect(s2.totalDeltaDiamonds).toBe(300);
  });
});

describe('numberSpeech: natural Mandarin coarticulated speech tokens', () => {
  it('uses natural 2-syllable blocks for common diamond prices', () => {
    expect(buildAnnouncementTokens(600, 'diamond')).toEqual(['prefix', 'h600', 'u_diamond']);
    expect(buildAnnouncementTokens(1000, 'diamond')).toEqual(['prefix', 'k1000', 'u_diamond']);
    expect(buildAnnouncementTokens(2450, 'diamond')).toEqual([
      'prefix',
      'k2000',
      'h400',
      't50',
      'u_diamond',
    ]);
    expect(buildAnnouncementTokens(10500, 'diamond')).toEqual([
      'prefix',
      'w1',
      'd0',
      'h500',
      'u_diamond',
    ]);
  });

  it('uses natural fused decimal leads (零点/一点/两点) while keeping 12.5 as 十二点五', () => {
    expect(buildAnnouncementTokens(1.8, 'rmb')).toEqual(['prefix', 'p1', 'd8', 'u_rmb']);
    expect(buildAnnouncementTokens(0.03, 'rmb')).toEqual(['prefix', 'p0', 'd0', 'd3', 'u_rmb']);
    expect(buildAnnouncementTokens(2.5, 'rmb')).toEqual(['prefix', 'p2', 'd5', 'u_rmb']);
    expect(numberToSpeechTokens(12.5)).toEqual(['t10', 'd2', 'dot', 'd5']);
    expect(numberToSpeechTokens(105)).toEqual(['h100', 'd0', 'd5']);
  });
});
