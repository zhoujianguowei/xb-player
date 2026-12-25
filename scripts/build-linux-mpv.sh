#!/usr/bin/env bash
# Build a trimmed Linux x64 mpv (CLI only, no libmpv) for bundling into
# resources/bin/linux-x64/. Uses FFmpeg 4.4.x (shared, decoder/filter only)
# and mpv 0.34.1, then copies mpv plus all non-glibc shared libraries into
# resources/bin/linux-x64/{mpv,lib/}.
#
# Build dependencies on Ubuntu 22.04 (install before running):
#   sudo apt-get install -y build-essential nasm pkg-config python3 curl ca-certificates xz-utils \
#     libass-dev libfribidi-dev libfreetype6-dev libfontconfig1-dev libharfbuzz-dev zlib1g-dev \
#     libdav1d-dev liblua5.2-dev \
#     libx11-dev libxext-dev libxinerama-dev libxrandr-dev libxss-dev \
#     libgl1-mesa-dev libegl1-mesa-dev \
#     libasound2-dev libpulse-dev libva-dev libvdpau-dev
#
# Environment overrides:
#   MPV_BUILD_CACHE  download cache dir (default: <repo>/.cache/mpv-build)
#   MPV_BUILD_WORK   build tree dir     (default: <cache>/work)
#   FFMPEG_URL       FFmpeg source tarball URL
#   MPV_URL          mpv source tarball URL
#   JOBS             parallel make jobs (default: nproc)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CACHE="${MPV_BUILD_CACHE:-$ROOT/.cache/mpv-build}"
WORK="${MPV_BUILD_WORK:-$CACHE/work}"
JOBS="${JOBS:-$(nproc)}"

FFMPEG_VERSION="${FFMPEG_VERSION:-4.4.2}"
MPV_VERSION="${MPV_VERSION:-0.34.1}"
FFMPEG_URL="${FFMPEG_URL:-http://archive.ubuntu.com/ubuntu/pool/universe/f/ffmpeg/ffmpeg_${FFMPEG_VERSION}.orig.tar.xz}"
MPV_URL="${MPV_URL:-http://archive.ubuntu.com/ubuntu/pool/universe/m/mpv/mpv_${MPV_VERSION}.orig.tar.gz}"

log() { echo "[build-linux-mpv] $*"; }

for cmd in gcc g++ make python3 pkg-config curl tar strip node; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "[build-linux-mpv] missing required command: $cmd" >&2
    exit 1
  fi
done

mkdir -p "$CACHE" "$WORK"

fetch() {
  local url="$1" dest="$2"
  if [ -s "$dest" ]; then
    log "using cached $(basename "$dest")"
    return 0
  fi
  log "downloading $url"
  local tmp="${dest}.part"
  rm -f "$tmp"
  curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 -o "$tmp" "$url"
  mv "$tmp" "$dest"
}

FF_ARCHIVE="$CACHE/ffmpeg-${FFMPEG_VERSION}.tar.xz"
MPV_ARCHIVE="$CACHE/mpv-${MPV_VERSION}.tar.gz"
fetch "$FFMPEG_URL" "$FF_ARCHIVE"
fetch "$MPV_URL" "$MPV_ARCHIVE"

FF_SRC="$WORK/ffmpeg-${FFMPEG_VERSION}"
MPV_SRC="$WORK/mpv-${MPV_VERSION}"
if [ ! -f "$FF_SRC/configure" ]; then
  log "extracting FFmpeg ${FFMPEG_VERSION}"
  tar -C "$WORK" -xf "$FF_ARCHIVE"
fi
if [ ! -f "$MPV_SRC/wscript" ]; then
  log "extracting mpv ${MPV_VERSION}"
  tar -C "$WORK" -xf "$MPV_ARCHIVE"
fi

FF_PREFIX="$WORK/ffmpeg-prefix"
MPV_PREFIX="$WORK/mpv-prefix"

# ---------------------------------------------------------------------------
# FFmpeg: shared libraries, decoders/demuxers/filters kept (including AV1 via
# libdav1d; FFmpeg 4.4's built-in AV1 decoder is not usable for software decode),
# encoders limited to PNG (needed by mpv screenshots), no programs/docs/network/autodetect.
# ---------------------------------------------------------------------------
log "building FFmpeg ${FFMPEG_VERSION} (${JOBS} jobs)"
cd "$FF_SRC"
./configure \
  --prefix="$FF_PREFIX" \
  --enable-shared --disable-static --enable-pic \
  --disable-programs --disable-doc --disable-debug \
  --disable-autodetect --disable-network --disable-iconv \
  --disable-encoders --enable-encoder=png \
  --disable-muxers --disable-avdevice --disable-postproc \
  --enable-zlib --enable-vaapi --enable-vdpau --enable-libdav1d \
  --extra-cflags="-O2"
