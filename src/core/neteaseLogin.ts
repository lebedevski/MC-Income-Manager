/**
 * 网易账号「邮箱 + 密码」登录（照抄 MCDevManager 的实现）
 *
 * 走的是网易通行证 `dl.reg.163.com` 的四步接口，全程自己算 crypto：
 *
 *   1. POST dl/zj/mail/ini      → 拿 capId（是否需要安全验证）
 *   2. POST dl/zj/mail/powGetP  → 拿 VDF 挑战（即「防刷算力题」）
 *   3. 本地解 VDF（x = x² mod n 循环 t 次）→ 算出 pvParam
 *   4. POST dl/zj/mail/gt       → 拿 ticket
 *   5. POST dl/zj/mail/l        → 真正登录，响应头里的 Set-Cookie 带 NTES_SESS
 *
 * 请求体一律是 `{"encParams": "<SM4(ECB/PKCS7) hex>"}`，密码单独用 RSA(PKCS#1 v1.5) 加密，
 * 密钥与参数来自 MCDevManager：SM4 key `BC60B8B9E4FFEFFA219E5AD77F11F9E2`、
 * pkid `kBSLIYY`、pd `x19_developer`、pkht `mcdev.webapp.163.com`。
 */
import { sm4Encrypt } from './sm4';

export const NETEASE_LOGIN_API = 'https://dl.reg.163.com/';

const SM4_KEY = 'BC60B8B9E4FFEFFA219E5AD77F11F9E2';
/** 网易通行证 RSA 公钥（SPKI base64），模数见下方 RSA_N_HEX */
export const NETEASE_RSA_PUBLIC_KEY_SPKI =
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC5gsH+AA4XWONB5TDcUd+xCz7ejOFHZKlcZDx+pF1i7Gsvi1vjyJoQhRtRSn950x498VUkx7rUxg1/ScBVfrRxQOZ8xFBye3pjAzfb22+RCuYApSVpJ3OO3KsEuKExftz9oFBv3ejxPlYc5yq7YiBO8XlTnQN0Sa4R4qhPO3I2MQIDAQAB';

const PKID = 'kBSLIYY';
const PD = 'x19_developer';
const PKHT = 'mcdev.webapp.163.com';
const CHANNEL = 0;
const TOP_URL = 'https://mcdev.webapp.163.com/#/login/';

/** 可重试的「安全验证」错误码（与 MCDevManager 一致） */
const RECOVERABLE_RET = new Set([803, 804, 805, 806]);

const ID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export interface NeteaseLoginResponse {
  ret: number;
  dt: string;
  msg: string;
  data: Record<string, unknown>;
}

export class NeteaseLoginError extends Error {
  readonly ret: number;
  readonly detail: string;

  constructor(message: string, ret: number, detail = '') {
    super(message);
    this.name = 'NeteaseLoginError';
    this.ret = ret;
    this.detail = detail;
  }
}

/** 登录失败时给用户看的中文提示（节选 MCDevManager 的对照表） */
export function loginErrorMessage(ret: number, detail = '', serverMessage = ''): string {
  const code = detail ? (ret === 401 && (detail === '09' || detail === '10') ? `${ret}${detail}` : `${ret}-${detail}`) : String(ret);

  const table: Record<string, string> = {
    '-2': '网络不佳，请稍后重试',
    '-1': '网络不佳，请稍后重试',
    '0': '网络不佳，请稍后重试',
    '401': '操作超时，请重试',
    '400': '请求参数有误，请稍后重试',
    '404': '网络异常，请稍后重试',
    '405': '本次登录存在异常，请重试或更换网络',
    '408': '已开启登录保护，请先在网易账号管家中完成验证',
    '409': '登录过于频繁，请稍后再试',
    '410': '超过 IP 限制，请稍后再试',
    '411': '账号不存在次数过多，请 5 分钟后再试',
    '413': '邮箱或密码错误',
    '420': '账号不存在',
    '431': '请求错误，请稍后再试',
    '433': '系统繁忙，请稍后再试',
    '441': '需要安全验证，请在浏览器登录后用 Cookie 登录',
    '444': '需要安全验证，请在浏览器登录后用 Cookie 登录',
    '445': '需要安全验证，请在浏览器登录后用 Cookie 登录',
    '447': '需要安全验证，请在浏览器登录后用 Cookie 登录',
    '452': '账号正在注销中，请先撤销注销',
    '453': '账号已经注销，请更换其他账号',
    '503': '服务器繁忙，请稍后再试',
    '505': '尝试次数超限，请稍后再试',
    '691': '操作存在风险，请更换网络后重试',
    '801': '安全验证加载失败，请稍后再试',
    '802': '安全验证加载失败，请稍后再试',
    '803': '安全验证加载失败，请稍后再试',
    '804': '安全验证加载失败，请稍后再试',
    '805': '安全验证加载失败，请稍后再试',
    '806': '安全验证加载失败，请稍后再试',
  };

  if (table[code]) return table[code];
  if (serverMessage && serverMessage.trim()) return serverMessage.trim();
  return `登录失败（ret=${ret}${detail ? `, dt=${detail}` : ''}）`;
}

