import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../types';
import { buildBroadcastText } from '../calc';
import {
  ALIPAY_MAX_AMOUNT,
  ALIPAY_TOKEN_AUDIO,
  buildAlipayAnnouncementTokens,
  formatAlipayAmountText,
  parseRmbToAlipayTokens,
  toAlipayAmount,
  type AlipayToken,
} from '../alipayTts';

/**
 * 这些用例直接移植自 sayTheMoney-svelte 的 src/lib/__tests__/parser.spec.ts，
 * 用来保证分词算法与原库逐字一致（含「十五 / 一千零五 / 一万零二 / 十点零五」等中文口语细则）。
 */
// 与 sayTheMoney 的差异：这里 2 在 百/千/万/亿 前读「两」（liang 有自己的素材），故 200/1_0200/1_2000 等用例标为 liang。
describe('alipayTts: 金额分词（对齐 sayTheMoney parser.spec）', () => {
  it('万以内', () => {
    const cases: Array<[number, AlipayToken[]]> = [
      [0, ['d0']],
      [1, ['d1']],
      [10, ['shi']],
      [15, ['shi', 'd5']],
      [85, ['d8', 'shi', 'd5']],
      [90, ['d9', 'shi']],
      [100, ['d1', 'bai']],
      [200, ['liang', 'bai']],
      [302, ['d3', 'bai', 'd0', 'd2']],
      [413, ['d4', 'bai', 'd1', 'shi', 'd3']],
      [1000, ['d1', 'qian']],
      [2007, ['liang', 'qian', 'd0', 'd7']],
      [3070, ['d3', 'qian', 'd0', 'd7', 'shi']],
      [3900, ['d3', 'qian', 'd9', 'bai']],
      [3105, ['d3', 'qian', 'd1', 'bai', 'd0', 'd5']],
      [4015, ['d4', 'qian', 'd0', 'shi', 'd5']],
      [5060, ['d5', 'qian', 'd0', 'd6', 'shi']],
      [6130, ['d6', 'qian', 'd1', 'bai', 'd3', 'shi']],
      [8234, ['d8', 'qian', 'liang', 'bai', 'd3', 'shi', 'd4']],
    ];
    for (const [amount, expected] of cases) {
      expect(parseRmbToAlipayTokens(amount), `amount=${amount}`).toEqual(expected);
    }
  });

  it('小数（角 / 分）', () => {
    expect(parseRmbToAlipayTokens(9311.23)).toEqual([
      'd9', 'qian', 'd3', 'bai', 'd1', 'shi', 'd1', 'dot', 'd2', 'd3',
    ]);
    expect(parseRmbToAlipayTokens(9311.2)).toEqual([
      'd9', 'qian', 'd3', 'bai', 'd1', 'shi', 'd1', 'dot', 'd2',
    ]);
    expect(parseRmbToAlipayTokens(9311.02)).toEqual([
      'd9', 'qian', 'd3', 'bai', 'd1', 'shi', 'd1', 'dot', 'd0', 'd2',
    ]);
    // 超过分位的小数按四舍五入到分
    expect(parseRmbToAlipayTokens(9311.021)).toEqual([
      'd9', 'qian', 'd3', 'bai', 'd1', 'shi', 'd1', 'dot', 'd0', 'd2',
    ]);
    expect(parseRmbToAlipayTokens(9311.025)).toEqual([
      'd9', 'qian', 'd3', 'bai', 'd1', 'shi', 'd1', 'dot', 'd0', 'd3',
    ]);
    expect(parseRmbToAlipayTokens(0.5)).toEqual(['d0', 'dot', 'd5']);
    expect(parseRmbToAlipayTokens(10.05)).toEqual(['shi', 'dot', 'd0', 'd5']);
  });

  it('万级', () => {
    const cases: Array<[number, AlipayToken[]]> = [
      [1_0000, ['d1', 'wan']],
      [1_0002, ['d1', 'wan', 'd0', 'd2']],
      [1_0020, ['d1', 'wan', 'd0', 'd2', 'shi']],
      [1_0200, ['d1', 'wan', 'd0', 'liang', 'bai']],
      [1_2000, ['d1', 'wan', 'liang', 'qian']],
      [10_0000, ['shi', 'wan']],
      [10_0002, ['shi', 'wan', 'd0', 'd2']],
      [10_0200, ['shi', 'wan', 'd0', 'liang', 'bai']],
      [40_2000, ['d4', 'shi', 'wan', 'liang', 'qian']],
      [205_0000, ['liang', 'bai', 'd0', 'd5', 'wan']],
      [205_0002, ['liang', 'bai', 'd0', 'd5', 'wan', 'd0', 'd2']],
      [210_2000, ['liang', 'bai', 'd1', 'shi', 'wan', 'liang', 'qian']],
      [1000_0000, ['d1', 'qian', 'wan']],
      [1000_0001, ['d1', 'qian', 'wan', 'd0', 'd1']],
      [1000_0010, ['d1', 'qian', 'wan', 'd0', 'shi']],
      [1000_0100, ['d1', 'qian', 'wan', 'd0', 'd1', 'bai']],
      [1000_1000, ['d1', 'qian', 'wan', 'd1', 'qian']],
      [1001_0000, ['d1', 'qian', 'd0', 'd1', 'wan']],
      [1010_0000, ['d1', 'qian', 'd0', 'shi', 'wan']],
      [1100_0000, ['d1', 'qian', 'd1', 'bai', 'wan']],
    ];
    for (const [amount, expected] of cases) {
      expect(parseRmbToAlipayTokens(amount), `amount=${amount}`).toEqual(expected);
    }
  });

  it('亿级与上限', () => {
    expect(parseRmbToAlipayTokens(1_0000_0000)).toEqual(['d1', 'yi']);
    expect(parseRmbToAlipayTokens(1_0000_0700)).toEqual([
      'd1', 'yi', 'd0', 'd7', 'bai',
    ]);
    expect(parseRmbToAlipayTokens(1_0700_0000)).toEqual([
      'd1', 'yi', 'd0', 'd7', 'bai', 'wan',
    ]);
    expect(parseRmbToAlipayTokens(1_8000_0000)).toEqual([
      'd1', 'yi', 'd8', 'qian', 'wan',
    ]);
    expect(parseRmbToAlipayTokens(9999_9999_9999.99)).toEqual([
      'd9', 'qian', 'd9', 'bai', 'd9', 'shi', 'd9', 'yi',
      'd9', 'qian', 'd9', 'bai', 'd9', 'shi', 'd9', 'wan',
      'd9', 'qian', 'd9', 'bai', 'd9', 'shi', 'd9', 'dot',
      'd9', 'd9',
    ]);
  });
});

