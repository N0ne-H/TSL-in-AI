export interface HttpHeaderLike {
  name: string;
  value?: string;
}

export interface HttpResponseDetailsLike {
  url: string;
  method?: string;
  statusCode?: number;
  responseHeaders?: HttpHeaderLike[];
}

const ARXIV_PDF_RE = /^https?:\/\/arxiv\.org\/pdf\/([^?#]+?)(?:\.pdf)?(?:[?#].*)?$/i;
const OPENREVIEW_PDF_RE = /^https?:\/\/openreview\.net\/pdf\?/i;
const NATIVE_BYPASS_PARAM = 'tsl_native=1';

function hasNativeBypassMarker(rawUrl: string): boolean {
  return rawUrl.includes(NATIVE_BYPASS_PARAM);
}

/**
 * Checks whether a URL is a local `file://` path ending in `.pdf` (ignoring query/hash).
 */
export function isLocalPdfFileUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!/^file:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const decodedPath = decodeURIComponent(parsed.pathname).toLowerCase();
    return decodedPath.endsWith('.pdf');
  } catch {
    const withoutHashOrQuery = trimmed.split(/[?#]/)[0] ?? '';
    return withoutHashOrQuery.toLowerCase().endsWith('.pdf');
  }
}

/**
 * Fast URL-level PDF takeover check for tab updates/creations.
 * Matches local `file:///*.pdf`, `arxiv.org/pdf/*`, and `openreview.net/pdf?id=...`.
 */
export function shouldTakeoverTabUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (/^chrome-extension:\/\//i.test(trimmed)) return false;
  if (hasNativeBypassMarker(trimmed)) return false;

  if (isLocalPdfFileUrl(trimmed)) return true;
  if (ARXIV_PDF_RE.test(trimmed)) return true;

  if (OPENREVIEW_PDF_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return Boolean(parsed.searchParams.get('id')?.trim());
    } catch {
      return false;
    }
  }

  return false;
}

function getHeaderValue(headers: HttpHeaderLike[] | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const h of headers) {
    if (h.name.toLowerCase() === target) {
      return h.value ?? '';
    }
  }
  return '';
}

function urlPathnameEndsWithPdf(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return decodeURIComponent(parsed.pathname).toLowerCase().endsWith('.pdf');
  } catch {
    return (rawUrl.split(/[?#]/)[0] ?? '').toLowerCase().endsWith('.pdf');
  }
}

/**
 * Header-level PDF takeover check for non-blocking `webRequest.onHeadersReceived`.
 * Never hijacks downloads (`Content-Disposition: attachment`).
 */
export function shouldTakeoverHttpPdfResponse(details: HttpResponseDetailsLike): boolean {
  const url = details.url?.trim() ?? '';
  if (!url || !/^https?:\/\//i.test(url)) return false;
  if (hasNativeBypassMarker(url)) return false;

  if (details.method && details.method.toUpperCase() !== 'GET') return false;
  if (
    typeof details.statusCode === 'number' &&
    (details.statusCode < 200 || details.statusCode >= 300)
  ) {
    return false;
  }

  const disposition = getHeaderValue(details.responseHeaders, 'content-disposition').trim().toLowerCase();
  if (disposition.startsWith('attachment')) return false;

  const contentTypeRaw = getHeaderValue(details.responseHeaders, 'content-type');
  const mime = (contentTypeRaw.split(';')[0] ?? '').trim().toLowerCase();

  if (mime === 'application/pdf' || mime === 'application/x-pdf') {
    return true;
  }
  if (mime === 'application/octet-stream' && urlPathnameEndsWithPdf(url)) {
    return true;
  }

  return false;
}

export function appendNativeBypassHash(rawUrl: string): string {
  const hashIdx = rawUrl.indexOf('#');
  if (hashIdx === -1) {
    return `${rawUrl}#${NATIVE_BYPASS_PARAM}`;
  }
  const base = rawUrl.slice(0, hashIdx);
  const hash = rawUrl.slice(hashIdx + 1);
  if (hash.includes(NATIVE_BYPASS_PARAM)) return rawUrl;
  return `${base}#${hash ? `${hash}&` : ''}${NATIVE_BYPASS_PARAM}`;
}

function normalizeBypassUrl(rawUrl: string): string {
  const withoutHash = rawUrl.trim().split('#')[0] ?? '';
  const arxivMatch = withoutHash.match(ARXIV_PDF_RE);
  if (arxivMatch?.[1]) {
    return `https://arxiv.org/pdf/${arxivMatch[1]}.pdf`.toLowerCase();
  }
  return withoutHash.toLowerCase();
}

/**
 * Tracks tabs where the user explicitly chose "Open in native Chrome PDF viewer"
 * so takeover listeners do not redirect them back into a loop.
 */
export class NativeBypassTracker {
  private readonly ttlMs: number;
  private readonly entries = new Map<string, number>();

  constructor(ttlMs = 60_000) {
    this.ttlMs = ttlMs;
  }

  private key(tabId: number, url: string): string {
    return `${tabId}::${normalizeBypassUrl(url)}`;
  }

  mark(tabId: number, url: string, now = Date.now()): void {
    this.entries.set(this.key(tabId, url), now + this.ttlMs);
  }

  isBypassed(tabId: number, url: string, now = Date.now()): boolean {
    if (hasNativeBypassMarker(url)) return true;
    const k = this.key(tabId, url);
    const expiresAt = this.entries.get(k);
    if (expiresAt === undefined) return false;
    if (now > expiresAt) {
      this.entries.delete(k);
      return false;
    }
    return true;
  }

  clearTab(tabId: number): void {
    const prefix = `${tabId}::`;
    for (const k of this.entries.keys()) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
      }
    }
  }
}
