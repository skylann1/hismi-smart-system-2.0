#!/usr/bin/env bash
# Backup harian gambar upload (volume Docker himsi_uploads) ke /opt/backups/himsi.
# Retensi lokal BACKUP_KEEP_DAYS hari. Ini cuma backup DI VPS yang sama,
# salin juga ke luar VPS (lihat deploy/README.md, bagian Backup).
set -euo pipefail
umask 077

BACKUP_DIR="${BACKUP_DIR:-/opt/backups/himsi}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
VOLUME="${VOLUME:-himsi_uploads}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
chmod 711 "$BACKUP_DIR"  # 711: container migrate (uid 1001) boleh stat file backup, tidak bisa list isi folder

# Jalan sebagai uid user ini, supaya file backup dimiliki `deploy` (bukan root) dan bisa dihapus retensi.
docker run --rm -u "$(id -u):$(id -g)" \
  -v "$VOLUME":/data:ro \
  -v "$BACKUP_DIR":/out \
  alpine sh -c 'umask 077; tar czf "/out/uploads-'"$STAMP"'.tar.gz.tmp" -C /data .'
# Folder backup 711 (supaya container migrate bisa stat dump Firestore), jadi file HARUS privat:
# umask container tidak mewarisi umask host, kunci eksplisit ke 600.
chmod 600 "$BACKUP_DIR/uploads-$STAMP.tar.gz.tmp"
mv "$BACKUP_DIR/uploads-$STAMP.tar.gz.tmp" "$BACKUP_DIR/uploads-$STAMP.tar.gz"

find "$BACKUP_DIR" -type f -name 'uploads-*.tar.gz' -mtime +"$BACKUP_KEEP_DAYS" -delete
echo "[$(date -u +%FT%TZ)] backup OK: $BACKUP_DIR/uploads-$STAMP.tar.gz"
