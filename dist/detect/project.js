"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectProject = detectProject;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
function readJSON(p) {
    try {
        return JSON.parse(fs_1.default.readFileSync(p, 'utf8'));
    }
    catch {
        return null;
    }
}
function readText(p) {
    try {
        return fs_1.default.readFileSync(p, 'utf8');
    }
    catch {
        return null;
    }
}
function hasRN(pkg) {
    return !!(pkg && ((pkg.dependencies && pkg.dependencies['react-native']) ||
        (pkg.devDependencies && pkg.devDependencies['react-native'])));
}
/** Walk up (max 5 levels) to find a package.json that depends on react-native. */
function findRoot(start) {
    let dir = path_1.default.resolve(start);
    for (let i = 0; i < 6; i++) {
        if (hasRN(readJSON(path_1.default.join(dir, 'package.json'))))
            return dir;
        const up = path_1.default.dirname(dir);
        if (up === dir)
            break;
        dir = up;
    }
    return null;
}
function installedRNVersion(root) {
    let dir = root;
    for (let i = 0; i < 6; i++) {
        const pkg = readJSON(path_1.default.join(dir, 'node_modules', 'react-native', 'package.json'));
        if (pkg)
            return pkg.version || null;
        const up = path_1.default.dirname(dir);
        if (up === dir)
            break;
        dir = up;
    }
    return null;
}
function detectAndroid(root, expoCfg) {
    const out = { present: fs_1.default.existsSync(path_1.default.join(root, 'android')), applicationId: null, hermesEnabled: null };
    if (out.present) {
        const gradle = readText(path_1.default.join(root, 'android/app/build.gradle')) ||
            readText(path_1.default.join(root, 'android/app/build.gradle.kts')) || '';
        const m = gradle.match(/applicationId\s*=?\s*["']([^"']+)["']/) || gradle.match(/namespace\s*=?\s*["']([^"']+)["']/);
        if (m)
            out.applicationId = m[1];
        const props = readText(path_1.default.join(root, 'android/gradle.properties')) || '';
        const h = props.match(/^\s*hermesEnabled\s*=\s*(true|false)/m);
        if (h)
            out.hermesEnabled = h[1] === 'true';
    }
    if (!out.applicationId && expoCfg && expoCfg.android && expoCfg.android.package)
        out.applicationId = expoCfg.android.package;
    return out;
}
function detectIOS(root, expoCfg) {
    const out = { present: fs_1.default.existsSync(path_1.default.join(root, 'ios')), appName: null, bundleId: null };
    if (out.present) {
        const proj = fs_1.default.readdirSync(path_1.default.join(root, 'ios')).find((f) => f.endsWith('.xcodeproj'));
        if (proj) {
            out.appName = proj.replace(/\.xcodeproj$/, '');
            const pbx = readText(path_1.default.join(root, 'ios', proj, 'project.pbxproj')) || '';
            const m = pbx.match(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([^";\s]+)"?;/);
            if (m)
                out.bundleId = m[1];
        }
    }
    if (!out.bundleId && expoCfg && expoCfg.ios && expoCfg.ios.bundleIdentifier)
        out.bundleId = expoCfg.ios.bundleIdentifier;
    return out;
}
function detectProject(cwd) {
    const root = findRoot(cwd);
    if (!root)
        return { isReactNative: false, cwd };
    const pkg = readJSON(path_1.default.join(root, 'package.json'));
    const declared = (pkg.dependencies && pkg.dependencies['react-native']) ||
        (pkg.devDependencies && pkg.devDependencies['react-native']);
    const appJson = readJSON(path_1.default.join(root, 'app.json'));
    const expoCfg = appJson && (appJson.expo || null);
    const isExpo = !!((pkg.dependencies && pkg.dependencies.expo) || expoCfg);
    return {
        isReactNative: true,
        root,
        name: pkg.name || path_1.default.basename(root),
        reactNativeVersion: installedRNVersion(root) || declared,
        reactNativeVersionSource: installedRNVersion(root) ? 'node_modules' : 'package.json (not installed)',
        expo: isExpo,
        config: {
            metroConfig: ['metro.config.js', 'metro.config.cjs', 'metro.config.ts'].find((f) => fs_1.default.existsSync(path_1.default.join(root, f))) || null,
            appJson: !!appJson,
        },
        android: detectAndroid(root, expoCfg),
        ios: detectIOS(root, expoCfg),
    };
}
