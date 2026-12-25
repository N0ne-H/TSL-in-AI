export interface GoogleDriveRef {
  fileId: string;
  authUser?: string;
}

export type ResolvedPdfSource =
  | {
      kind: 'google-drive';
      fileId: string;
      authUser?: string;
      downloadUrls: string[];
      displayLabel: string;
      originalInput: string;
      canOpenDirectly: true;
    }
  | {
      kind: 'direct-url';
      url: string;
      displayLabel: string;
      originalInput: string;
      canOpenDirectly: boolean;
    }
  | {
      kind: 'local-file-url';
      url: string;
      displayLabel: string;
      originalInput: string;
      canOpenDirectly: boolean;
    };

export type PdfLoadErrorCode =
  | 'DRIVE_AUTH_OR_PERMISSION'
  | 'FILE_ACCESS_REQUIRED'
  | 'NOT_PDF'
  | 'NETWORK_ERROR';

export class PdfLoadError extends Error {
  readonly code: PdfLoadErrorCode;

  constructor(code: PdfLoadErrorCode, message: string) {
    super(message);
    this.name = 'PdfLoadError';
    this.code = code;
  }
}

const ADOBE_EXTENSION_PREFIX = 'chrome-extension://efaidnbmnnnibpcajpcglclefindmkaj/';
const ARXIV_ID_RE = /^\d{4}\.\d{4,5}(?:v\d+)?$/i;
const ARXIV_URL_RE = /^https?:\/\/arxiv\.org\/(?:abs|html|pdf)\/([^?#]+?)(?:\.pdf)?(?:[?#].*)?$/i;
const OPENREVIEW_URL_RE = /^https?:\/\/openreview\.net\/(?:forum|pdf)\?/i;
const DRIVE_ID_TOKEN_RE = /^[A-Za-z0-9_-]{10,}$/;

const DRIVE_AUTH_ERROR_MESSAGE =
  '无法直接从 Google Drive 读取该 PDF：请确认已在当前 Chrome 登录对应 Google 账号，且文件未设置「禁止下载」。你也可以先下载到本地，再直接拖进本页面阅读。';

function parseUrlSafe(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function extractAuthUserFromUrl(url: URL): string | undefined {
  const pathMatch = url.pathname.match(/\/u\/(\d+)\//);
  if (pathMatch?.[1]) return pathMatch[1];
  const queryAuth = url.searchParams.get('authuser');
  if (queryAuth && /^\d+$/.test(queryAuth)) return queryAuth;
  return undefined;
}

function extractIdFromAcrobatState(rawState: string | null): string | null {
  if (!rawState) return null;
  try {
    const parsed = JSON.parse(rawState) as { ids?: unknown; fileId?: unknown };
    if (Array.isArray(parsed.ids) && typeof parsed.ids[0] === 'string') {
      const candidate = parsed.ids[0].trim();
      if (DRIVE_ID_TOKEN_RE.test(candidate)) return candidate;
    }
    if (typeof parsed.fileId === 'string' && DRIVE_ID_TOKEN_RE.test(parsed.fileId.trim())) {
      return parsed.fileId.trim();
    }
  } catch {
    // Ignore malformed state JSON.
  }
  return null;
}

/**
 * Identifies Adobe Acrobat Web pages and the official Adobe Acrobat Chrome extension viewer.
 */
export function isAdobeAcrobatWebUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase().startsWith(ADOBE_EXTENSION_PREFIX)) return true;

  const url = parseUrlSafe(trimmed);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return (
    host === 'acrobat.adobe.com' ||
    host.endsWith('.acrobat.adobe.com') ||
    host === 'documentcloud.adobe.com' ||
    host.endsWith('.documentcloud.adobe.com')
  );
}

/**
 * Unwraps Google Docs viewer URLs (`docs.google.com/viewer?url=...` / `gview?url=...`).
 */
function unwrapGoogleDocsViewerUrl(rawUrl: string): string | null {
  const url = parseUrlSafe(rawUrl);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'docs.google.com') return null;
  if (url.pathname !== '/viewer' && url.pathname !== '/gview') return null;
  const inner = url.searchParams.get('url')?.trim();
  if (!inner || !/^https?:\/\//i.test(inner)) return null;
  return inner;
}

/**
 * Extracts a Google Drive fileId (and optional multi-account `authUser`) from Drive URLs,
 * `drive.usercontent.google.com`, `docs.google.com/viewer`, and Acrobat Web URLs carrying
 * a Google Drive `state` payload.
 */
export function extractGoogleDriveFileId(rawUrl: string, depth = 0): GoogleDriveRef | null {
  if (depth > 2) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const unwrappedDocs = unwrapGoogleDocsViewerUrl(trimmed);
  if (unwrappedDocs) {
    return extractGoogleDriveFileId(unwrappedDocs, depth + 1);
  }

  const url = parseUrlSafe(trimmed);
  if (!url) return null;

  const host = url.hostname.toLowerCase();
  const authUser = extractAuthUserFromUrl(url);

  if (host === 'drive.google.com') {
    const fileMatch = url.pathname.match(/^(?:\/u\/\d+)?\/file\/d\/([A-Za-z0-9_-]+)/);
    if (fileMatch?.[1] && DRIVE_ID_TOKEN_RE.test(fileMatch[1])) {
      return { fileId: fileMatch[1], ...(authUser ? { authUser } : {}) };
    }

    if (url.pathname === '/open' || url.pathname === '/uc' || url.pathname === '/u/0/uc') {
      const id = url.searchParams.get('id')?.trim();
      if (id && DRIVE_ID_TOKEN_RE.test(id)) {
        return { fileId: id, ...(authUser ? { authUser } : {}) };
      }
    }

    // Handle /u/<N>/uc?id=... or /u/<N>/open?id=...
    if (/^\/u\/\d+\/(?:open|uc)$/.test(url.pathname)) {
      const id = url.searchParams.get('id')?.trim();
      if (id && DRIVE_ID_TOKEN_RE.test(id)) {
        return { fileId: id, ...(authUser ? { authUser } : {}) };
      }
    }

    const stateId = extractIdFromAcrobatState(url.searchParams.get('state'));
    if (stateId) {
      return { fileId: stateId, ...(authUser ? { authUser } : {}) };
    }
  }

  if (host === 'drive.usercontent.google.com' && url.pathname === '/download') {
    const id = url.searchParams.get('id')?.trim();
    if (id && DRIVE_ID_TOKEN_RE.test(id)) {
      return { fileId: id, ...(authUser ? { authUser } : {}) };
    }
  }

  if (isAdobeAcrobatWebUrl(trimmed)) {
    const stateId = extractIdFromAcrobatState(url.searchParams.get('state'));
    if (stateId) {
      return { fileId: stateId, ...(authUser ? { authUser } : {}) };
    }
    for (const key of ['fileId', 'driveFileId', 'id']) {
      const candidate = url.searchParams.get(key)?.trim();
      if (candidate && DRIVE_ID_TOKEN_RE.test(candidate)) {
        return { fileId: candidate, ...(authUser ? { authUser } : {}) };
      }
    }
    // Check hash params as well in case Acrobat stores state after `#`
    if (url.hash.includes('=')) {
      const hashParams = new URLSearchParams(url.hash.slice(1).replace(/^\?/, ''));
      const hashStateId = extractIdFromAcrobatState(hashParams.get('state'));
      if (hashStateId) {
        return { fileId: hashStateId, ...(authUser ? { authUser } : {}) };
      }
      for (const key of ['fileId', 'driveFileId']) {
        const candidate = hashParams.get(key)?.trim();
        if (candidate && DRIVE_ID_TOKEN_RE.test(candidate)) {
          return { fileId: candidate, ...(authUser ? { authUser } : {}) };
        }
      }
    }
  }

  return null;
}

/**
 * Resolves user input or a tab URL into a structured PDF source descriptor.
 */
export function resolvePdfSource(input: string): ResolvedPdfSource | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (ARXIV_ID_RE.test(trimmed)) {
    const url = `https://arxiv.org/pdf/${trimmed}.pdf`;
    return {
      kind: 'direct-url',
      url,
      displayLabel: `arXiv:${trimmed}`,
      originalInput: trimmed,
      canOpenDirectly: true,
    };
  }

  const arxivMatch = trimmed.match(ARXIV_URL_RE);
  if (arxivMatch?.[1]) {
    const url = `https://arxiv.org/pdf/${arxivMatch[1]}.pdf`;
    return {
      kind: 'direct-url',
      url,
      displayLabel: `arXiv:${arxivMatch[1]}`,
      originalInput: trimmed,
      canOpenDirectly: true,
    };
  }

  if (OPENREVIEW_URL_RE.test(trimmed)) {
    const parsed = parseUrlSafe(trimmed);
    const id = parsed?.searchParams.get('id')?.trim();
    if (id) {
      const url = `https://openreview.net/pdf?id=${encodeURIComponent(id)}`;
      return {
        kind: 'direct-url',
        url,
        displayLabel: `OpenReview:${id}`,
        originalInput: trimmed,
        canOpenDirectly: true,
      };
    }
  }

  const driveRef = extractGoogleDriveFileId(trimmed);
  if (driveRef) {
    const authSuffix = driveRef.authUser ? `&authuser=${encodeURIComponent(driveRef.authUser)}` : '';
    const encodedId = encodeURIComponent(driveRef.fileId);
    return {
      kind: 'google-drive',
      fileId: driveRef.fileId,
      ...(driveRef.authUser ? { authUser: driveRef.authUser } : {}),
      downloadUrls: [
        `https://drive.usercontent.google.com/download?id=${encodedId}&export=download&confirm=t${authSuffix}`,
        `https://drive.google.com/uc?export=download&id=${encodedId}&confirm=t${authSuffix}`,
      ],
      displayLabel: `Google Drive (${driveRef.fileId.slice(0, 8)}…)`,
      originalInput: trimmed,
      canOpenDirectly: true,
    };
  }

  const unwrappedDocs = unwrapGoogleDocsViewerUrl(trimmed);
  if (unwrappedDocs) {
    return {
      kind: 'direct-url',
      url: unwrappedDocs,
      displayLabel: unwrappedDocs,
      originalInput: trimmed,
      canOpenDirectly: true,
    };
  }

  if (/^file:\/\//i.test(trimmed)) {
    const parsed = parseUrlSafe(trimmed);
    const decodedPath = (() => {
      if (!parsed) return trimmed;
      try {
        return decodeURIComponent(parsed.pathname);
      } catch {
        return parsed.pathname;
      }
    })();
    const basename = decodedPath.split('/').filter(Boolean).pop() ?? decodedPath;
    const canOpenDirectly = decodedPath.toLowerCase().endsWith('.pdf');
    return {
      kind: 'local-file-url',
      url: trimmed,
      displayLabel: basename || trimmed,
      originalInput: trimmed,
      canOpenDirectly,
    };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const lower = trimmed.toLowerCase();
    const canOpenDirectly = lower.includes('.pdf');
    return {
      kind: 'direct-url',
      url: trimmed,
      displayLabel: trimmed,
      originalInput: trimmed,
      canOpenDirectly,
    };
  }

  return null;
}

/**
 * Checks whether the first 1024 bytes contain the `%PDF-` magic header.
 */
export function isPdfMagicBytes(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024));
  if (bytes.length < 5) return false;
  for (let i = 0; i <= bytes.length - 5; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Parses `filename*=UTF-8''...` or `filename="..."` from a Content-Disposition header.
 */
export function extractPdfFilenameFromDisposition(header: string | null): string | null {
  if (!header) return null;

  const utf8Match = header.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ''));
      if (decoded) return decoded;
    } catch {
      return utf8Match[1].trim().replace(/^"|"$/g, '') || null;
    }
  }

  const plainMatch = header.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i);
  const rawName = (plainMatch?.[1] ?? plainMatch?.[2] ?? '').trim();
  return rawName || null;
}

