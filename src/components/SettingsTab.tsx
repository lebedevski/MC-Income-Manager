import { useEffect, useState } from 'react';
import {
  Bell,
  Calculator,
  CalendarCheck,
  Clock,
  Coins,
  ExternalLink,
  Gem,
  Github,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  Sun,
  UserCircle2,
  Volume2,
} from 'lucide-react';
import type {
  BroadcastSettings,
  DeveloperProfile,
  DingStyleId,
  RuntimePlatform,
  VoicePackId,
} from '../types';
import { announceRevenue, playDingSfxPreview, prefetchAlipayVoice } from '../core/audioAndSpeech';
import {
  buildBroadcastText,
  clampIntervalMinutes,
  clampMultiplier,
  convertDiamondsToRmb,
  estimateNetRate,
  formatRmbForDisplay,
  getProfitFlowSnapshot,
  netRatePercent,
} from '../core/calc';
import { getRuntimeLabel, platformOpenExternal } from '../core/platform';
import {
  describeSettlementStatus,
  nextSettlementDate,
  type SettlementStatus,
} from '../core/settlement';

interface SettingsTabProps {
  profile: DeveloperProfile;
  runtime: RuntimePlatform;
  settings: BroadcastSettings;
  settlement: SettlementStatus | null;
  settlementChecking: boolean;
  settlementError: string | null;
  ecoFeeInfo: { rate: number; months: string[]; fromHistory: boolean };
  currentVersion: string;
  updateInfo: {
    currentVersion: string;
    latestVersion: string;
    name: string;
    url: string;
    notes: string;
    publishedAt: string;
    hasUpdate: boolean;
  } | null;
  updateChecking: boolean;
  onCheckUpdate: () => void;
  onChangeSettings: (patch: Partial<BroadcastSettings>) => void;
  onTestBroadcast: (sampleDiamonds: number) => void;
  onCheckSettlement: () => void;
  onOpenSettlementPage: () => void;
  onLogout: () => void;
}

const INTERVAL_PRESETS = [1, 3, 5, 10, 15, 30, 60];
const MULTIPLIER_PRESETS = [
  { label: '0.3 默认', value: 0.3 },
  { label: '0.35', value: 0.35 },
  { label: '0.5', value: 0.5 },
  { label: '0.7', value: 0.7 },
  { label: '1.0 原价', value: 1.0 },
];

const DING_STYLES: Array<{ id: DingStyleId; label: string }> = [
  { id: 'crystal', label: '晶莹收款叮' },
  { id: 'coin', label: '金币清音' },
  { id: 'bell', label: '实体铜铃' },
  { id: 'alipay', label: '支付宝叮' },
];

const VOICE_PACKS: Array<{ id: VoicePackId; label: string; desc: string }> = [
  { id: 'xiaoxiao', label: '晓晓 · 温柔女声', desc: '亲切自然，默认推荐' },
  { id: 'xiaoyi', label: '晓伊 · 灵动女声', desc: '清甜明快，活泼播报' },
  { id: 'yunxi', label: '云希 · 阳光男声', desc: '清澈沉稳，干练播报' },
  {
    id: 'alipay',
    label: '支付宝到账 · 经典女声',
    desc: '「支付宝到账 X 元」趣味音色，按人民币口径播报',
  },
];

