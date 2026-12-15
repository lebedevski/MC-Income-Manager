import { describe, expect, it } from 'vitest';
import {
  absorbSetCookies,
  cookieHeaderOf,
  loginWithPassword,
  NeteaseLoginError,
  type LoginHttpTransport,
} from '../neteaseLogin';

const VDF_INFO = {
  sid: 'sid-1',
  hashFunc: 'VDF_FUNCTION',
  needCheck: false,
  maxTime: 2000,
  minTime: 0,
  args: { mod: '97', t: 2, puzzle: 'p', x: '2' },
};

function mockTransport() {
  const calls: Array<{ url: string; cookie?: string }> = [];
  const transport: LoginHttpTransport = {
    async post(url, _body, cookie) {
      calls.push({ url, cookie });
      if (url.endsWith('/ini')) {
        return { status: 200, body: '{"ret":"201","capId":"cap","pv":true,"capFlag":0}', setCookies: ['l_s_x=abc; path=/'] };
      }
      if (url.endsWith('/powGetP')) {
        return { status: 200, body: JSON.stringify({ ret: '201', pVInfo: VDF_INFO }), setCookies: [] };
      }
      if (url.endsWith('/gt')) {
        return { status: 200, body: '{"ret":"201","tk":"ticket-1"}', setCookies: [] };
      }
      return { status: 200, body: '{"ret":"200"}', setCookies: ['NTES_SESS=session-123; path=/'] };
    },
  };
  return { transport, calls };
}

describe('neteaseLogin: 登录流程', () => {
  it('ret 是字符串（"201"）也能识别，且后续请求带上 ini 下发的 cookie', async () => {
    const { transport, calls } = mockTransport();
    const result = await loginWithPassword('tester@example.com', 'p@ssw0rd', transport);

    expect(result.cookie).toBe('session-123');
    // 整套 cookie 都要带上（只发 NTES_SESS 会 no_login）
    expect(result.cookieHeader).toContain('l_s_x=abc');
    expect(result.cookieHeader).toContain('NTES_SESS=session-123');
    expect(calls.map((c) => c.url.split('/').pop())).toEqual(['ini', 'powGetP', 'gt', 'l']);
    expect(calls[0].cookie).toBeUndefined();
    expect(calls[1].cookie).toContain('l_s_x=abc');
    expect(calls[2].cookie).toContain('l_s_x=abc');
    expect(calls[3].cookie).toContain('l_s_x=abc');
  });

  it('ret="401", dt="04" 时给出可读错误（而不是 ret=-1）', async () => {
    const transport: LoginHttpTransport = {
      async post() {
        return { status: 200, body: '{"ret":"401","dt":"04"}', setCookies: [] };
      },
    };
    const err = await loginWithPassword('a@b.com', 'pw', transport).catch((e) => e);
    expect(err).toBeInstanceOf(NeteaseLoginError);
    expect((err as NeteaseLoginError).ret).toBe(401);
    expect((err as Error).message).toContain('401');
  });

  it('Set-Cookie 解析支持一个头里塞多条', () => {
    const jar = new Map<string, string>();
    absorbSetCookies(['a=1; path=/, b=2; path=/', 'c=3; path=/'], jar);
    expect(jar.get('a')).toBe('1');
    expect(jar.get('b')).toBe('2');
    expect(jar.get('c')).toBe('3');
    expect(cookieHeaderOf(jar)).toBe('a=1; b=2; c=3');
  });
});
