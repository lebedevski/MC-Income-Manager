import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Coins,
  History,
  Layers,
  LayoutGrid,
  Moon,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import type {
  BroadcastRecord,
  BroadcastSettings,
  DeveloperProfile,
  ModIncomeSnapshot,
  ModItem,
} from './types';
import { announceRevenue, announceSettlementOpen, prefetchAlipayVoice } from './core/audioAndSpeech';
import { deriveEcoFeeRate } from './core/ecoFee';
import { ECO_FEE_RATE, setActiveEcoFeeRate } from './core/profit';
import { APP_VERSION, checkForUpdate, type UpdateInfo } from './core/updateChecker';
import { clearAllPasswords, clearPassword, loadPassword, savePassword } from './core/secureStore';
import {
  loginWithPassword,
  NeteaseLoginError,
} from './core/neteaseLogin';
import {
  buildBroadcastText,
  clearProfitFlowSnapshot,
  convertDiamondsToRmb,
  formatRmbForDisplay,
  setProfitFlowSnapshot,
} from './core/calc';
import {
  beijingDateKey,
  CHART_FETCH_TTL_MS,
  emptyChartCache,
  loadIncomeChartCache,
  mergeChartDays,
  recordChartDay,
  recordIntradaySample,
  saveIncomeChartCache,
  type IncomeChartCache,
} from './core/incomeChart';
import { DEMO_MODS, DEMO_PROFILE, DemoIncomeSimulator } from './core/demoProvider';
import {
  createEmptyMonitorState,
  evaluatePollSnapshots,
  type MonitorBaselineState,
} from './core/monitorEngine';
import {
  AuthExpiredError,
  extractSessionCookie,
  fetchAllDeveloperMods,
  fetchDailyIncomeRows,
  fetchDeveloperProfile,
  fetchModTodayIncome,
  fetchSettlementRows,
} from './core/neteaseApi';
import {
  detectRuntimePlatform,
  platformLoginPost,
  platformGetWebviewCookies,
  platformOpenExternal,
  platformOpenOfficialLogin,
  platformUpdateKeepAlive,
  platformUpdateTray,
} from './core/platform';
import {
  buildSettlementStatus,
  isInSettlementWindow,
  nextSettlementDate,
  settlementNoticeKey,
  SETTLEMENT_PAGE_URL,
  type SettlementStatus,
} from './core/settlement';
import {
  clearAccountSessionStorage,
  loadDismissedUpdateVersion,
  loadEcoFeeInfo,
  loadHistory,
  loadRememberedEmail,
  loadSavedCookie,
  loadSavedMods,
  loadSavedProfile,
  loadSelectedModIds,
  loadSettlementNoticeKey,
  loadSettings,
  loadCookieHeader,
  replaceCookieInHeader,
  saveCookieHeader,
  saveDismissedUpdateVersion,
  saveEcoFeeInfo,
  saveHistory,
  saveMods,
  saveProfile,
  saveRememberedEmail,
  saveSelectedModIds,
  saveSessionCookie,
  saveSettings,
  saveSettlementNoticeKey,
} from './core/storage';
import { HistoryTab } from './components/HistoryTab';
import { IncomeTab } from './components/IncomeTab';
import { LoginView } from './components/LoginView';
import { ModsTab } from './components/ModsTab';
import { MonitorTab } from './components/MonitorTab';
import { SettingsTab } from './components/SettingsTab';
import { WindowControls } from './components/WindowControls';

type TabKey = 'monitor' | 'mods' | 'income' | 'history' | 'settings';

const TAB_TITLES: Record<TabKey, string> = {
  monitor: '概览',
  mods: '模组',
  income: '收益测算',
  history: '流水',
  settings: '设置',
};

