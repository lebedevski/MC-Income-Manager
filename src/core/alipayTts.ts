/**
 * 支付宝「到账」音效引擎（Alipay arrival TTS）
 *
 * 移植自开源音效库 sayTheMoney-svelte（即刻到账 · 支付宝到账音效生成器）
 *   https://github.com/sayTheMoney/sayTheMoney-svelte  (MIT License)
 *
 * 原库把中文金额拆成「音节 token」，再按 token 拼接支付宝女声片段：
 *   begin()  -> 支付宝到账     use(token) -> 数字 / 十 / 百 / 千 / 万 / 亿 / 点
 *   end()    -> 元
 *
 * 本文件保留了两部分核心资产：
 *   1. 金额 → 音节 token 的分词算法（与原库 src/lib/parser.ts 逐一对应，含「一十五 → 十五」、
 *      「三千零七十」「一万零二」「十点零五」等中文口语细则）；
 *   2. token → 离线音频片段的映射（src/lib/tts.ts），音频文件收纳在 public/audio/alipay/。
 *
 * 与 Tauri / Capacitor 三端兼容：只输出静态资源路径，播放交给 Web Audio（见 audioAndSpeech.ts）。
 */

/** 音节级 token：每个 token 对应一段独立的支付宝女声 mp3 片段 */
export type DigitToken = 'd0' | 'd1' | 'd2' | 'd3' | 'd4' | 'd5' | 'd6' | 'd7' | 'd8' | 'd9';

export type AlipayToken =
  | DigitToken
  /** 「两」（二百 / 两千 / 两万读「两」更自然，单独有素材） */
  | 'liang'
  /** 点（小数点） */
  | 'dot'
  /** 十 */
  | 'shi'
  /** 百 */
  | 'bai'
  /** 千 */
  | 'qian'
  /** 万 */
  | 'wan'
  /** 亿 */
  | 'yi'
  /** 「叮」音效（原库 LocalAliPayTTS.begin() 第一段，1.17s 的 3 声敲门音） */
  | 'prefix'
  /** 「支付宝到账」口播（原库 begin() 第二段，实测 1.38s / 5 个音节） */
  | 'intro'
  /** 「我的世界到账」口播（钻石模式开场，自录素材 1.44s） */
  | 'mc_intro'
  /** 「元」收尾（原库 LocalAliPayTTS.end()） */
  | 'u_rmb';

const DIGITS: readonly DigitToken[] = [
  'd0',
  'd1',
  'd2',
  'd3',
  'd4',
  'd5',
  'd6',
  'd7',
  'd8',
  'd9',
];

/**
 * token → 离线音频文件。基础音节来自 sayTheMoney-svelte（原库用 crunker 运行时拼接，
 * 这里改为 Web Audio 逐段调度）；一 / 二 / 两 / 三 / 六 / 百 / 千、「我的世界到账」、
 * 「支付宝结算通道已开放」为后续补充的自录素材（已用 ffmpeg 裁掉首尾静音）。
 */
export const ALIPAY_TOKEN_AUDIO: Record<AlipayToken, string> = {
  prefix: '/audio/alipay/diaoluo_da.mp3',
  intro: '/audio/alipay/tts_success.mp3',
  mc_intro: '/audio/alipay/mc_prefix.mp3',
  u_rmb: '/audio/alipay/tts_yuan.mp3',
  dot: '/audio/alipay/tts_dot.mp3',
  shi: '/audio/alipay/tts_ten.mp3',
  bai: '/audio/alipay/tts_hundred.mp3',
  qian: '/audio/alipay/tts_thousand.mp3',
  wan: '/audio/alipay/tts_ten_thousand.mp3',
  yi: '/audio/alipay/tts_ten_million.mp3',
  liang: '/audio/alipay/tts_liang.mp3',
  d0: '/audio/alipay/tts_0.mp3',
  d1: '/audio/alipay/tts_1.mp3',
  d2: '/audio/alipay/tts_2.mp3',
  d3: '/audio/alipay/tts_3.mp3',
  d4: '/audio/alipay/tts_4.mp3',
  d5: '/audio/alipay/tts_5.mp3',
  d6: '/audio/alipay/tts_6.mp3',
  d7: '/audio/alipay/tts_7.mp3',
  d8: '/audio/alipay/tts_8.mp3',
  d9: '/audio/alipay/tts_9.mp3',
};

