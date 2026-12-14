import type {
  BroadcastRecord,
  BroadcastSettings,
  ModDeltaDetail,
  ModIncomeSnapshot,
} from '../types';
import { buildBroadcastText, convertDiamondsToRmb, getBeijingDayWindow } from './calc';

export interface ModBaseline {
  diamonds: number;
  orderCount: number;
  knownOrderIds: string[];
}

export interface MonitorBaselineState {
  dateKey: string;
  lastPollAt: number | null;
  mods: Record<string, ModBaseline>;
}

export interface PollEvaluationResult {
  nextState: MonitorBaselineState;
  /** True when at least one selected mod already had a baseline before this poll */
  isBaselineInitOnly: boolean;
  totalDeltaDiamonds: number;
  totalTodayDiamonds: number;
  modDeltas: ModDeltaDetail[];
  failedMods: string[];
  broadcastRecord: BroadcastRecord | null;
}

export function createEmptyMonitorState(nowMs: number = Date.now()): MonitorBaselineState {
  return {
    dateKey: getBeijingDayWindow(nowMs).dateKey,
    lastPollAt: null,
    mods: {},
  };
}

/**
 * Compare newly fetched per-mod today income snapshots against the previous baseline.
 *
 * Key guarantees:
 * 1. First poll for a mod sets its baseline silently so already-earned revenue from
 *    earlier in the day is never misreported as earned during the last X minutes.
 * 2. When Beijing calendar date rolls over (00:00 UTC+8), baselines reset cleanly so
 *    any new diamonds appearing after midnight are counted as real delta.
 * 3. If a mod fails to fetch due to a transient network error, its previous baseline
 *    is preserved intact (never reset to 0).
 */
export function evaluatePollSnapshots(
  prevState: MonitorBaselineState,
  snapshots: ModIncomeSnapshot[],
  settings: BroadcastSettings,
  nowMs: number = Date.now(),
): PollEvaluationResult {
  const { dateKey } = getBeijingDayWindow(nowMs);
  const isNewDay = prevState.dateKey !== dateKey && prevState.lastPollAt !== null;

  const nextMods: Record<string, ModBaseline> = isNewDay ? {} : { ...prevState.mods };
  const modDeltas: ModDeltaDetail[] = [];
  const failedMods: string[] = [];

  let totalDeltaDiamonds = 0;
  let totalTodayDiamonds = 0;
  let comparedAtLeastOneMod = false;

  for (const snap of snapshots) {
    if (snap.failed) {
      failedMods.push(snap.modName);
      const prev = nextMods[snap.modId];
      if (prev) {
        totalTodayDiamonds += prev.diamonds;
      }
      continue;
    }

    totalTodayDiamonds += snap.todayDiamonds;
    const prev = nextMods[snap.modId];
    const orderIds = snap.orders.map((o) => o.orderId).filter(Boolean);

    if (!prev && !isNewDay) {
      // Initial baseline capture for this mod
      nextMods[snap.modId] = {
        diamonds: snap.todayDiamonds,
        orderCount: snap.orderCount,
        knownOrderIds: orderIds.slice(-300),
      };
      continue;
    }

    comparedAtLeastOneMod = true;
    const prevDiamonds = isNewDay ? 0 : (prev?.diamonds ?? 0);
    const prevOrderCount = isNewDay ? 0 : (prev?.orderCount ?? 0);
    const prevKnownIds = new Set(isNewDay ? [] : (prev?.knownOrderIds ?? []));

    const deltaDiamonds = Math.max(0, snap.todayDiamonds - prevDiamonds);
    let newOrders = Math.max(0, snap.orderCount - prevOrderCount);
    if (orderIds.length > 0 && prevKnownIds.size > 0) {
      const unseenCount = orderIds.filter((id) => !prevKnownIds.has(id)).length;
      if (unseenCount > newOrders) newOrders = unseenCount;
    }

    if (deltaDiamonds > 0) {
      totalDeltaDiamonds += deltaDiamonds;
      modDeltas.push({
        modId: snap.modId,
        modName: snap.modName,
        deltaDiamonds,
        newOrders: newOrders || 1,
      });
    }

    nextMods[snap.modId] = {
      diamonds: snap.todayDiamonds,
      orderCount: snap.orderCount,
      knownOrderIds: orderIds.slice(-300),
    };
  }

  const nextState: MonitorBaselineState = {
    dateKey,
    lastPollAt: nowMs,
    mods: nextMods,
  };

  const isBaselineInitOnly = !comparedAtLeastOneMod;
  const shouldCreateRecord =
    !isBaselineInitOnly && (totalDeltaDiamonds > 0 || !settings.silentWhenZero);

  const windowStart =
    prevState.lastPollAt ?? nowMs - settings.intervalMinutes * 60 * 1000;

  let broadcastRecord: BroadcastRecord | null = null;
  if (shouldCreateRecord) {
    // 平台政策折算需要各作品流水来确定补贴档位 / 税率，这里用本次快照的今日累计值
    const flows = snapshots.map((snap) => ({
      name: snap.modName,
      flow: Math.max(0, snap.todayDiamonds),
    }));
    const convertedRmb = convertDiamondsToRmb(totalDeltaDiamonds, settings, flows);
    const speechText = buildBroadcastText(totalDeltaDiamonds, settings, flows);
    broadcastRecord = {
      id: `${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: nowMs,
      windowStart,
      windowEnd: nowMs,
      deltaDiamonds: totalDeltaDiamonds,
      convertedRmb,
      unit: settings.unit,
      multiplierApplied: settings.applyMultiplier ? settings.multiplier : null,
      speechText,
      modDeltas,
    };
  }

  return {
    nextState,
    isBaselineInitOnly,
    totalDeltaDiamonds,
    totalTodayDiamonds,
    modDeltas,
    failedMods,
    broadcastRecord,
  };
}
