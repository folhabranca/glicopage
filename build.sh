#!/bin/sh
# Monta o site final em $OUT a partir de app/ + custom/.
# Usado pelo Dockerfile; também pode rodar localmente: ./build.sh dist
set -eu

SRC="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$SRC/dist}"

rm -rf "$OUT"
mkdir -p "$OUT/custom/reports"
cp -r "$SRC/app/." "$OUT/"
cp "$SRC/custom/custom-core.js" "$OUT/custom/"
# O texto da licença, ligado no rodapé (.txt: servido como texto, e não baixado)
cp "$SRC/LICENSE" "$OUT/LICENSE.txt"

# Núcleo (módulo ES) + relatórios em ordem alfabética (use prefixos 10-, 20-...).
# Arquivos com "_" no início são ignorados (ex.: _template.js).
scripts='    <script type="module" src="custom/custom-core.js"></script>\n'
for f in "$SRC"/custom/reports/*.js; do
  [ -e "$f" ] || continue
  name="$(basename "$f")"
  case "$name" in _*) continue ;; esac
  cp "$f" "$OUT/custom/reports/"
  scripts="$scripts    <script src=\"custom/reports/$name\" defer></script>\n"
done

# Injeta antes de </body>: módulos e scripts defer rodam na ordem do documento,
# depois do js/main.js do app
awk -v scripts="$scripts" '
  /<\/body>/ && !done { printf "%s", scripts; done=1 }
  { print }
' "$OUT/index.html" > "$OUT/index.html.tmp" && mv "$OUT/index.html.tmp" "$OUT/index.html"

# Data e hora do build (UTC), mostradas no rodapé. BUILD_TIME de fora fixa o valor (build reprodutível)
BUILD_TIME="${BUILD_TIME:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
case "$BUILD_TIME" in *[!0-9TZ:-]*) echo "ERRO: BUILD_TIME inválido: $BUILD_TIME" >&2; exit 1 ;; esac
sed "s|<meta name=\"glicopage-build\" content=\"\">|<meta name=\"glicopage-build\" content=\"$BUILD_TIME\">|" "$OUT/index.html" > "$OUT/index.html.tmp" && mv "$OUT/index.html.tmp" "$OUT/index.html"
grep -q "glicopage-build\" content=\"$BUILD_TIME\"" "$OUT/index.html" || { echo "ERRO: falha ao gravar a data do build" >&2; exit 1; }
# Número da versão, do arquivo VERSION (ex.: 0.001), mostrado no rodapé junto com a data
VERSION="$(tr -d ' \n\r' < "$SRC/VERSION")"
printf '%s' "$VERSION" | grep -Eq '^[0-9]+(\.[0-9]+)*$' || { echo "ERRO: VERSION inválida: $VERSION" >&2; exit 1; }
sed "s|<meta name=\"glicopage-version\" content=\"\">|<meta name=\"glicopage-version\" content=\"$VERSION\">|" "$OUT/index.html" > "$OUT/index.html.tmp" && mv "$OUT/index.html.tmp" "$OUT/index.html"
grep -q "glicopage-version\" content=\"$VERSION\"" "$OUT/index.html" || { echo "ERRO: falha ao gravar a versão" >&2; exit 1; }
# A mesma data num arquivo à parte: uma aba aberta há dias consulta e descobre que há build novo (ui/update.js)
printf '{"version":"%s","build":"%s"}\n' "$VERSION" "$BUILD_TIME" > "$OUT/version.json"

grep -q 'custom/custom-core.js' "$OUT/index.html" || { echo "ERRO: falha ao injetar scripts customizados" >&2; exit 1; }
echo "build ok -> $OUT (versão $VERSION)"
