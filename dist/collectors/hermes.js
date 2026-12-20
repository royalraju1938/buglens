"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createHermesCollector = createHermesCollector;
const ws_1 = __importDefault(require("ws"));
const util_1 = require("../util");
const net_hook_1 = require("./net-hook");
const MAX_BODY_BYTES = 1024 * 1024;
const QUICK_DROPS_TO_YIELD = 3;
// React Native prints this notice whenever a debugger other than React Native DevTools attaches. It is not an app error.
const DEBUGGER_NOTICE = /unsupported debugging client/;
function isDebuggerNotice(params) {
    const first = params?.args?.[0]?.value;
    return typeof first === 'string' && DEBUGGER_NOTICE.test(first.replace(/\u001b\[[0-9;]*m/g, ''));
}
// CDP returns base64 for some bodies; decode to text when it is valid UTF-8, otherwise keep the base64 and flag it as binary.
function decodeBody(requestId, result) {
    const raw = result.body || '';
    if (!result.base64Encoded)
        return { requestId, body: raw, binary: false };
    try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(raw, 'base64'));
        return { requestId, body: text, binary: false };
    }
    catch {
        return { requestId, body: raw, binary: true };
    }
}
/**
 * JS runtime + network collector (Chrome DevTools Protocol via Metro's inspector proxy).
 *
 * Running beside React Native DevTools / Chrome:
 *  - Where the app + Metro support multiple debuggers, BugLens attaches as one more
 *    independent CDP session. It only enables Runtime, Log and Network and never
 *    uses the Debugger domain, so it cannot pause what the other debugger sees.
 *  - React Native < 0.83 has no CDP Network domain. There, network capture falls back to
 *    a fetch/XHR wrapper injected with Runtime.evaluate (see net-hook.ts). This is the only
 *    code BugLens runs in the app; it passes requests through unchanged and only adds logging.
 *  - Where only one debugger is allowed, a new attach DISCONNECTS the existing one.
 *    By default ("auto") BugLens therefore does not attach there. "always" attaches
 *    anyway; "never" disables this collector.
 *  - If BugLens is displaced by another debugger it yields and does not reconnect
 *    until the app reloads (new target), to avoid two tools kicking each other out.
 */
