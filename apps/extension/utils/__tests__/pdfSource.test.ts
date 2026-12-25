import { describe, expect, it } from 'vitest';
import {
  PdfLoadError,
  extractGoogleDriveConfirmUrl,
  extractGoogleDriveFileId,
  extractPdfFilenameFromDisposition,
  fetchPdfDocumentBytes,
  isAdobeAcrobatWebUrl,
  isPdfMagicBytes,
  resolvePdfSource,
} from '../pdfSource';

function pdfBytes(extra = '1.7\n%dummy pdf'): ArrayBuffer {
  return new TextEncoder().encode(`%PDF-${extra}`).buffer;
}

describe('extractGoogleDriveFileId & isAdobeAcrobatWebUrl', () => {
  it('extracts file IDs and authUser from Drive, usercontent, docs viewer, and Acrobat URLs', () => {
    expect(
      extractGoogleDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view?usp=sharing'),
    ).toEqual({ fileId: '1AbCdEfGhIjKlMnOpQr' });

    expect(
      extractGoogleDriveFileId('https://drive.google.com/u/2/file/d/1AbCdEfGhIjKlMnOpQr/preview'),
    ).toEqual({ fileId: '1AbCdEfGhIjKlMnOpQr', authUser: '2' });

    expect(
      extractGoogleDriveFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQr&authuser=1'),
    ).toEqual({ fileId: '1AbCdEfGhIjKlMnOpQr', authUser: '1' });

    expect(
      extractGoogleDriveFileId('https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQr'),
    ).toEqual({ fileId: '1AbCdEfGhIjKlMnOpQr' });

    expect(
      extractGoogleDriveFileId(
        'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQr&export=download&authuser=3',
      ),
    ).toEqual({ fileId: '1AbCdEfGhIjKlMnOpQr', authUser: '3' });

    const stateParam = encodeURIComponent(JSON.stringify({ ids: ['1DriveViaAcrobat99'], action: 'open' }));
    expect(
      extractGoogleDriveFileId(`https://acrobat.adobe.com/link/review?state=${stateParam}`),
    ).toEqual({ fileId: '1DriveViaAcrobat99' });

    const nestedDrive = encodeURIComponent('https://drive.google.com/file/d/1NestedDocsViewerId/view');
    expect(
      extractGoogleDriveFileId(`https://docs.google.com/viewer?url=${nestedDrive}`),
    ).toEqual({ fileId: '1NestedDocsViewerId' });

    expect(extractGoogleDriveFileId('https://example.com/paper.pdf')).toBeNull();
  });

  it('detects Adobe Acrobat Web and official Chrome extension URLs', () => {
    expect(isAdobeAcrobatWebUrl('https://acrobat.adobe.com/id/urn:aaid:sc:US:123')).toBe(true);
    expect(isAdobeAcrobatWebUrl('https://documentcloud.adobe.com/link/track')).toBe(true);
    expect(
      isAdobeAcrobatWebUrl(
        'chrome-extension://efaidnbmnnnibpcajpcglclefindmkaj/https://arxiv.org/pdf/2305.13245.pdf',
      ),
    ).toBe(true);
    expect(isAdobeAcrobatWebUrl('https://arxiv.org/abs/2305.13245')).toBe(false);
  });
});

describe('resolvePdfSource', () => {
  it('resolves arXiv, OpenReview, Google Drive, Docs viewer, and generic PDF links', () => {
    expect(resolvePdfSource('2305.13245')).toMatchObject({
      kind: 'direct-url',
      url: 'https://arxiv.org/pdf/2305.13245.pdf',
      canOpenDirectly: true,
    });
    expect(resolvePdfSource('https://arxiv.org/abs/2401.01234v2')).toMatchObject({
      kind: 'direct-url',
      url: 'https://arxiv.org/pdf/2401.01234v2.pdf',
      canOpenDirectly: true,
    });
    expect(resolvePdfSource('https://openreview.net/forum?id=abc123XYZ')).toMatchObject({
      kind: 'direct-url',
      url: 'https://openreview.net/pdf?id=abc123XYZ',
      canOpenDirectly: true,
    });

    const drive = resolvePdfSource('https://drive.google.com/u/1/file/d/1AbCdEfGhIjKlMnOpQr/view');
    expect(drive?.kind).toBe('google-drive');
    if (drive?.kind === 'google-drive') {
      expect(drive.authUser).toBe('1');
      expect(drive.downloadUrls[0]).toContain('drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQr');
      expect(drive.downloadUrls[0]).toContain('authuser=1');
      expect(drive.downloadUrls[1]).toContain('drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQr');
    }

    const wrapped = resolvePdfSource(
      `https://docs.google.com/viewer?url=${encodeURIComponent('https://example.org/files/paper.pdf')}`,
    );
    expect(wrapped).toMatchObject({
      kind: 'direct-url',
      url: 'https://example.org/files/paper.pdf',
      canOpenDirectly: true,
    });

    expect(resolvePdfSource('https://example.org/article')).toMatchObject({
      kind: 'direct-url',
      canOpenDirectly: false,
    });
  });
});