/** 结算通道开放的播报音（支付宝女声自录素材，约 2.96s） */
export const ALIPAY_SETTLEMENT_OPEN_AUDIO = '/audio/alipay/settle_open.mp3';

/** 支付宝音效支持的最大金额：9999_9999_9999.99 元 */
export const ALIPAY_MAX_AMOUNT = 9999_9999_9999.99;

/** 金额上限对应的「分」数，避免浮点字面量写错位数 */
const ALIPAY_MAX_CENTS = Math.round(ALIPAY_MAX_AMOUNT * 100);

/**
 * 四舍五入到「分」并夹到 [0, ALIPAY_MAX_AMOUNT]：
 * 原库只录了「分」一级的音节，超过两位小数会按原库口径四舍五入。
 */
function roundToCents(rmb: number): number {
  if (!Number.isFinite(rmb) || rmb <= 0) return 0;
  // 1.005 * 100 会得到 100.49999999999999，这里补一个极小的 epsilon 再四舍五入
  const cents = Math.min(ALIPAY_MAX_CENTS, Math.max(0, Math.round(rmb * 100 + 1e-6)));
  return cents / 100;
}

/**
 * 将任意人民币金额折算到支付宝音效的精度（分），并保证最小 0.01 元：
 * 有收益就一定念得出来，不会因为不足一分而静默成「零」。
 */
export function toAlipayAmount(rmb: number): number {
  if (!Number.isFinite(rmb) || rmb <= 0) return 0.01;
  return Math.max(0.01, roundToCents(rmb));
}

/** 口播文本中显示的金额（与音频实际读出的分位精度保持一致） */
export function formatAlipayAmountText(rmb: number): string {
  return String(toAlipayAmount(rmb));
}

interface AlipaySections {
  yi: number;
  wan: number;
  yuan: number;
  jiao: number;
  fen: number;
}

/** 按「亿 / 万 / 元 / 角 / 分」切分（对应原库 splitToSections） */
function splitToSections(amount: number): AlipaySections {
  if (!Number.isFinite(amount) || amount < 0 || amount > ALIPAY_MAX_AMOUNT) {
    throw new RangeError(`amount must be between 0 and ${ALIPAY_MAX_AMOUNT} (n=${amount})`);
  }
  const integer = Math.floor(amount);
  const cents = Math.round(amount * 100) % 100;
  return {
    yi: Math.floor(integer / 1_0000_0000),
    wan: Math.floor(integer / 1_0000) % 1_0000,
    yuan: integer % 1_0000,
    jiao: Math.floor(cents / 10),
    fen: cents % 10,
  };
}

/** 高一级单位已发音、且本级不足千位时，需要补一个「零」（对应原库 needPrefixD0） */
function needLeadingZero(section: number, higherSections: number[]): boolean {
  return higherSections.some((v) => v > 0) && section > 0 && section < 1000;
}

/** 单位前的数字：2 读「两」（两百 / 两千 / 两万 / 两亿），其余照常 */
function unitDigit(n: number): AlipayToken {
  return n === 2 ? 'liang' : DIGITS[n];
}

