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
  ExternalLink,
  FileUp,
  Highlighter,
  Link2,
  List,
  Maximize2,
  Rows3,
  Settings,
  Square,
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
  PdfLoadError,
  fetchPdfDocumentBytes,
  resolvePdfSource,
  type PdfLoadErrorCode,
} from '../../utils/pdfSource';
import {
  PDF_TERM_MARK_CLASS,
  annotatePdfTextLayer,
  cleanPdfSelectedText,
  clearPdfAnnotations,
  extractPdfContextSentence,
  setPdfMatchGroupHover,
  unmarkPdfTermId,
} from '../../utils/pdfTextAnnotator';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ViewMode = 'continuous' | 'single';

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

function clampScale(next: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, Number(next.toFixed(2))));
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

const MIN_SCALE = 0.6;
const MAX_SCALE = 2.6;
const SCALE_STEP = 0.2;

interface PdfPageViewProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  basePageSize: { width: number; height: number };
  forceRender: boolean;
  highlightEnabled: boolean;
  annotationMatcher: TermMatcher;
  firstOccurrenceOnly: boolean;
  onPageAnnotated: (pageNumber: number, fullText: string, uniqueTerms: TermEntry[]) => void;
  onRenderError: (message: string) => void;
  registerPageEl: (pageNumber: number, el: HTMLDivElement | null) => void;
}

