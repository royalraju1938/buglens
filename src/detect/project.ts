import fs from 'fs';
import path from 'path';

interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface ExpoConfig {
  android?: { package?: string };
  ios?: { bundleIdentifier?: string };
}

export interface AndroidInfo {
  present: boolean;
  applicationId: string | null;
  hermesEnabled: boolean | null;
}

export interface IosInfo {
  present: boolean;
  appName: string | null;
  bundleId: string | null;
}

export interface ProjectInfo {
  isReactNative: boolean;
  cwd?: string;
  root?: string;
  name?: string;
  reactNativeVersion?: string;
  reactNativeVersionSource?: string;
  expo?: boolean;
  config?: { metroConfig: string | null; appJson: boolean };
  android?: AndroidInfo;
  ios?: IosInfo;
}

function readJSON<T = PackageJson>(p: string): T | null {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) as T; } catch { return null; }
}
function readText(p: string): string | null {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

function hasRN(pkg: PackageJson | null): boolean {
  return !!(pkg && ((pkg.dependencies && pkg.dependencies['react-native']) ||
    (pkg.devDependencies && pkg.devDependencies['react-native'])));
}

/** Walk up (max 5 levels) to find a package.json that depends on react-native. */
function findRoot(start: string): string | null {
  let dir = path.resolve(start);
  for (let i = 0; i < 6; i++) {
    if (hasRN(readJSON(path.join(dir, 'package.json')))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

function installedRNVersion(root: string): string | null {
  let dir = root;
  for (let i = 0; i < 6; i++) {
    const pkg = readJSON<PackageJson & { version?: string }>(path.join(dir, 'node_modules', 'react-native', 'package.json'));
    if (pkg) return pkg.version || null;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

function detectAndroid(root: string, expoCfg: ExpoConfig | null): AndroidInfo {
  const out: AndroidInfo = { present: fs.existsSync(path.join(root, 'android')), applicationId: null, hermesEnabled: null };
  if (out.present) {
    const gradle = readText(path.join(root, 'android/app/build.gradle')) ||
                   readText(path.join(root, 'android/app/build.gradle.kts')) || '';
    const m = gradle.match(/applicationId\s*=?\s*["']([^"']+)["']/) || gradle.match(/namespace\s*=?\s*["']([^"']+)["']/);
    if (m) out.applicationId = m[1];
    const props = readText(path.join(root, 'android/gradle.properties')) || '';
    const h = props.match(/^\s*hermesEnabled\s*=\s*(true|false)/m);
    if (h) out.hermesEnabled = h[1] === 'true';
  }
  if (!out.applicationId && expoCfg && expoCfg.android && expoCfg.android.package) out.applicationId = expoCfg.android.package;
  return out;
}

function detectIOS(root: string, expoCfg: ExpoConfig | null): IosInfo {
  const out: IosInfo = { present: fs.existsSync(path.join(root, 'ios')), appName: null, bundleId: null };
  if (out.present) {
    const proj = fs.readdirSync(path.join(root, 'ios')).find((f) => f.endsWith('.xcodeproj'));
    if (proj) {
      out.appName = proj.replace(/\.xcodeproj$/, '');
      const pbx = readText(path.join(root, 'ios', proj, 'project.pbxproj')) || '';
      const m = pbx.match(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([^";\s]+)"?;/);
      if (m) out.bundleId = m[1];
    }
  }
  if (!out.bundleId && expoCfg && expoCfg.ios && expoCfg.ios.bundleIdentifier) out.bundleId = expoCfg.ios.bundleIdentifier;
  return out;
}

export function detectProject(cwd: string): ProjectInfo {
  const root = findRoot(cwd);
  if (!root) return { isReactNative: false, cwd };
  const pkg = readJSON(path.join(root, 'package.json')) as PackageJson;
  const declared = (pkg.dependencies && pkg.dependencies['react-native']) ||
                   (pkg.devDependencies && pkg.devDependencies['react-native']);
  const appJson = readJSON<{ expo?: ExpoConfig }>(path.join(root, 'app.json'));
  const expoCfg = appJson && (appJson.expo || null);
  const isExpo = !!((pkg.dependencies && pkg.dependencies.expo) || expoCfg);
  return {
    isReactNative: true,
    root,
    name: pkg.name || path.basename(root),
    reactNativeVersion: installedRNVersion(root) || declared,
    reactNativeVersionSource: installedRNVersion(root) ? 'node_modules' : 'package.json (not installed)',
    expo: isExpo,
    config: {
      metroConfig: ['metro.config.js', 'metro.config.cjs', 'metro.config.ts'].find((f) => fs.existsSync(path.join(root, f))) || null,
      appJson: !!appJson,
    },
    android: detectAndroid(root, expoCfg),
    ios: detectIOS(root, expoCfg),
  };
}
