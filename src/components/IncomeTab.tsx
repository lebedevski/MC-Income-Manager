import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Coins, RefreshCw, Scale, Sliders, TrendingUp } from 'lucide-react';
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

interface IncomeTabProps {
  mods: ModItem[];
  selectedIds: string[];
  snapshots: Record<string, ModIncomeSnapshot>;
  settlement: SettlementStatus | null;
  cookie: string;
  ecoFeeInfo: { rate: number; months: string[]; fromHistory: boolean };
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

export function IncomeTab({
  mods,
  selectedIds,
  snapshots,
  settlement,
  cookie,
  ecoFeeInfo,
  onCookieRefreshed,
}: IncomeTabProps) {
  const candidateMods = useMemo(() => {
    const picked = mods.filter((m) => selectedIds.includes(m.id));
    return picked.length > 0 ? picked : mods;
  }, [mods, selectedIds]);

  const currentMonth = getBeijingMonthKey();
  const months = useMemo(() => {
    const base = recentMonths(12);
    const extra = (settlement?.rows ?? []).map((r) => r.month).filter(Boolean);
    return Array.from(new Set([...base, ...extra])).sort((a, b) => (a < b ? 1 : -1));
  }, [settlement]);

  const [modId, setModId] = useState('');
  const [monthKey, setMonthKey] = useState(currentMonth);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [flowSource, setFlowSource] = useState<'api' | 'manual' | 'none'>('none');

  const [moduleFlowDraft, setModuleFlowDraft] = useState('0');
  const [monthFlowDraft, setMonthFlowDraft] = useState('0');
  const [showAdjust, setShowAdjust] = useState(false);

  const activeMod = candidateMods.find((m) => m.id === modId) ?? candidateMods[0];
  const isCurrentMonth = monthKey === currentMonth;
  const row = (settlement?.rows ?? []).find((r) => r.month === monthKey);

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

  /** 已经拉过数据的「作品|月份」，避免同一个选择反复请求 */
  const fetchedKeyRef = useRef('');
  const requestIdRef = useRef(0);

  // 该作品该月流水：直接查平台实时收益接口的月度区间
  const loadFlow = useCallback(
    async (force = false) => {
      if (!activeMod) return;
      const key = `${activeMod.id}|${monthKey}`;
      if (!force && fetchedKeyRef.current === key) return;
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
        const { beginTime, endTime } = getBeijingMonthWindow(monthKey);
        const res = await fetchModRangeIncome(
          cookieNow,
          activeMod,
          beginTime,
          endTime,
          onRefreshedRef.current,
        );
        if (requestId !== requestIdRef.current) return; // 丢弃过期响应
        fetchedKeyRef.current = key;
        setModuleFlowDraft(String(res.diamonds));
        setFlowSource('api');
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        setLoadError(err instanceof Error ? err.message : '拉取该作品流水失败');
        setFlowSource('none');
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    [activeMod?.id, monthKey],
  );

  useEffect(() => {
    void loadFlow();
  }, [loadFlow]);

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

  const settlementNumbers: SettlementNumbers | undefined = !isCurrentMonth
    ? {
        income: Number(settleDraft.income) || 0,
        tax: Number(settleDraft.tax) || 0,
        techServiceFee: Number(settleDraft.techServiceFee) || 0,
        totalUsagePrice: Number(settleDraft.totalUsagePrice) || 0,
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

  return (
    <div className="pref-stack">
      {/* 1. 选择作品 + 结算月份 */}
      <section className="fl-card">
        <div className="fl-card-head">
          <span className="fl-card-label">
            <Calculator size={15} />
            组件收益测算
          </span>
          <span className="soft-pill">{isCurrentMonth ? '本月 · 估算' : '历史月份 · 按结算单折算'}</span>
        </div>

        <div className="pref-stack">
          <div className="pref-row">
            <div>
              <div className="pref-title">作品</div>
              <div className="pref-desc">选一个要算的作品</div>
            </div>
            <select
              className="fl-num-input"
              style={{ minWidth: 190 }}
              value={activeMod?.id ?? ''}
              onChange={(e) => setModId(e.target.value)}
            >
              {candidateMods.map((m) => (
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
                {isCurrentMonth
                  ? '本月尚未正式结算，按平台政策估算'
                  : row
                    ? `已结算：${describeSettlementStatus(row.status)}`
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
                  {m === currentMonth ? '（本月）' : ''}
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
              <button type="button" className="fl-btn sm" onClick={() => void loadFlow()} disabled={loading}>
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
                  setModuleFlowDraft(e.target.value);
                  setFlowSource('manual');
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
                  结算单数字（默认为平台对账单，可改成你手上的真实数字）：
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

      {/* 3. 本月估算 / 历史对照 */}
      <section className="fl-card">
        <div className="fl-card-head">
          <span className="fl-card-label">
            <TrendingUp size={15} />
            {isCurrentMonth ? '本月预估到手' : '政策估算（对照）'}
          </span>
          <span className="soft-pill primary tabular">到手率 {formatPercent(result.estimate.rate, 2)}</span>
        </div>

        <div className="pref-stack">
          <div className="pref-row">
            <span className="pref-desc">流水面额（{moduleFlow.toLocaleString('zh-CN')} 钻石 ÷ 100）</span>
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
            <span className="pref-desc">④ 劳务报酬税</span>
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

      {/* 4. 历史月份折算 */}
      {!isCurrentMonth && result.actual && (
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Scale size={15} />
              {monthKey} 折算到手
            </span>
            <span className="soft-pill">整月到手率 {formatPercent(result.actual.effectiveRate, 2)}</span>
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
            <div className="pref-row">
              <span className="pref-desc">反推平台实际生态费率</span>
              <span className="tabular">
                {result.actual.reverseEcoFee === null ? '数据不足' : formatPercent(result.actual.reverseEcoFee, 2)}
              </span>
            </div>
            {compare && (
              <div className="pref-desc">
                与政策估算相比：{compare.diffYuan >= 0 ? '估算高估' : '估算低估'} ¥
                {formatYuan(Math.abs(compare.diffYuan))}（{formatPercent(Math.abs(compare.diffPercent), 1)}）
              </div>
            )}
          </div>
        </section>
      )}

      {/* 5. 折算方式汇总 */}
      <section className="fl-card">
        <div className="fl-card-head">
          <span className="fl-card-label">
            <Coins size={15} />
            折算方式
          </span>
        </div>
        <div className="pref-desc" style={{ lineHeight: 1.9 }}>
          <strong>本月（{currentMonth}）</strong>：流水 {moduleFlow.toLocaleString('zh-CN')} 钻石（面额 ¥
          {formatYuan(diamondsToYuan(moduleFlow))}）→ 生态费 {formatPercent(ecoFeeRate, 1)}（−¥
          {formatYuan(result.estimate.ecoFee)}）→ 分成 {formatPercent(result.estimate.shareTier, 1)}（含返还补贴{' '}
          {formatPercent(result.estimate.subsidyPercent, 0)}）= ¥{formatYuan(result.estimate.developerShare)} → 加作品激励
          ¥{formatYuan(result.estimate.moduleSubsidy, 0)} → 扣劳务税 ¥{formatYuan(result.estimate.tax)} →
          <strong>预计到手 ¥{formatYuan(result.estimate.net)}</strong>
          <br />
          <strong>历史月份</strong>：不重新套公式，直接用当月结算单到手 ÷ 当月面额算出真实到手率，再乘该作品面额 →
          <strong>
            {isCurrentMonth ? '（选历史月份查看）' : `折算到手 ¥${formatYuan(result.actual?.moduleNet ?? 0)}`}
          </strong>
          <br />
          <span style={{ opacity: 0.75 }}>
            说明：生态费与分成只跟本组件流水有关；返还补贴档位看全站当月总流水；作品激励是平台按档位发的固定奖金；全站流水激励不计入单个组件。
          </span>
        </div>
      </section>
    </div>
  );
}
