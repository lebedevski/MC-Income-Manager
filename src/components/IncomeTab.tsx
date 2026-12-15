import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Coins, Copy, RefreshCw, Scale, Sliders, TrendingUp } from 'lucide-react';
import type { ModIncomeSnapshot, ModItem } from '../types';
import { getBeijingMonthKey, getBeijingMonthWindow } from '../core/calc';
import { fetchModRangeIncome } from '../core/neteaseApi';
import { describeSettlementStatus, type SettlementStatus } from '../core/settlement';
import {
  calcModuleIncome,
  compareEstimateToActual,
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
  return mod.platform === 'pe' ? 'PE' : 'COMP';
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
  const [activeModId, setActiveModId] = useState('');

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [flowSource, setFlowSource] = useState<'api' | 'manual' | 'none'>('none');
  const [batchBusy, setBatchBusy] = useState(false);
  const [copyHint, setCopyHint] = useState('');

  const [moduleFlowDraft, setModuleFlowDraft] = useState('0');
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

  const activeMod = pickedMods.find((m) => m.id === activeModId) ?? pickedMods[0];

  useEffect(() => {
    if (activeMod && activeMod.id !== activeModId) setActiveModId(activeMod.id);
  }, [activeMod, activeModId]);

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
  const activeModRef = useRef<ModItem | undefined>(activeMod);
  activeModRef.current = activeMod;

  /** 已经拉过数据的「月份|作品」→ 流水，避免同一个选择反复请求 */
  const flowCacheRef = useRef<Record<string, number>>({});
  const requestIdRef = useRef(0);
  const [, setFlowTick] = useState(0);
  const bumpFlow = () => setFlowTick((v) => v + 1);

  /** 拉取某个组件某个月的流水（有缓存就直接用） */
  const fetchFlowFor = useCallback(async (mod: ModItem, force = false): Promise<number | null> => {
    const month = monthKeyRef.current;
    const key = `${month}|${mod.id}`;
    if (!force && flowCacheRef.current[key] !== undefined) return flowCacheRef.current[key];
    const cookieNow = cookieRef.current;
    if (!cookieNow) return null;
    const { beginTime, endTime } = getBeijingMonthWindow(month);
    const res = await fetchModRangeIncome(
      cookieNow,
      mod,
      beginTime,
      endTime,
      onRefreshedRef.current,
    );
    flowCacheRef.current[key] = res.diamonds;
    bumpFlow();
    return res.diamonds;
  }, []);

  // 当前查看的组件：自动拉流水
  const loadActiveFlow = useCallback(async (force = false) => {
    const mod = activeModRef.current;
    if (!mod) return;
    const month = monthKeyRef.current;
    const key = `${month}|${mod.id}`;

    if (!force && flowCacheRef.current[key] !== undefined) {
      setModuleFlowDraft(String(flowCacheRef.current[key]));
      setFlowSource('api');
      setLoading(false);
      return;
    }

    const cookieNow = cookieRef.current;
    if (!cookieNow) {
      setFlowSource('none');
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setLoadError(null);
    try {
      const { beginTime, endTime } = getBeijingMonthWindow(month);
      const res = await fetchModRangeIncome(
        cookieNow,
        mod,
        beginTime,
        endTime,
        onRefreshedRef.current,
      );
      if (requestId !== requestIdRef.current) return; // 丢弃过期响应
      flowCacheRef.current[key] = res.diamonds;
      bumpFlow();
      setModuleFlowDraft(String(res.diamonds));
      setFlowSource('api');
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setLoadError(err instanceof Error ? err.message : '拉取该作品流水失败');
      setFlowSource('none');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadActiveFlow();
  }, [activeMod?.id, monthKey, loadActiveFlow]);

  // 拿不到接口数据时的兜底：本月先用今日累计顶上（可手动改）
  useEffect(() => {
    if (loading || flowSource !== 'none' || !isCurrentMonth) return;
    const today = snapshots[activeMod?.id ?? '']?.todayDiamonds ?? 0;
    if (today > 0) {
      setModuleFlowDraft((prev) => (Number(prev) > 0 ? prev : String(today)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMod?.id, loading, flowSource, isCurrentMonth]);

  const moduleFlow = Number(moduleFlowDraft) || 0;
  const monthFlow = Math.max(Number(monthFlowDraft) || 0, moduleFlow);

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
  const result = calcModuleIncome({
    moduleFlow,
    monthTotalFlow: monthFlow,
    settlement: settlementNumbers,
    ecoFeeRate,
  });
  const compare = compareEstimateToActual(result);

  const currentDayText = new Date(
    Date.now() + 8 * 60 * 60 * 1000,
  ).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

  /** 生成某个组件的结算单文本（未结算按估算口径，已结算按结算单口径） */
  const statementFor = useCallback(
    (mod: ModItem, mFlow: number): string => {
      const mTotal = Math.max(Number(monthFlowDraft) || 0, mFlow);
      const shared = hasSettlement
        ? {
            income: Number(settleDraft.income) || 0,
            tax: Number(settleDraft.tax) || 0,
            techServiceFee: Number(settleDraft.techServiceFee) || 0,
            totalUsagePrice: Number(settleDraft.totalUsagePrice) || 0,
            playPlanIncome: row?.playPlanIncome ?? 0,
          }
        : undefined;
      const res = calcModuleIncome({
        moduleFlow: mFlow,
        monthTotalFlow: mTotal,
        settlement: shared,
        ecoFeeRate,
      });
      const face = mFlow / 100;
      const base = {
        componentName: mod.name,
        platformLabel: platformLabelOf(mod),
        monthKey,
        developerName,
      };

      if (res.actual && shared) {
        const share = mTotal > 0 ? mFlow / mTotal : 0;
        const preTax = shared.income * share;
        const tax = shared.tax * share;
        const usage = shared.totalUsagePrice * share;
        const extraTech = shared.techServiceFee * share;
        const reverseRate = res.actual.reverseEcoFee ?? ecoFeeRate;
        const eco = (face * reverseRate);
        const platformCut = Math.max(0, face - eco - preTax);
        const techFee = platformCut + extraTech;
        const net = Math.max(0, face - eco - techFee - tax - usage);
        return buildComponentStatement({
          ...base,
          totalIncome: face,
          incomeTax: tax,
          incomeTaxPercent: preTax > 0 ? tax / preTax : 0,
          techServiceFee: techFee,
          usageFee: usage,
          ecoFee: eco,
          net,
        });
      }

      const est = res.estimate;
      const techFee = Math.max(0, est.faceValue - est.ecoFee - (est.developerShare + est.moduleSubsidy));
      const net = Math.max(0, est.faceValue - est.ecoFee - techFee - est.tax);
      return buildComponentStatement({
        ...base,
        totalIncome: est.faceValue,
        incomeTax: est.tax,
        incomeTaxPercent: INCOME_TAX_RATE,
        techServiceFee: techFee,
        usageFee: 0,
        ecoFee: est.ecoFee,
        net,
      });
    },
    [
      monthFlowDraft,
      hasSettlement,
      settleDraft,
      row?.playPlanIncome,
      ecoFeeRate,
      monthKey,
      developerName,
    ],
  );

  const copyActiveStatement = async () => {
    if (!activeMod) return;
    const ok = await copyTextToClipboard(statementFor(activeMod, moduleFlow));
    setCopyHint(ok ? '已复制当前组件的结算单' : '复制失败，请手动长按选择文本');
    window.setTimeout(() => setCopyHint(''), 2500);
  };

  const copySelectedStatements = async () => {
    if (!pickedMods.length) return;
    setBatchBusy(true);
    setCopyHint('');
    try {
      const parts: string[] = [];
      for (const mod of pickedMods) {
        const key = `${monthKey}|${mod.id}`;
        let flow = flowCacheRef.current[key];
        if (flow === undefined) {
          if (cookieRef.current) {
            try {
              const fetched = await fetchFlowFor(mod, false);
              if (fetched !== null) flow = fetched;
            } catch {
              // 拿不到就按 0 处理，下面用兜底值
            }
          }
          if (flow === undefined) {
            // 演示模式 / 未登录时，本月用今日累计兜底，历史月份按 0
            flow = isCurrentMonth ? snapshots[mod.id]?.todayDiamonds ?? 0 : 0;
          }
        }
        parts.push(statementFor(mod, flow));
      }
      const ok = await copyTextToClipboard(parts.join('\n\n'));
      setCopyHint(ok ? `已复制 ${parts.length} 个组件的结算单` : '复制失败，请手动长按选择文本');
    } finally {
      setBatchBusy(false);
      window.setTimeout(() => setCopyHint(''), 2500);
    }
  };

  const togglePick = (id: string) => {
    setPickedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const pickAllVisible = () => {
    setPickedIds((prev) => Array.from(new Set([...prev, ...filteredMods.map((m) => m.id)])));
  };

  const clearPicked = () => setPickedIds([]);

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
              <div className="pref-title">组件（可多选）</div>
              <div className="pref-desc">
                已选 {pickedMods.length} 个 · 搜索后勾选要算的组件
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
                  {m.platform === 'pe' ? 'PE' : '联机大厅'}
                </span>
              </label>
            ))}
          </div>

          {pickedMods.length > 0 && (
            <div className="chip-row">
              {pickedMods.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`fl-btn sm ${m.id === activeMod?.id ? 'primary' : ''}`}
                  onClick={() => setActiveModId(m.id)}
                  title={m.name}
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}

          <div className="pref-row">
            <div>
              <div className="pref-title">当前查看</div>
              <div className="pref-desc">{activeMod?.name ?? '未选择组件（点上面勾选）'}</div>
            </div>
            <select
              className="fl-num-input"
              style={{ minWidth: 190 }}
              value={activeMod?.id ?? ''}
              onChange={(e) => setActiveModId(e.target.value)}
              disabled={pickedMods.length === 0}
            >
              {pickedMods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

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
              该作品当月流水：<strong className="tabular">{moduleFlow.toLocaleString('zh-CN')} 钻石</strong>
              {' ｜ '}
              {loading
                ? '正在从平台拉取…'
                : flowSource === 'api'
                  ? '已自动获取'
                  : flowSource === 'manual'
                    ? '已手动修改'
                    : cookie
                      ? '未取到，可手填'
                      : '登录后自动获取'}
            </div>
            <div className="chip-row">
              <button
                type="button"
                className="fl-btn sm"
                onClick={() => void loadActiveFlow(true)}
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
              <span className="pref-desc">该作品流水（钻石）</span>
              <input
                type="number"
                min={0}
                className="fl-num-input tabular"
                style={{ width: 150 }}
                value={moduleFlowDraft}
                onChange={(e) => {
                  const next = e.target.value;
                  setModuleFlowDraft(next);
                  setFlowSource('manual');
                  if (activeMod) {
                    flowCacheRef.current[`${monthKey}|${activeMod.id}`] = Number(next) || 0;
                    bumpFlow();
                  }
                }}
              />
            </div>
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

      {/* 3. 未结算月份：政策估算 */}
      {!hasSettlement && (
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <TrendingUp size={15} />
              {isCurrentMonth ? '本月预估到手' : '政策估算'}
            </span>
            <span className="soft-pill primary tabular">
              到手率 {formatPercent(result.estimate.rate, 2)}
            </span>
          </div>

          <div className="pref-stack">
            <div className="pref-row">
              <span className="pref-desc">
                流水面额（{moduleFlow.toLocaleString('zh-CN')} 钻石 ÷ 100）
              </span>
              <span className="tabular" style={{ fontWeight: 700 }}>
                ¥{formatYuan(result.estimate.faceValue)}
              </span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">① 生态费 {formatPercent(ecoFeeRate, 1)}</span>
              <span className="tabular">−¥{formatYuan(result.estimate.ecoFee)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">
                ② 分成 {formatPercent(result.estimate.shareTier, 1)} + 返还补贴{' '}
                {formatPercent(result.estimate.subsidyPercent, 0)}
              </span>
              <span className="tabular">= ¥{formatYuan(result.estimate.developerShare)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">③ 作品激励（本组件）</span>
              <span className="tabular">+¥{formatYuan(result.estimate.moduleSubsidy, 0)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">④ 劳务报酬税（{formatPercent(INCOME_TAX_RATE, 0)}）</span>
              <span className="tabular">−¥{formatYuan(result.estimate.tax)}</span>
            </div>
            <div
              className="pref-row"
              style={{ borderTop: '1px solid var(--border, rgba(127,127,127,.18))', paddingTop: 8 }}
            >
              <span className="pref-title">预计到手</span>
              <span className="tabular" style={{ fontWeight: 800, color: 'var(--primary)' }}>
                ¥{formatYuan(result.estimate.net)}
              </span>
            </div>
            {result.estimate.monthFlowIncentive > 0 && (
              <div className="pref-desc">
                另有全站当月流水激励 ¥{formatYuan(result.estimate.monthFlowIncentive, 0)}
                （整月额外奖金，不按流水比例算到单个组件头上，所以没计入上面的到手）
              </div>
            )}
            {monthFlow === moduleFlow && (
              <div className="pref-desc">
                提示：全站当月流水目前等于本组件流水，返还补贴档位可能偏高。填上真实的全站流水会更准（可在「调整数值」里改）。
              </div>
            )}
          </div>
        </section>
      )}

      {/* 4. 已结算月份：按结算单折算（不显示估算） */}
      {hasSettlement && result.actual && (
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Scale size={15} />
              {monthKey} 折算到手
            </span>
            <span className="soft-pill primary tabular">
              整月到手率 {formatPercent(result.actual.effectiveRate, 2)}
            </span>
          </div>

          <div className="pref-stack">
            <div className="pref-row">
              <span className="pref-desc">结算单到手（income − 税 − 技术服务费 − 使用费）</span>
              <span className="tabular">¥{formatYuan(result.actual.netTotal)}</span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">该作品占整月流水比例</span>
              <span className="tabular">
                {monthFlow > 0 ? formatPercent(moduleFlow / monthFlow, 1) : '—'}
              </span>
            </div>
            <div className="pref-row">
              <span className="pref-desc">折算到该作品</span>
              <span className="tabular" style={{ fontWeight: 800, color: 'var(--primary)' }}>
                ¥{formatYuan(result.actual.moduleNet)}
              </span>
            </div>

            <details className="pref-fold">
              <summary>口径明细（反推生态费率 / 政策估算对比）</summary>
              <div className="pref-stack" style={{ marginTop: 8 }}>
                <div className="pref-row">
                  <span className="pref-desc">反推平台实际生态费率</span>
                  <span className="tabular">
                    {result.actual.reverseEcoFee === null
                      ? '数据不足'
                      : formatPercent(result.actual.reverseEcoFee, 2)}
                  </span>
                </div>
                <div className="pref-row">
                  <span className="pref-desc">政策估算到手（对照）</span>
                  <span className="tabular">¥{formatYuan(result.estimate.net)}</span>
                </div>
                {compare && (
                  <div className="pref-desc">
                    与政策估算相比：{compare.diffYuan >= 0 ? '估算高估' : '估算低估'} ¥
                    {formatYuan(Math.abs(compare.diffYuan))}（
                    {formatPercent(Math.abs(compare.diffPercent), 1)}）
                  </div>
                )}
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
            <button type="button" className="fl-btn sm" onClick={() => void copyActiveStatement()}>
              <Copy size={13} />
              复制结算单
            </button>
          </div>
        </div>
        <div className="pref-desc" style={{ lineHeight: 1.9 }}>
          {hasSettlement ? (
            <>
              <strong>{monthKey}</strong>：按官方结算单，不重新套公式 —— 整月到手 ¥
              {formatYuan(result.actual?.netTotal ?? 0)} ÷ 整月面额 ¥
              {formatYuan(monthFlow / 100)} = 到手率{' '}
              {formatPercent(result.actual?.effectiveRate ?? 0, 2)}；本组件占整月流水{' '}
              {monthFlow > 0 ? formatPercent(moduleFlow / monthFlow, 1) : '—'} →{' '}
              <strong>折算到手 ¥{formatYuan(result.actual?.moduleNet ?? 0)}</strong>
              <br />
            </>
          ) : (
            <>
              <strong>{isCurrentMonth ? '本月' : monthKey}（估算）</strong>：流水{' '}
              {moduleFlow.toLocaleString('zh-CN')} 钻石（面额 ¥
              {formatYuan(diamondsToYuan(moduleFlow))}）→ 生态费 {formatPercent(ecoFeeRate, 1)}（−¥
              {formatYuan(result.estimate.ecoFee)}）→ 分成 {formatPercent(result.estimate.shareTier, 1)}
              （含返还补贴 {formatPercent(result.estimate.subsidyPercent, 0)}）= ¥
              {formatYuan(result.estimate.developerShare)} → 加作品激励 ¥
              {formatYuan(result.estimate.moduleSubsidy, 0)} → 扣劳务税 ¥
              {formatYuan(result.estimate.tax)} →
              <strong>预计到手 ¥{formatYuan(result.estimate.net)}</strong>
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
                · 历史月份以平台结算单为准；未结算月份与政策对比仅为近似参考。
              </div>
            </div>
          </details>
        </div>
      </section>

      {/* 6. 批量复制已选组件 */}
      {pickedMods.length > 1 && (
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Copy size={15} />
              批量复制
            </span>
          </div>
          <div className="pref-stack">
            <div className="pref-desc">
              把已选的 {pickedMods.length} 个组件各生成一份《组件收益结算单》并一起复制。
            </div>
            <div className="chip-row">
              <button
                type="button"
                className="fl-btn sm primary"
                onClick={() => void copySelectedStatements()}
                disabled={batchBusy}
              >
                <Copy size={13} />
                {batchBusy ? '正在拉取流水…' : `复制已选 ${pickedMods.length} 个结算单`}
              </button>
            </div>
          </div>
        </section>
      )}

      {copyHint && (
        <div className="fl-toast" style={{ bottom: 110 }}>
          {copyHint}
        </div>
      )}
    </div>
  );
}