const PdfPageView: React.FC<PdfPageViewProps> = ({
  pdfDoc,
  pageNumber,
  scale,
  basePageSize,
  forceRender,
  highlightEnabled,
  annotationMatcher,
  firstOccurrenceOnly,
  onPageAnnotated,
  onRenderError,
  registerPageEl,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);

  const [inRange, setInRange] = useState(forceRender);
  const [renderedSize, setRenderedSize] = useState<{ width: number; height: number } | null>(null);
  const [textLayerVersion, setTextLayerVersion] = useState(0);

  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      wrapperRef.current = el;
      registerPageEl(pageNumber, el);
    },
    [pageNumber, registerPageEl],
  );

  useEffect(() => {
    if (forceRender) {
      setInRange(true);
      return;
    }
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInRange(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInRange(entry.isIntersecting);
        }
      },
      { rootMargin: '600px 0px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [forceRender]);

  // Render HiDPI canvas + PDF.js v6 TextLayer when near the viewport; free memory when far away.
  useEffect(() => {
    const canvas = canvasRef.current;
    const textLayerEl = textLayerRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !textLayerEl || !wrapper) return;

    if (!inRange) {
      canvas.width = 0;
      canvas.height = 0;
      textLayerEl.innerHTML = '';
      setTextLayerVersion(0);
      return;
    }

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayer: pdfjsLib.TextLayer | null = null;

    const run = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled || !canvasRef.current || !textLayerRef.current || !wrapperRef.current) return;

        const viewport = page.getViewport({ scale });
        const width = Math.floor(viewport.width);
        const height = Math.floor(viewport.height);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        setRenderedSize((prev) =>
          prev && prev.width === width && prev.height === height ? prev : { width, height },
        );

        const targetWrapper = wrapperRef.current;
        targetWrapper.style.setProperty('--total-scale-factor', String(viewport.scale));

        const targetCanvas = canvasRef.current;
        const ctx = targetCanvas.getContext('2d');
        if (!ctx) return;

        targetCanvas.width = Math.floor(viewport.width * dpr);
        targetCanvas.height = Math.floor(viewport.height * dpr);
        targetCanvas.style.width = `${width}px`;
        targetCanvas.style.height = `${height}px`;

        const targetTextLayer = textLayerRef.current;
        targetTextLayer.innerHTML = '';

        const canvasPromise = (() => {
          renderTask = page.render({
            canvas: targetCanvas,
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
            container: targetTextLayer,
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
          onRenderError(err instanceof Error ? err.message : `第 ${pageNumber} 页渲染失败。`);
        }
      }
    };

    run();

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [pdfDoc, pageNumber, scale, inRange, onRenderError]);

  // Re-annotate TextLayer without re-rendering canvas when highlight settings or cache change.
  useEffect(() => {
    const textLayerEl = textLayerRef.current;
    if (!textLayerEl || !inRange || textLayerVersion === 0) return;

    if (!highlightEnabled) {
      clearPdfAnnotations(textLayerEl);
      onPageAnnotated(pageNumber, textLayerEl.textContent ?? '', []);
      return;
    }

    const result = annotatePdfTextLayer(textLayerEl, annotationMatcher, {
      firstOccurrenceOnly,
      groupPrefix: `p${pageNumber}`,
    });
    onPageAnnotated(pageNumber, result.fullText, result.uniqueTerms);
  }, [
    highlightEnabled,
    annotationMatcher,
    firstOccurrenceOnly,
    pageNumber,
    inRange,
    textLayerVersion,
    onPageAnnotated,
  ]);

  const width = renderedSize?.width ?? Math.floor(basePageSize.width * scale);
  const height = renderedSize?.height ?? Math.floor(basePageSize.height * scale);

  return (
    <div
      ref={setRefs}
      data-page-number={pageNumber}
      style={{ width: `${width}px`, height: `${height}px` }}
      className="pdf-page-wrapper mx-auto rounded-lg bg-white shadow-lg"
    >
      <canvas ref={canvasRef} className="block rounded-lg" />
      <div ref={textLayerRef} className="textLayer" />
      {!inRange && (
        <div className="pointer-events-none flex h-full w-full items-center justify-center text-xs text-slate-300">
          第 {pageNumber} 页
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => {
  const mainRef = useRef<HTMLElement | null>(null);
  const pagesContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const pageFullTextsRef = useRef<Map<number, string>>(new Map());
  const pageTermsMapRef = useRef<Map<number, TermEntry[]>>(new Map());
  const suppressActiveObserverUntilRef = useRef(0);
  const dragDepthRef = useRef(0);

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [basePageSize, setBasePageSize] = useState({ width: 595, height: 842 });
  const [pageNum, setPageNum] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.4);
  const [viewMode, setViewMode] = useState<ViewMode>('continuous');
  const [sourceLabel, setSourceLabel] = useState('');
  const [activeSourceUrl, setActiveSourceUrl] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState<PdfLoadErrorCode | null>(null);
  const [fileAccessAllowed, setFileAccessAllowed] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [masteredIds, setMasteredIds] = useState<string[]>([]);
  const [cachedTerms, setCachedTerms] = useState<Record<string, TermEntry>>({});

  const [highlightEnabled, setHighlightEnabled] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pageTerms, setPageTerms] = useState<TermEntry[]>([]);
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

  const pageNumRef = useRef(pageNum);
  pageNumRef.current = pageNum;

  const registerPageEl = useCallback((p: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElsRef.current.set(p, el);
    } else {
      pageElsRef.current.delete(p);
    }
  }, []);

  const handlePageAnnotated = useCallback(
    (p: number, fullText: string, uniqueTerms: TermEntry[]) => {
      pageFullTextsRef.current.set(p, fullText);
      pageTermsMapRef.current.set(p, uniqueTerms);
      if (p === pageNumRef.current) {
        setPageTerms(uniqueTerms);
      }
    },
    [],
  );

  const handleRenderError = useCallback((message: string) => {
    setError(message);
  }, []);

  const scrollToPage = useCallback((target: number, smooth = true) => {
    const clamped = Math.max(1, Math.min(numPages || 1, target));
    setPageNum(clamped);
    setPageTerms(pageTermsMapRef.current.get(clamped) ?? []);

    if (viewMode === 'continuous') {
      const el = pageElsRef.current.get(clamped);
      if (el) {
        suppressActiveObserverUntilRef.current = Date.now() + 700;
        el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
      }
    }
  }, [numPages, viewMode]);

  const handleFitWidth = useCallback(() => {
    const containerWidth = mainRef.current?.clientWidth ?? window.innerWidth;
    const available = Math.max(320, containerWidth - (drawerOpen ? 48 : 64));
    setScale(clampScale(available / basePageSize.width));
  }, [basePageSize.width, drawerOpen]);

  const handleOpenNativePdf = useCallback(async () => {
    if (!activeSourceUrl) return;
    await browser.runtime.sendMessage({ type: 'OPEN_NATIVE_PDF', url: activeSourceUrl });
  }, [activeSourceUrl]);

  const handleOpenExtensionSettings = useCallback(async () => {
    await browser.runtime.sendMessage({ type: 'OPEN_EXTENSION_SETTINGS_PAGE' });
  }, []);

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

    Promise.resolve(browser.extension?.isAllowedFileSchemeAccess?.())
      .then((allowed) => {
        if (typeof allowed === 'boolean') setFileAccessAllowed(allowed);
      })
      .catch(() => undefined);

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
      setErrorCode(null);
      setLoading(true);
      setPageTerms([]);
      pageFullTextsRef.current.clear();
      pageTermsMapRef.current.clear();
      pageElsRef.current.clear();
      try {
        let doc: pdfjsLib.PDFDocumentProxy;
        let resolvedLabel = label;
        let nextActiveUrl: string | null = null;

        if (typeof src === 'string') {
          const resolved = resolvePdfSource(src);
          if (!resolved) {
            throw new Error('请输入有效的 arXiv ID、Google Drive 链接、本地 file:// 或 PDF 网址。');
          }
          resolvedLabel = resolved.displayLabel;
          nextActiveUrl =
            resolved.kind === 'google-drive' ? resolved.originalInput : resolved.url;

          try {
            const fetched = await fetchPdfDocumentBytes(resolved);
            if (fetched.filename) {
              resolvedLabel = fetched.filename;
            }
            doc = await pdfjsLib.getDocument({ data: fetched.data }).promise;
          } catch (fetchErr) {
            if (
              resolved.kind === 'direct-url' &&
              fetchErr instanceof PdfLoadError &&
              fetchErr.code === 'NETWORK_ERROR'
            ) {
              doc = await pdfjsLib.getDocument({ url: resolved.url }).promise;
            } else {
              throw fetchErr;
            }
          }
        } else {
          doc = await pdfjsLib.getDocument(src).promise;
        }

        const firstPage = await doc.getPage(1);
        const vp1 = firstPage.getViewport({ scale: 1 });
        setBasePageSize({ width: vp1.width, height: vp1.height });
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNum(1);
        setPageInput('1');
        setSourceLabel(resolvedLabel);
        setActiveSourceUrl(nextActiveUrl);
      } catch (err) {
        setPdfDoc(null);
        setNumPages(0);
        setActiveSourceUrl(typeof src === 'string' ? src : null);
        setErrorCode(err instanceof PdfLoadError ? err.code : null);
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
      setUrlInput(fileParam);
      loadPdfFromSource(fileParam, fileParam);
    }
  }, [loadPdfFromSource]);

  useEffect(() => {
    setPageInput(String(pageNum));
    setPageTerms(pageTermsMapRef.current.get(pageNum) ?? []);
  }, [pageNum]);

  // Track the most visible page while scrolling in continuous mode.
  useEffect(() => {
    if (!pdfDoc || viewMode !== 'continuous' || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < suppressActiveObserverUntilRef.current) return;
        for (const entry of entries) {
          const num = Number((entry.target as HTMLElement).dataset.pageNumber);
          if (!Number.isFinite(num) || num <= 0) continue;
          ratios.set(num, entry.isIntersecting ? entry.intersectionRatio : 0);
        }

        let bestPage = pageNumRef.current;
        let bestRatio = -1;
        for (const [p, ratio] of ratios.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = p;
          }
        }
        if (bestRatio > 0 && bestPage !== pageNumRef.current) {
          setPageNum(bestPage);
        }
      },
      {
        rootMargin: '-10% 0px -45% 0px',
        threshold: [0, 0.25, 0.5, 0.75, 1],
      },
    );

    for (const el of pageElsRef.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [pdfDoc, numPages, viewMode, scale]);

  // Keyboard shortcuts: ArrowLeft / ArrowRight for pages, + / - / 0 for zoom & fit-width.
  useEffect(() => {
    if (!numPages) return;
    const handleKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

      if (ev.key === 'ArrowLeft') {
        scrollToPage(pageNumRef.current - 1);
      } else if (ev.key === 'ArrowRight') {
        scrollToPage(pageNumRef.current + 1);
      } else if (ev.key === '+' || ev.key === '=') {
        ev.preventDefault();
        setScale((s) => clampScale(s + SCALE_STEP));
      } else if (ev.key === '-') {
        ev.preventDefault();
        setScale((s) => clampScale(s - SCALE_STEP));
      } else if (ev.key === '0') {
        ev.preventDefault();
        handleFitWidth();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [numPages, scrollToPage, handleFitWidth]);

  const handleOpenUrl = (ev: React.FormEvent) => {
    ev.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    loadPdfFromSource(trimmed, trimmed);
  };

  const handleJumpPage = (ev: React.FormEvent) => {
    ev.preventDefault();
    const target = parseInt(pageInput, 10);
    if (!Number.isNaN(target) && numPages > 0) {
      scrollToPage(target);
    } else {
      setPageInput(String(pageNum));
    }
  };

  const handleFile = async (file: File) => {
    const buffer = await file.arrayBuffer();
    loadPdfFromSource({ data: buffer }, file.name);
  };

  const handleDragEnter = (ev: React.DragEvent) => {
    if (!ev.dataTransfer.types.includes('Files')) return;
    ev.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleDragLeave = (ev: React.DragEvent) => {
    ev.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (ev: React.DragEvent) => {
    ev.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const file = ev.dataTransfer.files?.[0];
    if (file && isPdfFile(file)) {
      handleFile(file);
    } else if (file) {
      setError('请拖入扩展名为 .pdf 的论文文件。');
    }
  };

  const handleMarkMastered = useCallback(async (id: string) => {
    if (pagesContainerRef.current) {
      unmarkPdfTermId(pagesContainerRef.current, id);
    }
    setMasteredIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    for (const [p, list] of pageTermsMapRef.current.entries()) {
      pageTermsMapRef.current.set(
        p,
        list.filter((t) => t.id !== id),
      );
    }
    setPageTerms((prev) => prev.filter((t) => t.id !== id));
    await browser.runtime.sendMessage({ type: 'MARK_MASTERED', id });
  }, []);

  const handleTermCached = useCallback((entry: TermEntry) => {
    setCachedTerms((prev) => ({ ...prev, [entry.id]: entry }));
  }, []);

  const handleHoverTermElement = useCallback((el: HTMLElement | null) => {
    if (!pagesContainerRef.current) return;
    setPdfMatchGroupHover(pagesContainerRef.current, el?.dataset.matchGroup ?? null);
  }, []);

  const handleExtractContext = useCallback((el: HTMLElement) => {
    const matched = el.dataset.matchedText || el.textContent || '';
    const pageEl = el.closest('[data-page-number]');
    const num = pageEl ? Number(pageEl.getAttribute('data-page-number')) : pageNumRef.current;
    const text = pageFullTextsRef.current.get(num) ?? '';
    return extractPdfContextSentence(text, matched);
  }, []);

  const handleInspectDrawerTerm = (entry: TermEntry, ev: React.MouseEvent<HTMLButtonElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const text = pageFullTextsRef.current.get(pageNum) ?? '';
    setInspectReq({
      entry,
      anchorRect: {
        left: Math.max(16, r.left - 376),
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      },
      contextSentence: extractPdfContextSentence(text, entry.term),
      nonce: Date.now(),
    });
  };

  const pageNumbers = useMemo(
    () => (viewMode === 'single' ? [pageNum] : Array.from({ length: numPages }, (_, i) => i + 1)),
    [viewMode, pageNum, numPages],
  );

  return (
    <div
      className="relative flex min-h-screen flex-col"
      onDragEnter={handleDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Full-window drag-and-drop overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-indigo-900/20 backdrop-blur-[1px]">
          <div className="rounded-2xl border-2 border-dashed border-indigo-500 bg-white/95 px-10 py-8 text-center shadow-2xl">
            <FileUp className="mx-auto h-10 w-10 text-indigo-600" />
            <p className="mt-3 text-sm font-semibold text-indigo-900">松开即可打开本地 PDF 论文</p>
          </div>
        </div>
      )}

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
              placeholder="arXiv ID、Google Drive 链接或 PDF 链接"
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
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
                e.target.value = '';
              }}
            />
          </label>
        </form>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {numPages > 0 && (
            <>
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 text-xs text-slate-700">
                <button
                  type="button"
                  disabled={pageNum <= 1}
                  onClick={() => scrollToPage(pageNum - 1)}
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
                  onClick={() => scrollToPage(pageNum + 1)}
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
                  onClick={() => setScale((s) => clampScale(s - SCALE_STEP))}
                  className="rounded p-1 hover:bg-white disabled:opacity-40 cursor-pointer"
                  aria-label="缩小"
                  title="缩小（快捷键 -）"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-10 text-center text-[11px]">{Math.round(scale * 100)}%</span>
                <button
                  type="button"
                  disabled={scale >= MAX_SCALE}
                  onClick={() => setScale((s) => clampScale(s + SCALE_STEP))}
                  className="rounded p-1 hover:bg-white disabled:opacity-40 cursor-pointer"
                  aria-label="放大"
                  title="放大（快捷键 +）"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleFitWidth}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-[11px] font-medium hover:bg-white cursor-pointer"
                  title="适应窗口宽度（快捷键 0）"
                >
                  <Maximize2 className="h-3 w-3" />
                  适宽
                </button>
              </div>

              <button
                type="button"
                onClick={() => setViewMode((m) => (m === 'continuous' ? 'single' : 'continuous'))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                title={viewMode === 'continuous' ? '切换为单页翻页模式' : '切换为连续滚动阅读模式'}
              >
                {viewMode === 'continuous' ? (
                  <>
                    <Rows3 className="h-3.5 w-3.5 text-indigo-600" />
                    连续滚动
                  </>
                ) : (
                  <>
                    <Square className="h-3.5 w-3.5 text-slate-500" />
                    单页模式
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setHighlightEnabled((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  highlightEnabled
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                title="开关 AI 术语虚线下划线"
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

              {activeSourceUrl && (
                <button
                  type="button"
                  onClick={handleOpenNativePdf}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  title="切回 Chrome 原生 PDF 阅读器打开当前文档"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  原生打开
                </button>
              )}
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
        <main ref={mainRef} className="flex flex-1 flex-col items-center overflow-auto p-6">
          {error && (
            <div className="mb-4 flex max-w-2xl flex-col gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs leading-relaxed text-rose-700 sm:flex-row sm:items-center sm:justify-between">
              <span>{error}</span>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {errorCode === 'FILE_ACCESS_REQUIRED' && (
                  <button
                    type="button"
                    onClick={handleOpenExtensionSettings}
                    className="inline-flex items-center justify-center rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                  >
                    去开启本地文件权限
                  </button>
                )}
                <label className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100">
                  <FileUp className="h-3.5 w-3.5" />
                  选择本地 PDF
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleFile(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>
          )}

          {loading && <p className="mt-16 text-sm text-slate-500">正在加载论文…</p>}

          {!pdfDoc && !loading && (
            <div className="mt-10 flex max-w-lg flex-col items-center rounded-2xl border-2 border-dashed border-slate-300 bg-white px-10 py-14 text-center">
              <FileUp className="h-10 w-10 text-indigo-500" />
              <h2 className="mt-4 text-base font-semibold text-slate-800">
                拖入本地 PDF，或粘贴 arXiv ID / Google Drive / OpenReview 链接
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                已完整接入连续滚动阅读、PDF.js 文本层跨词组术语高亮、↑/↓ 指标方向徽标、悬停精讲与流式划句翻译（零外部 CDN）。
              </p>
              {fileAccessAllowed === false && (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] text-amber-800">
                  <span>开启「允许访问文件网址」即可自动接管双击/拖入 Chrome 的任意本地 PDF</span>
                  <button
                    type="button"
                    onClick={handleOpenExtensionSettings}
                    className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
                  >
                    去开启
                  </button>
                </div>
              )}
            </div>
          )}

          {pdfDoc && (
            <div className="w-full space-y-4">
              {sourceLabel && (
                <p className="mx-auto max-w-4xl truncate text-center text-[11px] text-slate-500">
                  {sourceLabel}
                </p>
              )}
              <div ref={pagesContainerRef} className="space-y-6 pb-10">
                {pageNumbers.map((num) => (
                  <PdfPageView
                    key={num}
                    pdfDoc={pdfDoc}
                    pageNumber={num}
                    scale={scale}
                    basePageSize={basePageSize}
                    forceRender={viewMode === 'single'}
                    highlightEnabled={highlightEnabled}
                    annotationMatcher={annotationMatcher}
                    firstOccurrenceOnly={settings.firstOccurrenceOnly}
                    onPageAnnotated={handlePageAnnotated}
                    onRenderError={handleRenderError}
                    registerPageEl={registerPageEl}
                  />
                ))}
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
