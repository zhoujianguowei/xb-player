import type { Settings, SubtitleCandidate, SubtitleSearchQuery } from '../../../shared/types'

export interface RawSubtitleDownload {
  filename: string
  buffer: Buffer
  format?: string
}

export interface SubtitleProvider {
  id: 'opensubtitles' | 'assrt'
  name: string
  keyField: 'opensubtitlesApiKey' | 'assrtToken'
  signupUrl: string
  hint: string
  isConfigured(settings: Settings): boolean
  search(query: SubtitleSearchQuery, settings: Settings): Promise<SubtitleCandidate[]>
  download(candidate: SubtitleCandidate, settings: Settings): Promise<RawSubtitleDownload>
}

export const USER_AGENT = 'XiaobaiPlayer v0.1.0'
