import type { BroadcastSettings, BroadcastUnit, DingStyleId, VoicePackId } from '../types';
import {
  ALIPAY_SETTLEMENT_OPEN_AUDIO,
  ALIPAY_TOKEN_AUDIO,
  buildAlipayAnnouncementTokens,
  type AlipayToken,
} from './alipayTts';
import { convertDiamondsToRmb } from './calc';
import { buildAnnouncementTokens } from './numberSpeech';
import { detectRuntimePlatform, platformNativeSpeak } from './platform';

interface VoiceManifest {
  sampleRate: number;
  voices: Record<
    string,
    {
      file: string;
      tokens: Record<string, [number, number]>;
    }
  >;
}

let sharedAudioCtx: AudioContext | null = null;
let manifestPromise: Promise<VoiceManifest> | null = null;
const decodedAudioCache = new Map<string, Promise<AudioBuffer>>();
let playbackQueue: Promise<void> = Promise.resolve();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

function loadVoiceManifest(): Promise<VoiceManifest> {
  if (!manifestPromise) {
    manifestPromise = fetch('/audio/voice_manifest.json').then((res) => {
      if (!res.ok) throw new Error(`Failed to load voice manifest: ${res.status}`);
      return res.json() as Promise<VoiceManifest>;
    });
  }
  return manifestPromise;
}

function loadDecodedAudio(url: string, ctx: AudioContext): Promise<AudioBuffer> {
  const existing = decodedAudioCache.get(url);
  if (existing) return existing;

  const task = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`Failed to load audio ${url}: ${res.status}`);
      return res.arrayBuffer();
    })
    .then((arr) => ctx.decodeAudioData(arr.slice(0)));

  decodedAudioCache.set(url, task);
  task.catch(() => decodedAudioCache.delete(url));
  return task;
}

function getSfxUrl(style: DingStyleId): string {
  switch (style) {
    case 'coin':
      return '/audio/ding_coin.mp3';
    case 'bell':
      return '/audio/ding_bell.mp3';
    case 'alipay':
      // 支付宝到账那声「叮」（3 连响），与支付宝音色同源
      return '/audio/alipay/diaoluo_da.mp3';
    case 'crystal':
    default:
      return '/audio/ding_crystal.mp3';
  }
}

/**
 * Play ONLY the standalone acoustic "叮！" chime sound effect (for SFX preview in Settings).
 */
export async function playDingSfxPreview(style: DingStyleId, volume = 1.0): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const buf = await loadDecodedAudio(getSfxUrl(style), ctx);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    gain.gain.value = Math.min(1, Math.max(0.08, volume)) * 0.92;
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(ctx.currentTime + 0.01);
  } catch {
    // Ignore playback errors before user gesture
  }
}

/**
 * Sample-accurate offline neural voice + physical acoustic "叮！" chime playback.
 * Uses pre-rendered Xiaoxiao / Xiaoyi / Yunxi neural voice sprites so Windows,
 * Android, and iOS all sound 100% natural and human-like with zero robotic SAPI TTS!
 */
async function playNeuralRevenueMix(
  amount: number,
  unit: BroadcastUnit,
  settings: Pick<
    BroadcastSettings,
    'playDingChime' | 'dingStyle' | 'voiceId' | 'speechRate' | 'speechVolume'
  >,
): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const manifest = await loadVoiceManifest();
    const voiceId: VoicePackId = settings.voiceId || 'xiaoxiao';
    const voiceMeta = manifest.voices[voiceId] ?? manifest.voices.xiaoxiao;
    if (!voiceMeta) return false;

    const [sfxBuf, voiceBuf] = await Promise.all([
      settings.playDingChime
        ? loadDecodedAudio(getSfxUrl(settings.dingStyle || 'crystal'), ctx)
        : Promise.resolve(null),
      loadDecodedAudio(`/audio/${voiceMeta.file}`, ctx),
    ]);

    const tokens = buildAnnouncementTokens(amount, unit);
    const masterGain = ctx.createGain();
    const safeVol = Math.min(1.0, Math.max(0.1, settings.speechVolume));
    masterGain.gain.value = safeVol;
    masterGain.connect(ctx.destination);

    const startBase = ctx.currentTime + 0.02;
    let cursor = startBase;
    let totalEnd = startBase;

    // 1. Acoustic "叮！" sound effect plays first; voice enters smoothly while bell shimmer decays
    if (sfxBuf) {
      const sfxSrc = ctx.createBufferSource();
      const sfxGain = ctx.createGain();
      sfxSrc.buffer = sfxBuf;
      sfxGain.gain.value = 0.85;
      sfxSrc.connect(sfxGain);
      sfxGain.connect(masterGain);
      sfxSrc.start(startBase);
      totalEnd = Math.max(totalEnd, startBase + sfxBuf.duration);
      // Enter voice while the warm chime ring blooms naturally underneath
      cursor = startBase + (settings.dingStyle === 'coin' ? 0.38 : 0.34);
    }

    // 2. Schedule neural speech tokens with sample-accurate micro-crossfades
    const rate = Math.min(1.45, Math.max(0.7, settings.speechRate || 1.0));
    const fadeSec = 0.011;

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const range = voiceMeta.tokens[tok];
      if (!range) continue;

      const [rawStart, rawEnd] = range;
      const rawDur = Math.max(0.03, rawEnd - rawStart);
      const scaledDur = rawDur / rate;

      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      src.buffer = voiceBuf;
      src.playbackRate.value = rate;

      const fade = Math.min(fadeSec, scaledDur * 0.25);
      g.gain.setValueAtTime(0.001, cursor);
      g.gain.linearRampToValueAtTime(1.0, cursor + fade);
      g.gain.setValueAtTime(1.0, Math.max(cursor + fade, cursor + scaledDur - fade));
      g.gain.linearRampToValueAtTime(0.001, cursor + scaledDur);

      src.connect(g);
      g.connect(masterGain);
      src.start(cursor, rawStart, rawDur);

      totalEnd = Math.max(totalEnd, cursor + scaledDur);

      // Natural Mandarin cadence spacing: slight micro-breath after "我的世界到账", tight flow inside numbers
      if (tok === 'prefix') {
        cursor += scaledDur - 0.006;
      } else {
        cursor += Math.max(0.02, scaledDur - 0.028 / rate);
      }
    }

    const waitMs = Math.max(120, Math.ceil((totalEnd - ctx.currentTime) * 1000) + 60);
    await new Promise<void>((resolve) => window.setTimeout(resolve, waitMs));
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------------------------------------
 * 支付宝「到账」音效包（移植自 sayTheMoney-svelte）
 * 每段音节是独立的 mp3 片段，这里用 Web Audio 逐段解码 + 采样级调度，效果等价于原库的 crunker 拼接，
 * 但不需要任何第三方依赖，也天然支持语速 / 音量 / 三端统一播放。
 * ---------------------------------------------------------------------------------------------- */

