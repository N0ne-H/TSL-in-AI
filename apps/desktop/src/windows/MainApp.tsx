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
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  Crop,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { LookupSessionView } from '../components/LookupSessionView';
import { createDesktopFetch } from '../utils/desktopFetch';
import { desktopStorage } from '../utils/storage';
import { isTauriRuntime, safeInvoke, safeListen } from '../utils/tauri';
import {
  DEFAULT_DESKTOP_SETTINGS,
  LOOKUP_SHORTCUT_PRESETS,
  SNIP_SHORTCUT_PRESETS,
  type DesktopSettings,
  type LookupHistoryItem,
  type MainTab,
} from '../utils/types';

const PRESET_LIST = Object.values(LLM_PRESETS);
const DOMAIN_LIST = Object.keys(TERM_DOMAIN_LABELS) as TermDomain[];
const DEFAULT_VISIBLE_TERMS = 40;

export const MainApp: React.FC = () => {
  const [tab, setTab] = useState<MainTab>('workbench');
  const [settings, setSettings] = useState<DesktopSettings>(DEFAULT_DESKTOP_SETTINGS);
  const [cachedTerms, setCachedTerms] = useState<Record<string, TermEntry>>({});
  const [masteredIds, setMasteredIds] = useState<string[]>([]);
  const [history, setHistory] = useState<LookupHistoryItem[]>([]);
  const [autostart, setAutostart] = useState(false);
  const [shortcutWarnings, setShortcutWarnings] = useState<string[]>([]);
  const [toast, setToast] = useState('');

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

  const loadAll = useCallback(async () => {
    const [nextSettings, nextCache, nextMastered, nextHistory] = await Promise.all([
      desktopStorage.getSettings(),
      desktopStorage.getCachedTerms(),
      desktopStorage.getMasteredIds(),
      desktopStorage.getHistory(),
    ]);
    setSettings(nextSettings);
    setCachedTerms(nextCache);
    setMasteredIds(nextMastered);
    setHistory(nextHistory);

    if (isTauriRuntime()) {
      const [warnings, auto] = await Promise.all([
        safeInvoke<string[]>('get_shortcut_warnings', undefined, []),
        safeInvoke<boolean>('get_autostart', undefined, false),
      ]);
      setShortcutWarnings(warnings);
      setAutostart(auto);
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

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [loadAll, showToastMessage]);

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
      showToastMessage(err instanceof Error ? err.message : '当前环境不支持截图查词');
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
      showToastMessage(err instanceof Error ? err.message : '修改开机自启失败');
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
    <div className="flex h-screen w-screen flex-col bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-indigo-800 text-sm font-bold text-white shadow-sm">
            AI
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-slate-900">TSL-in-AI 桌面版</h1>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                内置 {GLOSSARY_STATS.total} 词
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              划词即查 · {settings.lookupShortcut} 强制查词 · {settings.snipShortcut} 截图识别 · 适配 Chrome 原生 PDF
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleAutoSelection()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              settings.autoSelectionEnabled
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
            title="开启或暂停全局划词自动出浮标"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                settings.autoSelectionEnabled ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            {settings.autoSelectionEnabled ? '划词已开启' : '划词已暂停'}
          </button>

          <button
            type="button"
            onClick={() => void handleTriggerSnip()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-700 cursor-pointer"
          >
            <Crop className="h-3.5 w-3.5" />
            截图查词
          </button>
        </div>
      </header>

      {/* Navigation Tabs */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-5">
        <nav className="flex items-center gap-1">
          {[
            { id: 'workbench' as const, label: '查词工作台', icon: Sparkles },
            { id: 'glossary' as const, label: `内置词库 (${GLOSSARY_STATS.total})`, icon: BookOpen },
            { id: 'settings' as const, label: '设置', icon: Settings },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-semibold transition cursor-pointer ${
                tab === id
                  ? 'border-indigo-600 text-indigo-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </nav>

        {shortcutWarnings.length > 0 && (
          <button
            type="button"
            onClick={() => setTab('settings')}
            className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 border border-amber-200 cursor-pointer"
          >
            <AlertCircle className="h-3.5 w-3.5" />
            {shortcutWarnings.length} 个快捷键被占用
          </button>
        )}
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed right-5 bottom-5 z-50 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}

      {/* Body */}
      <main className="min-h-0 flex-1 overflow-y-auto p-5">
        {tab === 'workbench' && (
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left: Input + Live Result */}
            <div className="space-y-4 lg:col-span-7">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <label className="block text-xs font-semibold text-slate-700">
                  输入 AI 术语、缩写或英文句子
                </label>
                <div className="mt-2 flex gap-2">
                  <textarea
                    rows={2}
                    value={inputText}
                    onChange={(ev) => setInputText(ev.target.value)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' && !ev.shiftKey) {
                        ev.preventDefault();
                        handleRunManualLookup();
                      }
                    }}
                    placeholder="例如：vLLM、Chain-of-Thought、AUROC，或粘贴一整段论文英文（Enter 立即查询）"
                    className="min-w-0 flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => handleRunManualLookup()}
                    className="shrink-0 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 cursor-pointer"
                  >
                    查询
                  </button>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                  <span>快速试试：</span>
                  {['vLLM', 'FlashAttention', 'VLM', 'AUROC', 'Chain-of-Thought'].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => handleRunManualLookup(sample)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>

              {activeQuery ? (
                <div className="flex justify-start">
                  <LookupSessionView
                    query={activeQuery}
                    source="manual"
                    nonce={queryNonce}
                    settings={settings}
                    entriesMap={entriesMap}
                    matcher={matcher}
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
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-6 text-xs leading-relaxed text-slate-600 space-y-2">
                  <p className="font-semibold text-slate-800">怎么在 Chrome 原生高清 PDF 里查词？</p>
                  <p>1. 保持本软件在右下角托盘运行，照常使用 Chrome 自带 PDF 阅读器打开论文（放大再清楚也不会模糊）。</p>
                  <p>2. 用鼠标选中任意英文单词或句子，旁边会弹出小巧的「Extract」浮标，点一下即看解释；或者选中后直接按 <kbd className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold">{settings.lookupShortcut}</kbd>。</p>
                  <p>3. 遇到论文框架图、表格或不可选中的文字，按 <kbd className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold">{settings.snipShortcut}</kbd> 框选一下即可用 Windows 离线识别并解释。</p>
                </div>
              )}
            </div>

            {/* Right: Recent History */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-slate-500" />
                    <h2 className="text-xs font-semibold text-slate-800">最近查询记录</h2>
                  </div>
                  {history.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleClearHistory()}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      清空
                    </button>
                  )}
                </div>

                {history.length === 0 ? (
                  <p className="mt-6 text-center text-xs text-slate-400">暂无查询记录</p>
                ) : (
                  <ul className="mt-3 space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                    {history.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => handleRunManualLookup(item.query)}
                          className="w-full rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-left transition hover:border-indigo-200 hover:bg-indigo-50/60 cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-slate-800">
                              {item.query}
                            </span>
                            <span className="shrink-0 rounded-full bg-white px-1.5 py-0.5 text-[10px] text-slate-500 border border-slate-200">
                              {item.mode === 'term' ? '术语' : '翻译'}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                            {item.summary}
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'glossary' && (
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={glossaryQuery}
                  onChange={(ev) => {
                    setGlossaryQuery(ev.target.value);
                    setShowAllTerms(false);
                  }}
                  placeholder="搜索英文术语、中文名、缩写（如 VLM、vLLM、AUROC、KV Cache）…"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm outline-none transition focus:border-indigo-400 focus:bg-white"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDomain('all');
                    setShowAllTerms(false);
                  }}
                  className={`rounded-full border px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
                    selectedDomain === 'all'
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  全部 ({GLOSSARY_STATS.total})
                </button>
                {DOMAIN_LIST.map((domain) => (
                  <button
                    key={domain}
                    type="button"
                    onClick={() => {
                      setSelectedDomain(domain);
                      setShowAllTerms(false);
                    }}
                    className={`rounded-full border px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
                      selectedDomain === domain
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {TERM_DOMAIN_LABELS[domain]} ({GLOSSARY_STATS.byDomain[domain] ?? 0})
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              {visibleTerms.map((entry) => {
                const isOpen = expandedTermId === entry.id;
                return (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedTermId(isOpen ? null : entry.id)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">{entry.term}</span>
                          <span className="text-xs font-medium text-indigo-700">{entry.zhName}</span>
                          {entry.metricDirection && (
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                entry.metricDirection === 'higher'
                                  ? 'border-teal-200 bg-teal-50 text-teal-700'
                                  : 'border-amber-200 bg-amber-50 text-amber-700'
                              }`}
                            >
                              {METRIC_DIRECTION_LABELS[entry.metricDirection]}
                            </span>
                          )}
                          <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-600">
                            {DIFFICULTY_LABELS[entry.difficulty]}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-1 text-xs text-slate-500">
                          {entry.briefIntuition}
                        </p>
                      </div>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-400 transition ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isOpen && (
                      <div className="space-y-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-xs leading-relaxed text-slate-700">
                        <p>
                          <strong className="text-slate-900">直觉：</strong>
                          {entry.briefIntuition}
                        </p>
                        <p>
                          <strong className="text-slate-900">在 AI 中的作用：</strong>
                          {entry.roleInAI}
                        </p>
                        <p>
                          <strong className="text-slate-900">类比：</strong>
                          {entry.analogy}
                        </p>
                        {entry.formalDefinition && (
                          <p>
                            <strong className="text-slate-900">严谨定义：</strong>
                            {entry.formalDefinition}
                          </p>
                        )}
                        {entry.aliases.length > 0 && (
                          <p className="text-[11px] text-slate-500">
                            别名/缩写：{entry.aliases.join('、')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {filteredTerms.length === 0 && (
                <p className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs text-slate-500">
                  没有找到匹配「{glossaryQuery}」的内置词条，可切到「查词工作台」用 AI 解析。
                </p>
              )}

              {!showAllTerms && filteredTerms.length > DEFAULT_VISIBLE_TERMS && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllTerms(true)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-indigo-700 shadow-sm hover:bg-indigo-50 cursor-pointer"
                  >
                    展开全部 {filteredTerms.length} 条词条
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'settings' && (
          <form onSubmit={(ev) => void handleSaveSettings(ev)} className="mx-auto max-w-3xl space-y-5">
            {shortcutWarnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
                <p className="font-semibold">快捷键冲突提醒</p>
                {shortcutWarnings.map((w, idx) => (
                  <p key={idx}>• {w}</p>
                ))}
              </div>
            )}

            {/* Desktop Behavior */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-slate-900">划词与快捷键</h2>

              <label className="flex items-start justify-between gap-4 cursor-pointer">
                <div>
                  <p className="text-xs font-semibold text-slate-800">开启全局划词自动触发</p>
                  <p className="text-[11px] text-slate-500">
                    在 Chrome 自带 PDF、Adobe、Word 等任意软件中选中文字后触发查词（不影响正常复制）
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoSelectionEnabled}
                  onChange={(ev) =>
                    setSettings((p) => ({ ...p, autoSelectionEnabled: ev.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 accent-indigo-600"
                />
              </label>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-800">划词后的显示方式</p>
                <div className="flex flex-wrap gap-3 text-xs">
                  <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 cursor-pointer">
                    <input
                      type="radio"
                      name="triggerMode"
                      checked={settings.selectionTriggerMode === 'icon'}
                      onChange={() =>
                        setSettings((p) => ({ ...p, selectionTriggerMode: 'icon' }))
                      }
                      className="accent-indigo-600"
                    />
                    <span>先出「Extract」小浮标（推荐，防误触）</span>
                  </label>
                  <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 cursor-pointer">
                    <input
                      type="radio"
                      name="triggerMode"
                      checked={settings.selectionTriggerMode === 'direct'}
                      onChange={() =>
                        setSettings((p) => ({ ...p, selectionTriggerMode: 'direct' }))
                      }
                      className="accent-indigo-600"
                    />
                    <span>直接弹出解释卡片</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-800">强制划词快捷键</span>
                  <select
                    value={settings.lookupShortcut}
                    onChange={(ev) =>
                      setSettings((p) => ({ ...p, lookupShortcut: ev.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-400 focus:bg-white"
                  >
                    {LOOKUP_SHORTCUT_PRESETS.map((sc) => (
                      <option key={sc} value={sc}>
                        {sc}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-800">截图 OCR 查词快捷键</span>
                  <select
                    value={settings.snipShortcut}
                    onChange={(ev) =>
                      setSettings((p) => ({ ...p, snipShortcut: ev.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-400 focus:bg-white"
                  >
                    {SNIP_SHORTCUT_PRESETS.map((sc) => (
                      <option key={sc} value={sc}>
                        {sc}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.skipTerminals}
                    onChange={(ev) =>
                      setSettings((p) => ({ ...p, skipTerminals: ev.target.checked }))
                    }
                    className="h-4 w-4 accent-indigo-600"
                  />
                  <span>自动跳过命令行/终端和资源管理器（防止误发 Ctrl+C 中断程序）</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.startMinimized}
                    onChange={(ev) =>
                      setSettings((p) => ({ ...p, startMinimized: ev.target.checked }))
                    }
                    className="h-4 w-4 accent-indigo-600"
                  />
                  <span>启动时默认最小化到右下角托盘</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autostart}
                    onChange={(ev) => void handleToggleAutostart(ev.target.checked)}
                    className="h-4 w-4 accent-indigo-600"
                  />
                  <span>Windows 开机自动启动（需在 Windows 版生效）</span>
                </label>
              </div>
            </section>

            {/* LLM Settings */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">AI 模型配置</h2>
                  <p className="text-[11px] text-slate-500">
                    桌面版直连本地 Ollama 自动绕过系统代理，开启 v2rayN / Clash 也能正常连接
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-800">服务预设</span>
                  <select
                    value={settings.llm.presetId}
                    onChange={(ev) =>
                      handlePresetChange(ev.target.value as LLMProviderPresetId)
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-400 focus:bg-white"
                  >
                    {PRESET_LIST.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-800">模型名称</span>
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
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-400 focus:bg-white"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-800">API Base URL</span>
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
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-400 focus:bg-white"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-800">
                  API Key {preset.requiresApiKey ? '(必填)' : '(本地 Ollama 无需填写)'}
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
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-400 focus:bg-white"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={detectingModels}
                  onClick={() => void handleDetectModels()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-60 cursor-pointer"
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
                <div className="flex flex-wrap gap-1.5">
                  {detectedModels.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        setSettings((p) => ({ ...p, llm: { ...p.llm, model: m } }))
                      }
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer ${
                        settings.llm.model === m
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-indigo-50'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}

              {detectError && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {detectError}
                </p>
              )}

              {testResult && (
                <div
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                    testResult.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>
                    {testResult.ok
                      ? `连接成功！模型 ${testResult.model}（耗时 ${testResult.latencyMs}ms）`
                      : testResult.message}
                  </span>
                </div>
              )}
            </section>

            {/* Cache & Stats */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-0.5 text-xs text-slate-600">
                <p>
                  本地 AI 缓存词条：<strong className="text-slate-900">{cachedCount}</strong> 条 ·
                  已掌握术语：<strong className="text-slate-900">{masteredIds.length}</strong> 条
                </p>
                <p className="text-[11px] text-slate-400">
                  内置 {GLOSSARY_STATS.total} 条 AI 与论文指标词库离线秒开，无需联网
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleClearCache()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  清空缓存
                </button>
                <button
                  type="button"
                  onClick={() => void handleResetMastered()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  重置已掌握
                </button>
              </div>
            </section>

            <div className="flex items-center justify-end gap-3 pb-4">
              {savedNotice && (
                <span className="text-xs font-medium text-emerald-700">{savedNotice}</span>
              )}
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                保存设置
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
};