/**
 * Extracts the direct download URL from a Google Drive large-file virus-scan warning HTML form.
 */
export function extractGoogleDriveConfirmUrl(
  html: string,
  fileId: string,
  authUser?: string,
): string | null {
  const formMatch = html.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i);
  if (!formMatch) return null;

  const actionUrl = parseUrlSafe(formMatch[1]!.replace(/&amp;/g, '&'));
  if (!actionUrl) return null;
  const formBody = formMatch[2] ?? '';

  const getInput = (name: string): string | null => {
    const re = new RegExp(
      `<input[^>]*name=["']${name}["'][^>]*value=["']([^"']*)["']|<input[^>]*value=["']([^"']*)["'][^>]*name=["']${name}["']`,
      'i',
    );
    const m = formBody.match(re);
    return m?.[1] ?? m?.[2] ?? null;
  };

  const confirm = getInput('confirm');
  const uuid = getInput('uuid');
  const id = getInput('id') || fileId;
  const exportMode = getInput('export') || 'download';

  if (!confirm && !uuid) return null;

  actionUrl.searchParams.set('id', id);
  actionUrl.searchParams.set('export', exportMode);
  if (confirm) actionUrl.searchParams.set('confirm', confirm);
  if (uuid) actionUrl.searchParams.set('uuid', uuid);
  if (authUser) actionUrl.searchParams.set('authuser', authUser);
  return actionUrl.toString();
}

