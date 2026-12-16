import { Capacitor, registerPlugin } from '@capacitor/core';
import type { RuntimePlatform } from '../types';
import { loadCookieHeader, loadSavedCookie, replaceCookieInHeader } from './storage';

export interface DingNativePlugin {
  speak(options: { text: string; rate: number; volume: number }): Promise<void>;
  stopSpeaking(): Promise<void>;
  openNeteaseLogin(): Promise<{ cookie: string }>;
  setKeepAlive(options: { enabled: boolean; title: string; text: string }): Promise<void>;
  setIdleTimerDisabled(options: { disabled: boolean }): Promise<void>;
  /** 原生 HTTP（Android 用 HttpURLConnection / iOS 用 URLSession），显式带 Cookie 并回传 Set-Cookie */
  httpRequest(options: {
    url: string;
    method: 'GET' | 'POST';
    body?: string;
    cookieHeader?: string;
  }): Promise<{ status: number; body: string; setCookies: string[] }>;

  /** 读取 WebView / WKWebView 里的 cookie（网页登录后的整套 cookie 在这里） */
  getCookies(options: { url: string }): Promise<{ cookies: string }>;

  /** 用 AndroidKeyStore / Keychain 里的密钥做 AES-GCM 加密，返回 base64 密文 */
  secureEncrypt(options: { plain: string }): Promise<{ data: string }>;
  secureDecrypt(options: { cipher: string }): Promise<{ data: string }>;
}

const DingNative = registerPlugin<DingNativePlugin>('DingNative');

export interface NativeHttpResponse {
  status: number;
  body: string;
  refreshedCookie?: string | null;
}

export function detectRuntimePlatform(): RuntimePlatform {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    return 'tauri';
  }
  if (Capacitor.isNativePlatform()) {
    const p = Capacitor.getPlatform();
    if (p === 'ios') return 'capacitor-ios';
    return 'capacitor-android';
  }
  return 'web';
}

export function getRuntimeLabel(runtime: RuntimePlatform): string {
  switch (runtime) {
    case 'tauri':
      return 'Windows 桌面版';
    case 'capacitor-android':
      return 'Android 客户端';
    case 'capacitor-ios':
      return 'iOS 客户端';
    default:
      return 'Web 预览模式';
  }
}

export function supportsOfficialWebViewLogin(runtime: RuntimePlatform): boolean {
  return runtime === 'tauri' || runtime === 'capacitor-android' || runtime === 'capacitor-ios';
}

function extractNtesSessFromSetCookie(raw: string | string[] | undefined): string | null {
  if (!raw) return null;
  const list = Array.isArray(raw) ? raw : [raw];
  for (const item of list) {
    const match = item.match(/(?:^|,\s*|;\s*)NTES_SESS=([^;,\s]+)/);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

/**
 * 网易通行证登录请求（POST JSON），返回响应体与 Set-Cookie 列表。
 *
 * - Windows (Tauri)：走 Rust 的 `netease_login_request`（reqwest，能看到 Set-Cookie）
 * - Android / iOS：走 CapacitorHttp（原生 OkHttp，不受 CORS 影响）
 * - 浏览器开发模式：直接 fetch（会被 CORS 拦，仅用于看报错）
 */
export async function platformLoginPost(
  url: string,
  body: string,
  cookie?: string,
): Promise<{ status: number; body: string; setCookies: string[] }> {
  const runtime = detectRuntimePlatform();
  const cookieHeader = cookie?.trim();

  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<{ status: number; body: string; setCookies: string[] }>(
      'netease_login_request',
      { url, body, cookie: cookieHeader ?? '' },
    );
    return { status: res.status, body: res.body, setCookies: res.setCookies ?? [] };
  }

  if (runtime === 'capacitor-android' || runtime === 'capacitor-ios') {
    const res = await DingNative.httpRequest({
      url,
      method: 'POST',
      body,
      cookieHeader: cookieHeader ?? '',
    });
    return { status: res.status, body: res.body, setCookies: res.setCookies ?? [] };
  }

  // iOS 也走原生 URLSession（CapacitorHttp 在部分 iOS 版本上同样会丢 Cookie 头）


  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
    body,
  });
  const text = await resp.text();
  const raw = resp.headers.get('set-cookie');
  return { status: resp.status, body: text, setCookies: raw ? [raw] : [] };
}

/**
 * 平台原生加密（记住密码用）：
 * - Windows (Tauri)：DPAPI，密文只能在同一 Windows 用户下解开
 * - Android：AndroidKeyStore 中的 AES/GCM 密钥
 * - iOS：Keychain 中的对称密钥
 * - 浏览器：WebCrypto AES-GCM + localStorage 里的设备密钥（弱保护，仅开发用）
 */