export function App() {
  const runtime = useMemo(() => detectRuntimePlatform(), []);
  const demoSimRef = useRef<DemoIncomeSimulator>(new DemoIncomeSimulator());

  const [cookie, setCookie] = useState<string>(() => loadSavedCookie());
  const [profile, setProfile] = useState<DeveloperProfile | null>(() => loadSavedProfile());
  const [mods, setMods] = useState<ModItem[]>(() => loadSavedMods());
  const [selectedIds, setSelectedIds] = useState<string[]>(() => loadSelectedModIds());
  const [settings, setSettings] = useState<BroadcastSettings>(() => loadSettings());
  const [history, setHistory] = useState<BroadcastRecord[]>(() => loadHistory());

  const [activeTab, setActiveTab] = useState<TabKey>('monitor');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [rememberedEmail, setRememberedEmail] = useState(() => loadRememberedEmail());
  const [initialPassword, setInitialPassword] = useState('');
  const [modsLoading, setModsLoading] = useState(false);

  // Live monitoring states
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [isPolling, setIsPolling] = useState(false);
  const [uptimeSeconds, setUptimeSeconds] = useState(0);
  const [snapshots, setSnapshots] = useState<Record<string, ModIncomeSnapshot>>({});
  const [todayTotalDiamonds, setTodayTotalDiamonds] = useState(0);
  const [lastIntervalDiamonds, setLastIntervalDiamonds] = useState(0);
  const [lastPollAt, setLastPollAt] = useState<number | null>(null);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [deltaSeries, setDeltaSeries] = useState<number[]>([0, 300, 0, 600, 300, 900, 0]);
  const [totalSeries, setTotalSeries] = useState<number[]>([1200, 2100, 3600, 4800, 6200, 7400, 7900]);

  // 收益行情折线图：每日数据缓存（本地优先，避免重复请求）
  const [chartCache, setChartCache] = useState<IncomeChartCache>(() => loadIncomeChartCache());
  const [chartLoading, setChartLoading] = useState(false);

  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // 结算监听状态
  const [settlement, setSettlement] = useState<SettlementStatus | null>(null);
  const [settlementChecking, setSettlementChecking] = useState(false);
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const settlementCheckingRef = useRef(false);

  // 生态费率：有历史结算单（2026-01 起）就从里面逆推，否则用 30% 基准
  const [ecoFeeInfo, setEcoFeeInfo] = useState<{
    rate: number;
    months: string[];
    fromHistory: boolean;
  }>(() => {
    const saved = loadEcoFeeInfo();
    const ok = saved && saved.fromHistory && saved.rate > 0 && saved.rate < 0.95;
    setActiveEcoFeeRate(ok ? saved!.rate : null);
    return ok ? saved! : { rate: ECO_FEE_RATE, months: [], fromHistory: false };
  });


  const baselineRef = useRef<MonitorBaselineState>(createEmptyMonitorState());
  const nextPollAtRef = useRef<number | null>(null);
  const monitorStartedAtRef = useRef<number | null>(null);
  const isPollingRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const cookieRef = useRef(cookie);
  cookieRef.current = cookie;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const chartCacheRef = useRef(chartCache);
  chartCacheRef.current = chartCache;
  const chartFetchingRef = useRef(false);
  /** 自动结算检查的节流时间（避免 effect 重跑时重复请求） */
  const lastAutoSettlementCheckRef = useRef(0);

  const selectedMods = useMemo(() => {
    const idSet = new Set(selectedIds);
    return mods.filter((m) => idSet.has(m.id));
  }, [mods, selectedIds]);

  const selectedModsRef = useRef(selectedMods);
  selectedModsRef.current = selectedMods;

  const showToast = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // GitHub 更新检测
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [dismissedUpdate, setDismissedUpdate] = useState(() => loadDismissedUpdateVersion());
  const updateCheckingRef = useRef(false);

  const handleCheckUpdate = useCallback(
    async (manual = false) => {
      if (updateCheckingRef.current) return;
      updateCheckingRef.current = true;
      setUpdateChecking(true);
      try {
        const info = await checkForUpdate();
        setUpdateInfo(info);
        if (manual) {
          showToast(
            info.hasUpdate
              ? `发现新版本 v${info.latestVersion}`
              : `当前已是最新版本 v${info.currentVersion}`,
          );
        }
      } catch (err) {
        if (manual) {
          const msg = err instanceof Error ? err.message : '检查更新失败';
          showToast(`检查更新失败：${msg}`, true);
        }
        // 自动检查失败时静默（离线也能正常用）
        console.warn('[update] check failed', err);
      } finally {
        updateCheckingRef.current = false;
        setUpdateChecking(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    void handleCheckUpdate(false);
  }, [handleCheckUpdate]);

  const handleDismissUpdate = useCallback((version: string) => {
    saveDismissedUpdateVersion(version);
    setDismissedUpdate(version);
  }, []);

  // Apply OreUI theme and Tauri frameless attribute to document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.setAttribute('data-tauri', runtime === 'tauri' ? 'true' : 'false');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', settings.theme === 'dark' ? '#121213' : '#c6c6c6');
    }
  }, [settings.theme, runtime]);

  const updateSettings = useCallback((patch: Partial<BroadcastSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleCookieRefreshed = useCallback((newCookie: string) => {
    setCookie(newCookie);
    saveSessionCookie(newCookie);
    // 整套 cookie 里的 NTES_SESS 也要同步成新的
    const header = loadCookieHeader();
    if (header) saveCookieHeader(replaceCookieInHeader(header, 'NTES_SESS', newCookie));
  }, []);

  const refreshRealMods = useCallback(
    async (sessionCookie: string, autoSelectIfEmpty = false) => {
      setModsLoading(true);
      try {
        const list = await fetchAllDeveloperMods(sessionCookie, handleCookieRefreshed);
        setMods(list);
        saveMods(list);
        if (autoSelectIfEmpty) {
          setSelectedIds((prev) => {
            if (prev.length > 0) {
              const valid = new Set(list.map((m) => m.id));
              const filtered = prev.filter((id) => valid.has(id));
              if (filtered.length > 0) {
                saveSelectedModIds(filtered);
                return filtered;
              }
            }
            const paid = list
              .filter((m) => m.priceType === 'diamond' || m.hasLobbyChannel || m.price > 0)
              .map((m) => m.id);
            const fallback = paid.length > 0 ? paid : list.map((m) => m.id);
            saveSelectedModIds(fallback);
            return fallback;
          });
        }
        return list;
      } finally {
        setModsLoading(false);
      }
    },
    [handleCookieRefreshed],
  );

  // Silent session validation on startup
  useEffect(() => {
    if (!cookie || !profile || profile.isDemo) return;
    let cancelled = false;

    (async () => {
      try {
        const freshProfile = await fetchDeveloperProfile(cookie, handleCookieRefreshed);
        if (cancelled) return;
        setProfile(freshProfile);
        saveProfile(freshProfile);
        await refreshRealMods(cookie, selectedIds.length === 0);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof AuthExpiredError) {
          setIsMonitoring(false);
          clearAccountSessionStorage();
          setChartCache(emptyChartCache());
          setCookie('');
          setProfile(null);
          showToast('登录已过期，请重新登录网易开发者账号', true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 支付宝音效包：选中后提前解码音节片段，避免第一次播报卡顿
  useEffect(() => {
    if (settings.voiceId === 'alipay') {
      void prefetchAlipayVoice();
    }
  }, [settings.voiceId]);

  const completeRealLogin = useCallback(
    async (sessionCookie: string) => {
      const devProfile = await fetchDeveloperProfile(sessionCookie, handleCookieRefreshed);
      setCookie(sessionCookie);
      saveSessionCookie(sessionCookie);
      setProfile(devProfile);
      saveProfile(devProfile);

      baselineRef.current = createEmptyMonitorState();
      setSnapshots({});
      setTodayTotalDiamonds(0);
      setLastIntervalDiamonds(0);
      setLastPollAt(null);
      setDeltaSeries([]);
      setTotalSeries([]);

      await refreshRealMods(sessionCookie, true);
      showToast(`欢迎回来，${devProfile.nickname}`);
    },
    [handleCookieRefreshed, refreshRealMods, showToast],
  );

  /** 网页登录 / Cookie 登录后：把整套 cookie（NTES_SESS + S_INFO + P_INFO…）存下来 */
  const saveCapturedCookieHeader = useCallback(async (raw: string, sessionCookie: string) => {
    const trimmed = String(raw ?? '')
      .trim()
      .replace(/^cookie\s*:\s*/i, '')
      .replace(/[\r\n]+/g, ' ');
    if (trimmed.includes('=')) {
      saveCookieHeader(replaceCookieInHeader(trimmed, 'NTES_SESS', sessionCookie));
      return;
    }
    // 只拿到 NTES_SESS 时，再从 WebView 的 cookie 存储里把其它 cookie 捞出来
    try {
      const fromWebView = await platformGetWebviewCookies('https://mcdev.webapp.163.com/');
      const webSess = /(?:^|;\s*)NTES_SESS=([^;]+)/.exec(fromWebView)?.[1]?.trim();
      if (fromWebView && webSess === sessionCookie) {
        saveCookieHeader(replaceCookieInHeader(fromWebView, 'NTES_SESS', sessionCookie));
      }
    } catch {
      // 拿不到就只发 NTES_SESS
    }
  }, []);
  const handleOfficialLogin = useCallback(async () => {
    setLoginLoading(true);
    setLoginError(null);
    try {
      const capturedCookie = await platformOpenOfficialLogin();
      const extracted = extractSessionCookie(capturedCookie) ?? capturedCookie.trim();
      if (!extracted) {
        throw new Error('未能提取到有效的 NTES_SESS 登录凭证');
      }
      await saveCapturedCookieHeader(capturedCookie, extracted);
      await completeRealLogin(extracted);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '网页登录失败，请重试';
      if (msg !== '已取消登录') {
        setLoginError(msg);
      }
    } finally {
      setLoginLoading(false);
    }
  }, [completeRealLogin, saveCapturedCookieHeader]);

  // 有记住的密码时，登录页自动回填（密文由系统钥匙串/DPAPI 解密）
  useEffect(() => {
    let cancelled = false;
    if (!rememberedEmail) {
      setInitialPassword('');
      return () => {
        cancelled = true;
      };
    }
    void loadPassword(rememberedEmail).then((plain) => {
      if (!cancelled && plain) setInitialPassword(plain);
    });
    return () => {
      cancelled = true;
    };
  }, [rememberedEmail]);

  const handlePasswordLogin = useCallback(
    async (email: string, password: string, remember: boolean) => {
      setLoginLoading(true);
      setLoginError(null);
      try {
        // 与 MCDevManager 相同：SM4 + RSA + VDF 走 dl.reg.163.com 的四步登录
        const loginResult = await loginWithPassword(email, password, {
          post: platformLoginPost,
        });
        saveRememberedEmail(email);
        setRememberedEmail(email);
        if (remember) {
          await savePassword(email, password);
        } else {
          clearPassword(email);
        }
        // 把整套 cookie（NTES_SESS + S_INFO + P_INFO…）存下来，后续接口请求都带着
        saveCookieHeader(loginResult.cookieHeader);
        await completeRealLogin(loginResult.cookie);
      } catch (err) {
        const msg =
          err instanceof NeteaseLoginError
            ? err.message
            : err instanceof Error
              ? err.message
              : '登录失败，请重试';
        setLoginError(msg);
      } finally {
        setLoginLoading(false);
      }
    },
    [completeRealLogin],
  );

  const handleCookieLogin = useCallback(
    async (rawInput: string) => {
      const extracted = extractSessionCookie(rawInput);
      if (!extracted) {
        setLoginError('未找到 NTES_SESS 字段，请粘贴包含 NTES_SESS 的 Cookie 或直接粘贴其值');
        return;
      }
      setLoginLoading(true);
      setLoginError(null);
      try {
        await saveCapturedCookieHeader(rawInput, extracted);
        await completeRealLogin(extracted);
      } catch (err) {
        setLoginError(err instanceof Error ? err.message : 'Cookie 校验失败，请检查是否已过期');
      } finally {
        setLoginLoading(false);
      }
    },
    [completeRealLogin, saveCapturedCookieHeader],
  );

  const handleEnterDemo = useCallback(() => {
    demoSimRef.current = new DemoIncomeSimulator();
    setCookie('');
    setProfile(DEMO_PROFILE);
    saveProfile(DEMO_PROFILE);
    setMods(DEMO_MODS);
    saveMods(DEMO_MODS);
    const defaultIds = DEMO_MODS.filter((m) => m.price > 0 || m.hasLobbyChannel).map((m) => m.id);
    setSelectedIds(defaultIds);
    saveSelectedModIds(defaultIds);
    baselineRef.current = createEmptyMonitorState();

    // Populate initial demo snapshots immediately so dashboard looks alive right away
    const initialSnaps = demoSimRef.current.getSnapshots(
      DEMO_MODS.filter((m) => defaultIds.includes(m.id)),
    );
    const snapMap: Record<string, ModIncomeSnapshot> = {};
    let initSum = 0;
    for (const s of initialSnaps) {
      snapMap[s.modId] = s;
      initSum += s.todayDiamonds;
    }
    setSnapshots(snapMap);
    setTodayTotalDiamonds(initSum);
    setLastIntervalDiamonds(0);
    setLastPollAt(null);
    setDeltaSeries([0, 300, 600, 300, 900, 600, 0]);
    setTotalSeries([1500, 2400, 3600, 4900, 6100, 7000, initSum]);
    setLoginError(null);
    showToast('已进入演示模式，点击波浪播放键开启监听或点击「模拟到账」');
  }, [showToast]);

  const handleLogout = useCallback(() => {
    setIsMonitoring(false);
    nextPollAtRef.current = null;
    monitorStartedAtRef.current = null;
    setUptimeSeconds(0);
    clearAccountSessionStorage();
    setChartCache(emptyChartCache());
    clearAllPasswords();
    setInitialPassword('');
    setCookie('');
    setProfile(null);
    setMods([]);
    setSelectedIds([]);
    setSnapshots({});
    setTodayTotalDiamonds(0);
    setLastIntervalDiamonds(0);
    setLastPollAt(null);
    setSettlement(null);
    setEcoFeeInfo({ rate: ECO_FEE_RATE, months: [], fromHistory: false });
    setActiveEcoFeeRate(null);
    saveEcoFeeInfo(null);
    clearProfitFlowSnapshot();
    baselineRef.current = createEmptyMonitorState();
    platformUpdateKeepAlive(false, '', '');
    platformUpdateTray('开发者收益平台 · 未登录', settingsRef.current.minimizeToTray);
    showToast('已退出开发者账号');
  }, [showToast]);

  /** 收益行情：拉取每日数据（本地缓存优先，30 分钟内不重复请求服务器） */
  const refreshIncomeChart = useCallback(
    async (force = false) => {
      const cookieNow = cookieRef.current;
      const activeProfile = profileRef.current;
      if (!cookieNow || !activeProfile || activeProfile.isDemo) return;
      if (chartFetchingRef.current) return;

      const cache = chartCacheRef.current;
      const modIds = selectedModsRef.current.map((m) => m.id);
      const scope = modIds.slice().sort().join(',');
      const fresh =
        cache.fetchedAt > 0 &&
        Date.now() - cache.fetchedAt < CHART_FETCH_TTL_MS &&
        cache.scope === scope;
      if (!force && fresh) return;

      chartFetchingRef.current = true;
      setChartLoading(true);
      try {
        const nowMs = Date.now();
        // 今天的数据平台还没结算（默认到昨天），从 180 天前拉到昨天
        const endDate = beijingDateKey(nowMs - 86_400_000).replace(/-/g, '');
        const startDate = beijingDateKey(nowMs - 179 * 86_400_000).replace(/-/g, '');
        const rows = await fetchDailyIncomeRows(
          cookieNow,
          { startDate, endDate, modIds },
          handleCookieRefreshed,
        );
        if (rows.length > 0 || force) {
          const merged = mergeChartDays(chartCacheRef.current, rows, {
            fetchedAt: Date.now(),
            scope,
          });
          chartCacheRef.current = merged;
          setChartCache(merged);
          saveIncomeChartCache(merged);
        }
      } catch (err) {
        // 拉不到每日数据 → 先用本地缓存 / 今日快照的画，不打扰用户
        if (err instanceof AuthExpiredError) {
          // 登录态统一在别的流程里提示
        }
      } finally {
        chartFetchingRef.current = false;
        setChartLoading(false);
      }
    },
    [handleCookieRefreshed],
  );
  const runPollCycle = useCallback(
    async (opts?: { simulateOrderInDemo?: boolean; manual?: boolean }) => {
      const activeProfile = profile;
      const modsToPoll = selectedModsRef.current;
      if (!activeProfile || modsToPoll.length === 0) return;
      if (isPollingRef.current) return;

      isPollingRef.current = true;
      setIsPolling(true);
      const nowMs = Date.now();

      try {
        let fetchedSnapshots: ModIncomeSnapshot[] = [];

        if (activeProfile.isDemo) {
          if (opts?.simulateOrderInDemo || (!opts?.manual && baselineRef.current.lastPollAt !== null)) {
            demoSimRef.current.simulateOrders(modsToPoll, Boolean(opts?.simulateOrderInDemo));
          }
          fetchedSnapshots = demoSimRef.current.getSnapshots(modsToPoll);
        } else {
          // 并行拉取（之前逐个 await，选了二三十个组件时一轮要等很久）
          const settled = await Promise.allSettled(
            modsToPoll.map((mod) =>
              fetchModTodayIncome(cookieRef.current, mod, nowMs, handleCookieRefreshed),
            ),
          );
          for (const result of settled) {
            if (result.status === 'fulfilled') {
              fetchedSnapshots.push(result.value);
            } else if (result.reason instanceof AuthExpiredError) {
              throw result.reason;
            }
          }
          // 失败的要按组件补一条 failed 快照，区分「没拉到」和「0 收益」
          const okIds = new Set(fetchedSnapshots.map((s) => s.modId));
          modsToPoll.forEach((mod, idx) => {
            if (okIds.has(mod.id)) return;
            const result = settled[idx];
            const reason =
              result && result.status === 'rejected'
                ? result.reason instanceof Error
                  ? result.reason.message
                  : '请求失败'
                : '请求失败';
            fetchedSnapshots.push({
              modId: mod.id,
              modName: mod.name,
              platform: mod.platform,
              todayDiamonds: 0,
              todayPoints: 0,
              orderCount: 0,
              orders: [],
              failed: true,
              errorMsg: reason,
            });
          });
        }

        const evalResult = evaluatePollSnapshots(
          baselineRef.current,
          fetchedSnapshots,
          settingsRef.current,
          nowMs,
        );

        baselineRef.current = evalResult.nextState;

        setSnapshots((prev) => {
          const next = { ...prev };
          for (const snap of fetchedSnapshots) {
            if (!snap.failed || !next[snap.modId]) {
              next[snap.modId] = snap;
            } else {
              next[snap.modId] = { ...next[snap.modId], failed: true, errorMsg: snap.errorMsg };
            }
          }
          return next;
        });

        setTodayTotalDiamonds(evalResult.totalTodayDiamonds);
        // 平台政策折算需要各作品流水来确定补贴档位 / 税率，这里同步最新的今日累计
        setProfitFlowSnapshot(
          fetchedSnapshots
            .filter((snap) => !snap.failed)
            .map((snap) => ({ name: snap.modName, flow: snap.todayDiamonds })),
          nowMs,
        );
        setTotalSeries((prev) => [...prev.slice(-11), evalResult.totalTodayDiamonds]);
        setLastPollAt(nowMs);

        if (!activeProfile.isDemo) {
          const dateKey = beijingDateKey(nowMs);
          const withDay = recordChartDay(chartCacheRef.current, dateKey, {
            diamonds: evalResult.totalTodayDiamonds,
          });
          const nextCache = recordIntradaySample(
            withDay,
            dateKey,
            nowMs,
            evalResult.totalTodayDiamonds,
          );
          chartCacheRef.current = nextCache;
          setChartCache(nextCache);
          saveIncomeChartCache(nextCache);
        }

        if (evalResult.isBaselineInitOnly) {
          if (opts?.manual) {
            showToast(`已建立基线：今日累计 ${evalResult.totalTodayDiamonds} 钻石`);
          }
        } else {
          setLastIntervalDiamonds(evalResult.totalDeltaDiamonds);
          setDeltaSeries((prev) => [...prev.slice(-11), evalResult.totalDeltaDiamonds]);

          if (evalResult.broadcastRecord) {
            const rec = evalResult.broadcastRecord;
            setHistory((prev) => {
              const updated = [rec, ...prev].slice(0, 120);
              saveHistory(updated);
              return updated;
            });
            void announceRevenue(rec.deltaDiamonds, settingsRef.current, rec.speechText);
            showToast(rec.speechText);
          } else if (opts?.manual) {
            showToast('统计完成，本时段暂无新增钻石收益');
          }
        }

        if (evalResult.failedMods.length > 0) {
          showToast(`部分模组同步失败：${evalResult.failedMods.join('、')}`, true);
        }
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          setIsMonitoring(false);
          nextPollAtRef.current = null;
          clearAccountSessionStorage();
          setChartCache(emptyChartCache());
          setCookie('');
          setProfile(null);
          showToast('网易登录态已失效，请重新登录', true);
        } else {
          showToast(err instanceof Error ? err.message : '拉取实时收益失败', true);
        }
      } finally {
        isPollingRef.current = false;
        setIsPolling(false);
      }
    },
    [handleCookieRefreshed, profile, showToast],
  );

  // Sync Windows tray tooltip & Mobile Keep-Alive
  useEffect(() => {
    const rmb = convertDiamondsToRmb(todayTotalDiamonds, settings);
    const statusLine = isMonitoring
      ? `监听中 · 今日 ${todayTotalDiamonds} 钻 (¥${formatRmbForDisplay(rmb)})`
      : '已暂停监听';

    platformUpdateTray(`开发者收益平台 · ${statusLine}`, settings.minimizeToTray);

    if (runtime === 'capacitor-android' || runtime === 'capacitor-ios') {
      platformUpdateKeepAlive(
        isMonitoring && settings.keepAwakeMobile,
        '开发者收益平台正在监听模组收益',
        `每 ${settings.intervalMinutes} 分钟统计 · 今日 ${todayTotalDiamonds} 钻 (¥${formatRmbForDisplay(rmb)})`,
      );
    }
  }, [isMonitoring, todayTotalDiamonds, settings, runtime]);

  // Accurate wall-clock countdown & uptime tick
  useEffect(() => {
    if (!isMonitoring) {
      nextPollAtRef.current = null;
      monitorStartedAtRef.current = null;
      setSecondsRemaining(0);
      setUptimeSeconds(0);
      return;
    }

    const intervalMs = Math.max(60_000, settings.intervalMinutes * 60_000);
    if (!nextPollAtRef.current) {
      nextPollAtRef.current = Date.now() + intervalMs;
    }
    if (!monitorStartedAtRef.current) {
      monitorStartedAtRef.current = Date.now();
    }

    const tick = () => {
      const now = Date.now();
      if (monitorStartedAtRef.current) {
        setUptimeSeconds(Math.floor((now - monitorStartedAtRef.current) / 1000));
      }
      const target = nextPollAtRef.current;
      if (!target) return;
      const diffMs = target - now;
      if (diffMs <= 0) {
        nextPollAtRef.current =
          now + Math.max(60_000, settingsRef.current.intervalMinutes * 60_000);
        setSecondsRemaining(Math.ceil((nextPollAtRef.current - now) / 1000));
        void runPollCycle({ manual: false });
      } else {
        setSecondsRemaining(Math.ceil(diffMs / 1000));
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    // Android 端 App 切后台后 WebView 的定时器会被节流/挂起，
    // 原生保活服务每 10 秒 evaluateJavascript 调一次这个钩子把 tick 拉起来。
    (window as unknown as { __mccashKeepAliveTick?: () => void }).__mccashKeepAliveTick = tick;
    return () => {
      window.clearInterval(timer);
      const w = window as unknown as { __mccashKeepAliveTick?: () => void };
      if (w.__mccashKeepAliveTick === tick) delete w.__mccashKeepAliveTick;
    };
  }, [isMonitoring, settings.intervalMinutes, runPollCycle]);

  useEffect(() => {
    if (!isMonitoring) return;
    const intervalMs = Math.max(60_000, settings.intervalMinutes * 60_000);
    const base = lastPollAt ?? Date.now();
    const proposed = base + intervalMs;
    nextPollAtRef.current = proposed > Date.now() + 2000 ? proposed : Date.now() + intervalMs;
    setSecondsRemaining(Math.ceil((nextPollAtRef.current - Date.now()) / 1000));
  }, [settings.intervalMinutes, isMonitoring, lastPollAt]);

  const handleToggleMonitoring = useCallback(() => {
    if (selectedMods.length === 0) {
      showToast('请先至少选择一个要监控的模组', true);
      setActiveTab('mods');
      return;
    }
    if (isMonitoring) {
      setIsMonitoring(false);
      showToast('已暂停定时统计播报');
    } else {
      const intervalMs = Math.max(60_000, settings.intervalMinutes * 60_000);
      nextPollAtRef.current = Date.now() + intervalMs;
      monitorStartedAtRef.current = Date.now();
      setSecondsRemaining(Math.ceil(intervalMs / 1000));
      setIsMonitoring(true);
      showToast(`已开启监听：每 ${settings.intervalMinutes} 分钟自动统计并播报`);
      void runPollCycle({ manual: false });
    }
  }, [isMonitoring, runPollCycle, selectedMods.length, settings.intervalMinutes, showToast]);

  const handleManualPoll = useCallback(
    (simulateOrderInDemo = false) => {
      if (isMonitoring) {
        const intervalMs = Math.max(60_000, settings.intervalMinutes * 60_000);
        nextPollAtRef.current = Date.now() + intervalMs;
      }
      void runPollCycle({ simulateOrderInDemo, manual: true });
    },
    [isMonitoring, runPollCycle, settings.intervalMinutes],
  );

  const handleTestBroadcast = useCallback(
    (sampleDiamonds = 600) => {
      const text = buildBroadcastText(sampleDiamonds, settings);
      const rmb = convertDiamondsToRmb(sampleDiamonds, settings);
      const testRec: BroadcastRecord = {
        id: `test-${Date.now()}`,
        timestamp: Date.now(),
        windowStart: Date.now() - settings.intervalMinutes * 60_000,
        windowEnd: Date.now(),
        deltaDiamonds: sampleDiamonds,
        convertedRmb: rmb,
        unit: settings.unit,
        multiplierApplied: settings.applyMultiplier ? settings.multiplier : null,
        speechText: text,
        modDeltas: [],
        isTest: true,
      };
      setHistory((prev) => {
        const updated = [testRec, ...prev].slice(0, 120);
        saveHistory(updated);
        return updated;
      });
      void announceRevenue(sampleDiamonds, settings, text);
      showToast(`试听：${text}`);
    },
    [settings, showToast],
  );

  const handleReplayRecord = useCallback(
    (record: BroadcastRecord) => {
      void announceRevenue(
        record.deltaDiamonds,
        {
          ...settings,
          unit: record.unit,
          applyMultiplier: record.multiplierApplied !== null,
          multiplier: record.multiplierApplied ?? settings.multiplier,
        },
        record.speechText,
      );
      showToast(`重播：${record.speechText}`);
    },
    [settings, showToast],
  );

  /* --------------------------------------------------------------------------------------------
   * 结算监听：每月 10 日（遇周末/节假日顺延）平台开放结算，检测到可结算月份就提醒一次
   * ------------------------------------------------------------------------------------------ */

  const checkSettlement = useCallback(
    async (manual = false) => {
      const cookieNow = cookieRef.current;
      const profileNow = profileRef.current;
      if (!cookieNow || !profileNow || profileNow.isDemo) {
        if (manual) showToast('演示模式下没有真实结算单', true);
        return;
      }
      if (settlementCheckingRef.current) return;
      // 自动检查（登录 / 定时器）20 秒内不重复发；手动点「立即检查」不受限
      if (!manual) {
        const now = Date.now();
        if (now - lastAutoSettlementCheckRef.current < 20_000) return;
        lastAutoSettlementCheckRef.current = now;
      }
      settlementCheckingRef.current = true;
      setSettlementChecking(true);

      try {
        // 给请求套个超时：网络卡住时也要把「检查中…」状态收回来，不能一直挂着
        let timeoutId: number | undefined;
        const timeout = new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(
            () => reject(new Error('检查结算超时，请检查网络后重试')),
            30_000,
          );
        });
        const rows = await Promise.race([
          fetchSettlementRows(cookieNow, handleCookieRefreshed),
          timeout,
        ]).finally(() => {
          if (timeoutId) window.clearTimeout(timeoutId);
        });
        const status = buildSettlementStatus(rows);
        setSettlement(status);
        setSettlementError(null);

        // 有历史结算单就用它逆推真实生态费率（2026-01 起），后续预估都按这个费率
        const derived = deriveEcoFeeRate(rows);
        let nextEco = {
          rate: derived.rate,
          months: derived.months,
          fromHistory: derived.fromHistory,
        };
        setActiveEcoFeeRate(nextEco.fromHistory ? nextEco.rate : null);
        setEcoFeeInfo(nextEco);
        saveEcoFeeInfo(nextEco);

        const key = settlementNoticeKey(status);
        if (status.available) {
          const summary = `${status.months.join('、')} 可结算 ¥${status.totalAvailable.toFixed(2)}`;
          const notified = loadSettlementNoticeKey();
          // 只有开了「结算监听」才弹提醒/响铃；平时静默拉一次只是为了算生态费率
          if (settingsRef.current.settlementWatch && key && notified !== key) {
            saveSettlementNoticeKey(key);
            showToast(`结算已开放！${summary}`);
            void announceSettlementOpen(settingsRef.current);
          } else if (manual) {
            showToast(`结算已开放：${summary}`);
          }
        } else if (manual) {
          const next = nextSettlementDate();
          showToast(`暂无可结算月份，预计 ${next.label} 开放（遇节假日顺延）`);
        }
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          setIsMonitoring(false);
          clearAccountSessionStorage();
          setChartCache(emptyChartCache());
          setCookie('');
          setProfile(null);
          showToast('登录已过期，请重新登录网易开发者账号', true);
        } else {
          const msg = err instanceof Error ? err.message : '结算检查失败';
          setSettlementError(msg);
          if (manual) showToast(msg, true);
        }
      } finally {
        settlementCheckingRef.current = false;
        setSettlementChecking(false);
      }
    },
    [showToast, handleCookieRefreshed],
  );

  /** 是否已用真实账号登录（cookie 每次响应都会轮换，不能用它当 effect 依赖） */
  const loggedIn = Boolean(cookie && profile && !profile.isDemo);

  // 收益行情：登录后先用本地缓存；缓存过期才拉一次每日数据
  useEffect(() => {
    if (!loggedIn) return;
    void refreshIncomeChart(false);
  }, [loggedIn, refreshIncomeChart]);

  useEffect(() => {
    if (!settings.settlementWatch || !loggedIn) return;
    void checkSettlement(false);
    // 结算窗口（每月 8~20 日）半小时查一次，其它时间 3 小时查一次，够用又不折腾接口
    const minutes = isInSettlementWindow() ? 30 : 180;
    const timer = window.setInterval(() => void checkSettlement(false), minutes * 60_000);
    return () => window.clearInterval(timer);
  }, [settings.settlementWatch, loggedIn, checkSettlement]);

  // 登录后静默拉一次结算单：用来逆推历史生态费率（不弹提醒、不响铃）
  useEffect(() => {
    if (!loggedIn) return;
    void checkSettlement(false);
  }, [loggedIn, checkSettlement]);

  const handleOpenSettlementPage = useCallback(() => {
    void platformOpenExternal(SETTLEMENT_PAGE_URL);
  }, []);

  const handleToggleMod = useCallback((modId: string) => {
    setSelectedIds((prev) => {
      const next = prev.includes(modId) ? prev.filter((id) => id !== modId) : [...prev, modId];
      saveSelectedModIds(next);
      return next;
    });
  }, []);

  const handleSetSelectedIds = useCallback((ids: string[]) => {
    setSelectedIds(ids);
    saveSelectedModIds(ids);
  }, []);

  const handleRefreshMods = useCallback(async () => {
    if (!profile) return;
    if (profile.isDemo) {
      setMods(DEMO_MODS);
      showToast('已刷新演示模组列表');
      return;
    }
    try {
      const list = await refreshRealMods(cookie, false);
      showToast(`已刷新，共 ${list.length} 个已上架作品`);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        handleLogout();
        showToast('登录态已失效，请重新登录', true);
      } else {
        showToast(err instanceof Error ? err.message : '刷新模组列表失败', true);
      }
    }
  }, [cookie, handleLogout, profile, refreshRealMods, showToast]);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
    saveHistory([]);
    showToast('已清空播报流水');
  }, [showToast]);

  if (!profile) {
    return (
      <>
        <LoginView
          runtime={runtime}
          theme={settings.theme}
          loading={loginLoading}
          errorMsg={loginError}
          rememberEmail={rememberedEmail}
          initialPassword={initialPassword}
          onToggleTheme={() =>
            updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' })
          }
          onPasswordLogin={handlePasswordLogin}
          onOfficialLogin={handleOfficialLogin}
          onCookieLogin={handleCookieLogin}
          onEnterDemo={handleEnterDemo}
        />
        {toast && <div className={`fl-toast ${toast.isError ? 'error' : ''}`}>{toast.msg}</div>}
      </>
    );
  }

  const navItems: Array<{ key: TabKey; label: string; icon: typeof LayoutGrid; badge?: number }> = [
    { key: 'monitor', label: '概览', icon: LayoutGrid },
    { key: 'mods', label: '模组', icon: Layers, badge: selectedIds.length },
    { key: 'income', label: '收益', icon: Coins },
    { key: 'history', label: '流水', icon: History, badge: history.length },
    { key: 'settings', label: '设置', icon: Settings },
  ];

  return (
    <div className="fl-shell">
      {/* FlClash Desktop Left Sidebar */}
      <aside className="fl-sidebar">
        <div className="fl-sidebar-brand" data-tauri-drag-region>
          <img src="/icon.png" alt="mccash" style={{ pointerEvents: 'none' }} />
          <span className="fl-sidebar-name" style={{ pointerEvents: 'none' }}>
            开发者收益平台
          </span>
        </div>

        {navItems.map(({ key, label, icon: Icon, badge }) => (
          <button
            key={key}
            type="button"
            className={`fl-side-btn ${activeTab === key ? 'active' : ''}`}
            onClick={() => setActiveTab(key)}
          >
            <Icon size={17} />
            <span>{label}</span>
            {typeof badge === 'number' && badge > 0 && (
              <span className="fl-side-count tabular">{badge}</span>
            )}
          </button>
        ))}

        <div className="fl-sidebar-footer">
          <img
            src="/anim/sign-in-prompts.gif"
            alt=""
            className="fl-sidebar-gif"
            draggable={false}
          />
          <div className="fl-account-chip">
            <div className="fl-avatar">{profile.nickname.slice(0, 1)}</div>
            <div className="fl-account-meta">
              <div className="fl-account-name">{profile.nickname}</div>
              <div className="fl-account-sub">
                {isMonitoring ? '监听运行中' : profile.isDemo ? '演示模式' : '已连接网易'}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Stage */}
      <div className="fl-main">
        <header className="fl-page-header" data-tauri-drag-region>
          <h1 className="fl-page-title" data-tauri-drag-region>
            {TAB_TITLES[activeTab]}
            {activeTab === 'monitor' && profile.isDemo && (
              <span className="soft-pill warn" style={{ fontSize: 12 }}>
                演示
              </span>
            )}
          </h1>

          <div className="fl-header-actions">
            {activeTab === 'monitor' && (
              <button
                type="button"
                className="fl-circle-btn"
                onClick={() => handleManualPoll(false)}
                disabled={isPolling || selectedMods.length === 0}
                title="立即拉取最新实时收益"
              >
                <RefreshCw size={16} className={isPolling ? 'spin' : ''} />
              </button>
            )}
            <button
              type="button"
              className="fl-circle-btn"
              onClick={() =>
                updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' })
              }
              title={settings.theme === 'light' ? '切换深色模式' : '切换浅色模式'}
            >
              {settings.theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
            <button
              type="button"
              className={`fl-circle-btn ${isMonitoring ? 'ok' : ''}`}
              onClick={handleToggleMonitoring}
              title={isMonitoring ? '正在监听（点击暂停）' : '点击开始监听'}
            >
              <Activity size={16} />
            </button>
            {runtime === 'tauri' && (
              <>
                <span className="win-divider" />
                <WindowControls />
              </>
            )}
          </div>
        </header>

        <main className="fl-scroll">
          <div className="fl-content">
            {updateInfo?.hasUpdate && dismissedUpdate !== updateInfo.latestVersion && (
              <div className="fl-card" style={{ marginBottom: 12 }}>
                <div className="pref-row">
                  <div>
                    <div className="pref-title">发现新版本 v{updateInfo.latestVersion}</div>
                    <div className="pref-desc">
                      当前 v{updateInfo.currentVersion} · 可到 GitHub 发布页下载新版本
                    </div>
                  </div>
                  <div className="chip-row">
                    <button
                      type="button"
                      className="fl-btn sm primary"
                      onClick={() => void platformOpenExternal(updateInfo.url)}
                    >
                      查看更新
                    </button>
                    <button
                      type="button"
                      className="fl-btn sm"
                      onClick={() => handleDismissUpdate(updateInfo.latestVersion)}
                    >
                      忽略
                    </button>
                  </div>
                </div>
              </div>
            )}
            {activeTab === 'monitor' && (
              <MonitorTab
                profile={profile}
                isMonitoring={isMonitoring}
                isPolling={isPolling}
                uptimeSeconds={uptimeSeconds}
                selectedMods={selectedMods}
                snapshots={snapshots}
                todayTotalDiamonds={todayTotalDiamonds}
                lastIntervalDiamonds={lastIntervalDiamonds}
                lastPollAt={lastPollAt}
                secondsRemaining={secondsRemaining}
                deltaSeries={deltaSeries}
                totalSeries={totalSeries}
                chartDays={chartCache.days}
                chartIntraday={chartCache.intraday}
                chartLoading={chartLoading}
                onRefreshChart={() => void refreshIncomeChart(true)}
                settings={settings}
                history={history}
                onToggleMonitoring={handleToggleMonitoring}
                onPollNow={handleManualPoll}
                onUpdateSettings={updateSettings}
                onTestBroadcast={handleTestBroadcast}
                onReplayRecord={handleReplayRecord}
                onGoMods={() => setActiveTab('mods')}
                onGoHistory={() => setActiveTab('history')}
                onGoSettings={() => setActiveTab('settings')}
              />
            )}

            {activeTab === 'mods' && (
              <ModsTab
                mods={mods}
                selectedIds={selectedIds}
                loading={modsLoading}
                onToggleMod={handleToggleMod}
                onSetSelectedIds={handleSetSelectedIds}
                onRefreshMods={handleRefreshMods}
              />
            )}

            {activeTab === 'income' && (
              <IncomeTab
                mods={mods}
                selectedIds={selectedIds}
                snapshots={snapshots}
                settlement={settlement}
                cookie={cookie}
                ecoFeeInfo={ecoFeeInfo}
                developerName={profile.nickname}
                onCookieRefreshed={handleCookieRefreshed}
              />
            )}

            {activeTab === 'history' && (
              <HistoryTab
                history={history}
                settings={settings}
                onReplayRecord={handleReplayRecord}
                onClearHistory={handleClearHistory}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsTab
                profile={profile}
                runtime={runtime}
                settings={settings}
                settlement={settlement}
                settlementChecking={settlementChecking}
                settlementError={settlementError}
                ecoFeeInfo={ecoFeeInfo}
                currentVersion={APP_VERSION}
                updateInfo={updateInfo}
                updateChecking={updateChecking}
                onCheckUpdate={() => void handleCheckUpdate(true)}
                onChangeSettings={updateSettings}
                onTestBroadcast={handleTestBroadcast}
                onCheckSettlement={() => void checkSettlement(true)}
                onOpenSettlementPage={handleOpenSettlementPage}
                onLogout={handleLogout}
              />
            )}
          </div>
        </main>

        {/* FlClash Mobile Floating Capsule Bottom Dock */}
        <div className="fl-dock-wrap">
          <nav className="fl-dock" aria-label="主导航">
            {navItems.map(({ key, label, icon: Icon, badge }) => (
              <button
                key={key}
                type="button"
                className={`fl-dock-btn ${activeTab === key ? 'active' : ''}`}
                onClick={() => setActiveTab(key)}
              >
                <Icon size={19} />
                <span>{label}</span>
                {typeof badge === 'number' && badge > 0 && key === 'mods' && (
                  <span className="fl-badge-dot tabular">{badge}</span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {toast && <div className={`fl-toast ${toast.isError ? 'error' : ''}`}>{toast.msg}</div>}
    </div>
  );
}

export default App;
