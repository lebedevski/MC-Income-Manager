import { describe, expect, it } from 'vitest';
import { hexToBytes, sm4Encrypt, sm4EncryptBytes } from '../sm4';

/**
 * GB/T 32907-2016 附录 A 的官方测试向量（16 字节 key / 明文 / 密文）。
 * 网易登录用的 SM4 参数（key BC60B8B9E4FFEFFA219E5AD77F11F9E2、ECB、PKCS#7、hex 小写）
 * 与 MCDevManager 一致，且已用 gmssl 交叉验证过同一段登录 payload 的密文。
 */
describe('sm4: 国密 SM4（GB/T 32907-2016）', () => {
  it('单分组加密与官方测试向量一致', () => {
    const key = hexToBytes('0123456789abcdeffedcba9876543210');
    const plain = hexToBytes('0123456789abcdeffedcba9876543210');
    expect(key.length).toBe(16);
    // 正好 16 字节 → PKCS#7 补一整块，所以第一块才是官方向量
    const hex = sm4EncryptBytes(plain, '0123456789abcdeffedcba9876543210');
    expect(hex.slice(0, 32)).toBe('681edf34d206965e86b3e94f536e4246');
    expect(hex.length).toBe(64);
  });

  it('PKCS#7 补齐到 16 字节整数倍', () => {
    const key = '0123456789abcdeffedcba9876543210';
    expect(sm4Encrypt('a', key).length).toBe(32);
    expect(sm4Encrypt('0123456789abcdef', key).length).toBe(64); // 正好 16 字节也要补一块
    expect(sm4Encrypt('0123456789abcde', key).length).toBe(32);
  });

  it('登录 payload 的密文与 gmssl 结果逐字节一致（前 288 个 hex）', () => {
    const payload =
      '{"pd":"x19_developer","pkid":"kBSLIYY","pkht":"mcdev.webapp.163.com","channel":0,"topURL":"","rtid":"1234567890abcdef1234567890abcdef"}';
    const hex = sm4Encrypt(payload, 'BC60B8B9E4FFEFFA219E5AD77F11F9E2');
    expect(hex.length).toBe(288); // 135 字节 → 144 字节
    expect(hex).toBe(GMSSL_EXPECTED);
  });
});

/** gmssl 对同一段 payload 的输出（gmssl 会再补一块，这里只取前 288 个 hex 对比） */
const GMSSL_EXPECTED = '0fca5dcd3b72ed18732aade75d7ab0881be41de8e71b07a7ecf4ded63db95db23214fc20a2d756bc1ecfefb16b871a7a766a5e870d8784b82d2b6377a802ca62e37f3764b0c1dcc33aa189405c573521c4bd2b86107b06fe886a45bd7c9bc4197c558fb18445b2b5bf147a65b06bc0221fc6178ac7e9a3fd9b26326dd2044a3f390b3b19d065ae73ead7731a689d7dd7';
