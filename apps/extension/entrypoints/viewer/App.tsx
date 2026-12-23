import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, FileUp, Link2 } from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function normalizePdfInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  // Bare arXiv ID like 2305.13245 or 2401.01234v2
  if (/^\d{4}\.\d{4,5}(?:v\d+)?$/i.test(trimmed)) {
    return `https://arxiv.org/pdf/${trimmed}.pdf`;
  }
  const absMatch = trimmed.match(/^https?:\/\/arxiv\.org\/abs\/([^?#]+)/i);
  if (absMatch) {
    return `https://arxiv.org/pdf/${absMatch[1]}.pdf`;
  }
  return trimmed;
}

export const App: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [sourceLabel, setSourceLabel] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const loadPdfFromSource = async (
    src: string | { data: ArrayBuffer },
    label: string,
  ) => {
    setError('');
    setLoading(true);
    try {
      const doc = await pdfjsLib.getDocument(
        typeof src === 'string' ? { url: src } : src,
      ).promise;
      setPdfDoc(doc);
      setNumPages(doc.numPages);
      setPageNum(1);
      setSourceLabel(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF 加载失败，请检查链接或文件是否有效。');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fileParam = params.get('file');
    if (fileParam) {
      setUrlInput(fileParam);
      loadPdfFromSource(fileParam, fileParam);
    }
  }, []);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;

    pdfDoc.getPage(pageNum).then(async (page) => {
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({ scale: 1.4 });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    });

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNum]);

  const handleOpenUrl = (ev: React.FormEvent) => {
    ev.preventDefault();
    const normalized = normalizePdfInput(urlInput);
    if (!normalized) return;
    loadPdfFromSource(normalized, normalized);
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

  return (
    <div
      className="flex min-h-screen flex-col"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {/* Top toolbar */}
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="rounded-lg bg-indigo-600 px-2 py-1 text-xs font-semibold text-white">
            TSL-in-AI
          </span>
          <span className="text-sm font-medium text-slate-700">论文阅读器（PDF.js）</span>
        </div>

        <form onSubmit={handleOpenUrl} className="flex flex-1 max-w-xl items-center gap-2">
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="输入 arXiv 论文 ID（如 2305.13245）或 PDF 链接"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 cursor-pointer"
          >
            打开
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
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

        {numPages > 0 && (
          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <button
              type="button"
              disabled={pageNum <= 1}
              onClick={() => setPageNum((p) => Math.max(1, p - 1))}
              className="rounded p-1 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              aria-label="上一页"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span>
              {pageNum} / {numPages}
            </span>
            <button
              type="button"
              disabled={pageNum >= numPages}
              onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
              className="rounded p-1 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              aria-label="下一页"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </header>

      {/* Canvas stage */}
      <main className="flex flex-1 flex-col items-center justify-center p-6">
        {error && (
          <div className="mb-4 max-w-xl rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
            {error}
          </div>
        )}

        {loading && <p className="text-sm text-slate-500">正在加载论文…</p>}

        {!pdfDoc && !loading && (
          <div className="flex max-w-lg flex-col items-center rounded-2xl border-2 border-dashed border-slate-300 bg-white px-10 py-14 text-center">
            <FileUp className="h-10 w-10 text-indigo-500" />
            <h2 className="mt-4 text-base font-semibold text-slate-800">
              拖入本地 PDF，或粘贴 arXiv ID / 链接
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              本页已内置 PDF.js 本地渲染引擎（零外部 CDN）。M4 里程碑将在此页叠加完整文本层术语下划线与划句精译。
            </p>
          </div>
        )}

        {pdfDoc && (
          <div className="space-y-2 text-center">
            {sourceLabel && (
              <p className="truncate max-w-3xl text-[11px] text-slate-500">{sourceLabel}</p>
            )}
            <canvas
              ref={canvasRef}
              className="mx-auto rounded-lg bg-white shadow-lg"
            />
          </div>
        )}
      </main>
    </div>
  );
};
