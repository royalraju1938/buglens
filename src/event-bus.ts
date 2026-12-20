import { EventEmitter } from 'events';

// Per tab, so a noisy source (e.g. Android logcat) cannot evict another tab's history.
const MAX_BUFFER = 5000;

export type CollectorState = 'connected' | 'waiting' | 'disconnected' | 'error' | 'unsupported' | 'removed';

export interface BusEvent {
  id: number;
  ts: number;
  source: string;
  payload: unknown;
}

export interface CollectorStatus {
  id: string;
  state: CollectorState;
  detail: string;
  ts: number;
}

export interface Snapshot {
  info: unknown;
  statuses: CollectorStatus[];
  events: BusEvent[];
}

/**
 * Central hub. Collectors push raw events; the server streams them to dashboards.
 * Envelope: { id, ts, source, payload }.  `source` is only a transport tag
 * (which collector produced it) — BugLens does not classify events in MOP 1.
 */
export class EventBus extends EventEmitter {
  statuses = new Map<string, CollectorStatus>();
  info: unknown = {};
  private buffers = new Map<string, BusEvent[]>(); // scope -> events
  private _seq = 0;

  push(source: string, payload: unknown): BusEvent {
    const ev: BusEvent = { id: ++this._seq, ts: Date.now(), source, payload };
    const scope = scopeOf(ev);
    let buf = this.buffers.get(scope);
    if (!buf) this.buffers.set(scope, (buf = []));
    buf.push(ev);
    if (buf.length > MAX_BUFFER) buf.shift();
    this.emit('event', ev);
    return ev;
  }

  /** Empties one tab's buffer (or all of them when no scope is given); statuses and info are kept. */
  clear(scope?: string): void {
    if (scope) this.buffers.delete(scope);
    else this.buffers.clear();
    this.emit('clear', scope);
  }

  setStatus(id: string, state: CollectorState, detail = ''): void {
    const prev = this.statuses.get(id);
    if (prev && prev.state === state && prev.detail === detail) return;
    const s: CollectorStatus = { id, state, detail, ts: Date.now() };
    this.statuses.set(id, s);
    this.emit('status', s);
  }

  removeStatus(id: string): void {
    if (this.statuses.delete(id)) this.emit('status', { id, state: 'removed', detail: '', ts: Date.now() });
  }

  setInfo(info: unknown): void {
    this.info = info;
    this.emit('info', info);
  }

  snapshot(): Snapshot {
    const events = [...this.buffers.values()].flat().sort((a, b) => a.id - b.id);
    return { info: this.info, statuses: [...this.statuses.values()], events };
  }
}

/** Tab an event belongs to. Network.* events from the JS collector form their own tab; they mirror the dashboard's rule. */
function scopeOf(ev: BusEvent): string {
  const m = (ev.payload as { method?: string } | null)?.method;
  if (ev.source === 'js' && m && m.startsWith('Network.') && !m.endsWith('(error)')) return 'network';
  return ev.source;
}
