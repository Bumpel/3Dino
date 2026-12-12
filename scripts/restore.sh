#!/bin/sh
# Stellt eine Sicherung aus scripts/backup.sh wieder her. ACHTUNG: überschreibt die aktuellen Daten!
#   sh scripts/restore.sh backups/2026-12-12_18-00-00
set -eu
cd "$(dirname "$0")/.."
source_dir=${1:?Aufruf: sh scripts/restore.sh backups/<Datum>}
[ -f "$source_dir/datenbank.dump" ] || { echo "Keine datenbank.dump in $source_dir"; exit 1; }

printf 'Aktuelle Daten werden überschrieben. Wirklich wiederherstellen? (ja/nein) '
read -r answer
[ "$answer" = "ja" ] || { echo "Abgebrochen."; exit 1; }

docker compose up -d db
docker compose stop backend frontend

echo "Datenbank wiederherstellen …"
docker compose exec -T db pg_restore -U dino -d dino --clean --if-exists --no-owner < "$source_dir/datenbank.dump"

echo "Dateien wiederherstellen …"
docker compose run --rm --no-deps --user root -v "$PWD/$source_dir:/backup:ro" --entrypoint sh backend \
  -c 'find /files -mindepth 1 -delete && tar -xzf /backup/dateien.tar.gz -C /files'

docker compose up -d
echo "Fertig."