export async function platformSecureEncrypt(plain: string): Promise<string> {
  const runtime = detectRuntimePlatform();

  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('secure_encrypt', { plain });
  }

  if (runtime === 'capacitor-android' || runtime === 'capacitor-ios') {
    const res = await DingNative.secureEncrypt({ plain });
    return res.data;
  }

  return webEncrypt(plain);
}

export async function platformSecureDecrypt(cipher: string): Promise<string> {
  const runtime = detectRuntimePlatform();

  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('secure_decrypt', { cipher });
  }

  if (runtime === 'capacitor-android' || runtime === 'capacitor-ios') {
    const res = await DingNative.secureDecrypt({ cipher });
    return res.data;
  }

  return webDecrypt(cipher);
}

/* ---------------- 浏览器兜底：AES-GCM + 本地设备密钥 ---------------- */

const WEB_KEY_STORAGE = 'mccash.web.secure.key';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function webKey(): Promise<CryptoKey> {
  let raw = localStorage.getItem(WEB_KEY_STORAGE);
  if (!raw) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    raw = toBase64(bytes);
    localStorage.setItem(WEB_KEY_STORAGE, raw);
  }
  return crypto.subtle.importKey('raw', fromBase64(raw).buffer as ArrayBuffer, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

async function webEncrypt(plain: string): Promise<string> {
  const key = await webKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plain),
  );
  return `${toBase64(iv)}.${toBase64(new Uint8Array(cipher))}`;
}

async function webDecrypt(payload: string): Promise<string> {
  const [ivB64, dataB64] = payload.split('.');
  if (!ivB64 || !dataB64) throw new Error('密文格式不正确');
  const key = await webKey();
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(ivB64).buffer as ArrayBuffer },
    key,
    fromBase64(dataB64).buffer as ArrayBuffer,
  );
  return new TextDecoder().decode(plain);
}

/**
 * 接口请求要带整套登录 cookie（NTES_SESS + S_INFO + P_INFO…）。
 * 只发 NTES_SESS 时 mc-launcher 会回 {"status":"no_login"}，表现就是「登录态失效」。
 * 这里以当前 NTES_SESS 为准，其它 cookie 沿用登录时保存的那套。
 */
function parseCookieHeader(header: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of String(header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name) map.set(name, value);
  }
  return map;
}

