# 小白影音

**小白影音**是一个跨平台 PC 视频播放器（Windows / macOS / Linux），界面与交互参考[迅雷影音](https://video.xunlei.com/pc)，基于 **Electron 45 + React 19 + TypeScript + mpv**。

当前实现功能

- 全格式流畅播放（由 mpv 播放内核解码，支持 MP4 / MKV / AVI / MOV / WMV / FLV / RMVB / TS / WebM 等，覆盖 H.264 / H.265 / VP9 / AV1 与 AAC / Opus 等常见编码）
- 打开单个剧集文件时自动解析同目录剧集并写入播放列表，自然排序、自动连播、上一集/下一集
- 本地字幕与内嵌字幕轨：同名字幕自动匹配、手动添加本地字幕、编码自动转换、内嵌字幕轨切换与字幕样式
- 与迅雷影音一致的默认快捷键
- 中文界面，深色迅雷影音风格：顶部栏、底部播控条、右侧播放列表、左上角黄字提示、右键菜单、设置中心、媒体信息、迷你模式等

---

## 运行环境

- Node.js `^20.19.0 || >=22.12.0`（仅开发/打包需要；安装包自带 Electron 与 mpv，最终用户无需安装任何依赖）
- **mpv** 播放内核（Linux 随包编译 0.34.1，Windows/macOS 随包使用当前 0.42.x 构建）——**随安装包一起分发**：
  - `npm run pack:*` 之前会自动执行 `scripts/prepare-mpv.mjs`，把 mpv 准备到 `resources/bin/<platform>-<arch>/`，再由 electron-builder 复制进安装包（`resources/bin/`）
  - Linux：推荐先运行 `npm run build:mpv`（`scripts/build-linux-mpv.sh`），用精简配置编译 FFmpeg 4.4.2（保留解码器/解封装/滤镜，启用 `libdav1d` 支持 AV1 软解，仅启用 PNG 编码器用于截图）与 mpv 0.34.1（开启 X11/GLX/EGL、ALSA/PulseAudio、VAAPI/VDPAU、libass，保留 Lua 以支持 `--osc`/`--load-scripts` 等选项；关闭 JS 脚本、Wayland、Vulkan、DVD/蓝光、网络等），随包体积约 38 MB（含 `libdav1d`；原系统 mpv 方案约 200+ MB）；运行时应用通过 `LD_LIBRARY_PATH` 加载随包动态库，构建脚本会自动校验 `mpv --version` 与 `libdav1d` 解码器。若未构建精简版，`prepare-mpv` 会回退为复制系统 mpv（`sudo apt install mpv`）及其全部非 glibc 动态库
  - macOS：`prepare-mpv` 优先复制 Homebrew/系统 mpv 的 dylib 并用 `install_name_tool` 改写加载路径；本机没有 mpv 或使用 `--mac-archive`（CI 默认）时，下载 mpv 官方 Release 构建（`mpv-v0.42.0-macos-15-arm.zip` / `mpv-v0.42.0-macos-15-intel.zip`，需 macOS 15+），保留其 `mpv`、`lib/`、`Frameworks/libMoltenVK.dylib` 与 `Resources/vulkan/icd.d/MoltenVK_icd.json` 目录结构；可用 `MPV_MACOS_VERSION` 或 `MPV_MACOS_URL` 覆盖版本与下载地址
  - Windows：自动从 shinchiro/mpv-winbuild-cmake 下载最新完整构建并解压（需要 `7z`/`7za`，可用环境变量 `MPV_WIN_URL` 指定镜像 URL），或直接复制 PATH 中已有的 `mpv.exe`；运行时从 Electron 安装目录加载其自带的 `vulkan-1.dll`（无需系统预装 Vulkan），若默认 GPU 渲染（`gpu-next`）初始化失败会自动回退到 `gpu` / `direct3d` 兼容渲染
  - 开发模式（未运行 prepare-mpv）会回退到系统 `PATH` 中的 mpv；也可手动把 mpv 放到 `resources/bin/<platform>-<arch>/`，详见 [`resources/bin/README.md`](resources/bin/README.md)
- Linux 桌面环境需为 **X11 或 XWayland**：mpv 的 `--wid` 原生窗口嵌入依赖 X11，应用启动时已强制 `ozone-platform=x11`（Wayland 会话下会通过 XWayland 运行，需要系统已启用 XWayland），并让 mpv 使用 `--gpu-context=x11` 以避免部分环境下自动 GL 探测失败。

## 安装与运行

```bash
npm install

# 开发（热更新）
npm run dev

# 构建并启动
npm run build
npm start

# 直接运行构建产物
./node_modules/.bin/electron . "/path/to/video.mp4"
# Linux root / 部分沙箱受限环境可加 --no-sandbox
```

### Linux 本地用户级安装（推荐）

```bash
# 一条命令：准备随包 mpv → 构建 → 生成 release/linux-unpacked → 安装到当前用户目录
npm run install:local
```

安装脚本 `scripts/install-linux.mjs` 不需要 root 权限，会安装：

| 内容 | 位置 |
| --- | --- |
| 程序本体（含随包 mpv 与 Electron） | `~/.local/opt/xiaobai-player/`（内部目录） |
| 终端启动器（唯一终端命令） | `~/.local/bin/xiaobai-player` |
| 桌面图标 | `~/.local/share/icons/hicolor/512x512/apps/xiaobai-player.png` |
| 桌面入口（应用菜单显示“小白影音”） | `~/.local/share/applications/xiaobai-player.desktop` |

安装后可在应用菜单中搜索“**小白影音**”，或在终端运行（仅需 `xiaobai-player`）：

```bash
xiaobai-player "/path/to/video.mp4"
```

> 重新安装时会自动清理旧版本遗留的 `~/.local/bin/thunder-player` 启动器、`~/.local/opt/thunder-player/` 安装目录及旧桌面入口/图标，终端命令统一使用 `xiaobai-player`。

卸载：`node scripts/install-linux.mjs --uninstall`（移除程序、`xiaobai-player` 启动器、桌面入口与图标；配置和播放记录保留在 `~/.config/小白影音`）。

## 测试与检查

```bash
npm run typecheck   # 主进程 + 渲染进程 TypeScript 检查
npm test            # 42 个单元测试：剧集解析、目录扫描、字幕编码/压缩包/本地匹配、状态持久化与旧配置清理
```

## 快捷键（迅雷影音默认键位）

| 功能 | 快捷键 |
| --- | --- |
| 播放 / 暂停 | `空格` |
| 快进 / 快退（默认 5 秒，可在设置中调整） | `→` / `←` |
| 快进 / 快退 30 秒（可在设置中调整） | `Ctrl+→` / `Ctrl+←` |
| 暂停时逐帧步进 / 步退（需在 设置 → 播放 中开启） | 暂停时 `→` / `←` |
| 音量加 / 减（默认 5%，可在设置中调整） | `↑` / `↓` |
| 静音切换 | `M`（或 `Ctrl+M`） |
| 加速 / 减速播放（±0.1x） | `Ctrl+↑` / `Ctrl+↓` |
| 常用倍速 1 / 2 / 3（默认 1x / 1.5x / 2x，可自定义） | `Ctrl+1` / `Ctrl+2` / `Ctrl+3` |
| 进入 / 退出全屏 | `Enter`（或 `Ctrl+Enter`、双击画面） |
| 退出全屏 / 关闭弹层 | `Esc` |
| 上一集 / 下一集 | `PageUp` / `PageDown` |
| 截图（默认包含字幕，可设置保存目录与是否含字幕） | `F8` |
| 设置中心 | `F2` |
| 窗口置顶 | `F11` |
| 打开文件 | `Ctrl+O` |
| 停止 | `Ctrl+S` |
| 调节音量 | 鼠标滚轮 |

其他鼠标交互：

- 单击画面：播放 / 暂停（延迟 220ms 以区分双击）
- 双击画面：全屏 / 退出全屏（迷你模式下双击恢复窗口）
- 右键画面：打开上下文菜单（打开文件、打开文件夹、添加字幕文件、播放/暂停、停止、上一集/下一集、播放模式、音轨、字幕、截图、媒体信息、窗口置顶、迷你模式、设置中心）
- 顶部栏空白处按住拖动窗口；窗口边缘 8 个方向可拖拽缩放；双击标题栏最大化 / 还原

## 功能说明

### 剧集自动解析与播放列表

打开单个剧集文件（如 `神雕侠侣-02.mp4`）时，会自动扫描同目录视频并解析出同一部剧的所有剧集，写入右侧播放列表并自然排序（2 < 10）：

- 支持中文/英文集数：`第12集`、`第2季 第03集`、`十二`、`EP05`、`E05`、`S01E02`、`1x02`、`CD1`、`[02]`、`标题-02`、`标题02` 等
- 自动清理年份、分辨率（1080p/4K）、来源（WEB-DL/BluRay）、编码（x264/H.265）、字幕组/发布组等噪音
- 同一集有多个清晰度版本时自动去重（优先当前打开文件的质量、其次分辨率、再其次文件大小）
- 自动排除预告 / 花絮 / 样片（`预告`、`花絮`、`sample`、`trailer` 等）
- 播放结束自动下一集（顺序播放 / 列表循环 / 单个循环），播完最后一集停止
- 记录播放进度，重新打开或重启后从上次位置继续播放；接近结尾（最后 5 秒内）视为已看完并清除进度
- 支持把视频、文件夹、字幕文件拖放到窗口；`Ctrl+O` 打开文件；欢迎页支持「打开文件 / 打开文件夹」与「最近播放」

可在 **设置 → 常规** 中关闭“自动添加相似文件到播放列表”“播完自动播放下一集”“记住播放进度”。

### 字幕

- **本地字幕**：自动发现同目录同名字幕（`视频名.srt`、`视频名.zh-cn.ass`、`视频名.chs&eng.srt`、`视频名.idx+sub` 等），按 设置 → 字幕 中的语言偏好排序并自动加载；也可以从字幕面板、字幕菜单或右键菜单手动添加任意本地字幕文件，或将字幕直接拖放到播放窗口
- **编码自动转换**：所有外部字幕都会自动检测编码（UTF-8 / UTF-8 BOM / UTF-16LE / UTF-16BE / GBK / GB18030 / Big5 等）并转为无 BOM 的 UTF-8 后缓存加载，彻底避免乱码
- **压缩包**：添加 zip 字幕包时自动解压并挑选字幕后缀最合适的文件（支持 VobSub `.idx/.sub` 配对）；rar / 7z 会给出明确提示，请先手动解压
- **内嵌字幕轨**：底部字幕按钮可切换内嵌/外挂字幕轨、隐藏字幕、调整字幕延迟（±0.5s）等
- **字幕样式**：设置 → 字幕 中可调整字体大小、颜色、描边粗细、显示位置、默认延迟

### 播放与界面

- 音量、静音、倍速、音轨、字幕、播放模式（顺序播放 / 列表循环 / 单个循环）
- 进度条悬停显示时间、点击/拖动跳转
- `F8` 截图：默认保存到系统图片目录下的 `小白影音` 文件夹（中文 Linux 桌面通常为 `~/图片/小白影音`；可在 设置 → 常规 修改目录与是否包含字幕），成功后左上角黄字提示，点击可打开所在目录
- 播放列表：点击切换剧集、移除单条、清空列表、添加文件、折叠/展开
- 迷你模式：顶部栏「迷你模式」按钮（画中画图标）或右键菜单 → 迷你模式；小窗置顶播放，鼠标悬停显示迷你播控条，可退出恢复原窗口大小
- 窗口置顶 `F11`、最大化/还原、无边框拖拽与 8 向缩放
- 中央 OSD（播放/暂停/快进快退秒数/音量/倍速/置顶/全屏切换等）

## 数据存储

- 配置、播放列表会话、播放进度：`state.json`（启动时会自动清理已移除的字段，例如旧版在线字幕配置）
  - Linux：`~/.config/小白影音/state.json`
  - macOS：`~/Library/Application Support/小白影音/state.json`
  - Windows：`%APPDATA%\小白影音\state.json`
- 字幕缓存（UTF-8 转换后的字幕）：`<userData>/subtitle-cache/`

## 架构

```
src/
  main/                        主进程
    index.ts                   IPC 注册、单实例、外部文件打开、启动流程
    windows.ts                 主窗口（透明无边框承载 mpv）+ 透明 overlay UI 窗口、全屏/最大化/迷你/拖动/缩放/焦点转发
    mpv.ts                     mpv 进程与 JSON IPC 控制（属性观察、200ms 进度 tick、事件；Linux 下使用 --gpu-context=x11）
    mpvBinary.ts               mpv 可执行文件定位、随包库路径环境变量（LD_LIBRARY_PATH / DYLD_LIBRARY_PATH）与版本探测
    store.ts                   自写 AppStore（settings/session/progress 持久化与校验）
    playlist/
      episodeParser.ts         剧集文件名解析与标题归一化
      scanner.ts               同目录剧集扫描、排序、去重
    subtitles/
      encoding.ts              字幕编码检测与 UTF-8 转换
      archive.ts               zip 字幕提取 / rar·7z 识别
      locals.ts                本地同名字幕匹配与语言猜测
      language.ts              语言规范化与排序
      service.ts               本地字幕发现、文件加载、编码转换与缓存
  preload/index.ts             contextBridge 暴露 window.api
  renderer/src/                React 界面（zustand 状态、组件、样式、快捷键）
  shared/                      主进程/渲染进程共享类型与 IPC 通道
tests/                         vitest 单元测试（42 个）
resources/bin/                 随包 mpv 目录（由 scripts/prepare-mpv.mjs 生成，见其 README）
scripts/                       prepare-mpv.mjs（随包 mpv 准备）、build-linux-mpv.sh（精简 Linux mpv 构建）、install-linux.mjs（用户级安装）、upload-release.mjs（上传安装包到 staging draft Release）
build/                         应用图标（icon.png / icon.ico）
electron-builder.yml          多平台打包配置
```

**窗口方案**：主窗口为透明无边框 `BrowserWindow`，mpv 通过 `--wid` 将视频渲染到主窗口的原生子窗口；前景 UI 由透明的 overlay `BrowserWindow` 承载，叠在 mpv 之上，所有鼠标/键盘交互、弹窗、右键菜单均在 overlay 中完成。Linux 下 mpv 嵌入依赖 X11，且透明的 overlay 作为独立顶层窗口管理，通过焦点与置顶状态保持在视频窗口之上（并在全屏时与主窗口同步进入/退出全屏，以覆盖顶部面板、避免工作区约束导致的 54px 偏移）；Windows 下 overlay 作为主窗口的子窗口；macOS 上 mpv 不支持 `--wid` 嵌入（会以独立窗口显示视频），窗口嵌入与界面联动尚未适配，详见下方“跨平台说明”。Linux 下当播放器失去焦点且未开启置顶/迷你模式时，overlay 会隐藏并清除 ABOVE 状态，使整个播放器像普通窗口一样退到其他应用后面；重新获得焦点（点击任务栏/程序坞、Alt+Tab 或点击视频窗口）时先提升视频窗口再重新显示 overlay，避免出现“控件悬浮在最上层、视频内容却被其他窗口遮挡”的问题。

## 打包分发

每个平台的 `pack:*` 命令都会依次执行三步：`scripts/prepare-mpv.mjs`（准备随包 mpv）→ `electron-vite build`（编译主进程 / 预加载 / 渲染进程）→ `electron-builder`（生成安装包到 `release/`）。

### 命令速查

| 平台 | 建议构建环境 | 命令 | 产物（`release/`） |
| --- | --- | --- | --- |
| Windows | Windows 10/11 x64 | `npm run pack:win` | `XiaobaiPlayer-0.1.0-setup.exe`（NSIS 安装包） |
| macOS（Apple Silicon） | M 系列 Mac | `npm run pack:mac` | `XiaobaiPlayer-0.1.0-arm64.dmg` |
| macOS（Intel） | Intel Mac | `npm run pack:mac` | `XiaobaiPlayer-0.1.0-x64.dmg` |
| Linux x64 | Linux x64 | `npm run pack:linux` | `XiaobaiPlayer-0.1.0-x86_64.AppImage`、`XiaobaiPlayer-0.1.0-amd64.deb` |
| Linux x64（仅解包目录） | Linux x64 | `npm run pack:linux:dir` | `linux-unpacked/` |
| Linux x64（用户级安装） | Linux x64 | `npm run install:local` | 安装到 `~/.local/opt/xiaobai-player/`，终端命令为 `xiaobai-player` |

通用准备与约定：

- 构建机需安装 Node.js `^20.19.0 || >=22.12.0` 与 npm，并在**目标操作系统**上执行 `npm install`（Electron、electron-builder 工具链按当前平台下载）
- 打包配置见 [`electron-builder.yml`](electron-builder.yml)；图标为 `build/icon.png`（512×512，Linux/macOS）与 `build/icon.ico`（Windows）
- 所有产物统一输出到 `release/`，产物文件名前缀为 `XiaobaiPlayer-`；安装后应用内显示名称为“小白影音”。每个平台只需下载一个安装文件即可直接安装使用，mpv 已随包内置（Windows 安装包 `.exe`、macOS `.dmg`、Linux AppImage 单文件，另提供 deb 可选）
- `resources/bin/<platform>-<arch>/` 下的 mpv 二进制已被 `.gitignore` 忽略，不随仓库分发，需在打包机上由 `prepare-mpv` / `build-linux-mpv.sh` 生成（或手动放入），再由 `extraResources` 复制到安装包的 `resources/bin/`
- 应用启动时优先使用包内 mpv（`process.resourcesPath/bin/<platform>-<arch>/mpv[.exe]`），并把同目录 `lib/` 加入 `LD_LIBRARY_PATH`（Linux）或 `DYLD_LIBRARY_PATH`（macOS）；Windows 的 DLL 与 `mpv.exe` 放在同一目录即可被自动加载
- 自动准备失败（例如无法访问 GitHub、缺少 7z 或系统未安装 mpv）时打包仍会继续，运行时回退到系统 `PATH` 中的 mpv；此时安装包不再自包含 mpv，建议排查后重新打包
- `prepare-mpv` 对已存在的二进制默认跳过，使用 `npm run prepare-mpv -- --force` 可强制重新生成当前平台/架构的 mpv

体积优化说明：

- 渲染层依赖（`react`、`react-dom`、`lucide-react`、`zustand`）已放入 `devDependencies`：它们由 Vite 打包进 `out/renderer`，不再以原始 `node_modules` 形式进入 `app.asar`（主进程仅保留 `adm-zip`、`chardet`、`iconv-lite` 三个运行时依赖）
- `electronLanguages` 仅保留 `zh-CN` 与 `en-US`，裁剪其余 Electron 界面语言包；`compression: maximum` 让各平台安装包使用最高压缩等级
- Linux 使用 `scripts/build-linux-mpv.sh` 编译的精简版 mpv/FFmpeg（含 `libdav1d` 以支持 AV1 软解，约 38 MB），是各平台中体积下降最明显的一项

### Windows：生成 .exe 安装包

环境要求：Windows 10/11 x64、Node.js 22 LTS、Git；自动下载 mpv 时需要可访问 GitHub 并安装 [7-Zip](https://www.7-zip.org/)（提供 `7z` / `7za` 命令）。

在 PowerShell 或 CMD 中执行：

```powershell
npm install
npm run pack:win
```

产物：

- `release\XiaobaiPlayer-0.1.0-setup.exe`：NSIS 安装向导，默认按当前用户安装到 `%LOCALAPPDATA%\Programs\xiaobai-player`（安装时可修改），并创建开始菜单 / 桌面快捷方式（快捷方式名称“小白影音”）
- `release\win-unpacked\`：未压缩的免安装目录，其中 `小白影音.exe` 可直接运行（需连同整个目录一起拷贝，内含 `resources\bin\win32-x64\mpv.exe` 及依赖 DLL）

随包 mpv 准备说明（Windows）：

1. 若构建机 `PATH` 中已有 `mpv.exe`，脚本会直接复制 `mpv.exe` 及同目录的 `.dll` / `.exe` 依赖到 `resources\bin\win32-x64\`
2. 否则通过 GitHub API 获取 [shinchiro/mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake/releases) 最新版的 `mpv-x86_64-*.7z`，用 `7z` 解压并提取 `mpv.exe` 及全部依赖到 `resources\bin\win32-x64\`
3. 网络下载受限时，可手动下载上述构建并解压，把 `mpv.exe` 与同目录全部 `.dll` / `.exe` 复制到 `resources\bin\win32-x64\`；或设置环境变量 `MPV_WIN_URL` 指向可用镜像地址后重新运行：

```powershell
$env:MPV_WIN_URL = "https://your-mirror.example/mpv-x86_64.7z"
npm run pack:win
```

4. 在 Windows 构建机上，脚本还会把 Electron 自带的 `vulkan-1.dll` 复制到 `resources\bin\win32-x64\`（`mpv.exe` 启动时依赖该 DLL；运行时也会从 Electron 安装目录加载作为兜底）
5. 如需强制重新生成随包 mpv：

```powershell
npm run prepare-mpv -- --platform win32 --arch x64 --force
```

补充说明：

- 当前配置仅生成 x64 的 NSIS 安装包（`electron-builder.yml` 中 `win.target` 为 `nsis`、`arch` 为 `x64`）
- 默认安装目录名为 `xiaobai-player`；若播放异常，可查看 `%APPDATA%\小白影音\mpv.log` 中的 mpv 日志
- 建议在 Windows 上构建；在 Linux / macOS 上交叉构建 Windows 安装包需要 Wine 及额外的工具链下载，本项目未验证该路径

### macOS：生成 .dmg 安装包

环境要求：macOS 15+（Apple Silicon 或 Intel，与目标架构一致；随包 mpv 官方构建要求 macOS 15+）、Xcode Command Line Tools（提供 `otool`、`install_name_tool`、`codesign`）、Node.js 22 LTS。无需安装 Homebrew mpv（如本机已安装 Homebrew/系统 mpv，`prepare-mpv` 默认也会复制它；传入 `--mac-archive` 可强制使用官方 mpv 构建）。

```bash
xcode-select --install
npm install
npm run pack:mac
# 强制下载官方 mpv macOS Release 构建（Apple Silicon 或 Intel 按当前主机架构选择）
npm run prepare-mpv -- --platform darwin --force --mac-archive
npm run pack:mac
```

产物（按当前 Mac 架构生成）：

- Apple Silicon：`release/XiaobaiPlayer-0.1.0-arm64.dmg`
- Intel：`release/XiaobaiPlayer-0.1.0-x64.dmg`
- 中间产物：`release/mac-arm64/小白影音.app` 或 `release/mac/小白影音.app`

随包 mpv 准备说明（macOS）：

- 默认优先查找 `PATH`、`/opt/homebrew/bin/mpv` 或 `/usr/local/bin/mpv`：递归把 mpv 的非系统 dylib 复制到 `resources/bin/darwin-<arch>/lib/`，用 `install_name_tool` 将依赖路径改写为 `@loader_path/...`，并用 `codesign --sign -` 做 ad-hoc 签名
- 若本机没有 mpv，或启用 `--mac-archive`（CI 默认），则下载 mpv 官方 Release 构建（默认 `v0.42.0` 的 `mpv-v0.42.0-macos-15-{arm,intel}.zip`），解压并保留官方目录结构：`resources/bin/darwin-<arch>/{mpv,lib/,Frameworks/libMoltenVK.dylib,Resources/vulkan/icd.d/MoltenVK_icd.json}`，随后做 ad-hoc 签名并校验 `--version` 与 `libdav1d` AV1 解码器；可用 `MPV_MACOS_VERSION` / `MPV_MACOS_URL` 覆盖版本或下载地址
- 运行时 `src/main/mpvBinary.ts` 会自动注入 `DYLD_LIBRARY_PATH`，并把 `VK_DRIVER_FILES` / `VK_ICD_FILENAMES` 指向随包 `MoltenVK_icd.json`

强制重新生成：

```bash
npm run prepare-mpv -- --force
npm run prepare-mpv -- --platform darwin --force --mac-archive
```

补充说明：

- `electron-builder.yml` 中 `mac.target` 为 `dmg` 且未固定 `arch`，默认只打包当前主机架构；需要同时提供 arm64 与 x64 两个 dmg 时，请分别在 Apple Silicon 与 Intel 构建机上执行 `npm run pack:mac`（CI 已同时包含两种架构 runner）
- macOS 仅生成 `.dmg`（不生成 `.zip`）
- 默认未配置 Apple Developer 签名与公证：其他 Mac 首次打开可能被 Gatekeeper 拦截，可右键 → 打开，或在“系统设置 → 隐私与安全性”中放行（必要时执行 `xattr -cr "/Applications/小白影音.app"`）；正式分发建议准备 Developer ID 证书并配置 `CSC_LINK`、`CSC_KEY_PASSWORD` 及公证相关环境变量（`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` 等）
- 必须在 macOS 上生成 dmg（依赖 `hdiutil` 等 macOS 工具），Linux / Windows 上无法直接产出 dmg
- 如果无法联网下载官方 mpv 且本机也没有 Homebrew mpv，可以手动把 mpv 及其 dylib 放到 `resources/bin/darwin-<arch>/`（详见 [`resources/bin/README.md`](resources/bin/README.md)），但推荐让脚本自动准备

### Linux：生成 AppImage / deb 或本地安装

```bash
# 首次：安装精简版 mpv 的编译依赖（Ubuntu 22.04）
sudo apt-get install -y --no-install-recommends \
  build-essential nasm pkg-config python3 curl ca-certificates xz-utils \
  libass-dev libfribidi-dev libfreetype6-dev libfontconfig1-dev libharfbuzz-dev zlib1g-dev \
  libdav1d-dev liblua5.2-dev \
  libx11-dev libxext-dev libxinerama-dev libxrandr-dev libxss-dev \
  libgl1-mesa-dev libegl1-mesa-dev \
  libasound2-dev libpulse-dev libva-dev libvdpau-dev
npm install
npm run build:mpv               # 编译精简版 FFmpeg + mpv → resources/bin/linux-x64/（约 38 MB）
npm run pack:linux              # AppImage + deb → release/
npm run pack:linux:dir          # 仅生成解包目录 release/linux-unpacked/
npm run install:local           # 打包（dir）并安装到当前用户 ~/.local
```

- `build:mpv` 使用 FFmpeg 4.4.2（共享库，保留解码器/解封装/滤镜并启用 libdav1d 以支持 AV1 软解，仅启用 PNG 编码器用于截图，关闭网络、除 PNG 截图外的编码器与复用器等）与 mpv 0.34.1（仅 CLI，开启 X11/GLX/EGL、ALSA/PulseAudio、VAAPI/VDPAU、libass，关闭 JS、Wayland、Vulkan/libplacebo、DVD/蓝光、libarchive、uchardet、JACK/OpenAL/SDL2 等可选组件），编译产物与所需非 glibc 动态库由 `prepare-mpv` 打包到 `resources/bin/linux-x64/{mpv,lib/}`；源码缓存在 `.cache/mpv-build/`
- 若不运行 `build:mpv` 且系统安装了 `mpv`，`prepare-mpv` 会回退为复制系统 mpv 及其全部非 glibc 动态库（体积约 200+ MB）
- `pack:linux` 生成 `release/XiaobaiPlayer-0.1.0-x86_64.AppImage`（单文件可执行，内置 mpv，可直接运行）与 `release/XiaobaiPlayer-0.1.0-amd64.deb`（可选）
- `install:local` 不需要 root，会把程序安装到 `~/.local/opt/xiaobai-player/` 并写入 `xiaobai-player` 启动器、桌面入口与图标（详见上文“Linux 本地用户级安装”）
- 若 `electron-builder` 需要下载 Electron 且访问 GitHub 超时，可指定镜像后重试，例如：

```bash
ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/ npm run pack:linux
```

### 自动发布 GitHub Releases（GitHub Actions）

仓库内置 [`.github/workflows/release.yml`](.github/workflows/release.yml)，在 Linux x64 / Windows x64 / macOS（Apple Silicon，macos-15）/ macOS（Intel，macos-15-intel）四个 GitHub 托管 runner 上分别构建并上传安装包到 GitHub Releases：

- **自动触发**：只有推送到 `release/**` 形式的分支（如 `release/v0.1.0`）才会触发构建，其他分支和 tag 推送不会触发；Release tag 由分支名去掉 `release/` 前缀得到（`release/v0.1.0` → `v0.1.0`）：

  ```bash
  git checkout -b release/v0.1.0
  git push origin release/v0.1.0
  ```

- **手动触发**：在 GitHub 仓库的 Actions 页面选择 “Build and Release” → Run workflow，填写 `tag`（如 `v0.1.0`）即可重新生成/覆盖发布
- **发布产物**：
  - Linux：`XiaobaiPlayer-0.1.0-x86_64.AppImage`、`XiaobaiPlayer-0.1.0-amd64.deb`
  - Windows：`XiaobaiPlayer-0.1.0-setup.exe`
  - macOS：`XiaobaiPlayer-0.1.0-arm64.dmg`（Apple Silicon，macos-15）与 `XiaobaiPlayer-0.1.0-x64.dmg`（Intel，macos-15-intel）；仅生成 dmg，不生成 zip
- 工作流会先运行 `npm run typecheck`、`npm test`；Linux 任务在 runner 上安装编译依赖（含 `libdav1d-dev`）并执行 `scripts/build-linux-mpv.sh` 生成精简版 mpv（约 38 MB，替代原先 200+ MB 的系统 mpv 动态库），Windows/macOS 任务用 `prepare-mpv` 准备随包 mpv（macOS 使用 `--mac-archive` 下载官方 `v0.42.0` 的 arm64/intel 构建，自带 `libdav1d`、MoltenVK 与 Vulkan ICD）；打包完成后工作流会校验四个平台安装目录中的 `mpv` 可执行 `--version` 且包含 `libdav1d` AV1 解码器
- 发布流程不使用 `actions/upload-artifact`：私有仓库 Actions artifact 配额有限，而一次发版 4 个平台安装包约 1.2 GB。`prepare` job 先创建唯一临时 tag 的 staging draft Release，各平台构建校验完成后由 `scripts/upload-release.mjs` 直接把安装包上传为该草稿的资产（Release 资产不占 Actions 存储配额）；全部平台成功后 `publish` job 确认 5 类安装包齐全，删除仓库中所有历史 Release 与 tag，再将草稿改名为最终版本号并公开（每次发版只保留本次 Release）；任一平台失败则由 `cleanup-staging` 删除本次草稿，历史 Release 保持不变

### 跨平台说明

- 本项目在 Linux X11 环境下完成开发与验证，已验证 `release/linux-unpacked`、AppImage、deb 与用户级安装（含 AV1/Opus、H.264/AAC、内嵌字幕、GBK 本地字幕、快捷键、截图、自动连播等项目）
- Windows / macOS 由 GitHub Actions CI 构建安装包（macOS 同时构建 Apple Silicon 与 Intel 两种 dmg，仅产出 dmg 不产出 zip），并校验随包 `mpv` 可运行且包含 `libdav1d` AV1 解码器（macOS 还校验 `libMoltenVK.dylib` 与 `MoltenVK_icd.json` 就位），但未在开发机上实机启动验证。由于 mpv 使用 `--wid` 嵌入：Windows 上由 mpv 创建子窗口；macOS 上 mpv 不支持 `--wid`（会以独立窗口显示视频），因此 macOS 的窗口嵌入与界面联动仍需后续适配。如遇嵌入或打包问题，可优先检查 `src/main/windows.ts` 中 overlay 的父子窗口与全屏逻辑，以及 `resources/bin` 中的 mpv 是否与目标架构和依赖匹配
- 手动放置 mpv 的目录约定、来源与许可说明见 [`resources/bin/README.md`](resources/bin/README.md)
- **mpv 采用 GPLv2+ 许可**：随包分发 mpv 时需遵守 GPL 相关义务（提供许可证文本与对应源码获取方式）

## 许可证

本仓库代码为**所有权利保留**（`package.json` 声明 `UNLICENSED`）：未经版权人书面许可，任何人不得使用、复制、修改或再分发本仓库代码。

第三方组件不受此限，按其各自许可证分发：

- 随包 mpv 播放内核：许可说明见上文「跨平台说明」与 [`resources/bin/README.md`](resources/bin/README.md)；macOS 内嵌播放运行时为 LGPL 兼容的源码构建（mpv `-Dgpl=false`、FFmpeg `--disable-gpl --disable-nonfree`），对应源码信息见构建产物 `runtime-manifest.json`
- `scripts/embedded-mpv/` 下 vendored 自 IPTVnator 的脚本与 mpv 补丁：MIT，完整许可文本与署名见 [`scripts/embedded-mpv/ATTRIBUTION.md`](scripts/embedded-mpv/ATTRIBUTION.md)
- Electron / React 等依赖：MIT 等各自开源许可证
