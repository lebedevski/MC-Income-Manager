import { describe, expect, it } from 'vitest';
import { buildComponentStatement, toChineseUpper } from '../statement';

describe('statement: 人民币大写', () => {
  it('常见金额', () => {
    expect(toChineseUpper(12345.67)).toBe('壹万贰仟叁佰肆拾伍元陆角柒分');
    expect(toChineseUpper(10000)).toBe('壹万元整');
    expect(toChineseUpper(100)).toBe('壹佰元整');
    expect(toChineseUpper(0.5)).toBe('伍角整');
    expect(toChineseUpper(0.05)).toBe('伍分');
    expect(toChineseUpper(1001.05)).toBe('壹仟零壹元零伍分');
    expect(toChineseUpper(100000001)).toBe('壹亿零壹元整');
    expect(toChineseUpper(0)).toBe('零元整');
  });

  it('角和分的边界', () => {
    expect(toChineseUpper(12.3)).toBe('壹拾贰元叁角整');
    expect(toChineseUpper(12.03)).toBe('壹拾贰元零叁分');
    expect(toChineseUpper(120.1)).toBe('壹佰贰拾元壹角整');
    expect(toChineseUpper(100001.1)).toBe('壹拾万零壹元壹角整');
  });
});

describe('statement: 组件收益结算单文本', () => {
  const text = buildComponentStatement({
    componentName: '测试组件',
    platformLabel: 'PE',
    monthKey: '2026-12',
    developerName: '云海花工作室',
    totalIncome: 100,
    incomeTax: 10.5,
    incomeTaxPercent: 0.16,
    techServiceFee: 30,
    usageFee: 0,
    ecoFee: 30,
    net: 29.5,
    issuedAt: new Date(Date.UTC(2026, 11, 15, 4, 0, 0)),
  });

  it('包含模板要求的字段', () => {
    expect(text).toContain('【组件收益结算单】');
    expect(text).toContain('结算名称：测试组件-PE');
    expect(text).toContain('结算周期：2026年12月');
    expect(text).toContain('制单日期：2026年12月15日');
    expect(text).toContain('结算方（甲方）：上海网之易璀璨网络科技有限公司');
    expect(text).toContain('收款方（乙方）：云海花工作室');
    expect(text).toContain('组件总收益（元）：100.00');
    expect(text).toContain('减：个人所得税（16.0%）：10.50');
    expect(text).toContain('减：技术服务费：30.00');
    expect(text).toContain('减：使用费：0.00');
    expect(text).toContain('减：生态费：30.00');
    expect(text).toContain('实际应得金额（元）：29.50');
    expect(text).toContain('人民币（大写）：贰拾玖元伍角整');
  });

  it('带上了近似说明与免责声明', () => {
    expect(text).toContain('本单据所列数值由程序近似折算，非准确数值，具体结算金额以平台最终数据为准。');
    expect(text).toContain('本结算单仅作为收益参考，不作为最终付款凭证。');
  });
});
