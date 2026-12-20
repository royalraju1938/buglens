import { MAX_NET } from './config';

export type TabId = 'android' | 'ios' | 'js' | 'network';
export type Level = 'crash' | 'error' | 'warn' | 'info' | 'net' | 'log' | 'debug';
export type SectionId = 'request' | 'response' | 'headers';

/** Event envelope from the agent: native lines carry `line`; JS/CDP events carry `method` + `params`. */
export interface BusEvent {
  id: number;
  ts: number;
  source: string;
  payload: Payload;
}

export interface Payload {
  line?: string;
  crashReport?: string;
  target?: string;
  method?: string;
  params?: any;
}

export interface CollectorStatus {
  id: string;
  state: string;
  detail: string;
  ts: number;
}

export interface Info {
  project?: { isReactNative?: boolean; name?: string; reactNativeVersion?: string; expo?: boolean };
  metro?: { running?: boolean; port?: number };
  devices?: {
    android?: { available?: boolean; reason?: string; devices?: unknown[] };
    ios?: { available?: boolean; reason?: string; devices?: unknown[] };
  };
}

export interface NetRequest {
  id: string;
  method: string;
  url: string;
  status: number | null;
  statusText: string;
  mime: string;
  type: string;
  target?: string;
  reqHeaders: Record<string, string> | null;
  resHeaders: Record<string, string> | null;
  t0: number | null;
  t1: number | null;
  startTs: number;
  duration: number | null;
  size: number | null;
  failed: boolean;
  errorText: string;
  fromCache: boolean;
  redirects: number;
  body: string | null;
  resBody: string | null;
  resBodyNote: string;
}

const CRASH_LINE = /FATAL EXCEPTION|Fatal signal \d+|Terminating app due to uncaught exception/;
const LOGCAT_LEVEL = /^\S+\s+\S+\s+\d+\s+\d+\s+([VDIWEF])\s/;
// `log stream --style compact` prints the type column after the timestamp, e.g. "2026-12-20 13:53:03.786 Db ...".
const IOS_TYPE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+\s+(\S+)/;
const NATIVE_LEVEL: Record<string, Level> = { V: 'debug', D: 'debug', I: 'info', W: 'warn', E: 'error', F: 'crash' };
const IOS_LEVEL: Record<string, Level> = {
  Db: 'debug', Debug: 'debug', Df: 'info', Default: 'info', I: 'info', Info: 'info',
  E: 'error', Error: 'error', F: 'error', Fault: 'error',
};

export const pad = (n: number, l = 2): string => String(n).padStart(l, '0');
export const fmtTime = (ts: number): string => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
};

// React Native colours some console output with ANSI escapes (e.g. its DevTools notice); the dashboard shows plain text.
const ANSI = /\u001b\[[0-9;]*m/g;
const plain = (s: string): string => s.replace(ANSI, '');

// Display-only: pull the most readable text out of the raw payload.
export function summarize(ev: BusEvent): string {
  const p = ev.payload || {};
  if (ev.source === 'js') {
    const q = p.params || {};
    switch (p.method) {
      case 'Runtime.consoleAPICalled':
        return `console.${q.type}  ` + plain((q.args || [])
          .map((a: any) => a.value !== undefined
            ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value))
            : (a.description || a.unserializableValue || a.type))
          .join(' '));
      case 'Runtime.exceptionThrown': {
        const d = q.exceptionDetails || {};
        return plain((d.exception && (d.exception.description || d.exception.value)) || d.text || p.method);
      }
      case 'Log.entryAdded':
        return plain(`${(q.entry || {}).level || ''}  ${(q.entry || {}).text || ''}`);
      default:
        return p.method || JSON.stringify(p);
    }
  }
  if (p.line !== undefined) return p.line;
  if (p.crashReport) return `Crash report: ${p.crashReport}`;
  return JSON.stringify(p);
}

