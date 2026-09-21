#!/usr/bin/env bash
set -euo pipefail

# WHY this script exists: the user stated on 2026-09-21, quoted exactly,
# "Write a script you run on the Ubuntu machine itself." This rejects a
# GitHub Actions workflow. You commit this script, push it, and the user
# pulls and runs it on their own Ubuntu 24.04 machine. This machine
# (macOS) can never run the real build, so every Linux-only step below
# was checked against 2026 sources instead of guessed. See the Phase 3
# report for the exact sources.
#
# This script follows scripts/setup-ubuntu.sh's own shape: the same
# SCRIPT_DIR/REPO_ROOT resolution, the same "refuse a non-Linux system
# with a clear message and exit 1" rule, and the same numbered section
# banners.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
NODE_CHECK_SCRIPT="$SCRIPT_DIR/check-node-version.mjs"
DESKTOP_DIR="$REPO_ROOT/packages/desktop"

echo "=================================================================="
echo "scripts/build-appimage.sh"
echo "Builds the x-editor Linux AppImage (x64) on this machine."
echo "=================================================================="
echo
echo "Repository root: $REPO_ROOT"
cd "$REPO_ROOT"

echo
echo "-- Step 1: Check the operating system --"
OS_NAME="$(uname -s)"
if [ "$OS_NAME" != "Linux" ]; then
  echo "This script builds the Linux AppImage. It runs on Linux only. Found: $OS_NAME." >&2
  echo "Run this script on the Ubuntu machine instead." >&2
  exit 1
fi

IS_UBUNTU=0
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  if [ "${ID:-}" = "ubuntu" ]; then
    IS_UBUNTU=1
    echo "Found: ${PRETTY_NAME:-Ubuntu}."
  else
    echo "Warning: this script targets Ubuntu 24.04. Found: ${PRETTY_NAME:-$OS_NAME}." >&2
    echo "Continuing, because the steps below apply to most Linux distributions." >&2
  fi
else
  echo "Warning: /etc/os-release is missing, so the distribution name is unknown." >&2
  echo "Continuing, because this is Linux." >&2
fi

echo
echo "-- Step 2: Check the Node.js version --"
if ! command -v node > /dev/null 2>&1; then
  echo "Node.js is not installed. Run scripts/setup-ubuntu.sh first." >&2
  exit 1
fi
if ! node "$NODE_CHECK_SCRIPT"; then
  exit 1
fi
echo "Found Node.js $(node --version). The version meets the minimum this project needs."

if ! command -v pnpm > /dev/null 2>&1; then
  echo "pnpm is not installed on this machine. Install it, then run this script again." >&2
  echo "  npm install -g pnpm" >&2
  exit 1
fi
echo "Found pnpm $(pnpm --version)."

# -- Step 3: Problem 2 of the brief. AppImage needs FUSE 2 to mount and
# run. Ubuntu 22.04 and later dropped `libfuse2` from the default
# install. This checks the real shared library through `ldconfig`, not
# only a package name, because a future Ubuntu release can rename the
# package again without moving the library itself.
#
# Source: electron-builder's own v26 troubleshooting page (the version
# installed in this repository is 26.15.3) states plainly: "AppImage
# won't run: FUSE not found... The AppImage runtime requires FUSE."
# https://www.electron.build/v26/docs/troubleshooting (Linux-Specific
# section, read 2026-09-21). electron-builder v27 ships a static AppImage
# runtime that drops this requirement, but v27 is not the version this
# project uses.
#
# Source for the Ubuntu 24.04 package name: the official AppImage project
# documentation states "In Ubuntu 24.04, the libfuse2 package was renamed
# to libfuse2t64." https://docs.appimage.org/user-guide/troubleshooting/fuse.html
# and https://github.com/AppImage/AppImageKit/wiki/FUSE (both read
# 2026-09-21). This is part of Ubuntu 24.04's wider "t64" package rename
# for 64-bit time_t support, the same rename that affects libasound2 and
# libgtk-3-0 below.
echo
echo "-- Step 3: Check FUSE (needed to RUN the AppImage, not to build it) --"
FUSE_FOUND=0
if ldconfig -p 2> /dev/null | grep -q "libfuse\.so\.2"; then
  FUSE_FOUND=1
  echo "Found libfuse.so.2. The AppImage can mount and run on this machine."
