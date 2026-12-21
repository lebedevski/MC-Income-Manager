import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Coins, Copy, RefreshCw, Scale, Sliders } from 'lucide-react';
import type { ModIncomeSnapshot, ModItem } from '../types';
import { getBeijingMonthKey } from '../core/calc';
import { fetchOfficialMonthSummary } from '../core/neteaseApi';
import { describeSettlementStatus, type SettlementStatus } from '../core/settlement';
import {
  calcModuleIncome,
  diamondsToYuan,
  type SettlementNumbers,
} from '../core/moduleIncome';
import type { OfficialMonthSummary } from '../core/officialMonth';
import { incomeTaxOf } from '../core/profit';
import { buildComponentStatement } from '../core/statement';
import { copyTextToClipboard } from '../core/clipboard';
import { loadMonthSummaryCache, saveMonthSummaryCache } from '../core/storage';

/** 月度汇总缓存有效期：本月数据会变 → 10 分钟；历史月份基本不变 → 7 天 */
const MONTH_CACHE_TTL_CURRENT = 10 * 60 * 1000;
const MONTH_CACHE_TTL_PAST = 7 * 24 * 60 * 60 * 1000;

interface IncomeTabProps {
  mods: ModItem[];
  selectedIds: string[];
  snapshots: Record<string, ModIncomeSnapshot>;
  settlement: SettlementStatus | null;
  cookie: string;
  ecoFeeInfo: { rate: number; months: string[]; fromHistory: boolean };
  developerName: string;
  onCookieRefreshed?: (newCookie: string) => void;
}

