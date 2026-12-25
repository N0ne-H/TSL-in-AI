import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_GLOSSARY,
  DEFAULT_USER_SETTINGS,
  DIFFICULTY_LABELS,
  GLOSSARY_STATS,
  LLM_PRESETS,
  METRIC_DIRECTION_LABELS,
  TERM_DOMAIN_LABELS,
  type ConnectionTestResult,
  type LLMProviderPresetId,
  type TermDomain,
  type UserSettings,
} from '@tsl-in-ai/core';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Zap,
} from 'lucide-react';
import { browser } from 'wxt/browser';
import type { MessageResponse } from '../../utils/messaging';
import { storage } from '../../utils/storage';

const PRESET_LIST = Object.values(LLM_PRESETS);
const DOMAIN_LIST = Object.keys(TERM_DOMAIN_LABELS) as TermDomain[];
const DEFAULT_VISIBLE_TERMS = 40;

export const App: React.FC = () => {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [savedNotice, setSavedNotice] = useState('');
  const [masteredCount, setMasteredCount] = useState(0);
  const [cachedCount, setCachedCount] = useState(0);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    | { ok: true; latencyMs: number; model: string }
    | { ok: false; message: string }
    | null
  >(null);

  const [detectingModels, setDetectingModels] = useState(false);
  const [detectedModels, setDetectedModels] = useState<string[] | null>(null);
  const [detectError, setDetectError] = useState('');

  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [selectedDomain, setSelectedDomain] = useState<TermDomain | 'all'>('all');
  const [expandedTermId, setExpandedTermId] = useState<string | null>(null);
  const [showAllTerms, setShowAllTerms] = useState(false);
  const [fileAccessAllowed, setFileAccessAllowed] = useState<boolean | null>(null);
  const glossarySectionRef = useRef<HTMLElement | null>(null);

  const loadCounts = async () => {
    const [mastered, cached] = await Promise.all([
      storage.getMasteredIds(),
      storage.getCachedTerms(),
    ]);
    setMasteredCount(mastered.length);
    setCachedCount(Object.keys(cached).length);
  };

  useEffect(() => {
    storage.getSettings().then(setSettings);
    loadCounts();
    Promise.resolve(browser.extension?.isAllowedFileSchemeAccess?.())
      .then((allowed) => {
        if (typeof allowed === 'boolean') setFileAccessAllowed(allowed);
      })
      .catch(() => undefined);
    if (window.location.hash === '#glossary') {
      window.setTimeout(() => {
        glossarySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }, []);

  const filteredTerms = useMemo(() => {
    const query = glossaryQuery.trim().toLowerCase();
    return BUILTIN_GLOSSARY.filter((entry) => {
      if (selectedDomain !== 'all' && entry.domain !== selectedDomain) {
        return false;
      }
      if (!query) return true;
      return (
        entry.term.toLowerCase().includes(query) ||
        entry.zhName.toLowerCase().includes(query) ||
        entry.briefIntuition.toLowerCase().includes(query) ||
        entry.aliases.some((alias) => alias.toLowerCase().includes(query))
      );
    });
  }, [glossaryQuery, selectedDomain]);

  const visibleTerms = showAllTerms
    ? filteredTerms
    : filteredTerms.slice(0, DEFAULT_VISIBLE_TERMS);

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
        baseUrl: preset.baseUrl || prev.llm.baseUrl,
        model: preset.defaultModel || prev.llm.model,
      },
    }));
  };

  const handleSave = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const updated = await storage.saveSettings(settings);
    setSettings(updated);
    setSavedNotice('设置已保存');
    window.setTimeout(() => setSavedNotice(''), 2500);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = (await browser.runtime.sendMessage({
        type: 'TEST_LLM_CONNECTION',
        config: settings.llm,
      })) as MessageResponse<ConnectionTestResult>;

      if (res?.ok && res.data) {
        setTestResult({
          ok: true,
          latencyMs: res.data.latencyMs,
          model: res.data.model,
        });
      } else {
        setTestResult({
          ok: false,
          message: res?.error ?? '连接测试失败，请检查配置。',
        });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '无法发送连接测试请求。',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDetectOllamaModels = async () => {
    setDetectingModels(true);
    setDetectError('');
    setDetectedModels(null);
    try {
      const res = (await browser.runtime.sendMessage({
        type: 'LIST_LLM_MODELS',
        config: settings.llm,
      })) as MessageResponse<string[]>;

      if (res?.ok && Array.isArray(res.data)) {
        setDetectedModels(res.data);
        if (res.data.length === 0) {
          setDetectError('已连上 Ollama，但尚未拉取任何模型（可运行 ollama pull qwen2.5:7b）。');
        }
      } else {
        setDetectError(res?.error ?? '检测本地模型失败，请确认 Ollama 正在运行。');
      }
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : '检测本地模型失败。');
    } finally {
      setDetectingModels(false);
    }
  };

  const handleReset = async () => {
    await storage.resetLearningData();
    await loadCounts();
    setSavedNotice('已重置已掌握词与 AI 缓存');
    window.setTimeout(() => setSavedNotice(''), 2500);
  };

  const activePreset = LLM_PRESETS[settings.llm.presetId];

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-bold text-slate-900">TSL-in-AI 设置</h1>
        <p className="mt-1 text-sm text-slate-500">
          不填 API Key 时内置 AI 术语库依然 100% 离线可用；默认预设为本地 Ollama（qwen2.5:7b），也可随时切换 DeepSeek / 通义千问 / 智谱 / Gemini / OpenAI。
        </p>
      </header>

      <form onSubmit={handleSave} className="space-y-6">
        {/* LLM Settings */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">大模型接口（BYOK / 本地 Ollama）</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs font-medium text-slate-700">服务预设</span>
              <select
                value={settings.llm.presetId}
                onChange={(e) => handlePresetChange(e.target.value as LLMProviderPresetId)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                {PRESET_LIST.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700">模型名称</span>
              <input
                type="text"
                value={settings.llm.model}
                onChange={(e) => {
                  setTestResult(null);
                  setSettings((prev) => ({
                    ...prev,
                    llm: { ...prev.llm, model: e.target.value },
                  }));
                }}
                placeholder={activePreset.defaultModel || 'model-name'}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-xs font-medium text-slate-700">API Base URL</span>
            <input
              type="url"
              value={settings.llm.baseUrl}
              onChange={(e) => {
                setTestResult(null);
                setSettings((prev) => ({
                  ...prev,
                  llm: { ...prev.llm, baseUrl: e.target.value },
                }));
              }}
              placeholder={activePreset.baseUrl || 'http://localhost:11434/v1'}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>

          {/* Ollama helper panel */}
          {settings.llm.presetId === 'ollama' && (
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs leading-relaxed text-indigo-950">
                  已内置 <code className="rounded bg-white/80 px-1 py-0.5 text-[11px]">localhost:11434</code> 请求头处理，一般无需手动配置 CORS；仅自定义端口时才需设置 <code className="rounded bg-white/80 px-1 py-0.5 text-[11px]">OLLAMA_ORIGINS=*</code>。
                </p>
                <button
                  type="button"
                  onClick={handleDetectOllamaModels}
                  disabled={detectingModels}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-50 disabled:opacity-60 cursor-pointer"
                >
                  {detectingModels ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  检测本地模型
                </button>
              </div>

              {detectError && (
                <p className="flex items-start gap-1.5 text-xs text-rose-700">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{detectError}</span>
                </p>
              )}

              {detectedModels && detectedModels.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {detectedModels.map((modelId) => {
                    const selected = settings.llm.model === modelId;
                    return (
                      <button
                        key={modelId}
                        type="button"
                        onClick={() => {
                          setTestResult(null);
                          setSettings((prev) => ({
                            ...prev,
                            llm: { ...prev.llm, model: modelId },
                          }));
                        }}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                          selected
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-100'
                        }`}
                      >
                        {modelId}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <label className="block">
            <span className="text-xs font-medium text-slate-700">
              API Key{' '}
              {!activePreset.requiresApiKey && (
                <span className="text-slate-400">（当前预设可选）</span>
              )}
            </span>
            <input
              type="password"
              value={settings.llm.apiKey}
              onChange={(e) => {
                setTestResult(null);
                setSettings((prev) => ({
                  ...prev,
                  llm: { ...prev.llm, apiKey: e.target.value },
                }));
              }}
              placeholder={activePreset.requiresApiKey ? 'sk-...' : '本地 Ollama 通常无需填写'}
              autoComplete="off"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <span className="mt-1 block text-[11px] text-slate-400">
              Key 仅保存在你的浏览器本地存储中，直连目标接口，不经过任何第三方服务器。
            </span>
          </label>
        </section>

        {/* Reading preferences */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">阅读与高亮偏好</h2>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.firstOccurrenceOnly}
              onChange={(e) =>
                setSettings((prev) => ({ ...prev, firstOccurrenceOnly: e.target.checked }))
              }
              className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>
              <span className="block text-sm font-medium text-slate-800">
                同一术语每页仅首次出现加下划线
              </span>
              <span className="block text-xs text-slate-500">
                推荐开启，避免长论文里满屏下划线干扰阅读。
              </span>
            </span>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.autoTakeoverPdf}
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  autoTakeoverPdf: e.target.checked,
                  autoRedirectArxivPdf: e.target.checked,
                }))
              }
              className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>
              <span className="block text-sm font-medium text-slate-800">
                自动用 TSL-in-AI 论文阅读器打开浏览器中的 PDF
              </span>
              <span className="block text-xs text-slate-500">
                默认开启。自动接管 arXiv / OpenReview / 任意网页 PDF 及本地 file:// PDF，阅读器右上角可随时一键切回 Chrome 原生阅读器。
              </span>
            </span>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enableOnLocalFiles}
              onChange={(e) =>
                setSettings((prev) => ({ ...prev, enableOnLocalFiles: e.target.checked }))
              }
              className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>
              <span className="block text-sm font-medium text-slate-800">
                在 Chrome 打开的本地文件（HTML / TXT / Markdown / LaTeX）中自动启用术语高亮
              </span>
              <span className="block text-xs text-slate-500">
                默认开启。开启下方本地文件访问权限后即可直接对本地论文源码与笔记生效。
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-700">本地文件（file://）访问权限</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  fileAccessAllowed === true
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : fileAccessAllowed === false
                      ? 'bg-amber-50 text-amber-700 border border-amber-200'
                      : 'bg-slate-100 text-slate-500 border border-slate-200'
                }`}
              >
                {fileAccessAllowed === true
                  ? '已开启'
                  : fileAccessAllowed === false
                    ? '未开启'
                    : '请在扩展详情中查看'}
              </span>
            </div>
            {fileAccessAllowed !== true && (
              <button
                type="button"
                onClick={() => browser.runtime.sendMessage({ type: 'OPEN_EXTENSION_SETTINGS_PAGE' })}
                className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 cursor-pointer"
              >
                前往扩展详情开启
              </button>
            )}
          </div>
        </section>

        {/* Save & Test bar */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-700 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                保存设置
              </button>

              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
              >
                {testing ? (
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                ) : (
                  <Zap className="h-4 w-4 text-amber-500" />
                )}
                {testing ? '测试中…' : '测试连接'}
              </button>
            </div>

            {savedNotice && (
              <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                {savedNotice}
              </span>
            )}
          </div>

          {testResult && testResult.ok && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                连接成功：<strong>{testResult.model}</strong>（{testResult.latencyMs} ms）
              </span>
            </div>
          )}

          {testResult && !testResult.ok && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{testResult.message}</span>
            </div>
          )}
        </div>
      </form>

      {/* Local Data Reset */}
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">本地学习数据</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              当前已掌握 {masteredCount} 个术语 · 已静默缓存 {cachedCount} 个 AI 解释词。
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700 transition hover:bg-rose-100 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置已掌握词与缓存
          </button>
        </div>
      </section>

      {/* Built-in Glossary Browser */}
      <section
        id="glossary"
        ref={glossarySectionRef}
        className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 space-y-4 scroll-mt-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              内置离线术语库（{BUILTIN_GLOSSARY.length} 词）
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            匹配 {filteredTerms.length} 条
          </span>
        </div>

        {/* Search input */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={glossaryQuery}
            onChange={(e) => {
              setGlossaryQuery(e.target.value);
              setShowAllTerms(false);
            }}
            placeholder="搜索英文术语、缩写、别名、中文名或直觉解释（如 vLLM、DAPO、JEPA）…"
            className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>

        {/* Domain filter pills */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSelectedDomain('all');
              setShowAllTerms(false);
            }}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
              selectedDomain === 'all'
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            全部 ({GLOSSARY_STATS.total})
          </button>
          {DOMAIN_LIST.map((domain) => {
            const active = selectedDomain === domain;
            return (
              <button
                key={domain}
                type="button"
                onClick={() => {
                  setSelectedDomain(domain);
                  setShowAllTerms(false);
                }}
                className={`rounded-full border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {TERM_DOMAIN_LABELS[domain]} ({GLOSSARY_STATS.byDomain[domain]})
              </button>
            );
          })}
        </div>

        {/* Term list */}
        <div className="max-h-[460px] overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
          {visibleTerms.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              未找到匹配的内置术语，可尝试更短的关键词或切换领域。
            </p>
          ) : (
            visibleTerms.map((entry) => {
              const expanded = expandedTermId === entry.id;
              return (
                <div key={entry.id} className="bg-white">
                  <button
                    type="button"
                    onClick={() => setExpandedTermId(expanded ? null : entry.id)}
                    className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-900">{entry.term}</span>
                        <span className="text-xs text-slate-600">{entry.zhName}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                          {TERM_DOMAIN_LABELS[entry.domain]}
                        </span>
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700">
                          {DIFFICULTY_LABELS[entry.difficulty]}
                        </span>
                        {entry.metricDirection && (
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                              entry.metricDirection === 'higher'
                                ? 'border-teal-200 bg-teal-50 text-teal-700'
                                : 'border-amber-200 bg-amber-50 text-amber-700'
                            }`}
                          >
                            {METRIC_DIRECTION_LABELS[entry.metricDirection]}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-1 text-xs text-slate-500">
                        {entry.briefIntuition}
                      </p>
                    </div>
                    <ChevronDown
                      className={`mt-1 h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                        expanded ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {expanded && (
                    <div className="space-y-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-xs leading-relaxed text-slate-700">
                      {entry.aliases.length > 0 && (
                        <p>
                          <span className="font-medium text-slate-500">别名 / 缩写：</span>
                          {entry.aliases.join('、')}
                        </p>
                      )}
                      <p>
                        <span className="font-medium text-indigo-700">一句话直觉：</span>
                        {entry.briefIntuition}
                      </p>
                      <p>
                        <span className="font-medium text-slate-800">在 AI 中的角色：</span>
                        {entry.roleInAI}
                      </p>
                      <p>
                        <span className="font-medium text-amber-700">生活类比：</span>
                        {entry.analogy}
                      </p>
                      <p className="text-slate-500">
                        <span className="font-medium text-slate-600">正式定义：</span>
                        {entry.formalDefinition}
                      </p>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {filteredTerms.length > DEFAULT_VISIBLE_TERMS && (
          <div className="text-center">
            <button
              type="button"
              onClick={() => setShowAllTerms((prev) => !prev)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 cursor-pointer"
            >
              {showAllTerms
                ? `收起至前 ${DEFAULT_VISIBLE_TERMS} 条`
                : `显示全部 ${filteredTerms.length} 条`}
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
