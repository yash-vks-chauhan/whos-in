#!/bin/sh
# Only an ephemeral private Unix socket, never a developer's configured database.
set -eu
umask 077
root=$(mktemp -d /tmp/whos-pg.XXXXXXXX)
cleanup() {
  if [ -f "$root/data/postmaster.pid" ]; then
    pg_ctl -D "$root/data" -m fast -w stop || return
  fi
  rm -rf "$root"
}
trap cleanup EXIT
initdb -D "$root/data" -U planner --auth-host=reject --auth-local=trust --encoding=UTF8 --locale=C > "$root/setup.log"
pg_ctl -D "$root/data" -l "$root/server.log" -o "-k $root -c listen_addresses='' -c unix_socket_permissions=0700" -w start
WHOS_TEST_SOCKET="$root" node --import tsx scripts/postgres-test.ts
