import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  ChevronRight,
  Coins,
  Gem,
  Layers,
  PieChart,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Volume2,
} from 'lucide-react';
import type {
  BroadcastRecord,
  BroadcastSettings,
  DeveloperProfile,
  ModIncomeSnapshot,
  ModItem,
} from '../types';
import {
  buildBroadcastText,
  convertDiamondsToRmb,
  estimateNetRate,
  formatRmbForDisplay,
  netRatePercent,
  getProfitFlowSnapshot,
} from '../core/calc';
import { MiniSparkline, ScallopedPlayButton, WavyProgress } from './FlPrimitives';

interface MonitorTabProps {
  profile: DeveloperProfile;
  isMonitoring: boolean;
  isPolling: boolean;
  uptimeSeconds: number;
  selectedMods: ModItem[];
  snapshots: Record<string, ModIncomeSnapshot>;
  todayTotalDiamonds: number;
  lastIntervalDiamonds: number;
  lastPollAt: number | null;
  secondsRemaining: number;
  deltaSeries: number[];
  totalSeries: number[];
  settings: BroadcastSettings;
  history: BroadcastRecord[];
  onToggleMonitoring: () => void;
  onPollNow: (simulateOrderInDemo?: boolean) => void;
  onUpdateSettings: (patch: Partial<BroadcastSettings>) => void;
  onTestBroadcast: (diamonds?: number) => void;
  onReplayRecord: (record: BroadcastRecord) => void;
  onGoMods: () => void;
  onGoHistory: () => void;
  onGoSettings: () => void;
}