// Display-only routing: events are never altered, just grouped into tabs/filters.
function jsCategories(ev: BusEvent): string[] {
  const p = ev.payload || {}, q = p.params || {}, m = p.method || '';
  if (m === 'Runtime.exceptionThrown') return ['error', 'crash'];
  if (m === 'Runtime.consoleAPICalled') {
    if (q.type === 'error' || q.type === 'assert') return ['error'];
    if (q.type === 'warning') return ['warn'];
    return ['console'];
  }
  if (m === 'Log.entryAdded') {
    const level = (q.entry || {}).level;
    if (level === 'error') return ['error'];
    if (level === 'warning') return ['warn'];
    return ['console'];
  }
  if (m.endsWith('(error)')) return ['error'];
  return [];
}

function nativeCategories(ev: BusEvent): string[] {
  const lv = levelOf(ev);
  if (lv === 'crash' || lv === 'error' || lv === 'warn' || lv === 'info') return [lv];
  return ['other']; // debug and unrecognised lines
}

// Network.* events feed the Network tab only; failed CDP-enable errors stay in JavaScript.
export const isNetEvent = (ev: BusEvent): boolean => {
  const m = ev.payload?.method;
  return ev.source === 'js' && !!m && m.startsWith('Network.') && !m.endsWith('(error)');
};
export const tabOf = (ev: BusEvent): string => (isNetEvent(ev) ? 'network' : ev.source);
export const categoriesOf = (ev: BusEvent): string[] => (ev.source === 'js' ? jsCategories(ev) : nativeCategories(ev));

// Colour level for each row: JS console/log levels, native logcat/iOS levels.
export function levelOf(ev: BusEvent): Level {
  const p = ev.payload || {};
  if (ev.source === 'js') {
    const q = p.params || {}, m = p.method || '';
    if (m === 'Runtime.exceptionThrown') return 'crash';
    if (m === 'Runtime.consoleAPICalled') {
      if (q.type === 'error' || q.type === 'assert') return 'error';
      if (q.type === 'warning') return 'warn';
      if (q.type === 'info') return 'info';
      if (q.type === 'debug' || q.type === 'trace') return 'debug';
      return 'log';
    }
    if (m === 'Log.entryAdded') {
      const l = (q.entry || {}).level;
      if (l === 'error') return 'error';
      if (l === 'warning') return 'warn';
      if (l === 'info') return 'info';
      if (l === 'verbose') return 'debug';
      return 'log';
    }
    if (m.endsWith('(error)')) return 'error';
    return 'debug';
  }
  if (p.crashReport) return 'crash';
  if (typeof p.line !== 'string') return 'log';
  if (CRASH_LINE.test(p.line)) return 'crash';
  const lv = (p.line.match(LOGCAT_LEVEL) || [])[1];
  if (lv) return NATIVE_LEVEL[lv];
  const type = (p.line.match(IOS_TYPE) || [])[1];
  if (ev.source === 'ios' && type && IOS_LEVEL[type]) return IOS_LEVEL[type];
  return 'log';
}

// Network: CDP Network.* events are folded into one entry per requestId.
export const isFailed = (e: Pick<NetRequest, 'failed' | 'status'>): boolean =>
  !!e.failed || (e.status != null && e.status >= 400);

export const netCategories = (r: NetRequest): string[] => {
  const m = (r.method || '').toUpperCase();
  return [m === 'GET' ? 'get' : m === 'POST' ? 'post' : 'other', ...(isFailed(r) ? ['failed'] : [])];
};

export const emptyNet = (id: string, ts: number, target?: string): NetRequest => ({
  id, method: '', url: '', status: null, statusText: '', mime: '', type: '', target,
  reqHeaders: null, resHeaders: null, t0: null, t1: null, startTs: ts, duration: null, size: null,
  failed: false, errorText: '', fromCache: false, redirects: 0, body: null, resBody: null, resBodyNote: '',
});

