# 第三方代码署名（ATTRIBUTION）

本目录下的部分脚本与补丁 vendored 自 **IPTVnator**（<https://github.com/4gray/iptvnator>），
其许可证为 MIT：

```
MIT License

Copyright (c) 2019-2026 4gray

Permission is hereby granted, free to get a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons
to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
```

vendored 的文件：

- `download-pinned-source.mjs` — 校验 SHA-256 的源码下载（原样使用）
- `macos-source-patches.mjs` — mpv 源码补丁注册与应用（补丁路径已改为本目录）
- `macos-runtime-symbols.mjs` — dylib 未解析符号检查（原样使用）
- `patches/mpv/0001..0004` — mpv 0.41.0 的本地补丁（原样使用；其中
  0001/0002 已并入上游 <https://github.com/mpv-player/mpv/pull/18383>，
  0003/0004 为 IPTVnator 的本地修复，分别对应其 issue #2487 与 #1740）

`build-macos-libmpv.mjs` 与 `stage-macos-libmpv.mjs` 参照 IPTVnator 的
`tools/embedded-mpv/build-macos-runtime.mjs`、`tools/packaging/embedded-mpv-packaging.cjs`
改编（固定版本、构建参数、dylib 安装名重写与 ad-hoc 签名流程），并按本项目
需要调整了命名、路径与产物布局。

随包分发的 libmpv 运行时为 **LGPL 兼容**的源码构建：mpv 以
`-Dgpl=false -Dlibmpv=true` 构建，FFmpeg 以 `--disable-gpl --disable-nonfree`
构建。按 LGPL 要求，发布 macOS 二进制时应附上对应源码包（见构建产物中的
`runtime-manifest.json`）。