function createHermesCollector({ bus, getMetro, getPolicy }) {
    const sockets = new Map(); // target key -> ws
    const yielded = new Set(); // target keys we must not reattach to
    const quickDrops = new Map(); // target key -> consecutive sockets that closed right after opening
    let stopped = false;
    let cmdId = 0;
    function connect(target) {
        const key = target.id || target.webSocketDebuggerUrl;
        const label = target.title || target.description || key;
        const sid = `js:${label}`;
        const pending = new Map();
        // Metro's inspector proxy rejects (HTTP 401) debugger sockets without a local Origin.
        const { host } = new URL(target.webSocketDebuggerUrl);
        const ws = new ws_1.default(target.webSocketDebuggerUrl, {
            perMessageDeflate: false,
            headers: { Origin: `http://${host}` },
        });
        let openedAt = 0;
        sockets.set(key, ws);
        const send = (method, params = {}, ctx = null) => {
            const id = ++cmdId;
            pending.set(id, { method, ctx });
            ws.send(JSON.stringify({ id, method, params }));
        };
        const pushJs = (method, params) => {
            bus.push('js', { target: label, method, params });
        };
        // Response bodies are only readable after loadingFinished; larger ones are skipped to keep memory and the dashboard light.
        const fetchResponseBody = (params) => {
            const requestId = params.requestId;
            if ((params.encodedDataLength || 0) > MAX_BODY_BYTES) {
                pushJs('Network.responseBody', { requestId, error: 'too large to capture (over 1 MB)' });
                return;
            }
            send('Network.getResponseBody', { requestId }, { requestId });
        };
        ws.on('open', () => {
            openedAt = Date.now();
            bus.setStatus(sid, 'connected', `${target.vm || 'Hermes'} via Metro inspector proxy`);
            send('Runtime.enable');
            send('Log.enable');
            send('Network.enable');
        });
        ws.on('message', (data) => {
            let msg;
            try {
                msg = JSON.parse(data.toString());
            }
            catch {
                return;
            }
            if (msg.id && pending.has(msg.id)) {
                const { method, ctx } = pending.get(msg.id);
                pending.delete(msg.id);
                if (method === 'Network.getResponseBody') {
                    // Emitted as a Network.* event so it stays on the Network tab, and a missing body is not reported as a JS error.
                    const params = msg.error
                        ? { requestId: ctx.requestId, error: msg.error.message || 'unavailable' }
                        : decodeBody(ctx.requestId, msg.result);
                    pushJs('Network.responseBody', params);
                }
                else if (msg.error && method === 'Network.enable') {
                    // React Native < 0.83: no CDP Network domain, so fall back to the fetch/XHR hook.
                    send('Runtime.evaluate', { expression: net_hook_1.NET_HOOK_EXPRESSION, returnByValue: true }, { hook: true });
                }
                else if (method === 'Runtime.evaluate' && ctx && ctx.hook) {
                    const failed = msg.error || (msg.result && msg.result.exceptionDetails);
                    bus.setStatus(sid, 'connected', failed
                        ? 'JS events on; network hook could not be installed'
                        : 'JS events on; network via fetch/XHR hook (React Native < 0.83)');
                }
                else if (msg.error) {
                    pushJs(`${method} (error)`, msg.error);
                }
                return;
            }
            if (msg.method === 'Runtime.consoleAPICalled') {
                // Network events from the fetch/XHR hook arrive as marked console lines; they go to the Network tab, not JS.
                const hooked = (0, net_hook_1.parseHookLine)(msg.params);
                if (hooked) {
                    pushJs(hooked.method, hooked.params);
                    return;
                }
            }
            if (msg.method === 'Runtime.consoleAPICalled' && isDebuggerNotice(msg.params))
                return;
            if (msg.method) {
                pushJs(msg.method, msg.params);
                if (msg.method === 'Network.loadingFinished')
                    fetchResponseBody(msg.params || {});
            }
        });
        ws.on('close', (code, reasonBuf) => {
            sockets.delete(key);
            const reason = reasonBuf ? reasonBuf.toString() : '';
            // A socket that dies right after opening is usually an app reload, not a takeover; only repeated drops count as displacement.
            const quick = !!openedAt && Date.now() - openedAt < 1500;
            const drops = quick ? (quickDrops.get(key) ?? 0) + 1 : 0;
            if (drops)
                quickDrops.set(key, drops);
            else
                quickDrops.delete(key);
            if (reason.includes('NEW_DEBUGGER_OPENED') || drops >= QUICK_DROPS_TO_YIELD) {
                yielded.add(key);
                quickDrops.delete(key);
                bus.setStatus(sid, 'disconnected', 'another debugger took over this app (this React Native version allows only one). Will reattach after the app reloads.');
            }
            else {
                bus.setStatus(sid, 'disconnected', `app disconnected (code ${code}); will reconnect`);
            }
        });
        ws.on('error', (e) => bus.setStatus(sid, 'error', e.message));
    }
    async function loop() {
        while (!stopped) {
            const metro = getMetro();
            const policy = getPolicy();
            const attach = policy.mode === 'always' || (policy.mode === 'auto' && policy.multiDebugger);
            if (policy.mode === 'never') {
                bus.setStatus('js', 'unsupported', 'disabled (--js-attach never)');
            }
            else if (!attach) {
                bus.setStatus('js', 'waiting', `React Native ${policy.version || '(unknown)'} allows one debugger per app; attaching would disconnect React Native DevTools/Chrome. ` +
                    'JS and network events are off. Use --js-attach always to attach anyway.');
            }
            else if (!metro.running) {
                bus.setStatus('js', 'waiting', 'Metro not running');
            }
            else {
                try {
                    const res = await fetch(`http://127.0.0.1:${metro.port}/json/list`, {
                        signal: AbortSignal.timeout(1500),
                    });
                    const targets = (await res.json()).filter((t) => t.webSocketDebuggerUrl && t.vm !== "don't use");
                    const live = new Set(targets.map((t) => t.id || t.webSocketDebuggerUrl));
                    for (const k of yielded)
                        if (!live.has(k))
                            yielded.delete(k); // app reloaded -> allowed again
                    if (!targets.length)
                        bus.setStatus('js', 'waiting', 'Metro is running; no debuggable app connected yet');
                    else
                        bus.removeStatus('js');
                    for (const t of targets) {
                        const key = t.id || t.webSocketDebuggerUrl;
                        if (!sockets.has(key) && !yielded.has(key))
                            connect(t);
                    }
                }
                catch (e) {
                    bus.setStatus('js', 'error', `could not query Metro inspector: ${e.message}`);
                }
            }
            await (0, util_1.sleep)(2000);
        }
    }
    loop();
    return {
        stop() {
            stopped = true;
            for (const ws of sockets.values())
                ws.terminate();
            sockets.clear();
        },
    };
}
