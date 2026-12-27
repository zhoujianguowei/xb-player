#!/usr/bin/env node
/**
 * 构建并打包 macOS 内嵌播放运行时（仅 macOS 主机可运行）。
 *
 * 用法:
 *   node scripts/stage-macos-embedded.mjs [--runtime=<libmpv前缀>] [--arch=arm64|x64] [--required]
 *
 * 前置条件:
 *   先用 scripts/build-macos-libmpv.mjs 从源码构建 libmpv 运行时前缀
 *   （含 include/mpv/*.h 与 lib/libmpv.2.dylib 及全部依赖）。
 *   前缀来源（按优先级）：--runtime 参数 > XIAOBAI_LIBMPV_PREFIX 环境变量
 *   > <repo>/.cache/libmpv-<arch>。
 *
 * 产物（resources/bin/darwin-<arch>/embedded/）:
 *   xiaobai_mpv.node        原生播放插件（Node-API，无需按 Electron rebuild）
 *   lib/*.dylib             libmpv 运行时闭包（install_name 重写为 @loader_path）
 *   runtime-manifest.json   版本/许可证清单（LGPL 源码发布依据）
 *
 * 流程: node-gyp 构建插件 → 收集 dylib 闭包（otool 传递依赖）→
 *       install_name_tool 重写（@loader_path）→ ad-hoc 签名 → 加载校验。
 *
 * 运行时前缀缺失时默认跳过（打包继续，应用回退到 mpv 子进程独立窗口模式）；
 * CI 发版用 --required 确保产物完整。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

function option(name, fallback) {
    const eq = argv.find((a) => a.startsWith(`--${name}=`));
    if (eq) return eq.slice(name.length + 3);
    const i = argv.indexOf(`--${name}`);
    if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
    return fallback;
}
const hasFlag = (name) => argv.includes(`--${name}`);

const arch = option('arch', process.arch === 'arm64' ? 'arm64' : 'x64');
const required = hasFlag('required');
const runtimePrefix = path.resolve(
    option('runtime', process.env.XIAOBAI_LIBMPV_PREFIX || path.join(ROOT, '.cache', `libmpv-${arch}`))
);
const outDir = path.join(ROOT, 'resources', 'bin', `darwin-${arch}`, 'embedded');
const libDir = path.join(outDir, 'lib');

const log = (...a) => console.log('[stage-embedded]', ...a);
const warn = (...a) => console.warn('[stage-embedded]', ...a);
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

function run(cmd, args, opts = {}) {
    return execFileSync(cmd, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 600000,
        ...opts,
    });
}

function fail(message) {
    throw new Error(message);
}

// ---------------------------------------------------------------------------
// dylib 闭包收集与 install_name 重写（与 prepare-mpv.mjs bundleMac 同源逻辑）
// ---------------------------------------------------------------------------

const SYSTEM_PREFIXES = ['/System/', '/usr/lib/'];

const isSystemDep = (dep) => SYSTEM_PREFIXES.some((prefix) => dep.startsWith(prefix));

function getDeps(file) {
    let out = '';
    try {
        out = run('otool', ['-L', file]);
    } catch {
        return [];
    }
    const result = [];
    for (const raw of out.split(/\r?\n/).slice(1)) {
        const m = raw.trim().match(/^(\S+)\s+\(compatibility version/);
        if (m) result.push(m[1]);
    }
    return result;
}

function getRpaths(file) {
    let out = '';
    try {
        out = run('otool', ['-l', file]);
    } catch {
        return [];
    }
    const rpaths = [];
    const lines = out.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim() !== 'cmd LC_RPATH') continue;
        for (let j = i + 1; j < Math.min(i + 5, lines.length); j++) {
            const m = lines[j].trim().match(/^path\s+(.+?)(?:\s+\(offset\s+\d+\))?$/);
            if (m) {
                rpaths.push(m[1]);
                break;
            }
        }
    }
    return rpaths;
}

function collectClosure(entryPath) {
    const searchDirs = new Set([path.join(runtimePrefix, 'lib'), path.dirname(entryPath)]);
    const resolveTokenPath = (token, originFile) => {
        if (token === '@loader_path') return path.dirname(originFile);
        if (token.startsWith('@loader_path/'))
            return path.join(path.dirname(originFile), token.slice('@loader_path/'.length));
        if (token === '@executable_path') return path.dirname(entryPath);
        if (token.startsWith('@executable_path/'))
            return path.join(path.dirname(entryPath), token.slice('@executable_path/'.length));
        return token;
    };

    const libs = new Map(); // basename -> source path（含入口 libmpv 自身）
    const queue = [entryPath];
    const visited = new Set();
    while (queue.length > 0) {
        const current = queue.shift();
        if (!current || visited.has(current) || !fs.existsSync(current)) continue;
        visited.add(current);
        const base = path.basename(current);
        if (!libs.has(base)) libs.set(base, current);
        for (const rpath of getRpaths(current)) {
            const dir = resolveTokenPath(rpath, current);
            try {
                if (fs.statSync(dir).isDirectory()) searchDirs.add(path.normalize(dir));
            } catch {
                // keep going
            }
        }
        for (const dep of getDeps(current)) {
            if (isSystemDep(dep)) continue;
            const depBase = path.posix.basename(dep);
            if (depBase === base) continue;
            let resolved = null;
            if (dep.startsWith('@loader_path/')) {
                const candidate = resolveTokenPath(dep, current);
                if (fs.existsSync(candidate)) resolved = candidate;
            } else if (dep.startsWith('@rpath/')) {
                const rel = dep.slice('@rpath/'.length);
                for (const dir of searchDirs) {
                    const candidate = path.join(dir, rel);
                    if (fs.existsSync(candidate)) {
                        resolved = candidate;
                        break;
                    }
                }
            } else if (dep.startsWith('/')) {
                if (fs.existsSync(dep)) resolved = dep;
            }
            if (!resolved && libs.has(depBase)) resolved = libs.get(depBase);
            if (!resolved) {
                warn(`未找到依赖 ${dep}（来自 ${base}），跳过`);
                continue;
            }
            if (!visited.has(resolved)) queue.push(resolved);
        }
    }
    return libs;
}

function stageDylibClosure(libs) {
    fs.mkdirSync(libDir, { recursive: true });
    const bundled = new Map(); // basename -> staged path
    let bytes = 0;
    for (const [base, sourcePath] of libs) {
        const dest = path.join(libDir, base);
        fs.copyFileSync(fs.realpathSync(sourcePath), dest);
        fs.chmodSync(dest, 0o755);
        bundled.set(base, dest);
        bytes += fs.statSync(dest).size;
    }
    return { bundled, bytes };
}

function rewriteInstallNames(entryFile, bundled) {
    // 1) 每个 staged dylib 的自身 id → @loader_path/<basename>
    for (const [base, dest] of bundled) {
        try {
            run('install_name_tool', ['-id', `@loader_path/${base}`, dest]);
        } catch (err) {
            warn(`install_name_tool -id ${base} 失败：${err.message}`);
        }
    }
    // 2) 依赖重写：凡指向闭包内库的依赖（绝对路径或 @rpath/@loader_path 形式）
    //    一律改为 staging 布局的相对形式。
    const changeDeps = (file, prefix) => {
        for (const dep of getDeps(file)) {
            if (isSystemDep(dep)) continue;
            const base = path.posix.basename(dep);
            if (!bundled.has(base)) continue;
            const desired = `${prefix}${base}`;
            if (dep === desired) continue;
            try {
                run('install_name_tool', ['-change', dep, desired, file]);
            } catch (err) {
                warn(`install_name_tool -change ${dep} 失败：${err.message}`);
            }
        }
    };
    // 插件在 embedded/，dylib 在 embedded/lib/ → @loader_path/lib/<basename>
    changeDeps(entryFile, '@loader_path/lib/');
    for (const dest of bundled.values()) {
        // dylib 之间同目录 → @loader_path/<basename>
        changeDeps(dest, '@loader_path/');
    }
}

function validateBundle(entryFile, bundled) {
    const files = [entryFile, ...bundled.values()];
    const problems = [];
    for (const file of files) {
        for (const dep of getDeps(file)) {
            if (isSystemDep(dep)) continue;
            if (dep.startsWith('@loader_path/') || dep.startsWith('@rpath/')) continue;
            problems.push(`${path.basename(file)} 仍依赖绝对路径 ${dep}`);
        }
    }
    if (problems.length > 0) {
        fail(['内嵌运行时链接校验失败：', ...problems].join('\n'));
    }
}

function signFiles(files) {
    for (const file of files) {
        try {
            run('codesign', ['--force', '--sign', '-', '--timestamp=none', file]);
        } catch {
            // ad-hoc 签名尽力而为
        }
    }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function main() {
    if (process.platform !== 'darwin') {
        warn('当前主机不是 macOS，跳过内嵌播放运行时打包（应用将使用 mpv 子进程模式）。');
        return;
    }
    if (process.arch !== arch) {
        if (required) {
            fail(`主机架构 ${process.arch} 与目标架构 ${arch} 不一致，无法在本机交叉构建插件。`);
        }
        warn(`主机架构 ${process.arch} 与目标架构 ${arch} 不一致，跳过内嵌播放运行时打包。`);
        return;
    }

    const libmpvCandidates = ['libmpv.2.dylib', 'libmpv.dylib']
        .map((name) => path.join(runtimePrefix, 'lib', name))
        .filter((p) => fs.existsSync(p));
    const headerPath = path.join(runtimePrefix, 'include', 'mpv', 'client.h');
    if (libmpvCandidates.length === 0 || !fs.existsSync(headerPath)) {
        const message =
            `未找到 libmpv 运行时前缀 ${runtimePrefix}` +
            `（需要 lib/libmpv.2.dylib 与 include/mpv/client.h）。\n` +
            `请先运行：node scripts/build-macos-libmpv.mjs ${arch} ${runtimePrefix}`;
        if (required) fail(message);
        warn(`${message}\n跳过内嵌播放运行时打包（应用将使用 mpv 子进程模式）。`);
        return;
    }
    const libmpvSource = libmpvCandidates[0];
    const libmpvName = path.basename(libmpvSource);

    // 1) node-gyp 构建原生插件
    const nodeGyp = path.join(ROOT, 'node_modules', '.bin', 'node-gyp');
    if (!fs.existsSync(nodeGyp)) {
        fail('缺少 node-gyp（npm i -D node-gyp node-addon-api 后重试）。');
    }
    log(`构建原生插件（libmpv：${libmpvSource}）...`);
    const buildEnv = {
        ...process.env,
        XIAOBAI_LIBMPV_INCLUDE_DIR: path.join(runtimePrefix, 'include'),
        XIAOBAI_LIBMPV_LIBRARY_DIR: path.join(runtimePrefix, 'lib'),
        XIAOBAI_LIBMPV_LIBRARY: libmpvName,
        MACOSX_DEPLOYMENT_TARGET: process.env.MACOSX_DEPLOYMENT_TARGET || '11.0',
    };
    run(process.execPath, [nodeGyp, 'rebuild', '--directory=native'], {
        cwd: ROOT,
        env: buildEnv,
        stdio: 'inherit',
    });
    const addonBuild = path.join(ROOT, 'native', 'build', 'Release', 'xiaobai_mpv.node');
    if (!fs.existsSync(addonBuild)) fail(`node-gyp 未产出插件：${addonBuild}`);

    // 2) 收集并 stage dylib 闭包
    log('收集 libmpv 运行时闭包...');
    const libs = collectClosure(libmpvSource);
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    const { bundled, bytes: libBytes } = stageDylibClosure(libs);

    // 3) 插件入箱 + install_name 重写 + 校验 + 签名
    const addonDest = path.join(outDir, 'xiaobai_mpv.node');
    fs.copyFileSync(addonBuild, addonDest);
    fs.chmodSync(addonDest, 0o755);
    rewriteInstallNames(addonDest, bundled);
    validateBundle(addonDest, bundled);
    signFiles([...bundled.values(), addonDest]);

    // 4) 加载校验：用当前 Node 直接 require 插件（Node-API ABI 与 Electron 一致）
    const loadCheck = run(process.execPath, [
        '-e',
        `const m = require(${JSON.stringify(addonDest)});
         if (typeof m.createPlayer !== 'function' || !m.isSupported()) {
           throw new Error('插件接口校验失败');
         }`,
    ]);
    log(`插件加载校验通过：${loadCheck.trim() || 'ok'}`);

    // 5) 运行时清单（LGPL 源码发布依据）
    const manifestSource = path.join(runtimePrefix, 'runtime-manifest.json');
    if (fs.existsSync(manifestSource)) {
        const manifest = JSON.parse(fs.readFileSync(manifestSource, 'utf8'));
        manifest.addon = {
            name: 'xiaobai_mpv.node',
            api: 'node-api',
            builtWith: `libmpv ${manifest.mpv?.version ?? 'unknown'}（${runtimePrefix}）`,
            stagedAt: new Date().toISOString(),
        };
        fs.writeFileSync(
            path.join(outDir, 'runtime-manifest.json'),
            `${JSON.stringify(manifest, null, 2)}\n`
        );
    } else {
        warn(`运行时前缀缺少 runtime-manifest.json（${manifestSource}）。`);
    }

    const totalBytes =
        libBytes + fs.statSync(addonDest).size;
    log(
        `darwin-${arch}: 已打包内嵌播放运行时 → ${path.relative(ROOT, outDir)}` +
            `（插件 + ${bundled.size} 个 dylib，共 ${mb(totalBytes)}）`
    );
}

try {
    main();
} catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
}