import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Coins, Copy, RefreshCw, Scale, Sliders, TrendingUp } from 'lucide-react';
import type { ModIncomeSnapshot, ModItem } from '../types';
import { getBeijingMonthKey, getBeijingMonthWindow } from '../core/calc';
import { fetchModRangeIncome } from '../core/neteaseApi';
import { describeSettlementStatus, type SettlementStatus } from '../core/settlement';
import {
  calcModuleIncome,
  diamondsToYuan,
  type SettlementNumbers,
} from '../core/moduleIncome';
import { INCOME_TAX_RATE } from '../core/profit';
import { buildComponentStatement } from '../core/statement';
import { copyTextToClipboard } from '../core/clipboard';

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

function platformLabelOf(mod: ModItem | undefined): string {
  if (!mod) return '';
  return mod.platform === 'pe' ? 'PE' : '联机大厅';
}

/** 多个值 → 「A / B」；只有一个时就是它本身 */
function joinPercents(values: number[], digits: number): string {
  const uniq = Array.from(new Set(values.map((v) => Number(v.toFixed(6)))));
  return uniq.map((v) => formatPercent(v, digits)).join(' / ');
}

interface MergedNumbers {
  face: number;
  eco: number;
  developerShare: number;
  moduleSubsidy: number;
  tax: number;
  techFee: number;
  usageFee: number;
  net: number;
  preTax: number;
  taxPercent: number;
  shareTiers: number[];
  subsidyPercents: number[];
}

