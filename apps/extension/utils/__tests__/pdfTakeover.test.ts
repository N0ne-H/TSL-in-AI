import { describe, expect, it } from 'vitest';
import {
  NativeBypassTracker,
  appendNativeBypassHash,
  isLocalPdfFileUrl,
  shouldTakeoverHttpPdfResponse,
  shouldTakeoverTabUrl,
} from '../pdfTakeover';

describe('isLocalPdfFileUrl & shouldTakeoverTabUrl', () => {
  it('detects local file:// PDFs including encoded paths and rejects non-PDF files', () => {
    expect(isLocalPdfFileUrl('file:///C:/Users/me/Downloads/paper.pdf')).toBe(true);
    expect(isLocalPdfFileUrl('file:///home/user/%E8%AE%BA%E6%96%87.PDF#page=2')).toBe(true);
    expect(isLocalPdfFileUrl('file:///home/user/notes.md')).toBe(false);
    expect(isLocalPdfFileUrl('https://example.com/paper.pdf')).toBe(false);
  });

  it('matches arXiv, OpenReview, and local file PDFs while respecting bypass markers', () => {
    expect(shouldTakeoverTabUrl('https://arxiv.org/pdf/2612.41268v1')).toBe(true);
    expect(shouldTakeoverTabUrl('https://arxiv.org/pdf/2612.41268v1.pdf')).toBe(true);
    expect(shouldTakeoverTabUrl('https://openreview.net/pdf?id=abc123XYZ')).toBe(true);
    expect(shouldTakeoverTabUrl('file:///tmp/demo.pdf')).toBe(true);

    expect(shouldTakeoverTabUrl('https://arxiv.org/pdf/2612.41268v1#tsl_native=1')).toBe(false);
    expect(shouldTakeoverTabUrl('chrome-extension://abcdef/viewer.html?file=x')).toBe(false);
    expect(shouldTakeoverTabUrl('https://arxiv.org/abs/2612.41268v1')).toBe(false);
    expect(shouldTakeoverTabUrl('https://openreview.net/forum?id=abc123XYZ')).toBe(false);
  });
});

describe('shouldTakeoverHttpPdfResponse', () => {
  it('takes over inline application/pdf and octet-stream .pdf GET 200 responses', () => {
    expect(
      shouldTakeoverHttpPdfResponse({
        url: 'https://example.org/download?id=42',
        method: 'GET',
        statusCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/pdf; charset=binary' }],
      }),
    ).toBe(true);

    expect(
      shouldTakeoverHttpPdfResponse({
        url: 'https://example.org/files/report.pdf',
        method: 'GET',
        statusCode: 200,
        responseHeaders: [{ name: 'content-type', value: 'application/octet-stream' }],
      }),
    ).toBe(true);
  });

  it('never hijacks attachment downloads, non-GET requests, error statuses, or HTML pages', () => {
    expect(
      shouldTakeoverHttpPdfResponse({
        url: 'https://example.org/paper.pdf',
        method: 'GET',
        statusCode: 200,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/pdf' },
          { name: 'Content-Disposition', value: 'attachment; filename="paper.pdf"' },
        ],
      }),
    ).toBe(false);

    expect(
      shouldTakeoverHttpPdfResponse({
        url: 'https://example.org/paper.pdf',
        method: 'POST',
        statusCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }],
      }),
    ).toBe(false);

    expect(
      shouldTakeoverHttpPdfResponse({
        url: 'https://example.org/paper.pdf',
        method: 'GET',
        statusCode: 404,
        responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }],
      }),
    ).toBe(false);

    expect(
      shouldTakeoverHttpPdfResponse({
        url: 'https://example.org/paper.pdf#tsl_native=1',
        method: 'GET',
        statusCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }],
      }),
    ).toBe(false);

    expect(
      shouldTakeoverHttpPdfResponse({
        url: 'https://example.org/download?id=99',
        method: 'GET',
        statusCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
      }),
    ).toBe(false);
  });
});

describe('NativeBypassTracker & appendNativeBypassHash', () => {
  it('bypasses redirected arXiv URL variants within TTL and clears cleanly', () => {
    const tracker = new NativeBypassTracker(60_000);
    tracker.mark(7, 'https://arxiv.org/pdf/2612.41268v1', 1000);

    expect(tracker.isBypassed(7, 'https://arxiv.org/pdf/2612.41268v1.pdf', 5000)).toBe(true);
    expect(tracker.isBypassed(8, 'https://arxiv.org/pdf/2612.41268v1.pdf', 5000)).toBe(false);
    expect(tracker.isBypassed(7, 'https://arxiv.org/pdf/2612.41268v1.pdf', 65_000)).toBe(false);

    tracker.mark(7, 'file:///tmp/test.pdf', 1000);
    tracker.clearTab(7);
    expect(tracker.isBypassed(7, 'file:///tmp/test.pdf', 2000)).toBe(false);
    expect(tracker.isBypassed(7, 'https://example.org/a.pdf#tsl_native=1', 2000)).toBe(true);
  });

  it('appends tsl_native=1 hash safely', () => {
    expect(appendNativeBypassHash('https://example.org/a.pdf')).toBe(
      'https://example.org/a.pdf#tsl_native=1',
    );
    expect(appendNativeBypassHash('https://example.org/a.pdf#page=3')).toBe(
      'https://example.org/a.pdf#page=3&tsl_native=1',
    );
  });
});
