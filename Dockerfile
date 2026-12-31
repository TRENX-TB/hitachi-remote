# Hitachi Remote: one container, one port, with the server and the web page.
# The base image is pinned to a Node major and an Alpine release: a rebuild with --pull picks up their security fixes, and
# Dependabot suggests the next ones.

############################ 1. dependencies ############################
FROM node:26-alpine3.25 AS deps
WORKDIR /app
# only the two manifests first, so this layer is reused until a dependency changes
COPY package.json package-lock.json ./
# no install scripts: nothing here needs one (better-sqlite3 brings ready-made binaries for amd64 and arm64), and they are the
# usual way in for a hijacked package
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
# Of better-sqlite3's binaries, and SQLite's source, keep only the one this image loads.
# The last line opens a database, so an image that can't stops here.
RUN rm -rf node_modules/@types \
 && cd node_modules/better-sqlite3 \
 && keep="$(node -p "require('path').basename(require('./lib/binding').getPrebuildPath() || '')")" \
 && if [ -n "$keep" ]; then rm -rf deps src build; for f in prebuilds/*.node; do [ "${f##*/}" = "$keep" ] || rm -f "$f"; done; fi \
 && node -e "new (require('better-sqlite3'))(':memory:').prepare('SELECT 1').get()"

############################ 2. the app ############################
# "app": GitHub's build never takes this stage from its cache, or apk upgrade would keep bringing old packages (.github/workflows/ci.yml)
FROM node:26-alpine3.25 AS app
LABEL org.opencontainers.image.title="Hitachi Remote" \
      org.opencontainers.image.description="Self-hosted remote control, temperature history and energy tracker for Hitachi air conditioners" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/TRENX-TB/hitachi-remote" \
      net.unraid.docker.webui="http://[IP]:[PORT:24726]/" \
      net.unraid.docker.icon="https://raw.githubusercontent.com/TRENX-TB/hitachi-remote/main/public/icon-512.png"

# tini passes signals on, tzdata makes TZ work, su-exec is for starting as root (docker/entrypoint.sh).
# npm and its own dependencies aren't needed to run the app, so they go.
# apk upgrade: Alpine's security fixes that are newer than the base image.
RUN apk upgrade --no-cache \
 && apk add --no-cache tini su-exec tzdata \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV NODE_ENV=production \
    CONFIG_DIR=/config \
    TZ=Etc/UTC

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json LICENSE THIRD_PARTY.md ./
COPY server ./server
COPY public ./public
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh && mkdir -p /config && chown 99:100 /config

# not root: 99:100 is "nobody:users", the owner of app data on Unraid
USER 99:100
VOLUME ["/config"]
EXPOSE 24726

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO /dev/null "http://127.0.0.1:${PORT:-24726}/api/health" || wget -qO /dev/null "http://127.0.0.1:${TCP_PORT_24726:-24726}/api/health" || exit 1

ENTRYPOINT ["/sbin/tini", "--", "/entrypoint.sh"]
CMD ["node", "server/index.js"]
