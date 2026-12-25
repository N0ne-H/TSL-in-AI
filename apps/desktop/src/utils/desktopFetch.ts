import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime } from './tauri';

interface ProxyJsonResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

interface ProxyStreamMeta {
  status: number;
  statusText: string;
  headers: Record<string, string>;
}

interface StreamChunkEvent {
  streamId: string;
  chunkBase64: string;
}

interface StreamEndEvent {
  streamId: string;
}

interface StreamErrorEvent {
  streamId: string;
  message: string;
}

function normalizeHeaders(input?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;
  const h = new Headers(input);
  h.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function wantsStream(bodyStr?: string): boolean {
  if (!bodyStr) return false;
  try {
    const parsed = JSON.parse(bodyStr) as { stream?: unknown };
    return parsed.stream === true;
  } catch {
    return false;
  }
}

function makeAbortError(): Error {
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Bridges OpenAICompatibleProvider's fetch interface to Rust reqwest commands so
 * requests bypass CORS and loopback URLs bypass system proxies (e.g. v2rayN/Clash).
 */
export function createDesktopFetch(): typeof fetch {
  if (!isTauriRuntime()) {
    return (input, init) => globalThis.fetch(input, init);
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = normalizeHeaders(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const signal = init?.signal;

    if (signal?.aborted) {
      throw makeAbortError();
    }

    if (!wantsStream(body)) {
      const res = await invoke<ProxyJsonResponse>('http_json_request', {
        request: {
          method,
          url,
          headers,
          body: body ?? null,
        },
      });
      if (signal?.aborted) {
        throw makeAbortError();
      }
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    }

    const streamId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `stream-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    const unlisteners: UnlistenFn[] = [];
    let closed = false;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

    const cleanup = () => {
      for (const un of unlisteners) {
        try {
          un();
        } catch {
          // ignore
        }
      }
      unlisteners.length = 0;
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      if (closed) return;
      closed = true;
      void invoke('http_stream_cancel', { streamId }).catch(() => {});
      try {
        streamController?.error(makeAbortError());
      } catch {
        // ignore if already closed
      }
      cleanup();
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
      cancel() {
        if (!closed) {
          closed = true;
          void invoke('http_stream_cancel', { streamId }).catch(() => {});
          cleanup();
        }
      },
    });

    // Register listeners BEFORE starting the stream so fast first tokens from local Ollama aren't dropped.
    unlisteners.push(
      await listen<StreamChunkEvent>('llm-stream-chunk', (ev) => {
        if (closed || ev.payload.streamId !== streamId) return;
        try {
          streamController?.enqueue(decodeBase64ToBytes(ev.payload.chunkBase64));
        } catch {
          // ignore enqueue after close
        }
      }),
    );
    unlisteners.push(
      await listen<StreamEndEvent>('llm-stream-end', (ev) => {
        if (closed || ev.payload.streamId !== streamId) return;
        closed = true;
        try {
          streamController?.close();
        } catch {
          // ignore
        }
        cleanup();
      }),
    );
    unlisteners.push(
      await listen<StreamErrorEvent>('llm-stream-error', (ev) => {
        if (closed || ev.payload.streamId !== streamId) return;
        closed = true;
        try {
          streamController?.error(new Error(ev.payload.message));
        } catch {
          // ignore
        }
        cleanup();
      }),
    );

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    let meta: ProxyStreamMeta;
    try {
      meta = await invoke<ProxyStreamMeta>('http_stream_start', {
        streamId,
        request: {
          method,
          url,
          headers,
          body: body ?? null,
        },
      });
    } catch (err) {
      closed = true;
      cleanup();
      throw err;
    }

    if (signal?.aborted) {
      onAbort();
      throw makeAbortError();
    }

    return new Response(stream, {
      status: meta.status,
      statusText: meta.statusText,
      headers: meta.headers,
    });
  };
}