interface AlipayClip {
  buffer: AudioBuffer;
  /** 片段内真实人声的起止时间（秒），用于裁掉 TTS 自带的首尾静音 */
  start: number;
  end: number;
}

/** 低于该振幅视为静音 */
const ALIPAY_SILENCE_THRESHOLD = 0.004;
/** 裁静音时保留的余量，避免切掉字头 / 字尾的气息 */
const ALIPAY_HEAD_PADDING = 0.006;
const ALIPAY_TAIL_PADDING = 0.018;

const alipayClipCache = new Map<AlipayToken, Promise<AlipayClip>>();

function findVoiceBounds(buffer: AudioBuffer): { start: number; end: number } {
  const sr = buffer.sampleRate;
  let first = -1;
  let last = -1;

  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      if (Math.abs(data[i]) > ALIPAY_SILENCE_THRESHOLD) {
        if (first < 0 || i < first) first = i;
        last = i;
      }
    }
  }

  if (first < 0 || last <= first) {
    return { start: 0, end: buffer.duration };
  }

  return {
    start: Math.max(0, first / sr - ALIPAY_HEAD_PADDING),
    end: Math.min(buffer.duration, last / sr + ALIPAY_TAIL_PADDING),
  };
}

function loadAlipayClip(token: AlipayToken, ctx: AudioContext): Promise<AlipayClip> {
  const cached = alipayClipCache.get(token);
  if (cached) return cached;

  const task = loadDecodedAudio(ALIPAY_TOKEN_AUDIO[token], ctx).then((buffer) => ({
    buffer,
    ...findVoiceBounds(buffer),
  }));

  alipayClipCache.set(token, task);
  task.catch(() => alipayClipCache.delete(token));
  return task;
}

/** 不同音节之间的自然停顿（秒）：开场后稍作停顿，单位词后略延长 */
function alipayGapAfter(token: AlipayToken): number {
  switch (token) {
    case 'prefix':
      return 0.16;
    case 'intro':
    case 'mc_intro':
      return 0.09;
    case 'wan':
    case 'yi':
      return 0.03;
    case 'dot':
      return 0.004;
    default:
      return 0.018;
  }
}

/**
 * 预热支付宝音效包：提前解码全部音节片段，避免第一次到账时因解码造成延迟。
 * 未选中该音色时调用也安全（只是多一次缓存）。
 */
export async function prefetchAlipayVoice(): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const tokens = Object.keys(ALIPAY_TOKEN_AUDIO) as AlipayToken[];
    await Promise.all(tokens.map((token) => loadAlipayClip(token, ctx)));
  } catch {
    // 预热失败不影响正式播报（正式播报时会重试）
  }
}

/**
 * 播放「到账 X 元」音效：
 *   [叮] + [开场口播] + 逐音节数字 + [元]
 * 开场口播按播报单位切换：钻石模式念「我的世界到账」，人民币模式念「支付宝到账」。
 */