export function applyNet(ev: BusEvent, net: Map<string, NetRequest>): void {
  const p = ev.payload || {}, q = p.params || {}, m = p.method || '';
  if (!m.startsWith('Network.') || !q.requestId) return;
  const prev = net.get(q.requestId) || emptyNet(q.requestId, ev.ts, p.target);
  const e: NetRequest = { ...prev };
  switch (m) {
    case 'Network.responseBody': // from the collector's getResponseBody call
      e.resBody = q.binary ? null : (q.body ?? null);
      e.resBodyNote = q.error || (q.binary ? 'Binary response, not copyable as text' : '');
      break;
    case 'Network.requestWillBeSent': {
      const r = q.request || {};
      if (q.redirectResponse) {
        e.redirects++;
        e.status = q.redirectResponse.status;
        e.statusText = q.redirectResponse.statusText;
      } else if (!prev.t0 && q.wallTime) {
        e.startTs = q.wallTime * 1000;
      }
      e.method = r.method || e.method;
      e.url = r.url || e.url;
      e.reqHeaders = r.headers || e.reqHeaders;
      e.type = q.type || e.type;
      e.t0 = q.timestamp;
      e.t1 = null;
      e.target = p.target || e.target;
      e.body = r.postData ?? e.body;
      break;
    }
    case 'Network.requestWillBeSentExtraInfo': // cookies and other headers that the main event omits
      e.reqHeaders = { ...(prev.reqHeaders || {}), ...(q.headers || {}) };
      break;
    case 'Network.responseReceived': {
      const r = q.response || {};
      e.status = r.status;
      e.statusText = r.statusText;
      e.mime = r.mimeType;
      e.resHeaders = r.headers;
      break;
    }
    case 'Network.requestServedFromCache': e.fromCache = true; break;
    case 'Network.loadingFinished': e.t1 = q.timestamp; e.size = q.encodedDataLength; break;
    case 'Network.loadingFailed':
      e.t1 = q.timestamp;
      e.failed = true;
      e.errorText = q.errorText || (q.canceled ? 'canceled' : 'failed');
      break;
    default: return;
  }
  e.duration = e.t0 != null && e.t1 != null ? (e.t1 - e.t0) * 1000 : null;
  net.set(q.requestId, e); // existing key keeps its position: list stays in first-seen order
  if (net.size > MAX_NET) net.delete(net.keys().next().value as string);
}

export function netStatusClass(r: NetRequest): string {
  if (isFailed(r)) return 'bad';
  if (r.status == null) return 'pending';
  if (r.status >= 300) return 'info';
  return 'ok';
}

export const statusLabel = (r: NetRequest): string =>
  (r.failed ? 'failed' : r.status != null ? String(r.status) : (r.t1 != null ? '—' : 'pending'));

export function durationLabel(r: NetRequest): string {
  if (r.duration == null) return r.failed || r.t1 != null ? '—' : '…';
  return r.duration < 1000 ? `${Math.round(r.duration)} ms` : `${(r.duration / 1000).toFixed(2)} s`;
}

export function sizeLabel(n: number | null): string {
  if (n == null) return '—';
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}

export function urlParts(u: string): { host: string; path: string } {
  try {
    const x = new URL(u);
    return { host: x.host, path: x.pathname + x.search };
  } catch {
    return { host: '', path: u || '' };
  }
}

// Expanded network row sections. Each one's text is both displayed and copied.
export const NET_SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'request', label: 'Request' },
  { id: 'response', label: 'Response' },
  { id: 'headers', label: 'Headers' },
];
export const sectionName = (s: SectionId): string => NET_SECTIONS.find((x) => x.id === s)!.label.toLowerCase();
export const methodKey = (m: string): string =>
  (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes((m || '').toUpperCase()) ? m.toLowerCase() : 'other');

const parseMaybeJson = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};

// Returns null when the section has no text (response body not captured), which disables its copy button.
export function netSectionText(r: NetRequest, s: SectionId): string | null {
  if (s === 'request') {
    return JSON.stringify({ method: r.method, url: r.url, body: r.body == null ? null : parseMaybeJson(r.body) }, null, 2);
  }
  if (s === 'response') return r.resBody ?? null;
  return JSON.stringify({ requestHeaders: r.reqHeaders, responseHeaders: r.resHeaders }, null, 2);
}

// Copy-paste curl command; single quotes are escaped for POSIX shells.
const shQuote = (s: string): string => `'${String(s).replace(/'/g, "'\\''")}'`;
export function curlOf(r: NetRequest): string {
  const parts = ['curl', '-X', r.method || 'GET', shQuote(r.url)];
  for (const [k, v] of Object.entries(r.reqHeaders || {})) {
    if (!k.startsWith(':')) parts.push('-H', shQuote(`${k}: ${v}`));
  }
  if (r.body) parts.push('--data-raw', shQuote(r.body));
  return parts.join(' ');
}
