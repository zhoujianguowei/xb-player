import type { JSX } from 'react'
import { Info, X } from 'lucide-react'
import { getCurrentItem, useAppStore } from '../store'
import { audioTrackLabel, formatSize, formatTime, languageName, subtitleTrackLabel, videoTrackLabel } from '../utils'

function Row({ label, value }: { label: string; value: string }): JSX.Element | null {
  if (!value) return null
  return (
    <div className="info-row">
      <span className="info-label">{label}</span>
      <span className="info-value">{value}</span>
    </div>
  )
}

export function MediaInfoModal(): JSX.Element {
  const item = useAppStore((s) => getCurrentItem(s))
  const duration = useAppStore((s) => s.duration)
  const fileFormat = useAppStore((s) => s.fileFormat)
  const videoParams = useAppStore((s) => s.videoParams) as Record<string, any> | null
  const audioParams = useAppStore((s) => s.audioParams) as Record<string, any> | null
  const hwdecCurrent = useAppStore((s) => s.hwdecCurrent)
  const tracks = useAppStore((s) => s.tracks)
  const mediaTitle = useAppStore((s) => s.mediaTitle)

  const videoTracks = tracks.filter((t) => t.type === 'video')
  const audioTracks = tracks.filter((t) => t.type === 'audio')
  const subTracks = tracks.filter((t) => t.type === 'sub')

  const resolution = videoParams ? `${videoParams.w ?? '?'} × ${videoParams.h ?? '?'}${videoParams.dw && videoParams.dh ? `（显示 ${videoParams.dw} × ${videoParams.dh}）` : ''}` : ''
  const fps = videoParams?.fps ? `${Number(videoParams.fps).toFixed(3)} fps` : ''
  const vCodec = videoParams?.codec ? String(videoParams.codec).toUpperCase() : ''
  const pixelFormat = videoParams?.pixelformat ? String(videoParams.pixelformat) : ''
  const colorInfo = [
    videoParams?.primaries ? `色域 ${videoParams.primaries}` : '',
    videoParams?.gamma ? `Gamma ${videoParams.gamma}` : '',
    videoParams?.colormatrix ? `矩阵 ${videoParams.colormatrix}` : ''
  ]
    .filter(Boolean)
    .join(' · ')
  const aCodec = audioParams?.codec ? String(audioParams.codec).toUpperCase() : ''
  const aChannels = audioParams?.['audio-channels'] ? `${audioParams['audio-channels']} 声道` : ''
  const aRate = audioParams?.['samplerate'] ? `${audioParams['samplerate']} Hz` : ''

  return (
    <div className="modal-backdrop" data-ui onMouseDown={(e) => e.target === e.currentTarget && useAppStore.getState().closeModal()}>
      <div className="modal mediainfo-modal">
        <div className="modal-header">
          <div className="modal-title">
            <Info size={18} />
            <span>媒体信息</span>
          </div>
          <button className="icon-btn" title="关闭 (Esc)" onClick={() => useAppStore.getState().closeModal()}>
            <X size={18} />
          </button>
        </div>
        <div className="mediainfo-body">
          {!item || !useAppStore.getState().loaded ? (
            <div className="sub-empty-state">当前没有正在播放的视频。</div>
          ) : (
            <>
              <section>
                <h4>基本信息</h4>
                <Row label="文件名称" value={item.name} />
                <Row label="媒体标题" value={mediaTitle && mediaTitle !== item.name ? mediaTitle : ''} />
                <Row label="封装格式" value={fileFormat || '未知'} />
                <Row label="时长" value={formatTime(duration, true)} />
                <Row label="文件大小" value={formatSize(item.size)} />
                <Row label="文件路径" value={item.path} />
              </section>
              <section>
                <h4>视频</h4>
                <Row label="视频编码" value={vCodec} />
                <Row label="分辨率" value={resolution} />
                <Row label="帧率" value={fps} />
                <Row label="像素格式" value={pixelFormat} />
                <Row label="色彩信息" value={colorInfo} />
                <Row label="硬件解码" value={hwdecCurrent && hwdecCurrent !== 'no' ? `已启用（${hwdecCurrent}）` : '未启用（软解）'} />
                <Row label="视频轨数量" value={`${videoTracks.length} 条：${videoTracks.map((t, i) => videoTrackLabel(t, i)).join(' / ')}`} />
              </section>
              <section>
                <h4>音频</h4>
                <Row label="音频编码" value={[aCodec, aChannels, aRate].filter(Boolean).join(' · ')} />
                <Row
                  label="音轨列表"
                  value={audioTracks.length ? audioTracks.map((t, i) => `${audioTrackLabel(t, i)}${t.selected ? '（当前）' : ''}`).join(' / ') : '无'}
                />
              </section>
              <section>
                <h4>字幕</h4>
                <Row
                  label="字幕轨列表"
                  value={
                    subTracks.length
                      ? subTracks
                          .map((t, i) => `${subtitleTrackLabel(t, i)}${t.selected ? '（当前）' : ''}${t.lang ? ` [${languageName(t.lang)}]` : ''}`)
                          .join(' / ')
                      : '无内嵌或外挂字幕'
                  }
                />
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