function formatHms(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function formatGrouped(n: number): string {
  return Math.round(n).toLocaleString('zh-CN');
}

export function MonitorTab({
  profile,
  isMonitoring,
  isPolling,
  uptimeSeconds,
  selectedMods,
  snapshots,
  todayTotalDiamonds,
  lastIntervalDiamonds,
  lastPollAt,
  secondsRemaining,
  deltaSeries,
  totalSeries,
  settings,
  history,
  onToggleMonitoring,
  onPollNow,
  onUpdateSettings,
  onTestBroadcast,
  onReplayRecord,
  onGoMods,
  onGoHistory,
  onGoSettings,
}: MonitorTabProps) {
  const [feedFilter, setFeedFilter] = useState<'all' | 'real' | 'test'>('all');

  const intervalSec = Math.max(60, settings.intervalMinutes * 60);
  const countdownPct = isMonitoring
    ? Math.min(100, Math.max(0, ((intervalSec - secondsRemaining) / intervalSec) * 100))
    : 0;

  const lastIntervalRmb = convertDiamondsToRmb(lastIntervalDiamonds, settings);
  const todayTotalRmb = convertDiamondsToRmb(todayTotalDiamonds, settings);

  const totalOrders = useMemo(
    () =>
      selectedMods.reduce((sum, mod) => sum + (snapshots[mod.id]?.orderCount ?? 0), 0),
    [selectedMods, snapshots],
  );

  const peakDelta = useMemo(() => {
    const vals = [...deltaSeries, lastIntervalDiamonds];
    return Math.max(0, ...vals);
  }, [deltaSeries, lastIntervalDiamonds]);

  const topContributors = useMemo(() => {
    return selectedMods
      .map((m) => ({
        mod: m,
        diamonds: snapshots[m.id]?.todayDiamonds ?? 0,
        orders: snapshots[m.id]?.orderCount ?? 0,
      }))
      .sort((a, b) => b.diamonds - a.diamonds);
  }, [selectedMods, snapshots]);

  const filteredHistory = useMemo(() => {
    return history
      .filter((r) => {
        if (feedFilter === 'real') return !r.isTest;
        if (feedFilter === 'test') return Boolean(r.isTest);
        return true;
      })
      .slice(0, 6);
  }, [history, feedFilter]);

  const samplePreviewDiamonds = lastIntervalDiamonds > 0 ? lastIntervalDiamonds : 600;
  const previewSpeech = buildBroadcastText(samplePreviewDiamonds, settings);
  // 平台政策折算：展示当前到手率（无作品流水时按单笔估算）
  const netRate = estimateNetRate(getProfitFlowSnapshot().modules, samplePreviewDiamonds);

  return (
    <>
      {/* ROW 1: FlClash Signature Top Bento (Status Hero + 2 Sparkline Metric Cards) */}
      <div className="bento-top">
        <section className="fl-card status-hero">
          <div className="status-hero-blob" />

          <div className="status-hero-left">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="fl-card-label">
                <Activity size={14} />
                播报状态
              </span>
              <span className={`live-badge ${isMonitoring ? 'on' : ''}`}>
                <span className="live-dot" />
                {isMonitoring ? '运行中' : '已暂停'}
              </span>
            </div>

            <div className="status-main-row">
              <div className="status-emblem">
                {settings.unit === 'diamond' ? <Gem size={20} /> : <Coins size={20} />}
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="status-headline tabular">
                  {settings.unit === 'diamond'
                    ? `${formatGrouped(todayTotalDiamonds)} 钻石`
                    : `¥ ${formatRmbForDisplay(todayTotalRmb)}`}
                </div>
                <div className="status-pills">
                  <span className="soft-pill">每 {settings.intervalMinutes} 分钟</span>
                  <span className={`soft-pill ${profile.isDemo ? 'warn' : 'ok'}`}>
                    {profile.isDemo ? '演示模式' : '已连网易'}
                  </span>
                </div>
              </div>
            </div>

            <div className="status-foot tabular">
              <div>
                <div className="status-kv-label">运行时长</div>
                <div className="status-kv-val">{isMonitoring ? formatHms(uptimeSeconds) : '00:00:00'}</div>
              </div>
              <div>
                <div className="status-kv-label">开发者账号</div>
                <div className="status-kv-val">{profile.nickname}</div>
              </div>
            </div>
          </div>

          <div className="status-hero-right">
            <ScallopedPlayButton
              active={isMonitoring}
              disabled={selectedMods.length === 0}
              onClick={onToggleMonitoring}
              ariaLabel={isMonitoring ? '暂停定时监听' : '启动定时监听'}
            />
          </div>
        </section>

        <div className="bento-spark-pair">
          {/* Interval Delta Sparkline Card */}
          <section className="fl-card spark-card">
            <div>
              <div className="fl-card-head" style={{ marginBottom: 6 }}>
                <span className="fl-card-label">
                  <ArrowUpRight size={14} />
                  区间新增
                </span>
                <span className="fl-card-meta tabular">峰值 {formatGrouped(peakDelta)}</span>
              </div>
              <div className="spark-figure-row tabular">
                <span className="spark-figure">
                  {settings.unit === 'diamond'
                    ? formatGrouped(lastIntervalDiamonds)
                    : formatRmbForDisplay(lastIntervalRmb)}
                </span>
                <span className="spark-unit">{settings.unit === 'diamond' ? '钻石' : '元'}</span>
              </div>
              <div className="spark-sub tabular">
                {settings.unit === 'diamond'
                  ? `折合 ¥${formatRmbForDisplay(lastIntervalRmb)}`
                  : `原始 ${formatGrouped(lastIntervalDiamonds)} 钻石`}
              </div>
            </div>
            <div className="spark-chart-wrap">
              <MiniSparkline values={deltaSeries} softTone />
            </div>
          </section>

          {/* Today Total Sparkline Card */}
          <section className="fl-card spark-card">
            <div>
              <div className="fl-card-head" style={{ marginBottom: 6 }}>
                <span className="fl-card-label">
                  <ArrowDownRight size={14} />
                  今日累计
                </span>
                <span className="fl-card-meta tabular">{totalOrders} 笔订单</span>
              </div>
              <div className="spark-figure-row tabular">
                <span className="spark-figure">
                  {settings.unit === 'diamond'
                    ? formatGrouped(todayTotalDiamonds)
                    : formatRmbForDisplay(todayTotalRmb)}
                </span>
                <span className="spark-unit">{settings.unit === 'diamond' ? '钻石' : '元'}</span>
              </div>
              <div className="spark-sub tabular">
                {settings.unit === 'diamond'
                  ? `折合 ¥${formatRmbForDisplay(todayTotalRmb)}`
                  : `累计 ${formatGrouped(todayTotalDiamonds)} 钻石`}
              </div>
            </div>
            <div className="spark-chart-wrap">
              <MiniSparkline values={totalSeries} />
            </div>
          </section>
        </div>
      </div>

      {/* ROW 2: FlClash Mode Pills + Quick Toggle Switch Row */}
      <div className="bento-controls">
        <section className="fl-card mode-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="fl-card-label">播报单位</span>
            <div className="mode-pills">
              <button
                type="button"
                className={`mode-pill-btn ${settings.unit === 'diamond' ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ unit: 'diamond' })}
              >
                <Gem size={14} />
                钻石
              </button>
              <button
                type="button"
                className={`mode-pill-btn ${settings.unit === 'rmb' ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ unit: 'rmb' })}
              >
                <Coins size={14} />
                元
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="fl-btn sm"
              onClick={() => onTestBroadcast(600)}
              title="试听语音播报"
            >
              <Volume2 size={14} />
              试听
            </button>
            {profile.isDemo && (
              <button
                type="button"
                className="fl-btn primary sm"
                disabled={isPolling || selectedMods.length === 0}
                onClick={() => onPollNow(true)}
              >
                <Sparkles size={14} />
                模拟到账
              </button>
            )}
          </div>
        </section>

        <div className="bento-switch-pair">
          <section className="fl-card switch-card">
            <div>
              <div className="switch-card-title tabular">
                {settings.conversionMode === 'manual'
                  ? `系数 ${settings.applyMultiplier ? `×${settings.multiplier}` : '未启用'}`
                  : `到手率 ${netRatePercent(netRate).toFixed(2)}%`}
              </div>
              <div className="switch-card-sub">
                {settings.conversionMode === 'manual'
                  ? '100:1 换算后再乘'
                  : '生态费 / 分成 / 补贴 / 税'}
              </div>
            </div>
            <button
              type="button"
              aria-label="切换手动系数折算"
              className={`fl-switch ${settings.conversionMode === 'manual' ? 'on' : ''}`}
              onClick={() =>
                onUpdateSettings({
                  conversionMode: settings.conversionMode === 'manual' ? 'policy' : 'manual',
                })
              }
            />
          </section>

          <section className="fl-card switch-card">
            <div>
              <div className="switch-card-title">叮！提示音</div>
              <div className="switch-card-sub">
                {settings.playDingChime ? '清脆铃声 + 语音' : '仅语音播报'}
              </div>
            </div>
            <button
              type="button"
              aria-label="切换叮提示音"
              className={`fl-switch ${settings.playDingChime ? 'on' : ''}`}
              onClick={() => onUpdateSettings({ playDingChime: !settings.playDingChime })}
            />
          </section>
        </div>
      </div>

      {/* ROW 3: FlClash 4-Card Compact Metric Bento */}
      <div className="bento-quad">
        {/* Card A: Countdown with Material 3 Wavy Progress */}
        <section className="fl-card quad-card">
          <div className="fl-card-head" style={{ marginBottom: 0 }}>
            <span className="fl-card-label">
              <Timer size={14} />
              下次统计
            </span>
            <button
              type="button"
              className="fl-icon-btn"
              onClick={() => onPollNow(false)}
              disabled={isPolling || selectedMods.length === 0}
              title="立即同步统计"
            >
              <RefreshCw size={14} className={isPolling ? 'spin' : ''} />
            </button>
          </div>
          <div className="quad-big tabular">
            {isMonitoring ? formatMmSs(secondsRemaining) : '待机中'}
          </div>
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 11,
                color: 'var(--text-2)',
                marginBottom: 4,
              }}
              className="tabular"
            >
              <span>{isMonitoring ? `${Math.round(countdownPct)}%` : '未启动'}</span>
              <span>{lastPollAt ? formatClock(lastPollAt) : `间隔 ${settings.intervalMinutes}分`}</span>
            </div>
            <WavyProgress percent={countdownPct} active={isMonitoring} />
          </div>
        </section>

        {/* Card B: Quick Conversion Selector */}
        <section className="fl-card quad-card">
          <div className="fl-card-head" style={{ marginBottom: 0 }}>
            <span className="fl-card-label">
              <SlidersHorizontal size={14} />
              折算方式
            </span>
            <button
              type="button"
              className="fl-icon-btn"
              onClick={onGoSettings}
              title="精细调节折算"
            >
              <ChevronRight size={15} />
            </button>
          </div>
          <div className="quad-big tabular">
            {settings.conversionMode === 'manual'
              ? settings.applyMultiplier
                ? `× ${settings.multiplier}`
                : '× 1.0'
              : `${netRatePercent(netRate).toFixed(1)}%`}
          </div>
          <div className="chip-row">
            <button
              type="button"
              className={`fl-chip ${settings.conversionMode !== 'manual' ? 'active' : ''}`}
              style={{ padding: '4px 9px', fontSize: 11 }}
              onClick={() => onUpdateSettings({ conversionMode: 'policy' })}
            >
              平台政策
            </button>
            {[0.3, 0.5, 1.0].map((v) => (
              <button
                key={v}
                type="button"
                className={`fl-chip ${
                  settings.conversionMode === 'manual' &&
                  settings.applyMultiplier &&
                  Math.abs(settings.multiplier - v) < 0.001
                    ? 'active'
                    : ''
                }`}
                style={{ padding: '4px 9px', fontSize: 11 }}
                onClick={() =>
                  onUpdateSettings({
                    conversionMode: 'manual',
                    applyMultiplier: true,
                    multiplier: v,
                  })
                }
              >
                {v}
              </button>
            ))}
          </div>
        </section>

        {/* Card C: Live Speech Template Preview */}
        <section className="fl-card quad-card">
          <div className="fl-card-head" style={{ marginBottom: 0 }}>
            <span className="fl-card-label">
              <Bell size={14} />
              播报模板
            </span>
            <button
              type="button"
              className="fl-icon-btn"
              onClick={() => onTestBroadcast(samplePreviewDiamonds)}
              title="试听该播报"
            >
              <Volume2 size={14} />
            </button>
          </div>
          <div
            style={{
              fontSize: 13.5,
              fontWeight: 700,
              lineHeight: 1.45,
              color: 'var(--primary)',
            }}
          >
            「{previewSpeech}」
          </div>
          <div className="fl-card-meta">
            {settings.silentWhenZero ? '0 收益时静默不打扰' : '每次周期均播报'}
          </div>
        </section>

        {/* Card D: Mod Revenue Share Bar (FlClash Memory Bar Motif) */}
        <section className="fl-card quad-card">
          <div className="fl-card-head" style={{ marginBottom: 0 }}>
            <span className="fl-card-label">
              <PieChart size={14} />
              模组分布
            </span>
            <span className="fl-card-meta tabular">{selectedMods.length} 个</span>
          </div>
          <div className="quad-big tabular">{formatGrouped(todayTotalDiamonds)} 钻</div>
          <div>
            <div className="segmented-bar" style={{ marginBottom: 6 }}>
              {todayTotalDiamonds > 0 ? (
                topContributors.slice(0, 3).map((c, idx) => {
                  const pct = Math.max(4, (c.diamonds / todayTotalDiamonds) * 100);
                  const opacities = [1, 0.55, 0.28];
                  return (
                    <div
                      key={c.mod.id}
                      className="seg-bar-fill"
                      style={{
                        width: `${pct}%`,
                        background: 'var(--primary)',
                        opacity: opacities[idx] ?? 0.25,
                      }}
                    />
                  );
                })
              ) : (
                <div className="seg-bar-fill" style={{ width: '0%' }} />
              )}
            </div>
            <div className="fl-card-meta" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {topContributors[0] && topContributors[0].diamonds > 0
                ? `最高：${topContributors[0].mod.name}`
                : '暂未产生今日流水'}
            </div>
          </div>
        </section>
      </div>

      {/* ROW 4: Bottom Two-Column Bento (Recent Broadcast Feed + Monitored Mods) */}
      <div className="bento-bottom">
        <section className="fl-card">
          <div className="fl-card-head">
            <div className="pill-tabs" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`pill-tab ${feedFilter === 'all' ? 'active' : ''}`}
                onClick={() => setFeedFilter('all')}
              >
                {history.length} 全部流水
              </button>
              <button
                type="button"
                className={`pill-tab ${feedFilter === 'real' ? 'active' : ''}`}
                onClick={() => setFeedFilter('real')}
              >
                实际到账
              </button>
              <button
                type="button"
                className={`pill-tab ${feedFilter === 'test' ? 'active' : ''}`}
                onClick={() => setFeedFilter('test')}
              >
                试听
              </button>
            </div>
            <button type="button" className="fl-icon-btn" onClick={onGoHistory} title="查看完整流水">
              <ChevronRight size={16} />
            </button>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="empty-box">
              暂无播报记录。点击右上角波浪按钮启动监听后，每隔 {settings.intervalMinutes} 分钟有新增收益会自动「叮！」一声播报。
            </div>
          ) : (
            <div className="clean-list">
              {filteredHistory.map((rec) => (
                <div key={rec.id} className="clean-row">
                  <div className="row-icon-badge">
                    {rec.unit === 'diamond' ? <Gem size={15} /> : <Coins size={15} />}
                  </div>
                  <div className="row-body">
                    <div className="row-title">{rec.speechText}</div>
                    <div className="row-sub tabular">
                      <span>{formatClock(rec.timestamp)}</span>
                      <span>+{formatGrouped(rec.deltaDiamonds)} 钻</span>
                      <span>¥{formatRmbForDisplay(rec.convertedRmb)}</span>
                      {rec.isTest && <span className="soft-pill warn">试听</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="fl-icon-btn"
                    onClick={() => onReplayRecord(rec)}
                    title="重播语音"
                  >
                    <Volume2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Layers size={14} />
              监听模组
              <span className="soft-pill primary tabular">{selectedMods.length}</span>
            </span>
            <button type="button" className="fl-icon-btn" onClick={onGoMods} title="管理监听模组">
              <ChevronRight size={16} />
            </button>
          </div>

          {selectedMods.length === 0 ? (
            <div className="empty-box">
              未选择监控模组
              <br />
              <button
                type="button"
                className="fl-btn primary sm"
                style={{ marginTop: 10 }}
                onClick={onGoMods}
              >
                去选择模组
              </button>
            </div>
          ) : (
            <div className="clean-list">
              {topContributors.slice(0, 6).map(({ mod, diamonds, orders }) => (
                <div key={`${mod.platform}:${mod.id}`} className="clean-row">
                  <div className="row-icon-badge">
                    {mod.name.slice(0, 1)}
                  </div>
                  <div className="row-body">
                    <div className="row-title">{mod.name}</div>
                    <div className="row-sub tabular">
                      <span>{mod.platform === 'pe' ? '手游 PE' : '端游 PC'}</span>
                      {mod.hasLobbyChannel && <span>· 联机大厅</span>}
                      <span>· {orders} 笔</span>
                    </div>
                  </div>
                  <div className="row-right tabular">
                    <div className="row-val">{formatGrouped(diamonds)} 钻</div>
                    <div className="row-val-sub">
                      ¥{formatRmbForDisplay(convertDiamondsToRmb(diamonds, settings))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
