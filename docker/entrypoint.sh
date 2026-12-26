#!/bin/sh
# The image runs as 99:100, not as root. If the container is started as root all the same (docker run --user 0:0), it gives
# the data folder to PUID:PGID and carries on as that user: the way to keep the files under another owner.
set -e

DATA="${CONFIG_DIR:-/config}"
umask "${UMASK:-002}"

if [ "$(id -u)" = "0" ]; then
  PUID="${PUID:-99}"
  PGID="${PGID:-100}"
  mkdir -p "$DATA"
  # only when needed, so a big folder doesn't slow down every start
  if [ "$(stat -c '%u:%g' "$DATA")" != "${PUID}:${PGID}" ]; then
    chown -R "${PUID}:${PGID}" "$DATA"
  fi
  find "$DATA" -maxdepth 1 -name 'data.db*' ! -user "${PUID}" -exec chown "${PUID}:${PGID}" {} +
  exec su-exec "${PUID}:${PGID}" "$@"
fi

if [ ! -w "$DATA" ] || { [ -e "$DATA/data.db" ] && [ ! -w "$DATA/data.db" ]; }; then
  echo "Hitachi Remote can't write to its data folder ($DATA). It runs as $(id -u):$(id -g)." >&2
  echo "Give the folder to that user on the host:   chown -R $(id -u):$(id -g) <the folder you mapped to $DATA>" >&2
  exit 1
fi

exec "$@"