describe('PDF header and response helpers', () => {
  it('checks %PDF- magic bytes and parses Content-Disposition filenames including UTF-8', () => {
    expect(isPdfMagicBytes(pdfBytes())).toBe(true);
    expect(isPdfMagicBytes(new TextEncoder().encode('<!DOCTYPE html><html>').buffer)).toBe(false);

    expect(
      extractPdfFilenameFromDisposition("attachment; filename*=UTF-8''%E8%AE%BA%E6%96%87%202026.pdf"),
    ).toBe('论文 2026.pdf');
    expect(
      extractPdfFilenameFromDisposition('inline; filename="attention-is-all-you-need.pdf"'),
    ).toBe('attention-is-all-you-need.pdf');
    expect(extractPdfFilenameFromDisposition(null)).toBeNull();
  });

  it('extracts virus-scan confirm form URL from Google Drive HTML warning page', () => {
    const html = `
      <html><body>
        <form id="download-form" action="https://drive.usercontent.google.com/download" method="get">
          <input type="hidden" name="id" value="1AbCdEfGhIjKlMnOpQr">
          <input type="hidden" name="export" value="download">
          <input type="hidden" name="confirm" value="t">
          <input type="hidden" name="uuid" value="xyz-123-uuid">
        </form>
      </body></html>
    `;
    const url = extractGoogleDriveConfirmUrl(html, '1AbCdEfGhIjKlMnOpQr', '2');
    expect(url).toBe(
      'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQr&export=download&confirm=t&uuid=xyz-123-uuid&authuser=2',
    );
  });
});

describe('fetchPdfDocumentBytes', () => {
  it('returns PDF bytes and filename on direct Drive PDF response', async () => {
    const source = resolvePdfSource('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view')!;
    const mockFetch: typeof fetch = async (_input, init) => {
      expect(init?.credentials).toBe('include');
      return new Response(pdfBytes(), {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': 'inline; filename="sample-paper.pdf"',
        },
      });
    };

    const result = await fetchPdfDocumentBytes(source, mockFetch);
    expect(isPdfMagicBytes(result.data)).toBe(true);
    expect(result.filename).toBe('sample-paper.pdf');
  });

  it('retries once via virus-scan confirm form URL for large Google Drive PDFs', async () => {
    const source = resolvePdfSource('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view')!;
    const requested: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      if (requested.length === 1) {
        return new Response(
          `<html><form id="download-form" action="https://drive.usercontent.google.com/download"><input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="u-999"></form></html>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      return new Response(pdfBytes(), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      });
    };

    const result = await fetchPdfDocumentBytes(source, mockFetch);
    expect(requested).toHaveLength(2);
    expect(requested[1]).toContain('uuid=u-999');
    expect(isPdfMagicBytes(result.data)).toBe(true);
  });

  it('throws DRIVE_AUTH_OR_PERMISSION when Google Drive returns login or restricted HTML', async () => {
    const source = resolvePdfSource('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view')!;
    const mockFetch: typeof fetch = async () =>
      new Response('<html><body>Sign in to Google Drive</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });

    await expect(fetchPdfDocumentBytes(source, mockFetch)).rejects.toMatchObject({
      name: 'PdfLoadError',
      code: 'DRIVE_AUTH_OR_PERMISSION',
    } satisfies Partial<PdfLoadError>);
  });

  it('resolves local file:// PDF URLs and raises FILE_ACCESS_REQUIRED when unreadable', async () => {
    const localPdf = resolvePdfSource('file:///Users/demo/%E8%AE%BA%E6%96%87.pdf');
    expect(localPdf).toEqual({
      kind: 'local-file-url',
      url: 'file:///Users/demo/%E8%AE%BA%E6%96%87.pdf',
      displayLabel: '论文.pdf',
      originalInput: 'file:///Users/demo/%E8%AE%BA%E6%96%87.pdf',
      canOpenDirectly: true,
    });

    const okBytes = await fetchPdfDocumentBytes(
      localPdf!,
      async () => new Response(pdfBytes(), { status: 200 }),
    );
    expect(isPdfMagicBytes(okBytes.data)).toBe(true);
    expect(okBytes.filename).toBe('论文.pdf');

    await expect(
      fetchPdfDocumentBytes(localPdf!, async () => {
        throw new TypeError('Failed to fetch');
      }),
    ).rejects.toMatchObject({
      name: 'PdfLoadError',
      code: 'FILE_ACCESS_REQUIRED',
    } satisfies Partial<PdfLoadError>);
  });
});
