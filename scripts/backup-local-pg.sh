#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_DIR="$ROOT_DIR/data/pg-backups"
PG_DUMP_BIN="/opt/homebrew/opt/postgresql@17/bin/pg_dump"

if ! command -v "$PG_DUMP_BIN" >/dev/null 2>&1; then
  if command -v pg_dump >/dev/null 2>&1; then
    PG_DUMP_BIN="$(command -v pg_dump)"
  else
    echo "未找到 pg_dump（请确认已安装 postgresql@17）" >&2
    exit 1
  fi
fi

DB_URL="${DATABASE_URL:-}"
if [ -z "$DB_URL" ] && [ -f "$ROOT_DIR/.env.local" ]; then
  DB_URL="$(grep -E '^DATABASE_URL=' "$ROOT_DIR/.env.local" | tail -n1 | cut -d= -f2- | sed 's/^"//; s/"$//' || true)"
fi
if [ -z "$DB_URL" ]; then
  DB_URL="postgresql://postgres:lzf_local_pg_2026@127.0.0.1:5432/lzf_crm"
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d_%H%M%S)"
OUT_FILE="$BACKUP_DIR/lzf_crm_${STAMP}.sql.gz"

echo "正在备份本地 PostgreSQL 数据库到: $OUT_FILE"
"$PG_DUMP_BIN" "$DB_URL" --no-owner --no-privileges | gzip > "$OUT_FILE"

SIZE="$(wc -c < "$OUT_FILE" | tr -d ' ')"
if [ "$SIZE" -lt 100 ]; then
  echo "备份文件异常过小（${SIZE} bytes），请检查数据库连接！" >&2
  rm -f "$OUT_FILE"
  exit 1
fi

echo "备份完成：${OUT_FILE}（${SIZE} bytes）"

# 自动轮转保留最近 30 份备份
BACKUP_COUNT="$(ls -1t "$BACKUP_DIR"/lzf_crm_*.sql.gz 2>/dev/null | wc -l | tr -d ' ')"
if [ "$BACKUP_COUNT" -gt 30 ]; then
  ls -1t "$BACKUP_DIR"/lzf_crm_*.sql.gz | tail -n +31 | xargs -r rm -f
  echo "已清理过期备份，当前保留最新 30 份。"
fi
