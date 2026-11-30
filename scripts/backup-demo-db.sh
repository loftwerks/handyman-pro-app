#!/bin/bash
# Phase 8 — backup the HandyPro dev database (mysqldump).
#
# Usage:  scripts/backup-demo-db.sh [output-dir]
# Output: <output-dir>/handypro_dev-backup-YYYYMMDD-HHMMSS.sql
#         (default: ~/workspace/goals/handypro-saas-build/hidden_files/)
#
# DEV-ONLY: backs up the local handypro_dev database. Uses the local
# MariaDB socket (/tmp/handypro-mysql.sock) as root via unix-socket auth
# (same as mysql-start.sh / the Phase 0 recovery flow). Never point this
# at a production database.
set -euo pipefail

SOCKET=/tmp/handypro-mysql.sock
DB=handypro_dev
OUT_DIR="${1:-$HOME/workspace/goals/handypro-saas-build/hidden_files}"
STAMP=$(date +%Y%m%d-%H%M%S)
OUT_FILE="$OUT_DIR/${DB}-backup-${STAMP}.sql"

if ! mariadb-admin --socket="$SOCKET" ping --silent 2>/dev/null; then
  echo "MariaDB is not running on socket $SOCKET — start it first (mysql-start.sh)." >&2
  exit 1
fi
mkdir -p "$OUT_DIR"

mysqldump --socket="$SOCKET" -u root \
  --single-transaction --routines --triggers \
  "$DB" > "$OUT_FILE"

echo "Backup written: $OUT_FILE ($(du -h "$OUT_FILE" | cut -f1))"