async function playAlipayRevenueMix(
  rmb: number,
  settings: Pick<BroadcastSettings, 'speechRate' | 'speechVolume' | 'unit'>,
): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const tokens = buildAlipayAnnouncementTokens(rmb, {
      intro: settings.unit === 'diamond' ? 'mcdash' : 'alipay',
    });
    const clips = await Promise.all(tokens.map((token) => loadAlipayClip(token, ctx)));

    const masterGain = ctx.createGain();
    masterGain.gain.value = Math.min(1.0, Math.max(0.1, settings.speechVolume || 1));
    masterGain.connect(ctx.destination);

    const rate = Math.min(1.6, Math.max(0.7, settings.speechRate || 1));
    const fadeSec = 0.01;
    let cursor = ctx.currentTime + 0.02;
    let totalEnd = cursor;

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const clip = clips[i];
      const rawDur = Math.max(0.03, clip.end - clip.start);
      const scaledDur = rawDur / rate;

      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = clip.buffer;
      src.playbackRate.value = rate;

      const fade = Math.min(fadeSec, scaledDur * 0.2);
      gain.gain.setValueAtTime(0.001, cursor);
      gain.gain.linearRampToValueAtTime(1.0, cursor + fade);
      gain.gain.setValueAtTime(1.0, Math.max(cursor + fade, cursor + scaledDur - fade));
      gain.gain.linearRampToValueAtTime(0.001, cursor + scaledDur);

      src.connect(gain);
      gain.connect(masterGain);
      src.start(cursor, clip.start, rawDur);

      totalEnd = Math.max(totalEnd, cursor + scaledDur);
      cursor += scaledDur + alipayGapAfter(token) / Math.max(0.9, rate);
    }

    const waitMs = Math.max(120, Math.ceil((totalEnd - ctx.currentTime) * 1000) + 60);
    await new Promise<void>((resolve) => window.setTimeout(resolve, waitMs));
    return true;
  } catch {
    return false;
  }
}

/**
 * 结算通道开放提醒音：播「支付宝结算通道已开放」这段自录素材（约 3 秒）。
 * 素材解码失败时退回「叮」音效，保证仍然有提示。
 */
export async function announceSettlementOpen(
  settings: Pick<BroadcastSettings, 'speechVolume' | 'dingStyle'>,
): Promise<void> {
  const run = async () => {
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const buffer = await loadDecodedAudio(ALIPAY_SETTLEMENT_OPEN_AUDIO, ctx);
      const bounds = findVoiceBounds(buffer);
      const duration = Math.max(0.05, bounds.end - bounds.start);

      const gain = ctx.createGain();
      gain.gain.value = Math.min(1.0, Math.max(0.1, settings.speechVolume || 1));
      gain.connect(ctx.destination);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(gain);
      src.start(ctx.currentTime + 0.02, bounds.start, duration);

      await new Promise<void>((resolve) =>
        window.setTimeout(resolve, Math.ceil((duration + 0.3) * 1000)),
      );
    } catch {
      await playDingSfxPreview(settings.dingStyle || 'crystal', settings.speechVolume);
    }
  };

  playbackQueue = playbackQueue.then(run, run);
  return playbackQueue;
}

function speakFallbackOsTts(text: string, rate: number, volume: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const cleanText = text.replace(/^叮[！!，,\s]*/, '');
    const runtime = detectRuntimePlatform();
    if (runtime === 'capacitor-android' || runtime === 'capacitor-ios') {
      platformNativeSpeak(cleanText, rate, volume).then(() => resolve(), () => resolve());
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    try {
      const u = new SpeechSynthesisUtterance(cleanText);
      u.lang = 'zh-CN';
      u.rate = rate;
      u.volume = volume;
      u.onend = () => resolve();
      u.onerror = () => resolve();
      window.speechSynthesis.speak(u);
    } catch {
      resolve();
    }
  });
}

/**
 * Queue and play a revenue arrival announcement:
 *   - 神经语音包: [Realistic Acoustic "叮！" SFX] + [Offline Studio Neural Voice: "我的世界到账 xx 钻石/元"]
 *   - 支付宝音效包: [支付宝到账] + [逐音节金额] + [元]（按人民币播报，开场自带叮声）
 */
export function announceRevenue(
  diamonds: number,
  settings: Pick<
    BroadcastSettings,
    'unit' | 'conversionMode' | 'diamondPerRmb' | 'applyMultiplier' | 'multiplier' | 'playDingChime' | 'dingStyle' | 'voiceId' | 'speechRate' | 'speechVolume'
  >,
  fallbackText?: string,
): Promise<void> {
  const safeDiamonds = Math.max(0, Math.round(diamonds));
  const rmb = convertDiamondsToRmb(safeDiamonds, settings);
  const isAlipay = settings.voiceId === 'alipay';

  const run = async () => {
    // 支付宝音效包只有「元」的收尾音节，因此固定按人民币口径播报
    const ok = isAlipay
      ? await playAlipayRevenueMix(rmb, settings)
      : await playNeuralRevenueMix(
          settings.unit === 'diamond' ? safeDiamonds : rmb,
          settings.unit,
          settings,
        );
    if (!ok && fallbackText) {
      await speakFallbackOsTts(fallbackText, settings.speechRate, settings.speechVolume);
    }
  };

  playbackQueue = playbackQueue.then(run, run);
  return playbackQueue;
}
