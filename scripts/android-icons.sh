#!/usr/bin/env bash
# Make Android's launcher icons from Parachute's icon (assets/icon.svg), with Tauri's own icon tool.
#   scripts/android-icons.sh
# Writes the same set to src-tauri/icons/android/ and to src-tauri/gen/android/app/src/main/res/ (the one the build
# reads): an adaptive icon (the cream glyph on transparent, the pine-green background colour, a white monochrome layer
# for themed icons) and the legacy squares and circles at every density.
# The glyph is drawn at the icon's own scale: the 1024 square maps to the 72dp a launcher shows of the 108dp layer, so
# the glyph sits well inside the 66dp circle no mask cuts (src/androidIcons.test.ts checks it).
# A bare `tauri icon` would write gen/android's icons without the monochrome layer and on a white background: use this.
set -euo pipefail
cd "$(dirname "$0")/.."

src=assets/icon.svg
bg=$(sed -n 's/.*<rect width="1024" height="1024"[^>]*fill="\(#[0-9a-fA-F]*\)".*/\1/p' "$src")
[[ -n "$bg" ]] || { echo "no background colour in $src" >&2; exit 1; }
glyph=$(grep -v -e '^<svg' -e '^</svg' -e '<rect width="1024" height="1024"' "$src")

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$src" "$work/icon.svg"
# the 108dp layer: 1536 units around the 1024 square
printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-256 -256 1536 1536">\n%s\n</svg>\n' "$glyph" >"$work/foreground.svg"
sed -E 's/fill="#[0-9a-fA-F]+"/fill="#ffffff"/g; s/stroke="#[0-9a-fA-F]+"/stroke="#ffffff"/g' "$work/foreground.svg" >"$work/monochrome.svg"
cat >"$work/icon.json" <<EOF
{ "default": "icon.svg", "bg_color": "$bg", "android_fg": "foreground.svg", "android_fg_scale": 100, "android_monochrome": "monochrome.svg" }
EOF
npx tauri icon "$work/icon.json" -o "$work/out" >/dev/null

# the round icon is the same adaptive icon (Tauri writes only ic_launcher.xml)
cp "$work/out/android/mipmap-anydpi-v26/ic_launcher.xml" "$work/out/android/mipmap-anydpi-v26/ic_launcher_round.xml"

for dest in src-tauri/icons/android src-tauri/gen/android/app/src/main/res; do
  mkdir -p "$dest"
  cp -R "$work/out/android/." "$dest/"
done
echo "android icons written (background $bg)"
