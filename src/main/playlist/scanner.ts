import fs from 'node:fs'
import path from 'node:path'
import type { PlaylistItem } from '../../shared/types'
import type { SiblingScanResult } from '../../shared/api'
import {
  buildDisplayTitle,
  isVideoFile,
  naturalCompare,
  parseMediaName,
  titleSimilarity,
  type ParsedMediaName
} from './episodeParser'

const MAX_DIR_FILES = 4000

export function makePlaylistItem(filePath: string, info?: ParsedMediaName, size?: number): PlaylistItem | null {
  let stat: fs.Stats
  try {
    stat = fs.statSync(filePath)
  } catch {
    return null
  }
  if (!stat.isFile()) return null
  const name = path.basename(filePath)
  const parsed = info ?? parseMediaName(name)
  return {
    path: path.resolve(filePath),
    name,
    title: buildDisplayTitle(parsed),
    baseTitle: parsed.displayTitle,
    season: parsed.season,
    episode: parsed.episode,
    size: size ?? stat.size,
    duration: null,
    addedAt: Date.now()
  }
}

function seasonOf(info: ParsedMediaName): number {
  return info.season ?? 1
}

function qualityRank(qualityKey: string): number {
  if (/2160|4k/.test(qualityKey)) return 5
  if (/1440/.test(qualityKey)) return 4
  if (/1080/.test(qualityKey)) return 3
  if (/720/.test(qualityKey)) return 2
  if (/480|576/.test(qualityKey)) return 1
  return 0
}

export function sameSeries(a: ParsedMediaName, b: ParsedMediaName): boolean {
  if (!a.titleKey || !b.titleKey) return false
  if (seasonOf(a) !== seasonOf(b)) return false
  if (a.titleKey === b.titleKey) return true
  if (a.titleKey.length < 3 || b.titleKey.length < 3) return false
  return titleSimilarity(a.titleKey, b.titleKey) >= 0.92
}

/**
 * Scan the directory of `filePath` for sibling episodes and build a sorted playlist.
 * Falls back to a single-item playlist when the file is not an episode or has no siblings.
 */
export async function scanSiblings(filePath: string): Promise<SiblingScanResult> {
  const abs = path.resolve(filePath)
  const currentName = path.basename(abs)
  const currentInfo = parseMediaName(currentName)

  const single = (): SiblingScanResult => {
    const item = makePlaylistItem(abs, currentInfo)
    return item ? { items: [item], currentIndex: 0 } : { items: [], currentIndex: 0 }
  }

  if (currentInfo.episode == null || currentInfo.isExtra) return single()

  const dir = path.dirname(abs)
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch {
    return single()
  }

  interface Candidate {
    path: string
    name: string
    info: ParsedMediaName
    size: number
    isCurrent: boolean
  }

  const candidates: Candidate[] = []
  let scanned = 0
  for (const ent of entries) {
    if (scanned >= MAX_DIR_FILES) break
    if (!ent.isFile() && !ent.isSymbolicLink()) continue
    const name = ent.name
    if (name.startsWith('.') || name.startsWith('._')) continue
    if (!isVideoFile(name)) continue
    scanned++

    const full = path.join(dir, name)
    const isCurrent = full === abs
    const info = isCurrent ? currentInfo : parseMediaName(name)
    if (info.episode == null || info.isExtra) continue
    if (!sameSeries(currentInfo, info)) continue

    let stat: fs.Stats
    try {
      stat = await fs.promises.stat(full)
    } catch {
      continue
    }
    if (!stat.isFile()) continue
    candidates.push({ path: full, name, info, size: stat.size, isCurrent })
  }

  // Deduplicate by episode: keep the current file for its episode; otherwise prefer same quality, then larger file.
  const byEpisode = new Map<number, Candidate>()
  for (const c of candidates) {
    const ep = c.info.episode as number
    const existing = byEpisode.get(ep)
    if (!existing) {
      byEpisode.set(ep, c)
      continue
    }
    if (existing.isCurrent) continue
    if (c.isCurrent) {
      byEpisode.set(ep, c)
      continue
    }
    const existingSame = existing.info.qualityKey === currentInfo.qualityKey ? 0 : 1
    const candSame = c.info.qualityKey === currentInfo.qualityKey ? 0 : 1
    if (candSame < existingSame) {
      byEpisode.set(ep, c)
    } else if (candSame === existingSame) {
      const rankC = qualityRank(c.info.qualityKey)
      const rankE = qualityRank(existing.info.qualityKey)
      if (rankC > rankE) byEpisode.set(ep, c)
      else if (rankC === rankE && c.size > existing.size) byEpisode.set(ep, c)
      else if (rankC === rankE && c.size === existing.size && naturalCompare(c.name, existing.name) < 0) {
        byEpisode.set(ep, c)
      }
    }
  }

  if (byEpisode.size < 2) return single()

  const picked = [...byEpisode.values()].sort((a, b) => {
    const sa = seasonOf(a.info)
    const sb = seasonOf(b.info)
    if (sa !== sb) return sa - sb
    const ea = a.info.episode as number
    const eb = b.info.episode as number
    if (ea !== eb) return ea - eb
    return naturalCompare(a.name, b.name)
  })

  const items: PlaylistItem[] = []
  let currentIndex = 0
  for (const c of picked) {
    const item: PlaylistItem = {
      path: c.path,
      name: c.name,
      title: buildDisplayTitle(c.info),
      baseTitle: c.info.displayTitle,
      season: c.info.season,
      episode: c.info.episode,
      size: c.size,
      duration: null,
      addedAt: 0
    }
    if (c.isCurrent) currentIndex = items.length
    items.push(item)
  }

  if (!items.some((it) => it.path === abs)) return single()
  return { items, currentIndex }
}

/** All video files directly inside a folder, naturally sorted. */
export async function scanFolder(folder: string): Promise<PlaylistItem[]> {
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(folder, { withFileTypes: true })
  } catch {
    return []
  }
  const items: PlaylistItem[] = []
  const files: string[] = []
  for (const ent of entries) {
    if (!ent.isFile() && !ent.isSymbolicLink()) continue
    if (ent.name.startsWith('.') || ent.name.startsWith('._')) continue
    if (!isVideoFile(ent.name)) continue
    files.push(ent.name)
  }
  files.sort(naturalCompare)
  for (const name of files) {
    const item = makePlaylistItem(path.join(folder, name))
    if (item) items.push(item)
  }
  return items
}
