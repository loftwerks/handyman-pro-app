#!/bin/bash
# Phase 8 — restore-test a HandyPro dev backup.
#
# Usage:  scripts/restore-demo-db.sh [backup-file]
#         (default: the newest handypro_dev-backup-*.sql in hidden_files/)
#
# Restores the backup into a SCRATCH database (handypro_restore_test),
# verifies every table's row count matches the live handypro_dev DB,
# then DROPS the scratch database. The live database is never touched.
# Exits non-zero on any count mismatch.
set -euo pipefail

SOCKET=/tmp/handypro-mysql.sock
LIVE_DB=handypro_dev
SCRATCH_DB=handypro_restore_test
BACKUP_DIR="$HOME/workspace/goals/handypro-saas-build/hidden_files"
BACKUP_FILE="${1:-$(ls -t "$BACKUP_DIR"/handypro_dev-backup-*.sql 2>/dev/null | head -1)}"

if [ -z "$BACKUP_FILE" ] || [ ! -f "$BACKUP_FILE" ]; then
  echo "No backup file found. Run scripts/backup-demo-db.sh first, or pass a backup path." >&2
  exit 1
fi
if ! mariadb-admin --socket="$SOCKET" ping --silent 2>/dev/null; then
  echo "MariaDB is not running on socket $SOCKET — start it first (mysql-start.sh)." >&2
  exit 1
fi

echo "Restoring $BACKUP_FILE into scratch DB $SCRATCH_DB ..."
mysql --socket="$SOCKET" -u root -e "DROP DATABASE IF EXISTS \`$SCRATCH_DB\`; CREATE DATABASE \`$SCRATCH_DB\`;"
mysql --socket="$SOCKET" -u root "$SCRATCH_DB" < "$BACKUP_FILE"

echo "Verifying row counts against live $LIVE_DB ..."
mismatch=0
while read -r table; do
  [ -z "$table" ] && continue
  live=$(mysql --socket="$SOCKET" -u root -N -e "SELECT COUNT(*) FROM \`$LIVE_DB\`.\`$table\`;")
  restored=$(mysql --socket="$SOCKET" -u root -N -e "SELECT COUNT(*) FROM \`$SCRATCH_DB\`.\`$table\`;")
  if [ "$live" != "$restored" ]; then
    echo "  MISMATCH $table: live=$live restored=$restored"
    mismatch=1
  else
    echo "  ok $table: $live"
  fi
done < <(mysql --socket="$SOCKET" -u root -N -e "SHOW TABLES FROM \`$LIVE_DB\`;")

mysql --socket="$SOCKET" -u root -e "DROP DATABASE \`$SCRATCH_DB\`;"
echo "Scratch DB $SCRATCH_DB dropped."

if [ "$mismatch" -ne 0 ]; then
  echo "RESTORE TEST FAILED: row counts differ." >&2
  exit 1
fi
echo "RESTORE TEST PASSED: all row counts match live $LIVE_DB."