/** 0 ~ 9999 的口语化发音（对应原库 parseTill10K，包含中文「零」的省略与补位规则） */
function parseUnder10k(value: number): AlipayToken[] {
  if (value < 0 || value >= 10000) {
    throw new RangeError(`value must be between 0 and 9999 (n=${value})`);
  }
  const qian = Math.floor(value / 1000) % 10;
  const bai = Math.floor(value / 100) % 10;
  const shi = Math.floor(value / 10) % 10;
  const ge = value % 10;

  const out: AlipayToken[] = [];

  if (qian !== 0) {
    out.push(unitDigit(qian), 'qian');
  }

  if (bai !== 0) {
    out.push(unitDigit(bai), 'bai');
  } else if (qian !== 0 && (shi !== 0 || ge !== 0)) {
    out.push('d0');
  }

  // 10 ~ 19 读作「十X」而不是「一十X」；但一百一十五里的「一十」保留
  if (shi === 1 && bai === 0) {
    out.push('shi');
  } else if (shi !== 0) {
    out.push(DIGITS[shi], 'shi');
  } else if (bai !== 0 && ge !== 0) {
    out.push('d0');
  }

  // 个位为 0 时只有「0」本身需要发音
  if (ge !== 0 || (qian === 0 && bai === 0 && shi === 0 && ge === 0)) {
    out.push(DIGITS[ge]);
  }

  return out;
}

/**
 * 人民币金额 → 支付宝音节 token 序列（不含开场与「元」尾缀）
 *
 * 例：
 *   1.8      -> d1 dot d8
 *   600      -> d6 bai
 *   3070     -> d3 qian d0 d7 shi
 *   1005     -> d1 qian d0 d5
 *   10500    -> d1 wan d0 d5 bai
 *   10.05    -> shi dot d0 d5
 */
export function parseRmbToAlipayTokens(rmb: number): AlipayToken[] {
  if (!Number.isFinite(rmb)) return ['d0'];

  const amount = roundToCents(rmb);
  if (Math.round(amount * 100) === 0) {
    return ['d0'];
  }

  const sections = splitToSections(amount);
  const yiTokens = parseUnder10k(sections.yi);
  const wanTokens = parseUnder10k(sections.wan);
  const yuanTokens = parseUnder10k(sections.yuan);
  const jiaoTokens = parseUnder10k(sections.jiao);
  const fenTokens = parseUnder10k(sections.fen);

  const out: AlipayToken[] = [];

  if (sections.yi > 0) {
    out.push(...(sections.yi === 2 ? (['liang'] as AlipayToken[]) : yiTokens), 'yi');
  }

  if (needLeadingZero(sections.wan, [sections.yi])) {
    out.push('d0');
  }
  if (sections.wan > 0) {
    out.push(...(sections.wan === 2 ? (['liang'] as AlipayToken[]) : wanTokens), 'wan');
  }

  if (needLeadingZero(sections.yuan, [sections.yi, sections.wan])) {
    out.push('d0');
  }

  if (sections.yuan > 0 || sections.jiao > 0 || sections.fen > 0) {
    out.push(...yuanTokens);
  }

  if (sections.jiao > 0 || sections.fen > 0) {
    out.push('dot', ...jiaoTokens);
    if (sections.fen > 0) {
      out.push(...fenTokens);
    }
  }

  return out;
}

export interface AlipayAnnouncementOptions {
  /**
   * 开场口播：
   * - `alipay`（默认）：「支付宝到账」
   * - `mcdash`：钻石模式用的「我的世界到账」（自录素材）
   * - `none`：不念开场，直接报金额
   */
  intro?: 'alipay' | 'mcdash' | 'none';
  /** 是否播报开场的「叮」音效，默认开启（关掉就是纯口播，适合与其它提示音配合） */
  includeDing?: boolean;
}

/**
 * 完整播报序列：`[叮] → 开场口播 → 金额 → 元`
 * 对应原库：alipay.begin() + tokens.map(alipay.use) + alipay.end()
 */
export function buildAlipayAnnouncementTokens(
  rmb: number,
  options: AlipayAnnouncementOptions = {},
): AlipayToken[] {
  const { intro = 'alipay', includeDing = true } = options;
  const tokens: AlipayToken[] = [];
  if (includeDing) tokens.push('prefix');
  if (intro === 'alipay') tokens.push('intro');
  else if (intro === 'mcdash') tokens.push('mc_intro');
  tokens.push(...parseRmbToAlipayTokens(toAlipayAmount(rmb)), 'u_rmb');
  return tokens;
}
