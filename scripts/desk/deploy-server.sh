#!/usr/bin/env bash
# Runs on the server, started by release.mts: backs up the database, starts the new release and
# goes back to the previous one, with its database, when the new one does not answer.
set -euo pipefail

release=$1
port=$2
apps="$HOME/apps/trilium"
data="$HOME/trilium-data"
next="$apps/desk-$release"
unit="$HOME/.config/systemd/user/trilium.service.d/desk.conf"
previous=$(readlink "$apps/current" || true)
backup="$data/backup/backup-before-desk-$release.db"
dependent=trilium-gcal.service
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

# Unpacked before anything stops, so that a damaged archive changes nothing.
rm -rf "$next"
mkdir -p "$next" "$apps/updates"
tar -xJf "$apps/incoming/server.tar.xz" -C "$next" --strip-components=1

systemctl --user stop "$dependent" trilium.service
if ! python3 -I -c '
import sqlite3, sys
source = sqlite3.connect(sys.argv[1])
copy = sqlite3.connect(sys.argv[2])
source.backup(copy)
copy.execute("pragma journal_mode=delete")
result = copy.execute("pragma integrity_check").fetchone()[0]
sys.exit(None if result == "ok" else f"The backup is damaged: {result}")
' "$data/document.db" "$backup"; then
    systemctl --user start trilium.service "$dependent"
    exit 1
fi
echo "Backed up the notes to $backup"

mkdir -p "$(dirname "$unit")"
rm -f "$apps/desk.conf.previous"
if [ -e "$unit" ]; then cp "$unit" "$apps/desk.conf.previous"; fi
cat > "$unit" <<UNIT
[Service]
Environment=TRILIUM_DESK_UPDATES_DIR=%h/apps/trilium/updates
WorkingDirectory=$apps/current
ExecStart=
ExecStart=$apps/current/trilium.sh
UNIT
ln -sfn "desk-$release" "$apps/current"
systemctl --user daemon-reload
systemctl --user start trilium.service

healthy=
for _ in $(seq 60); do
    if curl -fsS "http://127.0.0.1:$port/api/health-check" > /dev/null 2>&1; then healthy=1; break; fi
    sleep 1
done

if [ -z "$healthy" ]; then
    echo "Release $release does not answer. Going back." >&2
    systemctl --user stop trilium.service
    if [ -n "$previous" ]; then ln -sfn "$previous" "$apps/current"; else rm "$apps/current"; fi
    if [ -e "$apps/desk.conf.previous" ]; then cp "$apps/desk.conf.previous" "$unit"; else rm "$unit"; fi
    mv "$data/document.db" "$data/document.db.failed-$release"
    rm -f "$data/document.db-wal" "$data/document.db-shm"
    cp "$backup" "$data/document.db"
    systemctl --user daemon-reload
    systemctl --user start trilium.service "$dependent"
    exit 1
fi
systemctl --user start "$dependent"

# The desktop applications are offered the release only once the server runs it.
mv "$apps/incoming"/desk-*.tar.gz "$apps/incoming/desk-android-arm64.tar.xz" \
    "$apps/incoming/install.sh" "$apps/updates/"
mv "$apps/incoming/release.json.sig" "$apps/incoming/release.json" "$apps/updates/"
rm -rf "$apps/incoming"
find "$apps/updates" -name 'desk-*.tar.gz' ! -name "desk-$release-*" -delete

# Keeps the running release and the one before it, and the backups of the last three.
for folder in "$apps"/desk-[0-9]*; do
    name=$(basename "$folder")
    if [ "$name" != "desk-$release" ] && [ "$name" != "$previous" ]; then rm -rf "$folder"; fi
done
ls -1t "$data"/backup/backup-before-desk-*.db | tail -n +4 | xargs -r rm --
echo "The server runs Desk release $release."
