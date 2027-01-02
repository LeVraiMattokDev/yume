#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 ]]; then
  echo "Expected one AppImage or extracted AppDir" >&2
  exit 1
fi

root=$1
if [[ ! -d "$root" ]]; then
  image=$(realpath -e "$root")
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  (cd "$work" && "$image" --appimage-extract >/dev/null)
  root=$work/squashfs-root
fi

plugins=$root/usr/lib/gstreamer-1.0
shopt -s nullglob
files=("$plugins"/libgst*.so)
echo "GStreamer plugins: ${#files[@]}"
for name in coreelements playback app typefindfunctions isomp4 matroska vpx libav audioconvert audioresample autodetect alsa pulseaudio; do
  if [[ ! -f "$plugins/libgst$name.so" ]]; then
    echo "Missing GStreamer plugin libgst$name.so" >&2
    exit 1
  fi
done
