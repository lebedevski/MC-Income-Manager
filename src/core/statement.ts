/**
 * 组件收益结算单（程序近似折算的展示文本）
 *
 * 说明：这里的金额是按界面上的口径拼出来的近似值，不是平台原单；
 * 生成的文本里也写明了「数值由程序近似折算，非准确数值，具体结算金额以平台最终数据为准」。
 */

const CN_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const CN_UNITS = ['', '拾', '佰', '仟'];
const CN_BIG_UNITS = ['', '万', '亿', '兆'];

function upperInteger(value: number): string {
  const n = Math.floor(Math.abs(value));
  if (n === 0) return '零';
  const str = String(n);
  const len = str.length;
  let out = '';
  let zeroPending = false;

  for (let i = 0; i < len; i += 1) {
    const digit = Number(str[i]);
    const pos = len - 1 - i;
    const unitInGroup = pos % 4;
    const bigIndex = Math.floor(pos / 4);

    if (digit === 0) {
      if (out && !out.endsWith('零')) zeroPending = true;
    } else {
      if (zeroPending) {
        out += '零';
        zeroPending = false;
      }
      out += CN_DIGITS[digit] + CN_UNITS[unitInGroup];
    }

    // 每到一个「万/亿/兆」的边界，如果这 4 位里有非零数字，就补上大单位
    if (unitInGroup === 0 && bigIndex > 0) {
      const groupStart = Math.max(0, i - 3);
      const groupVal = Number(str.slice(groupStart, i + 1));
      if (groupVal !== 0) out += CN_BIG_UNITS[bigIndex] ?? '';
      zeroPending = false;
    }
  }
  return out;
}

/**
 * 人民币金额转大写：12345.67 → 壹万贰仟叁佰肆拾伍元陆角柒分
 * 负数按「负」开头（结算单里一般不会出现）。
 */
export function toChineseUpper(amountYuan: number): string {
  const value = Number.isFinite(amountYuan) ? amountYuan : 0;
  const negative = value < 0;
  const cents = Math.round(Math.abs(value) * 100);
  const integerPart = Math.floor(cents / 100);
  const jiao = Math.floor((cents % 100) / 10);
  const fen = cents % 10;

  let out = integerPart > 0 ? `${upperInteger(integerPart)}元` : '';
  if (jiao === 0 && fen === 0) {
    out = `${out}整`;
    if (integerPart === 0) out = '零元整';
  } else {
    if (jiao > 0) {
      out += CN_DIGITS[jiao] + '角';
    } else if (integerPart > 0) {
      out += '零';
    }
    if (fen > 0) {
      out += CN_DIGITS[fen] + '分';
    } else if (jiao > 0) {
      out += '整';
    }
  }
  if (!out) out = '零元整';
  return negative ? `负${out}` : out;
}

export interface ComponentStatementInput {
  componentName: string;
  /** PE / COMP */
  platformLabel: string;
  /** YYYY-MM */
  monthKey: string;
  developerName: string;
  /** 组件总收益（元）：未结算按流水面额，已结算按结算单折算的税前收益 */
  totalIncome: number;
  incomeTax: number;
  /** 个税比例（0~1），例如 0.16 → 16.0% */
  incomeTaxPercent: number;
  techServiceFee: number;
  usageFee: number;
  ecoFee: number;
  /** 实际应得金额（元） */
  net: number;
  /** 制单日期（默认今天，北京时间） */
  issuedAt?: Date;
}

function formatMoney(value: number): string {
  const n = Number.isFinite(value) ? value : 0;
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatMonthText(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const year = Number(y);
  const month = Number(m);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return monthKey;
  return `${year}年${month}月`;
}

function formatDateText(date: Date): string {
  // 按北京时间展示
  const bj = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return `${bj.getUTCFullYear()}年${bj.getUTCMonth() + 1}月${bj.getUTCDate()}日`;
}

/** 生成【组件收益结算单】文本（可直接复制发给客户/存档） */
export function buildComponentStatement(input: ComponentStatementInput): string {
  const platform = input.platformLabel ? `-${input.platformLabel}` : '';
  return [
    '【组件收益结算单】',
    '',
    `结算名称：${input.componentName}${platform}`,
    `结算周期：${formatMonthText(input.monthKey)}`,
    `制单日期：${formatDateText(input.issuedAt ?? new Date())}`,
    '结算方（甲方）：上海网之易璀璨网络科技有限公司',
    `收款方（乙方）：${input.developerName || '未知'}`, 
    '',
    '一、收益与扣费明细',
    '',
    `组件总收益（元）：${formatMoney(input.totalIncome)}`,
    `减：个人所得税（${(input.incomeTaxPercent * 100).toFixed(1)}%）：${formatMoney(input.incomeTax)}`,
    `减：技术服务费：${formatMoney(input.techServiceFee)}`,
    `减：使用费：${formatMoney(input.usageFee)}`,
    `减：生态费：${formatMoney(input.ecoFee)}`,
    '',
    '二、结算合计',
    '',
    `实际应得金额（元）：${formatMoney(input.net)}`,
    `人民币（大写）：${toChineseUpper(input.net)}`,
    '',
    '三、备注说明',
    '',
    '本单据所列数值由程序近似折算，非准确数值，具体结算金额以平台最终数据为准。',
    '',
    '本结算单仅作为收益参考，不作为最终付款凭证。',
  ].join('\n');
}