/**
 * Fetches raw PDF bytes using the user's existing browser session credentials (`credentials: 'include'`).
 * Handles Google Drive virus-scan confirmation forms and detects non-PDF HTML auth/permission walls.
 */
export async function fetchPdfDocumentBytes(
  source: ResolvedPdfSource,
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<{ data: ArrayBuffer; filename?: string }> {
  const tryFetch = async (
    url: string,
  ): Promise<{ buffer: ArrayBuffer; contentType: string; filename?: string }> => {
    const res = await fetchImpl(url, {
      credentials: 'include',
      redirect: 'follow',
    });
    if (!res.ok) {
      throw new PdfLoadError(
        source.kind === 'google-drive' ? 'DRIVE_AUTH_OR_PERMISSION' : 'NETWORK_ERROR',
        source.kind === 'google-drive'
          ? DRIVE_AUTH_ERROR_MESSAGE
          : `PDF 请求失败（HTTP ${res.status}）。`,
      );
    }
    const buffer = await res.arrayBuffer();
    const contentType = res.headers.get('content-type') ?? '';
    const filename = extractPdfFilenameFromDisposition(res.headers.get('content-disposition')) ?? undefined;
    return { buffer, contentType, filename };
  };

  if (source.kind === 'google-drive') {
    let lastError: unknown = null;

    for (const candidateUrl of source.downloadUrls) {
      try {
        const first = await tryFetch(candidateUrl);
        if (isPdfMagicBytes(first.buffer)) {
          return { data: first.buffer, filename: first.filename };
        }

        const isHtml =
          first.contentType.toLowerCase().includes('text/html') ||
          new TextDecoder('utf-8', { fatal: false })
            .decode(first.buffer.slice(0, 512))
            .toLowerCase()
            .includes('<html');
        if (isHtml) {
          const html = new TextDecoder('utf-8', { fatal: false }).decode(first.buffer);
          const confirmUrl = extractGoogleDriveConfirmUrl(html, source.fileId, source.authUser);
          if (confirmUrl) {
            const retried = await tryFetch(confirmUrl);
            if (isPdfMagicBytes(retried.buffer)) {
              return { data: retried.buffer, filename: retried.filename };
            }
          }
        }
        lastError = new PdfLoadError('DRIVE_AUTH_OR_PERMISSION', DRIVE_AUTH_ERROR_MESSAGE);
      } catch (err) {
        lastError = err;
      }
    }

    if (lastError instanceof PdfLoadError) {
      throw lastError;
    }
    throw new PdfLoadError('DRIVE_AUTH_OR_PERMISSION', DRIVE_AUTH_ERROR_MESSAGE);
  }

  if (source.kind === 'local-file-url') {
    const readWithXhr = (): Promise<ArrayBuffer> =>
      new Promise((resolve, reject) => {
        if (typeof XMLHttpRequest === 'undefined') {
          reject(new Error('XMLHttpRequest unavailable'));
          return;
        }
        const xhr = new XMLHttpRequest();
        xhr.open('GET', source.url, true);
        xhr.responseType = 'arraybuffer';
        xhr.onload = () => {
          const ok = xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300);
          if (ok && xhr.response instanceof ArrayBuffer && xhr.response.byteLength > 0) {
            resolve(xhr.response);
          } else {
            reject(new Error(`XHR failed with status ${xhr.status}`));
          }
        };
        xhr.onerror = () => reject(new Error('XHR network error'));
        xhr.send();
      });

    let buffer: ArrayBuffer | null = null;
    try {
      const res = await fetchImpl(source.url, { redirect: 'follow' });
      if (res.ok || res.status === 0) {
        buffer = await res.arrayBuffer();
      }
    } catch {
      // Fallback to XMLHttpRequest for file:// access in Chromium.
    }

    if (!buffer) {
      try {
        buffer = await readWithXhr();
      } catch {
        // Handled below as FILE_ACCESS_REQUIRED.
      }
    }

    if (!buffer || !isPdfMagicBytes(buffer)) {
      throw new PdfLoadError(
        'FILE_ACCESS_REQUIRED',
        '无法读取本地 file:// PDF：请先在 Chrome 扩展详情页开启「允许访问文件网址」，或直接将 PDF 文件拖入当前页面。',
      );
    }

    return { data: buffer, filename: source.displayLabel };
  }

  try {
    const result = await tryFetch(source.url);
    if (!isPdfMagicBytes(result.buffer)) {
      throw new PdfLoadError(
        'NOT_PDF',
        '该链接返回的内容不是有效的 PDF 文件（可能需要登录或链接指向了网页预览）。你也可以先下载到本地再拖进本页面打开。',
      );
    }
    return { data: result.buffer, filename: result.filename };
  } catch (err) {
    if (err instanceof PdfLoadError) throw err;
    throw new PdfLoadError(
      'NETWORK_ERROR',
      err instanceof Error ? err.message : 'PDF 加载失败，请检查网络或链接是否有效。',
    );
  }
}
