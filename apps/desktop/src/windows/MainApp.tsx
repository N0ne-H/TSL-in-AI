import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BUILTIN_GLOSSARY,
  DIFFICULTY_LABELS,
  GLOSSARY_STATS,
  LLM_PRESETS,
  METRIC_DIRECTION_LABELS,
  OpenAICompatibleProvider,
  TERM_DOMAIN_LABELS,
  TermMatcher,
  type LLMProviderPresetId,
  type TermDomain,
  type TermEntry,
} from '@tsl-in-ai/core';
import { MathGlyphFlowBackground } from '@tsl-in-ai/ui';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Crop,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { LookupSessionView } from '../components/LookupSessionView';
import { createDesktopFetch } from '../utils/desktopFetch';
import {
  RELEASE_RELATION_LABELS,
  formatBytes,
  formatReleaseDate,
  getRollbackCandidates,
  isSwitchableRelease,
  summarizeReleaseNotes,
} from '../utils/releaseHistory';
import { desktopStorage } from '../utils/storage';
import { isTauriRuntime, safeInvoke, safeListen } from '../utils/tauri';
import {
  DEFAULT_DESKTOP_SETTINGS,
  LOOKUP_SHORTCUT_PRESETS,
  SNIP_SHORTCUT_PRESETS,
  type DesktopSettings,
  type LookupHistoryItem,
  type MainTab,
  type ReleaseHistoryItem,
  type UpdateCheckResult,
  type UpdateProgressEvent,
} from '../utils/types';

const PRESET_LIST = Object.values(LLM_PRESETS);
const DOMAIN_LIST = Object.keys(TERM_DOMAIN_LABELS) as TermDomain[];
const DEFAULT_VISIBLE_TERMS = 40;

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === 'string' && err.trim()) return err.trim();
  return fallback;
}