else
  echo "Warning: libfuse.so.2 was not found." >&2
  if [ "$IS_UBUNTU" -eq 1 ]; then
    echo "On Ubuntu 24.04, install it with:" >&2
    echo "  sudo apt install libfuse2t64" >&2
  else
    echo "On Ubuntu 24.04 and Debian 13 and later, install libfuse2t64." >&2
    echo "On Ubuntu 22.04 and earlier, install libfuse2 instead." >&2
    echo "  sudo apt install libfuse2t64   # Ubuntu 24.04+" >&2
    echo "  sudo apt install libfuse2      # Ubuntu 22.04 and earlier" >&2
  fi
  echo "The build below still completes with no FUSE installed. Only running" >&2
  echo "the finished .AppImage needs it, or run it with --appimage-extract-and-run." >&2
fi

# -- Problem 3 of the brief: electron-builder needs specific system
# libraries on a minimal Ubuntu, for example a server install with no
# desktop packages. These are the same libraries Chromium (and so
# Electron) needs to launch at all, for example libnss3 and
# libgtk-3-0t64. Ubuntu 24.04's "t64" rename changed several of these
# package names (libasound2 -> libasound2t64, libgtk-3-0 -> libgtk-3-0t64,
# and more), and that rename can differ again on a later release.
#
# Rather than hand-maintain a package name list this script would need
# updating every time Ubuntu renames a package, this reuses
# `playwright install-deps --dry-run`, already a project dependency
# (`playwright` in the repository root's package.json). Playwright's own
# CLI help states this mode: "simulate the install via apt-get and exit
# with a non-zero code if any required packages are missing... Useful
# for non-interactive verification scripts." Playwright's Chromium is the
# same engine Electron bundles, so the same system libraries apply.
echo
echo "-- Step 3b: Check the system libraries Electron's Chromium needs --"
if pnpm exec playwright install-deps chromium --dry-run > /tmp/x-editor-appimage-deps-check.log 2>&1; then
  echo "All required system libraries for Chromium/Electron are present."
else
  echo "Warning: one or more system libraries Electron needs are missing." >&2
  cat /tmp/x-editor-appimage-deps-check.log >&2
  echo >&2
  echo "Install them with:" >&2
  echo "  sudo pnpm exec playwright install-deps chromium" >&2
  echo "This command names the exact packages for your Ubuntu version, because" >&2
  echo "package names such as libasound2 changed to libasound2t64 on Ubuntu 24.04." >&2
fi
rm -f /tmp/x-editor-appimage-deps-check.log

echo
echo "-- Step 4: Disk space and the Electron download --"
echo "Electron downloads its own Linux binary, roughly 300 MB, the first"
echo "time this machine installs a package that depends on it."
df -h .

echo
echo "-- Step 5: Install dependencies --"
echo "Running: pnpm install"
# No --force. That flag downloads every platform's optional binaries and
# wastes disk space and bandwidth, when only this platform's is needed.
pnpm install

echo
echo "-- Step 6: Build the editor bundle and the desktop bundle --"
pnpm --filter @x-editor/editor build
pnpm --filter @x-editor/desktop build

echo
echo "-- Step 7: Run electron-builder for the Linux AppImage x64 target --"
echo "This can download an AppImage packaging toolset the first time it runs."
pnpm --filter @x-editor/desktop run package -- --linux AppImage

