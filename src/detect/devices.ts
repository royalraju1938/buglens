import os from 'os';
import { run } from '../util';

export interface AndroidDevice {
  platform: 'android';
  serial: string;
  state: string;
  model: string;
  emulator: boolean;
}

export interface IosDevice {
  platform: 'ios';
  udid: string;
  name: string;
  runtime: string;
}

export interface DeviceReport<T> {
  available: boolean;
  devices: T[];
  reason?: string;
}

export interface DevicesState {
  android: DeviceReport<AndroidDevice>;
  ios: DeviceReport<IosDevice>;
}

async function detectAndroid(): Promise<DeviceReport<AndroidDevice>> {
  const r = await run('adb', ['devices', '-l']);
  if (!r.ok) return { available: false, devices: [], reason: 'adb not found in PATH (install Android platform-tools)' };
  const devices = r.stdout.split('\n').slice(1).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [serial, state, ...rest] = l.split(/\s+/);
    const model = (rest.find((x) => x.startsWith('model:')) || '').slice(6);
    return { platform: 'android' as const, serial, state, model, emulator: serial.startsWith('emulator-') };
  });
  return { available: true, devices };
}

async function detectIOS(): Promise<DeviceReport<IosDevice>> {
  if (os.platform() !== 'darwin') return { available: false, devices: [], reason: 'iOS tooling requires macOS' };
  // Running xcrun while Xcode first-launch setup is pending makes macOS install Apple
  // software and ask for an admin password. Check read-only first and never trigger it.
  const fl = await run('xcodebuild', ['-checkFirstLaunchStatus']);
  if (fl.error && fl.error.code === 69) {
    return { available: false, devices: [], reason: 'Xcode first-launch setup is pending; run `sudo xcodebuild -runFirstLaunch` once in Terminal' };
  }
  const r = await run('xcrun', ['simctl', 'list', 'devices', 'booted', '-j']);
  if (!r.ok) return { available: false, devices: [], reason: 'xcrun/simctl not available (install Xcode command line tools)' };
  const devices: IosDevice[] = [];
  try {
    const j = JSON.parse(r.stdout) as { devices?: Record<string, { state: string; udid: string; name: string }[]> };
    for (const [runtime, list] of Object.entries(j.devices || {})) {
      for (const d of list) {
        if (d.state === 'Booted') devices.push({ platform: 'ios', udid: d.udid, name: d.name, runtime: runtime.split('.').pop() || '' });
      }
    }
  } catch { /* ignore */ }
  return { available: true, devices };
}

export async function detectDevices(): Promise<DevicesState> {
  const [android, ios] = await Promise.all([detectAndroid(), detectIOS()]);
  return { android, ios };
}