function joinCookieMap(map: Map<string, string>): string {
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

/** 读取 WebView / WKWebView 的 cookie 存储（网页登录后的全套 cookie 都在里面） */
export async function platformGetWebviewCookies(url = 'https://mcdev.webapp.163.com/'): Promise<string> {
  const runtime = detectRuntimePlatform();
  if (runtime !== 'capacitor-android' && runtime !== 'capacitor-ios') return '';
  try {
    const res = await DingNative.getCookies({ url });
    return String(res?.cookies ?? '');
  } catch {
    return '';
  }
}

/**
 * 接口请求要带整套登录 cookie（NTES_SESS + S_INFO + P_INFO…）。
 * - 账号密码登录：登录时已经拿到整套（存 dsy_cookie_header_v1）
 * - 网页登录 / Cookie 登录：本地可能只有 NTES_SESS，
 *   如果 WebView 的 cookie 存储里有同一套会话，就把其它 cookie 补进来
 */
async function buildCookieHeader(cookieValue: string): Promise<string> {
  const saved = loadCookieHeader();
  // 平台每次响应都会轮换 NTES_SESS，旧值随即失效：一律用本地最新的会话
  const latestSession = loadSavedCookie() || cookieValue;
  let header =
    saved && saved.includes('NTES_SESS=')
      ? replaceCookieInHeader(saved, 'NTES_SESS', latestSession)
      : `NTES_SESS=${latestSession}`;

  if (/(?:^|;\s*)(P_INFO|S_INFO)=/.test(header)) return header;

  const fromWebView = await platformGetWebviewCookies('https://mcdev.webapp.163.com/');
  if (fromWebView) {
    const webMap = parseCookieHeader(fromWebView);
    const webSess = webMap.get('NTES_SESS');
    // 只有 WebView 里的会话和当前 NTES_SESS 一致时才合并，避免切换账号时串 cookie
    if (webSess && webSess === cookieValue) {
      const merged = new Map(webMap);
      for (const [k, v] of parseCookieHeader(header)) merged.set(k, v);
      header = joinCookieMap(merged);
    }
  }
  return header;
}
// 平台的 NTES_SESS 每次响应都会轮换（旧值随后失效）。并发请求会拿着同一个旧 cookie
// 互相打架，导致部分请求 no_login、界面以为是登录失效甚至反复重试 —— 这里把所有
// 接口请求串行化：一次只发一个，拿到 Set-Cookie 更新后再发下一个。
let neteaseRequestQueue: Promise<unknown> = Promise.resolve();
function enqueueNeteaseRequest<T>(task: () => Promise<T>): Promise<T> {
  const run = neteaseRequestQueue.then(task, task);
  neteaseRequestQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function platformHttpGet(
  baseUrl: string,
  pathWithQuery: string,
  cookieValue: string,
): Promise<NativeHttpResponse> {
  return enqueueNeteaseRequest(() => platformHttpGetNow(baseUrl, pathWithQuery, cookieValue));
}

async function platformHttpGetNow(
  baseUrl: string,
  pathWithQuery: string,
  cookieValue: string,
): Promise<NativeHttpResponse> {
  const runtime = detectRuntimePlatform();
  const fullUrl = `${baseUrl.replace(/\/$/, '')}${pathWithQuery.startsWith('/') ? '' : '/'}${pathWithQuery}`;

  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NativeHttpResponse>('netease_request', {
      url: fullUrl,
      cookie: await buildCookieHeader(cookieValue),
    });
  }

  if (runtime === 'capacitor-android' || runtime === 'capacitor-ios') {
    // 两端都走原生 HTTP：显式带 Cookie、回传 Set-Cookie，并自带重定向跟随（iOS 的 URLSession 默认跟随）
    const res = await DingNative.httpRequest({
      url: fullUrl,
      method: 'GET',
      cookieHeader: await buildCookieHeader(cookieValue),
    });
    return {
      status: res.status,
      body: res.body,
      refreshedCookie: extractNtesSessFromSetCookie(res.setCookies),
    };
  }

  // Web dev mode: go through Vite proxy (/netease-api)
  const resp = await fetch(`/netease-api${pathWithQuery.startsWith('/') ? '' : '/'}${pathWithQuery}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'x-netease-cookie': cookieValue,
    },
  });
  const body = await resp.text();
  return {
    status: resp.status,
    body,
    refreshedCookie: null,
  };
}

export async function platformOpenOfficialLogin(): Promise<string> {  const runtime = detectRuntimePlatform();

  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    const { listen } = await import('@tauri-apps/api/event');

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const cleanups: Array<() => void> = [];

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cleanups.forEach((unlisten) => unlisten());
        fn();
      };

      Promise.all([
        listen<string>('netease-login-cookie', (event) => {
          finish(() => resolve(event.payload));
        }),
        listen<string>('netease-login-closed', () => {
          finish(() => reject(new Error('已取消登录')));
        }),
      ])
        .then(([un1, un2]) => {
          cleanups.push(un1, un2);
          return invoke('open_netease_login');
        })
        .catch((err) => {
          finish(() => reject(err instanceof Error ? err : new Error(String(err))));
        });
    });
  }

  if (runtime === 'capacitor-android' || runtime === 'capacitor-ios') {
    const result = await DingNative.openNeteaseLogin();
    if (!result?.cookie) {
      throw new Error('未获取到登录凭证，请重试');
    }
    return result.cookie;
  }

  throw new Error('浏览器预览暂不支持内置网页登录，请使用 Cookie 登录或在 Windows / Android / iOS 客户端中使用');
}

export async function platformNativeSpeak(
  text: string,
  rate: number,
  volume: number,
): Promise<boolean> {
  const runtime = detectRuntimePlatform();

  if (runtime === 'capacitor-android' || runtime === 'capacitor-ios') {
    try {
      await DingNative.speak({ text, rate, volume });
      return true;
    } catch {
      return false;
    }
  }

  if (runtime === 'tauri') {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('native_speak', { text, rate, volume });
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

export async function platformUpdateKeepAlive(
  enabled: boolean,
  title: string,
  text: string,
): Promise<void> {
  const runtime = detectRuntimePlatform();
  if (runtime === 'capacitor-android') {
    try {
      await DingNative.setKeepAlive({ enabled, title, text });
    } catch {
      // ignore if permission not granted yet
    }
  } else if (runtime === 'capacitor-ios') {
    try {
      await DingNative.setIdleTimerDisabled({ disabled: enabled });
    } catch {
      // ignore
    }
  }
}

export async function platformUpdateTray(tooltip: string, minimizeToTray: boolean): Promise<void> {
  const runtime = detectRuntimePlatform();
  if (runtime === 'tauri') {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('update_tray_state', { tooltip, minimizeToTray });
    } catch {
      // ignore
    }
  }
}

/**
 * 用系统浏览器打开链接（结算页 / 开发者平台等）。
 * - Windows (Tauri)：走 Rust 侧的 `open_external`，交给默认浏览器
 * - 移动端 / Web：交给 WebView 自己处理（Android/iOS 会拉起系统浏览器）
 */
export async function platformOpenExternal(url: string): Promise<void> {
  const runtime = detectRuntimePlatform();
  if (runtime === 'tauri') {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_external', { url });
      return;
    } catch {
      // 落到 window.open
    }
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
