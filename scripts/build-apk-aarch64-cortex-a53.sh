#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Debian/Ubuntu 本地一键构建；ARM64 宿主目前支持 Debian（含 Debian 系 Armbian）。
set -eu

usage() {
  cat <<'EOF'
用法：./scripts/build-apk-aarch64-cortex-a53.sh [--skip-deps]

构建 OpenWrt 25.12.5 / mediatek/filogic / aarch64_cortex-a53 APK。
默认自动安装 apt 编译依赖（需要 root 或 sudo），下载并校验 SDK、Rust、Zig，
执行许可证审计，生成主包、简体中文语言包与 SHA256SUMS。
--skip-deps  跳过 apt 安装；工具链、SDK 下载与许可证检查仍正常执行。

可覆盖的环境变量（目录应使用绝对路径，且不能包含空白）：
  BUILD_CACHE_DIR  SDK 与下载缓存，默认 <仓库>/.toolchain/apk-cortex-a53
  TOOLCHAIN_DIR    原生 Rust/Zig，默认 <BUILD_CACHE_DIR>/toolchain-<宿主架构>
  OUT_DIR          输出根目录，默认 <仓库>/out
  BUILD_JOBS       SDK 编译并发数，默认可用 CPU 核心数；同时作为 Rust 默认值
  CARGO_BUILD_JOBS 单独覆盖 Rust 编译并发数，默认跟随 BUILD_JOBS

结果：<OUT_DIR>/aarch64_cortex-a53/；日志：<OUT_DIR>/build-logs/cortex-a53/。
本脚本只构建软件包，不在宿主或路由器上安装软件包。
EOF
}

INSTALL_DEPS=1
case "${1:-}" in
  --help|-h) usage; exit 0 ;;
  --skip-deps) INSTALL_DEPS=0; shift ;;
  '') ;;
  *) usage >&2; exit 2 ;;
esac
[ "$#" -eq 0 ] || { usage >&2; exit 2; }

fail() { echo "ERROR: $*" >&2; exit 1; }

configure_build_jobs() {
  BUILD_JOBS=${BUILD_JOBS:-$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1)}
  CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-$BUILD_JOBS}
  for jobs in "$BUILD_JOBS" "$CARGO_BUILD_JOBS"; do
    case "$jobs" in ''|0*|*[!0-9]*) fail "BUILD_JOBS / CARGO_BUILD_JOBS 必须为正整数：$jobs" ;; esac
  done
  export BUILD_JOBS CARGO_BUILD_JOBS
}
configure_build_jobs
echo "==> 编译并发：SDK make -j$BUILD_JOBS，Rust $CARGO_BUILD_JOBS 个任务"

