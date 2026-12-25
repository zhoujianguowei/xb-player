#!/usr/bin/env node
/**
 * User-level Linux installer for 小白影音.
 *
 * Installs the unpacked build (release/linux-unpacked, produced by
 * `npm run pack:linux:dir`) into the current user's home directory without
 * requiring root:
 *
 *   ~/.local/opt/xiaobai-player/            application + bundled mpv (internal dir name)
 *   ~/.local/bin/xiaobai-player             launcher on PATH (the only user-facing CLI)
 *   ~/.local/share/icons/hicolor/512x512/apps/xiaobai-player.png
 *   ~/.local/share/applications/xiaobai-player.desktop
 *
 * Legacy `thunder-player` paths from older builds are cleaned up automatically.
 *
 * Usage:
 *   node scripts/install-linux.mjs [--uninstall]
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOME = os.homedir()
const SRC_DIR = path.join(ROOT, 'release', 'linux-unpacked')
const APP_ID = 'xiaobai-player'
const LEGACY_APP_IDS = ['thunder-player']
const INSTALL_DIR = path.join(HOME, '.local', 'opt', APP_ID)
const BIN_DIR = path.join(HOME, '.local', 'bin')
const LAUNCHER = path.join(BIN_DIR, 'xiaobai-player')
const DESKTOP_DIR = path.join(HOME, '.local', 'share', 'applications')
const DESKTOP_FILE = path.join(DESKTOP_DIR, `${APP_ID}.desktop`)
const ICON_DIR = path.join(HOME, '.local', 'share', 'icons', 'hicolor', '512x512', 'apps')
const ICON_FILE = path.join(ICON_DIR, `${APP_ID}.png`)
const SRC_ICON = path.join(ROOT, 'build', 'icon.png')

const log = (...a) => console.log('[install]', ...a)
const warn = (...a) => console.warn('[install]', ...a)

function rmQuiet(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true })
  } catch (err) {
    warn(`无法删除 ${p}：${err.message}`)
  }
}

function runOptional(cmd, args) {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', timeout: 15000 })
  } catch {
    // optional desktop cache refresh tools; ignore failures
  }
}

function cleanupLegacy() {
  for (const id of LEGACY_APP_IDS) {
    rmQuiet(path.join(BIN_DIR, id))
    rmQuiet(path.join(HOME, '.local', 'opt', id))
    rmQuiet(path.join(DESKTOP_DIR, `${id}.desktop`))
    rmQuiet(path.join(ICON_DIR, `${id}.png`))
  }
}

function uninstall() {
  rmQuiet(INSTALL_DIR)
  rmQuiet(LAUNCHER)
  rmQuiet(DESKTOP_FILE)
  rmQuiet(ICON_FILE)
  cleanupLegacy()
  runOptional('update-desktop-database', [DESKTOP_DIR])
  runOptional('gtk-update-icon-cache', ['-f', '-t', path.join(HOME, '.local', 'share', 'icons', 'hicolor')])
  log('已卸载用户级安装（配置与播放记录保留在 ~/.config/小白影音）。')
}

function install() {
  const srcExe = path.join(SRC_DIR, APP_ID)
  if (!fs.existsSync(srcExe)) {
    console.error(`[install] 未找到打包产物 ${srcExe}\n请先执行：npm run pack:linux:dir`)
    process.exit(1)
  }

  // 1. Copy the unpacked application into ~/.local/opt/xiaobai-player
  fs.mkdirSync(path.dirname(INSTALL_DIR), { recursive: true })
  const backup = `${INSTALL_DIR}.old-${Date.now()}`
  if (fs.existsSync(INSTALL_DIR)) fs.renameSync(INSTALL_DIR, backup)
  try {
    fs.cpSync(SRC_DIR, INSTALL_DIR, { recursive: true, dereference: true })
  } catch (err) {
    // restore previous installation if copying failed
    rmQuiet(INSTALL_DIR)
    if (fs.existsSync(backup)) fs.renameSync(backup, INSTALL_DIR)
    throw err
  }
  rmQuiet(backup)
  try {
    fs.chmodSync(path.join(INSTALL_DIR, APP_ID), 0o755)
  } catch {
    // ignore
  }
  log(`已安装应用到 ${INSTALL_DIR}`)
  cleanupLegacy()

  // 2. Launcher on PATH. Chromium's SUID sandbox helper cannot be setuid root in a
  //    user-level install, so fall back to --no-sandbox only on systems where
  //    unprivileged user namespaces are disabled (sandbox otherwise still works).
  fs.mkdirSync(BIN_DIR, { recursive: true })
  const launcherScript = `#!/bin/sh
APP_DIR="$HOME/.local/opt/${APP_ID}"
NO_SANDBOX=""
if [ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] && [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = "1" ]; then
  NO_SANDBOX="--no-sandbox"
elif [ -r /proc/sys/kernel/unprivileged_userns_clone ] && [ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" = "0" ]; then
  NO_SANDBOX="--no-sandbox"
fi
exec "$APP_DIR/${APP_ID}" $NO_SANDBOX "$@"
`
  // Remove the old launcher/symlink first so a previous `xiaobai-player -> ...`
  // link cannot be accidentally overwritten through its target.
  rmQuiet(LAUNCHER)
  fs.writeFileSync(LAUNCHER, launcherScript, { mode: 0o755 })
  fs.chmodSync(LAUNCHER, 0o755)
  log(`已创建启动器 ${LAUNCHER}`)

  // 3. Icon
  fs.mkdirSync(ICON_DIR, { recursive: true })
  if (fs.existsSync(SRC_ICON)) {
    fs.copyFileSync(SRC_ICON, ICON_FILE)
    log(`已安装图标 ${ICON_FILE}`)
  } else {
    warn(`未找到图标 ${SRC_ICON}，跳过`)
  }

  // 4. Desktop entry
  fs.mkdirSync(DESKTOP_DIR, { recursive: true })
  const mimeTypes = [
    'video/mp4',
    'video/x-matroska',
    'video/x-msvideo',
    'video/quicktime',
    'video/x-ms-wmv',
    'video/x-flv',
    'video/mp2t',
    'video/webm',
    'video/mpeg',
    'video/ogg',
    'video/3gpp',
    'video/x-ms-asf',
    'audio/mpeg',
    'audio/mp4',
    'audio/flac',
    'audio/wav',
    'audio/ogg',
    'audio/aac',
    'audio/x-m4a'
  ].join(';') + ';'
  const desktop = `[Desktop Entry]
Type=Application
Version=1.0
Name=小白影音
Name[zh_CN]=小白影音
GenericName=视频播放器
GenericName[zh_CN]=视频播放器
Comment=全格式视频播放器
Exec=${LAUNCHER} %F
Icon=${ICON_FILE}
Terminal=false
Categories=AudioVideo;Video;Player;
MimeType=${mimeTypes}
StartupNotify=true
StartupWMClass=${APP_ID}
`
  fs.writeFileSync(DESKTOP_FILE, desktop, 'utf8')
  log(`已写入桌面入口 ${DESKTOP_FILE}`)

  runOptional('update-desktop-database', [DESKTOP_DIR])
  runOptional('gtk-update-icon-cache', ['-f', '-t', path.join(HOME, '.local', 'share', 'icons', 'hicolor')])

  log('完成！可在应用菜单中搜索“小白影音”，或在终端执行：xiaobai-player [视频路径]')
}

if (process.argv.includes('--uninstall')) uninstall()
else install()