export function SettingsTab({
  profile,
  runtime,
  settings,
  settlement,
  settlementChecking,
  settlementError,
  ecoFeeInfo,
  currentVersion,
  updateInfo,
  updateChecking,
  onCheckUpdate,
  onChangeSettings,
  onTestBroadcast,
  onCheckSettlement,
  onOpenSettlementPage,
  onLogout,
}: SettingsTabProps) {
  const [sampleDiamonds, setSampleDiamonds] = useState(600);
  const [multiplierDraft, setMultiplierDraft] = useState(String(settings.multiplier));

  useEffect(() => {
    setMultiplierDraft(String(settings.multiplier));
  }, [settings.multiplier]);

  // 选中支付宝音效包后提前解码音节片段，避免第一次到账播报出现延迟
  useEffect(() => {
    if (settings.voiceId === 'alipay') {
      void prefetchAlipayVoice();
    }
  }, [settings.voiceId]);

  const previewRmb = convertDiamondsToRmb(sampleDiamonds, settings);
  const previewSpeech = buildBroadcastText(sampleDiamonds, settings);
  // 平台政策折算：按各作品今日累计流水近似当月流水，实时展示到手率构成
  const netRate = estimateNetRate(getProfitFlowSnapshot().modules, sampleDiamonds);
  const nextSettlement = nextSettlementDate();
  const settlementCheckedAt = settlement?.checkedAt
    ? new Date(settlement.checkedAt).toLocaleTimeString('zh-CN', { hour12: false })
    : '尚未检查';

  const handleMultiplierTextChange = (raw: string) => {
    setMultiplierDraft(raw);
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0.01 && parsed <= 10) {
      onChangeSettings({ multiplier: clampMultiplier(parsed) });
    }
  };

  const applyPresetMultiplier = (value: number) => {
    setMultiplierDraft(String(value));
    onChangeSettings({ applyMultiplier: true, multiplier: value });
  };

  return (
    <div className="settings-grid">
      {/* Left Column */}
      <div className="pref-stack">
        {/* Conversion & Unit Card */}
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Calculator size={15} />
              播报单位与换算系数
            </span>
            <span className="soft-pill primary">100 钻石 = 1 元</span>
          </div>

          <div className="pref-stack">
            <div className="mode-pills" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
              <button
                type="button"
                className={`mode-pill-btn ${settings.unit === 'diamond' ? 'active' : ''}`}
                style={{ justifyContent: 'center' }}
                onClick={() => onChangeSettings({ unit: 'diamond' })}
              >
                <Gem size={15} />
                播报钻石
              </button>
              <button
                type="button"
                className={`mode-pill-btn ${settings.unit === 'rmb' ? 'active' : ''}`}
                style={{ justifyContent: 'center' }}
                onClick={() => onChangeSettings({ unit: 'rmb' })}
              >
                <Coins size={15} />
                播报人民币（元）
              </button>
            </div>

            <div className="pref-row">
              <div>
                <div className="pref-title">人民币折算方式</div>
                <div className="pref-desc">
                  平台政策：生态费 {Math.round(ecoFeeInfo.rate * 1000) / 10}% → 分成 50/52.5/55% → 返还补贴 → 劳务报酬税
                </div>
              </div>
              <div className="mode-pills">
                <button
                  type="button"
                  className={`mode-pill-btn ${settings.conversionMode !== 'manual' ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ conversionMode: 'policy' })}
                >
                  平台政策
                </button>
                <button
                  type="button"
                  className={`mode-pill-btn ${settings.conversionMode === 'manual' ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ conversionMode: 'manual' })}
                >
                  手动系数
                </button>
              </div>
            </div>

            {settings.conversionMode === 'manual' ? (
              <>
                <div className="pref-row">
                  <div>
                    <div className="pref-title">转换后乘以系数</div>
                    <div className="pref-desc">默认 0.3（先按 100:1 换算后再乘以自定义系数）</div>
                  </div>
                  <button
                    type="button"
                    aria-label="切换转换后乘以系数"
                    className={`fl-switch ${settings.applyMultiplier ? 'on' : ''}`}
                    onClick={() => onChangeSettings({ applyMultiplier: !settings.applyMultiplier })}
                  />
                </div>

                {settings.applyMultiplier && (
                  <div>
                    <div className="pref-row" style={{ marginBottom: 8 }}>
                      <span className="pref-title">系数调节</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="fl-card-meta">×</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max="10"
                          className="fl-num-input tabular"
                          value={multiplierDraft}
                          onChange={(e) => handleMultiplierTextChange(e.target.value)}
                          onBlur={() => setMultiplierDraft(String(settings.multiplier))}
                        />
                      </div>
                    </div>

                    <input
                      type="range"
                      className="fl-range"
                      min={0.05}
                      max={1.0}
                      step={0.01}
                      value={Math.min(1, Math.max(0.05, settings.multiplier))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setMultiplierDraft(String(v));
                        onChangeSettings({ multiplier: v });
                      }}
                    />

                    <div className="chip-row" style={{ marginTop: 10 }}>
                      {MULTIPLIER_PRESETS.map((p) => (
                        <button
                          key={p.value}
                          type="button"
                          className={`fl-chip ${
                            Math.abs(settings.multiplier - p.value) < 0.001 ? 'active' : ''
                          }`}
                          onClick={() => applyPresetMultiplier(p.value)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="pref-desc" style={{ lineHeight: 1.75 }}>
                综合到手率 <strong>{netRatePercent(netRate).toFixed(2)}%</strong>
                ：生态费 {(ecoFeeInfo.rate * 100).toFixed(1)}% · 返还补贴{' '}
                {Math.round(netRate.subsidyPercent * 100)}% · 劳务税{' '}
                {(netRate.developerShareYuan > 0
                  ? (netRate.taxYuan / netRate.developerShareYuan) * 100
                  : 0
                ).toFixed(1)}
                %
                <br />
                依据：{Math.round(netRate.flow).toLocaleString('zh-CN')} 钻石流水
                （各作品今日累计，近似当月口径）
                {netRate.usedFallbackFlow
                  ? '；暂无作品流水，暂按单笔最低档（分成 50% + 补贴 50%）估算'
                  : `；月度激励约 ${(netRate.moduleSubsidyYuan + netRate.flowIncentiveYuan).toFixed(0)} 元另计，不随单笔到账增长`}
              </div>
            )}

            <div className="preview-bubble">
              <div className="pref-row">
                <span className="fl-card-label" style={{ color: 'var(--text)' }}>
                  实时试算钻石
                </span>
                <input
                  type="number"
                  className="fl-num-input tabular"
                  style={{ background: 'var(--card)' }}
                  min={1}
                  max={9999999}
                  value={sampleDiamonds}
                  onChange={(e) =>
                    setSampleDiamonds(Math.max(1, Math.round(Number(e.target.value) || 0)))
                  }
                />
              </div>
              <div className="pref-desc tabular" style={{ marginTop: 0 }}>
                {settings.conversionMode === 'manual' ? (
                  <>
                    {sampleDiamonds} 钻石 ÷ {settings.diamondPerRmb}
                    {settings.applyMultiplier ? ` × ${settings.multiplier}` : ''} ={' '}
                  </>
                ) : (
                  <>
                    {sampleDiamonds} 钻石 × {netRatePercent(netRate).toFixed(2)}%（到手率） ={' '}
                  </>
                )}
                <strong>{formatRmbForDisplay(previewRmb)} 元</strong>
              </div>
              <div className="preview-sentence">播报内容：「{previewSpeech}」</div>
              <button
                type="button"
                className="fl-btn primary sm"
                style={{ alignSelf: 'flex-start', marginTop: 2 }}
                onClick={() => onTestBroadcast(sampleDiamonds)}
              >
                <Volume2 size={14} />
                立即试听当前播报效果
              </button>
            </div>
          </div>
        </section>

        {/* Interval Settings Card */}
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Clock size={15} />
              统计周期（每隔 X 分钟）
            </span>
            <span className="soft-pill primary tabular">每 {settings.intervalMinutes} 分钟</span>
          </div>

          <div className="chip-row" style={{ marginBottom: 14 }}>
            {INTERVAL_PRESETS.map((min) => (
              <button
                key={min}
                type="button"
                className={`fl-chip ${settings.intervalMinutes === min ? 'active' : ''}`}
                onClick={() => onChangeSettings({ intervalMinutes: min })}
              >
                {min} 分钟
              </button>
            ))}
          </div>

          <div className="pref-row">
            <div>
              <div className="pref-title">自定义分钟</div>
              <div className="pref-desc">范围 1 ~ 1440 分钟，仅播报这几分钟的新增收益</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="number"
                className="fl-num-input tabular"
                min={1}
                max={1440}
                value={settings.intervalMinutes}
                onChange={(e) =>
                  onChangeSettings({
                    intervalMinutes: clampIntervalMinutes(Number(e.target.value)),
                  })
                }
              />
              <span className="fl-card-meta">分</span>
            </div>
          </div>
        </section>

        {/* Settlement Watch Card */}
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <CalendarCheck size={15} />
              结算监听（每月 10 日）
            </span>
            <span className={`soft-pill ${settlement?.available ? 'primary' : ''}`}>
              {settlement?.available ? '可结算' : settings.settlementWatch ? '监听中' : '已关闭'}
            </span>
          </div>

          <div className="pref-stack">
            <div className="pref-row">
              <div>
                <div className="pref-title">开放结算时提醒我</div>
                <div className="pref-desc">
                  官方每月 10 日开放上月收益结算，遇周末 / 法定节假日顺延；开启后自动检测结算单，
                  出现可结算月份就弹提醒并响铃
                </div>
              </div>
              <button
                type="button"
                aria-label="切换结算监听"
                className={`fl-switch ${settings.settlementWatch ? 'on' : ''}`}
                onClick={() => onChangeSettings({ settlementWatch: !settings.settlementWatch })}
              />
            </div>

            <div className="pref-desc" style={{ lineHeight: 1.8 }}>
              下次预计开放：<strong>{nextSettlement.label}</strong>
              {nextSettlement.daysLeft > 0 ? `（还有 ${nextSettlement.daysLeft} 天）` : ''}
              <br />
              {settlement?.available ? (
                <>
                  当前可结算：<strong>{settlement.months.join('、')}</strong>
                  ，合计 <strong>¥{settlement.totalAvailable.toFixed(2)}</strong>
                </>
              ) : (
                <>当前：暂无可结算月份</>
              )}
              {' ｜ '}上次检查 {settlementCheckedAt}
              {settlementError ? (
                <>
                  {' ｜ '}
                  <span style={{ color: '#e5484d' }}>{settlementError}</span>
                </>
              ) : null}
            </div>

            {settlement && settlement.rows.length > 0 && (
              <div className="pref-desc">
                最近结算单：
                {settlement.rows
                  .slice(0, 3)
                  .map(
                    (row) =>
                      `${row.month || '—'} · ${describeSettlementStatus(row.status)}${
                        row.availableIncome > 0 ? ` ¥${row.availableIncome.toFixed(2)}` : ''
                      }`,
                  )
                  .join(' ｜ ')}
              </div>
            )}

            <div className="chip-row">
              <button
                type="button"
                className="fl-btn sm"
                onClick={onCheckSettlement}
                disabled={settlementChecking}
              >
                <RefreshCw size={14} className={settlementChecking ? 'spin' : ''} />
                {settlementChecking ? '检查中…' : '立即检查'}
              </button>
              <button type="button" className="fl-btn primary sm" onClick={onOpenSettlementPage}>
                <ExternalLink size={14} />
                打开结算页
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Right Column */}
      <div className="pref-stack">
        {/* FlClash Material You Appearance Card */}
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Palette size={15} />
              外观与主题
            </span>
          </div>

          <div className="pref-stack">
            <div className="pref-row">
              <div>
                <div className="pref-title">色彩模式</div>
                <div className="pref-desc">浅色明净 / 暖黑深邃，随时切换</div>
              </div>
              <div className="mode-pills">
                <button
                  type="button"
                  className={`mode-pill-btn ${settings.theme === 'light' ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ theme: 'light' })}
                >
                  <Sun size={14} />
                  浅色
                </button>
                <button
                  type="button"
                  className={`mode-pill-btn ${settings.theme === 'dark' ? 'active' : ''}`}
                  onClick={() => onChangeSettings({ theme: 'dark' })}
                >
                  <Moon size={14} />
                  深色
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Voice & Sound Settings */}
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Bell size={15} />
              语音与提示音
            </span>
          </div>

          <div className="pref-stack">
            <div className="pref-row">
              <div>
                <div className="pref-title">前置清脆「叮！」音效</div>
                <div className="pref-desc">实体声学铃声先响，随后自然播报到账金额</div>
              </div>
              <button
                type="button"
                className={`fl-switch ${settings.playDingChime ? 'on' : ''}`}
                onClick={() => onChangeSettings({ playDingChime: !settings.playDingChime })}
              />
            </div>

            {settings.playDingChime && (
              <div>
                <div className="pref-title" style={{ marginBottom: 8 }}>
                  「叮！」音效风格（点击即试听）
                </div>
                <div className="chip-row">
                  {DING_STYLES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={`fl-chip ${settings.dingStyle === st.id ? 'active' : ''}`}
                      onClick={() => {
                        onChangeSettings({ dingStyle: st.id });
                        void playDingSfxPreview(st.id, settings.speechVolume);
                      }}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="pref-title" style={{ marginBottom: 4 }}>
                真人神经配音音色（内置离线）
              </div>
              <div className="pref-desc" style={{ marginBottom: 8 }}>
                告别机械系统朗读，三端统一自然人声（点击切换并试听）
              </div>
              <div className="chip-row">
                {VOICE_PACKS.map((vp) => (
                  <button
                    key={vp.id}
                    type="button"
                    className={`fl-chip ${settings.voiceId === vp.id ? 'active' : ''}`}
                    title={vp.desc}
                    onClick={() => {
                      onChangeSettings({ voiceId: vp.id });
                      if (vp.id === 'alipay') {
                        void prefetchAlipayVoice();
                      }
                      void announceRevenue(sampleDiamonds, { ...settings, voiceId: vp.id });
                    }}
                  >
                    {vp.label}
                  </button>
                ))}
              </div>
              {settings.voiceId === 'alipay' && (
                <div className="pref-desc" style={{ marginTop: 8 }}>
                  支付宝音色固定按人民币口径播报（「支付宝到账 1.8 元」），金额为按当前折算口径算出的
                  到手金额；开场「叮」声已内置在该音效里，无需再开前置音效。
                </div>
              )}
            </div>

            <div className="pref-row">
              <div>
                <div className="pref-title">无新增收益时静默</div>
                <div className="pref-desc">本周期新增为 0 钻石时不发出播报</div>
              </div>
              <button
                type="button"
                className={`fl-switch ${settings.silentWhenZero ? 'on' : ''}`}
                onClick={() => onChangeSettings({ silentWhenZero: !settings.silentWhenZero })}
              />
            </div>

            <div>
              <div className="pref-row" style={{ marginBottom: 4 }}>
                <span className="pref-title">语速</span>
                <span className="fl-card-meta tabular">{settings.speechRate.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                className="fl-range"
                min={0.7}
                max={1.5}
                step={0.05}
                value={settings.speechRate}
                onChange={(e) => onChangeSettings({ speechRate: Number(e.target.value) })}
              />
            </div>

            <div>
              <div className="pref-row" style={{ marginBottom: 4 }}>
                <span className="pref-title">音量</span>
                <span className="fl-card-meta tabular">
                  {Math.round(settings.speechVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                className="fl-range"
                min={0.1}
                max={1.0}
                step={0.05}
                value={settings.speechVolume}
                onChange={(e) => onChangeSettings({ speechVolume: Number(e.target.value) })}
              />
            </div>
          </div>
        </section>

        {/* Background & Account */}
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <UserCircle2 size={15} />
              后台与账号
            </span>
            <span className="soft-pill">{getRuntimeLabel(runtime)}</span>
          </div>

          <div className="pref-stack">
            {runtime === 'tauri' && (
              <div className="pref-row">
                <div>
                  <div className="pref-title">关闭窗口最小化到系统托盘</div>
                  <div className="pref-desc">后台静默监听收益并准时语音播报</div>
                </div>
                <button
                  type="button"
                  className={`fl-switch ${settings.minimizeToTray ? 'on' : ''}`}
                  onClick={() => onChangeSettings({ minimizeToTray: !settings.minimizeToTray })}
                />
              </div>
            )}

            {(runtime === 'capacitor-android' || runtime === 'capacitor-ios') && (
              <div className="pref-row">
                <div>
                  <div className="pref-title">
                    {runtime === 'capacitor-android' ? '前台常驻保活服务' : '监听时保持屏幕常亮'}
                  </div>
                  <div className="pref-desc">
                    {runtime === 'capacitor-android'
                      ? '常驻状态栏通知，降低系统后台清理风险'
                      : '避免 iOS 息屏挂起定时播报'}
                  </div>
                </div>
                <button
                  type="button"
                  className={`fl-switch ${settings.keepAwakeMobile ? 'on' : ''}`}
                  onClick={() => onChangeSettings({ keepAwakeMobile: !settings.keepAwakeMobile })}
                />
              </div>
            )}

            <div className="clean-row" style={{ marginTop: 2 }}>
              <div className="row-icon-badge">{profile.nickname.slice(0, 1)}</div>
              <div className="row-body">
                <div className="row-title">
                  {profile.nickname}
                  {profile.isDemo && (
                    <span className="soft-pill warn" style={{ marginLeft: 6 }}>
                      演示
                    </span>
                  )}
                </div>
                <div className="row-sub">
                  Lv.{profile.level} · 在售作品 {profile.onSaleItemCount} 个
                </div>
              </div>
              <button type="button" className="fl-btn sm danger" onClick={onLogout}>
                <LogOut size={14} />
                退出
              </button>
            </div>
          </div>
        </section>

        {/* 关于 / GitHub */}
        <section className="fl-card">
          <div className="fl-card-head">
            <span className="fl-card-label">
              <Github size={15} />
              关于
            </span>
            <span className="soft-pill">MIT</span>
          </div>

          <div className="pref-stack">
            <div className="pref-row">
              <div>
                <div className="pref-title">GitHub 仓库</div>
                <div className="pref-desc">源码与版本发布：lebedevski/MC-Income-Manager</div>
              </div>
              <button
                type="button"
                className="fl-btn sm"
                onClick={() => void platformOpenExternal('https://github.com/lebedevski/MC-Income-Manager')}
              >
                <ExternalLink size={14} />
                打开仓库
              </button>
            </div>

            <div className="pref-row">
              <div>
                <div className="pref-title">版本与更新</div>
                <div className="pref-desc">
                  当前版本 v{currentVersion}
                  {updateInfo
                    ? updateInfo.hasUpdate
                      ? ` · 发现新版本 v${updateInfo.latestVersion}`
                      : ' · 已是最新版本'
                    : ''}
                </div>
              </div>
              <div className="chip-row">
                {updateInfo?.hasUpdate && (
                  <button
                    type="button"
                    className="fl-btn sm primary"
                    onClick={() => void platformOpenExternal(updateInfo.url)}
                  >
                    <ExternalLink size={14} />
                    查看更新
                  </button>
                )}
                <button
                  type="button"
                  className="fl-btn sm"
                  onClick={onCheckUpdate}
                  disabled={updateChecking}
                >
                  <RefreshCw size={14} className={updateChecking ? 'spin' : ''} />
                  {updateChecking ? '检查中…' : '检查更新'}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
