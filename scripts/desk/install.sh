#!/usr/bin/env bash
# Installs Desk for the current user, or updates it. Later updates happen inside the application.
# The release script fills in the address of the server; an argument overrides it.
set -euo pipefail

HOST="${1:-@DESK_HOST@}"
FEED="${HOST%/}/api/desk-update"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
ROOT="$DATA/desk"
PLATFORM="linux-$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')"
PUBLIC_KEY="@DESK_PUBLIC_KEY@"

for tool in curl openssl python3 tar sha256sum; do
    command -v "$tool" > /dev/null || { echo "Install $tool first."; exit 1; }
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

echo "Looking for the latest Desk..."
curl -fsS "$FEED/release.json" -o "$work/release.json"
curl -fsS "$FEED/release.json.sig" -o "$work/release.json.sig"
printf -- '-----BEGIN PUBLIC KEY-----\n%s\n-----END PUBLIC KEY-----\n' "$PUBLIC_KEY" > "$work/key.pem"
openssl pkeyutl -verify -pubin -inkey "$work/key.pem" -rawin \
    -in "$work/release.json" -sigfile "$work/release.json.sig" > /dev/null \
    || { echo "The signature of the release does not match. Nothing was installed."; exit 1; }

python3 -I -c '
import json, sys
data = json.load(open(sys.argv[1]))
file = data["files"].get(sys.argv[2]) or sys.exit(f"There is no build for {sys.argv[2]}.")
print(int(data["release"]), data["version"], file["name"], file["sha256"])
' "$work/release.json" "$PLATFORM" > "$work/fields"
read -r release version name sha256 < "$work/fields"

target="$ROOT/versions/$release"
if [ ! -x "$target/trilium" ]; then
    echo "Downloading Desk $version..."
    mkdir -p "$ROOT/versions"
    curl -f# "$FEED/$name" -o "$ROOT/versions/$release.tar.gz"
    echo "$sha256  $ROOT/versions/$release.tar.gz" | sha256sum --check --quiet
    rm -rf "$target.partial"
    mkdir "$target.partial"
    tar -xzf "$ROOT/versions/$release.tar.gz" -C "$target.partial" --no-same-owner
    rm "$ROOT/versions/$release.tar.gz"
    rm -rf "$target"
    mv "$target.partial" "$target"
fi
ln -sfn "versions/$release" "$ROOT/current.new"
mv -T "$ROOT/current.new" "$ROOT/current"

# An entry with the file name of the packaged one takes its place in the menu, so that the old
# version is not started by mistake.
entry=desk.desktop
for packaged in triliumnext.desktop trilium.desktop; do
    if [ -e "/usr/share/applications/$packaged" ]; then entry=$packaged; fi
done
mkdir -p "$DATA/applications"
cat > "$DATA/applications/$entry" <<ENTRY
[Desktop Entry]
Type=Application
Name=Trilium Notes
Comment=Notes, documents, sheets and PDFs
Keywords=Trillium;Desk;
Exec="$ROOT/current/trilium" %U
Icon=$ROOT/current/icon.png
StartupNotify=true
StartupWMClass=trilium
Categories=Office;Utility;
Actions=new-window;

[Desktop Action new-window]
Name=New Window
Exec="$ROOT/current/trilium" --new-window
ENTRY
if command -v update-desktop-database > /dev/null; then
    update-desktop-database "$DATA/applications" || true
fi

echo "Desk $version is installed. Close Trilium if it is open, then start it from the menu."