export const MainApp: React.FC = () => {
  const [tab, setTab] = useState<MainTab>('workbench');
  const [settings, setSettings] = useState<DesktopSettings>(DEFAULT_DESKTOP_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [cachedTerms, setCachedTerms] = useState<Record<string, TermEntry>>({});
  const [masteredIds, setMasteredIds] = useState<string[]>([]);
  const [history, setHistory] = useState<LookupHistoryItem[]>([]);
  const [autostart, setAutostart] = useState(false);
  const [shortcutWarnings, setShortcutWarnings] = useState<string[]>([]);
  const [toast, setToast] = useState('');

  // Updater state
  const [appVersion, setAppVersion] = useState('0.2.6');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState('');
  const [updateUpToDate, setUpdateUpToDate] = useState(false);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [installingVersion, setInstallingVersion] = useState<string | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);

  // Release history and rollback state
  const [releasesExpanded, setReleasesExpanded] = useState(false);
  const [releases, setReleases] = useState<ReleaseHistoryItem[]>([]);
  const [releasesLoaded, setReleasesLoaded] = useState(false);
  const [loadingReleases, setLoadingReleases] = useState(false);
  const [releasesError, setReleasesError] = useState('');
  const [pendingSwitch, setPendingSwitch] = useState<{
    item: ReleaseHistoryItem;
    action: 'update' | 'rollback';
  } | null>(null);

  // Workbench state
  const [inputText, setInputText] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [queryNonce, setQueryNonce] = useState(0);

  // Glossary state
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [selectedDomain, setSelectedDomain] = useState<TermDomain | 'all'>('all');
  const [expandedTermId, setExpandedTermId] = useState<string | null>(null);
  const [showAllTerms, setShowAllTerms] = useState(false);

  // Settings LLM test state
  const [savedNotice, setSavedNotice] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    | { ok: true; latencyMs: number; model: string }
    | { ok: false; message: string }
    | null
  >(null);
  const [detectingModels, setDetectingModels] = useState(false);
  const [detectedModels, setDetectedModels] = useState<string[] | null>(null);
  const [detectError, setDetectError] = useState('');

  const fetchImpl = useMemo(() => createDesktopFetch(), []);

  const showToastMessage = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? '' : curr));
    }, 3500);
  }, []);

  const handleCheckUpdates = useCallback(
    async (silent = false) => {
      if (!isTauriRuntime()) {
        if (!silent) {
          setUpdateError('当前浏览器预览环境不支持检查更新，请在 Windows 桌面版中使用。');
        }
        return;
      }

      setCheckingUpdate(true);
      if (!silent) {
        setUpdateError('');
        setUpdateUpToDate(false);
      }

      try {
        const res = await safeInvoke<UpdateCheckResult | null>('check_for_updates', undefined, null);
        if (!res) {
          if (!silent) setUpdateError('未能获取更新信息，请稍后再试。');
          return;
        }
        setUpdateInfo(res);
        setAppVersion(res.currentVersion);
        if (res.hasUpdate) {
          setUpdateBannerDismissed(false);
          setUpdateUpToDate(false);
          if (!silent) {
            showToastMessage(`发现新版本 v${res.latestVersion}`);
          }
        } else if (!silent) {
          setUpdateUpToDate(true);
        }
      } catch (err) {
        if (!silent) {
          setUpdateError(extractErrorMessage(err, '检查更新失败，请检查网络连接。'));
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [showToastMessage],
  );

  const startInAppSwitch = useCallback(
    async (
      target: {
        version: string;
        assetUrl?: string | null;
        assetName?: string | null;
        assetSize?: number | null;
        assetSha256?: string | null;
      },
      action: 'update' | 'rollback',
    ) => {
      if (installingUpdate || !target.assetUrl || !target.assetName) return;
      const isRollback = action === 'rollback';
      setInstallingUpdate(true);
      setInstallingVersion(target.version);
      setUpdateError('');
      setUpdateProgress({
        stage: 'downloading',
        downloadedBytes: 0,
        totalBytes: target.assetSize ?? null,
        percent: 0,
        message: isRollback
          ? `正在准备下载历史版本 v${target.version}…`
          : `正在准备下载 v${target.version}…`,
      });
      try {
        await safeInvoke('download_and_install_update', {
          version: target.version,
          assetUrl: target.assetUrl,
          assetName: target.assetName,
          expectedSize: target.assetSize ?? null,
          expectedSha256: target.assetSha256 ?? null,
          action,
        });
      } catch (err) {
        setInstallingUpdate(false);
        setInstallingVersion(null);
        setUpdateProgress(null);
        setUpdateError(
          extractErrorMessage(
            err,
            isRollback
              ? '回退下载或启动失败，可前往 Releases 页面手动下载。'
              : '更新下载或启动失败，可前往 Release 页面手动下载。',
          ),
        );
      }
    },
    [installingUpdate],
  );

  const handleInstallUpdate = useCallback(async () => {
    if (!updateInfo?.canInAppUpdate || !updateInfo.assetUrl || !updateInfo.assetName) {
      return;
    }
    await startInAppSwitch(
      {
        version: updateInfo.latestVersion,
        assetUrl: updateInfo.assetUrl,
        assetName: updateInfo.assetName,
        assetSize: updateInfo.assetSize,
        assetSha256: updateInfo.assetSha256,
      },
      'update',
    );
  }, [startInAppSwitch, updateInfo]);

  const loadDesktopReleases = useCallback(async () => {
    if (loadingReleases) return;
    setPendingSwitch(null);
    setReleasesError('');
    if (!isTauriRuntime()) {
      setReleases([]);
      setReleasesLoaded(true);
      setReleasesError(
        '当前为浏览器预览环境，无法读取桌面历史版本。请在 Windows 桌面版中使用，或前往 GitHub Releases 页面查看。',
      );
      return;
    }
    setLoadingReleases(true);
    try {
      const res = await safeInvoke<ReleaseHistoryItem[]>(
        'list_desktop_releases',
        undefined,
        [],
      );
      setReleases(Array.isArray(res) ? res : []);
      setReleasesLoaded(true);
    } catch (err) {
      setReleasesError(
        extractErrorMessage(err, '无法获取历史版本，请检查网络连接后重试。'),
      );
    } finally {
      setLoadingReleases(false);
    }
  }, [loadingReleases]);

  const handleToggleReleaseHistory = useCallback(() => {
    if (releasesExpanded) {
      setReleasesExpanded(false);
      setPendingSwitch(null);
      return;
    }
    setReleasesExpanded(true);
    if (!releasesLoaded && !loadingReleases) {
      void loadDesktopReleases();
    }
  }, [loadDesktopReleases, loadingReleases, releasesExpanded, releasesLoaded]);

  const handleConfirmReleaseSwitch = useCallback(async () => {
    if (!pendingSwitch || installingUpdate) return;
    const { item, action } = pendingSwitch;
    if (!isSwitchableRelease(item)) return;
    setPendingSwitch(null);
    await startInAppSwitch(
      {
        version: item.version,
        assetUrl: item.assetUrl,
        assetName: item.assetName,
        assetSize: item.assetSize,
        assetSha256: item.assetSha256,
      },
      action,
    );
  }, [installingUpdate, pendingSwitch, startInAppSwitch]);

  const handleOpenReleaseUrl = useCallback(async (url?: string) => {
    const target = url || 'https://github.com/N0ne-H/TSL-in-AI/releases/latest';
    if (!isTauriRuntime()) {
      window.open(target, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      await safeInvoke('open_external_url', { url: target });
    } catch (err) {
      showToastMessage(extractErrorMessage(err, '无法打开浏览器'));
    }
  }, [showToastMessage]);

  const loadAll = useCallback(async () => {
    const [nextSettings, nextCache, nextMastered, nextHistory] = await Promise.all([
      desktopStorage.getSettings(),
      desktopStorage.getCachedTerms(),
      desktopStorage.getMasteredIds(),
      desktopStorage.getHistory(),
    ]);
    setSettings(nextSettings);
    setSettingsLoaded(true);
    setCachedTerms(nextCache);
    setMasteredIds(nextMastered);
    setHistory(nextHistory);

    if (isTauriRuntime()) {
      const [warnings, auto, ver] = await Promise.all([
        safeInvoke<string[]>('get_shortcut_warnings', undefined, []),
        safeInvoke<boolean>('get_autostart', undefined, false),
        safeInvoke<string>('get_app_version', undefined, '0.2.6'),
      ]);
      setShortcutWarnings(warnings);
      setAutostart(auto);
      if (ver) setAppVersion(ver);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const cleanups: Array<() => void> = [];

    void safeListen<string>('navigate-tab', (target) => {
      if (target === 'workbench' || target === 'glossary' || target === 'settings') {
        setTab(target);
      }
    }).then((fn) => cleanups.push(fn));

    void safeListen<string>('desktop-toast', (msg) => {
      if (msg) showToastMessage(msg);
    }).then((fn) => cleanups.push(fn));

    void safeListen('settings-updated', () => {
      void desktopStorage.getSettings().then(setSettings);
    }).then((fn) => cleanups.push(fn));

    void safeListen('cache-updated', () => {
      void desktopStorage.getCachedTerms().then(setCachedTerms);
    }).then((fn) => cleanups.push(fn));

    void safeListen('mastered-updated', () => {
      void desktopStorage.getMasteredIds().then(setMasteredIds);
    }).then((fn) => cleanups.push(fn));

    void safeListen('history-updated', () => {
      void desktopStorage.getHistory().then(setHistory);
    }).then((fn) => cleanups.push(fn));

    void safeListen<UpdateProgressEvent>('update-progress', (ev) => {
      if (ev) setUpdateProgress(ev);
    }).then((fn) => cleanups.push(fn));

    void safeListen('trigger-update-check', () => {
      setTab('settings');
      void handleCheckUpdates(false);
    }).then((fn) => cleanups.push(fn));

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [handleCheckUpdates, loadAll, showToastMessage]);

  useEffect(() => {
    if (!settingsLoaded || !settings.autoCheckUpdates || !isTauriRuntime()) return;
    const timer = window.setTimeout(() => {
      void handleCheckUpdates(true);
    }, 3000);
    return () => window.clearTimeout(timer);
    // Only auto-check once after initial settings load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsLoaded]);

  const rollbackCandidates = useMemo(() => getRollbackCandidates(releases), [releases]);

  const entriesMap = useMemo(() => {
    const map = new Map<string, TermEntry>();
    for (const entry of [...BUILTIN_GLOSSARY, ...Object.values(cachedTerms)]) {
      map.set(entry.id, entry);
    }
    return map;
  }, [cachedTerms]);

  const matcher = useMemo(() => new TermMatcher(Array.from(entriesMap.values())), [entriesMap]);

  const filteredTerms = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    return BUILTIN_GLOSSARY.filter((entry) => {
      if (selectedDomain !== 'all' && entry.domain !== selectedDomain) return false;
      if (!q) return true;
      return (
        entry.term.toLowerCase().includes(q) ||
        entry.zhName.toLowerCase().includes(q) ||
        entry.briefIntuition.toLowerCase().includes(q) ||
        entry.aliases.some((alias) => alias.toLowerCase().includes(q))
      );
    });
  }, [glossaryQuery, selectedDomain]);

  const visibleTerms = showAllTerms
    ? filteredTerms
    : filteredTerms.slice(0, DEFAULT_VISIBLE_TERMS);

  const handleRunManualLookup = (textToRun?: string) => {
    const target = (textToRun ?? inputText).trim();
    if (!target) return;
    if (textToRun !== undefined) {
      setInputText(textToRun);
    }
    setActiveQuery(target);
    setQueryNonce((n) => n + 1);
    setTab('workbench');
  };

  const handleToggleAutoSelection = async () => {
    const next: DesktopSettings = {
      ...settings,
      autoSelectionEnabled: !settings.autoSelectionEnabled,
    };
    setSettings(next);
    const { warnings } = await desktopStorage.saveSettings(next);
    setShortcutWarnings(warnings);
    showToastMessage(
      next.autoSelectionEnabled ? '已开启全局划词浮标' : '已暂停全局划词浮标（快捷键仍可用）',
    );
  };

  const handleTriggerSnip = async () => {
    try {
      await safeInvoke('trigger_snip_capture');
    } catch (err) {
      showToastMessage(extractErrorMessage(err, '当前环境不支持截图查词'));
    }
  };

  const handlePresetChange = (presetId: LLMProviderPresetId) => {
    const preset = LLM_PRESETS[presetId];
    setTestResult(null);
    setDetectedModels(null);
    setDetectError('');
    setSettings((prev) => ({
      ...prev,
      llm: {
        ...prev.llm,
        presetId,
        baseUrl:
          presetId === 'ollama'
            ? 'http://127.0.0.1:11434/v1'
            : preset.baseUrl || prev.llm.baseUrl,
        model: preset.defaultModel || prev.llm.model,
      },
    }));
  };

  const handleSaveSettings = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const { settings: saved, warnings } = await desktopStorage.saveSettings(settings);
    setSettings(saved);
    setShortcutWarnings(warnings);
    setSavedNotice(warnings.length > 0 ? '设置已保存（有快捷键提示）' : '设置已保存并立即生效');
    window.setTimeout(() => setSavedNotice(''), 3000);
  };

  const handleToggleAutostart = async (next: boolean) => {
    setAutostart(next);
    if (!isTauriRuntime()) return;
    try {
      await safeInvoke('set_autostart', { enabled: next });
      showToastMessage(next ? '已开启开机自动启动（最小化到托盘）' : '已关闭开机自动启动');
    } catch (err) {
      setAutostart(!next);
      showToastMessage(extractErrorMessage(err, '修改开机自启失败'));
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const provider = new OpenAICompatibleProvider(settings.llm, fetchImpl);
      const res = await provider.testConnection();
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '连接测试失败，请检查配置。',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDetectModels = async () => {
    setDetectingModels(true);
    setDetectError('');
    setDetectedModels(null);
    try {
      const provider = new OpenAICompatibleProvider(settings.llm, fetchImpl);
      const models = await provider.listModels();
      setDetectedModels(models);
      if (models.length === 0) {
        setDetectError('服务已响应，但未发现可用模型。Ollama 用户请先运行 ollama pull qwen2.5:7b。');
      }
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : '检测模型失败，请确认本地服务已启动。');
    } finally {
      setDetectingModels(false);
    }
  };

  const handleClearCache = async () => {
    await desktopStorage.clearCachedTerms();
    setCachedTerms({});
    showToastMessage('已清空 AI 缓存词条');
  };

  const handleResetMastered = async () => {
    await desktopStorage.resetMastered();
    setMasteredIds([]);
    showToastMessage('已重置“已掌握”记录');
  };

  const handleClearHistory = async () => {
    await desktopStorage.clearHistory();
    setHistory([]);
  };

  const preset = LLM_PRESETS[settings.llm.presetId];
  const cachedCount = Object.keys(cachedTerms).length;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#f7f8fb] text-slate-900">
      <MathGlyphFlowBackground variant="workspace" className="fixed inset-0 z-0 h-full w-full" />

      <div className="relative z-10 flex h-full w-full flex-col">
        {/* Single compact one-line header */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-900/[0.08] bg-white/80 px-5 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-6">
            <h1 className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[17px] font-bold tracking-[-0.025em] text-slate-950">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-full bg-gradient-to-tr from-[#2f5bea] via-[#0891b2] to-[#d97706]"
              />
              TSL-in-AI
            </h1>

            <nav aria-label="主导航" className="flex shrink-0 items-center gap-5">
              {(
                [
                  { id: 'workbench', label: '工作台' },
                  { id: 'glossary', label: '词库' },
                  { id: 'settings', label: '设置' },
                ] as const
              ).map(({ id, label }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative whitespace-nowrap py-4 text-[13px] font-medium transition-colors duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none cursor-pointer ${
                      active ? 'text-slate-950' : 'text-[#526071] hover:text-slate-900'
                    }`}
                  >
                    {label}
                    <span
                      aria-hidden="true"
                      className={`absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[#2f5bea] transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                        active ? 'scale-x-100 opacity-100' : 'scale-x-50 opacity-0'
                      }`}
                    />
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {updateInfo?.hasUpdate && (
              <button
                type="button"
                onClick={() => {
                  setUpdateBannerDismissed(false);
                  setTab('settings');
                }}
                className="hidden whitespace-nowrap rounded-full border border-[#2f5bea]/25 bg-[#2f5bea]/[0.08] px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-[#2f5bea] transition-[background-color,border-color] duration-[160ms] hover:border-[#2f5bea]/45 hover:bg-[#2f5bea]/[0.14] sm:inline-flex sm:items-center sm:gap-1 cursor-pointer"
                title={`发现新版本 v${updateInfo.latestVersion}，点击查看更新`}
              >
                <Download className="h-3 w-3 shrink-0" />
                v{updateInfo.latestVersion}
              </button>
            )}

            {shortcutWarnings.length > 0 && (
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="hidden whitespace-nowrap text-[13px] font-medium text-amber-700 transition-colors duration-[160ms] hover:text-amber-900 sm:inline-flex sm:items-center sm:gap-1 cursor-pointer"
                title="查看快捷键冲突"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="tabular-nums">{shortcutWarnings.length}</span> 项冲突
              </button>
            )}

            <button
              type="button"
              role="switch"
              aria-checked={settings.autoSelectionEnabled}
              onClick={() => void handleToggleAutoSelection()}
              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1 text-[13px] font-medium text-slate-700 transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.04] hover:text-slate-950 cursor-pointer"
              title="开启或暂停全局划词自动出 Extract 浮标"
            >
              <span>划词</span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                  settings.autoSelectionEnabled ? 'bg-[#2f5bea]' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 rounded-full bg-white shadow-sm transition-transform duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                    settings.autoSelectionEnabled ? 'translate-x-3.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleTriggerSnip()}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#2f5bea] px-3 py-1.5 text-[13px] font-medium text-white transition-[background-color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] active:scale-[0.98] cursor-pointer"
            >
              <Crop className="h-3.5 w-3.5 shrink-0" />
              截图查词
            </button>
          </div>
        </header>

        {/* Toast */}
        {toast && (
          <div className="tsl-surface-in fixed right-5 bottom-5 z-50 rounded-xl border border-slate-900/[0.1] bg-slate-900/94 px-4 py-2.5 text-[13px] font-medium text-white shadow-xl backdrop-blur-md">
            {toast}
          </div>
        )}

        {/* Body */}
        <main className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
          {updateInfo?.hasUpdate && !updateBannerDismissed && (
            <div className="tsl-surface-in mx-auto mb-5 max-w-5xl rounded-r-2xl border-y border-r border-l-2 border-y-slate-900/[0.08] border-r-slate-900/[0.08] border-l-[#2f5bea] bg-white/88 px-4 py-3 shadow-[0_6px_22px_-12px_rgba(15,23,42,0.14)] backdrop-blur-md">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold text-slate-950">
                    发现新版本{' '}
                    <span className="tabular-nums text-[#2f5bea]">v{updateInfo.latestVersion}</span>
                    <span className="ml-2 text-[13px] font-normal tabular-nums text-[#526071]">
                      当前 v{updateInfo.currentVersion}
                    </span>
                  </p>
                  {updateProgress ? (
                    <div className="mt-1.5 space-y-1">
                      <p className="text-[13px] text-[#526071] tabular-nums">
                        {updateProgress.message}
                        {updateProgress.percent !== null && updateProgress.percent !== undefined
                          ? `（${updateProgress.percent}%）`
                          : ''}
                      </p>
                      <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-slate-200/80">
                        <div
                          className="h-full rounded-full bg-[#2f5bea] transition-[width] duration-[180ms]"
                          style={{ width: `${updateProgress.percent ?? 15}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <p className="mt-0.5 line-clamp-1 text-[13px] text-[#526071]">
                      {updateInfo.canInAppUpdate
                        ? updateInfo.releaseNotes.replace(/[#*`]/g, '').trim() ||
                          '点击即可自动下载校验并重启完成更新。'
                        : '当前版本暂未检测到对应 Windows 更新包（可能仍在打包中），可前往 Release 页面查看。'}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  {updateInfo.canInAppUpdate ? (
                    <button
                      type="button"
                      disabled={installingUpdate}
                      onClick={() => void handleInstallUpdate()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2f5bea] px-3 py-1.5 text-[13px] font-medium text-white transition-[background-color,opacity] duration-[160ms] hover:bg-[#2348c7] disabled:opacity-60 cursor-pointer"
                    >
                      {installingUpdate ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      {installingUpdate ? '更新中…' : '一键更新并重启'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleOpenReleaseUrl(updateInfo.releaseUrl)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#2f5bea] px-3 py-1.5 text-[13px] font-medium text-white transition-[background-color] duration-[160ms] hover:bg-[#2348c7] cursor-pointer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      前往 Release 页面
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleOpenReleaseUrl(updateInfo.releaseUrl)}
                    className="text-[13px] font-medium text-[#526071] transition-colors duration-[160ms] hover:text-slate-950 cursor-pointer"
                  >
                    查看详情
                  </button>
                  {!installingUpdate && (
                    <button
                      type="button"
                      onClick={() => setUpdateBannerDismissed(true)}
                      aria-label="暂时关闭更新提示"
                      className="rounded-lg p-1 text-slate-400 transition-colors duration-[160ms] hover:bg-slate-900/[0.05] hover:text-slate-800 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              {updateError && (
                <p className="mt-2 border-l-2 border-rose-400 pl-2.5 text-[13px] text-rose-700">
                  {updateError}
                </p>
              )}
            </div>
          )}

          {tab === 'workbench' && (
            <div className="tsl-surface-in mx-auto grid max-w-5xl grid-cols-1 gap-6 min-[820px]:grid-cols-12">
              {/* Left: Search surface + live lookup result */}
              <div className="space-y-5 min-[820px]:col-span-7">
                <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.12)] backdrop-blur-md">
                  <label
                    htmlFor="tsl-workbench-input"
                    className="block text-[16px] font-semibold tracking-[-0.015em] text-slate-950"
                  >
                    查术语或翻译英文句子
                  </label>
                  <div className="mt-3 flex items-stretch gap-2.5">
                    <textarea
                      id="tsl-workbench-input"
                      rows={2}
                      value={inputText}
                      onChange={(ev) => setInputText(ev.target.value)}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter' && !ev.shiftKey) {
                          ev.preventDefault();
                          handleRunManualLookup();
                        }
                      }}
                      placeholder="输入 AI 术语、缩写或粘贴论文句子（Enter 立即查询）"
                      className="min-w-0 flex-1 resize-none rounded-xl border border-slate-900/[0.1] bg-white/90 px-3.5 py-2.5 text-[14px] leading-relaxed text-slate-900 placeholder:text-slate-400 outline-none transition-[border-color,background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-[#2f5bea] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleRunManualLookup()}
                      className="shrink-0 rounded-xl bg-[#2f5bea] px-5 py-2.5 text-[13px] font-medium text-white transition-[background-color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] active:scale-[0.98] cursor-pointer"
                    >
                      查询
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#526071]">
                    <span>示例：</span>
                    {['vLLM', 'FlashAttention', 'VLM', 'AUROC', 'Chain-of-Thought'].map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => handleRunManualLookup(sample)}
                        className="font-medium text-slate-700 underline decoration-slate-300 underline-offset-4 transition-colors duration-[160ms] hover:text-[#2f5bea] hover:decoration-[#2f5bea]/60 cursor-pointer"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </section>

                {activeQuery ? (
                  <div className="flex justify-start">
                    <LookupSessionView
                      query={activeQuery}
                      source="manual"
                      nonce={queryNonce}
                      settings={settings}
                      entriesMap={entriesMap}
                      matcher={matcher}
                      showQueryEditor={false}
                      onOpenSettings={() => setTab('settings')}
                      onTermCached={(entry) =>
                        setCachedTerms((prev) => ({
                          ...prev,
                          [entry.id]: entry,
                        }))
                      }
                      onMastered={(id) =>
                        setMasteredIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
                      }
                      onHistoryAdded={() => {
                        void desktopStorage.getHistory().then(setHistory);
                      }}
                    />
                  </div>
                ) : (
                  <section className="rounded-2xl border border-slate-900/[0.08] bg-white/74 p-5 backdrop-blur-md">
                    <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                      配合 Chrome 原生高清 PDF 使用
                    </h2>
                    <ol className="mt-3 space-y-2 text-[14px] leading-[1.65] text-slate-700">
                      <li>保持本软件在右下角托盘运行，继续使用 Chrome 自带 PDF 阅读器放大看图与公式。</li>
                      <li>
                        选中任意英文词或句子，点击旁边的浅色 Extract 浮标，或直接按{' '}
                        <kbd className="rounded border border-slate-900/[0.12] bg-white/90 px-1.5 py-0.5 text-[13px] font-medium text-slate-800">
                          {settings.lookupShortcut}
                        </kbd>
                        。
                      </li>
                      <li>
                        遇到论文架构图、表格或不可选文字，按{' '}
                        <kbd className="rounded border border-slate-900/[0.12] bg-white/90 px-1.5 py-0.5 text-[13px] font-medium text-slate-800">
                          {settings.snipShortcut}
                        </kbd>{' '}
                        框选即可离线识别并解释。
                      </li>
                    </ol>
                  </section>
                )}
              </div>

              {/* Right: Recent history */}
              <aside className="min-[820px]:col-span-5">
                <section className="rounded-2xl border border-slate-900/[0.08] bg-white/80 p-5 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-900/[0.07]">
                    <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                      最近查询
                    </h2>
                    {history.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleClearHistory()}
                        className="inline-flex items-center gap-1 text-[13px] text-[#526071] transition-colors duration-[160ms] hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        清空
                      </button>
                    )}
                  </div>

                  {history.length === 0 ? (
                    <p className="py-10 text-center text-[14px] text-[#526071]">
                      暂无查询记录
                    </p>
                  ) : (
                    <ul className="max-h-[440px] divide-y divide-slate-900/[0.06] overflow-y-auto">
                      {history.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => handleRunManualLookup(item.query)}
                            className="w-full py-3 text-left transition-colors duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.025] px-2 -mx-2 rounded-lg cursor-pointer"
                          >
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="truncate text-[14px] font-semibold text-slate-900">
                                {item.query}
                              </span>
                              <span className="shrink-0 text-[13px] text-[#526071]">
                                {item.mode === 'term' ? '术语' : '翻译'}
                              </span>
                            </div>
                            <p className="mt-0.5 line-clamp-1 text-[13px] text-[#526071]">
                              {item.summary}
                            </p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </aside>
            </div>
          )}

          {tab === 'glossary' && (
            <div className="tsl-surface-in mx-auto max-w-5xl space-y-5">
              <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                    内置 AI 与论文指标词库
                  </h2>
                  <p className="text-[13px] tabular-nums text-[#526071]">
                    共 {GLOSSARY_STATS.total} 条离线词条
                  </p>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute top-3 left-3.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={glossaryQuery}
                    onChange={(ev) => {
                      setGlossaryQuery(ev.target.value);
                      setShowAllTerms(false);
                    }}
                    placeholder="搜索英文术语、中文名或缩写（如 VLM、vLLM、AUROC、KV Cache）"
                    className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 py-2.5 pr-3.5 pl-10 text-[14px] text-slate-900 placeholder:text-slate-400 outline-none transition-[border-color,background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-[#2f5bea] focus:bg-white"
                  />
                </div>

                <div
                  role="tablist"
                  aria-label="词库领域筛选"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedDomain === 'all'}
                    onClick={() => {
                      setSelectedDomain('all');
                      setShowAllTerms(false);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-[13px] font-medium transition-[background-color,color] duration-[160ms] cursor-pointer ${
                      selectedDomain === 'all'
                        ? 'bg-[#2f5bea]/[0.1] text-[#2f5bea]'
                        : 'text-[#526071] hover:bg-slate-900/[0.04] hover:text-slate-950'
                    }`}
                  >
                    全部 <span className="tabular-nums">({GLOSSARY_STATS.total})</span>
                  </button>
                  {DOMAIN_LIST.map((domain) => (
                    <button
                      key={domain}
                      type="button"
                      role="tab"
                      aria-selected={selectedDomain === domain}
                      onClick={() => {
                        setSelectedDomain(domain);
                        setShowAllTerms(false);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[13px] font-medium transition-[background-color,color] duration-[160ms] cursor-pointer ${
                        selectedDomain === domain
                          ? 'bg-[#2f5bea]/[0.1] text-[#2f5bea]'
                          : 'text-[#526071] hover:bg-slate-900/[0.04] hover:text-slate-950'
                      }`}
                    >
                      {TERM_DOMAIN_LABELS[domain]}{' '}
                      <span className="tabular-nums">({GLOSSARY_STATS.byDomain[domain] ?? 0})</span>
                    </button>
                  ))}
                </div>
              </section>

              {/* Single frosted container with hairline dividers (zero nested bordered boxes) */}
              <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md overflow-hidden">
                {visibleTerms.length > 0 ? (
                  <div className="divide-y divide-slate-900/[0.07]">
                    {visibleTerms.map((entry) => {
                      const isOpen = expandedTermId === entry.id;
                      return (
                        <div key={entry.id}>
                          <button
                            type="button"
                            onClick={() => setExpandedTermId(isOpen ? null : entry.id)}
                            aria-expanded={isOpen}
                            className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.025] cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                                <span className="text-[14px] font-semibold text-slate-950">
                                  {entry.term}
                                </span>
                                <span className="text-[14px] font-medium text-[#2f5bea]">
                                  {entry.zhName}
                                </span>
                                <span className="text-[13px] text-[#526071]">
                                  {DIFFICULTY_LABELS[entry.difficulty]}
                                </span>
                                {entry.metricDirection && (
                                  <span
                                    className={`text-[13px] font-medium ${
                                      entry.metricDirection === 'higher'
                                        ? 'text-teal-700'
                                        : 'text-amber-700'
                                    }`}
                                  >
                                    {METRIC_DIRECTION_LABELS[entry.metricDirection]}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 line-clamp-1 text-[13px] text-[#526071]">
                                {entry.briefIntuition}
                              </p>
                            </div>
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-[200ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                                isOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>

                          <div
                            className={`grid transition-[grid-template-rows,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                              isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                            }`}
                          >
                            <div className="overflow-hidden">
                              <div className="space-y-2.5 bg-slate-900/[0.02] px-5 py-4 text-[14px] leading-[1.65] text-slate-700">
                                <p>
                                  <strong className="text-slate-950">直觉：</strong>
                                  {entry.briefIntuition}
                                </p>
                                <p>
                                  <strong className="text-slate-950">在 AI 中的作用：</strong>
                                  {entry.roleInAI}
                                </p>
                                <blockquote className="border-l-2 border-[#2f5bea]/45 pl-3 text-slate-700">
                                  <strong className="text-slate-900">类比：</strong>
                                  {entry.analogy}
                                </blockquote>
                                {entry.formalDefinition && (
                                  <p>
                                    <strong className="text-slate-950">严谨定义：</strong>
                                    {entry.formalDefinition}
                                  </p>
                                )}
                                {entry.aliases.length > 0 && (
                                  <p className="text-[13px] text-[#526071]">
                                    别名与缩写：{entry.aliases.join('、')}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="px-5 py-12 text-center text-[14px] text-[#526071]">
                    没有找到匹配「{glossaryQuery}」的内置词条，可切到「工作台」用 AI 解析。
                  </p>
                )}
              </section>

              {!showAllTerms && filteredTerms.length > DEFAULT_VISIBLE_TERMS && (
                <div className="pb-2 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllTerms(true)}
                    className="rounded-xl border border-slate-900/[0.1] bg-white/88 px-4 py-2 text-[13px] font-medium text-[#2f5bea] shadow-sm backdrop-blur-sm transition-[background-color,border-color] duration-[160ms] hover:border-[#2f5bea]/35 hover:bg-white cursor-pointer"
                  >
                    展开全部 <span className="tabular-nums">{filteredTerms.length}</span> 条词条
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'settings' && (
            <form
              onSubmit={(ev) => void handleSaveSettings(ev)}
              className="tsl-surface-in mx-auto max-w-3xl space-y-5"
            >
              {shortcutWarnings.length > 0 && (
                <div className="border-l-2 border-amber-500 bg-white/85 px-4 py-3 text-[13px] text-amber-900 backdrop-blur-md rounded-r-xl space-y-1">
                  <p className="font-semibold">快捷键冲突提醒</p>
                  {shortcutWarnings.map((w, idx) => (
                    <p key={idx}>{w}</p>
                  ))}
                </div>
              )}

              {/* Desktop Behavior */}
              <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md space-y-5">
                <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                  划词与快捷键
                </h2>

                <label className="flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-[14px] font-medium text-slate-900">开启全局划词自动触发</p>
                    <p className="mt-0.5 text-[13px] text-[#526071]">
                      在 Chrome 自带 PDF、Adobe、Word 等软件中选中文字后触发查词，不影响正常复制
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoSelectionEnabled}
                    onChange={(ev) =>
                      setSettings((p) => ({ ...p, autoSelectionEnabled: ev.target.checked }))
                    }
                    className="mt-1 h-4 w-4 accent-[#2f5bea]"
                  />
                </label>

                <div className="space-y-2">
                  <p className="text-[13px] font-medium text-slate-900">划词后的显示方式</p>
                  <div
                    role="radiogroup"
                    aria-label="划词后的显示方式"
                    className="inline-flex flex-wrap rounded-xl border border-slate-900/[0.09] bg-slate-900/[0.03] p-1 gap-1"
                  >
                    <label
                      className={`inline-flex items-center rounded-lg px-3 py-1.5 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-[160ms] cursor-pointer ${
                        settings.selectionTriggerMode === 'icon'
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-[#526071] hover:text-slate-900'
                      }`}
                    >
                      <input
                        type="radio"
                        name="triggerMode"
                        className="sr-only"
                        checked={settings.selectionTriggerMode === 'icon'}
                        onChange={() =>
                          setSettings((p) => ({ ...p, selectionTriggerMode: 'icon' }))
                        }
                      />
                      先出 Extract 浮标（防误触）
                    </label>
                    <label
                      className={`inline-flex items-center rounded-lg px-3 py-1.5 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-[160ms] cursor-pointer ${
                        settings.selectionTriggerMode === 'direct'
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-[#526071] hover:text-slate-900'
                      }`}
                    >
                      <input
                        type="radio"
                        name="triggerMode"
                        className="sr-only"
                        checked={settings.selectionTriggerMode === 'direct'}
                        onChange={() =>
                          setSettings((p) => ({ ...p, selectionTriggerMode: 'direct' }))
                        }
                      />
                      直接弹出解释卡片
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5">
                    <span className="text-[13px] font-medium text-slate-900">强制划词快捷键</span>
                    <select
                      value={settings.lookupShortcut}
                      onChange={(ev) =>
                        setSettings((p) => ({ ...p, lookupShortcut: ev.target.value }))
                      }
                      className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                    >
                      {LOOKUP_SHORTCUT_PRESETS.map((sc) => (
                        <option key={sc} value={sc}>
                          {sc}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-[13px] font-medium text-slate-900">截图 OCR 快捷键</span>
                    <select
                      value={settings.snipShortcut}
                      onChange={(ev) =>
                        setSettings((p) => ({ ...p, snipShortcut: ev.target.value }))
                      }
                      className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                    >
                      {SNIP_SHORTCUT_PRESETS.map((sc) => (
                        <option key={sc} value={sc}>
                          {sc}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="space-y-2.5 border-t border-slate-900/[0.07] pt-4">
                  <label className="flex items-center gap-2.5 text-[14px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.skipTerminals}
                      onChange={(ev) =>
                        setSettings((p) => ({ ...p, skipTerminals: ev.target.checked }))
                      }
                      className="h-4 w-4 accent-[#2f5bea]"
                    />
                    <span>自动跳过命令行/终端和资源管理器，防止误发 Ctrl+C</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-[14px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.startMinimized}
                      onChange={(ev) =>
                        setSettings((p) => ({ ...p, startMinimized: ev.target.checked }))
                      }
                      className="h-4 w-4 accent-[#2f5bea]"
                    />
                    <span>启动时默认最小化到右下角托盘</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-[14px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autostart}
                      onChange={(ev) => void handleToggleAutostart(ev.target.checked)}
                      className="h-4 w-4 accent-[#2f5bea]"
                    />
                    <span>Windows 开机自动启动（仅 Windows 版生效）</span>
                  </label>
                </div>
              </section>

              {/* LLM Settings */}
              <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md space-y-4">
                <div>
                  <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                    AI 模型配置
                  </h2>
                  <p className="mt-1 text-[13px] text-[#526071]">
                    直连本地 Ollama 时自动绕过系统代理并走 IPv4，开启 v2rayN 或 Clash 也可直接连接
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5">
                    <span className="text-[13px] font-medium text-slate-900">服务预设</span>
                    <select
                      value={settings.llm.presetId}
                      onChange={(ev) =>
                        handlePresetChange(ev.target.value as LLMProviderPresetId)
                      }
                      className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                    >
                      {PRESET_LIST.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-[13px] font-medium text-slate-900">模型名称</span>
                    <input
                      type="text"
                      value={settings.llm.model}
                      onChange={(ev) =>
                        setSettings((p) => ({
                          ...p,
                          llm: { ...p.llm, model: ev.target.value },
                        }))
                      }
                      placeholder={preset.defaultModel || 'qwen2.5:7b'}
                      className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                    />
                  </label>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-[13px] font-medium text-slate-900">API Base URL</span>
                  <input
                    type="text"
                    value={settings.llm.baseUrl}
                    onChange={(ev) =>
                      setSettings((p) => ({
                        ...p,
                        llm: { ...p.llm, baseUrl: ev.target.value },
                      }))
                    }
                    placeholder="http://127.0.0.1:11434/v1"
                    className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-[13px] font-medium text-slate-900">
                    API Key {preset.requiresApiKey ? '（必填）' : '（本地 Ollama 无需填写）'}
                  </span>
                  <input
                    type="password"
                    value={settings.llm.apiKey}
                    onChange={(ev) =>
                      setSettings((p) => ({
                        ...p,
                        llm: { ...p.llm, apiKey: ev.target.value },
                      }))
                    }
                    placeholder={preset.requiresApiKey ? 'sk-...' : '可留空'}
                    className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={detectingModels}
                    onClick={() => void handleDetectModels()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-900/[0.1] bg-white/90 px-3.5 py-1.5 text-[13px] font-medium text-slate-700 transition-[background-color,border-color,color,opacity] duration-[160ms] hover:border-slate-900/[0.2] hover:bg-white hover:text-slate-950 disabled:opacity-60 cursor-pointer"
                  >
                    {detectingModels ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    检测本地模型
                  </button>

                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => void handleTestConnection()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#2f5bea]/25 bg-[#2f5bea]/[0.06] px-3.5 py-1.5 text-[13px] font-medium text-[#2f5bea] transition-[background-color,border-color,opacity] duration-[160ms] hover:border-[#2f5bea]/45 hover:bg-[#2f5bea]/[0.11] disabled:opacity-60 cursor-pointer"
                  >
                    {testing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Zap className="h-3.5 w-3.5" />
                    )}
                    测试连接
                  </button>
                </div>

                {detectedModels && detectedModels.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {detectedModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() =>
                          setSettings((p) => ({ ...p, llm: { ...p.llm, model: m } }))
                        }
                        className={`rounded-full border px-3 py-1 text-[13px] font-medium transition-[background-color,border-color,color] duration-[160ms] cursor-pointer ${
                          settings.llm.model === m
                            ? 'border-[#2f5bea] bg-[#2f5bea] text-white'
                            : 'border-slate-900/[0.1] bg-white/85 text-slate-700 hover:border-[#2f5bea]/35 hover:text-[#2f5bea]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}

                {detectError && (
                  <p className="border-l-2 border-rose-400 pl-3 text-[13px] text-rose-700">
                    {detectError}
                  </p>
                )}

                {testResult && (
                  <div
                    className={`flex items-start gap-2 border-l-2 pl-3 py-0.5 text-[13px] ${
                      testResult.ok
                        ? 'border-emerald-500 text-emerald-800'
                        : 'border-rose-400 text-rose-700'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <span className="tabular-nums">
                      {testResult.ok
                        ? `连接成功，模型 ${testResult.model}，耗时 ${testResult.latencyMs}ms`
                        : testResult.message}
                    </span>
                  </div>
                )}
              </section>

              {/* Cache & Stats */}
              <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md">
                <div className="space-y-1">
                  <p className="text-[14px] tabular-nums text-slate-700">
                    AI 缓存 <strong className="text-slate-950">{cachedCount}</strong> 条 · 已掌握{' '}
                    <strong className="text-slate-950">{masteredIds.length}</strong> 条
                  </p>
                  <p className="text-[13px] tabular-nums text-[#526071]">
                    内置 {GLOSSARY_STATS.total} 条 AI 与论文指标词库离线秒开
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[13px]">
                  <button
                    type="button"
                    onClick={() => void handleClearCache()}
                    className="inline-flex items-center gap-1 font-medium text-[#526071] transition-colors duration-[160ms] hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空缓存
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResetMastered()}
                    className="inline-flex items-center gap-1 font-medium text-[#526071] transition-colors duration-[160ms] hover:text-slate-950 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    重置已掌握
                  </button>
                </div>
              </section>

              {/* Version & Auto-Update */}
              <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                      版本与软件更新
                    </h2>
                    <p className="mt-1 text-[13px] tabular-nums text-[#526071]">
                      当前版本 v{appVersion}
                      {updateInfo
                        ? ` · ${updateInfo.installKind === 'installed' ? '安装版' : '便携版'}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={checkingUpdate || installingUpdate}
                      onClick={() => void handleCheckUpdates(false)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-900/[0.1] bg-white/90 px-3.5 py-1.5 text-[13px] font-medium text-slate-700 transition-[background-color,border-color,color,opacity] duration-[160ms] hover:border-slate-900/[0.2] hover:bg-white hover:text-slate-950 disabled:opacity-60 cursor-pointer"
                    >
                      {checkingUpdate ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {checkingUpdate ? '检查中…' : '立即检查更新'}
                    </button>

                    <button
                      type="button"
                      aria-expanded={releasesExpanded}
                      onClick={handleToggleReleaseHistory}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-900/[0.1] bg-white/90 px-3.5 py-1.5 text-[13px] font-medium text-slate-700 transition-[background-color,border-color,color] duration-[160ms] hover:border-slate-900/[0.2] hover:bg-white hover:text-slate-950 cursor-pointer"
                    >
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-[180ms] ${
                          releasesExpanded ? 'rotate-180' : ''
                        }`}
                      />
                      历史版本 / 回退
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-[14px] text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.autoCheckUpdates}
                    onChange={(ev) =>
                      setSettings((p) => ({ ...p, autoCheckUpdates: ev.target.checked }))
                    }
                    className="h-4 w-4 accent-[#2f5bea]"
                  />
                  <span>启动时自动检查新版本（有更新时在顶部提示）</span>
                </label>

                {updateInfo?.hasUpdate && (
                  <div className="space-y-3 border-l-2 border-[#2f5bea] bg-[#2f5bea]/[0.04] pl-3.5 pr-3 py-3 rounded-r-xl">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[14px] font-semibold text-slate-950 tabular-nums">
                        发现新版本 v{updateInfo.latestVersion}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleOpenReleaseUrl(updateInfo.releaseUrl)}
                        className="inline-flex items-center gap-1 text-[13px] font-medium text-[#2f5bea] hover:text-[#2348c7] cursor-pointer"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Release 页面
                      </button>
                    </div>

                    {updateInfo.releaseNotes && (
                      <p className="line-clamp-3 whitespace-pre-line text-[13px] leading-relaxed text-[#526071]">
                        {updateInfo.releaseNotes.replace(/[#*`]/g, '').trim()}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5">
                      {updateInfo.canInAppUpdate ? (
                        <button
                          type="button"
                          disabled={installingUpdate}
                          onClick={() => void handleInstallUpdate()}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#2f5bea] px-3.5 py-1.5 text-[13px] font-medium text-white transition-[background-color,opacity] duration-[160ms] hover:bg-[#2348c7] disabled:opacity-60 cursor-pointer"
                        >
                          {installingUpdate ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          {installingUpdate ? '下载安装中…' : '一键更新并重启'}
                        </button>
                      ) : (
                        <p className="text-[13px] text-[#526071]">
                          暂未匹配到可自动安装的 Windows 更新包，可点击上方 Release 页面手动下载。
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {updateProgress && (
                  <div className="space-y-1.5 border-l-2 border-[#2f5bea] bg-[#2f5bea]/[0.04] pl-3.5 pr-3 py-3 rounded-r-xl">
                    <p className="text-[13px] tabular-nums text-[#526071]">
                      {updateProgress.message}
                      {updateProgress.percent !== null && updateProgress.percent !== undefined
                        ? `（${updateProgress.percent}%）`
                        : ''}
                    </p>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                      <div
                        className="h-full rounded-full bg-[#2f5bea] transition-[width] duration-[180ms]"
                        style={{ width: `${updateProgress.percent ?? 15}%` }}
                      />
                    </div>
                  </div>
                )}

                {updateUpToDate && !updateInfo?.hasUpdate && !installingUpdate && (
                  <p className="flex items-center gap-1.5 border-l-2 border-emerald-500 pl-3 text-[13px] text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    当前已是最新版本（v{appVersion}）
                  </p>
                )}

                {updateError && (
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-r-xl border-l-2 border-rose-400 bg-rose-50/70 py-2.5 pr-3 pl-3">
                    <p className="flex min-w-0 flex-1 items-start gap-1.5 text-[13px] leading-relaxed text-rose-700">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="break-words">{updateError}</span>
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void handleOpenReleaseUrl(
                          'https://github.com/N0ne-H/TSL-in-AI/releases',
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-[#2f5bea] hover:text-[#2348c7] cursor-pointer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      前往 Releases 页面
                    </button>
                  </div>
                )}

                {releasesExpanded && (
                  <div className="space-y-3 border-t border-slate-900/[0.07] pt-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-[14px] font-semibold text-slate-950">
                          历史版本与版本回退
                        </h3>
                        <p className="mt-1 text-[12px] leading-relaxed text-[#526071]">
                          仅列出带官方 Windows 安装包的历史桌面版；切换后本地设置、已掌握词与缓存会保留。
                          {releasesLoaded && releases.length > 0
                            ? ` 可回退 ${rollbackCandidates.length} 个历史版本。`
                            : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={loadingReleases || installingUpdate}
                        onClick={() => void loadDesktopReleases()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-1.5 text-[12px] font-medium text-slate-700 transition-[background-color,border-color,color,opacity] duration-[160ms] hover:border-slate-900/[0.2] hover:bg-white hover:text-slate-950 disabled:opacity-60 cursor-pointer"
                      >
                        {loadingReleases ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        {loadingReleases ? '刷新中…' : '刷新列表'}
                      </button>
                    </div>

                    {loadingReleases && releases.length === 0 && (
                      <p className="flex items-center gap-2 rounded-xl bg-slate-900/[0.025] px-3.5 py-3 text-[13px] text-[#526071]">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        正在获取 GitHub 历史版本…
                      </p>
                    )}

                    {releasesError && (
                      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-rose-50/70 px-3.5 py-3">
                        <p className="flex min-w-0 flex-1 items-start gap-2 text-[13px] leading-relaxed text-rose-700">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                          <span>{releasesError}</span>
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            void handleOpenReleaseUrl(
                              'https://github.com/N0ne-H/TSL-in-AI/releases',
                            )
                          }
                          className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-[#2f5bea] hover:text-[#2348c7] cursor-pointer"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          前往 Releases 页面
                        </button>
                      </div>
                    )}

                    {!loadingReleases &&
                      !releasesError &&
                      releasesLoaded &&
                      releases.length === 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-900/[0.025] px-3.5 py-3.5">
                          <p className="text-[13px] text-[#526071]">
                            暂未找到可用的历史桌面版本。
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              void handleOpenReleaseUrl(
                                'https://github.com/N0ne-H/TSL-in-AI/releases',
                              )
                            }
                            className="inline-flex items-center gap-1 text-[13px] font-medium text-[#2f5bea] hover:text-[#2348c7] cursor-pointer"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            前往 Releases 页面
                          </button>
                        </div>
                      )}

                    {releases.length > 0 && (
                      <div className="divide-y divide-slate-900/[0.07] rounded-xl bg-[#f8faff]/70 px-3.5">
                        {releases.map((item) => {
                          const switchable = isSwitchableRelease(item);
                          const isInstallingThis =
                            installingUpdate && installingVersion === item.version;
                          const relationLabel = RELEASE_RELATION_LABELS[item.relation];
                          const relationBadgeClass =
                            item.relation === 'newer'
                              ? 'bg-[#2f5bea]/[0.09] text-[#2f5bea]'
                              : item.relation === 'current'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-900/[0.05] text-slate-600';
                          const published = formatReleaseDate(item.publishedAt);
                          const size = formatBytes(item.assetSize);
                          const meta = [published, size].filter(Boolean).join(' · ');
                          const notes = summarizeReleaseNotes(item.releaseNotes);
                          const isConfirming =
                            pendingSwitch?.item.tagName === item.tagName &&
                            pendingSwitch.action ===
                              (item.relation === 'older' ? 'rollback' : 'update');

                          return (
                            <div key={`${item.tagName}-${item.relation}`} className="py-3.5">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <p className="text-[14px] font-semibold tabular-nums text-slate-950">
                                      v{item.version}
                                    </p>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${relationBadgeClass}`}
                                    >
                                      {relationLabel}
                                    </span>
                                    {meta && (
                                      <span className="text-[12px] tabular-nums text-[#526071]">
                                        {meta}
                                      </span>
                                    )}
                                  </div>

                                  <p className="line-clamp-2 text-[13px] leading-relaxed text-[#526071]">
                                    {notes || '该版本未提供更新说明。'}
                                  </p>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleOpenReleaseUrl(item.releaseUrl)
                                    }
                                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[#2f5bea] hover:text-[#2348c7] cursor-pointer"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                    Release 页面
                                  </button>
                                </div>

                                <div className="shrink-0">
                                  {item.relation === 'current' ? (
                                    <span className="inline-flex items-center rounded-lg bg-slate-900/[0.04] px-3 py-1.5 text-[12px] font-medium text-slate-500">
                                      当前使用中
                                    </span>
                                  ) : switchable ? (
                                    <button
                                      type="button"
                                      disabled={installingUpdate}
                                      onClick={() =>
                                        setPendingSwitch({
                                          item,
                                          action:
                                            item.relation === 'older' ? 'rollback' : 'update',
                                        })
                                      }
                                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition-[background-color,opacity] duration-[160ms] disabled:opacity-60 cursor-pointer ${
                                        item.relation === 'older'
                                          ? 'bg-[#2f5bea] text-white hover:bg-[#2348c7]'
                                          : 'border border-[#2f5bea]/30 bg-white text-[#2f5bea] hover:bg-[#2f5bea]/[0.06]'
                                      }`}
                                    >
                                      {isInstallingThis ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : item.relation === 'older' ? (
                                        <RotateCcw className="h-3.5 w-3.5" />
                                      ) : (
                                        <Download className="h-3.5 w-3.5" />
                                      )}
                                      {isInstallingThis
                                        ? item.relation === 'older'
                                          ? '回退中…'
                                          : '切换中…'
                                        : item.relation === 'older'
                                          ? '回退到此版本'
                                          : '切换到此版本'}
                                    </button>
                                  ) : (
                                    <span className="text-[12px] text-[#526071]">
                                      暂不支持应用内切换
                                    </span>
                                  )}
                                </div>
                              </div>

                              {isConfirming && pendingSwitch && (
                                <div className="mt-3 space-y-2.5 rounded-xl bg-[#2f5bea]/[0.05] px-3.5 py-3">
                                  <p className="text-[13px] leading-relaxed text-slate-700">
                                    {pendingSwitch.action === 'rollback'
                                      ? `确认回退到 v${item.version}？软件将校验官方安装包并自动重启切换版本，本地设置、已掌握词与缓存会保留。`
                                      : `确认切换到 v${item.version}？软件将校验官方安装包并自动重启切换版本，本地设置、已掌握词与缓存会保留。`}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-2.5">
                                    <button
                                      type="button"
                                      disabled={installingUpdate}
                                      onClick={() => void handleConfirmReleaseSwitch()}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2f5bea] px-3.5 py-1.5 text-[13px] font-medium text-white transition-[background-color,opacity] duration-[160ms] hover:bg-[#2348c7] disabled:opacity-60 cursor-pointer"
                                    >
                                      {pendingSwitch.action === 'rollback'
                                        ? '确认回退并重启'
                                        : '确认切换并重启'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={installingUpdate}
                                      onClick={() => setPendingSwitch(null)}
                                      className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-[#526071] transition-colors duration-[160ms] hover:bg-slate-900/[0.04] hover:text-slate-950 disabled:opacity-60 cursor-pointer"
                                    >
                                      取消
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </section>

              <div className="flex items-center justify-end gap-3 pb-4">
                {savedNotice && (
                  <span className="text-[13px] font-medium text-emerald-700">{savedNotice}</span>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#2f5bea] px-5 py-2 text-[13px] font-medium text-white shadow-sm transition-[background-color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] active:scale-[0.98] cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存设置
                </button>
              </div>
            </form>
          )}
        </main>
      </div>
    </div>
  );
};