function randomTid(): string {
  let out = '';
  for (let i = 0; i < 32; i += 1) {
    out += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/* ------------------------------------------------------------------------------------------------
 * RSA(PKCS#1 v1.5) 加密
 *
 * 不能用 WebCrypto：Android WebView / Chromium 的 SubtleCrypto 根本不支持
 * `RSAES-PKCS1-v1_5` 加密（它只给签名用），importKey 会直接抛
 * "Algorithm: Unrecognized name"。所以这里用 BigInt 自己算模幂 + 自己拼 PKCS#1 v1.5 填充，
 * 纯 JS、零依赖，Android / iOS / Windows 行为一致。
 * ---------------------------------------------------------------------------------------------- */

/** 网易通行证公钥的模数（自上面的 SPKI 解出来的 1024 位 N） */
export const NETEASE_RSA_MODULUS_HEX =
  'B982C1FE000E1758E341E530DC51DFB10B3EDE8CE14764A95C643C7EA45D62EC6B2F8B5BE3C89A10851B514A7F79D31E3DF15524C7BAD4C60D7F49C0557EB47140E67CC450727B7A630337DBDB6F910AE600A5256927738EDCAB04B8A1317EDCFDA0506FDDE8F13E561CE72ABB62204EF179539D037449AE11E2A84F3B723631';
export const NETEASE_RSA_EXPONENT_HEX = '10001';
/** 1024 位 = 128 字节 */
const RSA_BLOCK_BYTES = 128;

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let b = base % modulus;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    e >>= 1n;
    b = (b * b) % modulus;
  }
  return result;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
  return hex ? BigInt(`0x${hex}`) : 0n;
}

