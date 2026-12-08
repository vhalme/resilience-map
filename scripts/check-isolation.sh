#!/usr/bin/env bash
# Checks the network split of ADR 0020 decision 2 on the Compose stack: each database is
# reachable only by its own service. Each probe starts a one-off container of a service on
# that service's networks (no dependencies started) and tries a TCP connection, by name and
# by IP address, since a missing name alone would not prove there is no route.
#
#   scripts/check-isolation.sh      (needs the images built: `docker compose build`)
#
# Starts the three databases if they are not running; leaves them running.
set -euo pipefail
cd "$(dirname "$0")/.."

docker compose up -d --wait postgres aggregator-a-db aggregator-b-db >/dev/null

# Address of a database on its own network
ip_of() {
  docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' \
    "$(docker compose ps -q "$1")" | awk '{print $1}'
}
# Looked up once (bash 3.2 on macOS has no associative arrays)
IP_POSTGRES=$(ip_of postgres)
IP_A=$(ip_of aggregator-a-db)
IP_B=$(ip_of aggregator-b-db)
ip() {
  case $1 in postgres) echo "$IP_POSTGRES" ;; aggregator-a-db) echo "$IP_A" ;; aggregator-b-db) echo "$IP_B" ;; esac
}

# Prints "open" or "closed": connected within 3 s, or refused, unresolvable or timed out
probe() {
  docker compose run --rm --no-deps -T --entrypoint node "$1" -e '
    const s = require("node:net").connect({ host: process.argv[1], port: 5432 });
    const done = (r) => { console.log(r); s.destroy(); process.exit(0); };
    s.setTimeout(3000, () => done("closed"));
    s.on("connect", () => done("open"));
    s.on("error", () => done("closed"));' "$2" 2>/dev/null | tail -1
}

failed=0
expect() { # from, database, open|closed
  local from=$1 db=$2 want=$3
  for target in "$db" "$(ip "$db")"; do
    got=$(probe "$from" "$target")
    if [[ "$got" == "$want" ]]; then mark="ok  "; else mark="FAIL"; failed=1; fi
    printf '%s %-14s -> %-16s %-15s %s (expected %s)\n' "$mark" "$from" "$db" "($target)" "$got" "$want"
  done
}

# Each service reaches its own database (controls: otherwise "closed" proves nothing)
expect api postgres open
expect aggregator-a aggregator-a-db open
expect aggregator-b aggregator-b-db open
# ...and no other
expect api aggregator-a-db closed
expect api aggregator-b-db closed
expect aggregator-a aggregator-b-db closed
expect aggregator-a postgres closed
expect aggregator-b aggregator-a-db closed
expect aggregator-b postgres closed

if [[ $failed -ne 0 ]]; then
  echo "network isolation broken (ADR 0020 decision 2)"
  exit 1
fi
echo "network isolation holds: each database is reachable only from its own service"