WORK_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
HOST_ARCH=$(uname -m)
case "$HOST_ARCH" in x86_64|aarch64) ;; *) fail "仅支持 x86_64 / aarch64 Linux 宿主" ;; esac
[ "$(uname -s)" = Linux ] || fail "请在 Linux 构建机运行"
BUILD_CACHE_DIR=${BUILD_CACHE_DIR:-$WORK_DIR/.toolchain/apk-cortex-a53}
TOOLCHAIN_DIR=${TOOLCHAIN_DIR:-$BUILD_CACHE_DIR/toolchain-$HOST_ARCH}
OUT_DIR=${OUT_DIR:-$WORK_DIR/out}
for dir in "$WORK_DIR" "$BUILD_CACHE_DIR" "$TOOLCHAIN_DIR" "$OUT_DIR"; do
  case "$dir" in /*) ;; *) fail "目录必须是绝对路径：$dir" ;; esac
  case "$dir" in *[[:space:]]*) fail "OpenWrt SDK 不支持含空白的构建路径：$dir" ;; esac
done
mkdir -p "$BUILD_CACHE_DIR" "$TOOLCHAIN_DIR" "$OUT_DIR/build-logs/cortex-a53"
LOG_DIR="$OUT_DIR/build-logs/cortex-a53"
# 防止两个进程同时覆盖同一 SDK、工具链或结果。
command -v flock >/dev/null || fail "缺少 flock（请安装 util-linux）"
exec 9>"$BUILD_CACHE_DIR/build.lock"
flock -n 9 || fail "该缓存目录已有构建运行：$BUILD_CACHE_DIR"
exec 8>"$OUT_DIR/build-logs/cortex-a53/build.lock"
flock -n 8 || fail "该输出目录已有构建运行：$OUT_DIR"

run_logged() {
  phase=$1
  shift
  echo "==> $phase（日志：$LOG_DIR/$phase.log）"
  # 函数不能直接放进 if 条件：POSIX shell 会连带关闭其内部的 set -e。
  # 独立子进程保留失败即退出的语义，父进程负责打印对应日志。
  ( "$@" ) >"$LOG_DIR/$phase.log" 2>&1 &
  phase_pid=$!
  if wait "$phase_pid"; then
    echo "==> $phase 完成"
  else
    tail -60 "$LOG_DIR/$phase.log" >&2
    fail "$phase 失败，完整日志：$LOG_DIR/$phase.log"
  fi
}

as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

install_dependencies() {
  command -v apt-get >/dev/null || fail "自动安装仅支持 apt；备齐依赖后可用 --skip-deps"
  if [ "$(id -u)" -ne 0 ]; then
    command -v sudo >/dev/null || fail "安装依赖需要 root 或 sudo"
    sudo -v
  fi
  if [ "$HOST_ARCH" = aarch64 ]; then
    # Ubuntu ARM 的 ports 源不提供 amd64；不能直接混入 Debian 的运行库。
    # shellcheck disable=SC1091
    . /etc/os-release
    [ "$ID" = debian ] || fail "ARM64 自动安装需要 Debian 系统（含 Debian 系 Armbian）"
    as_root dpkg --add-architecture amd64
  fi
  as_root apt-get update
  as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y \
    build-essential binutils ca-certificates curl file git gawk gettext \
    flex bison libncurses-dev libssl-dev zlib1g-dev libelf-dev \
    python3 rsync unzip xz-utils zstd patch perl pkgconf nodejs shellcheck
  if [ "$HOST_ARCH" = aarch64 ]; then
    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y \
      qemu-user-static binfmt-support libc6:amd64 libstdc++6:amd64 zlib1g:amd64
    as_root update-binfmts --enable qemu-x86_64
  fi
}

if [ "$INSTALL_DEPS" = 1 ]; then run_logged dependencies install_dependencies; fi
for cmd in make gcc g++ curl file git gawk python3 rsync zstd xz node sha256sum readelf; do
  command -v "$cmd" >/dev/null || fail "缺少 $cmd，请去掉 --skip-deps 重新运行"
done
if [ "$HOST_ARCH" = aarch64 ]; then
  grep -q '^enabled$' /proc/sys/fs/binfmt_misc/qemu-x86_64 2>/dev/null \
    || fail "QEMU x86_64 binfmt 未启用；请在支持 binfmt_misc 的宿主运行"
fi

OPENWRT_VERSION=25.12.5
SDK_NAME=openwrt-sdk-25.12.5-mediatek-filogic_gcc-14.3.0_musl.Linux-x86_64
SDK_SHA256=ff4a38a397caa2cfe1c39e18f84ddede14878221b3593c3f2c4cfe24e3ec4c25
SDK_DIR="$BUILD_CACHE_DIR/$SDK_NAME"
export WORK_DIR TOOLCHAIN_DIR SDK_DIR
export FORCE_UNSAFE_CONFIGURE=1
# SDK 位于仓库的忽略目录中，不能让 LuCI 的 findrev 误读外层仓库而给语言包版本 0。
export GIT_CEILING_DIRECTORIES="$BUILD_CACHE_DIR${GIT_CEILING_DIRECTORIES:+:$GIT_CEILING_DIRECTORIES}"
# luci.mk 的子 make 不主动导出该 Kconfig 值；让 Rust 产物落入 APK 专用目录。
export CONFIG_USE_APK=y

# 下载临时文件通过官方哈希校验才改名；失败不会留下可复用的半成品。
download_checked() {
  url=$1 dest=$2 checksum=$3
  if [ -f "$dest" ] && printf '%s  %s\n' "$checksum" "$dest" | sha256sum -c - >/dev/null 2>&1; then return; fi
  curl -fL --retry 3 --connect-timeout 30 "$url" -o "$dest.part"
  printf '%s  %s\n' "$checksum" "$dest.part" | sha256sum -c -
  mv "$dest.part" "$dest"
}

prepare_sdk() {
  download_checked "https://downloads.openwrt.org/releases/$OPENWRT_VERSION/targets/mediatek/filogic/$SDK_NAME.tar.zst" \
    "$BUILD_CACHE_DIR/$SDK_NAME.tar.zst" "$SDK_SHA256"
  if [ ! -f "$SDK_DIR/.mt5700-sdk-verified" ]; then
    tar --zstd -xf "$BUILD_CACHE_DIR/$SDK_NAME.tar.zst" -C "$BUILD_CACHE_DIR"
    printf '%s\n' "$SDK_SHA256" > "$SDK_DIR/.mt5700-sdk-verified"
  fi
  [ "$(cat "$SDK_DIR/.mt5700-sdk-verified")" = "$SDK_SHA256" ] || fail "SDK 缓存版本不匹配"
  "$SDK_DIR/staging_dir/host/bin/apk" --version
}
run_logged sdk-download prepare_sdk

run_logged toolchain env SDK_BUILD_PHASE=deps SDK_SKIP_SYSTEM_DEPS=1 OUT_DIR="$OUT_DIR" \
  sh "$WORK_DIR/scripts/sdk-build.sh" aarch64_cortex-a53 aarch64-unknown-linux-musl "$OPENWRT_VERSION" mediatek/filogic
export RUSTUP_HOME="$TOOLCHAIN_DIR/rust"
export CARGO_HOME="$TOOLCHAIN_DIR/cargo"
export PATH="$TOOLCHAIN_DIR/bin:$CARGO_HOME/bin:$PATH"

install_audit_tool() {
  tool=$1 version=$2 checksum=$3
  archive="$tool-$version-$HOST_ARCH-unknown-linux-musl"
  download_checked "https://github.com/EmbarkStudios/$tool/releases/download/$version/$archive.tar.gz" \
    "$BUILD_CACHE_DIR/$archive.tar.gz" "$checksum"
  mkdir -p "$TOOLCHAIN_DIR/audit/$archive" "$TOOLCHAIN_DIR/bin"
  tar -xzf "$BUILD_CACHE_DIR/$archive.tar.gz" -C "$TOOLCHAIN_DIR/audit/$archive" --strip-components=1
  ln -sf "$TOOLCHAIN_DIR/audit/$archive/$tool" "$TOOLCHAIN_DIR/bin/$tool"
}
prepare_audit_tools() {
  case "$HOST_ARCH" in
    aarch64)
      deny_sha=995c82be0defc7a025cae49a2aa2644ce8245c9a3318fc4103907c6a285e8c7d
      about_sha=eb4d9ff6ebd2518152a8308729431a04b3836e71d2bd5ead7aea69f91a71162e ;;
    x86_64)
      deny_sha=9f12ed4c49936e09b48bf862b595cde2fe64fcbd9d74dfacac6131ca824c8d5f
      about_sha=3ad1e94ea1e63d69d1961f4fb15ccbbe9575d906111f96d2cb4dce6df48f71b4 ;;
  esac
  # 固定版本与 CI 一致；SHA256 来自各上游 Release 的对应归档。
  install_audit_tool cargo-deny 0.20.2 "$deny_sha"
  install_audit_tool cargo-about 0.9.3 "$about_sha"
}
run_logged audit-tools prepare_audit_tools

cd "$WORK_DIR"
run_logged static-check node tests/static-check.js
run_logged license-metadata node tests/license-metadata-test.js
cd "$WORK_DIR/src/rust"
run_logged licenses cargo deny --locked check licenses
run_logged sources cargo deny --locked check sources
run_logged bans cargo deny --locked check bans
LICENSE_REPORT="$BUILD_CACHE_DIR/RUST-DEPENDENCIES.md"
export LICENSE_REPORT
run_logged license-report cargo about generate --locked --fail about.hbs -o "$LICENSE_REPORT"
[ -s "$LICENSE_REPORT" ] || fail "未生成依赖许可证报告"

# 每次使用新的收集目录，防止旧包被误判为本次构建成功。
STAGE_DIR=$(mktemp -d "$BUILD_CACHE_DIR/result.XXXXXX")
trap 'rm -rf "$STAGE_DIR"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
run_logged build env SDK_BUILD_PHASE=build OUT_DIR="$STAGE_DIR" \
  sh "$WORK_DIR/scripts/sdk-build.sh" aarch64_cortex-a53 aarch64-unknown-linux-musl "$OPENWRT_VERSION" mediatek/filogic

PKG_VERSION=$(sed -n 's/^PKG_VERSION:=//p' "$WORK_DIR/Makefile")
PKG_RELEASE=$(sed -n 's/^PKG_RELEASE:=//p' "$WORK_DIR/Makefile")
RESULT_DIR="$STAGE_DIR/aarch64_cortex-a53"
MAIN_APK="$RESULT_DIR/luci-app-mt5700-$PKG_VERSION-r$PKG_RELEASE.apk"
[ -s "$MAIN_APK" ] || fail "缺少本版本主包：$MAIN_APK"
set -- "$RESULT_DIR"/luci-i18n-mt5700-zh-cn-*.apk
if [ "$#" -ne 1 ] || [ ! -s "$1" ]; then fail "缺少简体中文语言包或存在多个旧版本"; fi
I18N_APK=$1
grep -qx 'MATCH=yes' "$RESULT_DIR/ARCH.txt" || fail "SDK 架构不匹配"
grep -qx 'CONFIG_USE_APK=y' "$SDK_DIR/.config" || fail "SDK 未启用 APK"

verify_packages() {
  apk_tool="$SDK_DIR/staging_dir/host/bin/apk"
  for package in "$MAIN_APK" "$I18N_APK"; do
    "$apk_tool" verify --allow-untrusted "$package"
    "$apk_tool" adbdump "$package" > "$STAGE_DIR/metadata.txt"
    if [ "$package" = "$MAIN_APK" ]; then
      package_arch=aarch64_cortex-a53
      grep -Eq "^[[:space:]]*version: $PKG_VERSION-r$PKG_RELEASE$" "$STAGE_DIR/metadata.txt" || fail "主包元数据版本错误"
    else
      package_arch=noarch
    fi
    grep -Eq "^[[:space:]]*arch: $package_arch$" "$STAGE_DIR/metadata.txt" || fail "APK 内部架构错误：$package"
  done
  mkdir -p "$STAGE_DIR/extracted"
  "$apk_tool" extract --allow-untrusted --no-chown --destination "$STAGE_DIR/extracted" "$MAIN_APK"
  backend="$STAGE_DIR/extracted/usr/bin/mt5700d"
  [ -x "$backend" ] || fail "APK 未包含可执行后端"
  readelf -h "$backend" | grep -q 'Machine:.*AArch64' || fail "后端 ELF 架构错误"
  if readelf -l "$backend" | grep -q INTERP; then fail "后端应为 musl 静态链接"; fi
  if [ "$HOST_ARCH" = aarch64 ]; then
    backend_version=$("$backend" --version)
    echo "$backend_version"
    [ "$(printf '%s\n' "$backend_version" | awk '{print $1 " " $2}')" = "mt5700d $PKG_VERSION" ] || fail "后端自报版本不一致"
  else
    # x86 宿主不能直接执行 ARM 二进制；核对其编译注入的版本文本。
    strings "$backend" | grep -Fq "$PKG_VERSION" || fail "后端缺少编译版本"
  fi
  cmp "$LICENSE_REPORT" "$STAGE_DIR/extracted/usr/share/licenses/luci-app-mt5700/RUST-DEPENDENCIES.md"
  cmp "$WORK_DIR/root/usr/share/licenses/luci-app-mt5700/CDLA-Permissive-2.0.txt" \
    "$STAGE_DIR/extracted/usr/share/licenses/luci-app-mt5700/CDLA-Permissive-2.0.txt"
  file "$backend"
}
run_logged verify verify_packages
cp "$LICENSE_REPORT" "$RESULT_DIR/"
{
  cat "$RESULT_DIR/ARCH.txt"
  printf 'PKG_VERSION=%s\nPKG_RELEASE=%s\nBUILD_HOST=%s\n' "$PKG_VERSION" "$PKG_RELEASE" "$HOST_ARCH"
  printf 'BUILD_JOBS=%s\nCARGO_BUILD_JOBS=%s\n' "$BUILD_JOBS" "$CARGO_BUILD_JOBS"
  git -C "$WORK_DIR" rev-parse HEAD
  git -C "$WORK_DIR" status --short
  rustc --version
  zig version
} > "$RESULT_DIR/BUILD-INFO.txt"
(cd "$RESULT_DIR" && sha256sum ./*.apk > SHA256SUMS && sha256sum -c SHA256SUMS)
mkdir -p "$OUT_DIR/aarch64_cortex-a53"
# 只替换本脚本管理的文件，保留用户放在输出目录的其它文件。
find "$OUT_DIR/aarch64_cortex-a53" -maxdepth 1 -type f \
  \( -name 'luci-app-mt5700-*.apk' -o -name 'luci-i18n-mt5700-zh-cn-*.apk' \) -delete
cp "$RESULT_DIR"/* "$OUT_DIR/aarch64_cortex-a53/"
echo "==> 构建成功：$OUT_DIR/aarch64_cortex-a53/"
ls -lh "$OUT_DIR/aarch64_cortex-a53/"*.apk
