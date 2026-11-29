#!/bin/sh
# Entrada do container: confere NS_ORIGINS e sobe o Caddy. O Caddyfile da imagem traz {$NS_ORIGINS}
# na CSP (connect-src), e o Caddy troca pelo valor do ambiente ao ler a configuração. Como essa troca
# acontece antes de o Caddy interpretar o arquivo, um valor com aspas ou chaves mudaria a configuração:
# por isso só passam origens (letras, números e : / . * - _ separados por espaço).
set -eu

export NS_ORIGINS="${NS_ORIGINS:-https:}"
case "$NS_ORIGINS" in
  *[!A-Za-z0-9:/.*_\ -]* | '' | ' '*)
    echo "NS_ORIGINS inválido: use origens separadas por espaço, por exemplo https://meu-ns.exemplo.com" >&2
    exit 1;;
esac
if [ "$NS_ORIGINS" = "https:" ]; then
  echo "AVISO: NS_ORIGINS não definido: a página poderá se conectar a qualquer site HTTPS." >&2
  echo "       Restrinja aos seus Nightscouts com NS_ORIGINS no arquivo .env (veja o README)." >&2
fi
echo "connect-src: 'self' $NS_ORIGINS" >&2

exec "$@"
