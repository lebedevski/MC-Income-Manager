import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, TrendingUp, X } from 'lucide-react';
import {
  beijingDateKey,
  chartSeriesForRange,
  type ChartDayPoint,
  type ChartRange,
  type ChartSeriesPoint,
  type IncomeIntraday,
} from '../core/incomeChart';
import { detectRuntimePlatform } from '../core/platform';

interface MarketChartProps {
  /** 本地缓存的每日数据（不含今天也没关系） */
  days: Record<string, ChartDayPoint>;
  /** 今日分时样本（监听轮询时记录） */
  intraday?: IncomeIntraday;
  /** 当前今日累计钻石（实时） */
  todayDiamonds: number;
  loading: boolean;
  onRefresh: () => void;
}

function niceAxis(maxVal: number): { step: number; top: number } {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return { step: 1, top: 4 };
  const raw = maxVal / 4;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    const step = m * exp;
    if (step * 4 >= maxVal - 1e-9) return { step, top: step * 4 };
  }
  return { step: 10 * exp, top: 40 * exp };
}

function money(v: number): string {
  return `¥${v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function moneyShort(v: number): string {
  if (v >= 10_000) return `¥${(v / 10_000).toFixed(1)}万`;
  return `¥${Math.round(v).toLocaleString('zh-CN')}`;
}

function intShort(v: number): string {
  if (v >= 10_000) return `${(v / 10_000).toFixed(1)}万`;
  return String(Math.round(v));
}

const RANGES: Array<{ key: ChartRange; label: string }> = [
  { key: 'hour', label: '时' },
  { key: 'day', label: '日' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
];

const RANGE_HINT: Record<ChartRange, string> = {
  hour: '今日分时 · 监听时每轮记录一个点',
  day: '近 30 天 · 每日',
  week: '近 12 周 · 每周汇总',
  month: '近 6 个月 · 每月汇总',
};

export function MarketChart({
  days,
  intraday,
  todayDiamonds,
  loading,
  onRefresh,
}: MarketChartProps) {
  const [range, setRange] = useState<ChartRange>('day');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);

  // 移动端放大后横屏显示（CSS 旋转 90°，不用改系统方向）
  const isMobile = useMemo(() => {
    const r = detectRuntimePlatform();
    return r === 'capacitor-android' || r === 'capacitor-ios';
  }, []);
  const landscape = expanded && isMobile;

  // 放大后用更宽的画布比例（横屏铺满）
  const W = expanded ? 680 : 326;
  const H = expanded ? 240 : 250;
  const X0 = 30;
  const X1 = W - 30;
  const Y0 = 12;
  const Y1 = H - 24;

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const now = Date.now();
  const todayKey = beijingDateKey(now);
  const yesterdayKey = beijingDateKey(now - 86_400_000);

  // 把「今日累计（实时轮询）」并进当天的点：接口的每日数据一般只到昨天
  const daysWithToday = useMemo(() => {
    const next: Record<string, ChartDayPoint> = { ...days };
    const prev = next[todayKey];
    const live = Math.max(0, todayDiamonds);
    if (live > 0 || prev) {
      next[todayKey] = {
        date: todayKey,
        diamonds: Math.max(prev?.diamonds ?? 0, live),
        downloads: prev?.downloads ?? 0,
        active: prev?.active ?? 0,
      };
    }
    return next;
  }, [days, todayKey, todayDiamonds]);

  const series: ChartSeriesPoint[] = useMemo(
    () => chartSeriesForRange(daysWithToday, range, now, intraday),
    [daysWithToday, range, now, intraday],
  );

  const todayYuan = todayDiamonds / 100;
  const yesterday = days[yesterdayKey];
  const yesterdayYuan = yesterday ? yesterday.diamonds / 100 : null;
  const diff = yesterdayYuan !== null ? todayYuan - yesterdayYuan : null;
  const pct = yesterdayYuan !== null && yesterdayYuan > 0 ? (diff! / yesterdayYuan) * 100 : null;
  const up = diff !== null ? diff >= 0 : null;

  // 新增下载 / 活跃人数：今天没有就取最近一天有值的
  const latestWithStats = useMemo(() => {
    const vals = Object.values(days).filter((p) => p.downloads > 0 || p.active > 0);
    vals.sort((a, b) => (a.date < b.date ? 1 : -1));
    return vals[0] ?? null;
  }, [days]);
  const todayPoint = days[todayKey];
  const downloads = todayPoint?.downloads || latestWithStats?.downloads || 0;
  const active = todayPoint?.active || latestWithStats?.active || 0;

  /* ---------- 图表几何 ---------- */
  const n = series.length;
  const sales = series.map((p) => p.diamonds);
  const activeVals = series.map((p) => p.active);
  const hasActive = activeVals.some((v) => v > 0);
  const sAxis = niceAxis(Math.max(0, ...sales));
  const aAxis = niceAxis(Math.max(0, ...activeVals));
  const avg = sales.length > 0 ? sales.reduce((a, b) => a + b, 0) / sales.length : 0;

  /** 涨 → 红，跌 → 绿（A股习惯），没有对比数据时用白色 */
  const lineColor = up === null ? '#f6f7f8' : up ? '#ff6b6b' : '#39d98a';

  const xs = (i: number) => (n <= 1 ? (X0 + X1) / 2 : X0 + ((X1 - X0) * i) / (n - 1));
  const yS = (v: number) => Y1 - ((Y1 - Y0) * v) / sAxis.top;
  const yA = (v: number) => Y1 - ((Y1 - Y0) * v) / aAxis.top;

  const salesPts = series.map((p, i) => `${xs(i).toFixed(1)},${yS(p.diamonds).toFixed(1)}`).join(' ');
  const activePts = series.map((p, i) => `${xs(i).toFixed(1)},${yA(p.active).toFixed(1)}`).join(' ');
  const areaPath =
    n > 0
      ? `M ${xs(0).toFixed(1)} ${yS(sales[0]).toFixed(1)} ` +
        sales.map((v, i) => `L ${xs(i).toFixed(1)} ${yS(v).toFixed(1)}`).join(' ') +
        ` L ${xs(n - 1).toFixed(1)} ${Y1} L ${xs(0).toFixed(1)} ${Y1} Z`
      : '';

  // X 轴标签：点少就全显示，点多均匀取 4 个
  const labelIdxs = useMemo(() => {
    if (n <= 5) return series.map((_, i) => i);
    const idx = [0, Math.floor((n - 1) / 3), Math.floor((2 * (n - 1)) / 3), n - 1];
    return Array.from(new Set(idx));
  }, [n, series]);

  const hi = Math.min(n - 1, Math.max(0, hoverIdx ?? n - 1));
  const cross = n > 0 ? xs(hi) : 0;
  const crossY = n > 0 ? yS(sales[hi]) : 0;
  const crossAY = n > 0 ? yA(activeVals[hi]) : 0;
  const tipW = 106;
  const tipH = hasActive ? 49 : 40;
  let tipX = cross + 8;
  if (tipX + tipW > X1 + 24) tipX = cross - tipW - 8;
  tipX = Math.max(2, Math.min(tipX, W - tipW - 2));
  const tipY = Y0 + 6;

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (n <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    const idx = Math.round(((vx - X0) / (X1 - X0)) * (n - 1));
    setHoverIdx(Math.max(0, Math.min(n - 1, idx)));
  };

  const emptyHint =
    range === 'hour'
      ? '「时」视图用监听轮询时记录的今日分时样本：开始监听后每轮会在这里多一个点。'
      : loading
        ? '正在拉取官方每日数据…'
        : '点右上角刷新，会从官方「数据明细」拉取近 180 天的每日数据并缓存在本机；之后不会重复请求。';

  return (
    <section className={`fl-card mkt-card${expanded ? ' expanded' : ''}${landscape ? ' mkt-landscape' : ''}`}>
      <div className="mkt-head">
        <span className="fl-card-label">
          <TrendingUp size={14} />
          收益行情
        </span>
        <div className="mkt-head-right">
          {expanded && (
            <button
              type="button"
              className="mkt-refresh"
              onClick={() => setExpanded(false)}
              aria-label="关闭放大视图"
              title="关闭（Esc）"
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            className="mkt-refresh"
            onClick={onRefresh}
            disabled={loading}
            aria-label="刷新每日数据"
            title="从官方数据明细拉取每日数据（本地有缓存，不会频繁请求）"
          >
            <RefreshCw size={13} />
          </button>
          <div className="mkt-tabs" role="tablist" aria-label="时间周期">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                role="tab"
                aria-selected={range === r.key}
                className={range === r.key ? 'active' : ''}
                onClick={() => setRange(r.key)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mkt-main">
        <div>
          <div className="mkt-cap">今日总销售额</div>
          <div className="mkt-price tabular">{money(todayYuan)}</div>
        </div>
        <div className={`mkt-chg ${up === null ? '' : up ? 'up' : 'down'}`}>
          {up === null ? (
            <div className="mkt-chg-pill">暂无对比</div>
          ) : (
            <>
              <div className="mkt-chg-pill">
                {up ? '▲' : '▼'} {up ? '涨' : '跌'}
              </div>
              <div className="mkt-chg-abs tabular">
                {up ? '+' : '−'}
                {money(Math.abs(diff ?? 0))}
              </div>
              {pct !== null && (
                <div className="mkt-chg-pct tabular">
                  {up ? '+' : '−'}
                  {Math.abs(pct).toFixed(2)}%
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="mkt-meta tabular">
        <span>{yesterdayYuan !== null ? `较昨日 ${money(yesterdayYuan)}` : '较昨日 —'}</span>
        <span className="mkt-sep">·</span>
        <span>
          新增下载 <b>{downloads > 0 ? downloads.toLocaleString('zh-CN') : '—'}</b>
        </span>
        <span className="mkt-sep">·</span>
        <span>
          活跃人数 <b>{active > 0 ? active.toLocaleString('zh-CN') : '—'}</b>
        </span>
      </div>

      <div className="mkt-chart-cap">
        <span>走势 · {RANGE_HINT[range]}</span>
        <span>{hasActive ? '右轴 · 活跃人数' : '双击折线图放大'}</span>
      </div>

      {n === 0 ? (
        <div className="mkt-empty">
          <div className="mkt-empty-title">暂无走势数据</div>
          <div className="mkt-empty-sub">{emptyHint}</div>
        </div>
      ) : (
        <svg
          className="mkt-chart"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="总销售额与活跃人数折线图"
          onMouseMove={onMove}
          onMouseLeave={() => setHoverIdx(null)}
          onDoubleClick={() => setExpanded((v) => !v)}
          style={{ cursor: 'zoom-in' }}
        >
          <defs>
            <linearGradient id="mktAreaG" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={lineColor} stopOpacity="0.22" />
              <stop offset="1" stopColor={lineColor} stopOpacity="0" />
            </linearGradient>
            <filter id="mktGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.2" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <rect x="0" y="0" width={W} height={H} fill="#10151b" />

          {[0, 1, 2, 3, 4].map((k) => {
            const v = sAxis.step * k;
            const y = yS(v);
            const edge = k === 0 || k === 4;
            return (
              <g key={`tick-${k}`}>
                <line
                  x1={X0}
                  y1={y}
                  x2={X1}
                  y2={y}
                  stroke="#ffffff"
                  strokeOpacity={edge ? 0.2 : 0.1}
                  strokeWidth="1"
                  strokeDasharray={edge ? undefined : '2 3'}
                />
                <text
                  x={X0 - 4}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="8.2"
                  fill="#b8c1cb"
                  fontFamily="ui-monospace,Consolas,monospace"
                >
                  {moneyShort(v)}
                </text>
                {hasActive && (
                  <text
                    x={X1 + 4}
                    y={y + 3}
                    textAnchor="start"
                    fontSize="8.2"
                    fill="#d9b243"
                    fontFamily="ui-monospace,Consolas,monospace"
                  >
                    {intShort(aAxis.step * k)}
                  </text>
                )}
              </g>
            );
          })}

          {labelIdxs.map((i) => {
            const x = xs(i);
            const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
            return (
              <g key={`xl-${i}`}>
                <line x1={x} y1={Y0} x2={x} y2={Y1} stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1" />
                <text
                  x={x}
                  y={H - 7}
                  textAnchor={anchor}
                  fontSize="8.4"
                  fill="#8c96a1"
                  fontFamily="ui-monospace,Consolas,monospace"
                >
                  {series[i].label}
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill="url(#mktAreaG)" />
          <polyline
            points={salesPts}
            fill="none"
            stroke={lineColor}
            strokeWidth="2.1"
            strokeLinejoin="round"
            strokeLinecap="round"
            filter="url(#mktGlow)"
          />
          {hasActive && (
            <polyline
              points={activePts}
              fill="none"
              stroke="#f5c542"
              strokeWidth="1.9"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* 蓝色平均值线 */}
          {avg > 0 && (
            <g>
              <line
                x1={X0}
                y1={yS(avg)}
                x2={X1}
                y2={yS(avg)}
                stroke="#5aa9ff"
                strokeWidth="1.4"
                strokeDasharray="5 3"
              />
              <text
                x={X1 - 2}
                y={yS(avg) - 4}
                textAnchor="end"
                fontSize="8.4"
                fill="#84c0ff"
                fontFamily="ui-monospace,Consolas,monospace"
              >
                均值 {moneyShort(avg)}
              </text>
            </g>
          )}

          {/* 十字光标 + 提示框 */}
          <line
            x1={cross}
            y1={Y0}
            x2={cross}
            y2={Y1}
            stroke="#aab4c0"
            strokeOpacity="0.75"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <line
            x1={X0}
            y1={crossY}
            x2={X1}
            y2={crossY}
            stroke="#aab4c0"
            strokeOpacity="0.3"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <circle cx={cross} cy={crossY} r="3.6" fill={lineColor} stroke="#10151b" strokeWidth="1.4" />
          {hasActive && (
            <circle cx={cross} cy={crossAY} r="3.4" fill="#f5c542" stroke="#10151b" strokeWidth="1.4" />
          )}
          <rect x={tipX} y={tipY} width={tipW} height={tipH} fill="#1b232c" stroke="#3d4a57" strokeWidth="1" />
          <text
            x={tipX + 6}
            y={tipY + 13}
            fontSize="8.2"
            fill="#93a0ae"
            fontFamily="ui-monospace,Consolas,monospace"
          >
            {series[hi].title}
          </text>
          <text x={tipX + 6} y={tipY + 27} fontSize="9.2" fill={lineColor}>
            销售额 {money(sales[hi])}
          </text>
          {hasActive && (
            <text x={tipX + 6} y={tipY + 40} fontSize="9.2" fill="#f5c542">
              活跃 {activeVals[hi].toLocaleString('zh-CN')}
            </text>
          )}
        </svg>
      )}

      <div className="mkt-legend">
        <div className="mkt-legend-items">
          <span>
            <i className="mkt-dot" style={{ background: lineColor }} />
            总销售额
          </span>
          {hasActive && (
            <span>
              <i className="mkt-dot yellow" />
              活跃人数
            </span>
          )}
          {avg > 0 && (
            <span>
              <i className="mkt-dot blue" />
              平均值 {money(avg)}
            </span>
          )}
        </div>
        <span className="mkt-legend-hint">
          {loading ? '更新中…' : expanded ? '双击折线图或按 Esc 关闭' : '双击折线图放大 · 本地缓存 30 分钟内不重复请求'}
        </span>
      </div>
    </section>
  );
}
