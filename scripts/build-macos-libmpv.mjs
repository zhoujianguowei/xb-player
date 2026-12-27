#!/usr/bin/env node
/**
 * 从源码构建 macOS 专用的 libmpv 运行时（仅 macOS 主机可运行）。
 *
 * 用法:
 *   node scripts/build-macos-libmpv.mjs <arm64|x64> <output-prefix>
 *
 * 产物（<output-prefix>）:
 *   include/mpv/*.h        libmpv 头文件（构建原生插件用）
 *   lib/libmpv.2.dylib     libmpv 共享库
 *   lib/*.dylib            FFmpeg / libplacebo / harfbuzz 等全部依赖
 *   runtime-manifest.json  版本与许可证清单（LGPL 源码发布依据）
 *
 * 构建策略与固定版本参照 IPTVnator 的 embedded-mpv 运行时构建
 * （MIT，见 scripts/embedded-mpv/ATTRIBUTION.md）：
 *   - 全部依赖从源码构建到同一 prefix，LGPL 兼容配置
 *     （mpv -Dgpl=false，FFmpeg --disable-gpl --disable-nonfree）；
 *   - 不依赖 Homebrew，避免引入绝对路径链接与版本漂移；
 *   - 构建后校验 dylib 链接（不允许指向 /opt/homebrew 等外部路径）
 *     与未解析符号。
 *
 * 构建耗时较长（FFmpeg + libplacebo + mpv，约 30-60 分钟/架构），
 * CI 用 actions/cache 按架构缓存 prefix。
 *
 * 需要: brew install meson ninja pkg-config（make/curl/tar/git 系统自带）。
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'node:url';
import { downloadPinnedSource } from './embedded-mpv/download-pinned-source.mjs';
import { applySourcePatches } from './embedded-mpv/macos-source-patches.mjs';
import { assertNoUnresolvedRuntimeSymbols } from './embedded-mpv/macos-runtime-symbols.mjs';

const rawArgs = process.argv.slice(2);
const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;
const [arch, rawPrefix] = args;
const validArchitectures = new Set(['arm64', 'x64']);
if (!validArchitectures.has(arch) || !rawPrefix) {
    console.error(
        'Usage: node scripts/build-macos-libmpv.mjs <arm64|x64> <output-prefix>\n' +
            '从源码构建固定版本的 LGPL 兼容 macOS libmpv 运行时。'
    );
    process.exit(1);
}
const macosDeploymentTarget =
    process.env.MACOSX_DEPLOYMENT_TARGET ?? '11.0';
// 脚本位于 <repo>/scripts/，仓库根为其上一级。
const workspaceRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..'
);
const buildRoot = path.resolve(
    process.env.XIAOBAI_LIBMPV_BUILD_ROOT ??
        path.join(os.tmpdir(), 'xiaobai-libmpv', arch)
);
const archiveRoot = path.join(buildRoot, 'archives');
const sourceRoot = path.join(buildRoot, 'sources');

const sourcePackages = [
    {
        id: 'freetype',
        version: '2.13.3',
        url: 'https://downloads.sourceforge.net/project/freetype/freetype2/2.13.3/freetype-2.13.3.tar.xz',
        mirrors: [
            'https://download.savannah.gnu.org/releases/freetype/freetype-2.13.3.tar.xz',
        ],
        expectedSha256:
            '0550350666d427c74daeb85d5ac7bb353acba5f76956395995311a9c6f063289',
        license: 'FreeType License or GPL-2.0-or-later',
    },
    {
        id: 'fribidi',
        version: '1.0.16',
        url: 'https://github.com/fribidi/fribidi/releases/download/v1.0.16/fribidi-1.0.16.tar.xz',
        mirrors: [
            'https://distfiles.macports.org/fribidi/fribidi-1.0.16.tar.xz',
        ],
        expectedSha256:
            '1b1cde5b235d40479e91be2f0e88a309e3214c8ab470ec8a2744d82a5a9ea05c',
        license: 'LGPL-2.1-or-later',
    },
    {
        id: 'harfbuzz',
        version: '8.5.0',
        url: 'https://github.com/harfbuzz/harfbuzz/releases/download/8.5.0/harfbuzz-8.5.0.tar.xz',
        expectedSha256:
            '77e4f7f98f3d86bf8788b53e6832fb96279956e1c3961988ea3d4b7ca41ddc27',
        license: 'MIT',
    },
    {
        id: 'libass',
        version: '0.17.3',
        url: 'https://github.com/libass/libass/releases/download/0.17.3/libass-0.17.3.tar.xz',
        expectedSha256:
            'eae425da50f0015c21f7b3a9c7262a910f0218af469e22e2931462fed3c50959',
        license: 'ISC',
    },
    {
        id: 'ffmpeg',
        version: '8.1',
        url: 'https://ffmpeg.org/releases/ffmpeg-8.1.tar.xz',
        expectedSha256:
            'b072aed6871998cce9b36e7774033105ca29e33632be5b6347f3206898e0756a',
        license: 'LGPL-compatible configuration',
    },
    {
        id: 'libplacebo',
        version: '7.360.1',
        tag: 'v7.360.1',
        gitUrl: 'https://github.com/haasn/libplacebo.git',
        license: 'LGPL-2.1-or-later',
    },
    {
        id: 'mpv',
        version: '0.41.0',
        url: 'https://github.com/mpv-player/mpv/archive/refs/tags/v0.41.0.tar.gz',
        expectedSha256:
            'ee21092a5ee427353392360929dc64645c54479aefdb5babc5cfbb5fad626209',
        license: 'LGPL-compatible configuration with -Dgpl=false',
    },
];
const packageById = new Map(sourcePackages.map((source) => [source.id, source]));

let appliedMpvPatches = [];
const parallelism =
    process.env.MAKEFLAGS?.match(/-j\s*(\d+)/)?.[1] ??
    String(os.cpus().length);

function log(message) {
    process.stdout.write(`[libmpv] ${message}\n`);
}

function run(command, commandArgs, options = {}) {
    log(`${command} ${commandArgs.join(' ')}`);
    const result = spawnSync(command, commandArgs, {
        cwd: options.cwd ?? workspaceRoot,
        env: options.env ?? buildEnv(currentPrefix),
        stdio: 'inherit',
        ...options,
    });
    if (result.status !== 0) {
        throw new Error(
            `${command} ${commandArgs.join(' ')} failed with status ${
                result.status ?? 1
            }.`
        );
    }
}

function commandExists(command) {
    const result = spawnSync('sh', ['-lc', `command -v ${command}`], {
        stdio: 'ignore',
    });
    return result.status === 0;
}

function buildEnv(prefix = '') {
    const { GH_TOKEN: _githubToken, ...environment } = process.env;
    if (!prefix) {
        // prefix 尚未确定（下载/解压阶段）：干净的宿主环境 + deployment target
        return {
            ...environment,
            MACOSX_DEPLOYMENT_TARGET: macosDeploymentTarget,
        };
    }
    const pkgConfigDirs = [
        path.join(prefix, 'lib', 'pkgconfig'),
        path.join(prefix, 'share', 'pkgconfig'),
    ].join(path.delimiter);
    return {
        ...environment,
        PATH: [path.join(prefix, 'bin'), process.env.PATH]
            .filter(Boolean)
            .join(path.delimiter),
        PKG_CONFIG_PATH: pkgConfigDirs,
        PKG_CONFIG_LIBDIR: pkgConfigDirs,
        CMAKE_PREFIX_PATH: prefix,
        DYLD_LIBRARY_PATH: path.join(prefix, 'lib'),
        MACOSX_DEPLOYMENT_TARGET: macosDeploymentTarget,
        CFLAGS: [`-I${path.join(prefix, 'include')}`, process.env.CFLAGS]
            .filter(Boolean)
            .join(' '),
        LDFLAGS: [`-L${path.join(prefix, 'lib')}`, process.env.LDFLAGS]
            .filter(Boolean)
            .join(' '),
    };
}

function ensureTools() {
    if (process.platform !== 'darwin') {
        throw new Error('libmpv 运行时构建仅支持在 macOS 上进行。');
    }
    const requiredCommands = [
        'curl',
        'tar',
        'make',
        'meson',
        'ninja',
        'pkg-config',
        'git',
    ];
    const missing = requiredCommands.filter((command) => !commandExists(command));
    if (missing.length > 0) {
        throw new Error(
            `缺少构建工具：${missing.join(', ')}（macOS 上执行 brew install meson ninja pkg-config）`
        );
    }
}

function archivePathFor(sourcePackage) {
    const extension = sourcePackage.url.endsWith('.tar.xz')
        ? '.tar.xz'
        : '.tar.gz';
    return path.join(
        archiveRoot,
        `${sourcePackage.id}-${sourcePackage.version}${extension}`
    );
}

function sourcePathFor(packageId) {
    return path.join(sourceRoot, packageId);
}

function runCapture(command, commandArgs, options = {}) {
    const result = spawnSync(command, commandArgs, {
        cwd: options.cwd ?? workspaceRoot,
        env: options.env ?? buildEnv(currentPrefix),
        encoding: 'utf8',
        stdio: 'pipe',
        ...options,
    });
    if (result.status !== 0) {
        const stderr = result.stderr ? `\n${result.stderr}` : '';
        throw new Error(
            `${command} ${commandArgs.join(' ')} failed with status ${
                result.status ?? 1
           }.${stderr}`
        );
    }
    return result.stdout.trim();
}

function cloneGitSource(sourcePackage) {
    const packageSourcePath = sourcePathFor(sourcePackage.id);
    fs.rmSync(packageSourcePath, { recursive: true, force: true });
    run('git', [
        'clone',
        '--depth',
        '1',
        '--branch',
        sourcePackage.tag,
        sourcePackage.gitUrl,
        packageSourcePath,
    ]);
    run(
        'git',
        [
            'submodule',
            'update',
            '--init',
            '--depth',
            '1',
            '3rdparty/glad',
            '3rdparty/jinja',
            '3rdparty/markupsafe',
            '3rdparty/fast_float',
            '3rdparty/Vulkan-Headers',
        ],
        { cwd: packageSourcePath }
    );
    sourcePackage.gitCommit = runCapture('git', ['rev-parse', 'HEAD'], {
        cwd: packageSourcePath,
    });
    sourcePackage.submodules = runCapture(
        'git',
        [
            'submodule',
            'status',
            '3rdparty/glad',
            '3rdparty/jinja',
            '3rdparty/markupsafe',
            '3rdparty/fast_float',
            '3rdparty/Vulkan-Headers',
        ],
        { cwd: packageSourcePath }
    )
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
}

function downloadSources() {
    fs.mkdirSync(archiveRoot, { recursive: true });
    fs.mkdirSync(sourceRoot, { recursive: true });
    for (const sourcePackage of sourcePackages) {
        if (sourcePackage.gitUrl) {
            cloneGitSource(sourcePackage);
            continue;
        }
        const archivePath = archivePathFor(sourcePackage);
        const { sourceSha256, sourceUrl, sourceUrls } = downloadPinnedSource({
            archivePath,
            expectedSha256: sourcePackage.expectedSha256,
            urls: [sourcePackage.url, ...(sourcePackage.mirrors ?? [])],
            download: ({ destinationPath, url }) => {
                run('curl', [
                    '--fail',
                    '--location',
                    '--retry',
                    '3',
                    '--retry-all-errors',
                    '--connect-timeout',
                    '30',
                    '--proto',
                    '=https',
                    '--tlsv1.2',
                    '--output',
                    destinationPath,
                    url,
                ]);
            },
        });
        const packageSourcePath = sourcePathFor(sourcePackage.id);
        fs.rmSync(packageSourcePath, { recursive: true, force: true });
        fs.mkdirSync(packageSourcePath, { recursive: true });
        run('tar', [
            '-xf',
            archivePath,
            '-C',
            packageSourcePath,
            '--strip-components',
            '1',
        ]);
        sourcePackage.sha256 = sourceSha256;
        sourcePackage.sourceUrl = sourceUrl;
        sourcePackage.sourceUrls = sourceUrls;
    }
}

function configureMakeInstall(packageId, configureArgs, prefix) {
    const packageSourcePath = sourcePathFor(packageId);
    run('./configure', [`--prefix=${prefix}`, ...configureArgs], {
        cwd: packageSourcePath,
    });
    run('make', [`-j${parallelism}`], { cwd: packageSourcePath });
    run('make', ['install'], { cwd: packageSourcePath });
}

function mesonInstall(packageId, mesonArgs, prefix) {
    const packageSourcePath = sourcePathFor(packageId);
    const buildDir = path.join(packageSourcePath, 'build-xiaobai');
    fs.rmSync(buildDir, { recursive: true, force: true });
    run(
        'meson',
        [
            'setup',
            buildDir,
            `--prefix=${prefix}`,
            '--libdir=lib',
            '--buildtype=release',
            '--default-library=shared',
            ...mesonArgs,
        ],
        { cwd: packageSourcePath }
    );
    run('meson', ['compile', '-C', buildDir], { cwd: packageSourcePath });
    run('meson', ['install', '-C', buildDir], { cwd: packageSourcePath });
}

function listDylibs(directoryPath) {
    if (!fs.existsSync(directoryPath)) {
        return [];
    }
    return fs
        .readdirSync(directoryPath, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.dylib'))
        .map((entry) => path.join(directoryPath, entry.name))
        .sort();
}

function validateRuntimeLinks(prefix) {
    if (!commandExists('otool')) {
        log('Skipping otool validation because otool is unavailable.');
        return;
    }
    const libDir = path.join(prefix, 'lib');
    const errors = [];
    const allowedSystemPrefixes = ['/System/Library/', '/usr/lib/'];
    const forbiddenPrefixes = ['/opt/homebrew/', '/usr/local/'];
    for (const dylibPath of listDylibs(libDir)) {
        const result = spawnSync('otool', ['-L', dylibPath], {
            encoding: 'utf8',
            stdio: 'pipe',
        });
        if (result.status !== 0) {
            errors.push(`Unable to inspect ${dylibPath}: ${result.stderr}`);
            continue;
        }
        for (const dependencyPath of result.stdout
            .split(/\r?\n/)
            .slice(1)
            .map((line) => line.trim().split(/\s+\(/)[0])
            .filter(Boolean)) {
            if (
                allowedSystemPrefixes.some((prefixValue) =>
                    dependencyPath.startsWith(prefixValue)
                ) ||
                dependencyPath.startsWith('@loader_path/') ||
                dependencyPath.startsWith('@rpath/') ||
                dependencyPath.startsWith(prefix)
            ) {
                continue;
            }
            if (
                forbiddenPrefixes.some((prefixValue) =>
                    dependencyPath.startsWith(prefixValue)
                )
            ) {
                errors.push(`${dylibPath} links to forbidden ${dependencyPath}`);
                continue;
            }
            if (path.isAbsolute(dependencyPath)) {
                errors.push(`${dylibPath} links to external ${dependencyPath}`);
            }
        }
    }
    if (errors.length > 0) {
        throw new Error(['libmpv 运行时链接校验失败。', ...errors].join('\n'));
    }
}

function validateRuntimeSymbols(prefix) {
    if (!commandExists('nm')) {
        log('Skipping symbol validation because nm is unavailable.');
        return;
    }
    assertNoUnresolvedRuntimeSymbols(listDylibs(path.join(prefix, 'lib')));
}

function sourceMetadata(packageId) {
    const sourcePackage = packageById.get(packageId);
    return {
        version: sourcePackage.version,
        sourceUrl:
            sourcePackage.sourceUrl ??
            sourcePackage.url ??
            sourcePackage.gitUrl,
        ...(sourcePackage.sourceUrls
            ? { sourceUrls: sourcePackage.sourceUrls }
            : {}),
        ...(sourcePackage.tag ? { sourceTag: sourcePackage.tag } : {}),
        ...(sourcePackage.sha256
            ? { sourceSha256: sourcePackage.sha256 }
            : {}),
        ...(sourcePackage.gitCommit
            ? { sourceGitCommit: sourcePackage.gitCommit }
            : {}),
        ...(sourcePackage.submodules
            ? { sourceSubmodules: sourcePackage.submodules }
            : {}),
        license: sourcePackage.license,
    };
}

function writeManifest(prefix, arch) {
    const manifest = {
        origin: 'vendored-lgpl-source-build',
        arch,
        generatedAt: new Date().toISOString(),
        macosDeploymentTarget,
        buildHost: {
            platform: process.platform,
            arch: process.arch,
        },
        packages: Object.fromEntries(
            sourcePackages.map((sourcePackage) => [
                sourcePackage.id,
                sourceMetadata(sourcePackage.id),
            ])
        ),
        ffmpeg: {
            ...sourceMetadata('ffmpeg'),
            licensePolicy: 'LGPL, built without --enable-gpl and --enable-nonfree',
            configureFlags: ffmpegConfigureFlagsFor(prefix),
        },
        mpv: {
            ...sourceMetadata('mpv'),
            licensePolicy:
                'LGPL-compatible libmpv, built with -Dlibmpv=true -Dgpl=false',
            mesonFlags: mpvMesonFlags(),
            localPatches: appliedMpvPatches,
        },
        sourceDistribution:
            'Attach the downloaded source archives, the libplacebo git checkout metadata, this manifest, and any local patches with the macOS binary release.',
    };
    fs.writeFileSync(
        path.join(prefix, 'runtime-manifest.json'),
        `${JSON.stringify(manifest, null, 2)}\n`
    );
}

// FFmpeg/mpv 的构建参数在 prefix 确定后才能展开（--prefix=...），
// 这里按 IPTVnator 的已验证组合给出。
function ffmpegConfigureFlagsFor(prefix) {
    return [
        `--prefix=${prefix}`,
        '--enable-shared',
        '--disable-static',
        '--disable-doc',
        '--disable-debug',
        '--disable-programs',
        '--disable-autodetect',
        '--disable-gpl',
        '--disable-nonfree',
        '--enable-pic',
        '--enable-securetransport',
        '--enable-audiotoolbox',
        '--enable-videotoolbox',
    ];
}

function mpvMesonFlags() {
    return [
        '-Dgpl=false',
        '-Dlibmpv=true',
        '-Dcplayer=false',
        '-Dbuild-date=false',
        '-Dtests=false',
        '-Dlua=disabled',
        '-Djavascript=disabled',
        '-Dcplugins=disabled',
        '-Dmanpage-build=disabled',
        '-Dhtml-build=disabled',
        '-Dpdf-build=disabled',
        '-Dlibarchive=disabled',
        '-Dlibbluray=disabled',
        '-Ddvdnav=disabled',
        '-Dcdda=disabled',
        '-Ddvbin=disabled',
        '-Djpeg=disabled',
        '-Dlcms2=disabled',
        '-Drubberband=disabled',
        '-Duchardet=disabled',
        '-Dzimg=disabled',
        '-Dvulkan=disabled',
        '-Dshaderc=disabled',
        '-Dspirv-cross=disabled',
        '-Dcocoa=disabled',
        '-Dgl-cocoa=disabled',
        '-Dmacos-cocoa-cb=disabled',
        '-Dswift-build=disabled',
        '-Dplain-gl=enabled',
        // 零拷贝 VideoToolbox 解码直接进嵌入方 GL 上下文（补丁 0004）；
        // 没有它每一帧都要经系统内存拷贝（videotoolbox-copy）。
        '-Dvideotoolbox-gl=enabled',
        // mpv 默认 b_lundef=false 会把未解析符号按扁平命名空间链接，
        // 运行时解析为 NULL（IPTVnator #2487 同类问题）。
        '-Db_lundef=true',
    ];
}

let currentPrefix = '';

function buildRuntime(prefix) {
    fs.rmSync(prefix, { recursive: true, force: true });
    fs.mkdirSync(prefix, { recursive: true });

    configureMakeInstall('freetype', ['--enable-shared', '--disable-static'], prefix);
    configureMakeInstall('fribidi', ['--enable-shared', '--disable-static'], prefix);
    mesonInstall('harfbuzz', [
        '-Dglib=disabled',
        '-Dgobject=disabled',
        '-Dcairo=disabled',
        '-Dchafa=disabled',
        '-Dicu=disabled',
        '-Dfreetype=enabled',
        '-Dtests=disabled',
        '-Dintrospection=disabled',
        '-Ddocs=disabled',
        '-Dutilities=disabled',
        '-Dbenchmark=disabled',
    ], prefix);
    configureMakeInstall('libass', [
        '--enable-shared',
        '--disable-static',
        '--disable-fontconfig',
        '--enable-coretext',
        '--disable-libunibreak',
    ], prefix);

    const ffmpegSourcePath = sourcePathFor('ffmpeg');
    run('./configure', ffmpegConfigureFlagsFor(prefix), { cwd: ffmpegSourcePath });
    run('make', [`-j${parallelism}`], { cwd: ffmpegSourcePath });
    run('make', ['install'], { cwd: ffmpegSourcePath });

    mesonInstall('libplacebo', [
        '-Dopengl=enabled',
        '-Dvulkan=disabled',
        '-Dvk-proc-addr=disabled',
        '-Dglslang=disabled',
        '-Dshaderc=disabled',
        '-Dlcms=disabled',
        '-Ddovi=disabled',
        '-Dlibdovi=disabled',
        '-Ddemos=false',
        '-Dtests=false',
        '-Dbench=false',
        '-Dfuzz=false',
        '-Dunwind=disabled',
        '-Dxxhash=disabled',
    ], prefix);
    mesonInstall('mpv', mpvMesonFlags(), prefix);
}

try {
    ensureTools();
    const prefix = path.resolve(rawPrefix);
    currentPrefix = prefix;
    fs.mkdirSync(buildRoot, { recursive: true });
    downloadSources();
    appliedMpvPatches = applySourcePatches({
        packageId: 'mpv',
        sourcePath: sourcePathFor('mpv'),
        workspaceRoot,
    });
    for (const patch of appliedMpvPatches) {
        log(`Applied mpv source patch ${patch.name}`);
    }
    buildRuntime(prefix);
    validateRuntimeLinks(prefix);
    validateRuntimeSymbols(prefix);
    writeManifest(prefix, arch);
    log(`libmpv 运行时就绪：${prefix}`);
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
}