function bigIntToFixedBytes(value: bigint, length: number): Uint8Array {
  let hex = value.toString(16);
  if (hex.length > length * 2) throw new Error('RSA 输出超出块长');
  hex = hex.padStart(length * 2, '0');
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * RSA PKCS#1 v1.5 加密（块格式 00 || 02 || PS(非零随机) || 00 || M）。
 * 导出给单测用：可以拿任意 n/e 验证填充与模幂。
 */
export function rsaPkcs1Encrypt(
  message: Uint8Array,
  modulusHex: string,
  exponentHex: string,
  blockBytes: number,
): Uint8Array {
  if (message.length > blockBytes - 11) {
    throw new Error('RSA 明文过长');
  }
  const psLength = blockBytes - 3 - message.length;
  const block = new Uint8Array(blockBytes);
  block[0] = 0x00;
  block[1] = 0x02;

  // PS 必须是非零随机字节
  const random = new Uint8Array(psLength);
  let filled = 0;
  while (filled < psLength) {
    const chunk = crypto.getRandomValues(new Uint8Array(psLength * 2));
    for (let i = 0; i < chunk.length && filled < psLength; i += 1) {
      if (chunk[i] !== 0) {
        random[filled] = chunk[i];
        filled += 1;
      }
    }
  }
  block.set(random, 2);
  block[2 + psLength] = 0x00;
  block.set(message, 3 + psLength);

  const n = BigInt(`0x${modulusHex}`);
  const e = BigInt(`0x${exponentHex}`);
  const cipher = modPow(bytesToBigInt(block), e, n);
  return bigIntToFixedBytes(cipher, blockBytes);
}

/** 密码用 RSA(PKCS#1 v1.5) 加密后 base64（纯 JS，Android/iOS/Windows 通用） */
export async function rsaEncryptPassword(password: string): Promise<string> {
  const cipher = rsaPkcs1Encrypt(
    new TextEncoder().encode(password),
    NETEASE_RSA_MODULUS_HEX,
    NETEASE_RSA_EXPONENT_HEX,
    RSA_BLOCK_BYTES,
  );
  return bytesToBase64(cipher);
}

/** MurmurHash3 x86_32（MCDevManager 用它给 VDF 结果签名） */
export function murmurHash3(input: string, seed: number): number {
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  let h = seed >>> 0;
  const len = input.length;
  let i = 0;

  while (i + 4 <= len) {
    let k1 =
      (input.charCodeAt(i + 3) << 24) |
      (input.charCodeAt(i + 2) << 16) |
      (input.charCodeAt(i + 1) << 8) |
      input.charCodeAt(i);
    i += 4;

    k1 = Math.imul(k1, c1);
    k1 = ((k1 << 15) | (k1 >>> 17)) >>> 0;
    k1 = Math.imul(k1, c2);

    h = (h ^ k1) >>> 0;
    h = ((h << 13) | (h >>> 19)) >>> 0;
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }

  if (i < len) {
    let k2 = 0;
    for (let j = 0; j < len - i; j += 1) {
      k2 |= input.charCodeAt(i + j) << (j * 8);
    }
    k2 = Math.imul(k2 >>> 0, c1);
    k2 = ((k2 << 15) | (k2 >>> 17)) >>> 0;
    k2 = Math.imul(k2, c2);
    h = (h ^ k2) >>> 0;
  }

  h = (h ^ len) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h >>> 0;
}

interface PVArgs {
  mod: string;
  t: number;
  puzzle: string;
  x: string;
}

interface PVInfo {
  sid: string;
  hashFunc: string;
  needCheck: boolean;
  args: PVArgs;
  maxTime: number;
  minTime: number;
}

interface PVResult {
  maxTime: number;
  puzzle: string;
  spendTime: number;
  runTimes: number;
  sid: string;
  args: string;
}

function encodeUrlComponent(value: string): string {
  let out = '';
  for (const ch of value) {
    if (/[0-9a-zA-Z\-_.~]/.test(ch)) out += ch;
    else out += `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/**
 * 解 VDF：x = x² mod n，跑 t 次（同时保证至少耗时 minTime、最多 maxTime），
 * 再用 murmur3 对 `runTimes&spendTime&t&x` 签名。
 */
export function solveVdf(info: PVInfo, now: () => number = () => Date.now()): PVResult {
  const modulus = BigInt(`0x${info.args.mod}`);
  const target = info.args.t;
  const minTime = info.minTime || 0;
  const maxTime = info.maxTime || 0;

  let x = BigInt(`0x${info.args.x}`);
  const start = now();
  let count = 0;

  while (count < target || now() - start < minTime) {
    x = (x * x) % modulus;
    count += 1;
    if (maxTime > 0 && now() - start > maxTime) break;
  }

  const spendTime = now() - start;
  const xHex = x.toString(16);
  const payload = [
    `runTimes=${encodeUrlComponent(String(count))}`,
    `spendTime=${encodeUrlComponent(String(spendTime))}`,
    `t=${encodeUrlComponent(String(count))}`,
    `x=${encodeUrlComponent(xHex)}`,
  ].join('&');

  const sign = murmurHash3(payload, count >>> 0);

  return {
    maxTime: info.maxTime,
    puzzle: info.args.puzzle,
    spendTime,
    runTimes: count,
    sid: info.sid,
    args: JSON.stringify({ x: xHex, t: count, sign: String(sign) }),
  };
}

export interface LoginHttpTransport {
  /** POST JSON，返回 status / body / Set-Cookie 列表；cookie 是上一轮拿到的会话 cookie */
  post(
    url: string,
    body: string,
    cookie?: string,
  ): Promise<{ status: number; body: string; setCookies: string[] }>;
}

type LoginJson = { ret?: number | string; dt?: string; msg?: string };

function encParams(payload: unknown): string {
  return sm4Encrypt(JSON.stringify(payload), SM4_KEY);
}

/** 解析 Set-Cookie，塞进 cookie jar（一个头里可能有多条，用逗号分隔） */
export function absorbSetCookies(setCookies: string[], jar: Map<string, string>): void {
  for (const raw of setCookies) {
    const parts = raw.split(/,(?=[^;]+=)/);
    for (const part of parts) {
      const first = part.split(';')[0].trim();
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (name) jar.set(name, value);
    }
  }
}

/** 把 jar 拼成 Cookie 头 */
export function cookieHeaderOf(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

/** 网易接口的 ret 是字符串（"201" / "401"），这里统一转成数字 */
function retOf(json: LoginJson): number {
  const n = Number(json.ret);
  return Number.isFinite(n) ? n : -1;
}

function assertOk(json: LoginJson): void {
  const ret = retOf(json);
  if (ret === 200 || ret === 201) return;
  throw new NeteaseLoginError(loginErrorMessage(ret, json.dt ?? '', json.msg ?? ''), ret, json.dt ?? '');
}

function pickCookie(setCookies: string[], name = 'NTES_SESS'): string | null {
  for (const raw of setCookies) {
    // 一个 Set-Cookie 头里可能塞了多条，用逗号分隔的 “Name=Value; Path=...” 逐条匹配
    const parts = raw.split(/,(?=[^;]+=)/);
    for (const part of parts) {
      const first = part.split(';')[0].trim();
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      if (first.slice(0, eq).trim() === name) {
        const value = first.slice(eq + 1).trim();
        if (value) return value;
      }
    }
  }
  return null;
}

/**
 * 邮箱 + 密码登录，返回 NTES_SESS。
 * 遇到「安全验证」类错误码（803~806）会自动重试，最多 3 次（与 MCDevManager 一致）。
 */
export interface PasswordLoginResult {
  /** NTES_SESS 的值（用来展示/持久化） */
  cookie: string;
  /** 登录拿到的全部 cookie（NTES_SESS、S_INFO、P_INFO、NTES_YD_SESS 等），接口请求要整套带 */
  cookieHeader: string;
}

export async function loginWithPassword(
  email: string,
  password: string,
  transport: LoginHttpTransport,
): Promise<PasswordLoginResult> {
  const un = email.trim();
  if (!un) throw new NeteaseLoginError('请输入邮箱', -1);
  if (!password) throw new NeteaseLoginError('请输入密码', -1);

  const rsaPassword = await rsaEncryptPassword(password);

  let lastError: unknown = null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    // 每次尝试用一个干净的 cookie jar：网易在 ini 那一步会下发会话 cookie
    //（形如 l_s_x19_developerkBSLIYY），后面的 powGetP / gt / l 都要带着它，
    // 否则直接回 401 / dt=04。
    const jar = new Map<string, string>();
    const accessCookies: string[] = [];

    const post = async <T extends LoginJson>(
      path: string,
      payload: unknown,
    ): Promise<{ json: T }> => {
      const res = await transport.post(
        `${NETEASE_LOGIN_API}${path}`,
        JSON.stringify({ encParams: encParams(payload) }),
        cookieHeaderOf(jar) || undefined,
      );
      absorbSetCookies(res.setCookies, jar);
      accessCookies.push(...res.setCookies);
      let json: T;
      try {
        json = JSON.parse(res.body) as T;
      } catch {
        throw new NeteaseLoginError(`登录接口返回异常（HTTP ${res.status}）`, res.status);
      }
      return { json };
    };

    try {
      // 1) 初始化（拿 capId，并领取本次会话 cookie）
      const init = await post<LoginJson & { capId?: string }>('dl/zj/mail/ini', {
        pd: PD,
        pkid: PKID,
        pkht: PKHT,
        channel: CHANNEL,
        topURL: '',
        rtid: randomTid(),
      });
      assertOk(init.json);

      // 2) 拿 VDF 挑战
      const power = await post<LoginJson & { pVInfo?: PVInfo }>('dl/zj/mail/powGetP', {
        pkid: PKID,
        pd: PD,
        un,
        channel: CHANNEL,
        topURL: TOP_URL,
        rtid: randomTid(),
      });
      assertOk(power.json);
      if (!power.json.pVInfo) throw new NeteaseLoginError('登录接口未返回安全验证参数', -1);
      const pvParam = solveVdf(power.json.pVInfo);

      // 3) 拿 ticket
      const ticket = await post<LoginJson & { tk?: string }>('dl/zj/mail/gt', {
        un,
        pd: PD,
        pkid: PKID,
        channel: CHANNEL,
        topURL: TOP_URL,
        rtid: randomTid(),
      });
      assertOk(ticket.json);
      if (!ticket.json.tk) throw new NeteaseLoginError('登录接口未返回 ticket', -1);

      // 4) 正式登录
      const login = await post<LoginJson>('dl/zj/mail/l', {
        un,
        pw: rsaPassword,
        pd: PD,
        l: 0,
        d: 10,
        t: Date.now(),
        tk: ticket.json.tk,
        pwdKeyUp: 1,
        pkid: PKID,
        domains: '',
        pvParam,
        channel: CHANNEL,
        topURL: TOP_URL,
        rtid: randomTid(),
      });
      assertOk(login.json);

      const cookie = pickCookie(accessCookies);
      if (!cookie) {
        throw new NeteaseLoginError('登录成功但没拿到 NTES_SESS，请改用网页登录', -1);
      }

      // 关键：和 MCDevManager 的 Ktor HttpCookies 一样，把登录拿到的整套 cookie 都带上。
      // 只发 NTES_SESS 时 mc-launcher 会回 {"status":"no_login"}（就是「登录态已失效」）。
      const jarParts: string[] = [];
      for (const [name, value] of jar.entries()) {
        if (!value) continue; // 被清空（expires=1970）的 cookie 不要带
        jarParts.push(`${name}=${value}`);
      }
      const cookieHeader = jarParts.join('; ') || `NTES_SESS=${cookie}`;
      return { cookie, cookieHeader };
    } catch (err) {
      lastError = err;
      const ret = err instanceof NeteaseLoginError ? err.ret : -1;
      if (attempt === 2 || !RECOVERABLE_RET.has(ret)) throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new NeteaseLoginError('登录失败', -1);
}
