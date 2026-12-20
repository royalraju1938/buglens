"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EventBus = void 0;
const events_1 = require("events");
// Per tab, so a noisy source (e.g. Android logcat) cannot evict another tab's history.
const MAX_BUFFER = 5000;
/**
 * Central hub. Collectors push raw events; the server streams them to dashboards.
 * Envelope: { id, ts, source, payload }.  `source` is only a transport tag
 * (which collector produced it) — BugLens does not classify events in MOP 1.
 */
class EventBus extends events_1.EventEmitter {
    constructor() {
        super(...arguments);
        this.statuses = new Map();
        this.info = {};
        this.buffers = new Map(); // scope -> events
        this._seq = 0;
    }
    push(source, payload) {
        const ev = { id: ++this._seq, ts: Date.now(), source, payload };
        const scope = scopeOf(ev);
        let buf = this.buffers.get(scope);
        if (!buf)
            this.buffers.set(scope, (buf = []));
        buf.push(ev);
        if (buf.length > MAX_BUFFER)
            buf.shift();
        this.emit('event', ev);
        return ev;
    }
    /** Empties one tab's buffer (or all of them when no scope is given); statuses and info are kept. */
    clear(scope) {
        if (scope)
            this.buffers.delete(scope);
        else
            this.buffers.clear();
        this.emit('clear', scope);
    }
    setStatus(id, state, detail = '') {
        const prev = this.statuses.get(id);
        if (prev && prev.state === state && prev.detail === detail)
            return;
        const s = { id, state, detail, ts: Date.now() };
        this.statuses.set(id, s);
        this.emit('status', s);
    }
    removeStatus(id) {
        if (this.statuses.delete(id))
            this.emit('status', { id, state: 'removed', detail: '', ts: Date.now() });
    }
    setInfo(info) {
        this.info = info;
        this.emit('info', info);
    }
    snapshot() {
        const events = [...this.buffers.values()].flat().sort((a, b) => a.id - b.id);
        return { info: this.info, statuses: [...this.statuses.values()], events };
    }
}
exports.EventBus = EventBus;
/** Tab an event belongs to. Network.* events from the JS collector form their own tab; they mirror the dashboard's rule. */
function scopeOf(ev) {
    const m = ev.payload?.method;
    if (ev.source === 'js' && m && m.startsWith('Network.') && !m.endsWith('(error)'))
        return 'network';
    return ev.source;
}
