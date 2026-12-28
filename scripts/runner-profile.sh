#!/usr/bin/env bash
set -eu
git rev-parse HEAD
node -v
sha256sum package-lock.json
for file in /sys/fs/cgroup/{cpu.max,memory.max}; do
  if [ -r "$file" ]; then echo "$file $(cat "$file")"; fi
done
bin="$PWD/node_modules/@embedded-postgres/linux-x64/native/bin"
"$bin/postgres" --version
dir=$(mktemp -d)
cleanup() {
  if [ -f "$dir/db/postmaster.pid" ]; then
    "$bin/pg_ctl" -D "$dir/db" -m fast stop || return 1
  fi
  node -e 'require("node:fs").rmSync(process.argv[1], {recursive:true})' "$dir"
}
trap cleanup EXIT
"$bin/initdb" --no-sync --auth=trust -U postgres -D "$dir/db" >/dev/null
"$bin/pg_ctl" -D "$dir/db" -l "$dir/pg.log" -o "-p 55571 -h 127.0.0.1 -c unix_socket_directories='' -F" -w start
export DATABASE_URL_TEST=postgresql://postgres@127.0.0.1:55571/postgres
cd apps/api
../../node_modules/.bin/vitest run --coverage --config profile.config.mjs test/ingest/ingest-throughput.int.test.ts