echo
echo "-- Step 8: Locate the built AppImage --"
RELEASE_DIR="$DESKTOP_DIR/release"
APPIMAGE_PATH="$(find "$RELEASE_DIR" -maxdepth 1 -type f -name '*.AppImage' -print -quit 2> /dev/null || true)"
if [ -z "$APPIMAGE_PATH" ]; then
  echo "electron-builder did not produce a .AppImage file under $RELEASE_DIR." >&2
  echo "Check the electron-builder output above for the real error." >&2
  exit 1
fi
chmod 755 "$APPIMAGE_PATH"
APPIMAGE_SIZE="$(du -h "$APPIMAGE_PATH" | cut -f1)"

echo
echo "=================================================================="
echo "Build finished."
echo "=================================================================="
echo "File:  $APPIMAGE_PATH"
echo "Size:  $APPIMAGE_SIZE"
echo
echo "Run it with:"
echo "  \"$APPIMAGE_PATH\""

if [ "$FUSE_FOUND" -eq 0 ]; then
  echo
  echo "FUSE was not found in step 3 above. Install it first, or run with:"
  echo "  \"$APPIMAGE_PATH\" --appimage-extract-and-run"
fi

# -- Problem 1 of the brief: the Chrome sandbox fails under Ubuntu 24.04
# AppArmor. Ubuntu 23.10 and later restrict unprivileged user namespaces
# through an AppArmor policy, on by default since 24.04 LTS
# (`kernel.apparmor_restrict_unprivileged_userns=1`). Chromium's sandbox
# needs an unprivileged user namespace, AppArmor denies it with no
# per-app profile, and Electron aborts with exactly the message this
# section is named after.
#
# Sources (read 2026-09-21): electron/electron#41066 ("All versions of
# Electron... fail to open on Ubuntu 24.04+ due to
# kernel.apparmor_restrict_unprivileged_userns=1 by default"),
# https://ubuntu.com/blog/ubuntu-23-10-restricted-unprivileged-user-namespaces,
# and electron-userland/electron-builder#8635 ("Add apparmor profile").
# electron-builder 26.0.1 and later DOES generate an AppArmor profile
# automatically, but only for an installed .deb or .rpm target
# (electron-builder#8440: "AppArmor support can only be added for
# installed packages... there's no way to auto-create an AppArmor
# profile for AppImages", because an AppImage has no fixed install path
# an AppArmor profile can name ahead of time). This project only builds
# the AppImage target, so that automatic fix does not apply here.
#
# The fix below follows the same pattern Ubuntu's own AppArmor team
# suggests in the upstream bug for exactly this "no fixed path" case
# (Launchpad bug 2046844): a profile that names the AppImage's own file
# path directly, with a `userns,` grant, keeps Chromium's real sandbox
# instead of turning it off. `--no-sandbox` is named only as an explicit,
# manual fallback below. It is never set inside this project's own
# application code, because that would turn off a real security boundary
# for every user, every time, with no choice in the matter.
echo
echo "=================================================================="
echo "If it aborts with a sandbox error"
echo "=================================================================="
cat << EOF
Ubuntu 23.10 and later block the Chromium sandbox's unprivileged user
namespace by default through AppArmor. If the app aborts with a message
naming "The SUID sandbox helper binary was found, but is not configured
correctly," this is that defect, not a bug in this project.

Recommended fix: grant this one file a userns AppArmor profile. This
keeps the real sandbox. Move the AppImage to a stable path first, because
an AppArmor profile names one exact path.

  sudo tee /etc/apparmor.d/x-editor-appimage > /dev/null << PROFILE
abi <abi/4.0>,
include <tunables/global>

profile x-editor-appimage "$APPIMAGE_PATH" flags=(unconfined) {
  userns,
  include if exists <local/x-editor-appimage>
}
PROFILE
  sudo apparmor_parser -r /etc/apparmor.d/x-editor-appimage

Manual fallback, only if you choose to accept a weaker sandbox for this
one run: pass --no-sandbox by hand. This project's own code never sets
this flag for you.

  "$APPIMAGE_PATH" --no-sandbox
EOF