function formatYuan(value: number, digits = 2): string {
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatPercent(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

/** 最近 12 个月的 YYYY-MM（含本月） */
function recentMonths(count = 12): string[] {
  const now = new Date();
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

/** 组件平台后缀：手游 PE / 端游 PC */
function platformLabelOf(mod: ModItem | undefined): string {
  if (!mod) return '';
  return mod.platform === 'pe' ? 'PE' : 'PC';
}

/** 是否是「钻石组件」：钻石付费 / 联机大厅内购 / 有付费（与模组页的「仅钻石付费」一致） */
function isDiamondMod(mod: ModItem): boolean {
  return mod.priceType === 'diamond' || mod.hasLobbyChannel || mod.price > 0;
}

function joinNumberList(values: number[], digits: number): string {
  const uniq = Array.from(new Set(values.map((v) => Number(v.toFixed(6)))));
  return uniq.map((v) => formatPercent(v, digits)).join(' / ');
}

/** 单个组件的统一折算结果（官方口径或政策估算） */
interface RowCalc {
  mod: ModItem;
  flow: number;
  face: number;
  eco: number;
  ecoRate: number;
  devShare: number;
  incentive: number;
  cash: number;
  tax: number;
  taxPercent: number;
  tech: number;
  usage: number;
  net: number;
  rd: number;
  subsidyPercent: number | null;
  mode: 'official' | 'estimate' | 'policy';
}

/** 多选组件合并后的合计 */
interface MergedCalc {
  face: number;
  eco: number;
  ecoRate: number;
  devShare: number;
  incentive: number;
  cash: number;
  tax: number;
  taxPercent: number;
  tech: number;
  usage: number;
  net: number;
  rdList: number[];
  subsidyList: number[];
  mode: 'official' | 'estimate' | 'policy';
}

export function IncomeTab({
  mods,
  selectedIds,
  snapshots,
  settlement,
  cookie,
  ecoFeeInfo,
  developerName,
  onCookieRefreshed,
}: IncomeTabProps) {
  // 收益分析只保留钻石组件
  const diamondMods = useMemo(() => mods.filter(isDiamondMod), [mods]);
  const modById = useMemo(() => new Map(diamondMods.map((m) => [m.id, m])), [diamondMods]);

  const currentMonth = getBeijingMonthKey();
  const months = useMemo(() => {
    const base = recentMonths(12);
    const extra = (settlement?.rows ?? []).map((r) => r.month).filter(Boolean);
    return Array.from(new Set([...base, ...extra])).sort((a, b) => (a < b ? 1 : -1));
  }, [settlement]);
  const settledMonths = useMemo(
    () => new Set((settlement?.rows ?? []).map((r) => r.month)),
    [settlement],
  );

  const [monthKey, setMonthKey] = useState(currentMonth);
  const [search, setSearch] = useState('');
  const [pickedIds, setPickedIds] = useState<string[]>(() => {
    const sel = selectedIds.filter((id) => modById.has(id));
    if (sel.length > 0) return sel;
    return diamondMods[0] ? [diamondMods[0].id] : [];
  });

  // 官方月度汇总数据（来自 data_analysis/month_detail 系列接口）
  const [summary, setSummary] = useState<OfficialMonthSummary | null>(null);

  /** 只认当前月份的汇总：切月份时旧的 summary 先不用，避免拿上个月流水算这个月 */
  const activeSummary = summary && summary.month === monthKey ? summary : null;
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const summaryKeyRef = useRef('');
  const summaryInFlightRef = useRef('');

  const [flowSource, setFlowSource] = useState<'official' | 'snapshot' | 'manual' | 'none'>('none');
  const [copyHint, setCopyHint] = useState('');

  const [monthFlowDraft, setMonthFlowDraft] = useState('0');
  const [showAdjust, setShowAdjust] = useState(false);

  const isCurrentMonth = monthKey === currentMonth;
  const row = (settlement?.rows ?? []).find((r) => r.month === monthKey);

  // 已选组件（按勾选顺序）
  const pickedMods = useMemo(
    () => pickedIds.map((id) => modById.get(id)).filter((m): m is ModItem => Boolean(m)),
    [pickedIds, modById],
  );

  // 组件列表异步加载后，清理失效选择（并把默认选择限定在钻石组件内）
  useEffect(() => {
    if (diamondMods.length === 0) {
      setPickedIds((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    setPickedIds((prev) => {
      const keep = prev.filter((id) => modById.has(id));
      if (keep.length > 0) return keep;
      const sel = selectedIds.filter((id) => modById.has(id));
      return sel.length > 0 ? sel : [diamondMods[0].id];
    });
  }, [diamondMods, selectedIds, modById]);

  const filteredMods = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return diamondMods;
    return diamondMods.filter(
      (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
  }, [diamondMods, search]);

  // 结算单数字（默认取对账单，可手改）
  const [settleDraft, setSettleDraft] = useState({
    income: '0',
    tax: '0',
    techServiceFee: '0',
    totalUsagePrice: '0',
  });

  // 切换月份/结算单时，把对账单里的真实数字填进输入框
  useEffect(() => {
    setSettleDraft({
      income: String(row?.income ?? 0),
      tax: String(row?.tax ?? 0),
      techServiceFee: String(row?.techServiceFee ?? 0),
      totalUsagePrice: String(row?.totalUsagePrice ?? 0),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey, row?.id]);

  // 回调与 cookie 放进 ref：避免它们变化触发重复拉取
  const cookieRef = useRef(cookie);
  cookieRef.current = cookie;
  const onRefreshedRef = useRef(onCookieRefreshed);
  onRefreshedRef.current = onCookieRefreshed;
  const monthKeyRef = useRef(monthKey);
  monthKeyRef.current = monthKey;

  /** 拉取官方月度汇总（每月只发 5~7 个请求，一次拿全所有组件） */
  const loadSummary = useCallback(async (force = false) => {
    const month = monthKeyRef.current;
    const cookieNow = cookieRef.current;
    if (!cookieNow) {
      setSummary(null);
      summaryKeyRef.current = '';
      return;
    }
    if (!force && (summaryKeyRef.current === month || summaryInFlightRef.current === month)) return;

    // 本地缓存优先：有效期内直接用，不再向服务器重复请求
    if (!force) {
      const cached = loadMonthSummaryCache(month);
      const ttl = month === getBeijingMonthKey() ? MONTH_CACHE_TTL_CURRENT : MONTH_CACHE_TTL_PAST;
      if (cached && Date.now() - cached.at < ttl) {
        summaryKeyRef.current = month;
        setSummary(cached.summary);
        setSummaryError(null);
        setSummaryLoading(false);
        return;
      }
    }

    summaryInFlightRef.current = month;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const s = await fetchOfficialMonthSummary(cookieNow, month, onRefreshedRef.current);
      if (monthKeyRef.current !== month) return; // 切了月份，丢弃过期响应
      summaryKeyRef.current = month;
      setSummary(s);
      saveMonthSummaryCache(month, s);
      if (s.totalDiamond > 0) setMonthFlowDraft(String(s.totalDiamond));
    } catch (err) {
      if (monthKeyRef.current !== month) return;
      setSummary(null);
      summaryKeyRef.current = '';
      setSummaryError(err instanceof Error ? err.message : '获取官方月度数据失败');
    } finally {
      if (summaryInFlightRef.current === month) summaryInFlightRef.current = '';
      if (monthKeyRef.current === month) setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [monthKey, cookie, loadSummary]);

  /** 手动改过的组件流水（key = 月份|组件ID） */
  const overrideRef = useRef<Record<string, number>>({});
  const [, setFlowTick] = useState(0);
  const bumpFlow = () => setFlowTick((v) => v + 1);

  const officialRowByIid = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of activeSummary?.rows ?? []) map.set(r.iid, r.totalDiamond);
    return map;
  }, [activeSummary]);

  const useOfficial = Boolean(activeSummary && activeSummary.rows.length > 0);

  /** 某个组件当月流水：手动 > 官方月度数据 > 本月今日累计（演示/未登录兜底）> 0 */
  const flowOf = useCallback(
    (modId: string): number => {
      const override = overrideRef.current[`${monthKey}|${modId}`];
      if (override !== undefined) return override;
      const official = officialRowByIid.get(modId);
      if (official !== undefined) return official;
      if (isCurrentMonth) return snapshots[modId]?.todayDiamonds ?? 0;
      return 0;
    },
    [monthKey, officialRowByIid, isCurrentMonth, snapshots],
  );

  const hasManualFlow = pickedMods.some(
    (m) => overrideRef.current[`${monthKey}|${m.id}`] !== undefined,
  );

  // 数据来源提示
  useEffect(() => {
    if (hasManualFlow) {
      setFlowSource('manual');
    } else if (useOfficial) {
      setFlowSource('official');
    } else if (!cookie && isCurrentMonth) {
      const hasSnapshot = pickedMods.some((m) => (snapshots[m.id]?.todayDiamonds ?? 0) > 0);
      setFlowSource(hasSnapshot ? 'snapshot' : 'none');
    } else {
      setFlowSource('none');
    }
  }, [hasManualFlow, useOfficial, cookie, isCurrentMonth, pickedMods, snapshots]);

  const pickedTotalFlow = useMemo(
    () => pickedMods.reduce((sum, m) => sum + flowOf(m.id), 0),
    [pickedMods, flowOf],
  );

  const accountTotalFlow = useMemo(() => {
    const manual = Number(monthFlowDraft);
    if (Number.isFinite(manual) && manual > 0) return manual;
    if (activeSummary && activeSummary.totalDiamond > 0) return activeSummary.totalDiamond;
    return pickedTotalFlow;
  }, [monthFlowDraft, activeSummary, pickedTotalFlow]);

  // 有官方结算单的月份以结算单为准；历史月份手动填了结算单数字也按结算口径
  const hasOfficialSettlement = Boolean(row);
  const manualSettleHasData =
    !isCurrentMonth &&
    (Number(settleDraft.income) > 0 ||
      Number(settleDraft.tax) > 0 ||
      Number(settleDraft.techServiceFee) > 0 ||
      Number(settleDraft.totalUsagePrice) > 0);
  const hasSettlement = hasOfficialSettlement || manualSettleHasData;

  const settlementNumbers: SettlementNumbers | undefined = hasSettlement
    ? {
        income: Number(settleDraft.income) || 0,
        tax: Number(settleDraft.tax) || 0,
        techServiceFee: Number(settleDraft.techServiceFee) || 0,
        totalUsagePrice: Number(settleDraft.totalUsagePrice) || 0,
        playPlanIncome: row?.playPlanIncome ?? 0,
      }
    : undefined;

  const ecoFeeRate = ecoFeeInfo.rate;

  /** 有结算单的月份（官方行或手填）：直接用结算单字段按流水占比分摊 */
  const settledFields = hasSettlement && row ? row : null;

  /** 未结算月份估算优惠津贴：历史结算单里 优惠津贴 ÷ 钻石总流水 的加权平均（元/钻石） */
  const incentivePerDiamond = useMemo(() => {
    let sum = 0;
    let flow = 0;
    for (const r of settlement?.rows ?? []) {
      if (r.month >= '2026-01' && r.totalDiamond > 0 && r.incentiveIncome > 0) {
        sum += r.incentiveIncome;
        flow += r.totalDiamond;
      }
    }
    return flow > 0 ? sum / flow : 0;
  }, [settlement]);

  /** 组件占比的分母：官方月度总流水 > 结算单 total_diamond > 手填全站流水 */
  const shareDenominator = useMemo(() => {
    if (activeSummary && activeSummary.totalDiamond > 0) return activeSummary.totalDiamond;
    if (settledFields && settledFields.totalDiamond > 0) return settledFields.totalDiamond;
    return accountTotalFlow;
  }, [activeSummary, settledFields, accountTotalFlow]);

  /** 逐个组件算：结算月份按结算单字段分摊，未结算按官方月度流水 + Rd + 生态费率估算 */
  const perMod: RowCalc[] = useMemo(
    () =>
      pickedMods.map((mod) => {
        const flow = flowOf(mod.id);
        const face = flow / 100;
        const share = shareDenominator > 0 ? Math.min(1, flow / shareDenominator) : 0;

        if (settledFields) {
          // ---- 已结算 / 有结算单：月流水、生态费、分成、津贴、税、费都来自结算单 ----
          const totalFlow =
            settledFields.totalDiamond > 0 ? settledFields.totalDiamond : shareDenominator;
          const monthEcoRate = totalFlow > 0 ? settledFields.channelIpCost / totalFlow : ecoFeeRate;
          const rd =
            settledFields.sharableFlow > 0 && settledFields.developerShare > 0
              ? settledFields.developerShare / settledFields.sharableFlow
              : activeSummary?.rd ?? 0.5;
          const cashTotal = Number(settleDraft.income) || 0;
          const incentiveTotal = settledFields.incentiveIncome;
          const devShare = Math.max(0, cashTotal - incentiveTotal) * share;
          const incentive = incentiveTotal * share;
          const cash = cashTotal * share;
          const tax = (Number(settleDraft.tax) || 0) * share;
          const tech = (Number(settleDraft.techServiceFee) || 0) * share;
          const usage = (Number(settleDraft.totalUsagePrice) || 0) * share;
          const eco = face * monthEcoRate;
          const net = Math.max(0, cash - tax - tech - usage);
          return {
            mod,
            flow,
            face,
            eco,
            ecoRate: monthEcoRate,
            devShare,
            incentive,
            cash,
            tax,
            taxPercent: cash > 0 ? tax / cash : 0,
            tech,
            usage,
            net,
            rd,
            subsidyPercent: null,
            mode: 'official' as const,
          };
        }

        if (useOfficial && activeSummary) {
          // ---- 未结算（如本月）：官方月度总流水 + 官方 Rd + 已结算月份的生态费率 ----
          const rd = activeSummary.rd;
          const e = ecoFeeRate;
          const devShare = face * (1 - e) * rd;
          const incentive = flow * incentivePerDiamond;
          const cash = devShare + incentive;
          const tax = incomeTaxOf(cash);
          const eco = face * e;
          const net = Math.max(0, cash - tax);
          return {
            mod,
            flow,
            face,
            eco,
            ecoRate: e,
            devShare,
            incentive,
            cash,
            tax,
            taxPercent: cash > 0 ? tax / cash : 0,
            tech: 0,
            usage: 0,
            net,
            rd,
            subsidyPercent: null,
            mode: 'estimate' as const,
          };
        }

        // ---- 演示模式 / 没有任何官方数据：回退到政策估算 ----
        const res = calcModuleIncome({
          moduleFlow: flow,
          monthTotalFlow: Math.max(accountTotalFlow, flow),
          settlement: settlementNumbers,
          ecoFeeRate,
        });
        const est = res.estimate;
        return {
          mod,
          flow,
          face: est.faceValue,
          eco: est.ecoFee,
          ecoRate: ecoFeeRate,
          devShare: est.developerShare,
          incentive: est.moduleSubsidy,
          cash: est.developerShare + est.moduleSubsidy,
          tax: est.tax,
          taxPercent: est.preTax > 0 ? est.tax / est.preTax : 0,
          tech: 0,
          usage: 0,
          net: est.net,
          rd: est.shareTier,
          subsidyPercent: est.subsidyPercent,
          mode: 'policy' as const,
        };
      }),
    [
      pickedMods,
      flowOf,
      useOfficial,
      activeSummary,
      settledFields,
      shareDenominator,
      incentivePerDiamond,
      settleDraft,
      settlementNumbers,
      ecoFeeRate,
      accountTotalFlow,
    ],
  );

  const merged: MergedCalc = useMemo(() => {
    const agg: MergedCalc = {
      face: 0,
      eco: 0,
      ecoRate: ecoFeeRate,
      devShare: 0,
      incentive: 0,
      cash: 0,
      tax: 0,
      taxPercent: 0,
      tech: 0,
      usage: 0,
      net: 0,
      rdList: [],
      subsidyList: [],
      mode: 'policy',
    };
    for (const item of perMod) {
      agg.face += item.face;
      agg.eco += item.eco;
      agg.devShare += item.devShare;
      agg.incentive += item.incentive;
      agg.cash += item.cash;
      agg.tax += item.tax;
      agg.tech += item.tech;
      agg.usage += item.usage;
      agg.net += item.net;
      agg.rdList.push(item.rd);
      if (item.subsidyPercent !== null) agg.subsidyList.push(item.subsidyPercent);
    }
    agg.ecoRate = agg.face > 0 ? agg.eco / agg.face : ecoFeeRate;
    agg.taxPercent = agg.cash > 0 ? agg.tax / agg.cash : 0;
    agg.mode = perMod.some((p) => p.mode === 'official')
      ? 'official'
      : perMod.some((p) => p.mode === 'estimate')
        ? 'estimate'
        : 'policy';
    return agg;
  }, [perMod, ecoFeeRate]);
  const netRate = merged.face > 0 ? merged.net / merged.face : 0;

  /** 政策估算到手（用于对照，折叠里展示） */
  const policyEstimateNet = useMemo(() => {
    let total = 0;
    for (const p of perMod) {
      const est = calcModuleIncome({
        moduleFlow: p.flow,
        monthTotalFlow: Math.max(accountTotalFlow, p.flow),
        settlement: settlementNumbers,
        ecoFeeRate,
      }).estimate;
      total += est.net;
    }
    return total;
  }, [perMod, accountTotalFlow, settlementNumbers, ecoFeeRate]);

  const officialEcoRate = activeSummary?.ecoRate ?? null;

  const pickedNamesLabel = useMemo(
    () => pickedMods.map((m) => `${m.name}-${platformLabelOf(m)}`).join('、'),
    [pickedMods],
  );

  const currentDayText = new Date(Date.now() + 8 * 60 * 60 * 1000).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  /** 生成结算单文本 */
  const statementForSelection = useCallback((): string => {
    if (pickedMods.length === 0) return '';
    const isSingle = pickedMods.length === 1;
    const componentName = isSingle ? pickedMods[0].name : pickedNamesLabel;
    const platformLabel = isSingle ? platformLabelOf(pickedMods[0]) : '';
    const base = { componentName, platformLabel, monthKey, developerName };

    const platformCut = Math.max(0, merged.face - merged.eco - merged.cash);
    const techFee = platformCut + merged.tech;
    const net = Math.max(0, merged.face - merged.eco - techFee - merged.tax - merged.usage);
    return buildComponentStatement({
      ...base,
      totalIncome: merged.face,
      incomeTax: merged.tax,
      incomeTaxPercent: merged.taxPercent,
      techServiceFee: techFee,
      usageFee: merged.usage,
      ecoFee: merged.eco,
      net,
    });
  }, [pickedMods, pickedNamesLabel, monthKey, developerName, merged]);

  const copyStatement = async () => {
    const text = statementForSelection();
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    setCopyHint(ok ? '已复制结算单' : '复制失败，请手动长按选择文本');
    window.setTimeout(() => setCopyHint(''), 2500);
  };

  const togglePick = (id: string) => {
    setPickedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const pickAllVisible = () => {
    setPickedIds((prev) => Array.from(new Set([...prev, ...filteredMods.map((m) => m.id)])));
  };
  const clearPicked = () => setPickedIds([]);

  const flowStatusText = summaryLoading
    ? '正在获取官方月度数据…'
    : flowSource === 'official'
      ? '官方月度数据'
      : flowSource === 'manual'
        ? '已手动修改'
        : flowSource === 'snapshot'
          ? '用今日累计近似（演示/未登录）'
          : summaryError
            ? '官方数据获取失败，按政策估算'
            : '未取到，可手填';

  const showSettledText = hasOfficialSettlement
    ? `官方已给出结算（${describeSettlementStatus(row?.status ?? '')}）`
    : null;

  return (
    <div className="pref-stack">
      {/* 1. 选择作品（搜索 + 多选） + 结算月份 */}
      <section className="fl-card">
        <div className="fl-card-head">
          <span className="fl-card-label">
            <Calculator size={15} />
            组件收益测算
          </span>
          <span className="soft-pill">
            {hasOfficialSettlement
              ? `已结算 · ${describeSettlementStatus(row?.status ?? '')}`
              : useOfficial
                ? isCurrentMonth
                  ? '本月 · 官方数据'
                  : '官方月度数据'
                : isCurrentMonth
                  ? '本月 · 估算'
                  : '历史月份 · 估算'}
          </span>
        </div>

        <div className="pref-stack">
          <div className="pref-row">
            <div>
              <div className="pref-title">钻石组件（可多选，多选自动合并）</div>
              <div className="pref-desc">
                已选 {pickedMods.length} 个 · 只显示钻石组件，搜索后勾选要算的组件
              </div>
            </div>
            <div className="chip-row">
              <button type="button" className="fl-btn sm" onClick={pickAllVisible}>
                全选
              </button>
              <button type="button" className="fl-btn sm" onClick={clearPicked}>
                清空
              </button>
            </div>
          </div>

          <input
            type="search"
            className="fl-num-input"
            placeholder="搜索钻石组件名称或 ID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: '100%' }}
          />

          <div
            style={{
              maxHeight: 220,
              overflowY: 'auto',
              border: '1px solid var(--border, rgba(127,127,127,.28))',
              padding: '2px 6px',
            }}
          >
            {filteredMods.length === 0 && (
              <div className="pref-desc" style={{ padding: '8px 2px' }}>
                {diamondMods.length === 0 ? '没有钻石组件' : '没有匹配的组件'}
              </div>
            )}
            {filteredMods.map((m) => (
              <label
                key={m.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 2px',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={pickedIds.includes(m.id)}
                  onChange={() => togglePick(m.id)}
                />
                <span style={{ flex: 1, fontSize: 13 }}>{m.name}</span>
                <span className="pref-desc omit" style={{ maxWidth: 120 }}>
                  {m.platform === 'pe' ? '手游 PE' : '端游 PC'}
                </span>
              </label>
            ))}
          </div>

          {pickedMods.length > 0 && (
            <div className="pref-desc" style={{ wordBreak: 'break-all' }}>
              已选：{pickedNamesLabel}
            </div>
          )}

          <div className="pref-row">
            <div>
              <div className="pref-title">结算月份</div>
              <div className="pref-desc">
                {showSettledText
                  ? `${showSettledText}，按平台数据折算`
                  : summaryError
                    ? `官方月度数据获取失败：${summaryError}（已回退到政策估算）`
                    : isCurrentMonth
                      ? '本月尚未正式结算，按官方当月数据预估'
                      : '按官方月度数据分析'}
              </div>
            </div>
            <select
              className="fl-num-input"
              style={{ minWidth: 190 }}
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
            >
              {months.map((m) => (
                <option key={m} value={m}>
                  {m}
                  {m === currentMonth ? '（本月）' : settledMonths.has(m) ? '（已结算）' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="pref-row">
            <div className="pref-desc">
              已选组件当月流水合计：
              <strong className="tabular">{pickedTotalFlow.toLocaleString('zh-CN')} 钻石</strong>
              {' ｜ '}
              {flowStatusText}
            </div>
            <div className="chip-row">
              <button
                type="button"
                className="fl-btn sm"
                onClick={() => void loadSummary(true)}
                disabled={summaryLoading}
              >
                <RefreshCw size={13} className={summaryLoading ? 'spin' : ''} />
                重新获取
              </button>
              <button
                type="button"
                className={`fl-btn sm ${showAdjust ? 'primary' : ''}`}
                onClick={() => setShowAdjust((v) => !v)}
              >
                <Sliders size={13} />
                调整数值
              </button>
            </div>
          </div>

          {!cookie && <div className="pref-desc">登录后才能自动拉流水；也可以点「调整数值」手动填。</div>}
          {diamondMods.length === 0 && (
            <div className="pref-desc" style={{ color: '#e5484d' }}>
              当前没有钻石付费的组件。
            </div>
          )}
          {pickedMods.length === 0 && diamondMods.length > 0 && (
            <div className="pref-desc" style={{ color: '#e5484d' }}>
              请至少勾选一个组件。
            </div>
          )}
        </div>
      </section>

      {/* 2. 手动调整 */}
      {showAdjust && (
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Sliders size={15} />
              手动调整
            </span>
          </div>
          <div className="pref-stack">
            <div className="pref-row">
              <span className="pref-desc">账号当月钻石总流水（决定分成比例 Rd 与生态费率）</span>
              <input
                type="number"
                min={0}
                className="fl-num-input tabular"
                style={{ width: 150 }}
                value={monthFlowDraft}
                onChange={(e) => setMonthFlowDraft(e.target.value)}
              />
            </div>

            <div className="pref-desc" style={{ marginTop: 4 }}>
              各组件当月流水（钻石，可手动改）：
            </div>
            {pickedMods.map((m) => (
              <div className="pref-row" key={m.id}>
                <span className="pref-desc omit" style={{ maxWidth: 190 }} title={m.name}>
                  {m.name}
                </span>
                <input
                  type="number"
                  min={0}
                  className="fl-num-input tabular"
                  style={{ width: 150 }}
                  value={String(flowOf(m.id))}
                  onChange={(e) => {
                    overrideRef.current[`${monthKey}|${m.id}`] = Number(e.target.value) || 0;
                    bumpFlow();
                  }}
                />
              </div>
            ))}

            {!isCurrentMonth && (
              <>
                <div className="pref-desc" style={{ marginTop: 4 }}>
                  结算单数字（已结算月份默认为平台对账单，可改成你手上的真实数字）：
                </div>
                {(
                  [
                    ['income', '税前收益 income（元）'],
                    ['tax', '个税 tax（元）'],
                    ['techServiceFee', '技术服务费（元）'],
                    ['totalUsagePrice', '资源使用费（元）'],
                  ] as const
                ).map(([key, label]) => (
                  <div className="pref-row" key={key}>
                    <span className="pref-desc">{label}</span>
                    <input
                      type="number"
                      step="0.01"
                      className="fl-num-input tabular"
                      style={{ width: 150 }}
                      value={settleDraft[key]}
                      onChange={(e) => setSettleDraft((prev) => ({ ...prev, [key]: e.target.value }))}
                    />
                  </div>
                ))}
              </>
            )}
          </div>
        </section>
      )}

      {/* 3. 折算结果（统一展示：官方口径优先，没有官方数据才走政策估算） */}
      <section className="fl-card">
        <div className="fl-card-head">
          <span className="fl-card-label">
            <Scale size={15} />
            {hasSettlement ? `${monthKey} 折算到手` : isCurrentMonth ? '本月预估到手' : '月度到手'}
          </span>
          <span className="soft-pill primary tabular">到手率 {formatPercent(netRate, 2)}</span>
        </div>

        <div className="pref-stack">
          <div className="pref-row">
            <span className="pref-desc">
              流水面额（{pickedTotalFlow.toLocaleString('zh-CN')} 钻石 ÷ 100）
            </span>
            <span className="tabular" style={{ fontWeight: 700 }}>
              ¥{formatYuan(merged.face)}
            </span>
          </div>
          <div className="pref-row">
            <span className="pref-desc">① 生态费 {formatPercent(merged.ecoRate, 2)}</span>
            <span className="tabular">−¥{formatYuan(merged.eco)}</span>
          </div>
          <div className="pref-row">
            <span className="pref-desc">
              ② 开发者分成 {joinNumberList(merged.rdList, 1)}
              {merged.mode === 'policy' && merged.subsidyList.length > 0
                ? ` + 返还补贴 ${joinNumberList(merged.subsidyList, 0)}`
                : ''}
            </span>
            <span className="tabular">= ¥{formatYuan(merged.devShare)}</span>
          </div>
          <div className="pref-row">
            <span className="pref-desc">③ 优惠津贴（激励）</span>
            <span className="tabular">+¥{formatYuan(merged.incentive)}</span>
          </div>
          <div className="pref-row">
            <span className="pref-desc">④ 劳务报酬税（{formatPercent(merged.taxPercent, 2)}）</span>
            <span className="tabular">−¥{formatYuan(merged.tax)}</span>
          </div>
          <div className="pref-row">
            <span className="pref-desc">⑤ 技术服务费</span>
            <span className="tabular">−¥{formatYuan(merged.tech)}</span>
          </div>
          <div className="pref-row">
            <span className="pref-desc">⑥ 资源使用费（扣款）</span>
            <span className="tabular">−¥{formatYuan(merged.usage)}</span>
          </div>
          <div
            className="pref-row"
            style={{ borderTop: '1px solid var(--border, rgba(127,127,127,.18))', paddingTop: 8 }}
          >
            <span className="pref-title">{hasSettlement ? '实际到手' : '预计到手'}</span>
            <span className="tabular" style={{ fontWeight: 800, color: 'var(--primary)' }}>
              ¥{formatYuan(merged.net)}
            </span>
          </div>

          <details className="pref-fold">
            <summary>口径明细（反推生态费率 / 政策估算对比）</summary>
            <div className="pref-stack" style={{ marginTop: 8 }}>
              <div className="pref-row">
                <span className="pref-desc">反推平台实际生态费率</span>
                <span className="tabular">
                  {officialEcoRate === null ? '数据不足' : formatPercent(officialEcoRate, 2)}
                </span>
              </div>
              {activeSummary && (
                <>
                  <div className="pref-row">
                    <span className="pref-desc">
                      账号钻石总流水 / 单作品最高（决定 Rd = {formatPercent(activeSummary.rd, 1)}）
                    </span>
                    <span className="tabular">
                      {activeSummary.totalDiamond.toLocaleString('zh-CN')} /{' '}
                      {activeSummary.maxSingleDiamond.toLocaleString('zh-CN')}
                    </span>
                  </div>
                  <div className="pref-row">
                    <span className="pref-desc">账号开发者分成合计（钻石）</span>
                    <span className="tabular">
                      {activeSummary.developerShare.toLocaleString('zh-CN')}
                    </span>
                  </div>
                  {activeSummary.incentiveIncome > 0 && (
                    <div className="pref-row">
                      <span className="pref-desc">账号优惠津贴合计（钻石）</span>
                      <span className="tabular">
                        {activeSummary.incentiveIncome.toLocaleString('zh-CN')}
                      </span>
                    </div>
                  )}
                </>
              )}
              <div className="pref-row">
                <span className="pref-desc">政策估算到手（对照）</span>
                <span className="tabular">¥{formatYuan(policyEstimateNet)}</span>
              </div>
              <div className="pref-desc">
                与政策估算相比：{policyEstimateNet >= merged.net ? '估算高估' : '估算低估'} ¥
                {formatYuan(Math.abs(policyEstimateNet - merged.net))}（
                {merged.net > 0
                  ? formatPercent(Math.abs(policyEstimateNet - merged.net) / merged.net, 1)
                  : '—'}
                ）
              </div>
            </div>
          </details>
        </div>
      </section>

      {/* 4. 折算方式汇总 + 一键复制 */}
      <section className="fl-card">
        <div className="fl-card-head">
          <span className="fl-card-label">
            <Coins size={15} />
            折算方式
          </span>
          <div className="chip-row">
            <button
              type="button"
              className="fl-btn sm"
              onClick={() => void copyStatement()}
              disabled={pickedMods.length === 0}
            >
              <Copy size={13} />
              复制结算单
            </button>
          </div>
        </div>
        <div className="pref-desc" style={{ lineHeight: 1.9 }}>
          {(merged.mode === 'official' || merged.mode === 'estimate') && activeSummary ? (
            <>
              <strong>{monthKey}（{merged.mode === 'official' ? '官方结算单' : '官方流水 + 估算'}）</strong>：账号流水{' '}
              {activeSummary.totalDiamond.toLocaleString('zh-CN')} 钻石（面额 ¥
              {formatYuan(diamondsToYuan(activeSummary.totalDiamond))}）→ 生态费{' '}
              {formatPercent(merged.ecoRate, 2)}（−¥{formatYuan(merged.eco)}）→ 开发者分成{' '}
              {formatPercent(activeSummary.rd, 1)} = ¥{formatYuan(merged.devShare)} → 优惠津贴 ¥
              {formatYuan(merged.incentive)} → 扣劳务税 ¥{formatYuan(merged.tax)} → 扣技术服务费 ¥
              {formatYuan(merged.tech)} → 扣资源使用费 ¥{formatYuan(merged.usage)} →
              <strong>到手 ¥{formatYuan(merged.net)}</strong>
              <br />
            </>
          ) : (
            <>
              <strong>{isCurrentMonth ? '本月' : monthKey}（政策估算）</strong>：流水{' '}
              {pickedTotalFlow.toLocaleString('zh-CN')} 钻石（面额 ¥
              {formatYuan(diamondsToYuan(pickedTotalFlow))}）→ 生态费{' '}
              {formatPercent(merged.ecoRate, 2)}（−¥{formatYuan(merged.eco)}）→ 分成{' '}
              {joinNumberList(merged.rdList, 1)}
              {merged.subsidyList.length > 0
                ? `（含返还补贴 ${joinNumberList(merged.subsidyList, 0)}）`
                : ''}
              = ¥{formatYuan(merged.devShare)} → 加优惠津贴/激励 ¥
              {formatYuan(merged.incentive)} → 扣劳务税 ¥{formatYuan(merged.tax)} →
              <strong>到手 ¥{formatYuan(merged.net)}</strong>
              <br />
            </>
          )}
          <span style={{ opacity: 0.75 }}>制单日期：{currentDayText}</span>

          <details className="pref-fold" style={{ marginTop: 10 }}>
            <summary>计算口径说明（抽成 / 税收版本 2026-01）</summary>
            <div className="pref-stack" style={{ marginTop: 8 }}>
              <div className="pref-desc">
                · 月总流水（每组件 total_diamond）来自官方「数据分析 → 月度汇总」；开发者分成、可分成流水、生态费用、优惠津贴、个税、技术服务费等来自「收益 → 结算记录」的结算单。
              </div>
              <div className="pref-desc">
                · 分成比例 Rd：单作品最高钻石 ≥ 1000 万 → 55%；≥ 100 万 → 52.5%；否则 50%（单作品最高流水取自月度汇总）。
              </div>
              <div className="pref-desc">
                · 生态费率 e = 1 − 开发者分成 ÷（钻石总流水 × Rd），等价于 1 − 可分成流水 ÷ 钻石总流水；未结算月份用已结算月份按流水加权的费率估算。
              </div>
              <div className="pref-desc">
                · 开发者分成 = 钻石总流水 × (1 − e) × Rd；组件 i 的分成 ≈（组件 i 钻石流水 ÷ 账号总流水）×
                账号开发者分成总额。
              </div>
              <div className="pref-desc">
                · 现金收益 = 开发者分成 ÷ 100 + 优惠津贴；个税：≤800 为 0，800~4000 按 (现金收益 −
                800) × 20%，≥4000 按 16%；实际收益 = 现金收益 − 个税 − 技术服务费 − 扣款。
              </div>
              <div className="pref-desc">
                · 已结算月份的技术服务费、资源使用费、个税按结算单整月数字 × 组件流水占比折算。
              </div>
              <div className="pref-desc">
                · 当前抽成 / 税收口径版本：2026-01；数据来自官方「数据分析 → 月度汇总」接口。
              </div>
            </div>
          </details>
        </div>
      </section>

      {copyHint && (
        <div className="fl-toast" style={{ bottom: 110 }}>
          {copyHint}
        </div>
      )}
    </div>
  );
}
