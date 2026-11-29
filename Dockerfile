# Imagens fixadas por digest (atualize tag + digest juntos; veja README).

# Os estágios de teste e de montagem rodam na arquitetura de quem faz o build ($BUILDPLATFORM): o site
# é o mesmo em qualquer uma, e assim o build para arm64 não roda o Deno emulado.

# Estágio 1: testes das funções de estatística, unidades, previsão e API
FROM --platform=$BUILDPLATFORM denoland/deno:alpine-2.5.6@sha256:b9c7668c78fe393893f00b0fc8ba3d0f2e1bbb8f891a79a963b3b713ab110767 AS test
WORKDIR /src
COPY app ./app
COPY custom ./custom
COPY tests ./tests
# o teste da versão lê o VERSION
COPY VERSION ./
# --allow-read: os testes de ids, contraste e "nada herdado" leem os arquivos do app
RUN deno test --quiet --allow-read tests/ && touch /tests-passed

# Estágio 2: monta o site (app + relatórios customizados) e a configuração do Caddy
FROM --platform=$BUILDPLATFORM alpine:3.22@sha256:5291449c3df73caf6ed85e649dec1b9e818b39a5d8c871e97afc13e9cd5e8fa8 AS build
# Dependência explícita: o build falha se os testes falharem
COPY --from=test /tests-passed /tmp/tests-passed
WORKDIR /src
COPY build.sh VERSION LICENSE ./
COPY app ./app
COPY custom ./custom
COPY Caddyfile ./
# As origens do connect-src (NS_ORIGINS) vêm do ambiente quando o container sobe: o Caddy lê {$NS_ORIGINS}
RUN sh ./build.sh /site \
    && sed 's|__NS_ORIGINS__|{$NS_ORIGINS}|' Caddyfile > /Caddyfile \
    && ! grep -q __NS_ORIGINS__ /Caddyfile

# De onde vem o binário do Caddy (a imagem oficial)
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS caddy

# Estágio 3: Caddy sem root servindo os arquivos estáticos, com HTTPS automático.
# Parte do alpine em vez da imagem do Caddy para não herdar os VOLUMEs /data e /config dela.
FROM alpine:3.22@sha256:5291449c3df73caf6ed85e649dec1b9e818b39a5d8c871e97afc13e9cd5e8fa8
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY --from=caddy /etc/mime.types /etc/mime.types
COPY --from=build /Caddyfile /etc/caddy/Caddyfile
COPY --from=build /site /srv
COPY --chmod=755 entrypoint.sh /usr/local/bin/entrypoint.sh
# Certificados e chaves do ACME ficam em /data (monte um volume: sem ele, cada recriação do container
# pede certificados novos e pode bater no limite do Let's Encrypt). /config só guarda o estado do Caddy.
ENV XDG_DATA_HOME=/data XDG_CONFIG_HOME=/config
RUN mkdir -p /data /config && chown 10001:10001 /data /config
USER 10001:10001
# 80: desafio do Let's Encrypt e redirecionamento para HTTPS; 443/tcp: HTTP/1.1 e HTTP/2; 443/udp: HTTP/3
EXPOSE 80 443 443/udp
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8081/healthz || exit 1
# NS_ORIGINS: Nightscouts a que a página pode se conectar (CSP connect-src), separados por espaço.
# Ex.: "https://meu-ns.exemplo.com https://outro-ns.exemplo.com". Padrão: qualquer HTTPS.
ENV NS_ORIGINS="https:"
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
