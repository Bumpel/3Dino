#!/bin/sh
# Sichert Datenbank und Dateispeicher in ./backups/<Datum>/
#   sh scripts/backup.sh
# Wiederherstellen: sh scripts/restore.sh backups/<Datum>
set -eu
cd "$(dirname "$0")/.."
stamp=$(date +%Y-%m-%d_%H-%M-%S)
target="backups/$stamp"
mkdir -p "$target"

echo "Datenbank sichern …"
docker compose exec -T db pg_dump -U dino -d dino --format=custom > "$target/datenbank.dump"

echo "Dateien sichern …"
# Ein kurzlebiger Container hängt das Volume ein und packt es als tar.gz in den Backup-Ordner.
docker compose run --rm --no-deps --user root -v "$PWD/$target:/backup" --entrypoint sh backend \
  -c 'tar -czf /backup/dateien.tar.gz -C /files .'

echo "Fertig: $target"
ls -lh "$target"
echo "Tipp: Kopiere den Ordner zusätzlich auf ein anderes Gerät oder eine externe Festplatte."
