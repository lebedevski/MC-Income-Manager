import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  NETEASE_RSA_EXPONENT_HEX,
  NETEASE_RSA_MODULUS_HEX,
  NETEASE_RSA_PUBLIC_KEY_SPKI,
  rsaEncryptPassword,
  rsaPkcs1Encrypt,
} from '../neteaseLogin';

/**
 * 密码用 RSA(PKCS#1 v1.5) 加密。Android WebView 的 SubtleCrypto 不支持这种加密算法
 * （会报 "Algorithm: Unrecognized name"），所以这里是纯 JS 实现，用 Node 的私钥解密来验证。
 */
describe('neteaseLogin: RSA(PKCS#1 v1.5) 加密', () => {
  it('加密结果能被 Node 的私钥解开（PKCS#1 填充正确）', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
    const jwk = publicKey.export({ format: 'jwk' }) as {
      n?: string;
      e?: string;
    };
    const nHex = Buffer.from(String(jwk.n), 'base64url').toString('hex');
    const eHex = Buffer.from(String(jwk.e), 'base64url').toString('hex');

    for (const message of ['p@ssw0rd', 'a'.repeat(117), '密'.repeat(38) + 'x']) {
      const cipher = rsaPkcs1Encrypt(new TextEncoder().encode(message), nHex, eHex, 128);
      expect(cipher.length).toBe(128);
      const plain = crypto.privateDecrypt(
        { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING },
        Buffer.from(cipher),
      );
      expect(plain.toString('utf8')).toBe(message);
    }
  });

  it('超过块长能容纳的明文长度会直接报错', () => {
    const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
    const jwk = publicKey.export({ format: 'jwk' }) as { n?: string; e?: string };
    const nHex = Buffer.from(String(jwk.n), 'base64url').toString('hex');
    const eHex = Buffer.from(String(jwk.e), 'base64url').toString('hex');

    // 1024 位 - 11 字节填充 = 最多 117 字节
    expect(() =>
      rsaPkcs1Encrypt(new TextEncoder().encode('a'.repeat(118)), nHex, eHex, 128),
    ).toThrow('RSA 明文过长');
  });

  it('内置的网易公钥 SPKI 与模数/指数常量一致', () => {
    const der = Buffer.from(NETEASE_RSA_PUBLIC_KEY_SPKI, 'base64');
    // 模数必须是公钥 DER 里连续出现的那段字节
    const modulusBytes = Buffer.from(NETEASE_RSA_MODULUS_HEX, 'hex');
    expect(modulusBytes.length).toBe(128);
    expect(der.includes(modulusBytes)).toBe(true);
    expect(der.length).toBe(162);
    expect(NETEASE_RSA_EXPONENT_HEX).toBe('10001');
    expect(Number.parseInt(NETEASE_RSA_EXPONENT_HEX, 16)).toBe(65537);
  });

  it('rsaEncryptPassword 输出 128 字节密文，且每次随机填充不同', async () => {
    const b64 = await rsaEncryptPassword('S3cret-Passw0rd');
    const raw = Buffer.from(b64, 'base64');
    expect(raw.length).toBe(128);
    // PKCS#1 v1.5 用随机 PS 填充，所以同样的密码每次密文都不一样
    expect(await rsaEncryptPassword('S3cret-Passw0rd')).not.toBe(b64);
  });
});
