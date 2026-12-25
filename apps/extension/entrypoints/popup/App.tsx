import React, { useEffect, useState } from 'react';
import { BUILTIN_GLOSSARY, isAiSite, type UserSettings } from '@tsl-in-ai/core';
import { BookOpen, FileText, Power, Settings } from 'lucide-react';
import { browser } from 'wxt/browser';
import { storage } from '../../utils/storage';
import { isAdobeAcrobatWebUrl, resolvePdfSource } from '../../utils/pdfSource';

export const App: React.FC = () => {
  const [hostname, setHostname] = useState('');
  const [tabUrl, setTabUrl] = useState('');
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [masteredCount, setMasteredCount] = useState(0);
  const [cachedCount, setCachedCount] = useState(0);
  const [fileAccessAllowed, setFileAccessAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    Promise.all([
      browser.tabs.query({ active: true, currentWindow: true }),
      storage.getSettings(),
      storage.getMasteredIds(),
      storage.getCachedTerms(),
      Promise.resolve(browser.extension?.isAllowedFileSchemeAccess?.()).catch(() => null),
    ]).then(([tabs, loadedSettings, masteredIds, cachedTerms, allowed]) => {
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
      if (typeof allowed === 'boolean') {
        setFileAccessAllowed(allowed);
      }
    });
  }, []);

  const isLocalFile = tabUrl.toLowerCase().startsWith('file://');
  const localFileName = (() => {
    if (!isLocalFile) return '';
    try {
      const decoded = decodeURIComponent(new URL(tabUrl).pathname);
      return decoded.split('/').filter(Boolean).pop() ?? decoded;
    } catch {
      return tabUrl.split('/').pop() ?? tabUrl;
    }
  })();

  const localFileActive = Boolean(
    settings && settings.enableOnLocalFiles && !settings.siteBlocklist.includes('local-file'),
  );
  const active = isLocalFile
    ? localFileActive
    : settings && hostname
      ? isAiSite(hostname, settings)
      : false;
  const resolvedPdf = resolvePdfSource(tabUrl);
  const isDrivePdf = resolvedPdf?.kind === 'google-drive';
  const isDirectPdf = Boolean(resolvedPdf?.canOpenDirectly);
  const isAdobeNoDrive = isAdobeAcrobatWebUrl(tabUrl) && !isDrivePdf;

  const toggleSite = async () => {
    if (!settings) return;
    if (isLocalFile) {
      const nextBlocklist = settings.siteBlocklist.filter((d) => d !== 'local-file');
      const nextEnable = !localFileActive;
      const updated = await storage.saveSettings({
        ...settings,
        enableOnLocalFiles: nextEnable,
        siteBlocklist: nextBlocklist,
      });
      setSettings(updated);
      return;
    }

    if (!hostname) return;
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

  const openExtensionSettings = async () => {
    await browser.runtime.sendMessage({ type: 'OPEN_EXTENSION_SETTINGS_PAGE' });
    window.close();
  };

  const openOptions = async () => {
    await browser.runtime.openOptionsPage();
    window.close();
  };

  return (
    <div className="p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <BookOpen className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold leading-tight text-slate-900">TSL-in-AI</h1>
            <p className="text-[11px] text-slate-500">AI 文献术语伴读</p>
          </div>
        </div>
        <button
          type="button"
          onClick={openOptions}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer"
          title="打开设置"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>

      {/* Site toggle card */}
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-slate-800">
              {isLocalFile ? `本地文件 · ${localFileName}` : hostname || '非网页标签页'}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {isLocalFile
                ? active
                  ? '本地文件已启用自动术语下划线'
                  : '本地文件高亮已暂停（划选仍可用）'
                : hostname
                  ? active
                    ? '已启用自动术语下划线'
                    : '当前站点保持静默（划选仍可用）'
                  : '可打开内置 PDF 阅读页阅读论文'}
            </p>
          </div>
          {(hostname || isLocalFile) && (
            <button
              type="button"
              onClick={toggleSite}
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                active
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                  : 'bg-slate-100 text-slate-700 border border-slate-200 hover:bg-indigo-50 hover:text-indigo-700'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              {active ? '暂停' : '启用'}
            </button>
          )}
        </div>
      </div>

      {/* Local file access shortcut */}
      {fileAccessAllowed === false && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800 flex items-center justify-between gap-2">
          <span>未开启本地文件（file://）权限，无法自动接管本地 PDF。</span>
          <button
            type="button"
            onClick={openExtensionSettings}
            className="shrink-0 rounded-md border border-amber-300 bg-white px-2 py-1 text-[10px] font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
          >
            去开启
          </button>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <button
          type="button"
          onClick={async () => {
            await browser.tabs.create({
              url: `${browser.runtime.getURL('/options.html')}#glossary`,
            });
            window.close();
          }}
          title="点击浏览全部内置术语"
          className="rounded-lg border border-slate-200 bg-white py-2 transition hover:border-indigo-300 hover:bg-indigo-50/70 cursor-pointer"
        >
          <p className="text-sm font-semibold text-indigo-700">{BUILTIN_GLOSSARY.length}</p>
          <p className="text-[10px] text-slate-500">内置术语</p>
        </button>
        <div className="rounded-lg border border-slate-200 bg-white py-2">
          <p className="text-sm font-semibold text-amber-600">{cachedCount}</p>
          <p className="text-[10px] text-slate-500">AI 缓存</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white py-2">
          <p className="text-sm font-semibold text-emerald-600">{masteredCount}</p>
          <p className="text-[10px] text-slate-500">已掌握</p>
        </div>
      </div>

      {/* Adobe Acrobat Web hint */}
      {isAdobeNoDrive && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
          Adobe Acrobat 网页版限制扩展直接划词。建议回到 Google Drive 预览页一键打开（或右键菜单），或者先下载 PDF 再拖入下方阅读器。
        </div>
      )}

      {/* PDF Viewer CTA */}
      <button
        type="button"
        onClick={openPdfViewer}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-xs font-medium text-white transition hover:bg-indigo-700 cursor-pointer"
      >
        <FileText className="h-4 w-4" />
        {isDrivePdf
          ? '用内置阅读器打开此 Google Drive PDF'
          : isDirectPdf
            ? '用内置阅读器打开此论文'
            : '打开内置 PDF 论文阅读器'}
      </button>

      <p className="text-center text-[10px] text-slate-400">
        不填 API Key 亦可离线使用内置词库 · 站点规则即时生效
      </p>
    </div>
  );
};
