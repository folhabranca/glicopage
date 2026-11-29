#!/bin/sh
# Monta o site para a Cloudflare (Workers static assets ou Pages; ou outro host que leia _headers):
# o mesmo build do container, mais um _headers com os cabeçalhos de segurança do Caddyfile e um
# 404.html. Sem o 404.html, a Cloudflare poderia devolver a página inicial com 200 para qualquer caminho
# que não existe (o container devolve 404).
#
# uso: NS_ORIGINS="https://meu-ns.exemplo.com" sh tools/pages-build.sh [saída, padrão dist]
# NS_ORIGINS é o mesmo build arg do Dockerfile (CSP connect-src); padrão "https:" = qualquer HTTPS.
set -eu

SRC="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$SRC/dist}"
NS_ORIGINS="${NS_ORIGINS:-https:}"
case "$NS_ORIGINS" in *[\;\"\'\$\|\\]*) echo "NS_ORIGINS inválido" >&2; exit 1;; esac

sh "$SRC/build.sh" "$OUT"

if [ "$NS_ORIGINS" = "https:" ]; then
  cat >&2 <<'AVISO'
AVISO: NS_ORIGINS não definido. A página poderá se conectar a qualquer site HTTPS (CSP connect-src https:).
       Para uma cópia só sua, restrinja aos seus Nightscouts:
       NS_ORIGINS="https://meu-ns.exemplo.com" sh tools/pages-build.sh
       Numa página pública, para qualquer pessoa usar o próprio Nightscout, "https:" é o esperado.
AVISO
fi

# Os cabeçalhos vêm do Caddyfile (uma fonte só): cada linha `Nome "valor"` dentro do bloco
# `header { ... }` do snippet (seguranca). O Cache-Control fica com o padrão da Cloudflare (revalida
# a cada acesso).
{
  echo '/*'
  sed -n '/^(seguranca) {/,/^}/ s/^[[:space:]]*\([A-Z][A-Za-z-]*\) "\(.*\)"$/  \1: \2/p' "$SRC/Caddyfile" \
    | sed "s|__NS_ORIGINS__|$NS_ORIGINS|"
} > "$OUT/_headers"
grep -q 'Content-Security-Policy:' "$OUT/_headers" || { echo "ERRO: CSP não encontrada no Caddyfile" >&2; exit 1; }
! grep -q __NS_ORIGINS__ "$OUT/_headers"

cat > "$OUT/404.html" <<'HTML'
<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Não encontrado</title></head>
<body><p>Página não encontrada. <a href="/">Abrir GlicoPage</a></p></body></html>
HTML
echo "pages ok -> $OUT (connect-src: $NS_ORIGINS)"
