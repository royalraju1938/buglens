export const MARKER = '__BUGLENS_NET__';
const MAX_BODY_CHARS = 1024 * 1024;

export interface HookLine {
  method: string;
  params: Record<string, any>;
}

/**
 * Runs inside the app's JS runtime, only on React Native versions whose Hermes has no CDP Network domain (< 0.83).
 * It wraps fetch and XMLHttpRequest and passes every call and result through unchanged.
 * Each event leaves the app as a console.debug line prefixed with `marker`; the collector reads those lines back.
 * Injected via Runtime.evaluate, so it must be self-contained (no closures from BugLens, no TS helpers).
 */
export function installNetHook(marker: string, maxChars: number): string {
  // All globals are reached through `g` so the code type-checks without DOM typings and stays self-contained.
  const g: any = globalThis;
  if (g.__buglensNetHook) return 'already installed';
  g.__buglensNetHook = true;
  let seq = 0;
  // RN's fetch is the whatwg-fetch polyfill, which sends through XMLHttpRequest; skip XHR calls made inside fetch so each request is logged once.
  let inFetch = 0;
  const emit = (method: string, params: any): void => {
    try {
      console.debug(marker + JSON.stringify({ method, params }));
    } catch (e) {}
  };
  const now = (): number => performance.now() / 1000;
  const emitBody = (requestId: string, text: string | null): void => {
    if (text == null) return emit('Network.responseBody', { requestId, error: 'response body unavailable' });
    if (text.length > maxChars)
      return emit('Network.responseBody', { requestId, error: 'too large to capture (over 1 MB)' });
    emit('Network.responseBody', { requestId, body: text, binary: false });
  };
  const headersOf = (h: any): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!h) return out;
    if (Array.isArray(h)) for (const [k, v] of h) out[k] = String(v);
    else if (typeof h.forEach === 'function') h.forEach((v: any, k: string) => { out[k] = String(v); });
    else for (const k of Object.keys(h)) out[k] = String(h[k]);
    return out;
  };

  const origFetch = g.fetch;
  if (typeof origFetch === 'function') {
    g.fetch = function (this: any, input: any, init?: any): any {
      const requestId = 'fetch-' + ++seq;
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      const reqHeaders = headersOf((init && init.headers) || (input && input.headers));
      const postData = init && typeof init.body === 'string' ? init.body : undefined;
      emit('Network.requestWillBeSent', {
        requestId, timestamp: now(), wallTime: Date.now() / 1000, type: 'Fetch',
        request: { method, url, headers: reqHeaders, postData },
      });
      let pending: Promise<any>;
      inFetch++;
      try {
        pending = origFetch.apply(this, arguments);
      } finally {
        inFetch--;
      }
      return pending.then(
        (res: any) => {
          const resHeaders = headersOf(res.headers);
          emit('Network.responseReceived', {
            requestId, timestamp: now(),
            response: {
              status: res.status, statusText: res.statusText,
              mimeType: (resHeaders['content-type'] || '').split(';')[0], headers: resHeaders,
            },
          });
          // Read a clone so the app's own body is left untouched.
          res.clone().text().then(
            (text: string) => {
              emit('Network.loadingFinished', { requestId, timestamp: now(), encodedDataLength: text.length });
              emitBody(requestId, text);
            },
            () => emit('Network.loadingFailed', { requestId, timestamp: now(), errorText: 'body read failed' }),
          );
          return res;
        },
        (err: any) => {
          emit('Network.loadingFailed', { requestId, timestamp: now(), errorText: String((err && err.message) || err) });
          throw err;
        },
      );
    };
  }

  const XHR = g.XMLHttpRequest;
  if (XHR) {
    const open = XHR.prototype.open;
    const setHeader = XHR.prototype.setRequestHeader;
    const send = XHR.prototype.send;
    XHR.prototype.open = function (this: any, method: string, url: string): any {
      if (!inFetch)
        this.__buglens = { requestId: 'xhr-' + ++seq, method: String(method).toUpperCase(), url: String(url), headers: {} };
      return open.apply(this, arguments);
    };
    XHR.prototype.setRequestHeader = function (this: any, k: string, v: string): any {
      if (this.__buglens) this.__buglens.headers[k] = String(v);
      return setHeader.apply(this, arguments);
    };
    XHR.prototype.send = function (this: any, body?: any): any {
      const r = this.__buglens;
      if (r) {
        const xhr = this;
        emit('Network.requestWillBeSent', {
          requestId: r.requestId, timestamp: now(), wallTime: Date.now() / 1000, type: 'XHR',
          request: { method: r.method, url: r.url, headers: r.headers, postData: typeof body === 'string' ? body : undefined },
        });
        xhr.addEventListener('loadend', () => {
          if (!xhr.status)
            return emit('Network.loadingFailed', { requestId: r.requestId, timestamp: now(), errorText: 'request failed' });
          const headers: Record<string, string> = {};
          String(xhr.getAllResponseHeaders() || '').trim().split(/[\r\n]+/).forEach((line: string) => {
            const i = line.indexOf(':');
            if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
          });
          const text = xhr.responseType === '' || xhr.responseType === 'text' ? xhr.responseText : null;
          emit('Network.responseReceived', {
            requestId: r.requestId, timestamp: now(),
            response: {
              status: xhr.status, statusText: xhr.statusText,
              mimeType: (headers['content-type'] || '').split(';')[0], headers,
            },
          });
          emit('Network.loadingFinished', { requestId: r.requestId, timestamp: now(), encodedDataLength: text ? text.length : 0 });
          emitBody(r.requestId, text);
        });
      }
      return send.apply(this, arguments);
    };
  }
  return 'installed';
}

/** Expression for Runtime.evaluate. */
export const NET_HOOK_EXPRESSION = `(${installNetHook.toString()})(${JSON.stringify(MARKER)}, ${MAX_BODY_CHARS})`;

/** Returns the parsed {method, params} for a hook line from Runtime.consoleAPICalled, or null for other console output. */
export function parseHookLine(params: any): HookLine | null {
  const first = params && params.args && params.args[0];
  if (!first || first.type !== 'string' || typeof first.value !== 'string') return null;
  if (!first.value.startsWith(MARKER)) return null;
  try {
    return JSON.parse(first.value.slice(MARKER.length));
  } catch {
    return null;
  }
}
