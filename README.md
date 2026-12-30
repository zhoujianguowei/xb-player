# 小白影音

**小白影音**主要面向 Linux 桌面用户，目标是提供一个方便、开箱即用的本地视频播放体验：安装包自带 mpv 播放内核，支持常见视频格式与文件关联、自动剧集连播、本地字幕匹配，并提供类迅雷影音的中文界面与快捷键。同时支持 Windows / macOS，界面与交互参考[迅雷影音](https://video.xunlei.com/pc)，基于 **Electron 45 + React 19 + TypeScript + mpv**。

## 功能

- 全格式播放：MP4 / MKV / AVI / MOV / WMV / FLV / RMVB / TS / WebM 等，支持 H.264 / H.265 / VP9 / AV1 与 AAC / Opus 等编码
- 剧集自动解析：打开单个视频时自动扫描同目录剧集，自然排序写入播放列表，自动连播、上一集/下一集
- 字幕：同名字幕自动匹配、手动添加本地字幕、编码自动转换、内嵌字幕轨切换与样式设置
- 中文深色界面：顶部栏、底部播控条、右侧播放列表、右键菜单、设置中心、媒体信息、迷你模式
- 默认快捷键与迅雷影音一致

## 环境要求

- Node.js `^20.19.0 || >=22.12.0`（仅开发/打包需要；安装包自带 Electron 与 mpv）
- mpv 随安装包分发：`pack:*` 会先执行 `scripts/prepare-mpv.mjs`，把 mpv 准备到 `resources/bin/<platform>-<arch>/`，再由 electron-builder 复制进安装包
  - Linux：推荐 `npm run build:mpv` 编译精简版 FFmpeg 4.4.2 + mpv 0.34.1（约 38 MB，含 `libdav1d` AV1 软解）；否则回退复制系统 mpv（约 200+ MB）
  - macOS：优先复制 Homebrew/系统 mpv；或使用 `--mac-archive` 下载官方 Release（`v0.42.0`，需 macOS 15+）。CI 还会从源码构建内嵌播放用的 libmpv 运行时与原生插件
  - Windows：自动下载 shinchiro/mpv-winbuild-cmake 最新构建（需要 `7z`/`7za`，可用 `MPV_WIN_URL` 指定镜像），或复制 PATH 中的 `mpv.exe`；`gpu-next` 初始化失败时自动回退 `gpu` / `direct3d`
- Linux 需 **X11 或 XWayland**（mpv `--wid` 嵌入依赖 X11；应用强制 `ozone-platform=x11` 并使用 `--gpu-context=x11`）
- 手动放置 mpv 的约定与许可说明见 [`resources/bin/README.md`](resources/bin/README.md)

## 安装与运行

```bash
npm install
npm run dev                          # 开发（热更新）
npm run build && npm start           # 构建并启动
./node_modules/.bin/electron . "/path/to/video.mp4"   # 直接运行构建产物
# root / 沙箱受限环境可加 --no-sandbox
```

### Linux 本地用户级安装

```bash
npm run install:local                # 准备 mpv → 构建 → 安装到当前用户目录
xiaobai-player "/path/to/video.mp4"  # 唯一终端命令
node scripts/install-linux.mjs --uninstall   # 卸载（保留配置与播放记录）
```

无需 root；安装到 `~/.local/opt/xiaobai-player/`，并写入 `~/.local/bin/xiaobai-player`、桌面图标与 `~/.local/share/applications/xiaobai-player.desktop`（应用菜单显示“小白影音”）。重装会自动清理旧版 `thunder-player` 遗留。

## 测试

```bash
npm run typecheck   # 主进程 + 渲染进程 TypeScript 检查
npm test            # 42 个单元测试：剧集解析、目录扫描、字幕匹配/编码、状态持久化
```

## 快捷键

| 功能 | 快捷键 |
| --- | --- |
| 播放 / 暂停 | `空格` |
| 快进 / 快退（默认 5 秒，可设置） | `→` / `←` |
| 快进 / 快退 30 秒（可设置） | `Ctrl+→` / `Ctrl+←` |
| 暂停时逐帧步进 / 步退（需开启） | 暂停时 `→` / `←` |
| 音量加 / 减（默认 5%，可设置） | `↑` / `↓` |
| 静音切换 | `M` / `Ctrl+M` |
| 加速 / 减速播放（±0.1x） | `Ctrl+↑` / `Ctrl+↓` |
| 倍速预设（默认 1x / 1.5x / 2x，可自定义） | `Ctrl+1` / `Ctrl+2` / `Ctrl+3` |
| 进入 / 退出全屏 | `Enter` / `Ctrl+Enter` / 双击画面 |
| 退出全屏 / 关闭弹层 | `Esc` |
| 上一集 / 下一集 | `PageUp` / `PageDown` |
| 截图（可设置目录、是否含字幕） | `F8` |
| 设置中心 | `F2` |
| 窗口置顶 | `F11` |
| 打开文件 | `Ctrl+O` |
| 停止 | `Ctrl+S` |
| 调节音量 | 鼠标滚轮 |

鼠标操作：单击播放/暂停（220ms 延迟区分双击）；双击全屏/退出全屏（迷你模式下恢复窗口）；右键打开上下文菜单；顶部栏空白处拖动窗口，窗口边缘 8 向缩放，双击标题栏最大化/还原。

## 功能说明

**剧集与播放列表**

- 支持中文/英文集数：`第12集`、`第2季 第03集`、`十二`、`EP05`、`E05`、`S01E02`、`1x02`、`CD1`、`[02]`、`标题-02` 等
- 自动清理年份、分辨率、来源、编码、字幕组等噪音；同一集多清晰度去重；排除预告/花絮/样片
- 播放结束自动下一集（顺序播放 / 列表循环 / 单个循环）；记录播放进度，最后 5 秒内视为看完
- 支持拖放视频、文件夹、字幕文件；欢迎页提供打开文件/文件夹与最近播放
- 可在 **设置 → 常规** 关闭自动添加相似文件、自动下一集、记住播放进度

**字幕**

- 自动匹配同目录同名字幕（`.srt`、`.ass`、`.idx+.sub` 等），按语言偏好排序加载
- 手动添加本地字幕、拖放字幕、zip 字幕包自动解压（rar/7z 需手动解压）
- 自动检测 UTF-8 / UTF-16 / GBK / GB18030 / Big5 等编码并转为 UTF-8 缓存，避免乱码
- 支持内嵌字幕轨切换、字幕延迟 ±0.5s、字体大小/颜色/描边/位置等样式设置

**播放与界面**

- 进度条悬停显示时间、点击/拖动跳转；音量、静音、倍速、音轨、字幕、播放模式
- `F8` 截图默认保存到系统图片目录的 `小白影音` 文件夹，左上角黄字提示可点击在文件管理器中定位文件
- 播放列表支持点击切集、移除、清空、添加、折叠；迷你模式小窗置顶并显示迷你播控条
- 窗口置顶、最大化/还原、无边框拖拽与缩放；中央 OSD 提示播放/暂停/快进秒数等

## 数据存储

- 配置、播放列表会话、播放进度：`state.json`
  - Linux：`~/.config/小白影音/state.json`
  - macOS：`~/Library/Application Support/小白影音/state.json`
  - Windows：`%APPDATA%\小白影音\state.json`
- 字幕缓存：`<userData>/subtitle-cache/`
- mpv 日志：`<userData>/mpv.log`

## 架构

```
src/main/         主进程：IPC、单实例、窗口/overlay、mpv 控制、持久化、剧集解析、字幕服务
src/preload/      contextBridge 暴露 window.api
src/renderer/     React 界面（zustand 状态、组件、样式、快捷键）
src/shared/       共享类型与 IPC 通道
tests/            vitest 单元测试
resources/bin/    随包 mpv（由 prepare-mpv 生成）
scripts/          prepare-mpv、build-linux-mpv、install-linux、CI 辅助脚本
```

窗口方案：主窗口为无边框窗口（Linux 下透明以规避 GTK 边框），mpv 通过 `--wid` 渲染到其原生子窗口；透明 overlay 窗口承载全部 UI。Linux 下 overlay 是独立顶层窗口，通过焦点与置顶状态叠在视频窗口之上，失焦时隐藏（原生对话框打开期间除外）；Windows/macOS 下 overlay 是主窗口子窗口。macOS 上 mpv 不支持 `--wid`，改为进程内 libmpv + 原生插件将视频渲染进应用窗口（插件不可用时回退到独立 mpv 窗口）。

## 打包与发布

`pack:*` 命令会执行 `prepare-mpv`、`electron-vite build` 与 `electron-builder`（产物输出到 `release/`）。`pack:mac` 还会执行 `stage-macos-embedded.mjs` 打包 macOS 内嵌 libmpv 运行时；本地缺少 `.cache/libmpv-<arch>` 运行时前缀时会跳过（回退独立 mpv 窗口），CI 用 `--required` 强制要求产物完整。

| 平台 | 命令 | 产物 |
| --- | --- | --- |
| Windows x64 | `npm run pack:win` | `XiaobaiPlayer-0.1.0-setup.exe`（NSIS）、`win-unpacked/` |
| macOS（当前架构） | `npm run pack:mac` | `XiaobaiPlayer-0.1.0-arm64.dmg` 或 `XiaobaiPlayer-0.1.0-x64.dmg` |
| Linux x64 | `npm run pack:linux` | `XiaobaiPlayer-0.1.0-x86_64.AppImage`、`XiaobaiPlayer-0.1.0-amd64.deb` |
| Linux x64（目录） | `npm run pack:linux:dir` | `release/linux-unpacked/` |
| Linux x64（用户级） | `npm run install:local` | 安装到 `~/.local/opt/xiaobai-player/` |

通用约定：

- 安装包自包含 mpv；启动时优先使用 `resources/bin/<platform>-<arch>/mpv`，并自动注入库路径（Linux `LD_LIBRARY_PATH` / macOS `DYLD_LIBRARY_PATH`）
- `prepare-mpv` 对已存在的二进制跳过；`npm run prepare-mpv -- --force` 强制重新生成
- 自动准备失败时打包仍继续，运行时回退到系统 `PATH` 中的 mpv（此时安装包不自包含 mpv）
- 渲染层依赖已由 Vite 打进 `out/renderer`，仅保留 3 个运行时依赖；Electron 语言包仅保留 `zh-CN` / `en-US`

### 各平台要点

- **Windows**：Windows 10/11 x64 + Node.js 22（>=22.12.0），自动下载 mpv 需 7-Zip。默认按当前用户安装到 `%LOCALAPPDATA%\Programs\xiaobai-player`；播放异常可查 `%APPDATA%\小白影音\mpv.log`。交叉构建未验证。
- **macOS**：macOS 15+、Xcode Command Line Tools（`xcode-select --install`），必须在 macOS 上构建。仅生成 `.dmg`（不生成 zip），默认只打当前架构。默认未配置签名/公证，首次打开需右键 → 打开或执行 `xattr -cr "/Applications/小白影音.app"`；当前 CI 未配置 Apple Developer 证书与公证凭据，正式分发需自行准备并在构建环境中配置签名/公证。
- **Linux**：首次编译精简 mpv 的依赖安装命令见 [`.github/workflows/release.yml`](.github/workflows/release.yml)；若 Electron 下载超时可用 `ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/ npm run pack:linux`。
- **GitHub Actions**：[`.github/workflows/release.yml`](.github/workflows/release.yml) 在推送 `release/**` 分支（如 `release/v0.1.0` → tag `v0.1.0`）或手动 `workflow_dispatch` 时，于 Linux / Windows / macOS arm64 / macOS Intel 四个 runner 构建并上传 5 个安装包。发布策略：**同版本覆盖该版本 Release/tag，不同版本新增，保留历史 Release/tag**；任一平台失败只清理本次 staging 草稿。

### 跨平台说明

- 已在 Linux X11 下验证解包版、AppImage、deb 与用户级安装的完整播放流程
- Windows / macOS 由 CI 构建并校验随包 mpv 与 libdav1d、macOS 校验内嵌 libmpv 运行时，但未在开发机实机启动验证
- mpv 采用 GPLv2+ 许可，随包分发需遵守 GPL 义务（提供许可证文本与源码获取方式）

## Vibe Coding 说明

本项目基本全程采用 vibe coding（AI 辅助编程）方式开发：绝大部分代码、脚本与文档由 AI 生成，再结合人工审查、本地实测与 CI 验证。尽管已尽量验证，仍可能存在疏漏，欢迎通过 Issue / PR 反馈问题或改进。

## 开源协议

本项目代码基于 [MIT License](LICENSE) 开源（Copyright © 2026 zhoujianguowei）。

第三方组件按其各自许可证分发：

- mpv：GPLv2+，说明见 [`resources/bin/README.md`](resources/bin/README.md)；macOS 内嵌运行时为 LGPL 兼容源码构建，源码对应信息见构建产物 `runtime-manifest.json`
- `scripts/embedded-mpv/` 中来自 IPTVnator 的脚本与补丁：MIT，见 [`scripts/embedded-mpv/ATTRIBUTION.md`](scripts/embedded-mpv/ATTRIBUTION.md)
- Electron / React 等依赖：各自开源许可证

## 🔗 友情链接

本项目链接并认可 [LINUX DO](https://linux.do/) 社区，感谢社区提供开放、友善的技术交流与开源展示平台。

- [LINUX DO](https://linux.do/) — 新的理想型社区
