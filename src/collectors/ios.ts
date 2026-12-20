import fs from 'fs';
import os from 'os';
import path from 'path';
import { ChildProcess } from 'child_process';
import { EventBus } from '../event-bus';
import { spawn, onLines } from '../util';
import type { DeviceReport, IosDevice } from '../detect/devices';

export interface IOSCollectorOptions {
  bus: EventBus;
  getAppName: () => string | null;
}

export interface IOSCollector {
  onDevices(ios: DeviceReport<IosDevice>): void;
  stop(): void;
}

/** Max iOS log lines forwarded per device per second; the rest are counted and summarized. */
const MAX_LINES_PER_SEC = 300;

function safeList(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * iOS Simulator collector (macOS only). Streams `simctl spawn <udid> log stream`
 * filtered by process name, and watches DiagnosticReports for new crash reports.
 * Limitation: physical devices are NOT supported in MOP 1.
 */
export function createIOSCollector({ bus, getAppName }: IOSCollectorOptions): IOSCollector {
  const handles = new Map<string, { stop(): void }>(); // udid -> handle
  let supportedNote = false;

  function predicate(): string {
    const name = getAppName();
    return name ? `process == "${name.replace(/"/g, '')}"` : 'subsystem BEGINSWITH "com.facebook.react"';
  }

  function startDevice(dev: IosDevice): { stop(): void } {
    const sid = `ios:${dev.name}`;
    const args = ['simctl', 'spawn', dev.udid, 'log', 'stream', '--style', 'compact', '--level', 'debug', '--predicate', predicate()];
    const child: ChildProcess = spawn('xcrun', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    // Rate cap: simulator log bursts can exceed what the dashboard can render; excess lines are counted.
    let windowStart = Date.now();
    let forwarded = 0;
    let suppressed = 0;
    onLines(child.stdout!, (line) => {
      if (line.startsWith('Filtering the log data')) return;
      const now = Date.now();
      if (now - windowStart >= 1000) {
        if (suppressed > 0) {
          bus.push('ios', { device: dev.name, udid: dev.udid, line: `… ${suppressed} iOS log lines suppressed (limit ${MAX_LINES_PER_SEC}/s)` });
        }
        windowStart = now;
        forwarded = 0;
        suppressed = 0;
      }
      if (forwarded >= MAX_LINES_PER_SEC) {
        suppressed++;
        return;
      }
      forwarded++;
      bus.push('ios', { device: dev.name, udid: dev.udid, line });
    });
    child.on('error', (e) => bus.setStatus(sid, 'error', e.message));
    child.on('close', (code) => {
      if (!child.killed) bus.setStatus(sid, 'disconnected', `log stream exited (${code})`);
    });
    bus.setStatus(sid, 'connected', getAppName() ? `process "${getAppName()}"` : 'process unknown; React Native subsystem only');

    // Crash reports are written on the host, not inside the simulator.
    const dir = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
    const seen = new Set(safeList(dir));
    const timer = setInterval(() => {
      const name = getAppName();
      if (!name) return;
      for (const f of safeList(dir)) {
        if (seen.has(f)) continue;
        seen.add(f);
        if (!f.startsWith(name) || !/\.(ips|crash)$/.test(f)) continue;
        let head = '';
        try {
          head = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').slice(0, 60).join('\n');
        } catch {
          /* ignore */
        }
        bus.push('ios', { device: dev.name, crashReport: path.join(dir, f), head });
      }
    }, 3000);

    return {
      stop() {
        child.kill();
        clearInterval(timer);
        bus.removeStatus(sid);
      },
    };
  }

  return {
    onDevices(ios) {
      if (os.platform() !== 'darwin' || !ios.available) {
        if (!supportedNote) {
          supportedNote = true;
          bus.setStatus('ios', 'unsupported', ios.reason || 'unavailable');
        }
        return;
      }
      if (supportedNote) {
        supportedNote = false;
        bus.removeStatus('ios');
      }
      const live = new Set(ios.devices.map((d) => d.udid));
      for (const d of ios.devices) if (!handles.has(d.udid)) handles.set(d.udid, startDevice(d));
      for (const [u, h] of handles) {
        if (!live.has(u)) {
          h.stop();
          handles.delete(u);
        }
      }
    },
    stop() {
      for (const h of handles.values()) h.stop();
      handles.clear();
    },
  };
}
