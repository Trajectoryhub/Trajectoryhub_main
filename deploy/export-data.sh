#!/bin/bash
# Exports both Trajectory Hub databases for moving to another computer (see README, "Moving to Windows").
# Usage:  bash deploy/export-data.sh [output folder]      (default: ~/Desktop/trajectoryhub-export)
# The files hold the sign-in accounts (with authenticator keys) and the encrypted vaults:
# move them on a USB stick or private share, and delete them once the import has been checked.
set -euo pipefail
OUT="${1:-$HOME/Desktop/trajectoryhub-export}"
PG_DUMP="$(command -v pg_dump || true)"
for d in /Library/PostgreSQL/*/bin /Applications/Postgres.app/Contents/Versions/latest/bin; do
  [ -x "$d/pg_dump" ] && PG_DUMP="$d/pg_dump"
done
[ -n "$PG_DUMP" ] || { echo "pg_dump not found"; exit 1; }
mkdir -p "$OUT" && chmod 700 "$OUT"
for db in trajectoryhub trajectoryhub_india; do
  "$PG_DUMP" -h localhost -U postgres -w -Fc -f "$OUT/$db.dump" "$db"
  echo "Exported $db"
done
echo "PostgreSQL here: $("$PG_DUMP" --version). Install the same major version (or newer) on the new computer."
echo "Files are in $OUT"