describe('alipayTts: 金额折算与完整口令', () => {
  it('金额折算到分，并对异常值兜底', () => {
    expect(toAlipayAmount(1.8)).toBe(1.8);
    expect(toAlipayAmount(0)).toBe(0.01);
    expect(toAlipayAmount(-3)).toBe(0.01);
    expect(toAlipayAmount(Number.NaN)).toBe(0.01);
    expect(toAlipayAmount(0.003)).toBe(0.01);
    expect(toAlipayAmount(1.005)).toBe(1.01);
    expect(toAlipayAmount(1e18)).toBeLessThanOrEqual(ALIPAY_MAX_AMOUNT);
    expect(formatAlipayAmountText(1.8)).toBe('1.8');
    expect(formatAlipayAmountText(10)).toBe('10');
    expect(formatAlipayAmountText(10.5)).toBe('10.5');
    expect(formatAlipayAmountText(0.01)).toBe('0.01');
  });

  it('完整口令为「叮 → 开场口播 → … → 元」', () => {
    // 默认念「支付宝到账」：原库 begin() 的第二段素材（实测 1.38s / 5 音节）
    expect(buildAlipayAnnouncementTokens(1.8)).toEqual([
      'prefix', 'intro', 'd1', 'dot', 'd8', 'u_rmb',
    ]);
    expect(buildAlipayAnnouncementTokens(600)).toEqual([
      'prefix', 'intro', 'd6', 'bai', 'u_rmb',
    ]);
    // 钻石模式换「我的世界到账」自录素材
    expect(buildAlipayAnnouncementTokens(600, { intro: 'mcdash' })).toEqual([
      'prefix', 'mc_intro', 'd6', 'bai', 'u_rmb',
    ]);
    // 不念开场
    expect(buildAlipayAnnouncementTokens(600, { intro: 'none' })).toEqual([
      'prefix', 'd6', 'bai', 'u_rmb',
    ]);
    // 关掉叮就是纯口播
    expect(buildAlipayAnnouncementTokens(600, { includeDing: false })).toEqual([
      'intro', 'd6', 'bai', 'u_rmb',
    ]);
  });

  it('单位前的 2 读「两」（两百 / 两千 / 两万）', () => {
    expect(parseRmbToAlipayTokens(200)).toEqual(['liang', 'bai']);
    expect(parseRmbToAlipayTokens(2000)).toEqual(['liang', 'qian']);
    expect(parseRmbToAlipayTokens(2_0000)).toEqual(['liang', 'wan']);
    // 20 仍是「二十」，个位 2 仍是「二」
    expect(parseRmbToAlipayTokens(20)).toEqual(['d2', 'shi']);
    expect(parseRmbToAlipayTokens(2)).toEqual(['d2']);
  });

  it('每个 token 都有对应的离线音频文件', () => {
    const tokens = buildAlipayAnnouncementTokens(9999_9999_9999.99, { intro: 'mcdash' });
    for (const token of tokens) {
      expect(ALIPAY_TOKEN_AUDIO[token]).toMatch(/^\/audio\/alipay\/.+\.mp3$/);
    }
  });
});

