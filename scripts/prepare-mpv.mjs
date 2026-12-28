#!/usr/bin/env node
/**
 * Bundle the mpv playback core into resources/bin/<platform>-<arch>/ so that
 * packaged builds are self-contained and end users do not need to install mpv.
 *
 * Usage:
 *   node scripts/prepare-mpv.mjs [--platform=linux|win32|darwin] [--arch=x64|arm64] [--force] [--mac-archive]
 *
 * Behaviour:
 *   - linux (native host):  copies the system mpv plus all non-glibc shared libraries into
 *                           resources/bin/linux-<arch>/{mpv,lib/*.so*}
 *   - win32:                on Windows copies mpv.exe from PATH; on other hosts tries to download
 *                           the latest shinchiro/mpv-winbuild-cmake build from GitHub (needs 7z)
 *   - darwin:               with --mac-archive downloads the official mpv macOS release zip
 *                           (mpv-v0.42.0-macos-15-{intel,arm}.zip) and preserves its bundle layout
 *                           (<out>/mpv, lib/, Frameworks/libMoltenVK.dylib, Resources/vulkan/);
 *                           otherwise copies Homebrew/system mpv and its dylibs (rewrites install
 *                           names), falling back to the official release archive when no mpv is found.
 *
 * If a platform cannot be prepared automatically a warning is printed and packaging continues
 * (the app will fall back to a system mpv at runtime, or you can place mpv manually).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)

function option(name, fallback) {
  const eq = argv.find((a) => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = argv.indexOf(`--${name}`)
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1]
  return fallback
}
const hasFlag = (name) => argv.includes(`--${name}`)

const platform = option('platform', process.platform)
const arch = option('arch', process.arch === 'arm64' ? 'arm64' : 'x64')
const force = hasFlag('force')
const macArchive = hasFlag('mac-archive') || process.env.MPV_MAC_ARCHIVE === '1'
const exeName = platform === 'win32' ? 'mpv.exe' : 'mpv'
const outDir = path.join(ROOT, 'resources', 'bin', `${platform}-${arch}`)
const target = path.join(outDir, exeName)

const log = (...a) => console.log('[prepare-mpv]', ...a)
const warn = (...a) => console.warn('[prepare-mpv]', ...a)
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, ...opts })
}

function which(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  for (const d of dirs) {
    const p = path.join(d, name)
    try {
      if (fs.statSync(p).isFile()) return p
    } catch {
      // keep looking
    }
  }
  return null
}

function listFiles(dir) {
  const out = []
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) out.push(...listFiles(full))
    else out.push(full)
  }
  return out
}

// ---------------------------------------------------------------------------
// Linux: copy mpv + every non-glibc shared library listed by ldd into lib/
// ---------------------------------------------------------------------------
const GLIBC_LIBS = new Set([
  'libc.so.6',
  'libm.so.6',
  'libdl.so.2',
  'libpthread.so.0',
  'librt.so.1',
  'libresolv.so.2',
  'libutil.so.1',
  'libanl.so.1',
  'libnss_files.so.2',
  'libnss_dns.so.2'
])

function bundleLinux() {
  const overrideMpv = process.env.MPV_BIN_OVERRIDE || ''
  const extraLibPath = process.env.MPV_EXTRA_LIB_PATH || ''
  let sysMpv = ''
  if (overrideMpv) {
    if (!fs.existsSync(overrideMpv)) throw new Error(`MPV_BIN_OVERRIDE 指向的 mpv 不存在：${overrideMpv}`)
    sysMpv = overrideMpv
  } else {
    if (process.platform !== 'linux' || process.arch !== arch) {
      warn(`当前主机为 ${process.platform}-${process.arch}，无法自动准备 linux-${arch} 的 mpv。`)
      warn(`请手动把 mpv 放到 resources/bin/${platform}-${arch}/mpv（如需动态库可放在同目录 lib/ 下）。`)
      return false
    }
    sysMpv = which('mpv') || (fs.existsSync('/usr/bin/mpv') ? '/usr/bin/mpv' : null)
    if (!sysMpv) {
      warn('系统中没有找到 mpv。请先安装 mpv（如 sudo apt install mpv）或运行 scripts/build-linux-mpv.sh 构建精简版 mpv。')
      return false
    }
  }
  const realMpv = fs.realpathSync(sysMpv)
  fs.rmSync(outDir, { recursive: true, force: true })
  const libDir = path.join(outDir, 'lib')
  fs.mkdirSync(libDir, { recursive: true })
  fs.copyFileSync(realMpv, target)
  fs.chmodSync(target, 0o755)

  let lddOut
  try {
    const env = { ...process.env }
    if (extraLibPath) {
      env.LD_LIBRARY_PATH = extraLibPath + (env.LD_LIBRARY_PATH ? `:${env.LD_LIBRARY_PATH}` : '')
    }
    lddOut = run('ldd', [realMpv], { env })
  } catch (err) {
    throw new Error(`ldd 执行失败：${err.message}`)
  }

  const copied = new Set()
  let bytes = 0
  for (const raw of lddOut.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('linux-vdso') || line.includes('statically linked') || line.includes('not a dynamic executable')) {
      continue
    }
    if (line.includes('=> not found')) {
      throw new Error(`系统 mpv 缺少动态库：${line}`)
    }
    let name
    let resolved
    let m = line.match(/^(\S+)\s+=>\s+(\S+)\s+\(0x/)
    if (m) {
      name = m[1]
      resolved = m[2]
    } else {
      m = line.match(/^(\/\S+)\s+\(0x/)
      if (!m) continue
      resolved = m[1]
      name = path.basename(resolved)
    }
    if (!path.isAbsolute(resolved)) continue
    if (/^ld-linux/.test(name) || /^ld-linux/.test(path.basename(resolved))) continue
    if (GLIBC_LIBS.has(name) || GLIBC_LIBS.has(path.basename(resolved))) continue
    if (copied.has(name)) continue
    copied.add(name)
    try {
      const dest = path.join(libDir, name)
      fs.copyFileSync(fs.realpathSync(resolved), dest)
      bytes += fs.statSync(dest).size
    } catch (err) {
      warn(`复制动态库 ${name} 失败：${err.message}`)
    }
  }

  // Sanity check: run the bundled binary with its bundled libraries.
  const env = { ...process.env, LD_LIBRARY_PATH: libDir + (process.env.LD_LIBRARY_PATH ? `:${process.env.LD_LIBRARY_PATH}` : '') }
  const versionLine = run(target, ['--version'], { env }).split(/\r?\n/)[0] ?? ''
  log(`linux-${arch}: 已打包 ${versionLine} + ${copied.size} 个动态库（${mb(bytes)}）→ ${path.relative(ROOT, outDir)}`)
  return true
}

// ---------------------------------------------------------------------------
// Windows: copy local mpv.exe or download shinchiro's build from GitHub
// ---------------------------------------------------------------------------
async function fetchBuffer(url, { attempts = 3 } = {}) {
  let lastError = null
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'xiaobai-player-mpv-bundler' },
        redirect: 'follow',
        signal: AbortSignal.timeout(180000),
      })
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} ${url}`)
        err.status = res.status
        throw err
      }
      return Buffer.from(await res.arrayBuffer())
    } catch (err) {
      lastError = err
      const status = err?.status
      // 4xx（429 限流除外）是确定性错误，重试没有意义
      if (status >= 400 && status < 500 && status !== 429) throw err
      if (attempt < attempts) {
        const delayMs = attempt * 2000
        warn(`下载失败（第 ${attempt}/${attempts} 次）：${err?.message || err}，${delayMs}ms 后重试 ${url}`)
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
  }
  throw lastError
}

// mpv.exe statically imports vulkan-1.dll. Electron bundles a Vulkan loader next to
// its executable; when preparing on Windows copy it beside mpv.exe so the bundled
// mpv works even if the machine has no system-wide vulkan-1.dll (runtime also looks
// in the Electron app directory as a fallback).
function copyElectronVulkanLoader() {
  if (platform !== 'win32') return
  const dest = path.join(outDir, 'vulkan-1.dll')
  if (fs.existsSync(dest)) return
  const src = path.join(ROOT, 'node_modules', 'electron', 'dist', 'vulkan-1.dll')
  try {
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dest)
      log(`win32-${arch}: 已附带 Vulkan 加载器 vulkan-1.dll`)
    }
  } catch (err) {
    warn(`复制 vulkan-1.dll 失败（运行时将从 Electron 目录加载）：${err.message}`)
  }
}

async function bundleWindows() {
  if (process.platform === 'win32' && process.arch === arch) {
    const sysMpv = which('mpv.exe')
    if (sysMpv) {
      fs.rmSync(outDir, { recursive: true, force: true })
      fs.mkdirSync(outDir, { recursive: true })
      fs.copyFileSync(fs.realpathSync(sysMpv), target)
      // Copy DLLs next to the system mpv.exe if it is a shared build.
      const srcDir = path.dirname(fs.realpathSync(sysMpv))
      let count = 0
      for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (ent.isFile() && /\.(dll|exe)$/i.test(ent.name) && ent.name.toLowerCase() !== 'mpv.exe') {
          fs.copyFileSync(path.join(srcDir, ent.name), path.join(outDir, ent.name))
          count++
        }
      }
      copyElectronVulkanLoader()
      log(`win32-${arch}: 已从系统 PATH 复制 mpv.exe（附带 ${count} 个文件）→ ${path.relative(ROOT, outDir)}`)
      return true
    }
  }

  const override = process.env.MPV_WIN_URL
  let asset = null
  let url = override || ''
  if (!url) {
    const apiUrl = 'https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest'
    const rel = JSON.parse((await fetchBuffer(apiUrl)).toString('utf8'))
    const re = arch === 'arm64' ? /^mpv-aarch64-.*\.7z$/i : /^mpv-x86_64-.*\.7z$/i
    asset = (rel.assets || []).find((a) => re.test(a.name) && !a.name.startsWith('mpv-dev') && !/-v3-/.test(a.name))
    if (!asset) throw new Error('未在 shinchiro/mpv-winbuild-cmake 最新版本中找到 Windows mpv 构建产物')
    url = asset.browser_download_url
  }
  log(`win32-${arch}: 从 GitHub 下载 ${asset?.name || url}（${asset ? mb(asset.size) : '?'}）...`)
  const archiveBuf = await fetchBuffer(url)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaobai-mpv-win-'))
  try {
    const archive = path.join(tmp, 'mpv.7z')
    fs.writeFileSync(archive, archiveBuf)
    const sevenZip = which('7z') || which('7za') || which('7z.exe') || which('7za.exe')
    if (!sevenZip) throw new Error('解压 Windows mpv 压缩包需要 7z / 7za，请安装 7-Zip 后重试，或手动把 mpv.exe 放到 resources/bin/win32-' + arch + '/')
    const extractDir = path.join(tmp, 'extract')
    fs.mkdirSync(extractDir, { recursive: true })
    run(sevenZip, ['x', '-y', `-o${extractDir}`, archive], { timeout: 300000 })
    const mpvExe = listFiles(extractDir).find((f) => path.basename(f).toLowerCase() === 'mpv.exe')
    if (!mpvExe) throw new Error('压缩包中没有找到 mpv.exe')
    const srcDir = path.dirname(mpvExe)
    fs.rmSync(outDir, { recursive: true, force: true })
    fs.mkdirSync(outDir, { recursive: true })
    fs.copyFileSync(mpvExe, target)
    let count = 0
    for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.toLowerCase() !== 'mpv.exe' && /\.(dll|exe)$/i.test(ent.name)) {
        fs.copyFileSync(path.join(srcDir, ent.name), path.join(outDir, ent.name))
        count++
      }
    }
    copyElectronVulkanLoader()
    log(`win32-${arch}: 已打包 mpv.exe（附带 ${count} 个文件）→ ${path.relative(ROOT, outDir)}`)
    return true
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// macOS: official mpv release archive (Intel + Apple Silicon)
// Downloads mpv-v0.42.0-macos-15-{intel,arm}.zip, which contains mpv.app with
// Contents/MacOS/{mpv,lib/*}, Frameworks/libMoltenVK.dylib and a Vulkan ICD json.
// The binary already references @executable_path/lib/*, so copying the layout as
// <out>/{mpv,lib,Frameworks,Resources} is enough; no install_name_tool needed.
// ---------------------------------------------------------------------------
async function bundleMacFromRelease() {
  const version = process.env.MPV_MACOS_VERSION || 'v0.42.0'
  const archTag = arch === 'arm64' ? 'arm' : 'intel'
  const url =
    process.env.MPV_MACOS_URL ||
    `https://github.com/mpv-player/mpv/releases/download/${version}/mpv-${version}-macos-15-${archTag}.zip`
  log(`darwin-${arch}: 从官方 Release 下载 ${url} ...`)
  const archiveBuf = await fetchBuffer(url)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-mpv-mac-'))
  try {
    const archive = path.join(tmp, 'mpv.zip')
    fs.writeFileSync(archive, archiveBuf)
    const extractDir = path.join(tmp, 'extract')
    fs.mkdirSync(extractDir, { recursive: true })
    const unzip = which('unzip') || '/usr/bin/unzip'
    run(unzip, ['-q', '-o', archive, '-d', extractDir], { timeout: 300000 })
    const tarball = listFiles(extractDir).find((f) => path.basename(f) === 'mpv.tar.gz')
    if (!tarball) throw new Error('macOS mpv 压缩包中未找到 mpv.tar.gz')
    run('tar', ['-xzf', tarball, '-C', extractDir], { timeout: 300000 })

    const contents = path.join(extractDir, 'mpv.app', 'Contents')
    const srcBin = path.join(contents, 'MacOS', 'mpv')
    const srcLib = path.join(contents, 'MacOS', 'lib')
    const srcFrameworks = path.join(contents, 'Frameworks')
    const srcVulkan = path.join(contents, 'Resources', 'vulkan')
    if (!fs.existsSync(srcBin)) throw new Error('macOS mpv 压缩包中未找到 mpv.app/Contents/MacOS/mpv')
    if (!fs.existsSync(srcLib)) throw new Error('macOS mpv 压缩包中未找到 mpv.app/Contents/MacOS/lib')

    fs.rmSync(outDir, { recursive: true, force: true })
    fs.mkdirSync(path.join(outDir, 'lib'), { recursive: true })
    fs.copyFileSync(srcBin, target)
    fs.chmodSync(target, 0o755)

    let libCount = 0
    let bytes = fs.statSync(target).size
    for (const ent of fs.readdirSync(srcLib, { withFileTypes: true })) {
      if (!ent.isFile() || ent.name.startsWith('._') || ent.name === '.gitkeep') continue
      const dest = path.join(outDir, 'lib', ent.name)
      fs.copyFileSync(path.join(srcLib, ent.name), dest)
      fs.chmodSync(dest, 0o755)
      libCount++
      bytes += fs.statSync(dest).size
    }
    if (fs.existsSync(srcFrameworks)) {
      const fwDest = path.join(outDir, 'Frameworks')
      fs.mkdirSync(fwDest, { recursive: true })
      for (const ent of fs.readdirSync(srcFrameworks, { withFileTypes: true })) {
        if (!ent.isFile() || ent.name.startsWith('._')) continue
        const dest = path.join(fwDest, ent.name)
        fs.copyFileSync(path.join(srcFrameworks, ent.name), dest)
        fs.chmodSync(dest, 0o755)
        bytes += fs.statSync(dest).size
      }
    }
    if (fs.existsSync(srcVulkan)) {
      fs.cpSync(srcVulkan, path.join(outDir, 'Resources', 'vulkan'), { recursive: true })
    }

    let versionLine = ''
    if (process.platform === 'darwin') {
      // Best-effort ad-hoc signing after copying so Gatekeeper/AMFI accepts them.
      const signFiles = [target, ...listFiles(path.join(outDir, 'lib'))]
      const fwDir = path.join(outDir, 'Frameworks')
      if (fs.existsSync(fwDir)) signFiles.push(...listFiles(fwDir))
      for (const file of signFiles) {
        try {
          run('codesign', ['--force', '--sign', '-', '--timestamp=none', file])
        } catch {
          // ad-hoc signing is best effort
        }
      }
      const env = { ...process.env, DYLD_LIBRARY_PATH: path.join(outDir, 'lib') }
      versionLine = run(target, ['--version'], { env, stdio: ['ignore', 'pipe', 'pipe'] }).split(/\r?\n/)[0] ?? ''
      const vdHelp = run(target, ['--no-config', '--vd=help'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      if (!/\blibdav1d\b/.test(vdHelp)) throw new Error('随包 mpv 未包含 libdav1d AV1 解码器')
    }
    log(
      `darwin-${arch}: 已打包 ${versionLine || version} + ${libCount} 个 dylib（${mb(bytes)}，官方 Release 构建）→ ${path.relative(ROOT, outDir)}`
    )
    return true
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// macOS: copy Homebrew/system mpv + dylibs and rewrite install names
// ---------------------------------------------------------------------------
function bundleMac() {
  if (process.platform !== 'darwin' || process.arch !== arch) {
    warn(`当前主机为 ${process.platform}-${process.arch}，无法自动准备 darwin-${arch} 的 mpv。`)
    warn('在 macOS 上先执行 brew install mpv 后重新运行本脚本即可自动打包；或手动放置 resources/bin/darwin-' + arch + '/mpv')
    return false
  }
  const sysMpv = which('mpv') || ['/opt/homebrew/bin/mpv', '/usr/local/bin/mpv'].find((p) => fs.existsSync(p))
  if (!sysMpv) {
    warn('系统中没有找到 mpv，请先执行 brew install mpv，或手动放置 resources/bin/darwin-' + arch + '/mpv')
    return false
  }
  const realMpv = fs.realpathSync(sysMpv)
  fs.rmSync(outDir, { recursive: true, force: true })
  const libDir = path.join(outDir, 'lib')
  fs.mkdirSync(libDir, { recursive: true })
  fs.copyFileSync(realMpv, target)
  fs.chmodSync(target, 0o755)

  const isSystemDep = (dep) => dep.startsWith('/System/') || dep.startsWith('/usr/lib/')

  const getDeps = (file) => {
    let out = ''
    try {
      out = run('otool', ['-L', file])
    } catch {
      return []
    }
    const result = []
    for (const raw of out.split(/\r?\n/).slice(1)) {
      const m = raw.trim().match(/^(\S+)\s+\(compatibility version/)
      if (!m) continue
      if (isSystemDep(m[1])) continue
      result.push(m[1])
    }
    return result
  }

  const getRpaths = (file) => {
    let out = ''
    try {
      out = run('otool', ['-l', file])
    } catch {
      return []
    }
    const rpaths = []
    const lines = out.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() !== 'cmd LC_RPATH') continue
      for (let j = i + 1; j < Math.min(i + 5, lines.length); j++) {
        const m = lines[j].trim().match(/^path\s+(.+?)(?:\s+\(offset\s+\d+\))?$/)
        if (m) {
          rpaths.push(m[1])
          break
        }
      }
    }
    return rpaths
  }

  const exeDir = path.dirname(realMpv)
  const resolveTokenPath = (token, originFile) => {
    if (token === '@loader_path') return path.dirname(originFile)
    if (token.startsWith('@loader_path/')) return path.join(path.dirname(originFile), token.slice('@loader_path/'.length))
    if (token === '@executable_path') return exeDir
    if (token.startsWith('@executable_path/')) return path.join(exeDir, token.slice('@executable_path/'.length))
    return token
  }

  // Directories searched when resolving @rpath dependencies.
  const searchDirs = new Set()
  const addDir = (d) => {
    if (!d) return
    try {
      if (fs.statSync(d).isDirectory()) searchDirs.add(path.normalize(d))
    } catch {
      // keep going
    }
  }
  addDir(path.dirname(realMpv))
  addDir(path.dirname(sysMpv))
  for (const d of ['/opt/homebrew/lib', '/usr/local/lib', '/opt/homebrew/libexec', '/usr/local/libexec']) addDir(d)
  for (const prefix of ['/opt/homebrew/opt', '/usr/local/opt']) {
    try {
      for (const ent of fs.readdirSync(prefix, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue
        addDir(path.join(prefix, ent.name, 'lib'))
        addDir(path.join(prefix, ent.name, 'libexec'))
      }
    } catch {
      // prefix missing
    }
  }

  const isFile = (p) => {
    try {
      return fs.statSync(p).isFile()
    } catch {
      return false
    }
  }

  const resolveDep = (dep, originFile, rpaths) => {
    const base = path.posix.basename(dep)
    const origDir = path.dirname(originFile)
    const candidates = []
    if (dep.startsWith('/')) {
      candidates.push(dep)
    } else if (dep.startsWith('@rpath/')) {
      const rel = dep.slice('@rpath/'.length)
      for (const rp of rpaths) {
        const dir = resolveTokenPath(rp, originFile)
        candidates.push(path.join(dir, rel), path.join(dir, base))
      }
      for (const dir of searchDirs) candidates.push(path.join(dir, rel), path.join(dir, base))
      candidates.push(path.join(origDir, base), path.join(libDir, base))
    } else if (dep.startsWith('@loader_path/')) {
      const rel = dep.slice('@loader_path/'.length)
      candidates.push(path.join(origDir, rel), path.join(path.dirname(originFile), base), path.join(libDir, base))
    } else if (dep.startsWith('@executable_path/')) {
      const rel = dep.slice('@executable_path/'.length)
      candidates.push(path.join(exeDir, rel), path.join(exeDir, base), path.join(libDir, base))
    } else {
      // Unknown relative form: try relative to the referring file and common dirs
      candidates.push(path.join(origDir, dep), path.join(libDir, base))
      for (const dir of searchDirs) candidates.push(path.join(dir, base))
    }
    if (dep.startsWith('@')) {
      for (const dir of searchDirs) candidates.push(path.join(dir, base))
    }
    for (const c of candidates) {
      if (isFile(c)) return c
    }
    return null
  }

  // Map bundled basename -> { bundled, original }
  const libs = new Map()
  const scanned = new Set()

  const scanEntry = (entry) => {
    if (scanned.has(entry.bundled)) return
    scanned.add(entry.bundled)
    const rpaths = getRpaths(entry.original)
    for (const rp of rpaths) addDir(resolveTokenPath(rp, entry.original))
    for (const dep of getDeps(entry.original)) {
      const base = path.posix.basename(dep)
      if (base === path.basename(entry.bundled)) continue
      let resolved = resolveDep(dep, entry.original, rpaths)
      if (!resolved) {
        const already = path.join(libDir, base)
        if (isFile(already)) resolved = already
      }
      if (!resolved) {
        warn(`未找到 macOS 依赖 ${dep}（来自 ${path.basename(entry.original)}）`)
        continue
      }
      // Reuse an already bundled library (e.g. via @loader_path/lib/...)
      const existing = libs.get(base)
      if (existing) {
        scanEntry(existing)
        continue
      }
      const dest = path.join(libDir, base)
      try {
        fs.copyFileSync(fs.realpathSync(resolved), dest)
        const item = { bundled: dest, original: resolved }
        libs.set(base, item)
        scanEntry(item)
      } catch (err) {
        warn(`复制 dylib ${base} 失败：${err.message}`)
      }
    }
  }
  scanEntry({ bundled: target, original: realMpv })

  const rewrite = (entry, prefix) => {
    for (const dep of getDeps(entry.bundled)) {
      const base = path.posix.basename(dep)
      if (base === path.basename(entry.bundled)) continue
      if (!libs.has(base)) continue
      const desired = `${prefix}${base}`
      if (dep === desired) continue
      try {
        run('install_name_tool', ['-change', dep, desired, entry.bundled])
      } catch (err) {
        warn(`install_name_tool 修改 ${path.basename(entry.bundled)} 失败：${err.message}`)
      }
    }
  }

  rewrite({ bundled: target, original: realMpv }, '@loader_path/lib/')
  for (const [base, entry] of libs) {
    try {
      run('install_name_tool', ['-id', `@loader_path/${base}`, entry.bundled])
    } catch {
      // ignore
    }
    rewrite(entry, '@loader_path/')
  }

  for (const file of [target, ...[...libs.values()].map((x) => x.bundled)]) {
    try {
      run('codesign', ['--force', '--sign', '-', '--timestamp=none', file])
    } catch {
      // ad-hoc signing is best effort
    }
  }

  const env = { ...process.env, DYLD_LIBRARY_PATH: libDir + (process.env.DYLD_LIBRARY_PATH ? `:${process.env.DYLD_LIBRARY_PATH}` : '') }
  const versionLine = run(target, ['--version'], { env, stdio: ['ignore', 'pipe', 'pipe'] }).split(/\r?\n/)[0] ?? ''
  log(`darwin-${arch}: 已打包 ${versionLine} + ${libs.size} 个 dylib → ${path.relative(ROOT, outDir)}`)
  return true
}

// ---------------------------------------------------------------------------
async function main() {
  const existing = fs.existsSync(target) && fs.statSync(target).size > 0
  if (existing && !force) {
    log(`${platform}-${arch}: 已存在 ${path.relative(ROOT, target)}，跳过（使用 --force 可重新生成）`)
    return
  }
  try {
    if (platform === 'linux') bundleLinux()
    else if (platform === 'win32') await bundleWindows()
    else if (platform === 'darwin') {
      if (macArchive) await bundleMacFromRelease()
      else if (!bundleMac()) await bundleMacFromRelease()
    } else warn(`不支持的平台：${platform}`)
  } catch (err) {
    warn(`自动准备 ${platform}-${arch} 的 mpv 失败：${err instanceof Error ? err.message : String(err)}`)
    warn('打包仍会继续；运行时会回退到系统 PATH 中的 mpv。也可以手动把 mpv 放到 ' + path.relative(ROOT, outDir) + '/')
  }
}

await main()
