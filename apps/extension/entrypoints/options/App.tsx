import React, { useEffect, useState } from 'react';
import {
  DEFAULT_USER_SETTINGS,
  LLM_PRESETS,
  type LLMProviderPresetId,
  type UserSettings,
} from '@tsl-in-ai/core';
import { CheckCircle2, RotateCcw, Save } from 'lucide-react';
import { storage } from '../../utils/storage';

const PRESET_LIST = Object.values(LLM_PRESETS);

export const App: React.FC = () => {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [savedNotice, setSavedNotice] = useState('');
  const [masteredCount, setMasteredCount] = useState(0);
  const [cachedCount, setCachedCount] = useState(0);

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
  }, []);

  const handlePresetChange = (presetId: LLMProviderPresetId) => {
    const preset = LLM_PRESETS[presetId];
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
          不填 API Key 时内置 AI 术语库依然 100% 离线可用；配置 OpenAI 兼容接口后可启用新词解释、上下文精讲与术语校准翻译。
        </p>
      </header>

      <form onSubmit={handleSave} className="space-y-6">
        {/* LLM Settings */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">大模型接口（BYOK）</h2>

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
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    llm: { ...prev.llm, model: e.target.value },
                  }))
                }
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
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  llm: { ...prev.llm, baseUrl: e.target.value },
                }))
              }
              placeholder="https://api.deepseek.com/v1"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>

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
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  llm: { ...prev.llm, apiKey: e.target.value },
                }))
              }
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
              checked={settings.autoRedirectArxivPdf}
              onChange={(e) =>
                setSettings((prev) => ({ ...prev, autoRedirectArxivPdf: e.target.checked }))
              }
              className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>
              <span className="block text-sm font-medium text-slate-800">
                自动接管 arxiv.org/pdf/* 并用内置阅读页打开
              </span>
              <span className="block text-xs text-slate-500">
                默认关闭。关闭时可在原生 PDF 标签页点击插件图标手动打开。
              </span>
            </span>
          </label>
        </section>

        {/* Save bar */}
        <div className="flex items-center justify-between">
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-700 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            保存设置
          </button>

          {savedNotice && (
            <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              {savedNotice}
            </span>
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
    </div>
  );
};
