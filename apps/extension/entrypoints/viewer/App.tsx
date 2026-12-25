import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  BUILTIN_GLOSSARY,
  DEFAULT_USER_SETTINGS,
  DIFFICULTY_LABELS,
  METRIC_DIRECTION_LABELS,
  TERM_DOMAIN_LABELS,
  TermMatcher,
  type TermEntry,
  type UserSettings,
} from '@tsl-in-ai/core';
import {
  ChevronLeft,
  ChevronRight,
  FileUp,
  Highlighter,
  Link2,
  List,
  Settings,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { browser, type Browser } from 'wxt/browser';
import {
  ReadingOverlay,
  type ExternalInspectRequest,
} from '../../components/ReadingOverlay';
import type { ExtensionStatePayload, MessageResponse } from '../../utils/messaging';
import {
  PDF_TERM_MARK_CLASS,
  annotatePdfTextLayer,
  cleanPdfSelectedText,
  clearPdfAnnotations,
  extractPdfContextSentence,
  normalizePdfInput,
  setPdfMatchGroupHover,
  unmarkPdfTermId,
} from '../../utils/pdfTextAnnotator';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function isCancelError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'RenderingCancelledException' || name === 'AbortException';
}

function mergeEntries(cachedTerms: Record<string, TermEntry>): Map<string, TermEntry> {
  const map = new Map<string, TermEntry>();
  for (const item of [...BUILTIN_GLOSSARY, ...Object.values(cachedTerms)]) {
    map.set(item.id, item);
  }
  return map;
}

const MIN_SCALE = 0.8;
const MAX_SCALE = 2.4;
const SCALE_STEP = 0.2;

