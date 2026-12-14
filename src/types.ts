export type PlatformType = 'pe' | 'comp';

export type BroadcastUnit = 'diamond' | 'rmb';

/**
 * 钻石 → 人民币的折算方式：
 * - policy：按平台政策逐级折算（生态费 30% → 分成 50/52.5/55% → 返还补贴阶梯 → 劳务报酬税），
 *           即「到手」口径，见 src/core/profit.ts
 * - manual：沿用手动比例（100 钻石 = 1 元）再乘以自定义系数
 */
export type ConversionMode = 'policy' | 'manual';

export type VoicePackId = 'xiaoxiao' | 'xiaoyi' | 'yunxi' | 'alipay';

export type DingStyleId = 'crystal' | 'coin' | 'bell' | 'alipay';

export type RuntimePlatform = 'tauri' | 'capacitor-android' | 'capacitor-ios' | 'web';

export interface ModItem {
  id: string;
  name: string;
  platform: PlatformType;
  /** Whether this mod appears in standard items/categories/{platform} */
  hasNormalChannel: boolean;
  /** Whether this mod also has PE lobby commercialization revenue */
  hasLobbyChannel: boolean;
  price: number;
  priceType: string;
  status: string;
  onlineTime: string;
}

export interface DeveloperProfile {
  nickname: string;
  headImg?: string | null;
  level: number;
  onSaleItemCount: number;
  unExtractIncome?: string;
  isDemo?: boolean;
}

export interface RealtimeOrder {
  orderId: string;
  productName: string;
  price: number;
  priceType: string;
  shipTime: string;
  refundStatus: string;
}

export interface ModIncomeSnapshot {
  modId: string;
  modName: string;
  platform: PlatformType;
  todayDiamonds: number;
  todayPoints: number;
  orderCount: number;
  orders: RealtimeOrder[];
  failed?: boolean;
  errorMsg?: string;
}

export interface BroadcastSettings {
  /** Polling & statistics interval in minutes (X minutes) */
  intervalMinutes: number;
  /** Broadcast currency unit: diamonds or RMB */
  unit: BroadcastUnit;
  /** 钻石 → 元的折算方式：平台政策自动折算（默认）或手动系数 */
  conversionMode: ConversionMode;
  /** Conversion ratio: diamonds per 1 RMB (default 100) */
  diamondPerRmb: number;
  /** Whether to multiply converted RMB by custom multiplier factor (manual mode only) */
  applyMultiplier: boolean;
  /** Multiplier applied after diamond->RMB conversion (default 0.3) */
  multiplier: number;
  /** Play realistic acoustic "叮!" chime sound effect before voice */
  playDingChime: boolean;
  /** Sound effect preset for the "叮!" chime */
  dingStyle: DingStyleId;
  /** Offline bundled neural voice pack */
  voiceId: VoicePackId;
  /** Legacy flag: kept false so TTS does not robotically read the word "叮" */
  speakDingPrefix: boolean;
  /** Stay silent if interval delta is 0 diamonds */
  silentWhenZero: boolean;
  /** Speech rate (0.6 ~ 1.6) */
  speechRate: number;
  /** 语音播报音量 (0.1 ~ 1.0) */
  speechVolume: number;
  /** 结算监听：每月 10 日开放结算时提醒（平台遇节假日顺延） */
  settlementWatch: boolean;
  /** Windows: hide to tray on close */
  minimizeToTray: boolean;
  /** Mobile: keep foreground service / screen awake option */
  keepAwakeMobile: boolean;
  /** Theme preference */
  theme: 'dark' | 'light';
}

export interface ModDeltaDetail {
  modId: string;
  modName: string;
  deltaDiamonds: number;
  newOrders: number;
}

export interface BroadcastRecord {
  id: string;
  timestamp: number;
  windowStart: number;
  windowEnd: number;
  deltaDiamonds: number;
  convertedRmb: number;
  unit: BroadcastUnit;
  multiplierApplied: number | null;
  speechText: string;
  modDeltas: ModDeltaDetail[];
  isTest?: boolean;
}

export const DEFAULT_SETTINGS: BroadcastSettings = {
  intervalMinutes: 5,
  unit: 'diamond',
  conversionMode: 'policy',
  diamondPerRmb: 100,
  applyMultiplier: true,
  multiplier: 0.3,
  playDingChime: true,
  dingStyle: 'crystal',
  voiceId: 'xiaoxiao',
  speakDingPrefix: false,
  silentWhenZero: true,
  speechRate: 1.05,
  speechVolume: 1.0,
  settlementWatch: false,
  minimizeToTray: true,
  keepAwakeMobile: true,
  theme: 'light',
};
