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
import { MathGlyphFlowBackground } from '@tsl-in-ai/ui';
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
    <div className="relative min-h-screen overflow-x-clip bg-[#f7f8fb] text-slate-900">
      <MathGlyphFlowBackground variant="workspace" className="fixed inset-0 z-0 h-full w-full" />

      <div className="relative z-10 flex min-h-screen flex-col">
        {/* Sticky frosted 56px header */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-900/[0.08] bg-white/82 px-5 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-6">
            <h1 className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[17px] font-bold tracking-[-0.025em] text-slate-950">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-full bg-gradient-to-tr from-[#2f5bea] via-[#0891b2] to-[#d97706]"
              />
              TSL-in-AI 设置
            </h1>
            <nav aria-label="设置导航" className="hidden sm:flex shrink-0 items-center gap-5 text-[13px] font-medium">
              <a
                href="#llm-settings"
                className="whitespace-nowrap text-[#526071] transition-colors duration-[160ms] hover:text-slate-950"
              >
                模型与偏好
              </a>
              <a
                href="#glossary"
                className="whitespace-nowrap text-[#526071] transition-colors duration-[160ms] hover:text-slate-950"
              >
                内置词库（<span className="tabular-nums">{BUILTIN_GLOSSARY.length}</span>）
              </a>
            </nav>
          </div>

          <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-[13px] tabular-nums text-[#526071]">
            离线词库秒开 · 本地直连
          </span>
        </header>

        <main className="mx-auto w-full max-w-3xl px-5 py-7 space-y-6">
          <form id="llm-settings" onSubmit={handleSave} className="space-y-5 scroll-mt-20">
            {/* LLM Settings */}
            <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 sm:p-6 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md space-y-4">
              <div>
                <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                  大模型接口（BYOK / 本地 Ollama）
                </h2>
                <p className="mt-1 text-[13px] leading-relaxed text-[#526071]">
                  不填 API Key 时内置 AI 术语库依然 100% 离线可用；默认预设为本地 Ollama（qwen2.5:7b），也可随时切换 DeepSeek / 通义千问 / 智谱 / Gemini / OpenAI。
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="text-[13px] font-medium text-slate-900">服务预设</span>
                  <select
                    value={settings.llm.presetId}
                    onChange={(e) => handlePresetChange(e.target.value as LLMProviderPresetId)}
                    className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                  >
                    {PRESET_LIST.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-[13px] font-medium text-slate-900">模型名称</span>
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
                    className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-[13px] font-medium text-slate-900">API Base URL</span>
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
                  placeholder={activePreset.baseUrl || 'http://127.0.0.1:11434/v1'}
                  className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                />
              </label>

              {/* Ollama helper panel */}
              {settings.llm.presetId === 'ollama' && (
                <div className="rounded-r-xl border-l-2 border-[#2f5bea]/60 bg-[#2f5bea]/[0.04] px-3.5 py-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[13px] leading-relaxed text-slate-700">
                      已内置 <code className="rounded bg-white/85 px-1 py-0.5 text-[12px]">localhost:11434</code> 请求头处理，一般无需手动配置 CORS；仅自定义端口时才需设置 <code className="rounded bg-white/85 px-1 py-0.5 text-[12px]">OLLAMA_ORIGINS=*</code>。
                    </p>
                    <button
                      type="button"
                      onClick={handleDetectOllamaModels}
                      disabled={detectingModels}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-900/[0.1] bg-white/92 px-3 py-1.5 text-[13px] font-medium text-slate-700 transition-[background-color,border-color,color,opacity] duration-[160ms] hover:border-[#2f5bea]/35 hover:text-[#2f5bea] disabled:opacity-60 cursor-pointer"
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
                    <p className="flex items-start gap-1.5 border-l-2 border-rose-400 pl-2.5 text-[13px] text-rose-700">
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
                            className={`rounded-full border px-3 py-1 text-[13px] font-medium transition-[background-color,border-color,color] duration-[160ms] cursor-pointer ${
                              selected
                                ? 'border-[#2f5bea] bg-[#2f5bea] text-white'
                                : 'border-slate-900/[0.1] bg-white/88 text-slate-700 hover:border-[#2f5bea]/35 hover:text-[#2f5bea]'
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

              <label className="block space-y-1.5">
                <span className="text-[13px] font-medium text-slate-900">
                  API Key{' '}
                  {!activePreset.requiresApiKey && (
                    <span className="text-[#526071] font-normal">（当前预设可选）</span>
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
                  className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 px-3 py-2 text-[14px] text-slate-900 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                />
                <span className="block text-[12px] text-[#526071]">
                  Key 仅保存在你的浏览器本地存储中，直连目标接口，不经过任何第三方服务器。
                </span>
              </label>
            </section>

            {/* Reading preferences */}
            <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 sm:p-6 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md space-y-4">
              <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                阅读与高亮偏好
              </h2>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.firstOccurrenceOnly}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, firstOccurrenceOnly: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#2f5bea]"
                />
                <span>
                  <span className="block text-[14px] font-medium text-slate-900">
                    同一术语每页仅首次出现加下划线
                  </span>
                  <span className="block text-[13px] text-[#526071]">
                    推荐开启，避免长论文里满屏下划线干扰阅读。
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoRedirectArxivPdf}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, autoRedirectArxivPdf: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#2f5bea]"
                />
                <span>
                  <span className="block text-[14px] font-medium text-slate-900">
                    自动接管 arxiv.org/pdf/* 并用内置阅读页打开
                  </span>
                  <span className="block text-[13px] text-[#526071]">
                    默认关闭。关闭时可在原生 PDF 标签页点击插件图标手动打开。
                  </span>
                </span>
              </label>
            </section>

            {/* Save & Test bar */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#2f5bea] px-5 py-2 text-[13px] font-medium text-white shadow-sm transition-[background-color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] active:scale-[0.98] cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存设置
                  </button>

                  <button
                    type="button"
                    onClick={handleTestConnection}
                    disabled={testing}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#2f5bea]/25 bg-[#2f5bea]/[0.06] px-4 py-2 text-[13px] font-medium text-[#2f5bea] transition-[background-color,border-color,opacity] duration-[160ms] hover:border-[#2f5bea]/45 hover:bg-[#2f5bea]/[0.11] disabled:opacity-60 cursor-pointer"
                  >
                    {testing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Zap className="h-3.5 w-3.5" />
                    )}
                    {testing ? '测试中…' : '测试连接'}
                  </button>
                </div>

                {savedNotice && (
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    {savedNotice}
                  </span>
                )}
              </div>

              {testResult && (
                <div
                  className={`flex items-start gap-2 rounded-r-xl border-l-2 bg-white/86 px-3.5 py-2.5 text-[13px] backdrop-blur-sm ${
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
                      ? `连接成功：${testResult.model}（${testResult.latencyMs} ms）`
                      : testResult.message}
                  </span>
                </div>
              )}
            </div>
          </form>

          {/* Local Data Reset */}
          <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 sm:p-6 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                  本地学习数据
                </h2>
                <p className="mt-1 text-[13px] tabular-nums text-[#526071]">
                  已掌握 <strong className="text-slate-950">{masteredCount}</strong> 个术语 · 已静默缓存{' '}
                  <strong className="text-slate-950">{cachedCount}</strong> 个 AI 解释词
                </p>
              </div>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-900/[0.1] bg-white/90 px-3.5 py-1.5 text-[13px] font-medium text-[#526071] transition-[background-color,border-color,color] duration-[160ms] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重置已掌握词与缓存
              </button>
            </div>
          </section>

          {/* Built-in Glossary Browser */}
          <section id="glossary" ref={glossarySectionRef} className="space-y-4 scroll-mt-20 pb-8">
            <div className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-5 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[#2f5bea]" />
                  <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                    内置离线术语库
                  </h2>
                </div>
                <span className="text-[13px] tabular-nums text-[#526071]">
                  匹配 {filteredTerms.length} / {BUILTIN_GLOSSARY.length} 条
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
                  placeholder="搜索英文术语、缩写、中文名或直觉（如 vLLM、AUROC、KV Cache）…"
                  className="w-full rounded-xl border border-slate-900/[0.1] bg-white/90 py-2 pl-9 pr-3 text-[14px] text-slate-900 placeholder:text-slate-400 outline-none transition-colors duration-[160ms] focus:border-[#2f5bea] focus:bg-white"
                />
              </div>

              {/* Soft-tinted wrapped domain tabs */}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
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
                      className={`rounded-lg px-2.5 py-1 text-[13px] font-medium transition-[background-color,color] duration-[160ms] cursor-pointer ${
                        active
                          ? 'bg-[#2f5bea]/[0.1] text-[#2f5bea]'
                          : 'text-[#526071] hover:bg-slate-900/[0.04] hover:text-slate-950'
                      }`}
                    >
                      {TERM_DOMAIN_LABELS[domain]}{' '}
                      <span className="tabular-nums">({GLOSSARY_STATS.byDomain[domain]})</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Single hairline-divided term container */}
            <div className="overflow-hidden rounded-2xl border border-slate-900/[0.08] bg-white/82 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] backdrop-blur-md">
              {visibleTerms.length === 0 ? (
                <p className="px-5 py-12 text-center text-[14px] text-[#526071]">
                  未找到匹配的内置术语，可尝试更短的关键词或切换领域。
                </p>
              ) : (
                <div className="divide-y divide-slate-900/[0.07]">
                  {visibleTerms.map((entry) => {
                    const expanded = expandedTermId === entry.id;
                    return (
                      <div key={entry.id}>
                        <button
                          type="button"
                          onClick={() => setExpandedTermId(expanded ? null : entry.id)}
                          aria-expanded={expanded}
                          className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.025] cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                              <span className="text-[14px] font-semibold text-slate-950">
                                {entry.term}
                              </span>
                              <span className="text-[14px] font-medium text-[#2f5bea]">
                                {entry.zhName}
                              </span>
                              <span className="text-[13px] text-[#526071]">
                                {TERM_DOMAIN_LABELS[entry.domain]} · {DIFFICULTY_LABELS[entry.difficulty]}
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
                              expanded ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        <div
                          className={`grid transition-[grid-template-rows,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                            expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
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
              )}
            </div>

            {filteredTerms.length > DEFAULT_VISIBLE_TERMS && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setShowAllTerms((prev) => !prev)}
                  className="rounded-xl border border-slate-900/[0.1] bg-white/88 px-4 py-2 text-[13px] font-medium text-[#2f5bea] shadow-sm backdrop-blur-sm transition-[background-color,border-color] duration-[160ms] hover:border-[#2f5bea]/35 hover:bg-white cursor-pointer"
                >
                  {showAllTerms
                    ? `收起至前 ${DEFAULT_VISIBLE_TERMS} 条`
                    : `展开全部 ${filteredTerms.length} 条词条`}
                </button>
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  );
};
