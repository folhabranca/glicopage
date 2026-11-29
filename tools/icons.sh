#!/bin/sh
# Gera os ícones PNG do app a partir de app/icon.svg (a gota com a curva). Precisa de rsvg-convert.
#   sh tools/icons.sh
# icon-192/512: com os cantos arredondados do SVG (navegador, Android "any").
# icon-180 (iPhone) e icon-maskable-512 (Android): fundo até a borda, porque o sistema recorta o
# formato; no maskable, o desenho encolhe para caber na área segura (círculo de 80% do lado).
set -eu
cd "$(dirname "$0")/.."
src=app/icon.svg
out=app/icons
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# fundo até a borda: sem o rx do quadrado
sed 's/ rx="7"//' "$src" > "$tmp/full.svg"
# maskable: fundo até a borda e o desenho a 80% no centro
sed -e 's/ rx="7"//' -e 's|"/><path|"/><g transform="translate(16 16) scale(.8) translate(-16 -16)"><path|' -e 's|</svg>|</g></svg>|' "$src" > "$tmp/maskable.svg"
rsvg-convert -w 192 -h 192 "$src" -o "$out/icon-192.png"
rsvg-convert -w 512 -h 512 "$src" -o "$out/icon-512.png"
rsvg-convert -w 180 -h 180 "$tmp/full.svg" -o "$out/icon-180.png"
rsvg-convert -w 512 -h 512 "$tmp/maskable.svg" -o "$out/icon-maskable-512.png"
echo "ícones gerados em $out/"
