import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'

const execFileAsync = promisify(execFile)

export function platformDir(): string {
  const osName = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux'
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  return `${osName}-${arch}`
}

export interface ResolvedBinary {
  path: string
  exists: boolean
}

/**
 * Locate the mpv binary:
 *  - packaged:   resources/bin/<platform>-<arch>/mpv
 *  - dev:        <project>/resources/bin/<platform>-<arch>/mpv
 *  - fallback:   "mpv" from PATH (or common macOS install locations)
 */
export function resolveMpvBinary(): ResolvedBinary {
  const exe = process.platform === 'win32' ? 'mpv.exe' : 'mpv'
  const candidates: string[] = []

  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'bin', platformDir(), exe))
    candidates.push(path.join(process.resourcesPath, 'bin', exe))
  }
  const appPath = app.getAppPath()
  candidates.push(path.join(appPath, 'resources', 'bin', platformDir(), exe))
  if (process.cwd() !== appPath) {
    candidates.push(path.join(process.cwd(), 'resources', 'bin', platformDir(), exe))
  }
  if (process.platform === 'darwin') {
    candidates.push('/opt/homebrew/bin/mpv', '/usr/local/bin/mpv')
  }

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return { path: c, exists: true }
    } catch {
      // ignore
    }
  }
  return { path: exe, exists: false }
}

/**
 * Build the environment for launching a bundled mpv:
 *  - Linux:   prepend <dir>/lib to LD_LIBRARY_PATH
 *  - macOS:   prepend <dir>/lib to DYLD_LIBRARY_PATH
 *  - Windows: DLLs live next to mpv.exe and are found automatically
 */
export function getMpvEnv(bin: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  if (process.platform !== 'linux' && process.platform !== 'darwin') return env
  const libDir = path.join(path.dirname(bin), 'lib')
  try {
    if (!fs.existsSync(libDir)) return env
  } catch {
    return env
  }
  const key = process.platform === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH'
  const existing = base[key]
  env[key] = existing && !existing.split(':').includes(libDir) ? `${libDir}:${existing}` : libDir
  return env
}

export async function getMpvVersion(bin: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(bin, ['--version'], {
      timeout: 5000,
      windowsHide: true,
      env: getMpvEnv(bin)
    })
    const first = String(stdout).split(/\r?\n/)[0] ?? ''
    const m = first.match(/mpv\s+([\w.\-+]+)/i)
    return m ? m[1] : first.trim()
  } catch {
    return ''
  }
}
