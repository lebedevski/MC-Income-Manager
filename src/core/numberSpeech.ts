import type { BroadcastUnit } from '../types';
import { formatRmbForSpeech } from './calc';

function tokenizeUnder10000(n: number, afterHigherPlace: boolean): string[] {
  const safe = Math.floor(n);
  if (safe <= 0) return ['d0'];

  const tokens: string[] = [];
  const q = Math.floor(safe / 1000);
  const b = Math.floor((safe % 1000) / 100);
  const s = Math.floor((safe % 100) / 10);
  const g = safe % 10;

  let needZero = false;

  if (q > 0) {
    tokens.push(`k${q * 1000}`);
  }

  if (b > 0) {
    tokens.push(`h${b * 100}`);
  } else if (q > 0 && (s > 0 || g > 0)) {
    needZero = true;
  }

  if (s > 0) {
    if (needZero) {
      tokens.push('d0');
      needZero = false;
    }
    if (s === 1) {
      // Natural Mandarin: "十五" standalone, "一百一十五" when preceded by higher place
      if (q > 0 || b > 0 || afterHigherPlace) {
        tokens.push('d1', 't10');
      } else {
        tokens.push('t10');
      }
    } else {
      tokens.push(`t${s * 10}`);
    }
  } else if ((q > 0 || b > 0) && g > 0) {
    needZero = true;
  }

  if (g > 0) {
    if (needZero) {
      tokens.push('d0');
    }
    tokens.push(`d${g}`);
  }

  return tokens;
}

/**
 * Convert a non-negative integer into optimal natural 2-syllable Mandarin sprite tokens.
 */
export function integerToSpeechTokens(value: number): string[] {
  const n = Math.max(0, Math.floor(value));
  if (n === 0) return ['d0'];
  if (n < 10000) {
    return tokenizeUnder10000(n, false);
  }

  const wan = Math.floor(n / 10000);
  const rem = n % 10000;
  const tokens: string[] = [];

  if (wan >= 1 && wan <= 9) {
    tokens.push(`w${wan}`);
  } else {
    tokens.push(...integerToSpeechTokens(wan), 'wan');
  }

  if (rem > 0) {
    if (rem < 1000) {
      tokens.push('d0');
    }
    tokens.push(...tokenizeUnder10000(rem, true));
  }

  return tokens;
}

/**
 * Convert a non-negative integer or decimal amount into natural coarticulated Mandarin tokens.
 * Uses fused decimal lead tokens (p0..p9 like "零点", "一点", "两点") whenever natural!
 */
export function numberToSpeechTokens(amount: number): string[] {
  if (!Number.isFinite(amount) || amount <= 0) return ['d0'];

  const formatted = formatRmbForSpeech(amount);
  const [intStr, fracStr] = formatted.split('.');
  const intVal = Number(intStr) || 0;

  if (!fracStr) {
    return integerToSpeechTokens(intVal);
  }

  const fracTokens = fracStr.split('').map((ch) => `d${ch}`);

  // Standalone 0..9 + decimal -> fused natural "零点" / "一点" / "两点" ... "九点"
  if (intVal >= 0 && intVal <= 9) {
    return [`p${intVal}`, ...fracTokens];
  }

  const intTokens = integerToSpeechTokens(intVal);
  const last = intTokens[intTokens.length - 1];
  // Fuse trailing d1/d3..d9 with "点" (keep d2 as "二" + "点" so "12.5" reads "十二点五", not "十两点五")
  if (last && /^d[13-9]$/.test(last)) {
    const digit = last.slice(1);
    return [...intTokens.slice(0, -1), `p${digit}`, ...fracTokens];
  }

  return [...intTokens, 'dot', ...fracTokens];
}

/**
 * Build the complete ordered audio token list for:
 *   "我的世界到账 {amount} {钻石 | 元}"
 * Note: The crisp acoustic "叮！" sound effect plays right before 'prefix' separately!
 */
export function buildAnnouncementTokens(amount: number, unit: BroadcastUnit): string[] {
  const numTokens = numberToSpeechTokens(amount);
  const unitToken = unit === 'diamond' ? 'u_diamond' : 'u_rmb';
  return ['prefix', ...numTokens, unitToken];
}