describe('calc: 支付宝音色下的播报文案', () => {
  it('默认按平台政策到手口径播报', () => {
    // 600 钻石 × (1 − 30%) × (50% + 50% × 50%) = 3.15 元
    expect(
      buildBroadcastText(
        600,
        { ...DEFAULT_SETTINGS, unit: 'diamond', voiceId: 'alipay' },
        [],
      ),
    ).toBe('支付宝到账3.15元');
  });

  it('手动系数模式下沿用 100:1 × 系数', () => {
    expect(
      buildBroadcastText(600, {
        ...DEFAULT_SETTINGS,
        conversionMode: 'manual',
        unit: 'diamond',
        voiceId: 'alipay',
      }),
    ).toBe('支付宝到账1.8元');

    expect(
      buildBroadcastText(600, {
        ...DEFAULT_SETTINGS,
        conversionMode: 'manual',
        unit: 'diamond',
        applyMultiplier: false,
        voiceId: 'alipay',
      }),
    ).toBe('支付宝到账6元');

    expect(
      buildBroadcastText(10500, {
        ...DEFAULT_SETTINGS,
        conversionMode: 'manual',
        unit: 'rmb',
        applyMultiplier: false,
        voiceId: 'alipay',
      }),
    ).toBe('支付宝到账105元');
  });

  it('神经语音包的文案规则不变', () => {
    expect(
      buildBroadcastText(600, { ...DEFAULT_SETTINGS, unit: 'diamond' }),
    ).toBe('叮！我的世界到账600钻石');
    expect(
      buildBroadcastText(600, {
        ...DEFAULT_SETTINGS,
        conversionMode: 'manual',
        unit: 'rmb',
        voiceId: 'yunxi',
      }),
    ).toBe('叮！我的世界到账1.8元');
  });
});
