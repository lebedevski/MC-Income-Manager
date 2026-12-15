/**
 * GitHub 更新检测
 *
 * 拉取仓库最新 Release（非 draft / 非 prerelease），和当前打包版本比较。
 * - Windows (Tauri)：走 Rust 命令 github_latest_release（避开 WebView 的跨域限制）
 * - Android / iOS / Web：直接 fetch GitHub API（GitHub 支持跨域）
 */
import { detectRuntimePlatform } from './platform';

export const GITHUB_REPO = 'lebedevski/MC-Income-Manager';
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const GITHUB_LATEST_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

declare const __APP_VERSION__: string | undefined;

function readAppVersion(): string {
  if (typeof __APP_VERSION__ === 'string' && __APP_VERSION__) return __APP_VERSION__;
  return '0.0.0';
}

/** 当前应用版本（构建时从 package.json 注入） */
export const APP_VERSION: string = readAppVersion();

export interface UpdateInfo {
  currentVersion: string;
  /** 最新版本号（已去掉前导 v），如 1.3.1 */
  latestVersion: string;
  /** 发布标题 */
  name: string;
  /** 发布页地址 */
  url: string;
  /** 更新说明（Markdown 原文） */
  notes: string;
  publishedAt: string;
  hasUpdate: boolean;
}

interface LatestReleasePayload {
  tag_name?: string;
  name?: string;
  html_url?: string;
  body?: string;
  published_at?: string;
}

/** 把 "v1.3.0" / "1.3.0-beta.1" 解析成数字数组 */
export function parseVersion(version: string): number[] {
  const cleaned = String(version ?? '')
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0];
  const parts = cleaned.split('.').map((p) => Number.parseInt(p, 10));
  while (parts.length < 3) parts.push(0);
  return parts.map((n) => (Number.isFinite(n) ? n : 0));
}

/** 比较版本号：a > b 返回 1，a < b 返回 -1，相等返回 0 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

async function fetchLatestRelease(): Promise<LatestReleasePayload> {
  const runtime = detectRuntimePlatform();
  if (runtime === 'tauri') {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<LatestReleasePayload>('github_latest_release');
  }
  const resp = await fetch(GITHUB_LATEST_API, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error(`GitHub 接口返回 ${resp.status}`);
  }
  return (await resp.json()) as LatestReleasePayload;
}

/** 检查 GitHub 上是否有新版本 */
export async function checkForUpdate(): Promise<UpdateInfo> {
  const release = await fetchLatestRelease();
  const latestRaw = String(release?.tag_name ?? '').trim();
  const latestVersion = latestRaw.replace(/^v/i, '');
  const currentVersion = APP_VERSION;
  return {
    currentVersion,
    latestVersion: latestVersion || currentVersion,
    name: String(release?.name ?? `v${latestVersion}`),
    url: String(release?.html_url ?? GITHUB_RELEASES_URL),
    notes: String(release?.body ?? ''),
    publishedAt: String(release?.published_at ?? ''),
    hasUpdate: Boolean(latestVersion) && compareVersions(latestVersion, currentVersion) > 0,
  };
}