export const App: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const pageContainerRef = useRef<HTMLDivElement | null>(null);
  const pageFullTextRef = useRef('');

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.4);
  const [sourceLabel, setSourceLabel] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [masteredIds, setMasteredIds] = useState<string[]>([]);
  const [cachedTerms, setCachedTerms] = useState<Record<string, TermEntry>>({});

  const [highlightEnabled, setHighlightEnabled] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pageTerms, setPageTerms] = useState<TermEntry[]>([]);
  const [textLayerVersion, setTextLayerVersion] = useState(0);
  const [inspectReq, setInspectReq] = useState<ExternalInspectRequest | null>(null);

  const entriesMap = useMemo(() => mergeEntries(cachedTerms), [cachedTerms]);
  const fullMatcher = useMemo(
    () => new TermMatcher(Array.from(entriesMap.values())),
    [entriesMap],
  );
  const annotationMatcher = useMemo(
    () => new TermMatcher(Array.from(entriesMap.values()), masteredIds),
    [entriesMap, masteredIds],
  );

  // Load extension state on mount and stay synced live with storage changes.
  useEffect(() => {
    (browser.runtime.sendMessage({ type: 'GET_STATE' }) as Promise<MessageResponse<ExtensionStatePayload>>)
      .then((res) => {
        if (res?.ok && res.data) {
          setSettings(res.data.settings);
          setMasteredIds(res.data.masteredIds);
          setCachedTerms(res.data.cachedTerms);
        }
      })
      .catch(() => {
        // Ignore if opened outside normal extension messaging context.
      });

    const handleStorageChange = (
      changes: Record<string, Browser.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;
      if (changes.tsl_settings?.newValue) {
        setSettings(changes.tsl_settings.newValue as UserSettings);
      }
      if (changes.tsl_mastered_ids) {
        const next = changes.tsl_mastered_ids.newValue;
        setMasteredIds(Array.isArray(next) ? next.map(String) : []);
      }
      if (changes.tsl_cached_terms) {
        const next = changes.tsl_cached_terms.newValue;
        if (next && typeof next === 'object' && !Array.isArray(next)) {
          setCachedTerms(next as Record<string, TermEntry>);
        } else {
          setCachedTerms({});
        }
      }
    };

    browser.storage.onChanged.addListener(handleStorageChange);
    return () => browser.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  const loadPdfFromSource = useCallback(
    async (src: string | { data: ArrayBuffer }, label: string) => {
      setError('');
      setLoading(true);
      setPageTerms([]);
      pageFullTextRef.current = '';
      try {
        const doc = await pdfjsLib.getDocument(
          typeof src === 'string' ? { url: src } : src,
        ).promise;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNum(1);
        setPageInput('1');
        setSourceLabel(label);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'PDF 加载失败，请检查链接或文件是否有效。');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fileParam = params.get('file');
    if (fileParam) {
      const normalized = normalizePdfInput(fileParam);
      setUrlInput(normalized);
      loadPdfFromSource(normalized, normalized);
    }
  }, [loadPdfFromSource]);

  useEffect(() => {
    setPageInput(String(pageNum));
  }, [pageNum]);

  // Keyboard page navigation (ArrowLeft / ArrowRight when not typing in an input).
  useEffect(() => {
    if (!numPages) return;
    const handleKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.key === 'ArrowLeft') {
        setPageNum((p) => Math.max(1, p - 1));
      } else if (ev.key === 'ArrowRight') {
        setPageNum((p) => Math.min(numPages, p + 1));
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [numPages]);

  // Render HiDPI canvas + aligned PDF.js v6 TextLayer.
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current || !textLayerRef.current || !pageContainerRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayer: pdfjsLib.TextLayer | null = null;

    const run = async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled || !canvasRef.current || !textLayerRef.current || !pageContainerRef.current) {
          return;
        }

        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const wrapper = pageContainerRef.current;
        wrapper.style.width = `${Math.floor(viewport.width)}px`;
        wrapper.style.height = `${Math.floor(viewport.height)}px`;
        wrapper.style.setProperty('--total-scale-factor', String(viewport.scale));

        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const textLayerEl = textLayerRef.current;
        textLayerEl.innerHTML = '';

        const canvasPromise = (() => {
          renderTask = page.render({
            canvas,
            canvasContext: ctx,
            viewport,
            transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
          });
          return renderTask.promise;
        })();

        const textPromise = (async () => {
          const textContent = await page.getTextContent();
          if (cancelled) return;
          textLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textLayerEl,
            viewport,
          });
          await textLayer.render();
        })();

        await Promise.all([canvasPromise, textPromise]);
        if (!cancelled) {
          setTextLayerVersion((v) => v + 1);
        }
      } catch (err) {
        if (!isCancelError(err) && !cancelled) {
          setError(err instanceof Error ? err.message : 'PDF 页面渲染失败。');
        }
      }
    };

    run();

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [pdfDoc, pageNum, scale]);

  // Re-annotate TextLayer without re-rendering canvas when highlight toggle, masteredIds, or cache changes.
  useEffect(() => {
    const textLayerEl = textLayerRef.current;
    if (!textLayerEl || textLayerVersion === 0) return;

    if (!highlightEnabled) {
      clearPdfAnnotations(textLayerEl);
      setPageTerms([]);
      return;
    }

    const result = annotatePdfTextLayer(textLayerEl, annotationMatcher, {
      firstOccurrenceOnly: settings.firstOccurrenceOnly,
      groupPrefix: `p${pageNum}`,
    });
    pageFullTextRef.current = result.fullText;
    setPageTerms(result.uniqueTerms);
  }, [highlightEnabled, annotationMatcher, settings.firstOccurrenceOnly, pageNum, textLayerVersion]);

  const handleOpenUrl = (ev: React.FormEvent) => {
    ev.preventDefault();
    const normalized = normalizePdfInput(urlInput);
    if (!normalized) return;
    setUrlInput(normalized);
    loadPdfFromSource(normalized, normalized);
  };

  const handleJumpPage = (ev: React.FormEvent) => {
    ev.preventDefault();
    const target = parseInt(pageInput, 10);
    if (!Number.isNaN(target) && numPages > 0) {
      setPageNum(Math.max(1, Math.min(numPages, target)));
    } else {
      setPageInput(String(pageNum));
    }
  };

  const handleFile = async (file: File) => {
    const buffer = await file.arrayBuffer();
    loadPdfFromSource({ data: buffer }, file.name);
  };

  const handleDrop = (ev: React.DragEvent) => {
    ev.preventDefault();
    const file = ev.dataTransfer.files?.[0];
    if (file && file.type === 'application/pdf') {
      handleFile(file);
    }
  };

  const handleMarkMastered = useCallback(async (id: string) => {
    if (textLayerRef.current) {
      unmarkPdfTermId(textLayerRef.current, id);
    }
    setMasteredIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setPageTerms((prev) => prev.filter((t) => t.id !== id));
    await browser.runtime.sendMessage({ type: 'MARK_MASTERED', id });
  }, []);

  const handleTermCached = useCallback((entry: TermEntry) => {
    setCachedTerms((prev) => ({ ...prev, [entry.id]: entry }));
  }, []);

  const handleHoverTermElement = useCallback((el: HTMLElement | null) => {
    if (!textLayerRef.current) return;
    setPdfMatchGroupHover(textLayerRef.current, el?.dataset.matchGroup ?? null);
  }, []);

  const handleExtractContext = useCallback((el: HTMLElement) => {
    const matched = el.dataset.matchedText || el.textContent || '';
    return extractPdfContextSentence(pageFullTextRef.current, matched);
  }, []);

  const handleInspectDrawerTerm = (entry: TermEntry, ev: React.MouseEvent<HTMLButtonElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    setInspectReq({
      entry,
      anchorRect: {
        left: Math.max(16, r.left - 376),
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      },
      contextSentence: extractPdfContextSentence(pageFullTextRef.current, entry.term),
      nonce: Date.now(),
    });
  };

  return (
    <div
      className="flex min-h-screen flex-col"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {/* Top toolbar */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-white px-4 py-2 shadow-sm">
        <div className="flex items-center gap-2 shrink-0">
          <span className="rounded-lg bg-indigo-600 px-2 py-1 text-xs font-semibold text-white">
            TSL-in-AI
          </span>
          <span className="hidden sm:inline text-sm font-medium text-slate-700">论文阅读器</span>
        </div>

        <form onSubmit={handleOpenUrl} className="flex flex-1 min-w-[240px] max-w-lg items-center gap-1.5">
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="arXiv ID（如 2305.13245）或 PDF 链接"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 cursor-pointer shrink-0"
          >
            打开
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0">
            <FileUp className="h-3.5 w-3.5" />
            本地 PDF
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
              }}
            />
          </label>
        </form>

        {/* Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {numPages > 0 && (
            <>
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 text-xs text-slate-700">
                <button
                  type="button"
                  disabled={pageNum <= 1}
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  className="rounded p-1 hover:bg-white disabled:opacity-40 cursor-pointer"
                  aria-label="上一页"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <form onSubmit={handleJumpPage} className="inline-flex items-center gap-1">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={pageInput}
                    onChange={(e) => setPageInput(e.target.value)}
                    className="w-9 rounded border border-slate-200 bg-white px-1 py-0.5 text-center text-xs focus:border-indigo-500 focus:outline-none"
                    aria-label="跳转页码"
                  />
                  <span className="text-slate-400">/ {numPages}</span>
                </form>
                <button
                  type="button"
                  disabled={pageNum >= numPages}
                  onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
                  className="rounded p-1 hover:bg-white disabled:opacity-40 cursor-pointer"
                  aria-label="下一页"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 text-xs text-slate-700">
                <button
                  type="button"
                  disabled={scale <= MIN_SCALE}
                  onClick={() => setScale((s) => Math.max(MIN_SCALE, Number((s - SCALE_STEP).toFixed(2))))}
                  className="rounded p-1 hover:bg-white disabled:opacity-40 cursor-pointer"
                  aria-label="缩小"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-10 text-center text-[11px]">{Math.round(scale * 100)}%</span>
                <button
                  type="button"
                  disabled={scale >= MAX_SCALE}
                  onClick={() => setScale((s) => Math.min(MAX_SCALE, Number((s + SCALE_STEP).toFixed(2))))}
                  className="rounded p-1 hover:bg-white disabled:opacity-40 cursor-pointer"
                  aria-label="放大"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setHighlightEnabled((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  highlightEnabled
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                title="开关当前页 AI 术语虚线下划线"
              >
                <Highlighter className="h-3.5 w-3.5" />
                术语高亮
              </button>

              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  drawerOpen
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                本页术语 ({pageTerms.length})
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => browser.runtime.openOptionsPage()}
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
            title="打开设置"
            aria-label="打开设置"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main layout */}
      <div className="relative flex flex-1">
        <main className="flex flex-1 flex-col items-center overflow-auto p-6">
          {error && (
            <div className="mb-4 max-w-xl rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
              {error}
            </div>
          )}

          {loading && <p className="mt-16 text-sm text-slate-500">正在加载论文…</p>}

          {!pdfDoc && !loading && (
            <div className="mt-10 flex max-w-lg flex-col items-center rounded-2xl border-2 border-dashed border-slate-300 bg-white px-10 py-14 text-center">
              <FileUp className="h-10 w-10 text-indigo-500" />
              <h2 className="mt-4 text-base font-semibold text-slate-800">
                拖入本地 PDF，或粘贴 arXiv ID / 链接
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                已完整接入 PDF.js 文本层跨词组术语高亮、悬停精讲卡片、Alt+悬停与流式划句术语校准翻译（零外部 CDN）。
              </p>
            </div>
          )}

          {pdfDoc && (
            <div className="space-y-2">
              {sourceLabel && (
                <p className="mx-auto max-w-4xl truncate text-center text-[11px] text-slate-500">
                  {sourceLabel}
                </p>
              )}
              <div
                ref={pageContainerRef}
                className="pdf-page-wrapper mx-auto rounded-lg bg-white shadow-lg"
              >
                <canvas ref={canvasRef} className="block rounded-lg" />
                <div ref={textLayerRef} className="textLayer" />
              </div>
            </div>
          )}
        </main>

        {/* Right collapsible drawer: current-page AI terms */}
        {pdfDoc && drawerOpen && (
          <aside
            data-tsl-drawer="true"
            className="sticky top-[53px] flex h-[calc(100vh-53px)] w-[300px] shrink-0 flex-col border-l border-slate-200 bg-white shadow-sm"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  第 {pageNum} 页 AI 术语
                </h2>
                <p className="text-[11px] text-slate-500">
                  共识别 {pageTerms.length} 个未掌握术语 · 点击查看精讲
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
                aria-label="收起侧栏"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {pageTerms.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">
                  {highlightEnabled ? '本页暂无匹配的未掌握术语' : '术语高亮已关闭'}
                </p>
              ) : (
                pageTerms.map((term) => (
                  <button
                    key={term.id}
                    type="button"
                    onClick={(ev) => handleInspectDrawerTerm(term, ev)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-slate-900">
                        {term.zhName}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {term.metricDirection && (
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                              term.metricDirection === 'higher'
                                ? 'border-teal-200 bg-teal-50 text-teal-700'
                                : 'border-amber-200 bg-amber-50 text-amber-700'
                            }`}
                          >
                            {METRIC_DIRECTION_LABELS[term.metricDirection]}
                          </span>
                        )}
                        <span className="rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600">
                          {DIFFICULTY_LABELS[term.difficulty]}
                        </span>
                      </div>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">
                      {term.term} · {TERM_DOMAIN_LABELS[term.domain]}
                    </p>
                  </button>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Shared hover/selection/streaming overlay */}
      <ReadingOverlay
        entriesMap={entriesMap}
        fullMatcher={fullMatcher}
        hoverDelayMs={settings.hoverDelayMs}
        termSelector={`.${PDF_TERM_MARK_CLASS}`}
        preprocessSelection={cleanPdfSelectedText}
        extractContextForElement={handleExtractContext}
        onHoverTermElement={handleHoverTermElement}
        onMarkMastered={handleMarkMastered}
        onTermCached={handleTermCached}
        externalInspectRequest={inspectReq}
      />
    </div>
  );
};
