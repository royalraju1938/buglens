import { ChildProcess } from 'child_process';
import { EventBus } from '../event-bus';
import { spawn, run, sleep, onLines } from '../util';
import type { AndroidDevice } from '../detect/devices';

export interface AndroidCollectorOptions {
  bus: EventBus;
  getPackage: () => string | null;
}

export interface AndroidCollector {
  onDevices(list: AndroidDevice[]): void;
  stop(): void;
}

/**
 * Android collector. Per ready device: resolve the app PID, stream
 * `adb logcat --pid=<pid>` (main + crash buffers), and re-resolve when the app
 * restarts. Without a known package, falls back to a narrow tag filter instead
 * of dumping the whole device log.
 */
export function createAndroidCollector({ bus, getPackage }: AndroidCollectorOptions): AndroidCollector {
  const handles = new Map<string, { stop(): void }>(); // serial -> handle

  async function getPid(serial: string, pkg: string): Promise<string | null> {
    let r = await run('adb', ['-s', serial, 'shell', 'pidof', '-s', pkg]);
    const pid = r.stdout.trim().split(/\s+/)[0];
    if (r.ok && /^\d+$/.test(pid)) return pid;
    // Older Android images lack pidof.
    r = await run('adb', ['-s', serial, 'shell', 'ps', '-A']);
    if (r.ok) {
      for (const line of r.stdout.split('\n')) {
        const cols = line.trim().split(/\s+/);
        if (cols[cols.length - 1] === pkg && /^\d+$/.test(cols[1])) return cols[1];
      }
    }
    return null;
  }

  function startDevice(serial: string): { stop(): void } {
    const sid = `android:${serial}`;
    let stopped = false;
    let child: ChildProcess | null = null;

    const stream = (args: string[]): Promise<void> =>
      new Promise((resolve) => {
        child = spawn('adb', ['-s', serial, 'logcat', '-v', 'threadtime', ...args], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        onLines(child.stdout!, (line) => bus.push('android', { device: serial, line }));
        child.on('error', (e) => {
          bus.setStatus(sid, 'error', e.message);
          resolve();
        });
        child.on('close', () => resolve());
      });

    (async () => {
      while (!stopped) {
        const pkg = getPackage();
        if (!pkg) {
          bus.setStatus(sid, 'connected', 'package unknown (use --package); showing React Native tags + AndroidRuntime only');
          await stream(['-T', '200', 'AndroidRuntime:V', 'ReactNative:V', 'ReactNativeJS:V', '*:S']);
        } else {
          const pid = await getPid(serial, pkg);
          if (!pid) {
            bus.setStatus(sid, 'waiting', `waiting for ${pkg} to start`);
            await sleep(2000);
            continue;
          }
          bus.setStatus(sid, 'connected', `${pkg} (pid ${pid})`);
          await stream(['-b', 'main,crash', '-T', '200', `--pid=${pid}`]);
          if (!stopped) bus.setStatus(sid, 'waiting', `${pkg} exited; waiting for restart`);
        }
        if (!stopped) await sleep(1000);
      }
    })();

    return {
      stop() {
        stopped = true;
        if (child) child.kill();
        bus.removeStatus(sid);
      },
    };
  }

  return {
    onDevices(list) {
      const ready = new Set(list.filter((d) => d.state === 'device').map((d) => d.serial));
      for (const s of ready) if (!handles.has(s)) handles.set(s, startDevice(s));
      for (const [s, h] of handles) {
        if (!ready.has(s)) {
          h.stop();
          handles.delete(s);
        }
      }
    },
    stop() {
      for (const h of handles.values()) h.stop();
      handles.clear();
    },
  };
}