make -j"$JOBS"
make install

# Strip FFmpeg shared libraries (keep dynamic symbols only).
for so in "$FF_PREFIX"/lib/libav*.so.* "$FF_PREFIX"/lib/libsw*.so.*; do
  [ -f "$so" ] || continue
  if [ ! -L "$so" ]; then
    strip --strip-unneeded "$so" 2>/dev/null || true
  fi
done

# ---------------------------------------------------------------------------
# mpv: X11/GLX/EGL, ALSA/PulseAudio, VAAPI/VDPAU, libass, Lua (needed for
# --osc/--load-scripts options used by the app; JavaScript remains disabled).
# Disabled: JS scripting, Wayland, Vulkan/libplacebo, DVD/Blu-ray/CDDA,
# libarchive, uchardet, JACK/OpenAL/SDL2, rubberband, vapoursynth, lcms2,
# zimg, caca, sixel, jpeg, xv, libavdevice, libmpv (library API).
# ---------------------------------------------------------------------------
log "building mpv ${MPV_VERSION} (${JOBS} jobs)"
cd "$MPV_SRC"
if [ ! -f ./waf ]; then
  if [ -s "$CACHE/waf" ]; then
    cp "$CACHE/waf" ./waf
    chmod +x ./waf
  else
    python3 ./bootstrap.py
    cp ./waf "$CACHE/waf" || true
  fi
fi

export LD_LIBRARY_PATH="$FF_PREFIX/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export PKG_CONFIG_PATH="$FF_PREFIX/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"

./waf configure \
  --prefix="$MPV_PREFIX" \
  --disable-debug-build \
  --disable-manpage-build --disable-html-build --disable-pdf-build \
  --disable-javascript --disable-uchardet \
  --disable-dvdnav --disable-cdda --disable-libarchive --disable-libbluray \
  --disable-caca --disable-sdl2 --disable-jack --disable-openal --disable-rubberband \
  --disable-vapoursynth --disable-lcms2 --disable-zimg --disable-vulkan --disable-libplacebo \
  --disable-wayland --disable-xv --disable-jpeg --disable-libavdevice \
  --disable-sixel --disable-shaderc --disable-spirv-cross --disable-d3d11 \
  --disable-egl-drm --disable-gl-wayland --disable-vaapi-drm --disable-vaapi-wayland \
  --disable-libmpv-shared --disable-libmpv-static --disable-cplugins \
  --enable-x11 --enable-gl-x11 --enable-egl --enable-egl-x11 \
  --enable-alsa --enable-pulse \
  --enable-vaapi --enable-vaapi-x11 --enable-vdpau --enable-vdpau-gl-x11

./waf build -j"$JOBS"

BUILT_MPV="$MPV_SRC/build/mpv"
if [ ! -f "$BUILT_MPV" ]; then
  echo "[build-linux-mpv] mpv binary not found at $BUILT_MPV" >&2
  exit 1
fi
strip --strip-unneeded "$BUILT_MPV"

# ---------------------------------------------------------------------------
# Bundle mpv + all non-glibc shared libraries (FFmpeg prefix + system libs).
# ---------------------------------------------------------------------------
log "bundling mpv + shared libraries into resources/bin/linux-x64"
cd "$ROOT"
MPV_BIN_OVERRIDE="$BUILT_MPV" \
MPV_EXTRA_LIB_PATH="$FF_PREFIX/lib" \
  node scripts/prepare-mpv.mjs --platform linux --arch x64 --force

# Sanity check: AV1 software decoding (libdav1d) must be available in the bundled mpv.
if ! LD_LIBRARY_PATH="$ROOT/resources/bin/linux-x64/lib" "$ROOT/resources/bin/linux-x64/mpv" --no-config --vd=help 2>/dev/null | grep -q 'libdav1d'; then
  echo "[build-linux-mpv] bundled mpv is missing the libdav1d AV1 decoder" >&2
  exit 1
fi

log "done: $(du -sh "$ROOT/resources/bin/linux-x64" | cut -f1) total"
