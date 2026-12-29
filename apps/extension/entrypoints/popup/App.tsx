import React, { useEffect, useState } from 'react';
import { BUILTIN_GLOSSARY, isAiSite, type UserSettings } from '@tsl-in-ai/core';
import { MathGlyphFlowBackground } from '@tsl-in-ai/ui';
import { FileText, Power, Settings } from 'lucide-react';
import { browser } from 'wxt/browser';
import { storage } from '../../utils/storage';
import { isAdobeAcrobatWebUrl, resolvePdfSource } from '../../utils/pdfSource';

export const App: React.FC = () => {
  const [hostname, setHostname] = useState('');
  const [tabUrl, setTabUrl] = useState('');
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [masteredCount, setMasteredCount] = useState(0);
  const [cachedCount, setCachedCount] = useState(0);

  useEffect(() => {
    Promise.all([
      browser.tabs.query({ active: true, currentWindow: true }),
      storage.getSettings(),
      storage.getMasteredIds(),
      storage.getCachedTerms(),
    ]).then(([tabs, loadedSettings, masteredIds, cachedTerms]) => {
      const url = tabs[0]?.url ?? '';
      setTabUrl(url);
      try {
        setHostname(new URL(url).hostname);
      } catch {
        setHostname('');
      }
      setSettings(loadedSettings);
      setMasteredCount(masteredIds.length);
      setCachedCount(Object.keys(cachedTerms).length);
    });
  }, []);

  const active = settings && hostname ? isAiSite(hostname, settings) : false;
  const resolvedPdf = resolvePdfSource(tabUrl);
  const isDrivePdf = resolvedPdf?.kind === 'google-drive';
  const isDirectPdf = Boolean(resolvedPdf?.canOpenDirectly);
  const isAdobeNoDrive = isAdobeAcrobatWebUrl(tabUrl) && !isDrivePdf;

  const toggleSite = async () => {
    if (!settings || !hostname) return;
    let nextAllowlist = [...settings.aiSiteAllowlist];
    let nextBlocklist = [...settings.siteBlocklist];

    if (active) {
      if (!nextBlocklist.includes(hostname)) nextBlocklist.push(hostname);
    } else {
      nextBlocklist = nextBlocklist.filter((d) => d !== hostname);
      if (!nextAllowlist.includes(hostname)) nextAllowlist.push(hostname);
    }

    const updated = await storage.saveSettings({
      ...settings,
      aiSiteAllowlist: nextAllowlist,
      siteBlocklist: nextBlocklist,
    });
    setSettings(updated);
  };

  const openPdfViewer = async () => {
    await browser.runtime.sendMessage({
      type: 'OPEN_PDF_VIEWER',
      pdfUrl: isDirectPdf ? tabUrl : undefined,
    });
    window.close();
  };

  const openOptions = async () => {
    await browser.runtime.openOptionsPage();
    window.close();
  };

  return (
    <div className="relative min-h-[260px] overflow-hidden bg-[#f7f8fb] text-slate-900">
      <MathGlyphFlowBackground variant="card" />

      <div className="relative z-10 p-4 space-y-3.5">
        {/* Compact brand header */}
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-gradient-to-tr from-[#2f5bea] via-[#0891b2] to-[#d97706]"
            />
            <div>
              <h1 className="text-[15px] font-bold leading-tight tracking-[-0.02em] text-slate-950">
                TSL-in-AI
              </h1>
              <p className="text-[12px] text-[#526071]">AI 文献术语伴读</p>
            </div>
          </div>
          <button
            type="button"
            onClick={openOptions}
            className="rounded-lg border border-slate-900/[0.08] bg-white/82 p-1.5 text-[#526071] backdrop-blur-sm transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:border-slate-900/[0.15] hover:bg-white hover:text-slate-950 cursor-pointer"
            title="打开设置"
            aria-label="打开设置"
          >
            <Settings className="h-4 w-4" />
          </button>
        </header>

        {/* Site toggle panel */}
        <section className="rounded-2xl border border-slate-900/[0.08] bg-white/82 p-3.5 shadow-[0_6px_20px_-12px_rgba(15,23,42,0.12)] backdrop-blur-md">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold text-slate-950">
                {hostname || '非网页标签页'}
              </p>
              <p className="mt-0.5 text-[12px] text-[#526071]">
                {hostname
                  ? active
                    ? '已启用自动术语下划线'
                    : '当前站点保持静默（划选仍可用）'
                  : '可打开内置 PDF 阅读页阅读论文'}
              </p>
            </div>
            {hostname && (
              <button
                type="button"
                onClick={toggleSite}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none cursor-pointer ${
                  active
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'border-slate-900/[0.1] bg-white/90 text-slate-700 hover:border-[#2f5bea]/35 hover:text-[#2f5bea]'
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                {active ? '暂停' : '启用'}
              </button>
            )}
          </div>
        </section>

        {/* Single hairline-divided stats container */}
        <section className="grid grid-cols-3 divide-x divide-slate-900/[0.07] overflow-hidden rounded-2xl border border-slate-900/[0.08] bg-white/82 text-center shadow-[0_6px_20px_-12px_rgba(15,23,42,0.1)] backdrop-blur-md">
          <button
            type="button"
            onClick={async () => {
              await browser.tabs.create({
                url: `${browser.runtime.getURL('/options.html')}#glossary`,
              });
              window.close();
            }}
            title="点击浏览全部内置术语"
            className="py-2.5 transition-colors duration-[160ms] hover:bg-[#2f5bea]/[0.05] cursor-pointer"
          >
            <p className="text-[15px] font-semibold tabular-nums text-[#2f5bea]">
              {BUILTIN_GLOSSARY.length}
            </p>
            <p className="mt-0.5 text-[12px] text-[#526071]">内置术语</p>
          </button>
          <div className="py-2.5">
            <p className="text-[15px] font-semibold tabular-nums text-amber-700">{cachedCount}</p>
            <p className="mt-0.5 text-[12px] text-[#526071]">AI 缓存</p>
          </div>
          <div className="py-2.5">
            <p className="text-[15px] font-semibold tabular-nums text-teal-700">{masteredCount}</p>
            <p className="mt-0.5 text-[12px] text-[#526071]">已掌握</p>
          </div>
        </section>

        {/* Adobe Acrobat Web hint */}
        {isAdobeNoDrive && (
          <div className="rounded-r-xl border-l-2 border-amber-500 bg-white/88 px-3 py-2 text-[12px] leading-relaxed text-amber-900 backdrop-blur-sm">
            Adobe Acrobat 网页版限制扩展直接划词。建议回到 Google Drive 预览页一键打开（或右键菜单），或者先下载 PDF 再拖入下方阅读器。
          </div>
        )}

        {/* PDF Viewer CTA */}
        <button
          type="button"
          onClick={openPdfViewer}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2f5bea] px-3 py-2.5 text-[13px] font-medium text-white shadow-sm transition-[background-color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] active:scale-[0.99] cursor-pointer"
        >
          <FileText className="h-4 w-4" />
          {isDrivePdf
            ? '用内置阅读器打开此 Google Drive PDF'
            : isDirectPdf
              ? '用内置阅读器打开此论文'
              : '打开内置 PDF 论文阅读器'}
        </button>

        <p className="text-center text-[12px] text-[#526071]">
          不填 API Key 亦可离线使用内置词库 · 站点规则即时生效
        </p>
      </div>
    </div>
  );
};
