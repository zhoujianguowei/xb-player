# mpv 播放内核放置说明

本应用使用 **mpv** 作为播放内核（独立进程 + IPC 控制 + `--wid` 原生窗口嵌入）。
## 自动准备（推荐）

打包脚本会自动调用 `node scripts/prepare-mpv.mjs` 准备当前平台的 mpv：

- Linux：推荐运行 `npm run build:mpv`（`scripts/build-linux-mpv.sh`）用精简配置编译 FFmpeg 4.4.2（含 libdav1d，支持 AV1 软解）+ mpv 0.34.1 并把 `mpv` 及其全部非 glibc 动态库整理到 `resources/bin/linux-x64/{mpv,lib/}`（约 38 MB），脚本最后会自检 `--version` 与 libdav1d 解码器；未构建时会回退为 `node scripts/prepare-mpv.mjs --platform linux --arch x64`，把系统 `mpv` 及其全部非 glibc 动态库复制过来（体积约 200+ MB）
- Windows：优先复制 `PATH` 中的 `mpv.exe`；否则调用 GitHub API 获取 shinchiro/mpv-winbuild-cmake 最新构建并下载解压（可用 `MPV_WIN_URL` 覆盖下载地址，或用 `--force` 强制重新生成）
- macOS：默认复制 Homebrew/系统 `mpv` 与依赖 dylib（`install_name_tool` 改写加载路径并做 ad-hoc 签名）；未找到本机 mpv 或传入 `--mac-archive` 时下载官方 Release 构建（`mpv-v0.42.0-macos-15-arm.zip` / `mpv-v0.42.0-macos-15-intel.zip`，需 macOS 15+），整理为 `resources/bin/darwin-<arch>/{mpv,lib/,Frameworks/libMoltenVK.dylib,Resources/vulkan/icd.d/MoltenVK_icd.json}`，并用 `MPV_MACOS_VERSION` / `MPV_MACOS_URL` 覆盖版本或地址
- 已存在时默认跳过；`npm run prepare-mpv -- --force` 可重新生成

应用启动 mpv 时会自动把同目录 `lib/` 加入 `LD_LIBRARY_PATH`（Linux）或 `DYLD_LIBRARY_PATH`（macOS），Windows 的 DLL 与 `mpv.exe` 放在同一目录即可被自动找到；Windows 下还会把 Electron 安装目录加入 `PATH` 并作为 mpv 的工作目录，以便加载 Electron 自带的 `vulkan-1.dll`（`mpv.exe` 启动时依赖该 DLL）。

## 查找顺序

默认会按以下顺序查找 mpv 可执行文件：

1. 打包后的资源目录：`process.resourcesPath/bin/<platform>-<arch>/mpv[.exe]`
2. 打包后的资源目录：`process.resourcesPath/bin/mpv[.exe]`
3. 开发环境：`<项目目录>/resources/bin/<platform>-<arch>/mpv[.exe]`
4. macOS 附加查找：`/opt/homebrew/bin/mpv`、`/usr/local/bin/mpv`
5. 系统 `PATH` 中的 `mpv`

> 因此，如果你已经在系统里安装了 mpv（Linux 的 `apt install mpv`、macOS 的 `brew install mpv`、Windows 把 mpv 放进 `PATH`），无需再放任何文件即可直接运行。

## 目录约定（随包分发时）

把对应平台的 mpv 放到下列位置，`npm run pack:*` 打包时会自动复制到安装包的 `resources/bin/` 下：

| 平台 | 架构 | 放置路径 |
| --- | --- | --- |
| Linux | x64 | `resources/bin/linux-x64/mpv` |
| Linux | arm64 | `resources/bin/linux-arm64/mpv` |
| Windows | x64 | `resources/bin/win32-x64/mpv.exe` |
| Windows | arm64 | `resources/bin/win32-arm64/mpv.exe` |
| macOS | Intel | `resources/bin/darwin-x64/mpv` |
| macOS | Apple Silicon | `resources/bin/darwin-arm64/mpv` |

Linux / macOS 上请确保 `mpv` 具有可执行权限（`chmod +x`）。

## 手动放置

如果不使用自动脚本，按上表把 `mpv`（以及同目录 `lib/`、DLL/dylib 等依赖）放到对应目录即可，`npm run pack:*` 会整体复制 `resources/bin/`。

## 来源与许可

- 官方下载：<https://mpv.io/installation/>（Windows 可使用 shinchiro 的构建：<https://github.com/shinchiro/mpv-winbuild-cmake/releases>；macOS 可使用 mpv 官方 Release 的 `mpv-v0.42.0-macos-15-arm/intel.zip` 或 Homebrew 的 `mpv` 并附带所需 dylib）。
- **mpv 使用 GPLv2+ 许可证**。本应用以独立进程方式调用 mpv，并未修改 mpv 源码；随安装包分发 mpv 二进制时，请遵守 GPL 的相应义务（提供许可证文本与对应源码获取方式）。
- Windows 的 `mpv.exe` 请选择包含全部依赖的完整构建；macOS 如需自带 mpv，请确保 `mpv` 及其动态库依赖（如 FFmpeg、libass 等）可被正常加载，必要时使用 `otool -L mpv` 检查。