function emptyMerged(): MergedNumbers {
  return {
    face: 0,
    eco: 0,
    developerShare: 0,
    moduleSubsidy: 0,
    tax: 0,
    techFee: 0,
    usageFee: 0,
    net: 0,
    preTax: 0,
    taxPercent: INCOME_TAX_RATE,
    shareTiers: [],
    subsidyPercents: [],
  };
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
  const modById = useMemo(() => new Map(mods.map((m) => [m.id, m])), [mods]);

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
    return mods[0] ? [mods[0].id] : [];
  });

  const [loading, setLoading] = useState(false);
  const [fetchProgress, setFetchProgress] = useState<{ done: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [flowSource, setFlowSource] = useState<'api' | 'manual' | 'snapshot' | 'none'>('none');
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

  // 组件列表异步加载后，清理失效选择并补一个默认选择
  useEffect(() => {
    if (mods.length === 0) return;
    setPickedIds((prev) => {
      const keep = prev.filter((id) => modById.has(id));
      if (keep.length > 0) return keep;
      const sel = selectedIds.filter((id) => modById.has(id));
      return sel.length > 0 ? sel : [mods[0].id];
    });
  }, [mods, selectedIds, modById]);

  const filteredMods = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return mods;
    return mods.filter(
      (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
  }, [mods, search]);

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
    // 历史月份优先用结算单里的「平台当月总流水」，它才是全站口径
    if (row && row.totalDiamond > 0) setMonthFlowDraft(String(row.totalDiamond));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey, row?.id]);

  // 回调与 cookie 放进 ref：避免它们变化触发重复拉取（那会让数字一直闪）
  const cookieRef = useRef(cookie);
  cookieRef.current = cookie;
  const onRefreshedRef = useRef(onCookieRefreshed);
  onRefreshedRef.current = onCookieRefreshed;
  const monthKeyRef = useRef(monthKey);
  monthKeyRef.current = monthKey;
  const pickedModsRef = useRef<ModItem[]>(pickedMods);
  pickedModsRef.current = pickedMods;

  /** 已经拉过数据的「月份|作品」→ 流水，避免同一个选择反复请求 */
  const flowCacheRef = useRef<Record<string, number>>({});
  const [, setFlowTick] = useState(0);
  const bumpFlow = () => setFlowTick((v) => v + 1);

  /** 逐个拉取已选组件当月的流水（有缓存就跳过） */
  const ensureFlows = useCallback(async (force = false) => {
    const month = monthKeyRef.current;
    const targets = pickedModsRef.current.filter(
      (m) => force || flowCacheRef.current[`${month}|${m.id}`] === undefined,
    );
    if (targets.length === 0) return;
    const cookieNow = cookieRef.current;
    if (!cookieNow) {
      setFlowSource('none');
      return;
    }

    setLoading(true);
    setLoadError(null);
    setFetchProgress({ done: 0, total: targets.length });
    let done = 0;
    for (const mod of targets) {
      if (monthKeyRef.current !== month) return; // 切了月份就放弃剩下的
      try {
        const { beginTime, endTime } = getBeijingMonthWindow(month);
        const res = await fetchModRangeIncome(
          cookieNow,
          mod,
          beginTime,
          endTime,
          onRefreshedRef.current,
        );
        flowCacheRef.current[`${month}|${mod.id}`] = res.diamonds;
        setFlowSource('api');
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : '拉取流水失败');
      }
      done += 1;
      setFetchProgress({ done, total: targets.length });
      bumpFlow();
    }
    if (monthKeyRef.current === month) {
      setLoading(false);
      setFetchProgress(null);
    }
  }, []);

  // 已选组件 / 月份 / 登录状态变化时，自动补齐流水
  useEffect(() => {
    if (!cookie) return;
    void ensureFlows(false);
  }, [monthKey, pickedIds.join(','), cookie, ensureFlows]);

  /** 某个组件当月流水：优先缓存，其次本月快照（演示/未登录兜底） */
  const flowOf = useCallback(
    (modId: string): number | undefined => {
      const cached = flowCacheRef.current[`${monthKey}|${modId}`];
      if (cached !== undefined) return cached;
      if (isCurrentMonth) return snapshots[modId]?.todayDiamonds ?? 0;
      return undefined;
    },
    [monthKey, isCurrentMonth, snapshots],
  );

  // 没有 cookie 时用今日累计兜底，给个来源提示
  useEffect(() => {
    if (cookie) return;
    if (!isCurrentMonth) {
      setFlowSource('none');
      return;
    }
    const hasSnapshot = pickedMods.some((m) => (snapshots[m.id]?.todayDiamonds ?? 0) > 0);
    setFlowSource(hasSnapshot ? 'snapshot' : 'none');
  }, [cookie, isCurrentMonth, pickedMods, snapshots]);

  const pickedTotalFlow = useMemo(
    () => pickedMods.reduce((sum, m) => sum + (flowOf(m.id) ?? 0), 0),
    [pickedMods, flowOf],
  );
  const monthFlow = Math.max(Number(monthFlowDraft) || 0, pickedTotalFlow);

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

  /** 逐个组件算出来，再合并 */
  const perMod = useMemo(
    () =>
      pickedMods.map((mod) => {
        const flow = flowOf(mod.id) ?? 0;
        const res = calcModuleIncome({
          moduleFlow: flow,
          monthTotalFlow: monthFlow,
          settlement: settlementNumbers,
          ecoFeeRate,
        });
        return { mod, flow, res };
      }),
    [pickedMods, flowOf, monthFlow, settlementNumbers, ecoFeeRate],
  );

  const estimateAgg = useMemo<MergedNumbers>(() => {
    const agg = emptyMerged();
    const tiers: number[] = [];
    const subs: number[] = [];
    for (const { res } of perMod) {
      const e = res.estimate;
      agg.face += e.faceValue;
      agg.eco += e.ecoFee;
      agg.developerShare += e.developerShare;
      agg.moduleSubsidy += e.moduleSubsidy;
      agg.tax += e.tax;
      agg.preTax += e.developerShare + e.moduleSubsidy;
      agg.net += e.net;
      tiers.push(e.shareTier);
      subs.push(e.subsidyPercent);
    }
    agg.taxPercent = INCOME_TAX_RATE;
    agg.shareTiers = tiers;
    agg.subsidyPercents = subs;
    return agg;
  }, [perMod]);

  const actualAgg = useMemo<MergedNumbers | null>(() => {
    if (!hasSettlement) return null;
    const agg = emptyMerged();
    const tiers: number[] = [];
    const subs: number[] = [];
    const income = Number(settleDraft.income) || 0;
    const taxTotal = Number(settleDraft.tax) || 0;
    const techTotal = Number(settleDraft.techServiceFee) || 0;
    const usageTotal = Number(settleDraft.totalUsagePrice) || 0;
    for (const { flow, res } of perMod) {
      if (!res.actual) continue;
      const shareOfMonth = monthFlow > 0 ? flow / monthFlow : 0;
      const preTax = income * shareOfMonth;
      const subsidy = res.estimate.moduleSubsidy;
      const eco = (flow / 100) * (res.actual.reverseEcoFee ?? ecoFeeRate);
      agg.face += flow / 100;
      agg.eco += eco;
      agg.developerShare += preTax - subsidy;
      agg.moduleSubsidy += subsidy;
      agg.preTax += preTax;
      agg.tax += taxTotal * shareOfMonth;
      agg.techFee += techTotal * shareOfMonth;
      agg.usageFee += usageTotal * shareOfMonth;
      agg.net += res.actual.moduleNet;
      tiers.push(res.estimate.shareTier);
      subs.push(res.estimate.subsidyPercent);
    }
    agg.taxPercent = agg.preTax > 0 ? agg.tax / agg.preTax : 0;
    agg.shareTiers = tiers;
    agg.subsidyPercents = subs;
    return agg;
  }, [hasSettlement, perMod, settleDraft, monthFlow, ecoFeeRate]);

  const shown = hasSettlement && actualAgg ? actualAgg : estimateAgg;
  const netRate = shown.face > 0 ? shown.net / shown.face : 0;

  const reverseEcoFee = useMemo(() => {
    if (perMod.length === 0) return null;
    return perMod[0].res.actual?.reverseEcoFee ?? null;
  }, [perMod]);

  const estNetTotal = estimateAgg.net;
  const actualNetTotal = actualAgg?.net ?? 0;
  const compareDiff = actualAgg ? estNetTotal - actualNetTotal : 0;
  const comparePercent = actualNetTotal > 0 ? compareDiff / actualNetTotal : 0;

  const pickedNamesLabel = useMemo(
    () => pickedMods.map((m) => `${m.name}-${platformLabelOf(m)}`).join('、'),
    [pickedMods],
  );

  const currentDayText = new Date(Date.now() + 8 * 60 * 60 * 1000).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  /** 生成结算单文本：单选按单组件口径，多选合并成一张（名称列出每个组件） */
  const statementForSelection = useCallback((): string => {
    if (pickedMods.length === 0) return '';
    const isSingle = pickedMods.length === 1;
    const componentName = isSingle ? pickedMods[0].name : pickedNamesLabel;
    const platformLabel = isSingle ? platformLabelOf(pickedMods[0]) : '';
    const base = {
      componentName,
      platformLabel,
      monthKey,
      developerName,
    };

    if (hasSettlement && actualAgg) {
      const preTax = actualAgg.preTax;
      const platformCut = Math.max(0, actualAgg.face - actualAgg.eco - preTax);
      const techFee = platformCut + actualAgg.techFee;
      const net = Math.max(
        0,
        actualAgg.face - actualAgg.eco - techFee - actualAgg.tax - actualAgg.usageFee,
      );
      return buildComponentStatement({
        ...base,
        totalIncome: actualAgg.face,
        incomeTax: actualAgg.tax,
        incomeTaxPercent: actualAgg.taxPercent,
        techServiceFee: techFee,
        usageFee: actualAgg.usageFee,
        ecoFee: actualAgg.eco,
        net,
      });
    }

    const techFee = Math.max(
      0,
      estimateAgg.face - estimateAgg.eco - (estimateAgg.developerShare + estimateAgg.moduleSubsidy),
    );
    const net = Math.max(
      0,
      estimateAgg.face - estimateAgg.eco - techFee - estimateAgg.tax,
    );
    return buildComponentStatement({
      ...base,
      totalIncome: estimateAgg.face,
      incomeTax: estimateAgg.tax,
      incomeTaxPercent: INCOME_TAX_RATE,
      techServiceFee: techFee,
      usageFee: 0,
      ecoFee: estimateAgg.eco,
      net,
    });
  }, [
    pickedMods,
    pickedNamesLabel,
    monthKey,
    developerName,
    hasSettlement,
    actualAgg,
    estimateAgg,
  ]);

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

  const flowStatusText = loading
    ? `正在拉取需要更新的组件流水${fetchProgress ? `（${fetchProgress.done}/${fetchProgress.total}）` : ''}…`
    : flowSource === 'api'
      ? '已自动获取'
      : flowSource === 'manual'
        ? '已手动修改'
        : flowSource === 'snapshot'
          ? '用今日累计近似'
          : cookie
            ? '未取到，可手填'
            : '登录后自动获取';

  const mergedNameCount = pickedMods.length;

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
              : isCurrentMonth
                ? '本月 · 估算'
                : '历史月份 · 估算'}
          </span>
        </div>

        <div className="pref-stack">
          <div className="pref-row">
            <div>
              <div className="pref-title">组件（可多选，多选自动合并）</div>
              <div className="pref-desc">
                已选 {mergedNameCount} 个 · 搜索后勾选要算的组件，下面合并展示总收益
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
            placeholder="搜索组件名称或 ID…"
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
                没有匹配的组件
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
                  {platformLabelOf(m)}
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
                {hasOfficialSettlement
                  ? `官方已给出结算（${describeSettlementStatus(row?.status ?? '')}），按结算单折算，不再显示估算`
                  : isCurrentMonth
                    ? '本月尚未正式结算，按平台政策估算'
                    : '该月没有结算单，暂按政策估算'}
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
                onClick={() => void ensureFlows(true)}
                disabled={loading}
              >
                <RefreshCw size={13} className={loading ? 'spin' : ''} />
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

          {loadError && (
            <div className="pref-desc" style={{ color: '#e5484d' }}>
              {loadError}
            </div>
          )}
          {!cookie && <div className="pref-desc">登录后才能自动拉流水；也可以点「调整数值」手动填。</div>}
          {pickedMods.length === 0 && (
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
              <span className="pref-desc">全站当月总流水（钻石，决定补贴与激励档位）</span>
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
                  value={String(flowOf(m.id) ?? 0)}
                  onChange={(e) => {
                    flowCacheRef.current[`${monthKey}|${m.id}`] = Number(e.target.value) || 0;
                    setFlowSource('manual');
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

      {/* 3. 未结算月份：政策估算（与折算到手同一套展示） */}
      {!hasSettlement && (
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <TrendingUp size={15} />
              {isCurrentMonth ? '本月预估到手' : '政策估算到手'}
            </span>
            <span className="soft-pill primary tabular">到手率 {formatPercent(netRate, 2)}</span>
          </div>

          <div className="pref-stack">
            <div className="pref-row">
              <span className="pref-desc">
                流水面额（{pickedTotalFlow.toLocaleString('zh-CN')} 钻石 ÷ 100）
              </span>
              <span className="tabular" style={{ fontWeight: 700 }}>
                ¥{formatYuan(shown.face)}
              </span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">① 生态费 {formatPercent(ecoFeeRate, 1)}</span>
              <span className="tabular">−¥{formatYuan(shown.eco)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">
                ② 分成 {joinPercents(shown.shareTiers, 1)} + 返还补贴{' '}
                {joinPercents(shown.subsidyPercents, 0)}
              </span>
              <span className="tabular">= ¥{formatYuan(shown.developerShare)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">③ 作品激励（本组件）</span>
              <span className="tabular">+¥{formatYuan(shown.moduleSubsidy, 0)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">④ 劳务报酬税（{formatPercent(shown.taxPercent, 0)}）</span>
              <span className="tabular">−¥{formatYuan(shown.tax)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">⑤ 技术服务费</span>
              <span className="tabular">−¥{formatYuan(shown.techFee)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">⑥ 资源使用费</span>
              <span className="tabular">−¥{formatYuan(shown.usageFee)}</span>
            </div>
            <div
              className="pref-row"
              style={{ borderTop: '1px solid var(--border, rgba(127,127,127,.18))', paddingTop: 8 }}
            >
              <span className="pref-title">预计到手</span>
              <span className="tabular" style={{ fontWeight: 800, color: 'var(--primary)' }}>
                ¥{formatYuan(shown.net)}
              </span>
            </div>
            {estimateAgg.moduleSubsidy > 0 && (
              <div className="pref-desc">
                作品激励合计 ¥{formatYuan(estimateAgg.moduleSubsidy, 0)}
                {pickedMods.length > 1 ? '（按各组件档位合计）' : ''}
              </div>
            )}
            {monthFlow === pickedTotalFlow && pickedTotalFlow > 0 && (
              <div className="pref-desc">
                提示：全站当月流水目前等于已选组件流水合计，返还补贴档位可能偏高。填上真实的全站流水会更准（可在「调整数值」里改）。
              </div>
            )}
          </div>
        </section>
      )}

      {/* 4. 已结算月份：按结算单折算（不显示估算，但展示行与估算一致） */}
      {hasSettlement && actualAgg && (
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Scale size={15} />
              {monthKey} 折算到手
            </span>
            <span className="soft-pill primary tabular">到手率 {formatPercent(netRate, 2)}</span>
          </div>

          <div className="pref-stack">
            <div className="pref-row">
              <span className="pref-desc">
                流水面额（{pickedTotalFlow.toLocaleString('zh-CN')} 钻石 ÷ 100）
              </span>
              <span className="tabular" style={{ fontWeight: 700 }}>
                ¥{formatYuan(shown.face)}
              </span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">
                ① 生态费（反推）{reverseEcoFee === null ? '—' : formatPercent(reverseEcoFee, 2)}
              </span>
              <span className="tabular">−¥{formatYuan(shown.eco)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">
                ② 分成 {joinPercents(shown.shareTiers, 1)} + 返还补贴{' '}
                {joinPercents(shown.subsidyPercents, 0)}
              </span>
              <span className="tabular">= ¥{formatYuan(shown.developerShare)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">③ 作品激励（本组件）</span>
              <span className="tabular">+¥{formatYuan(shown.moduleSubsidy, 0)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">④ 劳务报酬税（{formatPercent(shown.taxPercent, 2)}）</span>
              <span className="tabular">−¥{formatYuan(shown.tax)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">⑤ 技术服务费</span>
              <span className="tabular">−¥{formatYuan(shown.techFee)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">⑥ 资源使用费</span>
              <span className="tabular">−¥{formatYuan(shown.usageFee)}</span>
            </div>
            <div
              className="pref-row"
              style={{ borderTop: '1px solid var(--border, rgba(127,127,127,.18))', paddingTop: 8 }}
            >
              <span className="pref-title">实际到手</span>
              <span className="tabular" style={{ fontWeight: 800, color: 'var(--primary)' }}>
                ¥{formatYuan(shown.net)}
              </span>
            </div>

            <details className="pref-fold">
              <summary>口径明细（反推生态费率 / 政策估算对比）</summary>
              <div className="pref-stack" style={{ marginTop: 8 }}>
                <div className="pref-row">
                  <span className="pref-desc">反推平台实际生态费率</span>
                  <span className="tabular">
                    {reverseEcoFee === null ? '数据不足' : formatPercent(reverseEcoFee, 2)}
                  </span>
                </div>
                <div className="pref-row">
                  <span className="pref-desc">
                    政策估算到手（对照，{pickedMods.length > 1 ? '已选合计' : '本组件'}）
                  </span>
                  <span className="tabular">¥{formatYuan(estNetTotal)}</span>
                </div>
                <div className="pref-desc">
                  与政策估算相比：{compareDiff >= 0 ? '估算高估' : '估算低估'} ¥
                  {formatYuan(Math.abs(compareDiff))}（{formatPercent(Math.abs(comparePercent), 1)}）
                </div>
                <div className="pref-desc">
                  整月结算单到手 ¥{formatYuan(actualNetTotal)} ÷ 整月面额 ¥
                  {formatYuan(monthFlow / 100)} = 整月到手率{' '}
                  {monthFlow > 0 ? formatPercent(actualNetTotal / (monthFlow / 100), 2) : '—'}
                </div>
              </div>
            </details>
          </div>
        </section>
      )}

      {/* 5. 折算方式汇总 + 一键复制 */}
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
          {hasSettlement && actualAgg ? (
            <>
              <strong>{monthKey}</strong>：按官方结算单，不重新套公式 —— 整月到手 ¥
              {formatYuan(actualNetTotal)} ÷ 整月面额 ¥{formatYuan(monthFlow / 100)} = 到手率{' '}
              {monthFlow > 0 ? formatPercent(actualNetTotal / (monthFlow / 100), 2) : '—'}；已选{' '}
              {pickedMods.length} 个组件占整月流水{' '}
              {monthFlow > 0 ? formatPercent(pickedTotalFlow / monthFlow, 1) : '—'} →{' '}
              <strong>折算到手 ¥{formatYuan(actualAgg.net)}</strong>
              <br />
            </>
          ) : (
            <>
              <strong>{isCurrentMonth ? '本月' : monthKey}（估算）</strong>：流水{' '}
              {pickedTotalFlow.toLocaleString('zh-CN')} 钻石（面额 ¥
              {formatYuan(diamondsToYuan(pickedTotalFlow))}）→ 生态费{' '}
              {formatPercent(ecoFeeRate, 1)}（−¥{formatYuan(estimateAgg.eco)}）→ 分成{' '}
              {joinPercents(estimateAgg.shareTiers, 1)}
              （含返还补贴 {joinPercents(estimateAgg.subsidyPercents, 0)}）= ¥
              {formatYuan(estimateAgg.developerShare)} → 加作品激励 ¥
              {formatYuan(estimateAgg.moduleSubsidy, 0)} → 扣劳务税 ¥
              {formatYuan(estimateAgg.tax)} →
              <strong>预计到手 ¥{formatYuan(estimateAgg.net)}</strong>
              <br />
            </>
          )}
          <span style={{ opacity: 0.75 }}>制单日期：{currentDayText}</span>

          <details className="pref-fold" style={{ marginTop: 10 }}>
            <summary>计算口径说明（抽成 / 税收版本 2026-01）</summary>
            <div className="pref-stack" style={{ marginTop: 8 }}>
              <div className="pref-desc">
                · 个人所得税：网易代扣没有起征线，不再按「800 元免征 / (x−800)×20%」算，
                预估直接按 {formatPercent(INCOME_TAX_RATE, 0)} 计入；年末汇算时多扣的部分会退回，
                这里不建模退税。
              </div>
              <div className="pref-desc">· 当前抽成 / 税收口径版本：2026-01。</div>
              <div className="pref-desc">
                · 生态费：默认 30%；有 2026-01 起的历史结算单时用逐月逆推值（当前{' '}
                {formatPercent(ecoFeeRate, 1)}）。
              </div>
              <div className="pref-desc">
                · 分成：50% / 52.5% / 55%，按单作品当月流水落档；返还补贴按全站当月总流水落档；
                作品激励按档位发放；全站流水激励不计入单个组件。
              </div>
              <div className="pref-desc">
                · 多选组件时按各组件分别计算后合并展示；已结算月份以平台结算单为准。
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
