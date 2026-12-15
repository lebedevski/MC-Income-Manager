import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import type { RuntimePlatform } from '../types';
import { loadCookieHeader, replaceCookieInHeader } from './storage';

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

  if (runtime === 'capacitor-android') {
    const res = await DingNative.httpRequest({
      url,
      method: 'POST',
      body,
      cookieHeader: cookieHeader ?? '',
    });
    return { status: res.status, body: res.body, setCookies: res.setCookies ?? [] };
  }

  if (runtime === 'capacitor-ios') {
    const res = await CapacitorHttp.post({
      url,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://mcdev.webapp.163.com/',
        Origin: 'https://mcdev.webapp.163.com',
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      data: body,
      connectTimeout: 20000,
      readTimeout: 20000,
    });
    const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? {});
    const raw = res.headers?.['set-cookie'] ?? res.headers?.['Set-Cookie'] ?? '';
    return {
      status: res.status,
      body: text,
      setCookies: raw ? (Array.isArray(raw) ? raw : [String(raw)]) : [],
    };
  }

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
function buildCookieHeader(cookieValue: string): string {
  const saved = loadCookieHeader();
  if (saved && saved.includes('NTES_SESS=')) {
    return replaceCookieInHeader(saved, 'NTES_SESS', cookieValue);
  }
  return `NTES_SESS=${cookieValue}`;
}
export async function platformHttpGet(
  baseUrl: string,
  pathWithQuery: string,
  cookieValue: string,
): Promise<NativeHttpResponse> {  const runtime = detectRuntimePlatform();
  const fullUrl = `${baseUrl.replace(/\/$/, '')}${pathWithQuery.startsWith('/') ? '' : '/'}${pathWithQuery}`;

  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NativeHttpResponse>('netease_request', {
      url: fullUrl,
      cookie: buildCookieHeader(cookieValue),
    });
  }

  if (runtime === 'capacitor-android') {
    const res = await DingNative.httpRequest({
      url: fullUrl,
      method: 'GET',
      cookieHeader: buildCookieHeader(cookieValue),
    });
    return {
      status: res.status,
      body: res.body,
      refreshedCookie: extractNtesSessFromSetCookie(res.setCookies),
    };
  }

  if (runtime === 'capacitor-ios') {
    const res = await CapacitorHttp.get({
      url: fullUrl,
      headers: {
        Cookie: buildCookieHeader(cookieValue),
        Accept: 'application/json, text/plain, */*',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      connectTimeout: 20000,
      readTimeout: 20000,
    });
    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? {});
    const setCookieHeader =
      res.headers?.['Set-Cookie'] ??
      res.headers?.['set-cookie'] ??
      undefined;
    return {
      status: res.status,
      body,
      refreshedCookie: extractNtesSessFromSetCookie(setCookieHeader),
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
