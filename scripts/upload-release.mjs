#!/usr/bin/env node
/**
 * Upload the installers in release/ to a staging draft GitHub Release.
 *
 * Why not actions/upload-artifact? Private repos on the free plan have 500 MB
 * of Actions artifact storage, while one release's installers are ~1.2 GB, so
 * artifact uploads fail with "Artifact storage quota has been hit". Release
 * assets are not counted against that quota, so builds upload directly to a
 * draft Release created by the workflow's prepare job.
 *
 *   RELEASE_ID=123 GH_TOKEN=... node scripts/upload-release.mjs
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const releaseDir = path.join(root, process.env.RELEASE_DIR || 'release')
const repo = process.env.GITHUB_REPOSITORY
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
const releaseId = process.env.RELEASE_ID
if (!repo || !token || !releaseId) {
  console.error('upload-release: GITHUB_REPOSITORY, GH_TOKEN and RELEASE_ID are required')
  process.exit(1)
}

// macOS only ships .dmg (no zip); Linux ships AppImage + deb; Windows ships setup.exe.
const extensions = ['.AppImage', '.deb', '.exe', '.dmg']
const names = (await readdir(releaseDir)).filter((name) => extensions.some((ext) => name.endsWith(ext)))
names.sort()
if (!names.length) {
  console.error(`upload-release: no installers found in ${releaseDir}`)
  process.exit(1)
}

for (const name of names) {
  const file = path.join(releaseDir, name)
  const info = await stat(file)
  if (!info.isFile() || info.size === 0) continue
  const data = await readFile(file)
  const url = `https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`
  let uploaded = false
  for (let attempt = 1; attempt <= 3 && !uploaded; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/octet-stream',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        body: data
      })
      const text = await response.text()
      if (response.ok) {
        const asset = JSON.parse(text)
        console.log(`upload-release: ${name} (${(info.size / 1048576).toFixed(1)} MB) -> asset ${asset.id}`)
        uploaded = true
      } else if (response.status >= 500 && attempt < 3) {
        console.warn(`upload-release: ${name} attempt ${attempt} failed (${response.status}), retrying...`)
        await new Promise((resolve) => setTimeout(resolve, attempt * 3000))
      } else {
        console.error(`upload-release: failed to upload ${name}: HTTP ${response.status} ${text.slice(0, 500)}`)
        process.exit(1)
      }
    } catch (error) {
      if (attempt < 3) {
        console.warn(`upload-release: ${name} attempt ${attempt} error: ${error.message}, retrying...`)
        await new Promise((resolve) => setTimeout(resolve, attempt * 3000))
      } else {
        console.error(`upload-release: failed to upload ${name}: ${error.message}`)
        process.exit(1)
      }
    }
  }
}
console.log(`upload-release: uploaded ${names.length} installers to draft release ${releaseId}`)
